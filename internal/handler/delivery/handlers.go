// INPUT: 已认证的主窗口产出请求。
// OUTPUT: protocol.DeliveryView 列表（新的在前）；失败写出 delivery.request_failed。
// POS: 交付记录的 HTTP 适配层；哪些会话属于主窗口由服务层判定。
package delivery

import (
	"net/http"

	"github.com/nexus-research-lab/nexus/internal/handler/shared"
	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	deliverysvc "github.com/nexus-research-lab/nexus/internal/service/delivery"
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
