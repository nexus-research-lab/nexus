package workspace

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/infra/appfs"
	"github.com/nexus-research-lab/nexus/internal/infra/confinedfs"
)

// workspacePathBelongsToOwner 判断持久化路径是否属于 owner workspace 域。
//
// canonical 与自定义根都必须包含 owner 子树。共享项目不能复用这个入口：
// 宿主进程不受 runtime ACL 约束，必须由携带项目成员授权的专用 API 打开。
func (s *Store) workspacePathBelongsToOwner(ownerUserID string, workspacePath string) bool {
	workspacePath = filepath.Clean(strings.TrimSpace(workspacePath))
	if workspacePath == "" || workspacePath == "." {
		return false
	}
	configuredOwnerRoot := filepath.Join(
		s.WorkspaceRoot,
		appfs.UserPathSegment(ownerUserID),
		"workspace",
	)
	if directChildPath(configuredOwnerRoot, workspacePath) {
		return true
	}
	return directChildPath(appfs.UserWorkspaceRootAt(s.StateRoot, ownerUserID), workspacePath)
}

func directChildPath(root string, path string) bool {
	relative, err := filepath.Rel(filepath.Clean(root), filepath.Clean(path))
	return err == nil && relative != "." && relative != ".." &&
		!strings.HasPrefix(relative, ".."+string(filepath.Separator)) &&
		filepath.Dir(relative) == "."
}

// storageDirectoryMode 在 Linux enforce 下避免宿主 app 文件树新建
// 目录时意外带出 other 读权限；用户 workspace 仍由父级 ACL 控制。
func storageDirectoryMode() fs.FileMode {
	return appfs.RuntimeCollaborativeDirectoryMode(0o755)
}

// storagePrivateDirectoryMode 保留单用户私有目录语义，并在 Linux enforce 下
// 让同一 owner 的 runtime 私有组协作。
func storagePrivateDirectoryMode() fs.FileMode {
	return appfs.RuntimeCollaborativeDirectoryMode(0o700)
}

// storageFileMode 保留宿主与 runtime 私有组协作所需的 group 读写位。
func storageFileMode(defaultMode os.FileMode) os.FileMode {
	return appfs.RuntimeCollaborativeFileMode(defaultMode)
}

// listRoomOwnerPathSegments 返回已经落盘的用户路径段，供进程恢复任务逐用户扫描。
func listRoomOwnerPathSegments(stateRoot string) ([]string, error) {
	root, err := openManagedSubtree(stateRoot, filepath.Join(stateRoot, "users"), false, 0)
	if errors.Is(err, os.ErrNotExist) {
		return []string{}, nil
	}
	if err != nil {
		return nil, err
	}
	defer root.Close()

	entries, err := fs.ReadDir(root.FS(), ".")
	if err != nil {
		return nil, err
	}
	owners := make([]string, 0, len(entries))
	for _, entry := range entries {
		if entry.IsDir() {
			owners = append(owners, entry.Name())
		}
	}
	sort.Strings(owners)
	return owners, nil
}

// roomLedgerOwnerUserID 只接受与扫描目录一致的持久化 owner。
//
// owner 路径段是安全边界，但它不是业务身份；恢复任务必须保留 JSONL 中
// 的原始 owner，并用同一套路径映射证明它确实属于当前目录。
func roomLedgerOwnerUserID(ownerPathSegment string, persistedOwnerUserID string) (string, bool) {
	ownerPathSegment = strings.TrimSpace(ownerPathSegment)
	persistedOwnerUserID = strings.TrimSpace(persistedOwnerUserID)
	if ownerPathSegment == "" || persistedOwnerUserID == "" {
		return "", false
	}
	if appfs.UserPathSegment(persistedOwnerUserID) != ownerPathSegment {
		return "", false
	}
	return persistedOwnerUserID, true
}

// EnsureRoomConversationAssetDir 在 owner workspace 内创建 Room 公共资产目录。
//
// 目录创建从固定的 owner workspace 根进入 confinedfs；调用方不能用
// conversation id 把附件根重定向到另一用户或宿主 state。
func (s *Store) EnsureRoomConversationAssetDir(ownerUserID string, conversationID string) (string, error) {
	root, err := s.OpenRoomConversationAssetRoot(ownerUserID, conversationID, true)
	if err != nil {
		return "", err
	}
	defer root.Close()
	return s.RoomConversationAssetDir(ownerUserID, conversationID), nil
}

// OpenRoomConversationAssetRoot 打开 owner 绑定的 Room 公共附件根。
func (s *Store) OpenRoomConversationAssetRoot(
	ownerUserID string,
	conversationID string,
	create bool,
) (*confinedfs.Root, error) {
	if s == nil {
		return nil, errors.New("workspace storage root is nil")
	}
	workspaceRootPath := appfs.UserWorkspaceRootAt(s.StateRoot, ownerUserID)
	workspaceRoot, err := s.openOwnerWorkspaceRoot(ownerUserID, create)
	if err != nil {
		return nil, err
	}
	target := s.RoomConversationAssetDir(ownerUserID, conversationID)
	relative, err := filepath.Rel(workspaceRootPath, target)
	if err != nil {
		workspaceRoot.Close()
		return nil, err
	}
	relative = filepath.ToSlash(relative)
	if create {
		assetRoot, openErr := workspaceRoot.OpenOrCreateRootNoSymlink(relative, storageDirectoryMode())
		workspaceRoot.Close()
		return assetRoot, openErr
	}
	assetRoot, openErr := workspaceRoot.OpenRootNoSymlink(relative)
	workspaceRoot.Close()
	return assetRoot, openErr
}
