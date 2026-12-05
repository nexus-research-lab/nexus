package cli

import (
	"github.com/spf13/cobra"

	"github.com/nexus-research-lab/nexus/internal/app"
	"github.com/nexus-research-lab/nexus/internal/protocol"
)

func newAgentCommand(services *cliServiceProvider) *cobra.Command {
	command := &cobra.Command{Use: "agent", Short: "agent 领域命令"}

	command.AddCommand(itemsCmd(services, "agent", "list", "list", "列出全部 Agent", nil,
		func(cmd *cobra.Command, apps *app.AppServices, _ []string) (any, error) {
			return apps.Core.Agent.ListAgents(cmd.Context())
		},
	))

	var name, avatar, description string
	create := itemCmd(services, "agent", "create", "create", "创建 Agent", nil,
		func(cmd *cobra.Command, apps *app.AppServices, _ []string) (any, error) {
			return apps.Core.Agent.CreateAgent(cmd.Context(), protocol.CreateRequest{
				Name:        name,
				Avatar:      avatar,
				Description: description,
			})
		},
	)
	create.Flags().StringVar(&name, "name", "", "agent name")
	create.Flags().StringVar(&avatar, "avatar", "", "agent avatar")
	create.Flags().StringVar(&description, "description", "", "agent description")
	markFlagsRequired(create, "name")
	command.AddCommand(create)

	command.AddCommand(itemCmd(services, "agent", "get", "get [agent_id]", "获取指定 Agent", exactArgs(1),
		func(cmd *cobra.Command, apps *app.AppServices, args []string) (any, error) {
			return apps.Core.Agent.GetAgent(cmd.Context(), args[0])
		},
	))

	return command
}
