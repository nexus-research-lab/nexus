// INPUT: Agent Session 投递目标、统一 Session 读模型与 owner-confined workspace。
// OUTPUT: 已存在或经精确身份校验后物化的 Session 投影，以及兼容历史收件箱的消息写入。
// POS: 普通 Nexus/IM Session 主动投递边界；不得从裸 key 合成新的用户会话。
package channels

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/infra/textutil"
	"github.com/nexus-research-lab/nexus/internal/message"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	permissionctx "github.com/nexus-research-lab/nexus/internal/runtime/permission"
	channelcontract "github.com/nexus-research-lab/nexus/internal/service/channels/contract"
	channelmessage "github.com/nexus-research-lab/nexus/internal/service/channels/message"
	workspacestore "github.com/nexus-research-lab/nexus/internal/storage/workspace"
)

type agentWorkspaceResolver interface {
	GetAgent(context.Context, string) (*protocol.Agent, error)
	GetDefaultAgent(context.Context) (*protocol.Agent, error)
}

type sessionDeliveryChannel struct {
	channelType string
	agents      agentWorkspaceResolver
	permission  *permissionctx.Context
	sessions    sessionProjectionResolver
	files       *workspacestore.SessionFileStore
	history     *workspacestore.AgentHistoryStore
	roomHistory *workspacestore.RoomHistoryStore
	idFactory   func(string) string
}

func newSessionDeliveryChannel(
	channelType string,
	agents agentWorkspaceResolver,
	permission *permissionctx.Context,
	workspaceRoot string,
) *sessionDeliveryChannel {
	return &sessionDeliveryChannel{
		channelType: channelType,
		agents:      agents,
		permission:  permission,
		files:       workspacestore.NewSessionFileStore(workspaceRoot),
		history:     workspacestore.NewAgentHistoryStore(workspaceRoot),
		roomHistory: workspacestore.NewRoomHistoryStore(workspaceRoot),
		idFactory:   channelcontract.NewID,
	}
}

func (c *sessionDeliveryChannel) ChannelType() string {
	return c.channelType
}

func (c *sessionDeliveryChannel) Start(context.Context) error {
	return nil
}

func (c *sessionDeliveryChannel) Stop(context.Context) error {
	return nil
}

// SendDeliveryMessage 按 session_key 完成消息投递。
func (c *sessionDeliveryChannel) SendDeliveryMessage(ctx context.Context, target DeliveryTarget, text string) (DeliveryResult, error) {
	return c.SendAgentDeliveryMessage(ctx, "", target, text)
}

// SendAgentDeliveryMessage 按 session_key 完成消息投递，agentID 用于 room 公区消息归属。
func (c *sessionDeliveryChannel) SendAgentDeliveryMessage(
	ctx context.Context,
	agentID string,
	target DeliveryTarget,
	text string,
) (DeliveryResult, error) {
	normalized := target.Normalized()
	sessionKey := firstNonEmpty(target.SessionKey, target.To)
	sessionKey, err := protocol.RequireStructuredSessionKey(sessionKey)
	if err != nil {
		return DeliveryResult{}, err
	}

	parsed := protocol.ParseSessionKey(sessionKey)
	if parsed.Kind == protocol.SessionKeyKindRoom {
		receipt, err := c.sendRoomDeliveryText(ctx, strings.TrimSpace(agentID), parsed, sessionKey, text)
		return channelcontract.NewDeliveryResult(normalized, receipt), err
	}
	if parsed.Kind != protocol.SessionKeyKindAgent {
		return DeliveryResult{}, errors.New("shared room delivery 暂不支持")
	}
	receipt, err := c.sendAgentSessionDeliveryText(ctx, parsed, sessionKey, text)
	return channelcontract.NewDeliveryResult(normalized, receipt), err
}

func (c *sessionDeliveryChannel) resolveAgentDeliveryTarget(ctx context.Context, agentID string) (string, string, error) {
	if c.agents == nil {
		return "", "", errors.New("session delivery 缺少 agent 解析器")
	}
	agentValue, err := c.agents.GetAgent(ctx, agentID)
	if err != nil {
		return "", "", err
	}
	workspacePath := strings.TrimSpace(agentValue.WorkspacePath)
	if workspacePath == "" {
		return "", "", fmt.Errorf("delivery target agent has no workspace path: %s", agentID)
	}
	ownerUserID, err := automationDeliveryOwner(ctx, agentValue)
	return ownerUserID, workspacePath, err
}

