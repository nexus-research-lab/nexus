package sharedworkspace

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/config"
	"github.com/nexus-research-lab/nexus/internal/infra/appfs"
	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
)

// Workspace 描述一个由 launcher 管理的 shared workspace。
type Workspace struct {
	WorkspaceID string            `json:"shared_workspace_id"`
	GroupName   string            `json:"group_name"`
	GID         int               `json:"gid"`
	Root        string            `json:"root"`
	Members     map[string]string `json:"members"`
	Generation  uint64            `json:"generation"`
}

// launcherWorkspace 是 launcher registry 的线格式；registry 键名沿用 project_id。
type launcherWorkspace struct {
	WorkspaceID string            `json:"project_id"`
	GroupName   string            `json:"group_name"`
	GID         int               `json:"gid"`
	Root        string            `json:"root"`
	Members     map[string]string `json:"members"`
	Generation  uint64            `json:"generation"`
}

func (w launcherWorkspace) workspace() Workspace { return Workspace(w) }

// EnsureResult 表示 shared workspace ensure 是否首次创建。
type EnsureResult struct {
	Workspace Workspace `json:"shared_workspace"`
	Created   bool      `json:"created"`
}

// GrantResult 表示成员 ACL 是否发生了实际变化。
type GrantResult struct {
	Changed bool `json:"changed"`
}

var (
	// ErrUnavailable 表示当前部署没有启用 Linux launcher 控制面。
	ErrUnavailable = errors.New("shared workspace control plane unavailable")
	// ErrInvalidWorkspaceID 表示 shared workspace 标识不能映射成安全路径段。
	ErrInvalidWorkspaceID = errors.New("invalid shared workspace id")
	// ErrInvalidOwnerUserID 表示成员标识不能安全映射到 runtime identity。
	ErrInvalidOwnerUserID = errors.New("invalid owner user id")
	// ErrInvalidAccess 表示成员权限不在受控枚举中。
	ErrInvalidAccess = errors.New("shared workspace access must be read, write or none")
	// ErrRuntimeCleanup 表示 ACL 已更新，但旧 runtime 未能确认回收。
	ErrRuntimeCleanup = errors.New("owner runtime cleanup failed")
)

const runtimeCleanupTimeout = 30 * time.Second

// Service 是 Nexus 宿主调用 root-owned launcher 的 shared workspace 权限门面。
type Service struct {
	config        config.Config
	runCommand    func(context.Context, []string) ([]byte, error)
	runtimeCloser OwnerRuntimeCloser
}

// OwnerRuntimeCloser 在 shared workspace 成员关系变化后回收旧的进程凭据。
type OwnerRuntimeCloser interface {
	CloseOwnerSessions(ctx context.Context, ownerUserID string) (int, error)
}

// NewService 创建 shared workspace 权限服务。
func NewService(cfg config.Config) *Service {
	service := &Service{config: cfg}
	service.runCommand = service.executeLauncher
	return service
}

// SetRuntimeSessionCloser 注入 owner 级 runtime 回收器。
func (s *Service) SetRuntimeSessionCloser(closer OwnerRuntimeCloser) {
	s.runtimeCloser = closer
}

// List 返回 launcher registry 中的 shared workspace。
func (s *Service) List(ctx context.Context) ([]Workspace, error) {
	var listed []launcherWorkspace
	if err := s.runJSON(ctx, []string{"shared-workspace-list"}, &listed); err != nil {
		return nil, err
	}
	result := make([]Workspace, 0, len(listed))
	for _, value := range listed {
		result = append(result, value.workspace())
	}
	return result, nil
}

// Ensure 创建或修复一个 shared workspace 根。
func (s *Service) Ensure(ctx context.Context, workspaceID string) (EnsureResult, error) {
	workspaceID, err := normalizeWorkspaceID(workspaceID)
	if err != nil {
		return EnsureResult{}, err
	}
	var ensured struct {
		Workspace launcherWorkspace `json:"shared_workspace"`
		Created   bool              `json:"created"`
	}
	err = s.runJSON(ctx, []string{
		"shared-workspace-ensure",
		"--workspace", workspaceID,
		"--path", filepath.Join(appfs.StateRoot(), "shared-workspaces", workspaceID),
		"--owner", authctx.OwnerUserID(ctx),
	}, &ensured)
	return EnsureResult{Workspace: ensured.Workspace.workspace(), Created: ensured.Created}, err
}

