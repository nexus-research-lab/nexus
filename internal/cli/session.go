package cli

import (
	"github.com/spf13/cobra"

	"github.com/nexus-research-lab/nexus/internal/app"
	sessionsvc "github.com/nexus-research-lab/nexus/internal/service/session"
)

func newSessionCommand(services *cliServiceProvider) *cobra.Command {
	command := &cobra.Command{Use: "session", Short: "session 领域命令"}

	var listAgentID string
	listCmd := itemsCmd(services, "session", "list", "list", "列出会话", nil,
		func(cmd *cobra.Command, apps *app.AppServices, _ []string) (any, error) {
			if listAgentID != "" {
				return apps.Core.Session.ListAgentSessions(cmd.Context(), listAgentID)
			}
			return apps.Core.Session.ListSessions(cmd.Context())
		},
	)
	listCmd.Flags().StringVar(&listAgentID, "agent-id", "", "filter by agent id")

	var getKey string
	getCmd := itemCmd(services, "session", "get", "get", "读取单个会话", nil,
		func(cmd *cobra.Command, apps *app.AppServices, _ []string) (any, error) {
			return apps.Core.Session.GetSession(cmd.Context(), getKey)
		},
	)
	getCmd.Flags().StringVar(&getKey, "session-key", "", "structured session key")
	markFlagsRequired(getCmd, "session-key")

	var createReq sessionsvc.CreateRequest
	createCmd := itemCmd(services, "session", "create", "create", "创建会话", nil,
		func(cmd *cobra.Command, apps *app.AppServices, _ []string) (any, error) {
			return apps.Core.Session.CreateSession(cmd.Context(), createReq)
		},
	)
	createCmd.Flags().StringVar(&createReq.SessionKey, "session-key", "", "structured session key")
	createCmd.Flags().StringVar(&createReq.AgentID, "agent-id", "", "agent id override")
	createCmd.Flags().StringVar(&createReq.Title, "title", "", "session title")
	markFlagsRequired(createCmd, "session-key")

	var updateKey, updateTitle string
	updateCmd := itemCmd(services, "session", "update", "update", "更新会话标题", nil,
		func(cmd *cobra.Command, apps *app.AppServices, _ []string) (any, error) {
			return apps.Core.Session.UpdateSession(cmd.Context(), updateKey, sessionsvc.UpdateRequest{Title: &updateTitle})
		},
	)
	updateCmd.Flags().StringVar(&updateKey, "session-key", "", "structured session key")
	updateCmd.Flags().StringVar(&updateTitle, "title", "", "session title")
	markFlagsRequired(updateCmd, "session-key")

	var msgKey string
	messagesCmd := itemsCmd(services, "session", "messages", "messages", "读取会话消息", nil,
		func(cmd *cobra.Command, apps *app.AppServices, _ []string) (any, error) {
			return apps.Core.Session.GetSessionMessages(cmd.Context(), msgKey)
		},
	)
	messagesCmd.Flags().StringVar(&msgKey, "session-key", "", "structured session key")
	markFlagsRequired(messagesCmd, "session-key")

	var deleteKey string
	deleteCmd := successCmd(services, "session", "delete", "delete", "删除会话", nil,
		func(cmd *cobra.Command, apps *app.AppServices, _ []string) error {
			return apps.Core.Session.DeleteSession(cmd.Context(), deleteKey)
		},
	)
	deleteCmd.Flags().StringVar(&deleteKey, "session-key", "", "structured session key")
	markFlagsRequired(deleteCmd, "session-key")

	command.AddCommand(listCmd, getCmd, createCmd, updateCmd, messagesCmd, deleteCmd)
	return command
}
