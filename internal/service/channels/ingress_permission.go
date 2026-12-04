// INPUT: 外部 channel ingress 配对信任、Agent 工具配置与模型工具请求。
// OUTPUT: 普通外部来源的受限决策，或 active-paired 私聊的同 Agent 工具决策。
// POS: pairing transport 身份与 Agent 工具权限相交的 channel 入口边界。
package channels

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	sdkpermission "github.com/nexus-research-lab/nexus-agent-sdk-bridge/permission"
	"github.com/nexus-research-lab/nexus/internal/infra/duework"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	"github.com/nexus-research-lab/nexus/internal/service/toolpolicy"
)

var defaultReadOnlyApprovedTools = map[string]struct{}{
	"Glob":      {},
	"Grep":      {},
	"LS":        {},
	"Read":      {},
	"Skill":     {},
	"WebFetch":  {},
	"WebSearch": {},
}

var defaultExternalApprovedTools = toolpolicy.CopySet(defaultReadOnlyApprovedTools)

func (s *IngressService) resolveApprovedTools(channel string, explicit []string) map[string]struct{} {
	if len(explicit) > 0 {
		return toolpolicy.NormalizeSet(explicit)
	}
	if channel == ChannelTypeInternal {
		return toolpolicy.CopySet(defaultReadOnlyApprovedTools)
	}
	return toolpolicy.CopySet(defaultExternalApprovedTools)
}

func (s *IngressService) buildPermissionHandler(
	agentValue *protocol.Agent,
	request normalizedIngressRequest,
) sdkpermission.Handler {
	if request.trustedExternalInteractive {
		return s.buildPairedDMPermissionHandler(agentValue, request)
	}
	allowedByAgent := toolpolicy.NormalizeSet(agentValue.Options.AllowedTools)
	deniedByAgent := toolpolicy.NormalizeSet(agentValue.Options.DisallowedTools)
	approved := request.autoApproveTools
	if request.channelStored == ChannelTypeInternal && len(approved) == 0 {
		if len(allowedByAgent) > 0 {
			approved = toolpolicy.CopySet(allowedByAgent)
		} else {
			approved = toolpolicy.CopySet(defaultReadOnlyApprovedTools)
		}
	}
	return func(_ context.Context, permissionRequest sdkpermission.Request) (sdkpermission.Decision, error) {
		toolName := strings.TrimSpace(permissionRequest.ToolName)
		if toolName == "" {
			return sdkpermission.Deny("permission tool_name is required", true), nil
		}
		// 外部通道没有前端问答能力，AskUserQuestion 必须直接拒绝，
		// 否则 SDK 会卡在等待人工输入，导致整个会话超时。
		if toolName == "AskUserQuestion" {
			return sdkpermission.Deny("当前通道不支持交互式问题确认", true), nil
		}
		if toolpolicy.Contains(deniedByAgent, toolName) {
			return sdkpermission.Deny("当前 agent 已禁止该工具", false), nil
		}
		if request.autoApproveAll {
			return sdkpermission.Allow(permissionRequest.Input, nil), nil
		}
		if len(allowedByAgent) > 0 {
			if !toolpolicy.Contains(allowedByAgent, toolName) && !isManagedIngressTool(toolName) {
				return sdkpermission.Deny("当前 agent 未授权该工具", false), nil
			}
		}
		if len(approved) == 0 {
			return sdkpermission.Deny("当前通道未配置自动授权工具", false), nil
		}
		if !toolpolicy.Contains(approved, toolName) {
			return sdkpermission.Deny("当前通道不允许自动授权该工具", false), nil
		}
		return sdkpermission.Allow(permissionRequest.Input, nil), nil
	}
}

func (s *IngressService) buildPairedDMPermissionHandler(
	agentValue *protocol.Agent,
	request normalizedIngressRequest,
) sdkpermission.Handler {
	allowedByAgent := toolpolicy.NormalizeSet(agentValue.Options.AllowedTools)
	deniedByAgent := toolpolicy.NormalizeSet(agentValue.Options.DisallowedTools)
	approved := toolpolicy.MergeSets(request.autoApproveTools, allowedByAgent)
	return func(ctx context.Context, permissionRequest sdkpermission.Request) (sdkpermission.Decision, error) {
		toolName := strings.TrimSpace(permissionRequest.ToolName)
		if toolName == "" {
			return sdkpermission.Deny("permission tool_name is required", true), nil
		}
		if toolName == "AskUserQuestion" {
			return sdkpermission.Deny("当前 IM 通道不支持结构化问题回答", true), nil
		}
		if toolpolicy.Contains(deniedByAgent, toolName) {
			return sdkpermission.Deny("当前 agent 已禁止该工具", false), nil
		}
		if toolpolicy.IsManagedSemanticSkillRequest(toolName, permissionRequest.Input) ||
			toolpolicy.IsManagedRuntimeCommandTool(toolName) {
			return sdkpermission.Allow(permissionRequest.Input, nil), nil
		}
		if request.autoApproveAll || toolpolicy.Contains(approved, toolName) {
			return sdkpermission.Allow(permissionRequest.Input, nil), nil
		}
		if s.permission == nil {
			return sdkpermission.Deny("当前 IM 权限确认通道不可用", false), nil
		}
		return s.permission.RequestPermission(ctx, request.permissionSessionKey(), permissionRequest)
	}
}

