// INPUT: DM domain 消息、round/session 状态与广播上下文。
// OUTPUT: 带超时边界的 DM WebSocket 事件。
// POS: DM service 到实时事件总线的唯一广播出口。
package dm

import (
	"context"
	"strings"
	"time"

	dmdomain "github.com/nexus-research-lab/nexus/internal/chat/dm"
	messagepkg "github.com/nexus-research-lab/nexus/internal/message"
	"github.com/nexus-research-lab/nexus/internal/protocol"
)

var dmBroadcastTimeout = 5 * time.Second

func (s *Service) withBroadcastTimeout(ctx context.Context) (context.Context, context.CancelFunc) {
	return context.WithTimeout(ctx, dmBroadcastTimeout)
}

func (s *Service) broadcastEventWithTimeout(ctx context.Context, sessionKey string, event protocol.EventMessage) {
	broadcastCtx, cancel := s.withBroadcastTimeout(ctx)
	defer cancel()
	s.Permission.BroadcastEvent(broadcastCtx, sessionKey, event)
}

// broadcastRuntimeWakeMarker 推送 runtime 自唤醒 round 的触发行；形状与历史投影一致。
func (s *Service) broadcastRuntimeWakeMarker(
	ctx context.Context,
	sessionValue protocol.Session,
	roundID string,
	userMessageID string,
	inputSeq int64,
	trigger messagepkg.RuntimeWakeTrigger,
) {
	message := dmdomain.BuildUserRoundMarker(sessionValue, roundID, "", userMessageID, inputSeq, trigger.Content(), "", nil)
	message = messagepkg.DecorateRuntimeWakeUserMessage(message, trigger)
	event := dmdomain.WrapSessionMessageEvent(sessionValue, message, "durable", roundID)
	s.broadcastEventWithTimeout(ctx, sessionValue.SessionKey, event)
}

func (s *Service) broadcastUserRoundMarker(
	ctx context.Context,
	sessionValue protocol.Session,
	roundID string,
	sourceRoundID string,
	userMessageID string,
	clientMessageID string,
	inputSeq int64,
	content string,
	deliveryPolicy protocol.ChatDeliveryPolicy,
	attachments []protocol.ChatAttachment,
	triggerMetadata map[string]string,
) {
	message := dmdomain.BuildUserRoundMarker(
		sessionValue,
		roundID,
		sourceRoundID,
		userMessageID,
		inputSeq,
		content,
		deliveryPolicy,
		attachments,
	)
	if clientMessageID = strings.TrimSpace(clientMessageID); clientMessageID != "" {
		// client_message_id 让前端通过 input_queue / 主窗口 inbox 写入的本地乐观行在实时广播到达时原位收口。
		message["client_message_id"] = clientMessageID
	}
	message = decorateHostTriggerMessage(message, triggerMetadata)
	event := dmdomain.WrapSessionMessageEvent(sessionValue, message, "durable", roundID)
	s.broadcastEventWithTimeout(ctx, sessionValue.SessionKey, event)
}
