// INPUT: 已认证的线程请求：路径参数 project_id / thread_id 与收尾结局。
// OUTPUT: protocol.ProjectThreadView 列表与收尾后的线程视图。
// POS: 项目线程的 HTTP 适配层；开线程与发消息只经协调者工具，用户在这里只看与收尾。
package project

import (
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"

	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	"github.com/nexus-research-lab/nexus/internal/protocol"
)

// HandleListThreads 列出项目的线程。
func (h *Handlers) HandleListThreads(writer http.ResponseWriter, request *http.Request) {
	ctx := request.Context()
	threads, err := h.projects.ListThreads(ctx, authctx.OwnerUserID(ctx), chi.URLParam(request, "project_id"))
	h.write(writer, request, threads, err)
}

// HandleCloseThread 收尾一条线程：done 表示办完，stopped 同时中断它正在做的事。
func (h *Handlers) HandleCloseThread(writer http.ResponseWriter, request *http.Request) {
	var payload struct {
		Outcome protocol.ProjectThreadState `json:"outcome"`
	}
	if !h.api.BindJSON(writer, request, &payload) {
		return
	}
	ctx := request.Context()
	view, err := h.projects.CloseThread(ctx, authctx.OwnerUserID(ctx), chi.URLParam(request, "project_id"),
		chi.URLParam(request, "thread_id"), protocol.ProjectThreadState(strings.TrimSpace(string(payload.Outcome))))
	h.write(writer, request, view, err)
}
