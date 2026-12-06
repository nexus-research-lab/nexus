// INPUT: owner 作用域的项目 ID、工作目录内的相对目录 / 路径，以及项目记忆目录内的记忆文档与读取基线 revision。
// OUTPUT: 工作目录的只读浏览（单目录列举、整文件读取）与项目记忆的快照、读取、条件写入、删除。
// POS: 项目文件面的唯一入口；规则沿用 service/workspace.Files，本文件只按项目打开根，不写工作目录。
package project

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"

	"github.com/nexus-research-lab/nexus/internal/infra/appfs"
	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	"github.com/nexus-research-lab/nexus/internal/infra/confinedfs"
	workspacesvc "github.com/nexus-research-lab/nexus/internal/service/workspace"
)

// ErrWorkDirMissing 表示项目工作目录当前不可用，需要重新指定。
var ErrWorkDirMissing = errors.New("project work dir is missing")

// ListWorkDir 列举工作目录里的一个目录；dir 为空时是根。
func (s *Service) ListWorkDir(ctx context.Context, projectID string, dir string) (*workspacesvc.DirectoryListing, error) {
	var listing *workspacesvc.DirectoryListing
	err := s.withWorkDir(ctx, projectID, func(files workspacesvc.Files) (err error) {
		listing, err = files.ListDirectory(ctx, dir)
		return err
	})
	return listing, err
}

// ReadWorkDirFile 读取工作目录里一个文件的正文，供浏览预览。
func (s *Service) ReadWorkDirFile(ctx context.Context, projectID string, path string) (*workspacesvc.FileContent, error) {
	var content *workspacesvc.FileContent
	err := s.withWorkDir(ctx, projectID, func(files workspacesvc.Files) (err error) {
		content, err = files.ReadFile(path)
		return err
	})
	return content, err
}

// OpenWorkDirFileForDownload 无符号链接地打开项目工作目录里的普通文件，供下载与内联预览（调用方关闭 fd）。
func (s *Service) OpenWorkDirFileForDownload(ctx context.Context, projectID string, path string) (*os.File, string, error) {
	var (
		file     *os.File
		fileName string
	)
	err := s.withWorkDir(ctx, projectID, func(files workspacesvc.Files) (err error) {
		file, fileName, err = files.OpenFileForDownload(path)
		return err
	})
	return file, fileName, err
}

// RevealWorkDirFileInFolder 在桌面端文件管理器中定位项目工作目录里的文件。
func (s *Service) RevealWorkDirFileInFolder(ctx context.Context, projectID string, path string) (string, error) {
	var filePath string
	err := s.withWorkDir(ctx, projectID, func(files workspacesvc.Files) error {
		resolved, _, err := files.ResolveFileForDownload(path)
		if err != nil {
			return err
		}
		if err = workspacesvc.RevealLocalFileInFolder(ctx, s.appMode, resolved); err != nil {
			return err
		}
		filePath = resolved
		return nil
	})
	return filePath, err
}

// MemorySnapshot 读取项目记忆目录的记忆布局。
func (s *Service) MemorySnapshot(ctx context.Context, projectID string) (*workspacesvc.MemorySnapshot, error) {
	var snapshot *workspacesvc.MemorySnapshot
	err := s.withMemoryDir(ctx, projectID, func(files workspacesvc.Files) error {
		snapshot = files.MemorySnapshot(ctx)
		return nil
	})
	return snapshot, err
}

// ReadMemoryFile 读取一份项目记忆文档。
func (s *Service) ReadMemoryFile(ctx context.Context, projectID string, path string) (*workspacesvc.FileContent, error) {
	var content *workspacesvc.FileContent
	err := s.withMemoryDir(ctx, projectID, func(files workspacesvc.Files) (err error) {
		content, err = files.ReadFile(path)
		return err
	})
	return content, err
}

// WriteMemoryFile 条件写入一份项目记忆文档；基线过期时返回 workspace.ErrFileRevisionConflict。
func (s *Service) WriteMemoryFile(
	ctx context.Context,
	projectID string,
	path string,
	content string,
	expectedRevision *string,
) (*workspacesvc.FileContent, error) {
	var written *workspacesvc.FileContent
	err := s.withMemoryDir(ctx, projectID, func(files workspacesvc.Files) (err error) {
		written, err = files.WriteFileIfRevision(path, content, expectedRevision)
		return err
	})
	return written, err
}

// DeleteMemoryDocument 删除 memory/ 下的一份正文记忆并同步清理索引。
func (s *Service) DeleteMemoryDocument(ctx context.Context, projectID string, path string) error {
	return s.withMemoryDir(ctx, projectID, func(files workspacesvc.Files) error {
		_, err := files.DeleteMemoryDocument(path)
		return err
	})
}

// withWorkDir 打开项目工作目录；目录不在时返回 ErrWorkDirMissing。
func (s *Service) withWorkDir(ctx context.Context, projectID string, use func(workspacesvc.Files) error) error {
	value, err := s.repo.Get(ctx, authctx.OwnerUserID(ctx), projectID)
	if err != nil {
		return err
	}
	root, err := confinedfs.Open(value.WorkDir)
	if errors.Is(err, fs.ErrNotExist) {
		return ErrWorkDirMissing
	}
	if err != nil {
		return err
	}
	defer root.Close()
	return use(workspacesvc.NewFiles(root, value.WorkDir))
}

// withMemoryDir 打开项目状态目录下的 memory/；缺失时补建。
func (s *Service) withMemoryDir(ctx context.Context, projectID string, use func(workspacesvc.Files) error) error {
	ownerUserID := authctx.OwnerUserID(ctx)
	if _, err := s.repo.Get(ctx, ownerUserID, projectID); err != nil {
		return err
	}
	ownerRoot, err := openOwnerRoot(ownerUserID)
	if err != nil {
		return err
	}
	defer ownerRoot.Close()
	relative := stateRelative(projectID, stateMemoryDir)
	root, err := ownerRoot.OpenOrCreateRootNoSymlink(relative, appfs.RuntimeCollaborativeDirectoryMode(0o700))
	if err != nil {
		return err
	}
	defer root.Close()
	return use(workspacesvc.NewFiles(root, filepath.Join(appfs.UserDataRoot(ownerUserID), relative)))
}
