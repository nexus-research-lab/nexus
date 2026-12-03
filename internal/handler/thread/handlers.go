// INPUT: 已认证的线程请求：路径参数 project_id / thread_id、新建任务的标题与说明、收尾结局。
// OUTPUT: protocol.ThreadView 列表、新建或收尾后的线程视图；领域错误映射为带 thread.* code 的 FailureCore。
// POS: 线程的 HTTP 适配层；主窗口用户可以直接开任务，项目里开线程与发消息只经协调者工具。
package thread

import (
	"errors"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"

	"github.com/nexus-research-lab/nexus/internal/handler/shared"
	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	threadsvc "github.com/nexus-research-lab/nexus/internal/service/thread"
)

// Handlers 封装线程 HTTP handlers。
type Handlers struct {
	api     *shared.API
	threads *threadsvc.Service
}

// New 创建线程 handlers。
func New(api *shared.API, threads *threadsvc.Service) *Handlers {
	return &Handlers{api: api, threads: threads}
}

// HandleListMain 列出主窗口的线程。
func (h *Handlers) HandleListMain(writer http.ResponseWriter, request *http.Request) {
	h.list(writer, request, protocol.MainThreadScope())
}

// HandleStartMain 由用户在任务面板直接开一条主窗口线程；任务说明即用户原话，标题可省略（取任务第一行）。
func (h *Handlers) HandleStartMain(writer http.ResponseWriter, request *http.Request) {
	var payload struct {
		Title string `json:"title"`
		Task  string `json:"task"`
	}
	if !h.api.BindJSON(writer, request, &payload) {
		return
	}
	ctx := request.Context()
	view, err := h.threads.Start(ctx, authctx.OwnerUserID(ctx), protocol.MainThreadScope(), threadsvc.StartInput{
		Title:     strings.TrimSpace(payload.Title),
		Task:      strings.TrimSpace(payload.Task),
		CreatedBy: protocol.ThreadByUser,
	})
	h.write(writer, request, view, err)
}

// HandleCloseMain 收尾一条主窗口线程。
func (h *Handlers) HandleCloseMain(writer http.ResponseWriter, request *http.Request) {
	h.close(writer, request, protocol.MainThreadScope())
}

// HandleListProject 列出项目的线程。
func (h *Handlers) HandleListProject(writer http.ResponseWriter, request *http.Request) {
	h.list(writer, request, protocol.ProjectThreadScope(chi.URLParam(request, "project_id")))
}

// HandleCloseProject 收尾一条项目线程。
func (h *Handlers) HandleCloseProject(writer http.ResponseWriter, request *http.Request) {
	h.close(writer, request, protocol.ProjectThreadScope(chi.URLParam(request, "project_id")))
}

func (h *Handlers) list(writer http.ResponseWriter, request *http.Request, scope protocol.ThreadScope) {
	ctx := request.Context()
	threads, err := h.threads.List(ctx, authctx.OwnerUserID(ctx), scope)
	h.write(writer, request, threads, err)
}

// close 收尾一条线程：done 表示办完，stopped 同时中断它正在做的事。
func (h *Handlers) close(writer http.ResponseWriter, request *http.Request, scope protocol.ThreadScope) {
	var payload struct {
		Outcome protocol.ThreadState `json:"outcome"`
	}
	if !h.api.BindJSON(writer, request, &payload) {
		return
	}
	ctx := request.Context()
	view, err := h.threads.Close(ctx, authctx.OwnerUserID(ctx), scope, chi.URLParam(request, "thread_id"),
		protocol.ThreadState(strings.TrimSpace(string(payload.Outcome))))
	h.write(writer, request, view, err)
}

// threadFailures 把领域错误映射为状态码与稳定 code；未列出的错误一律 500。
var threadFailures = []struct {
	err      error
	status   int
	code     string
	category protocol.FailureCategory
}{
	{threadsvc.ErrNotFound, http.StatusNotFound, "thread.not_found", protocol.FailureCategoryNotFound},
	{threadsvc.ErrInvalidInput, http.StatusBadRequest, "thread.invalid_input", protocol.FailureCategoryValidation},
	{threadsvc.ErrScopeNotActive, http.StatusConflict, "thread.scope_not_active", protocol.FailureCategoryConflict},
	{threadsvc.ErrThreadQueued, http.StatusConflict, "thread.queued", protocol.FailureCategoryConflict},
	{threadsvc.ErrThreadLimit, http.StatusTooManyRequests, "thread.limit", protocol.FailureCategoryRateLimited},
	{threadsvc.ErrThreadsUnavailable, http.StatusServiceUnavailable, "thread.unavailable", protocol.FailureCategoryUnavailable},
}

func (h *Handlers) write(writer http.ResponseWriter, request *http.Request, value any, err error) {
	if err == nil {
		h.api.WriteSuccess(writer, value)
		return
	}
	for _, failure := range threadFailures {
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
		Code:     "thread.request_failed",
		Category: protocol.FailureCategoryInternal,
		Effect:   protocol.FailureEffectUnknown,
		Cause:    err,
	})
}
