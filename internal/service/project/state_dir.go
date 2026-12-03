// INPUT: owner 与 project_id。
// OUTPUT: 项目状态目录 users/<owner>/state/projects/<id>/ 及其 memory/、context/ 子目录的创建与删除。
// POS: 项目状态目录的唯一文件边界；全部从 owner 数据根经 confinedfs 逐级进入，不跟随符号链接。
package project

import (
	"os"
	"path/filepath"

	"github.com/nexus-research-lab/nexus/internal/infra/appfs"
	"github.com/nexus-research-lab/nexus/internal/infra/confinedfs"
)

const (
	stateMemoryDir  = "memory"
	stateContextDir = "context"
)

// stateRelative 返回项目状态目录相对 owner 数据根的路径。
func stateRelative(projectID string, parts ...string) string {
	return filepath.Join(append([]string{"state", "projects", projectID}, parts...)...)
}

// openOwnerRoot 打开 owner 数据根；首次使用时由宿主创建。
func openOwnerRoot(ownerUserID string) (*confinedfs.Root, error) {
	ownerRoot := appfs.UserDataRoot(ownerUserID)
	if err := os.MkdirAll(ownerRoot, 0o700); err != nil {
		return nil, err
	}
	return confinedfs.Open(ownerRoot)
}

// ensureStateDir 创建项目状态目录及 memory/、context/；协调者 runtime 需要写 memory/，因此用协作目录权限。
func ensureStateDir(ownerUserID string, projectID string) error {
	root, err := openOwnerRoot(ownerUserID)
	if err != nil {
		return err
	}
	defer root.Close()
	mode := appfs.RuntimeCollaborativeDirectoryMode(0o700)
	for _, child := range []string{stateMemoryDir, stateContextDir} {
		if err = root.MkdirAll(stateRelative(projectID, child), mode); err != nil {
			return err
		}
	}
	return nil
}

// openContextDir 打开项目状态目录下的 context/。
func openContextDir(ownerUserID string, projectID string) (*confinedfs.Root, error) {
	root, err := openOwnerRoot(ownerUserID)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	return root.OpenOrCreateRootNoSymlink(stateRelative(projectID, stateContextDir), appfs.RuntimeCollaborativeDirectoryMode(0o700))
}

// removeStateDir 删除整个项目状态目录；不触碰工作目录。
func removeStateDir(ownerUserID string, projectID string) error {
	root, err := openOwnerRoot(ownerUserID)
	if err != nil {
		return err
	}
	defer root.Close()
	return root.RemoveAll(stateRelative(projectID))
}
