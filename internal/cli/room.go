package cli

import (
	"github.com/spf13/cobra"

	"github.com/nexus-research-lab/nexus/internal/app"
	"github.com/nexus-research-lab/nexus/internal/protocol"
)

func newRoomCommand(services *cliServiceProvider) *cobra.Command {
	command := &cobra.Command{Use: "room", Short: "room 领域命令"}
	command.AddCommand(
		itemsCmd(services, "room", "list", "list", "列出全部 Room", nil,
			func(cmd *cobra.Command, apps *app.AppServices, _ []string) (any, error) {
				return apps.Core.Room.ListRooms(cmd.Context(), 200)
			},
		),
		newRoomMessageCommand(services),
		newRoomCreateCommand(services),
		itemCmd(services, "room", "get", "get [room_id]", "读取指定 Room", exactArgs(1),
			func(cmd *cobra.Command, apps *app.AppServices, args []string) (any, error) {
				return apps.Core.Room.GetRoom(cmd.Context(), args[0])
			},
		),
		itemsCmd(services, "room", "contexts", "contexts [room_id]", "读取 Room 上下文", exactArgs(1),
			func(cmd *cobra.Command, apps *app.AppServices, args []string) (any, error) {
				return apps.Core.Room.GetRoomContexts(cmd.Context(), args[0])
			},
		),
		newRoomEnsureDMCommand(services),
		newRoomUpdateCommand(services),
		successCmd(services, "room", "delete", "delete [room_id]", "删除 Room", exactArgs(1),
			func(cmd *cobra.Command, apps *app.AppServices, args []string) error {
				return apps.Core.Room.DeleteRoom(cmd.Context(), args[0])
			},
		),
	)
	addRoomMemberCommands(command, services)
	addRoomConversationCommands(command, services)
	return command
}

func newRoomCreateCommand(services *cliServiceProvider) *cobra.Command {
	var req protocol.CreateRoomRequest
	create := itemCmd(services, "room", "create", "create", "创建 Room", nil,
		func(cmd *cobra.Command, apps *app.AppServices, _ []string) (any, error) {
			return apps.Core.Room.CreateRoom(cmd.Context(), req)
		},
	)
	create.Flags().StringSliceVar(&req.AgentIDs, "agent-id", nil, "room agent ids")
	create.Flags().StringVar(&req.Name, "name", "", "room name")
	create.Flags().StringVar(&req.Description, "description", "", "room description")
	create.Flags().StringVar(&req.Title, "title", "", "conversation title")
	create.Flags().StringSliceVar(&req.SkillNames, "skill-name", nil, "room skill name")
	markFlagsRequired(create, "agent-id")
	return create
}

func newRoomEnsureDMCommand(services *cliServiceProvider) *cobra.Command {
	var agentID string
	command := itemCmd(services, "room", "ensure_dm", "ensure-dm", "获取或创建直聊 Room", nil,
		func(cmd *cobra.Command, apps *app.AppServices, _ []string) (any, error) {
			return apps.Core.Room.EnsureDirectRoom(cmd.Context(), agentID)
		},
	)
	command.Flags().StringVar(&agentID, "agent-id", "", "target agent id")
	markFlagsRequired(command, "agent-id")
	return command
}

func newRoomUpdateCommand(services *cliServiceProvider) *cobra.Command {
	var name, description, title string
	var skillNames []string
	command := itemCmd(services, "room", "update", "update [room_id]", "更新 Room", exactArgs(1),
		func(cmd *cobra.Command, apps *app.AppServices, args []string) (any, error) {
			request := protocol.UpdateRoomRequest{}
			if cmd.Flags().Changed("name") {
				request.Name = &name
			}
			if cmd.Flags().Changed("description") {
				request.Description = &description
			}
			if cmd.Flags().Changed("title") {
				request.Title = &title
			}
			if cmd.Flags().Changed("skill-name") {
				request.SkillNames = &skillNames
			}
			return apps.Core.Room.UpdateRoom(cmd.Context(), args[0], request)
		},
	)
	command.Flags().StringVar(&name, "name", "", "room name")
	command.Flags().StringVar(&description, "description", "", "room description")
	command.Flags().StringVar(&title, "title", "", "conversation title")
	command.Flags().StringSliceVar(&skillNames, "skill-name", nil, "room skill name")
	return command
}
