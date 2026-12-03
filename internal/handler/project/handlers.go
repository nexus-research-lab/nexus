// INPUT: 已认证的 Project HTTP 请求：JSON 正文、multipart 上传与路径参数 project_id / item_id。
// OUTPUT: protocol.ProjectView、ProjectGoalDraft 等 owner 作用域视图；领域错误映射为带 project.* code 的 FailureCore。
// POS: Project HTTP 传输适配层；不承载业务规则。
package project

import (
	"errors"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"

	"github.com/nexus-research-lab/nexus/internal/handler/shared"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	projectsvc "github.com/nexus-research-lab/nexus/internal/service/project"
	workspacesvc "github.com/nexus-research-lab/nexus/internal/service/workspace"
)

// Handlers 封装 Project HTTP handlers。
type Handlers struct {
	api      *shared.API
	projects *projectsvc.Service
}

// New 创建 Project handlers。
func New(api *shared.API, projects *projectsvc.Service) *Handlers {
	return &Handlers{api: api, projects: projects}
}

type createRequest struct {
	WorkDir      string                   `json:"work_dir"`
	Name         string                   `json:"name"`
	Goal         string                   `json:"goal"`
	Instructions string                   `json:"instructions"`
	Settings     protocol.ProjectSettings `json:"settings"`
}

type updateRequest struct {
	Revision     int64                     `json:"revision"`
	WorkDir      *string                   `json:"work_dir"`
	Name         *string                   `json:"name"`
	Goal         *string                   `json:"goal"`
	Instructions *string                   `json:"instructions"`
	Status       *protocol.ProjectStatus   `json:"status"`
	Settings     *protocol.ProjectSettings `json:"settings"`
}

// HandleList 列出当前 owner 的项目；include_archived=true 时包含已归档的。
func (h *Handlers) HandleList(writer http.ResponseWriter, request *http.Request) {
	projects, err := h.projects.List(request.Context(), request.URL.Query().Get("include_archived") == "true")
	if err != nil {
		h.writeError(writer, request, err)
		return
	}
	h.api.WriteSuccess(writer, projects)
}

// HandleCreate 新建项目。
func (h *Handlers) HandleCreate(writer http.ResponseWriter, request *http.Request) {
	var payload createRequest
	if !h.api.BindJSON(writer, request, &payload) {
		return
	}
	project, err := h.projects.Create(request.Context(), projectsvc.CreateInput{
		WorkDir:      strings.TrimSpace(payload.WorkDir),
		Name:         strings.TrimSpace(payload.Name),
		Goal:         strings.TrimSpace(payload.Goal),
		Instructions: strings.TrimSpace(payload.Instructions),
		Settings:     trimSettings(payload.Settings),
	})
	if err != nil {
		h.writeError(writer, request, err)
		return
	}
	h.api.WriteSuccess(writer, project)
}

// HandleGet 读取一个项目。
func (h *Handlers) HandleGet(writer http.ResponseWriter, request *http.Request) {
	project, err := h.projects.Get(request.Context(), chi.URLParam(request, "project_id"))
	if err != nil {
		h.writeError(writer, request, err)
		return
	}
	h.api.WriteSuccess(writer, project)
}

// HandleUpdate 按 revision 条件修改项目，包括暂停 / 恢复、归档 / 取消归档与重新指定目录。
func (h *Handlers) HandleUpdate(writer http.ResponseWriter, request *http.Request) {
	var payload updateRequest
	if !h.api.BindJSON(writer, request, &payload) {
		return
	}
	var settings *protocol.ProjectSettings
	if payload.Settings != nil {
		trimmed := trimSettings(*payload.Settings)
		settings = &trimmed
	}
	project, err := h.projects.Update(request.Context(), chi.URLParam(request, "project_id"), projectsvc.UpdateInput{
		Revision:     payload.Revision,
		WorkDir:      trimmedPointer(payload.WorkDir),
		Name:         trimmedPointer(payload.Name),
		Goal:         trimmedPointer(payload.Goal),
		Instructions: trimmedPointer(payload.Instructions),
		Status:       payload.Status,
		Settings:     settings,
	})
	if err != nil {
		h.writeError(writer, request, err)
		return
	}
	h.api.WriteSuccess(writer, project)
}

