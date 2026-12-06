// INPUT: 已验证 Agent 或调用方已打开的文件根（Files）、相对路径、正文与可选的读取基线 revision。
// OUTPUT: 原子文件修改、稳定新 revision，或可证明未落盘的 revision conflict。
// POS: workspace 文件修改边界；Memory 等并发敏感客户端在此执行条件写入。
package workspace

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/infra/confinedfs"
)

// UpdateFile 更新 workspace 文件内容。
func (s *Service) UpdateFile(ctx context.Context, agentID string, relativePath string, content string) (*FileContent, error) {
	return s.UpdateFileIfRevision(ctx, agentID, relativePath, content, nil)
}

// UpdateFileIfRevision 更新 workspace 文件内容。
//
// expectedRevision 为 nil 时保留旧客户端的无条件写入语义；非 nil 时只有当前正文
// 与读取基线完全一致才提交。比较与 API 写入由短分片锁串行化，外部 runtime 在比较
// 前已经完成的写入会稳定返回 ErrFileRevisionConflict，调用方不得自动重放。
func (s *Service) UpdateFileIfRevision(
	ctx context.Context,
	agentID string,
	relativePath string,
	content string,
	expectedRevision *string,
) (*FileContent, error) {
	if int64(len(content)) > workspaceWholeFileMaxBytes {
		return nil, ErrFileTooLarge
	}
	agentValue, err := s.ensureAgentWorkspace(ctx, agentID)
	if err != nil {
		return nil, err
	}
	_, normalizedPath, err := resolveWorkspacePath(agentValue.WorkspacePath, relativePath)
	if err != nil {
		return nil, invalidWorkspaceMutation(err)
	}
	confinedRoot, err := s.openAgentWorkspace(agentValue, false)
	if err != nil {
		return nil, err
	}
	defer confinedRoot.Close()
	unlock := s.lockFileMutation(agentValue.AgentID, normalizedPath)
	defer unlock()
	return s.agentFiles(agentValue, confinedRoot).WriteFileIfRevision(normalizedPath, content, expectedRevision)
}

// WriteFileIfRevision 原子写入根下一个普通文件；expectedRevision 非 nil 时只有正文仍等于读取基线才提交，
// 否则返回 ErrFileRevisionConflict，调用方不得自动重放。并发串行由调用方负责（Agent workspace 用分片锁）。
func (f Files) WriteFileIfRevision(relativePath string, content string, expectedRevision *string) (*FileContent, error) {
	if int64(len(content)) > workspaceWholeFileMaxBytes {
		return nil, ErrFileTooLarge
	}
	_, normalizedPath, err := resolveWorkspacePath(f.rootPath, relativePath)
	if err != nil {
		return nil, invalidWorkspaceMutation(err)
	}
	confinedRoot := f.root
	if existingInfo, statErr := confinedRoot.Lstat(normalizedPath); statErr == nil {
		if existingInfo.Mode()&os.ModeSymlink != 0 || !existingInfo.Mode().IsRegular() {
			return nil, invalidWorkspaceMutation(errors.New("只能修改普通文件"))
		}
	} else if !os.IsNotExist(statErr) {
		return nil, mapWorkspaceMutationError(statErr)
	}
	var expectedContent []byte
	if expectedRevision != nil {
		currentContent, readErr := readWorkspaceWholeFile(confinedRoot, normalizedPath)
		if errors.Is(readErr, ErrFileNotFound) {
			return nil, ErrFileRevisionConflict
		}
		if readErr != nil {
			return nil, mapWorkspaceMutationError(readErr)
		}
		if workspaceFileRevision(currentContent) != strings.TrimSpace(*expectedRevision) {
			return nil, ErrFileRevisionConflict
		}
		expectedContent = currentContent
	}
	if err = confinedRoot.MkdirAll(filepath.Dir(normalizedPath), workspaceDirectoryMode()); err != nil {
		return nil, mapWorkspaceMutationError(err)
	}
	if expectedRevision == nil {
		f.observer.suppress(normalizedPath)
		if err = confinedRoot.WriteFileAtomic(normalizedPath, []byte(content), workspaceFileMode()); err != nil {
			return nil, mapWorkspaceMutationError(err)
		}
	} else {
		var committed bool
		committed, err = confinedRoot.WriteFileAtomicIfContent(
			normalizedPath,
			[]byte(content),
			expectedContent,
			workspaceFileMode(),
		)
		if err != nil {
			return nil, mapWorkspaceMutationError(err)
		}
		if !committed {
			return nil, ErrFileRevisionConflict
		}
	}
	f.observer.wrote(normalizedPath, content)
	return &FileContent{
		Path:     normalizedPath,
		Content:  content,
		Revision: workspaceFileRevision([]byte(content)),
	}, nil
}

