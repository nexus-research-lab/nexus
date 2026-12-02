// INPUT: 临时 workspace 目录、忽略目录、嵌套子目录与实时订阅监听器。
// OUTPUT: 单目录懒加载、有界搜索、批量 stat、忽略目录剪枝与非全仓快照订阅回归。
// POS: workspace 高性能后端单元测试，验证不递归全仓与不预读全仓正文。
package workspace

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/nexus-research-lab/nexus/internal/infra/confinedfs"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	agentsvc "github.com/nexus-research-lab/nexus/internal/service/agent"
	"github.com/nexus-research-lab/nexus/internal/storage/agentrepo"
)

func TestWorkspaceLazyTreeSearchAndStat(t *testing.T) {
	cfg := newWorkspaceTestConfig(t)
	migrateWorkspaceSQLite(t, cfg.DatabaseURL)
	db, err := sql.Open("sqlite", cfg.DatabaseURL)
	if err != nil {
		t.Fatalf("打开测试数据库失败: %v", err)
	}
	defer func() { _ = db.Close() }()

	agentService := agentsvc.NewService(cfg, agentrepo.NewSQLRepository("sqlite", db))
	svc := NewService(cfg, agentService)
	ctx := context.Background()

	agentValue, err := agentService.CreateAgent(ctx, protocol.CreateRequest{Name: "树性能助手"})
	if err != nil {
		t.Fatalf("创建 agent 失败: %v", err)
	}

	root := agentValue.WorkspacePath
	mustWrite := func(rel string, content string) {
		t.Helper()
		full := filepath.Join(root, filepath.FromSlash(rel))
		if mkErr := os.MkdirAll(filepath.Dir(full), 0o755); mkErr != nil {
			t.Fatalf("创建目录失败 %s: %v", rel, mkErr)
		}
		if writeErr := os.WriteFile(full, []byte(content), 0o644); writeErr != nil {
			t.Fatalf("写入文件失败 %s: %v", rel, writeErr)
		}
	}

	mustWrite("src/app.tsx", "export const App = () => null;\n")
	mustWrite("src/nested/deep.ts", "export const deep = 1;\n")
	mustWrite("vendor/pkg/ignored.go", "package pkg\n")
	mustWrite("node_modules/pkg/index.js", "ignored\n")
	mustWrite("target/debug/bin.txt", "ignored\n")
	mustWrite(".venv/lib/site.py", "ignored\n")
	if err = os.MkdirAll(filepath.Join(root, "empty_dir"), 0o755); err != nil {
		t.Fatalf("创建空目录失败: %v", err)
	}

	// 1. 根目录浅层列举不返回嵌套子项；vendor/target/.venv 可浏览，只在递归遍历中被跳过。
	rootListing, err := svc.ListDirectory(ctx, agentValue.AgentID, "")
	if err != nil {
		t.Fatalf("列举根目录失败: %v", err)
	}
	if rootListing.Dir != "" {
		t.Fatalf("根目录 Dir = %q, want empty", rootListing.Dir)
	}
	var srcEntry, emptyEntry *FileEntry
	browsable := map[string]bool{}
	for i := range rootListing.Entries {
		entry := &rootListing.Entries[i]
		switch entry.Path {
		case "src":
			srcEntry = entry
		case "empty_dir":
			emptyEntry = entry
		case "vendor", "target", ".venv":
			browsable[entry.Path] = true
		case "src/app.tsx":
			t.Fatalf("根目录浅层列举不应包含 %s", entry.Path)
		}
	}
	if len(browsable) != 3 {
		t.Fatalf("依赖/产物目录应可浏览: %+v", rootListing.Entries)
	}
	if srcEntry == nil || !srcEntry.IsDir || srcEntry.HasChildren == nil || !*srcEntry.HasChildren {
		t.Fatalf("src 目录应标记 has_children=true: %+v", srcEntry)
	}
	if emptyEntry == nil || !emptyEntry.IsDir || emptyEntry.HasChildren == nil || *emptyEntry.HasChildren {
		t.Fatalf("empty_dir 应标记 has_children=false: %+v", emptyEntry)
	}

	// 2. 子目录列举只返回直接子项，Depth 正确递增。
	srcListing, err := svc.ListDirectory(ctx, agentValue.AgentID, "src")
	if err != nil {
		t.Fatalf("列举 src 失败: %v", err)
	}
	if len(srcListing.Entries) != 2 {
		t.Fatalf("src 直接子项数量 = %d, want 2: %+v", len(srcListing.Entries), srcListing.Entries)
	}
	if srcListing.Entries[0].Path != "src/nested" || !srcListing.Entries[0].IsDir || srcListing.Entries[0].Depth != 2 {
		t.Fatalf("目录应排在文件前面: %+v", srcListing.Entries[0])
	}
	if srcListing.Entries[1].Path != "src/app.tsx" || srcListing.Entries[1].IsDir || srcListing.Entries[1].Depth != 2 {
		t.Fatalf("文件条目不匹配: %+v", srcListing.Entries[1])
	}

	// 3. 路径穿越与受保护目录被拒绝。
	if _, err = svc.ListDirectory(ctx, agentValue.AgentID, "../outside"); err == nil {
		t.Fatal("越界目录未被拒绝")
	}
	if _, err = svc.ListDirectory(ctx, agentValue.AgentID, ".git"); err == nil {
		t.Fatal("受保护目录 .git 未被拒绝")
	}

	// 4. 有界搜索跳过忽略目录并命中深层文件。
	searchRes, err := svc.SearchFiles(ctx, agentValue.AgentID, "deep", 10)
	if err != nil {
		t.Fatalf("搜索文件失败: %v", err)
	}
	if len(searchRes.Entries) != 1 || searchRes.Entries[0].Path != "src/nested/deep.ts" {
		t.Fatalf("搜索 deep 结果异常: %+v", searchRes.Entries)
	}
	ignoredSearch, err := svc.SearchFiles(ctx, agentValue.AgentID, "ignored", 10)
	if err != nil {
		t.Fatalf("搜索忽略目录失败: %v", err)
	}
	if len(ignoredSearch.Entries) != 0 {
		t.Fatalf("忽略目录内文件不应被搜出: %+v", ignoredSearch.Entries)
	}

	// 5. 批量 stat 返回准确的存在性与隐藏路径隔离。
	stats, err := svc.StatPaths(ctx, agentValue.AgentID, []string{
		"src/app.tsx",
		"missing.ts",
		"node_modules/pkg/index.js",
		"../escape.txt",
	})
	if err != nil {
		t.Fatalf("批量 stat 失败: %v", err)
	}
	if len(stats) != 4 {
		t.Fatalf("stat 返回长度 = %d, want 4", len(stats))
	}
	if !stats[0].Exists || stats[0].IsDir || stats[0].Path != "src/app.tsx" {
		t.Fatalf("存在的普通文件 stat 异常: %+v", stats[0])
	}
	if stats[1].Exists || stats[2].Exists || stats[3].Exists {
		t.Fatalf("不存在/忽略/越界路径不应返回 exists=true: %+v", stats)
	}
}

