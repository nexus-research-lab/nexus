package sharedworkspace

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	workspacesvc "github.com/nexus-research-lab/nexus/internal/service/sharedworkspace"
)

func TestVisibleWorkspacesFiltersAndRedactsMembersForRegularUser(t *testing.T) {
	request := httptest.NewRequest(http.MethodGet, "/api/shared-workspaces", nil)
	request = request.WithContext(authctx.WithPrincipal(context.Background(), &authctx.Principal{
		UserID: "user-b",
		Role:   authctx.RoleMember,
	}))
	workspaces := []workspacesvc.Workspace{
		{
			WorkspaceID: "shared",
			Members: map[string]string{
				"user-a": "write",
				"user-b": "read",
			},
		},
		{
			WorkspaceID: "private",
			Members:     map[string]string{"user-a": "write"},
		},
	}

	visible := visibleWorkspaces(request, workspaces)
	if len(visible) != 1 || visible[0].WorkspaceID != "shared" {
		t.Fatalf("普通成员可见项目错误: %+v", visible)
	}
	if len(visible[0].Members) != 1 || visible[0].Members["user-b"] != "read" {
		t.Fatalf("普通成员不应看到其他成员: %+v", visible[0].Members)
	}
}

func TestVisibleWorkspacesKeepsFullViewForAdmin(t *testing.T) {
	request := httptest.NewRequest(http.MethodGet, "/api/shared-workspaces", nil)
	request = request.WithContext(authctx.WithPrincipal(context.Background(), &authctx.Principal{
		UserID: "admin",
		Role:   authctx.RoleAdmin,
	}))
	workspaces := []workspacesvc.Workspace{{
		WorkspaceID: "shared",
		Members:     map[string]string{"user-a": "write", "user-b": "read"},
	}}

	visible := visibleWorkspaces(request, workspaces)
	if len(visible) != 1 || len(visible[0].Members) != 2 {
		t.Fatalf("管理员应保留完整项目视图: %+v", visible)
	}
}
