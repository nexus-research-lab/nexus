package channels

import (
	"context"
	"strings"
	"sync"

	"github.com/nexus-research-lab/nexus/internal/protocol"
	channelcontract "github.com/nexus-research-lab/nexus/internal/service/channels/contract"
)

const (
	// DeliveryModeNone 表示不执行外部投递。
	DeliveryModeNone = channelcontract.DeliveryModeNone
	// DeliveryModeLast 表示投递到最近一次成功目标。
	DeliveryModeLast = channelcontract.DeliveryModeLast
	// DeliveryModeExplicit 表示投递到显式目标。
	DeliveryModeExplicit = channelcontract.DeliveryModeExplicit

	// ChannelTypeWebSocket 表示浏览器 WebSocket 面板。
	ChannelTypeWebSocket = channelcontract.ChannelTypeWebSocket
	// ChannelTypeDiscord 表示 Discord 通道。
	ChannelTypeDiscord = channelcontract.ChannelTypeDiscord
	// ChannelTypeTelegram 表示 Telegram 通道。
	ChannelTypeTelegram = channelcontract.ChannelTypeTelegram
	// ChannelTypeDingTalk 表示钉钉通道。
	ChannelTypeDingTalk = channelcontract.ChannelTypeDingTalk
	// ChannelTypeWeChat 表示微信通道。
	ChannelTypeWeChat = channelcontract.ChannelTypeWeChat
	// ChannelTypeWeixinPersonal 表示内置个人微信 iLink 通道。
	ChannelTypeWeixinPersonal = protocol.SessionChannelWeixinPersonal
	// ChannelTypeFeishu 表示飞书通道。
	ChannelTypeFeishu = channelcontract.ChannelTypeFeishu
	// ChannelTypeInternal 表示内部系统会话。
	ChannelTypeInternal = channelcontract.ChannelTypeInternal
)

// DeliveryTarget 表示通道无关的投递目标。
type DeliveryTarget = channelcontract.DeliveryTarget

// MessageChannel 定义通道生命周期。
type MessageChannel = channelcontract.MessageChannel

// DeliveryChannel 定义统一文本投递能力。
type DeliveryChannel = channelcontract.DeliveryChannel

// DeliveryResult 表示一次通道投递的目标解析结果与平台回执。
type DeliveryResult = channelcontract.DeliveryResult

// AutomationDeliveryContext 表示调度器签发的一次任务结果投递身份。
type AutomationDeliveryContext = channelcontract.AutomationDeliveryContext

type agentScopedDeliveryChannel = channelcontract.AgentScopedDeliveryChannel

type typingDeliveryChannel = channelcontract.TypingDeliveryChannel

// IngressRequest 表示一条来自外部通道的标准化消息。
type IngressRequest = channelcontract.IngressRequest

// IngressResult 描述入口受理结果。
type IngressResult = channelcontract.IngressResult

// IngressAcceptor 表示通道入站消息的统一受理器。
type IngressAcceptor = channelcontract.IngressAcceptor

type ingressAwareChannel = channelcontract.IngressAwareChannel

func normalizeChannelType(channel string) string {
	return channelcontract.NormalizeChannelType(channel)
}

var (
	channelMutationLocks sync.Map
	pairingMutationLocks sync.Map
	controlMutationLocks sync.Map
)

func (s *ControlService) lockControlMutation(ownerUserID string) func() {
	key := normalizeChannelOwnerUserID(ownerUserID)
	value, _ := controlMutationLocks.LoadOrStore(key, &sync.Mutex{})
	lock := value.(*sync.Mutex)
	lock.Lock()
	return lock.Unlock
}

func (s *ControlService) lockChannelMutation(ownerUserID string, channelType string) func() {
	key := channelRouteKey(
		normalizeChannelOwnerUserID(ownerUserID),
		normalizeIMChannelType(channelType),
	)
	value, _ := channelMutationLocks.LoadOrStore(key, &sync.Mutex{})
	lock := value.(*sync.Mutex)
	lock.Lock()
	return lock.Unlock
}

func (s *ControlService) lockPairingMutation(ownerUserID string) func() {
	key := normalizeChannelOwnerUserID(ownerUserID)
	value, _ := pairingMutationLocks.LoadOrStore(key, &sync.Mutex{})
	lock := value.(*sync.Mutex)
	lock.Lock()
	return lock.Unlock
}

func (s *ControlService) HasChannelConfig(ctx context.Context, ownerUserID string, channelType string) (bool, error) {
	row, err := s.getChannelConfigRow(
		ctx,
		normalizeChannelOwnerUserID(ownerUserID),
		normalizeIMChannelType(channelType),
	)
	return row != nil, err
}

func (s *ControlService) HasChannelAccount(
	ctx context.Context,
	ownerUserID string,
	channelType string,
	accountID string,
) (bool, error) {
	rows, err := s.listChannelAccountRows(
		ctx,
		normalizeChannelOwnerUserID(ownerUserID),
		normalizeIMChannelType(channelType),
	)
	if err != nil {
		return false, err
	}
	accountID = strings.TrimSpace(accountID)
	for _, row := range rows {
		if row.AccountID == accountID {
			return true, nil
		}
	}
	return false, nil
}

func (s *ControlService) HasAnyChannelAccount(
	ctx context.Context,
	ownerUserID string,
	channelType string,
) (bool, error) {
	rows, err := s.listChannelAccountRows(
		ctx,
		normalizeChannelOwnerUserID(ownerUserID),
		normalizeIMChannelType(channelType),
	)
	return len(rows) > 0, err
}

func (s *ControlService) HasPairing(ctx context.Context, ownerUserID string, pairingID string) (bool, error) {
	row, err := s.getPairingRow(
		ctx,
		normalizeChannelOwnerUserID(ownerUserID),
		strings.TrimSpace(pairingID),
	)
	return row != nil, err
}