func isManagedIngressTool(toolName string) bool {
	return toolpolicy.MatchesItem(toolName, "Skill")
}

const ingressRecoveryBatchSize = 100

// RunRecovery 随宿主启动和关闭；补齐已有输入的回执，不重新执行未知副作用。
func (s *IngressService) RunRecovery(ctx context.Context) error {
	if s.control == nil || s.readRoundIndex == nil {
		return nil
	}
	cursor := ingressMessageRow{}
	return s.recovery.Run(ctx, func(ctx context.Context, _ time.Time) (duework.Result, error) {
		result, err := s.recoverIngressBatch(ctx, &cursor)
		if err != nil {
			s.loggerFor(ctx).Warn("读取入站恢复账本失败", "err", err)
		}
		return result, err
	})
}

func (s *IngressService) recoverIngressBatch(ctx context.Context, cursor *ingressMessageRow) (duework.Result, error) {
	rows, err := s.control.pendingIngressMessages(ctx, *cursor)
	if err != nil {
		return duework.Result{}, err
	}
	for _, row := range rows {
		if err := ctx.Err(); err != nil {
			return duework.Result{}, err
		}
		request := normalizedIngressRequest{ownerUserID: row.OwnerUserID, channelStored: row.Channel,
			accountID: row.AccountID, reqID: row.ReqID, agentID: row.AgentID, sessionKey: row.SessionKey, roundID: row.RoundID}
		recovered, err := s.recoverIngress(ctx, request)
		if err != nil {
			s.loggerFor(ctx).Warn("核验入站持久证据失败", "req_id", row.ReqID, "err", err)
		}
		if recovered && err == nil {
			s.notifyExternalSessionUpdated(contextWithIngressOwner(ctx, row.OwnerUserID), request)
		}
		// 缺失或损坏的早期证据不能挡住后续消息，下一轮低频审计再核验。
		*cursor = row
	}
	if len(rows) == ingressRecoveryBatchSize {
		return duework.Result{HasMore: true}, nil
	}
	*cursor = ingressMessageRow{}
	return duework.Result{}, nil
}

func (s *ControlService) pendingIngressMessages(ctx context.Context, cursor ingressMessageRow) ([]ingressMessageRow, error) {
	query := fmt.Sprintf(`SELECT owner_user_id, channel_type, account_id, req_id, agent_id, session_key, round_id
 FROM im_ingress_messages WHERE status='processing' AND dispatch_phase='dispatching'
 AND (owner_user_id, channel_type, account_id, req_id) > (%s)
 ORDER BY owner_user_id, channel_type, account_id, req_id LIMIT 100`, s.bindList(4))
	rows, err := s.db.QueryContext(ctx, query, cursor.OwnerUserID, cursor.Channel, cursor.AccountID, cursor.ReqID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]ingressMessageRow, 0, ingressRecoveryBatchSize)
	for rows.Next() {
		var item ingressMessageRow
		if err := rows.Scan(&item.OwnerUserID, &item.Channel, &item.AccountID, &item.ReqID, &item.AgentID, &item.SessionKey, &item.RoundID); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

var ErrIngressLeaseRevoked = errors.New("channel ingress lease has been revoked")

type channelIngressLease struct {
	router      *Router
	delegate    IngressAcceptor
	ownerUserID string
	channelType string
	generation  uint64
}

func (l *channelIngressLease) Accept(
	ctx context.Context,
	request IngressRequest,
) (*IngressResult, error) {
	if l == nil || l.router == nil || l.delegate == nil {
		return nil, ErrIngressLeaseRevoked
	}
	if !l.router.isIngressGenerationActive(l.ownerUserID, l.channelType, l.generation) {
		l.router.loggerFor(ctx).Warn("channel ingress lease rejected",
			"owner_user_id", l.ownerUserID,
			"channel", l.channelType,
			"account_id", request.AccountID,
			"generation", l.generation,
			"error", ErrIngressLeaseRevoked,
		)
		return nil, ErrIngressLeaseRevoked
	}
	requestChannel := normalizeChannelType(request.Channel)
	if requestChannel != "" && requestChannel != l.channelType {
		return nil, fmt.Errorf(
			"%w: leased channel=%s request channel=%s",
			ErrIngressLeaseRevoked,
			l.channelType,
			requestChannel,
		)
	}
	// Adapter 提供的 owner/channel 不是权限真相源。每一代 lease 都把它们
	// 固定为 Router 发布时的服务端值，覆盖残留实例或错误 adapter 的声明。
	request.OwnerUserID = l.ownerUserID
	request.Channel = l.channelType
	return l.delegate.Accept(ctx, request)
}

func (r *Router) ingressForRegisteredChannel(
	entry *registeredChannel,
	delegate IngressAcceptor,
) IngressAcceptor {
	if r == nil || entry == nil {
		return &channelIngressLease{}
	}
	return &channelIngressLease{
		router:      r,
		delegate:    delegate,
		ownerUserID: entry.ownerUserID,
		channelType: entry.channelType,
		generation:  entry.generation,
	}
}

func (r *Router) isIngressGenerationActive(
	ownerUserID string,
	channelType string,
	generation uint64,
) bool {
	if r == nil || generation == 0 {
		return false
	}
	key := channelRouteKey(ownerUserID, channelType)
	r.mu.RLock()
	defer r.mu.RUnlock()
	entry := r.channels[key]
	return r.running &&
		entry != nil &&
		entry.started &&
		entry.generation == generation
}
