package cli

import (
	"github.com/nexus-research-lab/nexus/internal/app"
	"github.com/spf13/cobra"
)

func newConnectorCommand(services *cliServiceProvider) *cobra.Command {
	command := &cobra.Command{Use: "connector", Short: "connector 领域命令"}

	command.AddCommand(itemsCmd(services, "connector", "list", "list", "列出连接器目录", nil,
		func(cmd *cobra.Command, apps *app.AppServices, _ []string) (any, error) {
			return apps.Connectors.ListConnectors(cmd.Context(), currentCLIUserID(cmd), "", "", "")
		},
	))
	command.AddCommand(itemCmd(services, "connector", "get", "get [connector_id]", "读取单个连接器详情", exactArgs(1),
		func(cmd *cobra.Command, apps *app.AppServices, args []string) (any, error) {
			return apps.Connectors.GetConnectorDetail(cmd.Context(), currentCLIUserID(cmd), args[0])
		},
	))

	var redirectURI string
	authURLCommand := itemCmd(services, "connector", "auth_url", "auth-url [connector_id]", "生成 OAuth 授权地址", exactArgs(1),
		func(cmd *cobra.Command, apps *app.AppServices, args []string) (any, error) {
			return apps.Connectors.GetAuthURL(cmd.Context(), currentCLIUserID(cmd), args[0], redirectURI, nil)
		},
	)
	authURLCommand.Flags().StringVar(&redirectURI, "redirect-uri", "", "oauth redirect uri")
	command.AddCommand(authURLCommand)

	command.AddCommand(itemCmd(services, "connector", "disconnect", "disconnect [connector_id]", "断开连接器", exactArgs(1),
		func(cmd *cobra.Command, apps *app.AppServices, args []string) (any, error) {
			return apps.Connectors.Disconnect(cmd.Context(), currentCLIUserID(cmd), args[0])
		},
	))

	return command
}
