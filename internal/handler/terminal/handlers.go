// INPUT: 已鉴权的终端 HTTP/WebSocket 请求与 terminal 服务。
// OUTPUT: 终端生命周期 REST 响应与二进制/控制帧混合的 PTY WebSocket 双向通道。
// POS: 交互式终端 HTTP/WS 边界；遵循与 /chat/ws 相同的 Origin 与桌面子协议校验。
package terminal

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/coder/websocket"
	"github.com/go-chi/chi/v5"

	handlershared "github.com/nexus-research-lab/nexus/internal/handler/shared"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	agentpkg "github.com/nexus-research-lab/nexus/internal/service/agent"
	projectsvc "github.com/nexus-research-lab/nexus/internal/service/project"
	terminalpkg "github.com/nexus-research-lab/nexus/internal/service/terminal"
)

const (
	terminalWSReadLimit    = 64 * 1024
	terminalWSWriteTimeout = 10 * time.Second
)

// Handlers 封装交互式终端 HTTP/WS 处理器。
type Handlers struct {
	api            *handlershared.API
	terminal       *terminalpkg.Service
	allowedOrigins []string
}

// New 创建交互式终端 handlers。
func New(
	api *handlershared.API,
	terminal *terminalpkg.Service,
	allowedOrigins []string,
) *Handlers {
	return &Handlers{
		api:            api,
		terminal:       terminal,
		allowedOrigins: append([]string(nil), allowedOrigins...),
	}
}

// HandleCreateTerminal 在指定 Agent 的 workspace（或指定项目的工作目录）内启动新的 PTY 终端会话。
func (h *Handlers) HandleCreateTerminal(writer http.ResponseWriter, request *http.Request) {
	var payload struct {
		ProjectID string `json:"project_id"`
		Cwd       string `json:"cwd"`
		Cols      int    `json:"cols"`
		Rows      int    `json:"rows"`
	}
	if request.ContentLength > 0 {
		if !h.api.BindJSON(writer, request, &payload) {
			return
		}
	}
	info, err := h.terminal.Create(request.Context(), terminalpkg.CreateParams{
		AgentID:   chi.URLParam(request, "agent_id"),
		ProjectID: payload.ProjectID,
		Cwd:       payload.Cwd,
		Cols:      payload.Cols,
		Rows:      payload.Rows,
	})
	if errors.Is(err, agentpkg.ErrAgentNotFound) {
		h.api.WriteFailure(writer, http.StatusNotFound, "资源不存在")
		return
	}
	if errors.Is(err, projectsvc.ErrNotFound) {
		h.api.WriteError(writer, request, http.StatusNotFound, handlershared.FailureSpec{
			Code:     "project.not_found",
			Category: protocol.FailureCategoryNotFound,
			Effect:   protocol.FailureEffectNotApplied,
		})
		return
	}
	if errors.Is(err, terminalpkg.ErrProjectWorkDirUnavailable) {
		h.api.WriteError(writer, request, http.StatusConflict, handlershared.FailureSpec{
			Code:     "project.work_dir_missing",
			Category: protocol.FailureCategoryConflict,
			Effect:   protocol.FailureEffectNotApplied,
			Detail:   "项目工作目录已失效，请先重新指定目录",
		})
		return
	}
	if errors.Is(err, terminalpkg.ErrSandboxUnavailable) {
		h.api.WriteError(writer, request, http.StatusServiceUnavailable, handlershared.FailureSpec{
			Code:     "terminal.sandbox_unavailable",
			Category: protocol.FailureCategoryUnavailable,
			Effect:   protocol.FailureEffectNotApplied,
			Detail:   "当前隔离策略下不允许启动未受沙箱约束的交互式终端",
		})
		return
	}
	if errors.Is(err, terminalpkg.ErrTerminalLimitReached) {
		h.api.WriteError(writer, request, http.StatusTooManyRequests, handlershared.FailureSpec{
			Code:     "terminal.limit_reached",
			Category: protocol.FailureCategoryValidation,
			Effect:   protocol.FailureEffectNotApplied,
			Detail:   "活跃终端数量已达上限",
		})
		return
	}
	if errors.Is(err, terminalpkg.ErrInvalidCwd) {
		h.api.WriteFailure(writer, http.StatusBadRequest, "工作目录超出工作区范围")
		return
	}
	if err != nil {
		h.api.WriteFailure(writer, http.StatusInternalServerError, err.Error())
		return
	}
	h.api.WriteSuccess(writer, info)
}

// HandleListTerminals 返回指定 Agent 下的终端会话列表。
func (h *Handlers) HandleListTerminals(writer http.ResponseWriter, request *http.Request) {
	items, err := h.terminal.List(request.Context(), chi.URLParam(request, "agent_id"))
	if errors.Is(err, agentpkg.ErrAgentNotFound) {
		h.api.WriteFailure(writer, http.StatusNotFound, "资源不存在")
		return
	}
	if err != nil {
		h.api.WriteFailure(writer, http.StatusInternalServerError, err.Error())
		return
	}
	h.api.WriteSuccess(writer, items)
}