func buildDeliveryMessagePair(
	sessionKey, agentID, roundID, assistantID, resultID, sessionID, text string,
	now time.Time,
	metadata map[string]any,
	includeStopReason bool,
) (protocol.Message, protocol.Message) {
	assistantMessage := protocol.Message{
		"message_id":  assistantID,
		"session_key": sessionKey,
		"agent_id":    agentID,
		"round_id":    roundID,
		"session_id":  sessionID,
		"role":        "assistant",
		"timestamp":   now.UnixMilli(),
		"content":     []map[string]any{{"type": "text", "text": strings.TrimSpace(text)}},
		"is_complete": true,
	}
	if includeStopReason {
		assistantMessage["stop_reason"] = "end_turn"
	}
	resultMessage := protocol.NewHostResultMessage(resultID, sessionKey, agentID, roundID, "success", text, false)
	resultMessage["session_id"] = sessionID
	resultMessage["parent_id"] = assistantID
	resultMessage["timestamp"] = now.UnixMilli()
	resultMessage["usage"] = map[string]any{}
	resultMessage["total_cost_usd"] = 0.0
	if metadata != nil {
		assistantMessage["metadata"] = metadata
		resultMessage["metadata"] = metadata
	}
	return assistantMessage, resultMessage
}

func (c *sessionDeliveryChannel) appendDeliveryPairAndRefresh(
	ownerUserID, workspacePath string,
	sessionValue protocol.Session,
	assistantMessage, resultMessage protocol.Message,
	refresh bool,
) error {
	history := c.history.ForOwner(ownerUserID)
	if err := history.AppendOverlayMessage(workspacePath, sessionValue.SessionKey, assistantMessage); err != nil {
		return err
	}
	if err := history.AppendOverlayMessage(workspacePath, sessionValue.SessionKey, resultMessage); err != nil {
		return err
	}
	if refresh {
		_, err := c.refreshAutomationSession(ownerUserID, workspacePath, sessionValue, assistantMessage, 1)
		return err
	}
	return nil
}

// sendAgentSessionDeliveryText 追加 assistant 正文与内部 result overlay，
// 对外统一只广播挂载 result_summary 的 assistant。
func (c *sessionDeliveryChannel) sendAgentSessionDeliveryText(
	ctx context.Context,
	parsed protocol.SessionKey,
	sessionKey string,
	text string,
) (*channelmessage.Receipt, error) {
	ownerUserID, workspacePath, err := c.resolveAgentDeliveryTarget(ctx, parsed.AgentID)
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	sessionValue, err := c.ensureTargetSession(ctx, ownerUserID, workspacePath, parsed, sessionKey, now, false)
	if err != nil {
		return nil, err
	}
	roundID := c.idFactory("delivery_round")
	assistantID := c.idFactory("assistant")
	resultID := c.idFactory("result")
	var metadata map[string]any
	delivery, tracked := imProjectionMetadata(ctx)
	if tracked {
		roundID = "im_delivery_round_" + delivery.ID
		assistantID = "im_delivery_assistant_" + delivery.ID
		resultID = "im_delivery_result_" + delivery.ID
		metadata = map[string]any{"source": "im_delivery", "delivery_id": delivery.ID}
	}
	assistantMessage, resultMessage := buildDeliveryMessagePair(
		sessionKey, parsed.AgentID, roundID, assistantID, resultID,
		textutil.PointerValue(sessionValue.SessionID), text, now, nil, false,
	)
	if tracked {
		assistantMessage["metadata"] = metadata
		exists, readErr := automationMessageExists(c.history.ForOwner(ownerUserID), workspacePath, *sessionValue, assistantID)
		if readErr != nil {
			return nil, readErr
		}
		if !exists {
			if err = c.appendDeliveryPairAndRefresh(ownerUserID, workspacePath, *sessionValue, assistantMessage, resultMessage, true); err != nil {
				return nil, err
			}
			c.broadcastMessage(ctx, sessionKey, parsed.AgentID, message.ProjectResultMessage(assistantMessage, resultMessage))
		}
		return automationProjectionReceipt(c.channelType, sessionKey, parsed.ThreadID, assistantID), nil
	}
	updated, err := c.persistMessage(ownerUserID, workspacePath, *sessionValue, assistantMessage)
	if err != nil {
		return nil, err
	}
	if _, err = c.persistMessage(ownerUserID, workspacePath, updated, resultMessage); err != nil {
		return nil, err
	}
	c.broadcastMessage(ctx, sessionKey, parsed.AgentID, message.ProjectResultMessage(assistantMessage, resultMessage))
	return automationProjectionReceipt(c.channelType, sessionKey, parsed.ThreadID, assistantID), nil
}

