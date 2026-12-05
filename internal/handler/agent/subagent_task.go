package agent

import (
	"net/http"

	agentpkg "github.com/nexus-research-lab/nexus/internal/service/agent"
)

// HandleSessionSubagentTasks 返回 session 中的后台 subagent task。
func (h *Handlers) HandleSessionSubagentTasks(writer http.ResponseWriter, request *http.Request) {
	h.api.HandleSubagentTasks(writer, request, h.sessions, sessionKeyPathParam(request), agentpkg.ErrAgentNotFound)
}

// HandleSessionSubagentTaskMessages 返回 subagent task 的只读 transcript。
func (h *Handlers) HandleSessionSubagentTaskMessages(writer http.ResponseWriter, request *http.Request) {
	h.api.HandleSubagentTaskMessages(writer, request, h.sessions, sessionKeyPathParam(request), agentpkg.ErrAgentNotFound)
}

// HandleStopSessionSubagentTask 停止 session 中的后台 subagent task。
func (h *Handlers) HandleStopSessionSubagentTask(writer http.ResponseWriter, request *http.Request) {
	h.api.HandleStopSubagentTask(writer, request, h.sessions, sessionKeyPathParam(request), agentpkg.ErrAgentNotFound)
}

// HandleSendSessionSubagentTaskMessage 向 session 中的 subagent task 发送后续消息。
func (h *Handlers) HandleSendSessionSubagentTaskMessage(writer http.ResponseWriter, request *http.Request) {
	h.api.HandleSendSubagentTaskMessage(writer, request, h.sessions, sessionKeyPathParam(request), agentpkg.ErrAgentNotFound)
}
