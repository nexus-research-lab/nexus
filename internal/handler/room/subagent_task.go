package room

import (
	"errors"
	"net/http"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/protocol"
	roompkg "github.com/nexus-research-lab/nexus/internal/service/room"

	"github.com/go-chi/chi/v5"
)

// HandleConversationSubagentTasks 返回 conversation 中的后台 subagent task。
func (h *Handlers) HandleConversationSubagentTasks(writer http.ResponseWriter, request *http.Request) {
	if sessionKey, ok := h.resolveConversationTaskSessionKey(writer, request); ok {
		h.api.HandleSubagentTasks(writer, request, h.sessions, sessionKey)
	}
}

// HandleConversationSubagentTaskMessages 返回 conversation 中 subagent task 的只读 transcript。
func (h *Handlers) HandleConversationSubagentTaskMessages(writer http.ResponseWriter, request *http.Request) {
	if sessionKey, ok := h.resolveConversationTaskSessionKey(writer, request); ok {
		h.api.HandleSubagentTaskMessages(writer, request, h.sessions, sessionKey)
	}
}

// HandleStopConversationSubagentTask 停止 conversation 中的后台 subagent task。
func (h *Handlers) HandleStopConversationSubagentTask(writer http.ResponseWriter, request *http.Request) {
	if sessionKey, ok := h.resolveConversationTaskSessionKey(writer, request); ok {
		h.api.HandleStopSubagentTask(writer, request, h.sessions, sessionKey)
	}
}

// HandleSendConversationSubagentTaskMessage 向 conversation 中的 subagent task 发送后续消息。
func (h *Handlers) HandleSendConversationSubagentTaskMessage(writer http.ResponseWriter, request *http.Request) {
	if sessionKey, ok := h.resolveConversationTaskSessionKey(writer, request); ok {
		h.api.HandleSendSubagentTaskMessage(writer, request, h.sessions, sessionKey)
	}
}

func (h *Handlers) resolveConversationTaskSessionKey(writer http.ResponseWriter, request *http.Request) (string, bool) {
	roomID := chi.URLParam(request, "room_id")
	conversationID := chi.URLParam(request, "conversation_id")
	contextValue, err := h.roomService.GetConversationContext(request.Context(), conversationID)
	if errors.Is(err, roompkg.ErrConversationNotFound) {
		h.api.WriteFailure(writer, http.StatusNotFound, "资源不存在")
		return "", false
	}
	if err != nil {
		h.api.WriteFailure(writer, http.StatusInternalServerError, err.Error())
		return "", false
	}
	if contextValue.Room.ID != roomID {
		h.api.WriteFailure(writer, http.StatusNotFound, "资源不存在")
		return "", false
	}

	sessionKey := protocol.BuildRoomSharedSessionKey(conversationID)
	if contextValue.Room.RoomType == protocol.RoomTypeDM {
		primarySession := findPrimaryConversationSession(contextValue.Sessions)
		if primarySession == nil || strings.TrimSpace(primarySession.AgentID) == "" {
			h.api.WriteFailure(writer, http.StatusNotFound, "资源不存在")
			return "", false
		}
		sessionKey = protocol.BuildRoomAgentSessionKey(
			conversationID,
			strings.TrimSpace(primarySession.AgentID),
			protocol.RoomTypeDM,
		)
	}
	return sessionKey, true
}