// Grant 修改 shared workspace 成员的 read/write/none 授权。
func (s *Service) Grant(
	ctx context.Context,
	workspaceID string,
	ownerUserID string,
	access string,
) (GrantResult, error) {
	workspaceID, err := normalizeWorkspaceID(workspaceID)
	if err != nil {
		return GrantResult{}, err
	}
	ownerUserID = strings.TrimSpace(ownerUserID)
	if ownerUserID == "" || ownerUserID == "." || ownerUserID == ".." ||
		appfs.UserPathSegment(ownerUserID) != ownerUserID {
		return GrantResult{}, ErrInvalidOwnerUserID
	}
	access = strings.ToLower(strings.TrimSpace(access))
	switch access {
	case "read", "write", "none":
	default:
		return GrantResult{}, ErrInvalidAccess
	}
	var result GrantResult
	err = s.runJSON(ctx, []string{
		"shared-workspace-grant",
		"--workspace", workspaceID,
		"--owner", ownerUserID,
		"--access", access,
	}, &result)
	if err != nil {
		return GrantResult{}, err
	}
	if !result.Changed || s.runtimeCloser == nil {
		return result, nil
	}

	// ACL 已经落盘后，客户端断开不能取消安全回收，否则旧进程仍可能持有
	// 变更前的 supplementary GID。保留 trace/value，但切断取消链并设总超时。
	cleanupParent := context.WithoutCancel(ctx)
	cleanupCtx, cancel := context.WithTimeout(cleanupParent, runtimeCleanupTimeout)
	defer cancel()
	if _, err = s.runtimeCloser.CloseOwnerSessions(cleanupCtx, ownerUserID); err != nil {
		return result, fmt.Errorf("shared workspace permission updated: %w: %v", ErrRuntimeCleanup, err)
	}
	return result, nil
}

func (s *Service) runJSON(ctx context.Context, args []string, target any) error {
	payload, err := s.run(ctx, args)
	if err != nil {
		return err
	}
	if err = json.Unmarshal(payload, target); err != nil {
		return fmt.Errorf("decode launcher response: %w", err)
	}
	return nil
}

func (s *Service) run(ctx context.Context, args []string) ([]byte, error) {
	if s.runCommand == nil {
		return s.executeLauncher(ctx, args)
	}
	return s.runCommand(ctx, args)
}

// Available 表示宿主已启用并配置可执行的 shared workspace ACL 控制面。
func (s *Service) Available() bool {
	return s != nil && controlPlaneAvailable(runtime.GOOS, s.config)
}

func controlPlaneAvailable(platform string, cfg config.Config) bool {
	if platform != "linux" || !strings.EqualFold(strings.TrimSpace(cfg.RuntimeIsolationMode), "enforce") {
		return false
	}
	path := strings.TrimSpace(cfg.RuntimeLauncherPath)
	if !filepath.IsAbs(path) {
		return false
	}
	info, err := os.Stat(path)
	return err == nil && info.Mode().IsRegular() && info.Mode().Perm()&0111 != 0
}

func (s *Service) executeLauncher(ctx context.Context, args []string) ([]byte, error) {
	if !s.Available() {
		return nil, ErrUnavailable
	}
	launcherPath := strings.TrimSpace(s.config.RuntimeLauncherPath)
	command := exec.CommandContext(ctx, launcherPath, args...)
	command.Env = []string{
		"PATH=/usr/bin:/bin",
		"LANG=C",
	}
	var stdout bytes.Buffer
	var stderr bytes.Buffer
	command.Stdout = &stdout
	command.Stderr = &stderr
	if err := command.Run(); err != nil {
		detail := strings.TrimSpace(stderr.String())
		if detail != "" {
			return nil, fmt.Errorf("runtime launcher: %s: %w", detail, err)
		}
		return nil, fmt.Errorf("runtime launcher: %w", err)
	}
	return stdout.Bytes(), nil
}

func normalizeWorkspaceID(value string) (string, error) {
	value = strings.TrimSpace(value)
	if value == "" || len(value) > 128 || value == "." || value == ".." ||
		appfs.UserPathSegment(value) != value ||
		strings.ContainsAny(value, `/\`) {
		return "", ErrInvalidWorkspaceID
	}
	return value, nil
}
