// INPUT: 调用方已打开的 confined-fd 文件根与其路径；Agent workspace 另带实时广播。
// OUTPUT: Files——单目录列举、整文件读取、条件写入、记忆快照与记忆文档删除共用的根级入口。
// POS: workspace 文件规则与具体根的分界；Agent 方法解析 Agent 后委托 Files，项目工作目录与项目记忆目录直接使用。
package workspace

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/infra/appfs"
	"github.com/nexus-research-lab/nexus/internal/infra/confinedfs"
	"github.com/nexus-research-lab/nexus/internal/protocol"
)

// Files 是一个已打开的文件根，沿用 workspace 的路径、隐藏、revision 与记忆布局规则。
// rootPath 只用于词法越界检查，真正的边界由 confinedfs 保证；根的生命周期归调用方。
type Files struct {
	root     *confinedfs.Root
	rootPath string
	observer fileObserver
}

// NewFiles 包装调用方已打开的根；没有实时广播。
func NewFiles(root *confinedfs.Root, rootPath string) Files {
	return Files{root: root, rootPath: rootPath, observer: noFileObserver{}}
}

// agentFiles 让 Agent workspace 的写入与删除经实时通道广播，并抑制自身写入触发的监听回声。
func (s *Service) agentFiles(agentValue *protocol.Agent, root *confinedfs.Root) Files {
	files := NewFiles(root, agentValue.WorkspacePath)
	if s.live != nil {
		files.observer = agentLiveObserver{live: s.live, agentID: agentValue.AgentID}
	}
	return files
}

// fileObserver 在宿主写入前后通知实时通道。
type fileObserver interface {
	suppress(path string)
	wrote(path string, content string)
	deleted(path string)
	unwatchSubtree(path string)
	rewatchSubtree(path string)
}

type noFileObserver struct{}

func (noFileObserver) suppress(string)       {}
func (noFileObserver) wrote(string, string)  {}
func (noFileObserver) deleted(string)        {}
func (noFileObserver) unwatchSubtree(string) {}
func (noFileObserver) rewatchSubtree(string) {}

type agentLiveObserver struct {
	live    *liveManager
	agentID string
}

func (o agentLiveObserver) suppress(path string) { o.live.SuppressWatcher(o.agentID, path) }

func (o agentLiveObserver) wrote(path string, content string) {
	o.live.EmitAPIWrite(o.agentID, path, content)
}

func (o agentLiveObserver) deleted(path string) { o.live.EmitAPIDelete(o.agentID, path) }

func (o agentLiveObserver) unwatchSubtree(path string) { o.live.UnwatchSubtree(o.agentID, path) }

func (o agentLiveObserver) rewatchSubtree(path string) { o.live.RewatchSubtree(o.agentID, path) }

// workspaceDirectoryMode 在 Linux enforce 下保留私有组目录访问能力。
func workspaceDirectoryMode() fs.FileMode {
	return appfs.RuntimeCollaborativeDirectoryMode(0o755)
}

// workspaceFileMode 避免 enforce 的 POSIX default ACL 被创建 mode 收窄。
func workspaceFileMode() fs.FileMode {
	return appfs.RuntimeCollaborativeFileMode(0o644)
}

func runtimeIsolationEnforced() bool {
	return appfs.RuntimeIsolationEnforced()
}

// handleWorkspaceWalkError 防止一个私有子目录拖垮完整 workspace。
func handleWorkspaceWalkError(path string, entry fs.DirEntry, err error) error {
	if err == nil {
		return nil
	}
	if path == "." || !errors.Is(err, os.ErrPermission) {
		return err
	}
	if entry != nil && entry.IsDir() {
		return fs.SkipDir
	}
	return nil
}

// RevealFileInFolder 在本机文件管理器中定位 workspace 文件。
func (s *Service) RevealFileInFolder(ctx context.Context, agentID string, relativePath string) (string, error) {
	if !strings.EqualFold(strings.TrimSpace(s.config.AppMode), "desktop") {
		return "", ErrLocalFileRevealUnavailable
	}
	filePath, _, err := s.GetFileForDownload(ctx, agentID, relativePath)
	if err != nil {
		return "", err
	}
	if err = RevealLocalFileInFolder(ctx, s.config.AppMode, filePath); err != nil {
		return "", err
	}
	return filePath, nil
}

// RevealLocalFileInFolder 仅在桌面模式下于本机文件管理器定位已校验的文件路径。
func RevealLocalFileInFolder(ctx context.Context, appMode string, filePath string) error {
	if !strings.EqualFold(strings.TrimSpace(appMode), "desktop") {
		return ErrLocalFileRevealUnavailable
	}
	return revealFileInFolder(ctx, filePath)
}

func revealFileInFolder(ctx context.Context, filePath string) error {
	switch runtime.GOOS {
	case "darwin":
		return runFileManagerCommand(ctx, "/usr/bin/open", "-R", filePath)
	case "windows":
		return runFileManagerCommand(ctx, "explorer", "/select,"+filePath)
	default:
		// Linux 文件管理器缺少统一的选中文件协议，退回到打开所在目录。
		return runFileManagerCommand(ctx, "xdg-open", filepath.Dir(filePath))
	}
}

func runFileManagerCommand(ctx context.Context, name string, args ...string) error {
	command := exec.CommandContext(ctx, name, args...)
	output, err := command.CombinedOutput()
	if err == nil {
		return nil
	}
	detail := strings.TrimSpace(string(output))
	if detail == "" {
		return err
	}
	return fmt.Errorf("%s: %w", detail, err)
}
