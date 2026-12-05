package cli

import (
	"github.com/spf13/cobra"

	"github.com/nexus-research-lab/nexus/internal/app"
	"github.com/nexus-research-lab/nexus/internal/protocol"
)

func addRoomMemberCommands(command *cobra.Command, services *cliServiceProvider) {
	var addAgentID string
	addMember := itemCmd(services, "room", "add_member", "add-member [room_id]", "向 Room 添加成员", exactArgs(1),
		func(cmd *cobra.Command, apps *app.AppServices, args []string) (any, error) {
			return apps.Core.Room.AddRoomMember(cmd.Context(), args[0], protocol.AddRoomMemberRequest{AgentID: addAgentID})
		},
	)
	addMember.Flags().StringVar(&addAgentID, "agent-id", "", "agent id")
	markFlagsRequired(addMember, "agent-id")

	var removeAgentID string
	removeMember := itemCmd(services, "room", "remove_member", "remove-member [room_id]", "从 Room 移除成员", exactArgs(1),
		func(cmd *cobra.Command, apps *app.AppServices, args []string) (any, error) {
			return apps.Core.Room.RemoveRoomMember(cmd.Context(), args[0], removeAgentID)
		},
	)
	removeMember.Flags().StringVar(&removeAgentID, "agent-id", "", "agent id")
	markFlagsRequired(removeMember, "agent-id")

	command.AddCommand(addMember, removeMember)
}
