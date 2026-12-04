package agent

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/config"
	"github.com/nexus-research-lab/nexus/internal/infra/appfs"
	"github.com/nexus-research-lab/nexus/internal/infra/confinedfs"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	workspacestore "github.com/nexus-research-lab/nexus/internal/storage/workspace"
)

const maxAgentIDWorkspaceAttempts = 8

func (s *Service) createAgentWorkspacePath(ownerUserID string) (string, string, error) {
	workspaceBase := WorkspaceBasePath(s.config)
	if err := os.MkdirAll(workspaceBase, agentWorkspaceDirectoryMode()); err != nil {
		return "", "", err
	}
	root, err := confinedfs.Open(workspaceBase)
	if err != nil {
		return "", "", err
	}
	defer root.Close()
	ownerRelative, err := filepath.Rel(
		workspaceBase,
		UserWorkspaceBasePath(s.config, ownerUserID),
	)
	if err != nil {
		return "", "", err
	}
	ownerRoot, err := root.OpenOrCreateRootNoSymlink(
		filepath.ToSlash(ownerRelative),
		agentWorkspaceDirectoryMode(),
	)
	if err != nil {
		return "", "", err
	}
	defer ownerRoot.Close()
	for range maxAgentIDWorkspaceAttempts {
		agentID := NewAgentID()
		workspaceName := BuildWorkspaceDirName(agentID)
		if err := ownerRoot.Mkdir(workspaceName, agentWorkspaceDirectoryMode()); err == nil {
			workspacePath := filepath.Join(
				UserWorkspaceBasePath(s.config, ownerUserID),
				workspaceName,
			)
			return agentID, workspacePath, nil
		} else {
			if errors.Is(err, os.ErrExist) {
				continue
			}
			return "", "", err
		}
	}
	return "", "", fmt.Errorf("无法生成可用的 agent 工作区目录")
}

func (s *Service) openAgentWorkspace(
	agentValue protocol.Agent,
	create bool,
) (*confinedfs.Root, error) {
	return workspacestore.New(s.config.WorkspacePath).OpenOwnerWorkspacePath(
		agentValue.OwnerUserID,
		agentValue.WorkspacePath,
		create,
	)
}

func (s *Service) removeAgentWorkspace(agentValue protocol.Agent) error {
	return workspacestore.New(s.config.WorkspacePath).RemoveOwnerWorkspacePath(
		agentValue.OwnerUserID,
		agentValue.WorkspacePath,
	)
}

func (s *Service) ensureAgentRuntimeState(agentValue protocol.Agent) error {
	root, err := s.openAgentWorkspace(agentValue, false)
	if err != nil {
		return err
	}
	defer root.Close()
	if err = ensureRuntimeEmotionStateAt(root); err != nil {
		return err
	}
	return ensureRuntimeSettingsProjectionAt(root, agentValue)
}

// agentWorkspaceDirectoryMode 在 enforce 下让宿主与 runtime 使用私有组协作。
func agentWorkspaceDirectoryMode() fs.FileMode {
	return appfs.RuntimeCollaborativeDirectoryMode(0o700)
}

// agentWorkspaceFileMode 在 enforce 下避免原子替换丢失私有组写权限。
func agentWorkspaceFileMode(defaultMode fs.FileMode) fs.FileMode {
	return appfs.RuntimeCollaborativeFileMode(defaultMode)
}

// WorkspaceBasePath 返回 workspace 根目录。
func WorkspaceBasePath(cfg config.Config) string {
	if strings.TrimSpace(cfg.WorkspacePath) != "" {
		return expandHome(cfg.WorkspacePath)
	}
	return appfs.UsersRoot()
}

// UserWorkspaceBasePath 返回指定用户的 Agent workspace 根目录。
func UserWorkspaceBasePath(cfg config.Config, ownerUserID string) string {
	return filepath.Join(
		WorkspaceBasePath(cfg),
		appfs.UserPathSegment(ownerUserID),
		"workspace",
	)
}

// ResolveWorkspacePath 计算 Agent workspace 路径。
func ResolveWorkspacePath(cfg config.Config, ownerUserID string, agentID string) string {
	return filepath.Join(UserWorkspaceBasePath(cfg, ownerUserID), BuildWorkspaceDirName(agentID))
}

func ensureDirectoryWithinRoot(boundaryRoot string, targetPath string, mode os.FileMode) error {
	boundaryRoot = filepath.Clean(strings.TrimSpace(boundaryRoot))
	targetPath = filepath.Clean(strings.TrimSpace(targetPath))
	if boundaryRoot == "" || targetPath == "" {
		return errors.New("workspace directory path is empty")
	}
	relative, err := filepath.Rel(boundaryRoot, targetPath)
	if err != nil || relative == ".." ||
		strings.HasPrefix(relative, ".."+string(filepath.Separator)) {
		return errors.New("workspace directory escapes configured root")
	}
	if err = os.MkdirAll(boundaryRoot, mode); err != nil {
		return err
	}
	root, err := confinedfs.Open(boundaryRoot)
	if err != nil {
		return err
	}
	defer root.Close()
	child, err := root.OpenOrCreateRootNoSymlink(filepath.ToSlash(relative), mode)
	if err != nil {
		return err
	}
	return child.Close()
}

func expandHome(path string) string {
	value := strings.TrimSpace(path)
	switch {
	case value == "~":
		home, err := os.UserHomeDir()
		if err == nil {
			return home
		}
	case strings.HasPrefix(value, "~/"), strings.HasPrefix(value, `~\`):
		home, err := os.UserHomeDir()
		if err == nil {
			relative := strings.TrimLeft(value[2:], `/\`)
			relative = strings.ReplaceAll(relative, `\`, "/")
			return filepath.Join(home, filepath.FromSlash(relative))
		}
	}
	return value
}
