// coordinator_session_test.go 覆盖 Project 协调者会话的预建：新项目在第一条输入前就有隐藏会话。
package dm

import (
	"context"
	"testing"

	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	projectsvc "github.com/nexus-research-lab/nexus/internal/service/project"
)

type stubCoordinatorProjects struct{ conversationID string }

func (s stubCoordinatorProjects) CoordinatorByConversation(_ context.Context, _ string, conversationID string) (*projectsvc.Coordinator, error) {
	if conversationID != s.conversationID {
		return nil, nil
	}
	return &projectsvc.Coordinator{ProjectID: "proj_test", Status: protocol.ProjectStatusActive, WorkDirState: protocol.ProjectWorkDirOK}, nil
}

func (stubCoordinatorProjects) ThreadByConversation(context.Context, string, string) (*projectsvc.Coordinator, error) {
	return nil, nil
}

func (stubCoordinatorProjects) ThreadRoundFinished(context.Context, string, string, string, string) {}

func (stubCoordinatorProjects) ReopenThread(context.Context, string, string) error { return nil }

func (stubCoordinatorProjects) ThreadActivityChanged(context.Context, string, string) {}

func TestPrepareCoordinatorCreatesHiddenSessionOnce(t *testing.T) {
	f := newMainInboxFixture(t, "pconv_prepare")
	f.service.SetCoordinatorProjects(stubCoordinatorProjects{conversationID: "pconv_prepare"})
	ctx := context.Background()
	workspacePath := mainAgentWorkspace(t, f.service)

	for range 2 {
		if err := f.service.PrepareCoordinator(ctx, authctx.SystemUserID, f.sessionKey); err != nil {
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
	f.service.SetCoordinatorProjects(stubCoordinatorProjects{conversationID: "pconv_other"})
	workspacePath := mainAgentWorkspace(t, f.service)

	if err := f.service.PrepareCoordinator(context.Background(), authctx.SystemUserID, f.sessionKey); err != nil {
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
