package workspace

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/nexus-research-lab/nexus/internal/infra/appfs"
)

// TestStageAgentDreamInputsKeepsOnlyChangesSinceConsolidation 覆盖个人整理输入只放上次整理后变化、且未被排除的会话，
// 已整理的会话从输入目录清理掉。
func TestStageAgentDreamInputsKeepsOnlyChangesSinceConsolidation(t *testing.T) {
	stateRoot := t.TempDir()
	t.Setenv(appfs.NexusStateRootEnvName, stateRoot)
	owner := "owner-1"
	workspacePath := filepath.Join(appfs.UserDataRoot(owner), "workspace", "main")
	if err := os.MkdirAll(filepath.Join(workspacePath, "memory"), 0o755); err != nil {
		t.Fatal(err)
	}
	// 目录名取自解析符号链接后的 workspace；macOS 的临时目录在 /var 下，必须先建好 workspace 才能得到与运行时相同的名字。
	transcripts := TranscriptSessionDataDir(owner, workspacePath)
	if err := os.MkdirAll(transcripts, 0o755); err != nil {
		t.Fatal(err)
	}
	consolidatedAt := time.Now().Add(-time.Hour)
	marker := filepath.Join(workspacePath, "memory", ".consolidated-at")
	if err := os.WriteFile(marker, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(marker, consolidatedAt, consolidatedAt); err != nil {
		t.Fatal(err)
	}
	write := func(name string, modTime time.Time) {
		t.Helper()
		path := filepath.Join(transcripts, name)
		if err := os.WriteFile(path, []byte("{}\n"), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(path, modTime, modTime); err != nil {
			t.Fatal(err)
		}
	}
	write("old.jsonl", consolidatedAt.Add(-time.Minute))
	write("fresh.jsonl", consolidatedAt.Add(time.Minute))
	write("project.jsonl", consolidatedAt.Add(time.Minute))
	stagingRel := filepath.Join("state", "agents", "main", "dream", "sessions")
	stale := filepath.Join(appfs.UserDataRoot(owner), stagingRel, "old.jsonl")
	if err := os.MkdirAll(filepath.Dir(stale), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(stale, []byte("{}\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	inputs, err := StageAgentDreamInputs(context.Background(), owner, workspacePath, stagingRel, map[string]struct{}{"project": {}})
	if err != nil {
		t.Fatalf("StageAgentDreamInputs() error = %v", err)
	}
	entries, err := os.ReadDir(inputs.Dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 || entries[0].Name() != "fresh.jsonl" || inputs.Pending != 1 {
		t.Fatalf("entries = %v pending = %d, want only fresh.jsonl", entries, inputs.Pending)
	}
	if inputs.ConsolidatedAt.UnixMilli() != consolidatedAt.UnixMilli() {
		t.Fatalf("consolidatedAt = %v, want %v", inputs.ConsolidatedAt, consolidatedAt)
	}
}
