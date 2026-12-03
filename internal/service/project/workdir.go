// INPUT: 客户端给的工作目录路径或候选目录名、当前部署是否要求认证。
// OUTPUT: 规范化后的绝对路径（已解析符号链接）、目录失效探测结果与服务端候选目录。
// POS: Project 工作目录规则的唯一入口；认证部署绝不接受 owner 范围外的宿主路径。
package project

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/infra/appfs"
	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	"github.com/nexus-research-lab/nexus/internal/infra/confinedfs"
	"github.com/nexus-research-lab/nexus/internal/infra/logx"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	projectstore "github.com/nexus-research-lab/nexus/internal/storage/project"
)

var (
	// ErrWorkDirRequired 表示没有给工作目录。
	ErrWorkDirRequired = errors.New("project work dir is required")
	// ErrWorkDirNotFound 表示路径不存在或不是目录。
	ErrWorkDirNotFound = errors.New("project work dir must be an existing directory")
	// ErrWorkDirOutOfScope 表示路径是系统根、Nexus 宿主目录，或在认证部署里越出 owner 的工作目录根。
	ErrWorkDirOutOfScope = errors.New("project work dir is out of the allowed scope")
	// ErrWorkDirExists 表示新建候选目录时同名目录已存在。
	ErrWorkDirExists = errors.New("project work dir already exists")
)

// resolveWorkDir 按部署形态规范化工作目录：
//   - 桌面与本地单用户：任意本机已有目录，拒绝系统根与 Nexus 宿主目录；
//   - 认证部署：只能是 owner workspace/.projects/ 之下的已有目录（不含该根本身）。
func (s *Service) resolveWorkDir(ctx context.Context, ownerUserID string, raw string) (string, error) {
	if raw == "" {
		return "", ErrWorkDirRequired
	}
	workDir, err := canonicalDir(raw)
	if err != nil {
		return "", err
	}
	if confinedWorkDirs(ctx) {
		root, rootErr := filepath.EvalSymlinks(appfs.UserProjectWorkRoot(ownerUserID))
		if rootErr != nil || !strictlyWithin(workDir, root) {
			return "", ErrWorkDirOutOfScope
		}
		return workDir, nil
	}
	if filepath.Dir(workDir) == workDir {
		return "", ErrWorkDirOutOfScope
	}
	if appDir, appErr := filepath.EvalSymlinks(appfs.AppDir()); appErr == nil &&
		(workDir == appDir || strictlyWithin(workDir, appDir) || strictlyWithin(appDir, workDir)) {
		return "", ErrWorkDirOutOfScope
	}
	return workDir, nil
}

// confinedWorkDirs 表示当前请求来自认证部署：宿主路径不再是用户能力（与 Skill local_path 同一判定）。
func confinedWorkDirs(ctx context.Context) bool {
	state, ok := authctx.StateFromContext(ctx)
	return ok && state.AuthRequired
}

func canonicalDir(raw string) (string, error) {
	if !filepath.IsAbs(raw) {
		return "", ErrWorkDirNotFound
	}
	resolved, err := filepath.EvalSymlinks(filepath.Clean(raw))
	if err != nil {
		return "", ErrWorkDirNotFound
	}
	if info, statErr := os.Stat(resolved); statErr != nil || !info.IsDir() {
		return "", ErrWorkDirNotFound
	}
	return resolved, nil
}

func strictlyWithin(path string, root string) bool {
	relative, err := filepath.Rel(root, path)
	return err == nil && relative != "." && relative != ".." &&
		!strings.HasPrefix(relative, ".."+string(filepath.Separator)) && !filepath.IsAbs(relative)
}

// refreshWorkDirState 探测工作目录是否还在，状态变化时落库；探测本身不推进 revision。
func (s *Service) refreshWorkDirState(ctx context.Context, value projectstore.Project) projectstore.Project {
	state := protocol.ProjectWorkDirOK
	if info, err := os.Stat(value.WorkDir); err != nil || !info.IsDir() {
		state = protocol.ProjectWorkDirMissing
	}
	if state == value.WorkDirState {
		return value
	}
	if err := s.repo.SetWorkDirState(ctx, value.OwnerUserID, value.ProjectID, state); err != nil {
		logx.FromContext(ctx).Warn("记录 Project 工作目录状态失败", "project_id", value.ProjectID, "err", err)
	}
	before := value
	value.WorkDirState = state
	s.applyLifecycle(ctx, before, value)
	return value
}

// WorkDirCandidates 列出 owner workspace/.projects/ 下的已有目录，标出已被项目占用的。
func (s *Service) WorkDirCandidates(ctx context.Context) ([]protocol.ProjectWorkDirCandidate, error) {
	ownerUserID := authctx.OwnerUserID(ctx)
	root := appfs.UserProjectWorkRoot(ownerUserID)
	entries, err := os.ReadDir(root)
	if errors.Is(err, fs.ErrNotExist) {
		return []protocol.ProjectWorkDirCandidate{}, nil
	}
	if err != nil {
		return nil, err
	}
	projects, err := s.repo.List(ctx, ownerUserID)
	if err != nil {
		return nil, err
	}
	used := make([]string, 0, len(projects))
	for _, value := range projects {
		used = append(used, value.WorkDir)
	}
	result := make([]protocol.ProjectWorkDirCandidate, 0, len(entries))
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		workDir, resolveErr := canonicalDir(filepath.Join(root, entry.Name()))
		if resolveErr != nil {
			continue
		}
		result = append(result, protocol.ProjectWorkDirCandidate{
			Name:    entry.Name(),
			WorkDir: workDir,
			InUse:   slices.Contains(used, workDir),
		})
	}
	return result, nil
}

// CreateWorkDirCandidate 在 owner workspace/.projects/ 下新建一个空目录，返回它作为候选。
func (s *Service) CreateWorkDirCandidate(ctx context.Context, name string) (protocol.ProjectWorkDirCandidate, error) {
	if name == "" || name == "." || name == ".." || strings.HasPrefix(name, ".") ||
		appfs.UserPathSegment(name) != name || strings.ContainsAny(name, `/\`) {
		return protocol.ProjectWorkDirCandidate{}, ErrInvalidInput
	}
	ownerUserID := authctx.OwnerUserID(ctx)
	workspaceRoot := appfs.UserWorkspaceRoot(ownerUserID)
	if err := os.MkdirAll(workspaceRoot, 0o700); err != nil {
		return protocol.ProjectWorkDirCandidate{}, err
	}
	root, err := confinedfs.Open(workspaceRoot)
	if err != nil {
		return protocol.ProjectWorkDirCandidate{}, err
	}
	defer root.Close()
	mode := appfs.RuntimeCollaborativeDirectoryMode(0o700)
	if err = root.MkdirAll(".projects", mode); err != nil {
		return protocol.ProjectWorkDirCandidate{}, err
	}
	if err = root.Mkdir(filepath.Join(".projects", name), mode); errors.Is(err, fs.ErrExist) {
		return protocol.ProjectWorkDirCandidate{}, ErrWorkDirExists
	} else if err != nil {
		return protocol.ProjectWorkDirCandidate{}, err
	}
	workDir, err := canonicalDir(filepath.Join(workspaceRoot, ".projects", name))
	if err != nil {
		return protocol.ProjectWorkDirCandidate{}, err
	}
	return protocol.ProjectWorkDirCandidate{Name: name, WorkDir: workDir}, nil
}