func workspaceFileRevision(content []byte) string {
	digest := sha256.Sum256(content)
	return "sha256:" + hex.EncodeToString(digest[:])
}

// CreateEntry 创建文件或目录。
func (s *Service) CreateEntry(ctx context.Context, agentID string, relativePath string, entryType string, content string) (*EntryMutationResponse, error) {
	agentValue, err := s.ensureAgentWorkspace(ctx, agentID)
	if err != nil {
		return nil, err
	}
	confinedRoot, err := s.openAgentWorkspace(agentValue, false)
	if err != nil {
		return nil, err
	}
	defer confinedRoot.Close()
	return s.agentFiles(agentValue, confinedRoot).CreateEntry(relativePath, entryType, content)
}

// CreateEntry 在已打开文件根下创建普通文件或目录。
func (f Files) CreateEntry(relativePath string, entryType string, content string) (*EntryMutationResponse, error) {
	entryType = strings.TrimSpace(entryType)
	if entryType == "file" && int64(len(content)) > workspaceWholeFileMaxBytes {
		return nil, ErrFileTooLarge
	}
	_, normalizedPath, err := resolveWorkspacePath(f.rootPath, relativePath)
	if err != nil {
		return nil, invalidWorkspaceMutation(err)
	}
	confinedRoot := f.root
	if _, err = confinedRoot.Lstat(normalizedPath); err == nil {
		return nil, invalidWorkspaceMutation(errors.New("目标已存在"))
	} else if !os.IsNotExist(err) {
		return nil, mapWorkspaceMutationError(err)
	}
	switch entryType {
	case "directory":
		err = confinedRoot.MkdirAll(normalizedPath, workspaceDirectoryMode())
	case "file":
		f.observer.suppress(normalizedPath)
		if err = confinedRoot.MkdirAll(filepath.Dir(normalizedPath), workspaceDirectoryMode()); err != nil {
			return nil, mapWorkspaceMutationError(err)
		}
		err = confinedRoot.WriteFileAtomic(normalizedPath, []byte(content), workspaceFileMode())
	default:
		return nil, invalidWorkspaceMutation(errors.New("仅支持创建 file 或 directory"))
	}
	if err != nil {
		return nil, mapWorkspaceMutationError(err)
	}
	if entryType == "file" {
		f.observer.wrote(normalizedPath, content)
	}
	return &EntryMutationResponse{Path: normalizedPath}, nil
}

// RenameEntry 重命名 workspace 条目。
func (s *Service) RenameEntry(ctx context.Context, agentID string, relativePath string, newPath string) (*EntryRenameResponse, error) {
	agentValue, err := s.ensureAgentWorkspace(ctx, agentID)
	if err != nil {
		return nil, err
	}
	confinedRoot, err := s.openAgentWorkspace(agentValue, false)
	if err != nil {
		return nil, err
	}
	defer confinedRoot.Close()
	return s.agentFiles(agentValue, confinedRoot).RenameEntry(relativePath, newPath)
}

// RenameEntry 在已打开文件根内重命名文件或目录。
func (f Files) RenameEntry(relativePath string, newPath string) (*EntryRenameResponse, error) {
	rename := workspaceEntryRename{
		observer:      f.observer,
		workspacePath: f.rootPath,
		confinedRoot:  f.root,
	}
	return rename.run(relativePath, newPath)
}

