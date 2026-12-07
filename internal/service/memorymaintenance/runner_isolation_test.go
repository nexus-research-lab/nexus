package memorymaintenance

// 本文件验证主智能体个人整理排除项目会话、以及宿主预检在必然跳过时不启动 runtime。

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	agentclient "github.com/nexus-research-lab/nexus-agent-sdk-bridge/client"
	"github.com/nexus-research-lab/nexus/internal/config"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	agentsvc "github.com/nexus-research-lab/nexus/internal/service/agent"
	projectsvc "github.com/nexus-research-lab/nexus/internal/service/project"
	runtimeselectionsvc "github.com/nexus-research-lab/nexus/internal/service/runtimeselection"
	sessionsvc "github.com/nexus-research-lab/nexus/internal/service/session"
	threadsvc "github.com/nexus-research-lab/nexus/internal/service/thread"
	workspacestore "github.com/nexus-research-lab/nexus/internal/storage/workspace"
)

type fakeThreadCatalog struct {
	threads map[string][]threadsvc.MaintenanceThreadSummary
}

func (f fakeThreadCatalog) ListProjectThreadsForMaintenance(
	_ context.Context,
	_ string,
	projectID string,
) ([]threadsvc.MaintenanceThreadSummary, error) {
	return f.threads[projectID], nil
}

type fakeSessionReader struct {
	transcripts map[string]string
}

func (f fakeSessionReader) GetSession(_ context.Context, sessionKey string) (*protocol.Session, error) {
	id, ok := f.transcripts[sessionKey]
	if !ok {
		return nil, sessionsvc.ErrSessionNotFound
	}
	return &protocol.Session{SessionKey: sessionKey, SessionID: &id}, nil
}

