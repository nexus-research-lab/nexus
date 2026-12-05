// INPUT: Channel authorization service and server-fixed owner-main DM context.
// OUTPUT: 不含 QR/code/token 材料的单一 Channel 授权 action 工具定义。
// POS: nexus MCP 中的 Channel 授权工具入口与可信 transport 契约。
package channelauthorization

import (
	"context"
	"errors"
	"strings"

	sdktool "github.com/nexus-research-lab/nexus/internal/mcp/sdktool"
	authorizationsvc "github.com/nexus-research-lab/nexus/internal/service/channelauthorization"
	configurationsvc "github.com/nexus-research-lab/nexus/internal/service/configuration"
)

const (
	ToolName                      = "channel_authorization"
	actionStart                   = "start"
	actionStatus                  = "status"
	actionCancel                  = "cancel"
	actionRequestVerificationCode = "request_verification_code"
)

// ServerContext 由 app/runtime builder 注入，模型工具参数不能提供或覆盖任何字段。
type ServerContext struct {
	OwnerUserID       string
	CurrentAgentID    string
	CurrentSessionKey string
	CurrentRoundID    string
	LeaseSessionKey   string
	LeaseRoundID      string
	ContextKind       string
	ContextID         string
	IsMainAgent       bool
	PrincipalRole     string
	AuthMethod        string
	AuthSessionID     string
	LocalSingleUser   bool
}

func (s ServerContext) Actor() authorizationsvc.Actor {
	return authorizationsvc.Actor{
		OwnerUserID:        s.OwnerUserID,
		AgentID:            s.CurrentAgentID,
		SessionKey:         s.CurrentSessionKey,
		RoundID:            s.CurrentRoundID,
		LeaseSessionKey:    s.LeaseSessionKey,
		LeaseRoundID:       s.LeaseRoundID,
		ContextKind:        s.ContextKind,
		ContextID:          s.ContextID,
		IsMainAgent:        s.IsMainAgent,
		PrincipalRole:      s.PrincipalRole,
		AuthMethod:         s.AuthMethod,
		AuthSessionID:      s.AuthSessionID,
		LocalSingleUser:    s.LocalSingleUser,
		RoundLeaseRequired: true,
	}
}

type Service interface {
	Start(context.Context, authorizationsvc.Actor, authorizationsvc.StartInput) (*authorizationsvc.View, error)
	Status(context.Context, authorizationsvc.Actor, string) (*authorizationsvc.View, error)
	Cancel(context.Context, authorizationsvc.Actor, string) (*authorizationsvc.View, error)
	RequestVerificationCode(context.Context, authorizationsvc.Actor, string) (*authorizationsvc.View, error)
}

// BuildTools 创建 Channel 授权 action 工具定义。
func BuildTools(svc Service, sctx ServerContext) []sdktool.Tool {
	if svc == nil ||
		!sctx.IsMainAgent ||
		strings.ToLower(sctx.ContextKind) != configurationsvc.ContextKindAgent ||
		sctx.ContextID != sctx.CurrentAgentID {
		return nil
	}
	return []sdktool.Tool{{
		Name: ToolName,
		Description: "管理 Nexus Channel 授权。" +
			"action=start 启动扫码授权；status 读取脱密状态；cancel 取消未完成流程；" +
			"request_verification_code 重新展示原生安全输入卡。" +
			"二维码、验证码、token 和凭据不会进入模型参数或工具结果。",
		SearchHint: "Nexus Channel QR login authorization start status cancel verification code",
		InputSchema: sdktool.ToolObjectSchema(map[string]any{
			"action":       sdktool.EnumProp("", actionStart, actionStatus, actionCancel, actionRequestVerificationCode),
			"channel_type": sdktool.StringProp("start 必填；要授权的 Channel 类型，owner 与 Agent 由服务端固定"),
			"account_id":   sdktool.StringProp("可选；要求平台最终返回的精确账号 ID，不匹配时不会保存凭据"),
			"flow_id":      sdktool.StringProp("status/cancel/request_verification_code 必填；start 返回的不透明 flow_id"),
		}, "action"),
		Annotations: &sdktool.ToolAnnotations{Destructive: true, OpenWorld: true},
		Handler: func(ctx context.Context, args map[string]any) (sdktool.ToolResult, error) {
			var (
				result any
				err    error
			)
			switch sdktool.StringArg(args, "action") {
			case actionStart:
				result, err = svc.Start(ctx, sctx.Actor(), authorizationsvc.StartInput{
					ChannelType: sdktool.StringArg(args, "channel_type"),
					AccountID:   sdktool.StringArg(args, "account_id"),
				})
			case actionStatus:
				result, err = svc.Status(ctx, sctx.Actor(), sdktool.StringArg(args, "flow_id"))
			case actionCancel:
				result, err = svc.Cancel(ctx, sctx.Actor(), sdktool.StringArg(args, "flow_id"))
			case actionRequestVerificationCode:
				result, err = svc.RequestVerificationCode(ctx, sctx.Actor(), sdktool.StringArg(args, "flow_id"))
			default:
				return sdktool.ErrorResult(errors.New("未知 Channel authorization action")), nil
			}
			if err != nil {
				return sdktool.ErrorResult(err), nil
			}
			return sdktool.JSONResult(result), nil
		},
	}}
}
