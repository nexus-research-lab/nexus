// INPUT: Connector authorization 服务与 server 固化的 owner-main DM 上下文。
// OUTPUT: 包含 start/status/cancel action 的单一 Connector 授权工具定义。
// POS: nexus MCP 中的 Connector 授权工具入口与可信身份边界。
package connectorauthorization

import (
	"context"
	"errors"
	"strings"

	sdktool "github.com/nexus-research-lab/nexus/internal/mcp/sdktool"
	connectorsvc "github.com/nexus-research-lab/nexus/internal/service/connectors"
)

const (
	ToolName     = connectorsvc.ConnectorAuthorizationToolName
	actionStart  = connectorsvc.ConnectorAuthorizationActionStart
	actionStatus = "status"
	actionCancel = "cancel"
)

// ServerContext 全部来自已验证 transport/runtime 记录。
type ServerContext struct {
	OwnerUserID            string
	CurrentAgentID         string
	BusinessSessionKey     string
	RootRoundID            string
	RuntimeLeaseSessionKey string
	RuntimeLeaseRoundID    string
	PrincipalUserID        string
	PrincipalRole          string
	AuthMethod             string
	AuthSessionID          string
	ContextKind            string
	IsMainAgent            bool
}

// Actor 转换为每次 service 调用仍会重新验证的业务身份。
func (s ServerContext) Actor() connectorsvc.AuthorizationActor {
	return connectorsvc.AuthorizationActor{
		OwnerUserID:            s.OwnerUserID,
		AgentID:                s.CurrentAgentID,
		BusinessSessionKey:     s.BusinessSessionKey,
		RootRoundID:            s.RootRoundID,
		RuntimeLeaseSessionKey: s.RuntimeLeaseSessionKey,
		RuntimeLeaseRoundID:    s.RuntimeLeaseRoundID,
		PrincipalUserID:        s.PrincipalUserID,
		PrincipalRole:          s.PrincipalRole,
		AuthMethod:             s.AuthMethod,
		AuthSessionID:          s.AuthSessionID,
	}
}

// Service 是 MCP action 工具唯一可调用的授权业务面。
type Service interface {
	Start(context.Context, connectorsvc.AuthorizationActor, connectorsvc.AuthorizationStartRequest) (*connectorsvc.AuthorizationFlowView, error)
	Status(context.Context, connectorsvc.AuthorizationActor, connectorsvc.AuthorizationFlowRef) (*connectorsvc.AuthorizationFlowView, error)
	Cancel(context.Context, connectorsvc.AuthorizationActor, connectorsvc.AuthorizationFlowRef) (*connectorsvc.AuthorizationFlowView, error)
}

// BuildTools 只给主智能体的 Agent 私有 DM 暴露授权工具。
func BuildTools(svc Service, sctx ServerContext) []sdktool.Tool {
	if svc == nil ||
		!sctx.IsMainAgent ||
		strings.ToLower(sctx.ContextKind) != "agent" ||
		sctx.OwnerUserID == "" ||
		sctx.CurrentAgentID == "" {
		return nil
	}
	return []sdktool.Tool{authorization(svc, sctx)}
}

func authorization(svc Service, sctx ServerContext) sdktool.Tool {
	return sdktool.Tool{
		Name: ToolName,
		Description: "管理 Connector OAuth/Device 授权。" +
			"action=start 启动授权且必须由当前 WebSocket 用户在权限卡批准；" +
			"status 读取并推进脱密状态；cancel 取消未完成流程并擦除临时凭据。" +
			"绝不要索取、解析或回显 state、device_code、auth_code 或 token。",
		SearchHint: "connect connector oauth device authorization start status cancel login",
		AlwaysLoad: true,
		InputSchema: sdktool.ToolObjectSchema(map[string]any{
			"action":       sdktool.EnumProp("", actionStart, actionStatus, actionCancel),
			"request_id":   sdktool.BoundedStringProp("start 必填；本次授权的稳定幂等 ID，重试复用", 8, 128),
			"connector_id": sdktool.StringProp("所有 action 必填；目标 Connector 目录 ID"),
			"method":       sdktool.EnumProp("start 必填", "oauth_browser", "device"),
			"device_mode":  sdktool.EnumProp("仅要求多阶段应用配置的 Device Connector 使用", "official_qr", "manual_credentials"),
			"extras": map[string]any{
				"type": "object", "additionalProperties": map[string]any{"type": "string", "maxLength": 512},
				"maxProperties": 16, "description": "仅 OAuth provider 声明的非秘密定位参数，例如 shop",
			},
			"flow_id": sdktool.StringProp("status/cancel 必填；start 返回的 opaque flow_id"),
		}, "action", "connector_id"),
		Annotations: &sdktool.ToolAnnotations{Destructive: true, OpenWorld: true},
		Handler: func(ctx context.Context, args map[string]any) (sdktool.ToolResult, error) {
			var (
				result any
				err    error
			)
			switch sdktool.StringArg(args, "action") {
			case actionStart:
				result, err = svc.Start(ctx, sctx.Actor(), connectorsvc.AuthorizationStartRequest{
					RequestID:   sdktool.StringArg(args, "request_id"),
					ConnectorID: sdktool.StringArg(args, "connector_id"),
					Method:      sdktool.StringArg(args, "method"),
					DeviceMode:  connectorsvc.DeviceAuthStartMode(sdktool.StringArg(args, "device_mode")),
					Extras:      sdktool.StringMapArg(args, "extras"),
				})
			case actionStatus:
				result, err = svc.Status(ctx, sctx.Actor(), flowRef(args))
			case actionCancel:
				result, err = svc.Cancel(ctx, sctx.Actor(), flowRef(args))
			default:
				return sdktool.ErrorResult(errors.New("未知 Connector authorization action")), nil
			}
			if err != nil {
				return sdktool.ErrorResult(err), nil
			}
			return sdktool.JSONResult(result), nil
		},
	}
}

func flowRef(args map[string]any) connectorsvc.AuthorizationFlowRef {
	return connectorsvc.AuthorizationFlowRef{
		FlowID:      sdktool.StringArg(args, "flow_id"),
		ConnectorID: sdktool.StringArg(args, "connector_id"),
	}
}
