package cli

import (
	"fmt"

	"github.com/spf13/cobra"

	"github.com/nexus-research-lab/nexus/internal/app"
	"github.com/nexus-research-lab/nexus/internal/protocol"
)

func newConversationCommand(services *cliServiceProvider) *cobra.Command {
	command := &cobra.Command{Use: "conversation", Short: "conversation 领域命令"}
	command.AddCommand(newConversationPruneEmptyCommand(services))

	var listRoomID string
	listCmd := itemsCmd(services, "conversation", "list", "list", "列出 Room 下的全部话题", nil,
		func(cmd *cobra.Command, apps *app.AppServices, _ []string) (any, error) {
			return apps.Core.Room.GetRoomContexts(cmd.Context(), listRoomID)
		},
	)
	listCmd.Flags().StringVar(&listRoomID, "room-id", "", "room id")
	markFlagsRequired(listCmd, "room-id")

	getCmd := itemCmd(services, "conversation", "get", "get [conversation_id]", "读取单个话题上下文", exactArgs(1),
		func(cmd *cobra.Command, apps *app.AppServices, args []string) (any, error) {
			return apps.Core.Room.GetConversationContext(cmd.Context(), args[0])
		},
	)

	var createRoomID, createTitle string
	createCmd := itemCmd(services, "conversation", "create", "create", "创建 Room 话题", nil,
		func(cmd *cobra.Command, apps *app.AppServices, _ []string) (any, error) {
			return apps.Core.Room.CreateConversation(cmd.Context(), createRoomID, protocol.CreateConversationRequest{Title: createTitle})
		},
	)
	createCmd.Flags().StringVar(&createRoomID, "room-id", "", "room id")
	createCmd.Flags().StringVar(&createTitle, "title", "", "conversation title")
	markFlagsRequired(createCmd, "room-id")

	var updateRoomID, updateConvID, updateTitle string
	updateCmd := itemCmd(services, "conversation", "update", "update", "更新 Room 话题", nil,
		func(cmd *cobra.Command, apps *app.AppServices, _ []string) (any, error) {
			return apps.Core.Room.UpdateConversation(cmd.Context(), updateRoomID, updateConvID, protocol.UpdateConversationRequest{Title: updateTitle})
		},
	)
	updateCmd.Flags().StringVar(&updateRoomID, "room-id", "", "room id")
	updateCmd.Flags().StringVar(&updateConvID, "conversation-id", "", "conversation id")
	updateCmd.Flags().StringVar(&updateTitle, "title", "", "conversation title")
	markFlagsRequired(updateCmd, "room-id", "conversation-id", "title")

	var deleteRoomID, deleteConvID string
	deleteCmd := itemCmd(services, "conversation", "delete", "delete", "删除 Room 话题", nil,
		func(cmd *cobra.Command, apps *app.AppServices, _ []string) (any, error) {
			return apps.Core.Room.DeleteConversation(cmd.Context(), deleteRoomID, deleteConvID)
		},
	)
	deleteCmd.Flags().StringVar(&deleteRoomID, "room-id", "", "room id")
	deleteCmd.Flags().StringVar(&deleteConvID, "conversation-id", "", "conversation id")
	markFlagsRequired(deleteCmd, "room-id", "conversation-id")

	var messagesConvID string
	messagesCmd := itemsCmd(services, "conversation", "messages", "messages", "读取共享对话消息", nil,
		func(cmd *cobra.Command, apps *app.AppServices, _ []string) (any, error) {
			return apps.Core.Session.GetSessionMessages(cmd.Context(), fmt.Sprintf("room:group:%s", messagesConvID))
		},
	)
	messagesCmd.Flags().StringVar(&messagesConvID, "conversation-id", "", "conversation id")
	markFlagsRequired(messagesCmd, "conversation-id")

	command.AddCommand(listCmd, getCmd, createCmd, updateCmd, deleteCmd, messagesCmd)
	return command
}
