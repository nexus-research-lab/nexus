package cli

import (
	"os"
	"path/filepath"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/app"
	"github.com/spf13/cobra"
)

func addSkillAgentCommands(parent *cobra.Command, services *cliServiceProvider) {
	var listAgentID string
	agentListCmd := itemsCmd(services, "skill", "agent_list", "agent-list", "列出 Agent 已可见技能", nil,
		func(cmd *cobra.Command, apps *app.AppServices, _ []string) (any, error) {
			return apps.Skills.GetAgentSkills(cmd.Context(), listAgentID)
		},
	)
	agentListCmd.Flags().StringVar(&listAgentID, "agent-id", "", "agent id")
	markFlagsRequired(agentListCmd, "agent-id")

	var installAgentID, installSkillName string
	installCmd := itemCmd(services, "skill", "install", "install", "为 Agent 安装技能", nil,
		func(cmd *cobra.Command, apps *app.AppServices, _ []string) (any, error) {
			targetAgentID, err := resolveSkillInstallAgentID(cmd, apps, installAgentID)
			if err != nil {
				return nil, err
			}
			return apps.Skills.InstallSkill(cmd.Context(), targetAgentID, installSkillName)
		},
	)
	installCmd.Flags().StringVar(&installAgentID, "agent-id", "", "agent id，未传时尝试从 Agent workspace 推断")
	installCmd.Flags().StringVar(&installSkillName, "skill-name", "", "skill name")
	markFlagsRequired(installCmd, "skill-name")

	var uninstallAgentID, uninstallSkillName string
	uninstallCmd := successCmd(services, "skill", "uninstall", "uninstall", "从 Agent 卸载技能", nil,
		func(cmd *cobra.Command, apps *app.AppServices, _ []string) error {
			return apps.Skills.UninstallSkill(cmd.Context(), uninstallAgentID, uninstallSkillName)
		},
	)
	uninstallCmd.Flags().StringVar(&uninstallAgentID, "agent-id", "", "agent id")
	uninstallCmd.Flags().StringVar(&uninstallSkillName, "skill-name", "", "skill name")
	markFlagsRequired(uninstallCmd, "agent-id", "skill-name")

	parent.AddCommand(agentListCmd, installCmd, uninstallCmd)
}

func resolveSkillInstallAgentID(
	cmd *cobra.Command,
	appServices *app.AppServices,
	agentID string,
) (string, error) {
	if trimmed := strings.TrimSpace(agentID); trimmed != "" {
		return trimmed, nil
	}
	if inferred := inferCLIWorkspaceAgentID(cmd, appServices); inferred != "" {
		return inferred, nil
	}
	return "", usageErrorf("必须提供 --agent-id，或在 Agent runtime 中通过 %s 推断", nexusctlWorkspacePathEnvName)
}

func inferCLIWorkspaceAgentID(
	cmd *cobra.Command,
	appServices *app.AppServices,
) string {
	if appServices == nil || appServices.Core == nil || appServices.Core.Agent == nil {
		return ""
	}
	workspacePath := filepath.Clean(strings.TrimSpace(os.Getenv(nexusctlWorkspacePathEnvName)))
	if workspacePath == "." {
		return ""
	}
	agents, err := appServices.Core.Agent.ListAgentRecords(cmd.Context())
	if err != nil {
		return ""
	}
	for _, agentValue := range agents {
		agentWorkspace := filepath.Clean(strings.TrimSpace(agentValue.WorkspacePath))
		if agentWorkspace == "." || agentWorkspace == "" {
			continue
		}
		if workspacePath == agentWorkspace || strings.HasPrefix(workspacePath, agentWorkspace+string(os.PathSeparator)) {
			return agentValue.AgentID
		}
	}
	return ""
}
