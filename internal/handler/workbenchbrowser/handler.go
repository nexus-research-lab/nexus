// INPUT: 已认证的桌面前端 WebSocket 请求、握手与回执帧。
// OUTPUT: 按 owner 登记到 service/workbenchbrowser 的宿主连接，以及按连接身份转交的回执。
// POS: 工作台浏览器 transport 信任边界；owner 只取自认证上下文，从不接受客户端声明。
package workbenchbrowser

import (
	"context"
	"net/http"
	"time"

	handlershared "github.com/nexus-research-lab/nexus/internal/handler/shared"
	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	workbenchsvc "github.com/nexus-research-lab/nexus/internal/service/workbenchbrowser"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
)

const (
	readyTimeout = 5 * time.Second
	writeTimeout = 10 * time.Second
	pingEvery    = 20 * time.Second
	// 截图结果以 base64 回传，读上限需容纳整屏 PNG。
	readLimit = 32 << 20
)

type wireMessage struct {
	Type            string         `json:"type"`
	ID              string         `json:"id,omitempty"`
	ProtocolVersion string         `json:"protocol_version,omitempty"`
	Result          map[string]any `json:"result,omitempty"`
	Error           string         `json:"error,omitempty"`
}

// Handler 处理桌面前端的工作台浏览器宿主连接。
type Handler struct {
	service        *workbenchsvc.Service
	allowedOrigins []string
}

// New 创建 handler；服务未启用（非桌面宿主）时返回 nil。
func New(service *workbenchsvc.Service, allowedOrigins []string) *Handler {
	if service == nil {
		return nil
	}
	return &Handler{service: service, allowedOrigins: append([]string(nil), allowedOrigins...)}
}

// HandleWebSocket 完成握手后把连接登记为该 owner 的活动宿主，直到断开。
func (h *Handler) HandleWebSocket(writer http.ResponseWriter, request *http.Request) {
	if h == nil || h.service == nil {
		http.NotFound(writer, request)
		return
	}
	owner := authctx.OwnerUserID(request.Context())
	originPatterns := h.allowedOrigins
	if len(originPatterns) == 0 {
		originPatterns = []string{"*"}
	}
	connection, err := websocket.Accept(writer, request, &websocket.AcceptOptions{
		OriginPatterns: originPatterns,
		Subprotocols:   []string{handlershared.DesktopWebSocketSubprotocol},
	})
	if err != nil {
		return
	}
	connection.SetReadLimit(readLimit)
	defer connection.CloseNow()

	ctx, cancel := context.WithCancel(request.Context())
	defer cancel()
	readyCtx, readyCancel := context.WithTimeout(ctx, readyTimeout)
	var ready wireMessage
	err = wsjson.Read(readyCtx, connection, &ready)
	readyCancel()
	if err != nil || ready.Type != "workbench_browser.ready" || ready.ProtocolVersion != workbenchsvc.ProtocolVersion {
		_ = connection.Close(websocket.StatusPolicyViolation, "invalid workbench browser handshake")
		return
	}

	send := boundedSender(func(ctx context.Context, payload any) error {
		return wsjson.Write(ctx, connection, payload)
	})
	if owner == "" {
		return
	}
	// 先回 accepted 再登记为活动宿主，保证握手响应严格先于任何业务指令。
	if err = send(ctx, map[string]any{
		"type":             "workbench_browser.accepted",
		"protocol_version": workbenchsvc.ProtocolVersion,
	}); err != nil {
		return
	}
	hostID, detach := h.service.Attach(owner, send)
	if hostID == 0 {
		return
	}
	defer detach()
	go keepAlive(ctx, cancel, connection)

	for {
		var inbound wireMessage
		if err = wsjson.Read(ctx, connection, &inbound); err != nil {
			return
		}
		if inbound.Type == "workbench_browser.result" {
			h.service.Resolve(hostID, inbound.ID, inbound.Result, inbound.Error)
		}
	}
}

func keepAlive(ctx context.Context, cancel context.CancelFunc, connection *websocket.Conn) {
	ticker := time.NewTicker(pingEvery)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			pingCtx, pingCancel := context.WithTimeout(ctx, writeTimeout)
			err := connection.Ping(pingCtx)
			pingCancel()
			if err != nil {
				cancel()
				_ = connection.CloseNow()
				return
			}
		}
	}
}

// boundedSender 串行化写入，并把等锁时间计入写超时。
func boundedSender(write func(context.Context, any) error) func(context.Context, any) error {
	gate := make(chan struct{}, 1)
	return func(parent context.Context, payload any) error {
		ctx, cancel := context.WithTimeout(parent, writeTimeout)
		defer cancel()
		select {
		case gate <- struct{}{}:
		case <-ctx.Done():
			return ctx.Err()
		}
		defer func() { <-gate }()
		return write(ctx, payload)
	}
}