func TestLiveWatcherDoesNotPreloadWholeRepoSnapshotsAndThrottlesDeltas(t *testing.T) {
	cfg := newWorkspaceTestConfig(t)
	migrateWorkspaceSQLite(t, cfg.DatabaseURL)
	db, err := sql.Open("sqlite", cfg.DatabaseURL)
	if err != nil {
		t.Fatalf("打开测试数据库失败: %v", err)
	}
	defer func() { _ = db.Close() }()

	agentService := agentsvc.NewService(cfg, agentrepo.NewSQLRepository("sqlite", db))
	svc := NewService(cfg, agentService)
	ctx := context.Background()

	agentValue, err := agentService.CreateAgent(ctx, protocol.CreateRequest{Name: "监听性能助手"})
	if err != nil {
		t.Fatalf("创建 agent 失败: %v", err)
	}
	if err = os.WriteFile(filepath.Join(agentValue.WorkspacePath, "seed.txt"), []byte("seed"), 0o644); err != nil {
		t.Fatalf("写入种子文件失败: %v", err)
	}

	token, err := svc.SubscribeLive(ctx, agentValue.AgentID, func(LiveEvent) {})
	if err != nil {
		t.Fatalf("订阅实时事件失败: %v", err)
	}
	defer svc.UnsubscribeLive(token)

	svc.live.mu.Lock()
	state := svc.live.watchers[agentValue.AgentID]
	snapshotCount := len(state.Snapshots)
	svc.live.mu.Unlock()
	if snapshotCount != 0 {
		t.Fatalf("订阅建立后不应预读全仓快照, got %d", snapshotCount)
	}

	// 验证同文件高频写入在 200ms 节流窗口内不会每次都广播 delta。
	svc.live.mu.Lock()
	firstContent := "v1"
	firstEvents := writeLiveFileLocked(agentValue.AgentID, state, "burst.txt", &firstContent, false)
	secondContent := "v2"
	secondEvents := writeLiveFileLocked(agentValue.AgentID, state, "burst.txt", &secondContent, false)
	// 推进 LastDeltaAt 超过节流窗口后应恢复广播。
	state.ActiveWrites["burst.txt"].LastDeltaAt = time.Now().UTC().Add(-liveDeltaThrottleWindow - time.Millisecond)
	thirdContent := "v3"
	thirdEvents := writeLiveFileLocked(agentValue.AgentID, state, "burst.txt", &thirdContent, false)
	svc.live.mu.Unlock()

	if len(firstEvents) != 2 || firstEvents[0].Type != LiveEventFileWriteStart || firstEvents[1].Type != LiveEventFileWriteDelta {
		t.Fatalf("首次写入应推送 start+delta: %+v", firstEvents)
	}
	if len(secondEvents) != 0 {
		t.Fatalf("节流窗口内连续写入不应重复广播 delta: %+v", secondEvents)
	}
	if len(thirdEvents) != 1 || thirdEvents[0].Type != LiveEventFileWriteDelta {
		t.Fatalf("超出节流窗口后应恢复 delta 广播: %+v", thirdEvents)
	}
}