// HandleCloseTerminal 关闭并回收指定终端会话。
func (h *Handlers) HandleCloseTerminal(writer http.ResponseWriter, request *http.Request) {
	err := h.terminal.CloseSession(request.Context(), chi.URLParam(request, "terminal_id"))
	if errors.Is(err, terminalpkg.ErrTerminalNotFound) {
		h.api.WriteFailure(writer, http.StatusNotFound, "终端不存在")
		return
	}
	if err != nil {
		h.api.WriteFailure(writer, http.StatusInternalServerError, err.Error())
		return
	}
	h.api.WriteSuccess(writer, map[string]any{"closed": true})
}

// HandleTerminalWebSocket 升级并接管单个终端的二进制 I/O 与控制帧。
func (h *Handlers) HandleTerminalWebSocket(writer http.ResponseWriter, request *http.Request) {
	terminalID := chi.URLParam(request, "terminal_id")
	attachment, err := h.terminal.Attach(request.Context(), terminalID)
	if errors.Is(err, terminalpkg.ErrTerminalNotFound) {
		h.api.WriteFailure(writer, http.StatusNotFound, "终端不存在")
		return
	}
	if err != nil {
		h.api.WriteFailure(writer, http.StatusInternalServerError, err.Error())
		return
	}
	defer attachment.Unsubscribe()

	originPatterns := h.allowedOrigins
	if len(originPatterns) == 0 {
		originPatterns = []string{"*"}
	}
	conn, err := websocket.Accept(writer, request, &websocket.AcceptOptions{
		OriginPatterns: originPatterns,
		Subprotocols:   []string{handlershared.DesktopWebSocketSubprotocol},
	})
	if err != nil {
		return
	}
	defer func() { _ = conn.Close(websocket.StatusNormalClosure, "") }()
	conn.SetReadLimit(terminalWSReadLimit)

	ctx, cancel := context.WithCancel(request.Context())
	defer cancel()

	// 先回放 256 KiB 环形缓冲快照，恢复折叠/重连前的终端屏幕。
	if len(attachment.Snapshot) > 0 {
		if writeErr := writeWSFrame(ctx, conn, websocket.MessageBinary, attachment.Snapshot); writeErr != nil {
			return
		}
	}

	// 启动服务端输出泵：将 PTY 字节以二进制帧推送给前端，进程退出后发 JSON exit 帧。
	writeDone := make(chan struct{})
	go func() {
		defer close(writeDone)
		for {
			select {
			case <-ctx.Done():
				return
			case chunk, ok := <-attachment.Output:
				if !ok {
					select {
					case <-attachment.Done:
					default:
						// 进程仍在运行但订阅被摘除：客户端消费过慢，要求其重连并以快照重建屏幕。
						_ = conn.Close(websocket.StatusTryAgainLater, "terminal output lagged")
						cancel()
						return
					}
					if info, infoErr := h.terminal.GetInfo(request.Context(), terminalID); infoErr == nil {
						exitFrame, _ := json.Marshal(map[string]any{
							"type":      "exit",
							"exit_code": info.ExitCode,
						})
						_ = writeWSFrame(ctx, conn, websocket.MessageText, exitFrame)
					}
					return
				}
				if writeErr := writeWSFrame(ctx, conn, websocket.MessageBinary, chunk); writeErr != nil {
					cancel()
					return
				}
			}
		}
	}()

	// 客户端读取循环：二进制帧直接写入 stdin，文本帧解析 resize/input 控制消息。
	for {
		msgType, data, readErr := conn.Read(ctx)
		if readErr != nil {
			cancel()
			break
		}
		switch msgType {
		case websocket.MessageBinary:
			if writeErr := h.terminal.Write(request.Context(), terminalID, data); writeErr != nil {
				cancel()
			}
		case websocket.MessageText:
			var control struct {
				Type string `json:"type"`
				Cols int    `json:"cols"`
				Rows int    `json:"rows"`
				Data string `json:"data"`
			}
			if json.Unmarshal(data, &control) != nil {
				continue
			}
			switch control.Type {
			case "resize":
				_ = h.terminal.Resize(request.Context(), terminalID, control.Cols, control.Rows)
			case "input":
				if control.Data != "" {
					_ = h.terminal.Write(request.Context(), terminalID, []byte(control.Data))
				}
			}
		}
	}
	<-writeDone
}

func writeWSFrame(
	ctx context.Context,
	conn *websocket.Conn,
	msgType websocket.MessageType,
	data []byte,
) error {
	writeCtx, cancel := context.WithTimeout(ctx, terminalWSWriteTimeout)
	defer cancel()
	return conn.Write(writeCtx, msgType, data)
}
