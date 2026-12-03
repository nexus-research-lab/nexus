package sharedworkspace

import (
	"errors"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"

	"github.com/nexus-research-lab/nexus/internal/handler/shared"
	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	authsvc "github.com/nexus-research-lab/nexus/internal/service/auth"
	workspacesvc "github.com/nexus-research-lab/nexus/internal/service/sharedworkspace"
)

// Handlers 封装 shared workspace ACL 控制面。
type Handlers struct {
	api        *shared.API
	workspaces *workspacesvc.Service
}

// New 创建 shared workspace ACL handlers。
func New(api *shared.API, workspaces *workspacesvc.Service) *Handlers {
	return &Handlers{api: api, workspaces: workspaces}
}

// HandleList 返回当前宿主 registry 中的 shared workspace 及成员关系。
func (h *Handlers) HandleList(writer http.ResponseWriter, request *http.Request) {
	workspaces, err := h.workspaces.List(request.Context())
	if errors.Is(err, workspacesvc.ErrUnavailable) {
		h.api.WriteFailure(writer, http.StatusNotImplemented, err.Error())
		return
	}
	if err != nil {
		h.api.WriteFailure(writer, http.StatusInternalServerError, err.Error())
		return
	}
	h.api.WriteSuccess(writer, visibleWorkspaces(request, workspaces))
}

// visibleWorkspaces 将 shared workspace 列表按请求主体收窄。
//
// 管理员和 owner 需要看到完整成员关系来执行运维操作；普通成员只能看
// 自己已经加入的 shared workspace，并且不泄露其他成员标识。
func visibleWorkspaces(request *http.Request, workspaces []workspacesvc.Workspace) []workspacesvc.Workspace {
	principal := authctx.PrincipalFromContext(request.Context())
	if principal == nil {
		// 未启用认证时只有本地单用户，保留完整视图以兼容桌面端。
		return workspaces
	}
	role := strings.TrimSpace(principal.Role)
	if role == authctx.RoleOwner || role == authctx.RoleAdmin {
		return workspaces
	}

	ownerUserID := authsvc.OwnerUserID(request.Context())
	result := make([]workspacesvc.Workspace, 0, len(workspaces))
	for _, workspace := range workspaces {
		access := strings.TrimSpace(workspace.Members[ownerUserID])
		if access != "read" && access != "write" {
			continue
		}
		workspace.Members = map[string]string{ownerUserID: access}
		result = append(result, workspace)
	}
	return result
}

// HandleEnsure 创建 shared workspace 并将当前用户授予 write。
func (h *Handlers) HandleEnsure(writer http.ResponseWriter, request *http.Request) {
	if !canManageWorkspace(request) {
		h.api.WriteFailure(writer, http.StatusForbidden, "shared workspace admin access required")
		return
	}
	var payload struct {
		WorkspaceID string `json:"shared_workspace_id"`
	}
	if !h.api.BindJSON(writer, request, &payload) {
		return
	}
	result, err := h.workspaces.Ensure(request.Context(), payload.WorkspaceID)
	if errors.Is(err, workspacesvc.ErrInvalidWorkspaceID) {
		h.api.WriteFailure(writer, http.StatusBadRequest, err.Error())
		return
	}
	if errors.Is(err, workspacesvc.ErrUnavailable) {
		h.api.WriteFailure(writer, http.StatusNotImplemented, err.Error())
		return
	}
	if err != nil {
		h.api.WriteFailure(writer, http.StatusInternalServerError, err.Error())
		return
	}
	ownerUserID := authsvc.OwnerUserID(request.Context())
	if access := result.Workspace.Members[ownerUserID]; access != "read" && access != "write" {
		// launcher 只会给首次创建者原子授予 write；已存在项目绝不借
		// ensure 自动加成员，避免通过猜 ID 扩大共享目录权限。
		h.api.WriteFailure(writer, http.StatusForbidden, "shared workspace membership required")
		return
	}
	h.api.WriteSuccess(writer, result.Workspace)
}

// HandleGrantMember 更新 shared workspace 成员 ACL。
func (h *Handlers) HandleGrantMember(writer http.ResponseWriter, request *http.Request) {
	if !canManageWorkspaceMember(request) {
		h.api.WriteFailure(writer, http.StatusForbidden, "shared workspace member admin access required")
		return
	}
	var payload struct {
		Access string `json:"access"`
	}
	if !h.api.BindJSON(writer, request, &payload) {
		return
	}
	result, err := h.workspaces.Grant(
		request.Context(),
		chi.URLParam(request, "shared_workspace_id"),
		chi.URLParam(request, "owner_user_id"),
		payload.Access,
	)
	if errors.Is(err, workspacesvc.ErrInvalidWorkspaceID) ||
		errors.Is(err, workspacesvc.ErrInvalidOwnerUserID) ||
		errors.Is(err, workspacesvc.ErrInvalidAccess) {
		h.api.WriteFailure(writer, http.StatusBadRequest, err.Error())
		return
	}
	if errors.Is(err, workspacesvc.ErrUnavailable) {
		h.api.WriteFailure(writer, http.StatusNotImplemented, err.Error())
		return
	}
	if err != nil {
		h.api.WriteFailure(writer, http.StatusInternalServerError, err.Error())
		return
	}
	h.api.WriteSuccess(writer, result)
}

func canManageWorkspace(request *http.Request) bool {
	principal := authctx.PrincipalFromContext(request.Context())
	if principal == nil {
		return true
	}
	switch strings.TrimSpace(principal.Role) {
	case authctx.RoleOwner, authctx.RoleAdmin:
		return true
	default:
		return false
	}
}

func canManageWorkspaceMember(request *http.Request) bool {
	principal := authctx.PrincipalFromContext(request.Context())
	if principal == nil {
		return true
	}
	return strings.TrimSpace(principal.Role) == authctx.RoleAdmin
}