func TestMainAgentDreamInputsExcludeProjectConversations(t *testing.T) {
	stateRoot := t.TempDir()
	t.Setenv("NEXUS_STATE_ROOT", stateRoot)
	cfg := config.Config{WorkspacePath: filepath.Join(stateRoot, "users")}
	mainAgent := protocol.Agent{
		AgentID:       "main-agent",
		OwnerUserID:   "owner-1",
		WorkspacePath: agentsvc.ResolveWorkspacePath(cfg, "owner-1", "main-agent"),
		IsMain:        true,
		Options:       protocol.Options{Provider: "provider", Model: "model"},
	}
	if err := os.MkdirAll(mainAgent.WorkspacePath, 0o755); err != nil {
		t.Fatal(err)
	}
	transcripts := workspacestore.TranscriptSessionDataDir(mainAgent.OwnerUserID, mainAgent.WorkspacePath)
	if err := os.MkdirAll(transcripts, 0o755); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"personal", "coord-active", "coord-archived", "thread-1", "agent-sub"} {
		if err := os.WriteFile(filepath.Join(transcripts, name+".jsonl"), []byte("{}\n"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	key := func(conversationID string) string {
		return protocol.BuildRoomAgentSessionKey(conversationID, mainAgent.AgentID, protocol.RoomTypeDM)
	}
	runner := &runtimeDreamRunner{
		config:   cfg,
		selector: runtimeselectionsvc.NewService(fakePreferencesService{}),
		projects: &fakeProjectCatalog{projects: []projectsvc.MaintenanceProject{
			{ProjectID: "proj-active", OwnerUserID: "owner-1", Status: protocol.ProjectStatusActive, ConversationID: "pconv_active"},
			{ProjectID: "proj-archived", OwnerUserID: "owner-1", Status: protocol.ProjectStatusArchived, ConversationID: "pconv_archived"},
		}},
		threads: fakeThreadCatalog{threads: map[string][]threadsvc.MaintenanceThreadSummary{
			"proj-active": {{ThreadID: "thr_1", ConversationID: "tconv_1"}},
		}},
		sessions: fakeSessionReader{transcripts: map[string]string{
			key("pconv_active"):   "coord-active",
			key("pconv_archived"): "coord-archived",
			key("tconv_1"):        "thread-1",
		}},
	}

	inputs, err := runner.stageMainAgentDreamInputs(contextForOwner(context.Background(), "owner-1"), mainAgent)
	if err != nil {
		t.Fatalf("stageMainAgentDreamInputs() error = %v", err)
	}
	entries, err := os.ReadDir(inputs.Dir)
	if err != nil {
		t.Fatal(err)
	}
	names := make([]string, 0, len(entries))
	for _, entry := range entries {
		names = append(names, entry.Name())
	}
	if !slices.Equal(names, []string{"personal.jsonl"}) || inputs.Pending != 1 {
		t.Fatalf("staged = %v pending = %d, want only the personal session", names, inputs.Pending)
	}

	// 默认会话门槛是 5：宿主预检直接跳过，不启动 runtime（runner 未装配 runtime，启动会失败）。
	result, err := runner.tryAutoDream(contextForOwner(context.Background(), "owner-1"), mainAgent, dreamGate{minHours: 1, minSessions: 5})
	if err != nil {
		t.Fatalf("tryAutoDream() error = %v", err)
	}
	if result.Status != agentclient.AutoDreamStatusSkipped || result.Reason != "session_gate" {
		t.Fatalf("tryAutoDream() = %+v, want host session_gate skip", result)
	}

	// 项目会话归属无法确认时宁可不整理。
	runner.sessions = nil
	if _, err = runner.stageMainAgentDreamInputs(context.Background(), mainAgent); err == nil {
		t.Fatal("stageMainAgentDreamInputs() without session catalog must fail closed")
	}
}

func TestProjectDreamPrecheckSkipsWithoutStartingRuntime(t *testing.T) {
	stateRoot := t.TempDir()
	t.Setenv("NEXUS_STATE_ROOT", stateRoot)
	cfg := config.Config{WorkspacePath: filepath.Join(stateRoot, "users")}
	mainAgent := protocol.Agent{
		AgentID:       "main-agent",
		OwnerUserID:   "owner-1",
		WorkspacePath: agentsvc.ResolveWorkspacePath(cfg, "owner-1", "main-agent"),
		IsMain:        true,
		Options:       protocol.Options{Provider: "provider", Model: "model"},
	}
	consolidatedAt := time.Now().Add(-10 * time.Minute)
	catalog := &fakeProjectCatalog{inputs: projectsvc.DreamInputs{Dir: t.TempDir(), Total: 3, Pending: 2, ConsolidatedAt: consolidatedAt}}
	runner := &runtimeDreamRunner{
		config:   cfg,
		selector: runtimeselectionsvc.NewService(fakePreferencesService{}),
		projects: catalog,
	}
	projectValue := projectsvc.MaintenanceProject{ProjectID: "proj-1", OwnerUserID: "owner-1", Status: protocol.ProjectStatusActive}

	result, err := runner.tryProjectAutoDream(context.Background(), projectValue, mainAgent, 1)
	if err != nil {
		t.Fatalf("tryProjectAutoDream() error = %v", err)
	}
	wantNext := consolidatedAt.Add(time.Hour).UnixMilli()
	if result.Reason != "time_gate" || result.NextCheckAtMS != wantNext {
		t.Fatalf("result = %+v, want time_gate until %d", result, wantNext)
	}

	catalog.inputs = projectsvc.DreamInputs{Dir: t.TempDir(), Total: 3, Pending: 0, ConsolidatedAt: time.Now().Add(-2 * time.Hour)}
	result, err = runner.tryProjectAutoDream(context.Background(), projectValue, mainAgent, 1)
	if err != nil {
		t.Fatalf("tryProjectAutoDream() error = %v", err)
	}
	if result.Reason != "session_gate" {
		t.Fatalf("result = %+v, want session_gate without new inputs", result)
	}
}

func TestPrecheckDreamMatchesNXSGates(t *testing.T) {
	now := time.Date(2026, 12, 7, 12, 0, 0, 0, time.UTC)
	gate := dreamGate{minHours: 1, minSessions: 2}
	if _, skip := precheckDream(now, time.Time{}, 2, gate); skip {
		t.Fatal("never consolidated with enough sessions must run")
	}
	if result, skip := precheckDream(now, now.Add(-30*time.Minute), 9, gate); !skip || result.Reason != "time_gate" {
		t.Fatalf("result = %+v, want time_gate", result)
	}
	if result, skip := precheckDream(now, now.Add(-2*time.Hour), 1, gate); !skip || result.Reason != "session_gate" {
		t.Fatalf("result = %+v, want session_gate", result)
	}
	if _, skip := precheckDream(now, now.Add(-2*time.Hour), 2, gate); skip {
		t.Fatal("due with enough sessions must run")
	}
}
