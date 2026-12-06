// INPUT: Owner-scoped Agent identity and an explicit list of completed deliverables.
// OUTPUT: Validated canonical paths in that Agent's workspace; no directory-wide inference.
// POS: File delivery validation shared by runtime tools; the message owns persistence and provenance.
package workspace

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/infra/confinedfs"
)

// ValidateDeliverables checks the entire batch before returning any file evidence.
// It does not claim that filesystem existence proves authorship: delivery is explicit.
// workspacePath 为宿主解析的本轮有效工作目录（项目会话覆盖为项目 WorkDir）；为空或与 Agent.WorkspacePath 相同时沿用 Agent workspace 校验。
func (s *Service) ValidateDeliverables(ctx context.Context, agentID, workspacePath string, paths []string) ([]string, error) {
	if len(paths) == 0 || len(paths) > 32 {
		return nil, errors.New("deliver between 1 and 32 files")
	}
	agent, err := s.agents.GetAgent(ctx, strings.TrimSpace(agentID))
	if err != nil {
		return nil, err
	}
	effectiveWorkspace := strings.TrimSpace(workspacePath)
	if effectiveWorkspace == "" || filepath.Clean(effectiveWorkspace) == filepath.Clean(agent.WorkspacePath) {
		root, err := s.openAgentWorkspace(agent, false)
		if err != nil {
			return nil, err
		}
		defer root.Close()
		return validateDeliverablePaths(ctx, root, agent.WorkspacePath, paths)
	}
	if !filepath.IsAbs(effectiveWorkspace) {
		return nil, errors.New("workspace path must be absolute")
	}
	effectiveWorkspace = filepath.Clean(effectiveWorkspace)
	root, err := confinedfs.Open(effectiveWorkspace)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	return validateDeliverablePaths(ctx, root, effectiveWorkspace, paths)
}

func validateDeliverablePaths(ctx context.Context, root *confinedfs.Root, workspacePath string, paths []string) ([]string, error) {
	result := make([]string, 0, len(paths))
	seen := make(map[string]bool)
	canonicalWorkspace := ""
	for _, path := range paths {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		path = strings.TrimSpace(path)
		if filepath.IsAbs(path) {
			rel, err := filepath.Rel(workspacePath, path)
			if err != nil || isRelativeEscape(rel) {
				// 宿主目录在 macOS /var -> /private/var 等符号链接别名下可能与工具上报的绝对路径前缀不同，做一次规范化对齐。
				if canonicalWorkspace == "" {
					if resolved, resolveErr := filepath.EvalSymlinks(workspacePath); resolveErr == nil {
						canonicalWorkspace = filepath.Clean(resolved)
					} else {
						canonicalWorkspace = filepath.Clean(workspacePath)
					}
				}
				candidate := path
				if resolved, resolveErr := filepath.EvalSymlinks(path); resolveErr == nil {
					candidate = filepath.Clean(resolved)
				}
				rel, err = filepath.Rel(canonicalWorkspace, candidate)
				if err != nil || isRelativeEscape(rel) {
					return nil, errors.New("file is outside the current workspace")
				}
			}
			path = rel
		}
		_, relative, err := resolveWorkspacePath(workspacePath, path)
		if err != nil {
			return nil, err
		}
		relative = filepath.ToSlash(filepath.Clean(relative))
		file, err := root.OpenFileNoSymlink(relative, os.O_RDONLY, 0)
		if err != nil {
			return nil, errors.New("deliverable must be an existing regular file in the current workspace")
		}
		info, statErr := file.Stat()
		_ = file.Close()
		if statErr != nil || !info.Mode().IsRegular() {
			return nil, errors.New("deliverable must be a regular file")
		}
		if !seen[relative] {
			seen[relative] = true
			result = append(result, relative)
		}
	}
	return result, nil
}

func isRelativeEscape(rel string) bool {
	cleaned := filepath.ToSlash(filepath.Clean(rel))
	return cleaned == ".." || strings.HasPrefix(cleaned, "../")
}
