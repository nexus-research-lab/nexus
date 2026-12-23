package project

import (
	"context"
	"database/sql"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/nexus-research-lab/nexus/internal/handler/handlertest"
	"github.com/nexus-research-lab/nexus/internal/infra/appfs"
	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	workspacesvc "github.com/nexus-research-lab/nexus/internal/service/workspace"
	projectstore "github.com/nexus-research-lab/nexus/internal/storage/project"
	workspacestore "github.com/nexus-research-lab/nexus/internal/storage/workspace"
	_ "modernc.org/sqlite"
)

func TestProjectMaintenanceListingExcludesPausedAndArchived(t *testing.T) {
	cfg := handlertest.NewConfig(t)
	handlertest.MigrateSQLite(t, cfg.DatabaseURL)
	db, err := sql.Open("sqlite", cfg.DatabaseURL)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })

	svc := NewService(projectstore.NewRepository(cfg, db))
	ctx := authctx.WithPrincipal(context.Background(), &authctx.Principal{
		UserID: "owner-1",
		Role:   authctx.RoleOwner,
	})

	active, err := svc.Create(ctx, CreateInput{WorkDir: t.TempDir(), Name: "active-proj"})
	if err != nil {
		t.Fatalf("create active: %v", err)
	}
	paused, err := svc.Create(ctx, CreateInput{WorkDir: t.TempDir(), Name: "paused-proj"})
	if err != nil {
		t.Fatalf("create paused: %v", err)
	}
	archived, err := svc.Create(ctx, CreateInput{WorkDir: t.TempDir(), Name: "archived-proj"})
	if err != nil {
		t.Fatalf("create archived: %v", err)
	}

	pausedStatus := protocol.ProjectStatusPaused
	if _, err = svc.Update(ctx, paused.ProjectID, UpdateInput{Revision: paused.Revision, Status: &pausedStatus}); err != nil {
		t.Fatalf("pause project: %v", err)
	}
	archivedStatus := protocol.ProjectStatusArchived
	if _, err = svc.Update(ctx, archived.ProjectID, UpdateInput{Revision: archived.Revision, Status: &archivedStatus}); err != nil {
		t.Fatalf("archive project: %v", err)
	}

	listed, err := svc.ListProjectsForMemoryMaintenance(context.Background())
	if err != nil {
		t.Fatalf("ListProjectsForMemoryMaintenance: %v", err)
	}
	if len(listed) != 1 || listed[0].ProjectID != active.ProjectID {
		t.Fatalf("listed = %+v, want only active project %q", listed, active.ProjectID)
	}
}

