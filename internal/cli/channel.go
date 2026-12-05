package cli

import (
	"github.com/nexus-research-lab/nexus/internal/app"
	"github.com/nexus-research-lab/nexus/internal/service/channels"

	"github.com/spf13/cobra"
)

func newChannelCommand(services *cliServiceProvider) *cobra.Command {
	command := &cobra.Command{Use: "channel", Short: "channel 入口命令"}
	command.AddCommand(newChannelIngressCommand(services))
	return command
}

func newChannelIngressCommand(services *cliServiceProvider) *cobra.Command {
	var (
		req              channels.IngressRequest
		deliveryTo       string
		deliveryThreadID string
		deliveryAccount  string
	)
	ingressCommand := itemCmd(services, "channel", "ingress", "ingress", "把外部通道消息注入统一聊天入口", nil,
		func(cmd *cobra.Command, apps *app.AppServices, _ []string) (any, error) {
			payload := req
			if deliveryTo != "" || deliveryThreadID != "" || deliveryAccount != "" {
				payload.Delivery = &channels.DeliveryTarget{
					Mode:      channels.DeliveryModeExplicit,
					Channel:   req.Channel,
					To:        deliveryTo,
					ThreadID:  deliveryThreadID,
					AccountID: deliveryAccount,
				}
			}
			return apps.Ingress.Accept(cmd.Context(), payload)
		},
	)
	ingressCommand.Flags().StringVar(&req.Channel, "channel", "", "channel type: internal|discord|telegram|dingtalk|feishu|wechat")
	ingressCommand.Flags().StringVar(&req.SessionKey, "session-key", "", "structured session_key")
	ingressCommand.Flags().StringVar(&req.AgentID, "agent-id", "", "target agent id")
	ingressCommand.Flags().StringVar(&req.ChatType, "chat-type", "dm", "dm|group")
	ingressCommand.Flags().StringVar(&req.Ref, "ref", "", "channel scoped ref")
	ingressCommand.Flags().StringVar(&req.ThreadID, "thread-id", "", "optional thread/topic id")
	ingressCommand.Flags().StringVar(&req.Content, "content", "", "message content")
	ingressCommand.Flags().StringVar(&req.RoundID, "round-id", "", "optional round id")
	ingressCommand.Flags().StringVar(&req.ReqID, "req-id", "", "optional request id")
	ingressCommand.Flags().StringVar(&req.PermissionMode, "permission-mode", "", "optional sdk permission mode override")
	ingressCommand.Flags().BoolVar(&req.AutoApproveAll, "auto-approve-all", false, "auto approve all non-interactive tools")
	ingressCommand.Flags().StringSliceVar(&req.AutoApproveTools, "auto-approve-tool", nil, "append auto approved tool name")
	ingressCommand.Flags().StringVar(&deliveryTo, "delivery-to", "", "explicit reply route target")
	ingressCommand.Flags().StringVar(&deliveryThreadID, "delivery-thread-id", "", "explicit reply route thread id")
	ingressCommand.Flags().StringVar(&deliveryAccount, "delivery-account-id", "", "explicit reply route account id")
	markFlagsRequired(ingressCommand, "content")
	return ingressCommand
}
