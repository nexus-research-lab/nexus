// INPUT: 已验证 Agent 或调用方已打开的文件根（Files）、相对目录/查询串/路径列表与 confined-fd 只读根。
// OUTPUT: 单目录浅层条目（含 has_children 探测）、有界剪枝搜索结果与批量路径 stat。
// POS: workspace 高性能目录与检索边界；不递归扫描整个仓库，也不跨符号链接越出根。
package workspace

import (
	"cmp"
	"context"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/infra/confinedfs"
)

const (
	workspaceTreeMaxEntries    = 2000
	workspaceSearchDefaultCap  = 50
	workspaceSearchMaxCap      = 200
	workspaceSearchMaxVisited  = 20000
	workspaceStatMaxPaths      = 100
	workspaceChildProbeReadCap = 32
)

// ListDirectory 按需列举单个 workspace 目录的直接子项，不递归展开子目录。
func (s *Service) ListDirectory(
	ctx context.Context,
	agentID string,
	dirPath string,
) (*DirectoryListing, error) {
	agentValue, err := s.agents.GetAgent(ctx, strings.TrimSpace(agentID))
	if err != nil {
		return nil, err
	}
	confinedRoot, err := s.openAgentWorkspace(agentValue, false)
	if err != nil {
		return nil, err
	}
	defer confinedRoot.Close()
	return NewFiles(confinedRoot, agentValue.WorkspacePath).ListDirectory(ctx, dirPath)
}

// ListDirectory 列举根下单个目录的直接子项，不递归展开子目录。
func (f Files) ListDirectory(ctx context.Context, dirPath string) (*DirectoryListing, error) {
	normalizedDir, err := normalizeDirectoryQuery(f.rootPath, dirPath)
	if err != nil {
		return nil, err
	}
	confinedRoot := f.root
	targetRoot := confinedRoot
	if normalizedDir != "" {
		subRoot, openErr := confinedRoot.OpenRootNoSymlink(normalizedDir)
		if os.IsNotExist(openErr) {
			return nil, ErrFileNotFound
		}
		if openErr != nil {
			return nil, mapWorkspacePathError(openErr)
		}
		defer subRoot.Close()
		targetRoot = subRoot
	}

	dirFile, err := targetRoot.Open(".")
	if err != nil {
		return nil, err
	}
	defer dirFile.Close()

	dirEntries, readErr := dirFile.ReadDir(workspaceTreeMaxEntries + 1)
	if readErr != nil && !errors.Is(readErr, io.EOF) {
		return nil, readErr
	}

	truncated := len(dirEntries) > workspaceTreeMaxEntries
	if truncated {
		dirEntries = dirEntries[:workspaceTreeMaxEntries]
	}

	depth := 1
	if normalizedDir != "" {
		depth = strings.Count(normalizedDir, "/") + 2
	}

	entries := make([]FileEntry, 0, len(dirEntries))
	for _, dirEntry := range dirEntries {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if dirEntry == nil || dirEntry.Type()&os.ModeSymlink != 0 {
			continue
		}
		name := dirEntry.Name()
		relativePath := name
		if normalizedDir != "" {
			relativePath = normalizedDir + "/" + name
		}
		if shouldHideWorkspaceEntry(relativePath) {
			continue
		}
		info, infoErr := dirEntry.Info()
		if infoErr != nil {
			if os.IsNotExist(infoErr) || os.IsPermission(infoErr) {
				continue
			}
			return nil, infoErr
		}
		if !info.IsDir() && !info.Mode().IsRegular() {
			continue
		}
		item := FileEntry{
			Path:       relativePath,
			Name:       name,
			IsDir:      info.IsDir(),
			ModifiedAt: info.ModTime().Format(time.RFC3339),
			Depth:      depth,
		}
		if info.IsDir() {
			hasChildren := probeVisibleChild(targetRoot, name, relativePath)
			item.HasChildren = &hasChildren
		} else {
			size := info.Size()
			item.Size = &size
		}
		entries = append(entries, item)
	}

	sortDirectoryEntries(entries)
	return &DirectoryListing{
		Dir:       normalizedDir,
		Entries:   entries,
		Truncated: truncated,
	}, nil
}

