// INPUT: Connector authorization control、当前主 Agent 记录、认证 principal 与 runtime round lease。
// OUTPUT: owner-main WebSocket 私有 DM 稳定授权工具，以及只接收 opaque flow_id 的安全浏览器跳转路由。
// POS: Connector 对话授权的应用层接线边界；模型和 URL 都不能构造或覆盖授权身份。
package runtime

import (
	"context"
	"net/http"
	"net/url"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	nexusmcp "github.com/nexus-research-lab/nexus/internal/mcp"
	connectorauthorizationmcp "github.com/nexus-research-lab/nexus/internal/mcp/connectorauthorization"
	"github.com/nexus-research-lab/nexus/internal/mcp/sdktool"
	connectorsvc "github.com/nexus-research-lab/nexus/internal/service/connectors"
)

const connectorAuthorizationOpenRoute = "/connectors/authorization-flows/{flow_id}/open"

// AuthorizationRedirectControl 解析已绑定身份的 Connector 授权跳转。
type AuthorizationRedirectControl interface {
	ResolveAuthorizationRedirectActor(
		context.Context,
		string,
	) (connectorsvc.AuthorizationActor, error)
	GetAuthorizationRedirect(
		context.Context,
		connectorsvc.AuthorizationActor,
		string,
	) (string, error)
}

// NewConnectorAuthorizationToolBuilder 只向当前 owner 主智能体的 WebSocket
// 私有 DM 注入授权工具。全部身份字段来自 fresh Agent/principal/lease 记录。
func NewConnectorAuthorizationToolBuilder(svc connectorauthorizationmcp.Service, agents AgentResolver) ToolBuilder {
	return func(ctx context.Context, round nexusmcp.RoundContext) []sdktool.Tool {
		if svc == nil {
			return nil
		}
		resolved, ok, humanTrusted := resolveMainAgentAuthContext(ctx, agents, round)
		if !ok {
			return nil
		}
		sctx := connectorauthorizationmcp.ServerContext{
			OwnerUserID:            resolved.ownerUserID,
			CurrentAgentID:         resolved.agentID,
			BusinessSessionKey:     resolved.sessionKey,
			RootRoundID:            resolved.roundID,
			RuntimeLeaseSessionKey: resolved.leaseSessionKey,
			RuntimeLeaseRoundID:    resolved.leaseRoundID,
			ContextKind:            resolved.contextKind,
			IsMainAgent:            true,
		}
		if humanTrusted {
			sctx.PrincipalUserID = resolved.principalUserID
			sctx.PrincipalRole = resolved.principalRole
			sctx.AuthMethod = resolved.authMethod
			sctx.AuthSessionID = resolved.authSessionID
		}
		return connectorauthorizationmcp.BuildTools(svc, sctx)
	}
}

// MountConnectorAuthorizationRoutes 挂载受认证浏览器打开端点。prefixPath
// 由 Server 提供，因此该组件不依赖全局 routes/app_services 装配细节。
func MountConnectorAuthorizationRoutes(
	router chi.Router,
	prefixPath func(string) string,
	control AuthorizationRedirectControl,
) {
	if router == nil || prefixPath == nil {
		return
	}
	router.Get(
		prefixPath(connectorAuthorizationOpenRoute),
		newConnectorAuthorizationOpenHandler(control),
	)
}

// newConnectorAuthorizationOpenHandler 只消费 path flow_id；owner、Agent、
// session、round 与 lease 均由 control 从认证 principal 和 durable flow 恢复。
func newConnectorAuthorizationOpenHandler(
	control AuthorizationRedirectControl,
) http.HandlerFunc {
	return func(writer http.ResponseWriter, request *http.Request) {
		setConnectorAuthorizationOpenHeaders(writer)
		if request == nil ||
			authctx.PrincipalFromContext(request.Context()) == nil {
			http.Error(
				writer,
				"Connector 授权链接需要已认证的人类会话",
				http.StatusUnauthorized,
			)
			return
		}
		flowID := strings.TrimSpace(chi.URLParam(request, "flow_id"))
		if control == nil || flowID == "" || len(flowID) > 128 {
			writeConnectorAuthorizationOpenFailure(writer)
			return
		}
		actor, err := control.ResolveAuthorizationRedirectActor(
			request.Context(), flowID,
		)
		if err != nil {
			writeConnectorAuthorizationOpenFailure(writer)
			return
		}
		redirectURL, err := control.GetAuthorizationRedirect(
			request.Context(), actor, flowID,
		)
		if err != nil {
			writeConnectorAuthorizationOpenFailure(writer)
			return
		}
		parsed, err := url.Parse(strings.TrimSpace(redirectURL))
		if err != nil ||
			parsed.Scheme != "https" ||
			parsed.Host == "" {
			writeConnectorAuthorizationOpenFailure(writer)
			return
		}
		writer.Header().Set("Location", parsed.String())
		writer.WriteHeader(http.StatusSeeOther)
	}
}

func setConnectorAuthorizationOpenHeaders(writer http.ResponseWriter) {
	writer.Header().Set("Cache-Control", "no-store")
	writer.Header().Set("Pragma", "no-cache")
	writer.Header().Set("Referrer-Policy", "no-referrer")
	writer.Header().Set("Content-Security-Policy", "default-src 'none'")
	writer.Header().Set("X-Content-Type-Options", "nosniff")
}

func writeConnectorAuthorizationOpenFailure(writer http.ResponseWriter) {
	http.Error(
		writer,
		"Connector 授权链接无效或已过期",
		http.StatusNotFound,
	)
}
