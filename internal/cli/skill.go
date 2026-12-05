package cli

import (
	"github.com/spf13/cobra"

	"github.com/nexus-research-lab/nexus/internal/app"
	skillsvc "github.com/nexus-research-lab/nexus/internal/service/skills"
)

func newSkillCommand(services *cliServiceProvider) *cobra.Command {
	command := &cobra.Command{Use: "skill", Short: "skill 领域命令"}
	command.AddCommand(
		newSkillListCommand(services),
		newSkillGetCommand(services),
	)
	addSkillAgentCommands(command, services)
	addSkillSourceCommands(command, services)
	return command
}

func newSkillListCommand(services *cliServiceProvider) *cobra.Command {
	var query skillsvc.Query
	command := itemsCmd(services, "skill", "list", "list", "列出技能目录", nil,
		func(cmd *cobra.Command, apps *app.AppServices, _ []string) (any, error) {
			return apps.Skills.ListSkills(cmd.Context(), query)
		},
	)
	command.Flags().StringVar(&query.AgentID, "agent-id", "", "agent id")
	command.Flags().StringVar(&query.CategoryKey, "category", "", "category key")
	command.Flags().StringVar(&query.SourceType, "source-type", "", "source type")
	command.Flags().StringVar(&query.Q, "query", "", "search query")
	return command
}

func newSkillGetCommand(services *cliServiceProvider) *cobra.Command {
	var agentID string
	command := itemCmd(services, "skill", "get", "get [skill_name]", "读取单个技能详情", exactArgs(1),
		func(cmd *cobra.Command, apps *app.AppServices, args []string) (any, error) {
			return apps.Skills.GetSkillDetail(cmd.Context(), args[0], agentID)
		},
	)
	command.Flags().StringVar(&agentID, "agent-id", "", "agent id")
	return command
}
