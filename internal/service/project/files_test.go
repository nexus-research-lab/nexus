package project

import (
	"context"
	"database/sql"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/nexus-research-lab/nexus/internal/handler/handlertest"
	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	workspacesvc "github.com/nexus-research-lab/nexus/internal/service/workspace"
	projectstore "github.com/nexus-research-lab/nexus/internal/storage/project"
	_ "modernc.org/sqlite"
)

func TestOpenAndRevealWorkDirFile(t *testing.T) {
	cfg := handlertest.NewConfig(t)
	handlertest.MigrateSQLite(t, cfg.DatabaseURL)
	db, err := sql.Open("sqlite", cfg.DatabaseURL)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })

	svc := NewService(projectstore.NewRepository(cfg, db))
	workDir := t.TempDir()
	outDir := filepath.Join(workDir, "output")
	if err := os.MkdirAll(outDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(outDir, "card.html"), []byte("<h1>ok</h1>"), 0o600); err != nil {
		t.Fatal(err)
	}

	ctx := authctx.WithPrincipal(context.Background(), &authctx.Principal{
		UserID: "owner-1",
		Role:   authctx.RoleOwner,
	})
	created, err := svc.Create(ctx, CreateInput{WorkDir: workDir, Name: "demo"})
	if err != nil {
		t.Fatalf("create project: %v", err)
	}

	file, fileName, err := svc.OpenWorkDirFileForDownload(ctx, created.ProjectID, "output/card.html")
	if err != nil {
		t.Fatalf("OpenWorkDirFileForDownload failed: %v", err)
	}
	defer file.Close()
	body, err := io.ReadAll(file)
	if err != nil {
		t.Fatalf("read file: %v", err)
	}
	if fileName != "card.html" || string(body) != "<h1>ok</h1>" {
		t.Fatalf("unexpected file=%q body=%q", fileName, string(body))
	}

	if _, _, err := svc.OpenWorkDirFileForDownload(ctx, created.ProjectID, "../escape.txt"); err == nil {
		t.Fatal("expected path traversal rejection")
	}

	// 非 desktop 模式下定位文件应返回 ErrLocalFileRevealUnavailable。
	if _, err := svc.RevealWorkDirFileInFolder(ctx, created.ProjectID, "output/card.html"); !errors.Is(err, workspacesvc.ErrLocalFileRevealUnavailable) {
		t.Fatalf("RevealWorkDirFileInFolder error = %v, want %v", err, workspacesvc.ErrLocalFileRevealUnavailable)
	}
}

func TestWorkDirSearchAndMutations(t *testing.T) {
	cfg := handlertest.NewConfig(t)
	handlertest.MigrateSQLite(t, cfg.DatabaseURL)
	db, err := sql.Open("sqlite", cfg.DatabaseURL)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })

	svc := NewService(projectstore.NewRepository(cfg, db))
	workDir := t.TempDir()
	ctx := authctx.WithPrincipal(context.Background(), &authctx.Principal{
		UserID: "owner-1",
		Role:   authctx.RoleOwner,
	})
	created, err := svc.Create(ctx, CreateInput{WorkDir: workDir, Name: "demo"})
	if err != nil {
		t.Fatalf("create project: %v", err)
	}

	if _, err := svc.CreateWorkDirEntry(ctx, created.ProjectID, "docs", "directory", ""); err != nil {
		t.Fatalf("CreateWorkDirEntry dir failed: %v", err)
	}
	if _, err := svc.CreateWorkDirEntry(ctx, created.ProjectID, "docs/plan.md", "file", "# v1\n"); err != nil {
		t.Fatalf("CreateWorkDirEntry file failed: %v", err)
	}
	search, err := svc.SearchWorkDir(ctx, created.ProjectID, "plan", 10)
	if err != nil || len(search.Entries) != 1 || search.Entries[0].Path != "docs/plan.md" {
		t.Fatalf("SearchWorkDir = %+v, err=%v", search, err)
	}

	read, err := svc.ReadWorkDirFile(ctx, created.ProjectID, "docs/plan.md")
	if err != nil || read.Content != "# v1\n" {
		t.Fatalf("ReadWorkDirFile = %+v, err=%v", read, err)
	}
	stale := "sha256:stale"
	if _, err := svc.WriteWorkDirFile(ctx, created.ProjectID, "docs/plan.md", "# conflict", &stale); !errors.Is(err, workspacesvc.ErrFileRevisionConflict) {
		t.Fatalf("expected ErrFileRevisionConflict, got %v", err)
	}
	written, err := svc.WriteWorkDirFile(ctx, created.ProjectID, "docs/plan.md", "# v2\n", &read.Revision)
	if err != nil || written.Content != "# v2\n" {
		t.Fatalf("WriteWorkDirFile = %+v, err=%v", written, err)
	}

	if _, err := svc.RenameWorkDirEntry(ctx, created.ProjectID, "docs/plan.md", "docs/spec.md"); err != nil {
		t.Fatalf("RenameWorkDirEntry failed: %v", err)
	}
	uploaded, err := svc.UploadWorkDirFile(ctx, created.ProjectID, "note.txt", "docs", strings.NewReader("hello"))
	if err != nil || uploaded.Path != "docs/note.txt" {
		t.Fatalf("UploadWorkDirFile = %+v, err=%v", uploaded, err)
	}
	if _, err := svc.DeleteWorkDirEntry(ctx, created.ProjectID, "docs/spec.md"); err != nil {
		t.Fatalf("DeleteWorkDirEntry failed: %v", err)
	}
	if _, err := svc.ReadWorkDirFile(ctx, created.ProjectID, "docs/spec.md"); !errors.Is(err, workspacesvc.ErrFileNotFound) {
		t.Fatalf("expected ErrFileNotFound after delete, got %v", err)
	}
}
