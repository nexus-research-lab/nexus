// coordinator_session_test.go 覆盖 Project 协调者会话的预建：新项目在第一条输入前就有隐藏会话。
package dm

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	agentclient "github.com/nexus-research-lab/nexus-agent-sdk-bridge/client"
	"github.com/nexus-research-lab/nexus/internal/infra/appfs"
	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	projectsvc "github.com/nexus-research-lab/nexus/internal/service/project"
	workspacestore "github.com/nexus-research-lab/nexus/internal/storage/workspace"
)

type stubCoordinatorProjects struct{ conversationID string }

func (s stubCoordinatorProjects) CoordinatorByConversation(_ context.Context, _ string, conversationID string) (*projectsvc.Coordinator, error) {
	if conversationID != s.conversationID {
		return nil, nil
	}
	return &projectsvc.Coordinator{ProjectID: "proj_test", Status: protocol.ProjectStatusActive, WorkDirState: protocol.ProjectWorkDirOK}, nil
}

func (stubCoordinatorProjects) ProjectResident(context.Context, string, string) (*projectsvc.Coordinator, error) {
	return nil, nil
}

func TestPrepareCoordinatorCreatesHiddenSessionOnce(t *testing.T) {
	f := newMainInboxFixture(t, "pconv_prepare")
	f.service.SetResidentScopes(stubCoordinatorProjects{conversationID: "pconv_prepare"}, nil)
	ctx := context.Background()
	workspacePath := mainAgentWorkspace(t, f.service)

	for range 2 {
		if err := f.service.PrepareResident(ctx, authctx.SystemUserID, f.sessionKey); err != nil {
			t.Fatalf("预建协调者会话失败: %v", err)
		}
	}
	item, _, err := f.service.Files.ForOwner(authctx.SystemUserID).FindSession([]string{workspacePath}, f.sessionKey)
	if err != nil || item == nil {
		t.Fatalf("协调者会话未建好: item=%v err=%v", item, err)
	}
	if protocol.SessionPurpose(*item) != protocol.SessionPurposeProjectCoordinator {
		t.Fatalf("会话用途 = %q, want 协调者", protocol.SessionPurpose(*item))
	}
	if hidden, _ := item.Options[protocol.OptionSessionHiddenFromDirectory].(bool); !hidden {
		t.Fatalf("协调者会话不应进入主智能体的会话目录: %+v", item.Options)
	}
}

func TestPrepareCoordinatorIgnoresMainWindow(t *testing.T) {
	f := newMainInboxFixture(t, "main_prepare")
	f.service.SetResidentScopes(stubCoordinatorProjects{conversationID: "pconv_other"}, nil)
	workspacePath := mainAgentWorkspace(t, f.service)

	if err := f.service.PrepareResident(context.Background(), authctx.SystemUserID, f.sessionKey); err != nil {
		t.Fatalf("主窗口会话不应报错: %v", err)
	}
	item, _, err := f.service.Files.ForOwner(authctx.SystemUserID).FindSession([]string{workspacePath}, f.sessionKey)
	if err != nil {
		t.Fatalf("读取会话失败: %v", err)
	}
	if item != nil {
		t.Fatalf("不是协调者的会话不应被预建: %+v", item)
	}
}

func mainAgentWorkspace(t *testing.T, service *Service) string {
	t.Helper()
	agentValue, err := service.Agents.GetAgent(context.Background(), "nexus")
	if err != nil {
		t.Fatalf("读取主智能体失败: %v", err)
	}
	return agentValue.WorkspacePath
}

func TestCoordinatorSessionPersistsAndResumesAcrossProjectWorkDir(t *testing.T) {
	f := newMainInboxFixture(t, "pconv_resume")
	f.service.SetResidentScopes(stubCoordinatorProjects{conversationID: "pconv_resume"}, nil)
	ctx := authctx.WithPrincipal(context.Background(), &authctx.Principal{
		UserID: authctx.SystemUserID,
		Role:   authctx.RoleOwner,
	})
	workspacePath := mainAgentWorkspace(t, f.service)

	if err := f.service.PrepareResident(ctx, authctx.SystemUserID, f.sessionKey); err != nil {
		t.Fatalf("预建协调者会话失败: %v", err)
	}
	item, _, err := f.service.Files.ForOwner(authctx.SystemUserID).FindSession([]string{workspacePath}, f.sessionKey)
	if err != nil || item == nil {
		t.Fatalf("读取协调者会话失败: item=%v err=%v", item, err)
	}

	projectWorkDir := t.TempDir()
	sdkSessionID := "4bb128b5-0190-4141-a6f8-2d080bec555d"
	transcriptDir := filepath.Join(
		appfs.UserRuntimeRootAt(appfs.StateRoot(), authctx.SystemUserID),
		"projects",
		workspacestore.TranscriptProjectDirectoryName(projectWorkDir),
	)
	if err := os.MkdirAll(transcriptDir, 0o700); err != nil {
		t.Fatal(err)
	}
	transcriptFile := filepath.Join(transcriptDir, sdkSessionID+".jsonl")
	if err := os.WriteFile(transcriptFile, []byte(`{"type":"user","uuid":"u1","session_id":"`+sdkSessionID+`","message":{"role":"user","content":"hi"}}`+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	synced, err := f.service.syncSDKSessionIDForOwner(
		ctx,
		authctx.SystemUserID,
		workspacePath,
		*item,
		sdkSessionID,
		string(agentclient.RuntimeNXS),
		"glm-coding-plan",
		"glm-5.3-flash",
		"fp-v1",
		sdkSessionSyncConstraint{transcriptWorkspacePath: projectWorkDir},
	)
	if err != nil {
		t.Fatalf("syncSDKSessionIDForOwner() error = %v", err)
	}
	if synced.SessionID == nil || *synced.SessionID != sdkSessionID {
		t.Fatalf("synced SessionID = %v, want %q", synced.SessionID, sdkSessionID)
	}
	if gotCWD := protocol.SessionTranscriptWorkspace(workspacePath, synced); gotCWD != projectWorkDir {
		t.Fatalf("SessionTranscriptWorkspace() = %q, want %q", gotCWD, projectWorkDir)
	}

	reloaded, _, err := f.service.Files.ForOwner(authctx.SystemUserID).FindSession([]string{workspacePath}, f.sessionKey)
	if err != nil || reloaded == nil || reloaded.SessionID == nil || *reloaded.SessionID != sdkSessionID {
		t.Fatalf("落盘后的协调者会话未保留 session_id: %+v err=%v", reloaded, err)
	}
	opts := agentclient.NewOptions()
	opts.Runtime.Kind = agentclient.RuntimeNXS
	opts.Model = "glm-5.3-flash"
	opts.Session.ResumeID = *reloaded.SessionID
	if wrongResumeID, _ := f.service.resolveReusableSDKSessionID(
		ctx,
		workspacePath,
		*reloaded,
		"glm-coding-plan",
		opts,
		"fp-v1",
		false,
	); wrongResumeID != "" {
		t.Fatalf("用 Agent workspace 查找项目 transcript 不应命中: %q", wrongResumeID)
	}
	resumeID, shouldFork := f.service.resolveReusableSDKSessionID(
		ctx,
		projectWorkDir,
		*reloaded,
		"glm-coding-plan",
		opts,
		"fp-v1",
		false,
	)
	if resumeID != sdkSessionID || shouldFork {
		t.Fatalf("resolveReusableSDKSessionID() = (%q, %v), want (%q, false)", resumeID, shouldFork, sdkSessionID)
	}
}
