// INPUT: owner 作用域的项目 ID、工作目录内的相对目录 / 路径 / 写操作参数，以及项目记忆目录内的记忆文档与读取基线 revision。
// OUTPUT: 工作目录的统一文件面（单目录列举、搜索、读/写、创建/重命名/删除、上传、下载与定位）与项目记忆的快照、读取、条件写入、删除。
// POS: 项目文件面的唯一入口；规则全部复用 service/workspace.Files，本文件只按项目打开 confinedfs 根。
package project

import (
	"context"
	"errors"
	"io"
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

// SearchWorkDir 对项目工作目录做有界路径与文件名搜索。
func (s *Service) SearchWorkDir(ctx context.Context, projectID string, query string, limit int) (*workspacesvc.SearchResult, error) {
	var result *workspacesvc.SearchResult
	err := s.withWorkDir(ctx, projectID, func(files workspacesvc.Files) (err error) {
		result, err = files.SearchFiles(ctx, query, limit)
		return err
	})
	return result, err
}

// WriteWorkDirFile 条件写入工作目录里的一个普通文件；基线过期时返回 workspace.ErrFileRevisionConflict。
func (s *Service) WriteWorkDirFile(
	ctx context.Context,
	projectID string,
	path string,
	content string,
	expectedRevision *string,
) (*workspacesvc.FileContent, error) {
	var written *workspacesvc.FileContent
	err := s.withWorkDir(ctx, projectID, func(files workspacesvc.Files) (err error) {
		written, err = files.WriteFileIfRevision(path, content, expectedRevision)
		return err
	})
	return written, err
}

// CreateWorkDirEntry 在项目工作目录中新建普通文件或目录。
func (s *Service) CreateWorkDirEntry(
	ctx context.Context,
	projectID string,
	path string,
	entryType string,
	content string,
) (*workspacesvc.EntryMutationResponse, error) {
	var created *workspacesvc.EntryMutationResponse
	err := s.withWorkDir(ctx, projectID, func(files workspacesvc.Files) (err error) {
		created, err = files.CreateEntry(path, entryType, content)
		return err
	})
	return created, err
}

// RenameWorkDirEntry 重命名项目工作目录里的文件或目录。
func (s *Service) RenameWorkDirEntry(
	ctx context.Context,
	projectID string,
	path string,
	newPath string,
) (*workspacesvc.EntryRenameResponse, error) {
	var renamed *workspacesvc.EntryRenameResponse
	err := s.withWorkDir(ctx, projectID, func(files workspacesvc.Files) (err error) {
		renamed, err = files.RenameEntry(path, newPath)
		return err
	})
	return renamed, err
}

// DeleteWorkDirEntry 删除项目工作目录里的文件或目录。
func (s *Service) DeleteWorkDirEntry(ctx context.Context, projectID string, path string) (*workspacesvc.EntryMutationResponse, error) {
	var deleted *workspacesvc.EntryMutationResponse
	err := s.withWorkDir(ctx, projectID, func(files workspacesvc.Files) (err error) {
		deleted, err = files.DeleteEntry(path)
		return err
	})
	return deleted, err
}

// UploadWorkDirFile 上传单个文件到项目工作目录。
func (s *Service) UploadWorkDirFile(
	ctx context.Context,
	projectID string,
	filename string,
	destination string,
	reader io.Reader,
) (*workspacesvc.UploadResult, error) {
	var uploaded *workspacesvc.UploadResult
	err := s.withWorkDir(ctx, projectID, func(files workspacesvc.Files) (err error) {
		uploaded, err = files.UploadFile(filename, destination, reader)
		return err
	})
	return uploaded, err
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

// MemorySnapshot 读取项目记忆目录的记忆布局与最近一次自动整理状态。
func (s *Service) MemorySnapshot(ctx context.Context, projectID string) (*workspacesvc.MemorySnapshot, error) {
	var snapshot *workspacesvc.MemorySnapshot
	err := s.withMemoryDir(ctx, projectID, func(files workspacesvc.Files) error {
		snapshot = files.MemorySnapshot(ctx)
		return nil
	})
	if err != nil {
		return nil, err
	}
	if status, statusErr := s.ReadMemoryMaintenanceStatus(authctx.OwnerUserID(ctx), projectID); statusErr == nil && status != nil {
		snapshot.Maintenance = status
	}
	return snapshot, nil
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