func (c *sessionDeliveryChannel) ensureTargetSession(
	ctx context.Context,
	ownerUserID string,
	workspacePath string,
	parsed protocol.SessionKey,
	sessionKey string,
	now time.Time,
	allowAnyChannelAutomationInbox bool,
) (*protocol.Session, error) {
	files := c.files.ForOwner(ownerUserID)
	sessionValue, foundPath, err := files.FindSession([]string{workspacePath}, sessionKey)
	if err != nil {
		return nil, err
	}
	if sessionValue != nil && strings.TrimSpace(foundPath) != "" {
		return sessionValue, nil
	}
	resolved, err := c.materializeDeliverySession(ctx, files, workspacePath, parsed, sessionKey)
	if err != nil || resolved != nil {
		return resolved, err
	}
	isAutomationInbox := protocol.NormalizeStoredChannelType(parsed.Channel) == protocol.SessionChannelInternalSegment &&
		strings.TrimSpace(parsed.Ref) == protocol.AutomationInboxSessionRef
	if !isAutomationInbox || (!allowAnyChannelAutomationInbox && c.channelType != ChannelTypeInternal) {
		if allowAnyChannelAutomationInbox {
			return nil, fmt.Errorf("%s delivery target session is not available: %s", protocol.NormalizeStoredChannelType(parsed.Channel), sessionKey)
		}
		return nil, fmt.Errorf("delivery target session is not available: %s", sessionKey)
	}
	// 只有旧版明确的 automation-inbox 可以在投递时补建；新任务和其他目标必须绑定已经存在的真实 Session。
	session := protocol.Session{
		SessionKey:   sessionKey,
		AgentID:      parsed.AgentID,
		ChannelType:  protocol.SessionChannelInternalSegment,
		ChatType:     protocol.NormalizeSessionChatType(parsed.ChatType),
		Status:       "closed",
		CreatedAt:    now,
		LastActivity: now,
		Title:        internalSessionTitle(parsed),
		Options:      map[string]any{"created_by": "automation_delivery", "ref": parsed.Ref},
		IsActive:     false,
	}
	created, err := files.UpsertSession(workspacePath, session)
	if err != nil || created == nil {
		return &session, err
	}
	return created, nil
}

// materializeDeliverySession 是数据库 Room-backed Session 进入 workspace
// 投影的唯一入口；只有统一读模型返回精确匹配的 Session 才会写入。
func (c *sessionDeliveryChannel) materializeDeliverySession(
	ctx context.Context,
	files *workspacestore.SessionFileStore,
	workspacePath string,
	parsed protocol.SessionKey,
	sessionKey string,
) (*protocol.Session, error) {
	if c.sessions == nil {
		return nil, nil
	}
	resolved, err := c.sessions.ResolveDeliverySession(ctx, sessionKey)
	if err != nil {
		return nil, err
	}
	if resolved == nil ||
		strings.TrimSpace(resolved.SessionKey) != strings.TrimSpace(sessionKey) ||
		strings.TrimSpace(resolved.AgentID) != strings.TrimSpace(parsed.AgentID) {
		return nil, nil
	}
	materialized, err := files.UpsertSession(workspacePath, *resolved)
	if err != nil {
		return nil, err
	}
	if materialized != nil {
		return materialized, nil
	}
	return resolved, nil
}

func internalSessionTitle(parsed protocol.SessionKey) string {
	if strings.TrimSpace(parsed.Ref) == protocol.AutomationInboxSessionRef {
		return "定时任务收件箱"
	}
	return "自动投递"
}

func (c *sessionDeliveryChannel) persistMessage(
	ownerUserID string,
	workspacePath string,
	sessionValue protocol.Session,
	message protocol.Message,
) (protocol.Session, error) {
	history := c.history.ForOwner(ownerUserID)
	if err := history.AppendOverlayMessage(workspacePath, sessionValue.SessionKey, message); err != nil {
		return protocol.Session{}, err
	}

	sessionValue.MessageCount++
	sessionValue.LastActivity = time.Now().UTC()
	if strings.TrimSpace(stringValue(message["session_id"])) != "" {
		sessionID := strings.TrimSpace(stringValue(message["session_id"]))
		sessionValue.SessionID = &sessionID
	}
	sessionValue.Status = "closed"
	sessionValue.IsActive = false
	updated, err := c.files.ForOwner(ownerUserID).PatchSessionRuntime(workspacePath, sessionValue)
	if err != nil {
		return protocol.Session{}, err
	}
	if updated == nil {
		return sessionValue, nil
	}
	return *updated, nil
}

func (c *sessionDeliveryChannel) broadcastMessage(
	ctx context.Context,
	sessionKey string,
	agentID string,
	message protocol.Message,
) {
	if c.permission == nil {
		return
	}
	event := protocol.NewEvent(protocol.EventTypeMessage, message)
	event.DeliveryMode = "durable"
	event.SessionKey = sessionKey
	event.AgentID = agentID
	event.MessageID = strings.TrimSpace(stringValue(message["message_id"]))
	c.permission.BroadcastEvent(ctx, sessionKey, event)
}

func stringValue(value any) string {
	switch typed := value.(type) {
	case string:
		return typed
	default:
		return ""
	}
}
