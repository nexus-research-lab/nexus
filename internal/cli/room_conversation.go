package cli

import (
	"github.com/spf13/cobra"

	"github.com/nexus-research-lab/nexus/internal/app"
	"github.com/nexus-research-lab/nexus/internal/protocol"
)

func addRoomConversationCommands(command *cobra.Command, services *cliServiceProvider) {
	var createTitle string
	createConversation := itemCmd(services, "room", "create_conversation", "create-conversation [room_id]", "创建 Room 话题", exactArgs(1),
		func(cmd *cobra.Command, apps *app.AppServices, args []string) (any, error) {
			return apps.Core.Room.CreateConversation(cmd.Context(), args[0], protocol.CreateConversationRequest{Title: createTitle})
		},
	)
	createConversation.Flags().StringVar(&createTitle, "title", "", "conversation title")

	var updateTitle string
	updateConversation := itemCmd(services, "room", "update_conversation", "update-conversation [room_id] [conversation_id]", "更新 Room 话题", exactArgs(2),
		func(cmd *cobra.Command, apps *app.AppServices, args []string) (any, error) {
			return apps.Core.Room.UpdateConversation(cmd.Context(), args[0], args[1], protocol.UpdateConversationRequest{Title: updateTitle})
		},
	)
	updateConversation.Flags().StringVar(&updateTitle, "title", "", "conversation title")
	markFlagsRequired(updateConversation, "title")

	deleteConversation := itemCmd(services, "room", "delete_conversation", "delete-conversation [room_id] [conversation_id]", "删除 Room 话题", exactArgs(2),
		func(cmd *cobra.Command, apps *app.AppServices, args []string) (any, error) {
			return apps.Core.Room.DeleteConversation(cmd.Context(), args[0], args[1])
		},
	)

	command.AddCommand(createConversation, updateConversation, deleteConversation)
}
