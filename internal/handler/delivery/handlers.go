// INPUT: 已认证的主窗口或项目产出请求。
// OUTPUT: protocol.DeliveryView 列表（新的在前）；项目不存在写出 project.not_found，其他失败写出 delivery.request_failed。
// POS: 交付记录的 HTTP 适配层；哪些会话属于主窗口或项目由服务层判定。
package delivery

import (
	"errors"
	"net/http"

	"github.com/nexus-research-lab/nexus/internal/handler/shared"
	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	deliverysvc "github.com/nexus-research-lab/nexus/internal/service/delivery"
	projectsvc "github.com/nexus-research-lab/nexus/internal/service/project"

	"github.com/go-chi/chi/v5"
)

// Handlers 封装交付 HTTP handlers。
type Handlers struct {
	api        *shared.API
	deliveries *deliverysvc.Service
}

// New 创建交付 handlers。
func New(api *shared.API, deliveries *deliverysvc.Service) *Handlers {
	return &Handlers{api: api, deliveries: deliveries}
}

// HandleListMain 列出主窗口与主窗口后台线程交付过的文件。
func (h *Handlers) HandleListMain(writer http.ResponseWriter, request *http.Request) {
	ctx := request.Context()
	views, err := h.deliveries.ListMain(ctx, authctx.OwnerUserID(ctx))
	h.writeList(writer, request, views, err)
}

// HandleListProject 列出项目协调者与项目线程交付过的文件。
func (h *Handlers) HandleListProject(writer http.ResponseWriter, request *http.Request) {
	ctx := request.Context()
	views, err := h.deliveries.ListProject(ctx, authctx.OwnerUserID(ctx), chi.URLParam(request, "project_id"))
	h.writeList(writer, request, views, err)
}

func (h *Handlers) writeList(writer http.ResponseWriter, request *http.Request, views []protocol.DeliveryView, err error) {
	if errors.Is(err, projectsvc.ErrNotFound) {
		h.api.WriteError(writer, request, http.StatusNotFound, shared.FailureSpec{
			Code:     "project.not_found",
			Category: protocol.FailureCategoryNotFound,
			Effect:   protocol.FailureEffectNotApplicable,
		})
		return
	}
	if err != nil {
		h.api.WriteError(writer, request, http.StatusInternalServerError, shared.FailureSpec{
			Code:     "delivery.request_failed",
			Category: protocol.FailureCategoryInternal,
			Effect:   protocol.FailureEffectUnknown,
			Cause:    err,
		})
		return
	}
	h.api.WriteSuccess(writer, views)
}
