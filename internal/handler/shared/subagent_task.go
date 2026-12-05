// INPUT: 会话 subagent task HTTP 请求、已解析 sessionKey 与 session 服务。
// OUTPUT: 列表/transcript/停止/追问的统一 JSON 响应与错误映射。
// POS: 供 agent/room handler 共用的后台 subagent task HTTP 适配层。
package shared

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"

	sessionpkg "github.com/nexus-research-lab/nexus/internal/service/session"
)

// SubagentTaskService 定义 subagent task HTTP 端点依赖的 session 能力。
type SubagentTaskService interface {
	ListSubagentTasks(context.Context, string) (*sessionpkg.SubagentTaskList, error)
	GetSubagentTaskMessages(context.Context, string, string) (*sessionpkg.SubagentTaskMessages, error)
	StopSubagentTask(context.Context, string, string) (*sessionpkg.SubagentTaskStopResult, error)
	SendSubagentTaskMessage(context.Context, string, string, string) (*sessionpkg.SubagentTaskMessageResult, error)
}

type subagentTaskMessageRequest struct {
	Message string `json:"message"`
}

// HandleSubagentTasks 返回指定 session 中的后台 subagent task 列表。
func (a *API) HandleSubagentTasks(
	writer http.ResponseWriter,
	request *http.Request,
	sessions SubagentTaskService,
	sessionKey string,
	extraNotFound ...error,
) {
	list, err := sessions.ListSubagentTasks(request.Context(), sessionKey)
	if err != nil {
		a.WriteSubagentTaskError(writer, err, extraNotFound...)
		return
	}
	a.WriteSuccess(writer, list)
}

// HandleSubagentTaskMessages 返回指定 subagent task 的只读 transcript。
func (a *API) HandleSubagentTaskMessages(
	writer http.ResponseWriter,
	request *http.Request,
	sessions SubagentTaskService,
	sessionKey string,
	extraNotFound ...error,
) {
	taskID := strings.TrimSpace(chi.URLParam(request, "task_id"))
	item, err := sessions.GetSubagentTaskMessages(request.Context(), sessionKey, taskID)
	if err != nil {
		a.WriteSubagentTaskError(writer, err, extraNotFound...)
		return
	}
	a.WriteSuccess(writer, item)
}

// HandleStopSubagentTask 停止指定 session 中的后台 subagent task。
func (a *API) HandleStopSubagentTask(
	writer http.ResponseWriter,
	request *http.Request,
	sessions SubagentTaskService,
	sessionKey string,
	extraNotFound ...error,
) {
	taskID := strings.TrimSpace(chi.URLParam(request, "task_id"))
	result, err := sessions.StopSubagentTask(request.Context(), sessionKey, taskID)
	if err != nil {
		a.WriteSubagentTaskError(writer, err, extraNotFound...)
		return
	}
	a.WriteSuccess(writer, result)
}

// HandleSendSubagentTaskMessage 向指定 subagent task 发送后续消息。
func (a *API) HandleSendSubagentTaskMessage(
	writer http.ResponseWriter,
	request *http.Request,
	sessions SubagentTaskService,
	sessionKey string,
	extraNotFound ...error,
) {
	taskID := strings.TrimSpace(chi.URLParam(request, "task_id"))
	var payload subagentTaskMessageRequest
	if !a.BindJSON(writer, request, &payload) {
		return
	}
	result, err := sessions.SendSubagentTaskMessage(request.Context(), sessionKey, taskID, payload.Message)
	if err != nil {
		a.WriteSubagentTaskError(writer, err, extraNotFound...)
		return
	}
	a.WriteSuccess(writer, result)
}

// WriteSubagentTaskError 统一映射 subagent task 相关错误到 HTTP 响应。
func (a *API) WriteSubagentTaskError(writer http.ResponseWriter, err error, extraNotFound ...error) {
	if IsStructuredSessionKeyError(err) {
		a.WriteFailure(writer, http.StatusUnprocessableEntity, err.Error())
		return
	}
	if errors.Is(err, sessionpkg.ErrSessionNotFound) || errors.Is(err, sessionpkg.ErrSubagentTaskNotFound) {
		a.WriteFailure(writer, http.StatusNotFound, "资源不存在")
		return
	}
	for _, target := range extraNotFound {
		if errors.Is(err, target) {
			a.WriteFailure(writer, http.StatusNotFound, "资源不存在")
			return
		}
	}
	switch {
	case errors.Is(err, sessionpkg.ErrSubagentOperationUnsupported):
		a.WriteJSON(writer, http.StatusConflict, map[string]any{
			"code":    "subagent_operation_unsupported",
			"message": "failed",
			"success": false,
			"data":    map[string]any{"detail": "当前运行时不支持该操作"},
		})
	case errors.Is(err, sessionpkg.ErrSubagentRuntimeUnavailable):
		a.WriteFailure(writer, http.StatusConflict, "任务当前不在线或已结束")
	case errors.Is(err, sessionpkg.ErrSubagentTaskNotRunning):
		a.WriteFailure(writer, http.StatusConflict, "任务当前不在运行中")
	default:
		a.WriteFailure(writer, http.StatusInternalServerError, err.Error())
	}
}