type workspaceEntryRename struct {
	observer         fileObserver
	workspacePath    string
	confinedRoot     *confinedfs.Root
	sourcePath       string
	targetPath       string
	normalizedSource string
	normalizedTarget string
	sourceInfo       fs.FileInfo
	fileContent      *string
}

func (r *workspaceEntryRename) run(relativePath string, newPath string) (*EntryRenameResponse, error) {
	if err := r.resolvePaths(relativePath, newPath); err != nil {
		return nil, invalidWorkspaceMutation(err)
	}
	if r.confinedRoot == nil {
		return nil, errors.New("workspace root is unavailable")
	}
	if err := r.validateMove(); err != nil {
		return nil, err
	}
	r.captureFileContent()
	r.suppressFileWatchers()
	if r.isDir() {
		r.observer.unwatchSubtree(r.normalizedSource)
	}
	if err := r.move(); err != nil {
		if r.isDir() {
			r.observer.rewatchSubtree(r.normalizedSource)
		}
		if mapped := mapWorkspacePathError(err); errors.Is(mapped, ErrPathInvalid) {
			return nil, invalidWorkspaceMutation(mapped)
		}
		return nil, err
	}
	if r.isDir() {
		r.observer.rewatchSubtree(r.normalizedTarget)
	}
	r.emitFileMove()
	return &EntryRenameResponse{Path: r.normalizedSource, NewPath: r.normalizedTarget}, nil
}

func (r *workspaceEntryRename) resolvePaths(relativePath string, newPath string) error {
	var err error
	r.sourcePath, r.normalizedSource, err = resolveWorkspacePath(r.workspacePath, relativePath)
	if err != nil {
		return err
	}
	r.targetPath, r.normalizedTarget, err = resolveWorkspacePath(r.workspacePath, newPath)
	return err
}

func (r *workspaceEntryRename) validateMove() error {
	if r.normalizedSource == r.normalizedTarget {
		return invalidWorkspaceMutation(errors.New("新旧路径不能相同"))
	}
	info, err := r.confinedRoot.Lstat(r.normalizedSource)
	if os.IsNotExist(err) {
		return ErrFileNotFound
	}
	if err != nil {
		if mapped := mapWorkspacePathError(err); errors.Is(mapped, ErrPathInvalid) {
			return invalidWorkspaceMutation(mapped)
		}
		return err
	}
	if !info.IsDir() && !info.Mode().IsRegular() {
		return invalidWorkspaceMutation(errors.New("只能重命名普通文件或目录"))
	}
	r.sourceInfo = info
	if _, err = r.confinedRoot.Lstat(r.normalizedTarget); err == nil {
		return invalidWorkspaceMutation(errors.New("目标已存在"))
	}
	if !os.IsNotExist(err) {
		if mapped := mapWorkspacePathError(err); errors.Is(mapped, ErrPathInvalid) {
			return invalidWorkspaceMutation(mapped)
		}
		return err
	}
	return nil
}

func (r *workspaceEntryRename) captureFileContent() {
	if !r.isFile() {
		return
	}
	content, err := readWorkspaceWholeFile(r.confinedRoot, r.normalizedSource)
	if err != nil {
		return
	}
	text := string(content)
	r.fileContent = &text
}

func (r *workspaceEntryRename) suppressFileWatchers() {
	if !r.isFile() {
		return
	}
	r.observer.suppress(r.normalizedSource)
	r.observer.suppress(r.normalizedTarget)
}

func (r *workspaceEntryRename) move() error {
	if err := r.confinedRoot.MkdirAll(filepath.Dir(r.normalizedTarget), workspaceDirectoryMode()); err != nil {
		return err
	}
	return r.confinedRoot.Rename(r.normalizedSource, r.normalizedTarget)
}