// SearchFiles 对 workspace 做剪枝且有界的路径/文件名搜索，供 Omnibox 与快速筛选使用。
func (s *Service) SearchFiles(
	ctx context.Context,
	agentID string,
	query string,
	limit int,
) (*SearchResult, error) {
	agentValue, err := s.agents.GetAgent(ctx, strings.TrimSpace(agentID))
	if err != nil {
		return nil, err
	}
	confinedRoot, err := s.openAgentWorkspace(agentValue, false)
	if err != nil {
		return nil, err
	}
	defer confinedRoot.Close()
	return s.agentFiles(agentValue, confinedRoot).SearchFiles(ctx, query, limit)
}

// SearchFiles 对已打开文件根做剪枝且有界的路径/文件名搜索，供 Agent workspace 与项目工作目录共用。
func (f Files) SearchFiles(ctx context.Context, query string, limit int) (*SearchResult, error) {
	trimmedQuery := strings.TrimSpace(query)
	if limit <= 0 {
		limit = workspaceSearchDefaultCap
	}
	if limit > workspaceSearchMaxCap {
		limit = workspaceSearchMaxCap
	}
	if trimmedQuery == "" {
		return &SearchResult{
			Query:   "",
			Entries: []FileEntry{},
		}, nil
	}

	confinedRoot := f.root
	lowerQuery := strings.ToLower(trimmedQuery)
	type scoredEntry struct {
		entry FileEntry
		score int
	}
	// 收集略多于 limit 的候选再排序，确保短文件名精确前缀优先于深层命中。
	candidateCap := limit * 4
	if candidateCap > workspaceSearchMaxCap*2 {
		candidateCap = workspaceSearchMaxCap * 2
	}
	matches := make([]scoredEntry, 0, min(limit, 32))
	visited := 0
	truncated := false
	stopWalk := errors.New("workspace search bounded stop")

	walkErr := confinedRoot.Walk(".", func(path string, dirEntry fs.DirEntry, err error) error {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err != nil {
			return handleWorkspaceWalkError(path, dirEntry, err)
		}
		if path == "." || dirEntry == nil {
			return nil
		}
		if dirEntry.Type()&os.ModeSymlink != 0 {
			if dirEntry.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		normalizedPath := filepath.ToSlash(path)
		if shouldSkipWorkspaceTraversal(normalizedPath) {
			if dirEntry.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		visited++
		if visited > workspaceSearchMaxVisited {
			truncated = true
			return stopWalk
		}
		if dirEntry.IsDir() {
			return nil
		}
		score := scoreWorkspaceSearchMatch(normalizedPath, dirEntry.Name(), lowerQuery)
		if score == 0 {
			return nil
		}
		info, infoErr := dirEntry.Info()
		if infoErr != nil {
			return handleWorkspaceWalkError(path, dirEntry, infoErr)
		}
		if !info.Mode().IsRegular() {
			return nil
		}
		size := info.Size()
		matches = append(matches, scoredEntry{
			entry: FileEntry{
				Path:       normalizedPath,
				Name:       info.Name(),
				IsDir:      false,
				Size:       &size,
				ModifiedAt: info.ModTime().Format(time.RFC3339),
				Depth:      strings.Count(normalizedPath, "/") + 1,
			},
			score: score,
		})
		if len(matches) >= candidateCap {
			truncated = true
			return stopWalk
		}
		return nil
	})
	if walkErr != nil && !errors.Is(walkErr, stopWalk) {
		return nil, walkErr
	}

	slices.SortFunc(matches, func(left scoredEntry, right scoredEntry) int {
		if left.score != right.score {
			return cmp.Compare(right.score, left.score)
		}
		if left.entry.Depth != right.entry.Depth {
			return cmp.Compare(left.entry.Depth, right.entry.Depth)
		}
		return cmp.Compare(left.entry.Path, right.entry.Path)
	})
	if len(matches) > limit {
		matches = matches[:limit]
		truncated = true
	}

	entries := make([]FileEntry, len(matches))
	for i, match := range matches {
		entries[i] = match.entry
	}
	return &SearchResult{
		Query:     trimmedQuery,
		Entries:   entries,
		Truncated: truncated,
	}, nil
}

// StatPaths 批量检查若干相对路径的存在性与基础元数据，替代全量树拉取。
func (s *Service) StatPaths(
	ctx context.Context,
	agentID string,
	paths []string,
) ([]StatEntry, error) {
	agentValue, err := s.agents.GetAgent(ctx, strings.TrimSpace(agentID))
	if err != nil {
		return nil, err
	}
	if len(paths) > workspaceStatMaxPaths {
		return nil, errors.New("单次路径检查数量超出上限")
	}
	if len(paths) == 0 {
		return []StatEntry{}, nil
	}
	confinedRoot, err := s.openAgentWorkspace(agentValue, false)
	if err != nil {
		return nil, err
	}
	defer confinedRoot.Close()

	results := make([]StatEntry, 0, len(paths))
	for _, rawPath := range paths {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		_, normalizedPath, pathErr := resolveWorkspacePath(agentValue.WorkspacePath, rawPath)
		if pathErr != nil || shouldHideWorkspaceEntry(normalizedPath) {
			results = append(results, StatEntry{
				Path:   rawPath,
				Exists: false,
			})
			continue
		}
		info, statErr := confinedRoot.Lstat(normalizedPath)
		if statErr != nil || info == nil || info.Mode()&os.ModeSymlink != 0 || (!info.IsDir() && !info.Mode().IsRegular()) {
			results = append(results, StatEntry{
				Path:   normalizedPath,
				Exists: false,
			})
			continue
		}
		entry := StatEntry{
			Path:       normalizedPath,
			Exists:     true,
			IsDir:      info.IsDir(),
			ModifiedAt: info.ModTime().Format(time.RFC3339),
		}
		if !info.IsDir() {
			size := info.Size()
			entry.Size = &size
		}
		results = append(results, entry)
	}
	return results, nil
}

// normalizeDirectoryQuery 校验并返回规范化后的目录相对路径；根目录返回空串。
func normalizeDirectoryQuery(workspacePath string, rawDir string) (string, error) {
	normalized := strings.ReplaceAll(strings.TrimSpace(rawDir), "\\", "/")
	normalized = strings.Trim(normalized, "/")
	if normalized == "" || normalized == "." {
		return "", nil
	}
	_, resolved, err := resolveWorkspacePath(workspacePath, normalized)
	if err != nil {
		return "", err
	}
	if shouldHideWorkspaceEntry(resolved) {
		return "", ErrFileNotFound
	}
	return resolved, nil
}

// probeVisibleChild 以 O(1) 有界读取检查子目录是否至少包含一个可见非符号链接条目。
func probeVisibleChild(parentRoot *confinedfs.Root, childName string, childRelativePath string) bool {
	childRoot, err := parentRoot.OpenRootNoSymlink(childName)
	if err != nil {
		return false
	}
	defer childRoot.Close()
	dirFile, err := childRoot.Open(".")
	if err != nil {
		return false
	}
	defer dirFile.Close()

	for {
		batch, readErr := dirFile.ReadDir(workspaceChildProbeReadCap)
		for _, entry := range batch {
			if entry == nil || entry.Type()&os.ModeSymlink != 0 {
				continue
			}
			entryRel := childRelativePath + "/" + entry.Name()
			if !shouldHideWorkspaceEntry(entryRel) {
				return true
			}
		}
		if readErr != nil || len(batch) < workspaceChildProbeReadCap {
			return false
		}
	}
}

func sortDirectoryEntries(entries []FileEntry) {
	slices.SortFunc(entries, func(left FileEntry, right FileEntry) int {
		if left.IsDir != right.IsDir {
			if left.IsDir {
				return -1
			}
			return 1
		}
		if folded := cmp.Compare(strings.ToLower(left.Name), strings.ToLower(right.Name)); folded != 0 {
			return folded
		}
		return cmp.Compare(left.Name, right.Name)
	})
}

func scoreWorkspaceSearchMatch(relativePath string, name string, lowerQuery string) int {
	lowerName := strings.ToLower(name)
	if lowerName == lowerQuery {
		return 100
	}
	if strings.HasPrefix(lowerName, lowerQuery) {
		return 80
	}
	if strings.Contains(lowerName, lowerQuery) {
		return 60
	}
	if strings.Contains(strings.ToLower(relativePath), lowerQuery) {
		return 40
	}
	return 0
}