func TestLiveWatcherUnwatchSubtreeAndRenameWatchedDirectory(t *testing.T) {
	cfg := newWorkspaceTestConfig(t)
	migrateWorkspaceSQLite(t, cfg.DatabaseURL)
	db, err := sql.Open("sqlite", cfg.DatabaseURL)
	if err != nil {
		t.Fatalf("打开测试数据库失败: %v", err)
	}
	defer db.Close()

	agentService := agentsvc.NewService(cfg, agentrepo.NewSQLRepository("sqlite", db))
	svc := NewService(cfg, agentService)
	ctx := context.Background()
	agentValue, err := agentService.CreateAgent(ctx, protocol.CreateRequest{Name: "重命名监听测试"})
	if err != nil {
		t.Fatalf("创建 Agent 失败: %v", err)
	}

	root := agentValue.WorkspacePath
	for _, rel := range []string{"watched/nested/file.txt", "sibling/keep.txt"} {
		full := filepath.Join(root, filepath.FromSlash(rel))
		if err = os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatalf("创建目录失败: %v", err)
		}
		if err = os.WriteFile(full, []byte("ok"), 0o644); err != nil {
			t.Fatalf("写入文件失败: %v", err)
		}
	}

	token, err := svc.SubscribeLive(ctx, agentValue.AgentID, func(LiveEvent) {})
	if err != nil {
		t.Fatalf("订阅实时事件失败: %v", err)
	}
	defer svc.UnsubscribeLive(token)

	// 等待异步子目录挂载覆盖 watched/nested 与 sibling。
	deadline := time.Now().Add(5 * time.Second)
	for {
		svc.live.mu.Lock()
		state := svc.live.watchers[agentValue.AgentID]
		_, hasWatched := state.WatchedDirs["watched"]
		_, hasNested := state.WatchedDirs["watched/nested"]
		_, hasSibling := state.WatchedDirs["sibling"]
		svc.live.mu.Unlock()
		if hasWatched && hasNested && hasSibling {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("等待子目录 fsnotify 挂载超时")
		}
		time.Sleep(20 * time.Millisecond)
	}

	if _, err = svc.RenameEntry(ctx, agentValue.AgentID, "watched", "renamed"); err != nil {
		t.Fatalf("重命名已监听目录失败: %v", err)
	}

	// 验证旧路径已清理、兄弟目录保持监听，且新路径重新挂入监听。
	deadline = time.Now().Add(5 * time.Second)
	for {
		svc.live.mu.Lock()
		state := svc.live.watchers[agentValue.AgentID]
		_, stillOld := state.WatchedDirs["watched"]
		_, stillOldNested := state.WatchedDirs["watched/nested"]
		_, hasSibling := state.WatchedDirs["sibling"]
		_, hasRenamed := state.WatchedDirs["renamed"]
		_, hasRenamedNested := state.WatchedDirs["renamed/nested"]
		svc.live.mu.Unlock()
		if !stillOld && !stillOldNested && hasSibling && hasRenamed && hasRenamedNested {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("重命名后监听状态异常: old=%v oldNested=%v sibling=%v renamed=%v renamedNested=%v",
				stillOld, stillOldNested, hasSibling, hasRenamed, hasRenamedNested)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func TestMapWorkspacePathErrorToErrPathInvalid(t *testing.T) {
	for _, rawErr := range []error{
		confinedfs.ErrSymlink,
		confinedfs.ErrAbsolutePath,
		confinedfs.ErrParentTraversal,
		confinedfs.ErrNUL,
		confinedfs.ErrHardlink,
		errors.New("openat link: path escapes from parent"),
	} {
		mapped := mapWorkspacePathError(rawErr)
		if !errors.Is(mapped, ErrPathInvalid) {
			t.Fatalf("mapWorkspacePathError(%v) = %v, want ErrPathInvalid", rawErr, mapped)
		}
	}
}