// HandleDelete 删除项目；不删除工作目录。
func (h *Handlers) HandleDelete(writer http.ResponseWriter, request *http.Request) {
	if err := h.projects.Delete(request.Context(), chi.URLParam(request, "project_id")); err != nil {
		h.writeError(writer, request, err)
		return
	}
	h.api.WriteSuccess(writer, map[string]bool{"deleted": true})
}

// HandleListContextItems 列出项目的附加文件。
func (h *Handlers) HandleListContextItems(writer http.ResponseWriter, request *http.Request) {
	items, err := h.projects.ListContextItems(request.Context(), chi.URLParam(request, "project_id"))
	if err != nil {
		h.writeError(writer, request, err)
		return
	}
	h.api.WriteSuccess(writer, items)
}

// HandleUploadContextItem 上传一个附加文件（multipart 字段 file，可选 label）。
func (h *Handlers) HandleUploadContextItem(writer http.ResponseWriter, request *http.Request) {
	request.Body = http.MaxBytesReader(writer, request.Body, projectsvc.ContextItemMaxBytes+1<<20)
	file, header, err := request.FormFile("file")
	if err != nil {
		h.writeError(writer, request, projectsvc.ErrInvalidInput)
		return
	}
	defer file.Close()
	item, err := h.projects.AddContextItem(
		request.Context(),
		chi.URLParam(request, "project_id"),
		header.Filename,
		strings.TrimSpace(request.FormValue("label")),
		file,
	)
	if err != nil {
		h.writeError(writer, request, err)
		return
	}
	h.api.WriteSuccess(writer, item)
}

// HandleDeleteContextItem 删除一个附加文件。
func (h *Handlers) HandleDeleteContextItem(writer http.ResponseWriter, request *http.Request) {
	err := h.projects.DeleteContextItem(
		request.Context(),
		chi.URLParam(request, "project_id"),
		chi.URLParam(request, "item_id"),
	)
	if err != nil {
		h.writeError(writer, request, err)
		return
	}
	h.api.WriteSuccess(writer, map[string]bool{"deleted": true})
}

// HandleListWorkDirCandidates 列出服务端部署可选的工作目录。
func (h *Handlers) HandleListWorkDirCandidates(writer http.ResponseWriter, request *http.Request) {
	candidates, err := h.projects.WorkDirCandidates(request.Context())
	if err != nil {
		h.writeError(writer, request, err)
		return
	}
	h.api.WriteSuccess(writer, candidates)
}

// HandleCreateWorkDirCandidate 在 owner 的工作目录根下新建一个目录。
func (h *Handlers) HandleCreateWorkDirCandidate(writer http.ResponseWriter, request *http.Request) {
	var payload struct {
		Name string `json:"name"`
	}
	if !h.api.BindJSON(writer, request, &payload) {
		return
	}
	candidate, err := h.projects.CreateWorkDirCandidate(request.Context(), strings.TrimSpace(payload.Name))
	if err != nil {
		h.writeError(writer, request, err)
		return
	}
	h.api.WriteSuccess(writer, candidate)
}

// HandleDraftGoal 用后台模型把主智能体的一段对话摘要为项目目标，供「转为项目」预填。
func (h *Handlers) HandleDraftGoal(writer http.ResponseWriter, request *http.Request) {
	var payload struct {
		SessionKey string `json:"session_key"`
	}
	if !h.api.BindJSON(writer, request, &payload) {
		return
	}
	goal, err := h.projects.DraftGoal(request.Context(), strings.TrimSpace(payload.SessionKey))
	if err != nil {
		h.writeError(writer, request, err)
		return
	}
	h.api.WriteSuccess(writer, protocol.ProjectGoalDraft{Goal: goal})
}

