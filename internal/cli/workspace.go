package cli

import (
	"github.com/nexus-research-lab/nexus/internal/app"
	"github.com/spf13/cobra"
)

func newWorkspaceCommand(services *cliServiceProvider) *cobra.Command {
	command := &cobra.Command{Use: "workspace", Short: "workspace 领域命令"}

	var listAgentID string
	listCmd := itemsCmd(services, "workspace", "list", "list", "列出工作区文件", nil,
		func(cmd *cobra.Command, apps *app.AppServices, _ []string) (any, error) {
			return apps.Workspace.ListFiles(cmd.Context(), listAgentID)
		},
	)
	listCmd.Flags().StringVar(&listAgentID, "agent-id", "", "agent id")
	markFlagsRequired(listCmd, "agent-id")

	var getAgentID, getPath string
	getCmd := itemCmd(services, "workspace", "get", "get", "读取工作区文件", nil,
		func(cmd *cobra.Command, apps *app.AppServices, _ []string) (any, error) {
			return apps.Workspace.GetFile(cmd.Context(), getAgentID, getPath)
		},
	)
	bindWorkspacePathFlags(getCmd, &getAgentID, &getPath)

	var updateAgentID, updatePath, updateContent string
	updateCmd := itemCmd(services, "workspace", "update", "update", "更新工作区文件", nil,
		func(cmd *cobra.Command, apps *app.AppServices, _ []string) (any, error) {
			return apps.Workspace.UpdateFile(cmd.Context(), updateAgentID, updatePath, updateContent)
		},
	)
	bindWorkspacePathFlags(updateCmd, &updateAgentID, &updatePath)
	updateCmd.Flags().StringVar(&updateContent, "content", "", "file content")

	var createAgentID, createPath, createType, createContent string
	createCmd := itemCmd(services, "workspace", "create", "create", "创建工作区条目", nil,
		func(cmd *cobra.Command, apps *app.AppServices, _ []string) (any, error) {
			return apps.Workspace.CreateEntry(cmd.Context(), createAgentID, createPath, createType, createContent)
		},
	)
	bindWorkspacePathFlags(createCmd, &createAgentID, &createPath)
	createCmd.Flags().StringVar(&createType, "type", "file", "file or directory")
	createCmd.Flags().StringVar(&createContent, "content", "", "file content")

	var renameAgentID, renamePath, newPath string
	renameCmd := itemCmd(services, "workspace", "rename", "rename", "重命名工作区条目", nil,
		func(cmd *cobra.Command, apps *app.AppServices, _ []string) (any, error) {
			return apps.Workspace.RenameEntry(cmd.Context(), renameAgentID, renamePath, newPath)
		},
	)
	bindWorkspacePathFlags(renameCmd, &renameAgentID, &renamePath)
	renameCmd.Flags().StringVar(&newPath, "new-path", "", "new relative path")
	markFlagsRequired(renameCmd, "new-path")

	var deleteAgentID, deletePath string
	deleteCmd := itemCmd(services, "workspace", "delete", "delete", "删除工作区条目", nil,
		func(cmd *cobra.Command, apps *app.AppServices, _ []string) (any, error) {
			return apps.Workspace.DeleteEntry(cmd.Context(), deleteAgentID, deletePath)
		},
	)
	bindWorkspacePathFlags(deleteCmd, &deleteAgentID, &deletePath)

	command.AddCommand(listCmd, getCmd, updateCmd, createCmd, renameCmd, deleteCmd)
	return command
}

func bindWorkspacePathFlags(command *cobra.Command, agentID *string, path *string) {
	command.Flags().StringVar(agentID, "agent-id", "", "agent id")
	command.Flags().StringVar(path, "path", "", "relative path")
	markFlagsRequired(command, "agent-id", "path")
}
