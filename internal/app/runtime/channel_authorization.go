// INPUT: Channel authorization 服务、fresh Agent/principal 与真实 runtime round lease。
// OUTPUT: 按 owner 主智能体 WebSocket 私有 DM Session 稳定可见的 Channel 授权工具。
// POS: nexus MCP 的 Channel 真人授权工具装配边界。
package runtime

import (
	"context"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	nexusmcp "github.com/nexus-research-lab/nexus/internal/mcp"
	channelauthorizationmcp "github.com/nexus-research-lab/nexus/internal/mcp/channelauthorization"
	"github.com/nexus-research-lab/nexus/internal/mcp/sdktool"
	runtimectx "github.com/nexus-research-lab/nexus/internal/runtime"
)

// mainAgentAuthContext 聚合主智能体授权工具在当前 round 所需的已验证身份与可选真人交互凭据。
type mainAgentAuthContext struct {
	ownerUserID     string
	agentID         string
	sessionKey      string
	roundID         string
	leaseSessionKey string
	leaseRoundID    string
	contextKind     string
	principalUserID string
	principalRole   string
	authMethod      string
	authSessionID   string
	localSingleUser bool
}

// resolveMainAgentAuthContext 解析当前 round 的 owner 主智能体私有 DM 上下文与真人授权凭据。
// 返回 ok=false 表示当前 round 不应挂载授权工具；humanTrusted 反映 principal/route 是否满足真人交互边界。
func resolveMainAgentAuthContext(ctx context.Context, agents AgentResolver, round nexusmcp.RoundContext) (mainAgentAuthContext, bool, bool) {
	agentValue := round.CommandContext.Agent
	if agents == nil || agentValue == nil {
		return mainAgentAuthContext{}, false, false
	}
	agentID := strings.TrimSpace(agentValue.AgentID)
	sessionKey := strings.TrimSpace(round.SessionKey)
	roundID := strings.TrimSpace(round.RoundID)
	sourceContextType := strings.ToLower(strings.TrimSpace(round.SourceContextType))
	sourceContextID := strings.TrimSpace(round.SourceContextID)
	contextKind, _, surfaceOK := mcpSurfaceContext(agentID, sessionKey)
	if agentID == "" || sessionKey == "" || roundID == "" || !surfaceOK || contextKind != "agent" {
		return mainAgentAuthContext{}, false, false
	}
	lease, hasLease := runtimectx.RuntimeRoundLeaseFromContext(ctx)
	if !hasLease {
		return mainAgentAuthContext{}, false, false
	}
	record, err := agents.GetAgent(ctx, agentID)
	if err != nil || record == nil ||
		strings.TrimSpace(record.OwnerUserID) == "" ||
		strings.TrimSpace(record.AgentID) != agentID ||
		!record.IsMain {
		return mainAgentAuthContext{}, false, false
	}
	resolved := mainAgentAuthContext{
		ownerUserID:     strings.TrimSpace(record.OwnerUserID),
		agentID:         agentID,
		sessionKey:      sessionKey,
		roundID:         roundID,
		leaseSessionKey: lease.SessionKey,
		leaseRoundID:    lease.RoundID,
		contextKind:     contextKind,
	}
	if sourceContextType != contextKind || sourceContextID != agentID {
		return resolved, true, false
	}
	role, authMethod, localSingleUser, principalOK := trustedPrincipal(ctx, record.OwnerUserID)
	if !principalOK {
		return resolved, true, false
	}
	principal := authctx.PrincipalFromContext(ctx)
	if principal == nil || strings.TrimSpace(principal.UserID) != record.OwnerUserID {
		return resolved, true, false
	}
	authSessionID := ""
	if principal.SessionID != nil {
		authSessionID = strings.TrimSpace(*principal.SessionID)
	}
	switch authMethod {
	case authctx.AuthMethodPassword:
		if authSessionID == "" {
			return resolved, true, false
		}
	case authctx.AuthMethodLocal:
		evidence, hasEvidence := authctx.InteractiveHumanEvidenceFromContext(ctx)
		if !localSingleUser || !hasEvidence || evidence.Source != "desktop_session_token" {
			return resolved, true, false
		}
	default:
		return resolved, true, false
	}
	if _, routeOK := trustedRoute(record.AgentID, sourceContextType, sessionKey, roundID, lease.SessionKey, lease.RoundID); !routeOK {
		return resolved, true, false
	}
	resolved.principalUserID = strings.TrimSpace(principal.UserID)
	resolved.principalRole = role
	resolved.authMethod = authMethod
	resolved.authSessionID = authSessionID
	resolved.localSingleUser = localSingleUser
	return resolved, true, true
}

// NewChannelAuthorizationToolBuilder 构建当前 round 可用的 Channel 授权工具。
func NewChannelAuthorizationToolBuilder(svc channelauthorizationmcp.Service, agents AgentResolver) ToolBuilder {
	return func(ctx context.Context, round nexusmcp.RoundContext) []sdktool.Tool {
		if svc == nil {
			return nil
		}
		resolved, ok, humanTrusted := resolveMainAgentAuthContext(ctx, agents, round)
		if !ok {
			return nil
		}
		sctx := channelauthorizationmcp.ServerContext{
			OwnerUserID:       resolved.ownerUserID,
			CurrentAgentID:    resolved.agentID,
			CurrentSessionKey: resolved.sessionKey,
			CurrentRoundID:    resolved.roundID,
			LeaseSessionKey:   resolved.leaseSessionKey,
			LeaseRoundID:      resolved.leaseRoundID,
			ContextKind:       resolved.contextKind,
			ContextID:         resolved.agentID,
			IsMainAgent:       true,
		}
		if humanTrusted {
			sctx.PrincipalRole = resolved.principalRole
			sctx.AuthMethod = resolved.authMethod
			sctx.AuthSessionID = resolved.authSessionID
			sctx.LocalSingleUser = resolved.localSingleUser
		}
		return channelauthorizationmcp.BuildTools(svc, sctx)
	}
}