func TestPrepareDreamSessionsDirIsolatesProjectInputsAndRecordsStatus(t *testing.T) {
	cfg := handlertest.NewConfig(t)
	handlertest.MigrateSQLite(t, cfg.DatabaseURL)
	db, err := sql.Open("sqlite", cfg.DatabaseURL)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })

	svc := NewService(projectstore.NewRepository(cfg, db))
	ownerID := "owner-1"
	ctx := authctx.WithPrincipal(context.Background(), &authctx.Principal{
		UserID: ownerID,
		Role:   authctx.RoleOwner,
	})

	projA, err := svc.Create(ctx, CreateInput{WorkDir: t.TempDir(), Name: "project-a"})
	if err != nil {
		t.Fatalf("create project A: %v", err)
	}
	projB, err := svc.Create(ctx, CreateInput{WorkDir: t.TempDir(), Name: "project-b"})
	if err != nil {
		t.Fatalf("create project B: %v", err)
	}

	// 准备主智能体共享 runtime/projects 目录：同时存在个人会话、项目 A 协调者与项目 B 协调者的 transcript。
	mainWorkspace := filepath.Join(appfs.UserDataRoot(ownerID), "workspace", "main-agent")
	if err := os.MkdirAll(filepath.Join(mainWorkspace, "memory"), 0o755); err != nil {
		t.Fatal(err)
	}
	personalMemoryFile := filepath.Join(mainWorkspace, "MEMORY.md")
	if err := os.WriteFile(personalMemoryFile, []byte("# personal\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	transcriptsDir := workspacestore.TranscriptSessionDataDir(ownerID, mainWorkspace)
	if err := os.MkdirAll(transcriptsDir, 0o755); err != nil {
		t.Fatal(err)
	}
	writeFile := func(path, content string) {
		t.Helper()
		if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	writeFile(filepath.Join(transcriptsDir, "personal-sess.jsonl"), "{\"type\":\"user\",\"message\":{\"role\":\"user\",\"content\":\"personal secret\"}}\n")
	writeFile(filepath.Join(transcriptsDir, "proj-a-coord.jsonl"), "{\"type\":\"user\",\"message\":{\"role\":\"user\",\"content\":\"project A decision\"}}\n")
	writeFile(filepath.Join(transcriptsDir, "proj-b-coord.jsonl"), "{\"type\":\"user\",\"message\":{\"role\":\"user\",\"content\":\"project B secret\"}}\n")

	threads := []ThreadDreamSummary{
		{
			ThreadID:  "thr_a1",
			Title:     "Refactor billing",
			State:     protocol.ThreadDone,
			Task:      "Switch billing to v2",
			LastReply: "Switched billing API to v2 and verified all tests.",
			UpdatedAt: time.Date(2026, 12, 7, 10, 0, 0, 0, time.UTC),
		},
		{
			ThreadID:  "thr_empty",
			Title:     "Empty thread",
			State:     protocol.ThreadOpen,
			LastReply: "",
		},
	}

	inputs, err := svc.PrepareDreamSessionsDir(
		ctx,
		ownerID,
		projA.ProjectID,
		mainWorkspace,
		[]string{"proj-a-coord", "../escape"},
		threads,
	)
	if err != nil {
		t.Fatalf("PrepareDreamSessionsDir: %v", err)
	}
	dreamDir := inputs.Dir
	if inputs.Total != 2 || inputs.Pending != 2 || !inputs.ConsolidatedAt.IsZero() {
		t.Fatalf("inputs = %+v, want 2 total/pending (coordinator + 1 non-empty thread) and never consolidated", inputs)
	}

	entries, err := os.ReadDir(dreamDir)
	if err != nil {
		t.Fatalf("ReadDir(dreamDir): %v", err)
	}
	names := make([]string, 0, len(entries))
	for _, entry := range entries {
		names = append(names, entry.Name())
	}
	slices.Sort(names)
	wantNames := []string{"proj-a-coord.jsonl", "thread-thr_a1.jsonl"}
	if !slices.Equal(names, wantNames) {
		t.Fatalf("dreamDir entries = %v, want %v", names, wantNames)
	}

	// 验证二次同步未变更文件时 mtime 保持不变，且移除线程后会清理过期文件。
	coordStatBefore, err := os.Stat(filepath.Join(dreamDir, "proj-a-coord.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	time.Sleep(15 * time.Millisecond)
	inputs2, err := svc.PrepareDreamSessionsDir(
		ctx,
		ownerID,
		projA.ProjectID,
		mainWorkspace,
		[]string{"proj-a-coord"},
		nil,
	)
	if err != nil {
		t.Fatalf("second PrepareDreamSessionsDir: %v", err)
	}
	if inputs2.Total != 1 {
		t.Fatalf("second inputs = %+v, want 1 total", inputs2)
	}
	coordStatAfter, err := os.Stat(filepath.Join(dreamDir, "proj-a-coord.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	if !coordStatAfter.ModTime().Equal(coordStatBefore.ModTime()) {
		t.Fatalf("unchanged transcript mtime changed: before=%v after=%v", coordStatBefore.ModTime(), coordStatAfter.ModTime())
	}
	if _, err := os.Stat(filepath.Join(dreamDir, "thread-thr_a1.jsonl")); !os.IsNotExist(err) {
		t.Fatalf("expected pruned thread summary file to be removed, stat err = %v", err)
	}

	// 验证项目 B 与个人记忆目录未受任何影响。
	projBDream := filepath.Join(appfs.UserDataRoot(ownerID), stateRelative(projB.ProjectID, stateDreamDir))
	if _, err := os.Stat(projBDream); !os.IsNotExist(err) {
		t.Fatalf("project B dream dir should not exist, stat err = %v", err)
	}
	personalBytes, err := os.ReadFile(personalMemoryFile)
	if err != nil || string(personalBytes) != "# personal\n" {
		t.Fatalf("personal memory unexpectedly modified: %q err=%v", string(personalBytes), err)
	}

	// 验证整理状态持久化与 MemorySnapshot 回读（绝对路径自动规整为相对记忆目录的路径）。
	memoryDir := filepath.Join(appfs.UserDataRoot(ownerID), stateRelative(projA.ProjectID, stateMemoryDir))
	status := workspacesvc.MemoryMaintenanceStatus{
		LastRunAt:        "2026-12-07T10:30:00Z",
		Status:           "completed",
		Reason:           "completed",
		SessionsReviewed: 2,
		Summary:          "Consolidated billing v2 decision.",
		WrittenPaths:     []string{filepath.Join(memoryDir, "memory", "billing.md"), filepath.Join(memoryDir, "MEMORY.md")},
	}
	if err := svc.RecordMemoryMaintenanceStatus(ctx, ownerID, projA.ProjectID, status); err != nil {
		t.Fatalf("RecordMemoryMaintenanceStatus: %v", err)
	}
	snapshot, err := svc.MemorySnapshot(ctx, projA.ProjectID)
	if err != nil {
		t.Fatalf("MemorySnapshot: %v", err)
	}
	if snapshot.Maintenance == nil {
		t.Fatal("expected snapshot.Maintenance to be populated")
	}
	if snapshot.Maintenance.Status != "completed" || snapshot.Maintenance.LastRunAt != "2026-12-07T10:30:00Z" {
		t.Fatalf("unexpected maintenance status: %+v", snapshot.Maintenance)
	}
	if !slices.Equal(snapshot.Maintenance.WrittenPaths, []string{"memory/billing.md", "MEMORY.md"}) {
		t.Fatalf("written_paths = %v, want normalized relative paths", snapshot.Maintenance.WrittenPaths)
	}
	// 项目 B 尚未整理，Maintenance 应为 nil。
	snapshotB, err := svc.MemorySnapshot(ctx, projB.ProjectID)
	if err != nil {
		t.Fatalf("MemorySnapshot(B): %v", err)
	}
	if snapshotB.Maintenance != nil {
		t.Fatalf("project B maintenance = %+v, want nil", snapshotB.Maintenance)
	}

	// 删除项目后不再重建状态目录。
	if err := svc.Delete(ctx, projA.ProjectID); err != nil {
		t.Fatalf("Delete(projA): %v", err)
	}
	if err := svc.RecordMemoryMaintenanceStatus(ctx, ownerID, projA.ProjectID, status); err == nil {
		t.Fatal("expected RecordMemoryMaintenanceStatus to fail for deleted project")
	}
	if _, err := os.Stat(filepath.Join(appfs.UserDataRoot(ownerID), stateRelative(projA.ProjectID))); !os.IsNotExist(err) {
		t.Fatalf("deleted project state dir was recreated: err=%v", err)
	}
	if _, err := svc.PrepareDreamSessionsDir(ctx, ownerID, projA.ProjectID, mainWorkspace, []string{"proj-a-coord"}, nil); err == nil || !strings.Contains(err.Error(), "no such file") && !os.IsNotExist(err) {
		t.Fatalf("PrepareDreamSessionsDir for deleted project err = %v, want not exist", err)
	}
}

func TestPrepareDreamSessionsDirCountsOnlyChangesSinceConsolidation(t *testing.T) {
	cfg := handlertest.NewConfig(t)
	handlertest.MigrateSQLite(t, cfg.DatabaseURL)
	db, err := sql.Open("sqlite", cfg.DatabaseURL)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })

	svc := NewService(projectstore.NewRepository(cfg, db))
	ownerID := "owner-1"
	ctx := authctx.WithPrincipal(context.Background(), &authctx.Principal{UserID: ownerID, Role: authctx.RoleOwner})
	proj, err := svc.Create(ctx, CreateInput{WorkDir: t.TempDir(), Name: "project"})
	if err != nil {
		t.Fatalf("create project: %v", err)
	}
	mainWorkspace := filepath.Join(appfs.UserDataRoot(ownerID), "workspace", "main-agent")
	if err = os.MkdirAll(mainWorkspace, 0o755); err != nil {
		t.Fatal(err)
	}
	thread := ThreadDreamSummary{
		ThreadID:  "thr_1",
		Title:     "Original title",
		State:     protocol.ThreadOpen,
		Task:      "Do the thing",
		LastReply: "Did the thing.",
		UpdatedAt: time.Date(2026, 12, 7, 9, 0, 0, 0, time.UTC),
	}
	inputs, err := svc.PrepareDreamSessionsDir(ctx, ownerID, proj.ProjectID, mainWorkspace, nil, []ThreadDreamSummary{thread})
	if err != nil {
		t.Fatalf("PrepareDreamSessionsDir: %v", err)
	}
	summaryPath := filepath.Join(inputs.Dir, "thread-thr_1.jsonl")
	before, err := os.Stat(summaryPath)
	if err != nil {
		t.Fatal(err)
	}

	// nxs 在项目记忆根下记录整理完成时间（memory/.consolidated-at）。
	marker := filepath.Join(appfs.UserDataRoot(ownerID), stateRelative(proj.ProjectID, stateMemoryDir), "memory", ".consolidated-at")
	if err = os.MkdirAll(filepath.Dir(marker), 0o755); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(marker, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	consolidatedAt := before.ModTime().Add(time.Second)
	if err = os.Chtimes(marker, consolidatedAt, consolidatedAt); err != nil {
		t.Fatal(err)
	}

	// 改名与状态变化不改变任务与回复：摘要文件不重写，也就没有新输入。
	thread.Title = "Renamed"
	thread.State = protocol.ThreadDone
	thread.UpdatedAt = thread.UpdatedAt.Add(time.Hour)
	inputs, err = svc.PrepareDreamSessionsDir(ctx, ownerID, proj.ProjectID, mainWorkspace, nil, []ThreadDreamSummary{thread})
	if err != nil {
		t.Fatalf("PrepareDreamSessionsDir after rename: %v", err)
	}
	after, err := os.Stat(summaryPath)
	if err != nil {
		t.Fatal(err)
	}
	if !after.ModTime().Equal(before.ModTime()) {
		t.Fatalf("rename rewrote thread summary: before=%v after=%v", before.ModTime(), after.ModTime())
	}
	if inputs.Total != 1 || inputs.Pending != 0 || !inputs.ConsolidatedAt.Equal(consolidatedAt) {
		t.Fatalf("inputs after rename = %+v, want 1 total, 0 pending, consolidated at %v", inputs, consolidatedAt)
	}

	// 新回复会重写摘要，成为整理后的新输入。
	thread.LastReply = "Did the thing and the follow-up."
	inputs, err = svc.PrepareDreamSessionsDir(ctx, ownerID, proj.ProjectID, mainWorkspace, nil, []ThreadDreamSummary{thread})
	if err != nil {
		t.Fatalf("PrepareDreamSessionsDir after reply: %v", err)
	}
	// 文件系统 mtime 精度可能低于测试间隔，新旧摘要的 mtime 会相同：把标记挪到旧摘要之前，只验证摘要正文已经更新。
	consolidatedAt = before.ModTime().Add(-time.Second)
	if err = os.Chtimes(marker, consolidatedAt, consolidatedAt); err != nil {
		t.Fatal(err)
	}
	inputs, err = svc.PrepareDreamSessionsDir(ctx, ownerID, proj.ProjectID, mainWorkspace, nil, []ThreadDreamSummary{thread})
	if err != nil {
		t.Fatalf("PrepareDreamSessionsDir recount: %v", err)
	}
	content, err := os.ReadFile(summaryPath)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(content), "follow-up") || inputs.Pending != 1 {
		t.Fatalf("new reply not staged: pending=%d content=%s", inputs.Pending, content)
	}
}