// projectFailures 把领域错误映射为状态码与稳定 code；未列出的错误一律 500。
var projectFailures = []struct {
	err      error
	status   int
	code     string
	category protocol.FailureCategory
}{
	{projectsvc.ErrNotFound, http.StatusNotFound, "project.not_found", protocol.FailureCategoryNotFound},
	{projectsvc.ErrRevisionConflict, http.StatusConflict, "project.revision_conflict", protocol.FailureCategoryConflict},
	{projectsvc.ErrWorkDirTaken, http.StatusConflict, "project.work_dir_taken", protocol.FailureCategoryConflict},
	{projectsvc.ErrWorkDirExists, http.StatusConflict, "project.work_dir_exists", protocol.FailureCategoryConflict},
	{projectsvc.ErrWorkDirRequired, http.StatusBadRequest, "project.work_dir_required", protocol.FailureCategoryValidation},
	{projectsvc.ErrWorkDirNotFound, http.StatusBadRequest, "project.work_dir_not_found", protocol.FailureCategoryValidation},
	{projectsvc.ErrWorkDirOutOfScope, http.StatusBadRequest, "project.work_dir_out_of_scope", protocol.FailureCategoryValidation},
	{projectsvc.ErrContextItemTooLarge, http.StatusRequestEntityTooLarge, "project.context_item_too_large", protocol.FailureCategoryValidation},
	{projectsvc.ErrInvalidInput, http.StatusBadRequest, "project.invalid_input", protocol.FailureCategoryValidation},
	{projectsvc.ErrWorkDirMissing, http.StatusConflict, "project.work_dir_missing", protocol.FailureCategoryConflict},
	{projectsvc.ErrGoalDraftUnavailable, http.StatusBadRequest, "project.goal_draft_unavailable", protocol.FailureCategoryValidation},
	// 文件面沿用 workspace 的规则与 code，记忆编辑器按同一 code 识别冲突。
	{workspacesvc.ErrFileNotFound, http.StatusNotFound, "workspace.file_not_found", protocol.FailureCategoryNotFound},
	{workspacesvc.ErrFileRevisionConflict, http.StatusConflict, "workspace.file_revision_conflict", protocol.FailureCategoryConflict},
	{workspacesvc.ErrFileTooLarge, http.StatusRequestEntityTooLarge, "workspace.file_too_large", protocol.FailureCategoryValidation},
	{workspacesvc.ErrPathInvalid, http.StatusBadRequest, "workspace.path_invalid", protocol.FailureCategoryValidation},
	{workspacesvc.ErrMutationInvalid, http.StatusBadRequest, "workspace.mutation_invalid", protocol.FailureCategoryValidation},
}

func (h *Handlers) writeError(writer http.ResponseWriter, request *http.Request, err error) {
	for _, failure := range projectFailures {
		if errors.Is(err, failure.err) {
			h.api.WriteError(writer, request, failure.status, shared.FailureSpec{
				Code:     failure.code,
				Category: failure.category,
				Effect:   protocol.FailureEffectNotApplied,
				Detail:   failure.err.Error(),
			})
			return
		}
	}
	h.api.WriteError(writer, request, http.StatusInternalServerError, shared.FailureSpec{
		Code:     "project.request_failed",
		Category: protocol.FailureCategoryInternal,
		Effect:   protocol.FailureEffectUnknown,
		Cause:    err,
	})
}

func trimmedPointer(value *string) *string {
	if value == nil {
		return nil
	}
	trimmed := strings.TrimSpace(*value)
	return &trimmed
}

func trimSettings(value protocol.ProjectSettings) protocol.ProjectSettings {
	value.CoordinatorModel = strings.TrimSpace(value.CoordinatorModel)
	value.ThreadExecutorAgentID = strings.TrimSpace(value.ThreadExecutorAgentID)
	value.ThreadModel = strings.TrimSpace(value.ThreadModel)
	value.ThreadEffort = strings.TrimSpace(value.ThreadEffort)
	return value
}