func (r *workspaceEntryRename) emitFileMove() {
	if !r.isFile() {
		return
	}
	r.observer.deleted(r.normalizedSource)
	if r.fileContent != nil {
		r.observer.wrote(r.normalizedTarget, *r.fileContent)
	}
}

func (r *workspaceEntryRename) isFile() bool {
	return r.sourceInfo != nil && r.sourceInfo.Mode().IsRegular()
}

func (r *workspaceEntryRename) isDir() bool {
	return r.sourceInfo != nil && r.sourceInfo.IsDir()
}

// DeleteEntry 删除 workspace 条目。
func (s *Service) DeleteEntry(ctx context.Context, agentID string, relativePath string) (*EntryMutationResponse, error) {
	agentValue, err := s.ensureAgentWorkspace(ctx, agentID)
	if err != nil {
		return nil, err
	}
	_, normalizedPath, err := resolveWorkspacePath(agentValue.WorkspacePath, relativePath)
	if err != nil {
		return nil, invalidWorkspaceMutation(err)
	}
	if strings.EqualFold(normalizedPath, memoryEntrypointName) {
		return nil, invalidWorkspaceMutation(errors.New("MEMORY.md 是记忆索引，不能通过通用文件接口删除"))
	}
	confinedRoot, err := s.openAgentWorkspace(agentValue, false)
	if err != nil {
		return nil, err
	}
	defer confinedRoot.Close()
	info, err := confinedRoot.Lstat(normalizedPath)
	if os.IsNotExist(err) {
		return nil, ErrFileNotFound
	}
	if err != nil {
		if mapped := mapWorkspacePathError(err); errors.Is(mapped, ErrPathInvalid) {
			return nil, invalidWorkspaceMutation(mapped)
		}
		return nil, err
	}
	if strings.EqualFold(normalizedPath, memoryDirectoryName) {
		return nil, invalidWorkspaceMutation(errors.New("记忆目录不能整体删除，请逐个删除记忆正文"))
	}
	if strings.HasPrefix(strings.ToLower(normalizedPath), memoryDirectoryName+"/") {
		if info.IsDir() {
			return nil, invalidWorkspaceMutation(errors.New("记忆目录不能整体删除，请逐个删除记忆正文"))
		}
		return s.DeleteMemoryDocument(ctx, agentID, normalizedPath)
	}
	return s.agentFiles(agentValue, confinedRoot).deleteEntryWithInfo(normalizedPath, info)
}

// DeleteEntry 在已打开文件根下删除普通文件或目录（不含 Agent workspace 专属的记忆索引保护）。
func (f Files) DeleteEntry(relativePath string) (*EntryMutationResponse, error) {
	_, normalizedPath, err := resolveWorkspacePath(f.rootPath, relativePath)
	if err != nil {
		return nil, invalidWorkspaceMutation(err)
	}
	info, err := f.root.Lstat(normalizedPath)
	if os.IsNotExist(err) {
		return nil, ErrFileNotFound
	}
	if err != nil {
		if mapped := mapWorkspacePathError(err); errors.Is(mapped, ErrPathInvalid) {
			return nil, invalidWorkspaceMutation(mapped)
		}
		return nil, err
	}
	return f.deleteEntryWithInfo(normalizedPath, info)
}

func (f Files) deleteEntryWithInfo(normalizedPath string, info fs.FileInfo) (*EntryMutationResponse, error) {
	if info != nil {
		if info.IsDir() {
			f.observer.unwatchSubtree(normalizedPath)
		} else {
			f.observer.suppress(normalizedPath)
		}
	}
	var err error
	if info.IsDir() {
		err = f.root.RemoveAll(normalizedPath)
	} else {
		err = f.root.Remove(normalizedPath)
	}
	if err != nil {
		if info != nil && info.IsDir() {
			f.observer.rewatchSubtree(normalizedPath)
		}
		return nil, mapWorkspaceMutationError(err)
	}
	if info != nil && !info.IsDir() {
		f.observer.deleted(normalizedPath)
	}
	return &EntryMutationResponse{Path: normalizedPath}, nil
}
