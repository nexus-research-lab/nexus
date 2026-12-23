package message

import (
	"fmt"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/infra/textutil"
	"github.com/nexus-research-lab/nexus/internal/protocol"

	sdkprotocol "github.com/nexus-research-lab/nexus-agent-sdk-bridge/protocol"
)

type systemMessageProjector func(*Processor, sdkprotocol.SystemMessage) *protocol.Message

type systemMessageDelivery uint8

const (
	systemMessageDurable systemMessageDelivery = iota
	systemMessageEphemeral
)

type systemMessageProjection struct {
	projector systemMessageProjector
	delivery  systemMessageDelivery
}

var systemMessageProjections = map[string]systemMessageProjection{
	"permission_review": {projector: (*Processor).projectPermissionReviewSystemMessage, delivery: systemMessageDurable},
	"api_retry":         {projector: (*Processor).projectAPIRetrySystemMessage, delivery: systemMessageEphemeral},
	"compact_boundary":  {projector: (*Processor).projectCompactBoundarySystemMessage, delivery: systemMessageDurable},
	"memory_saved":      {projector: (*Processor).projectMemorySavedSystemMessage, delivery: systemMessageDurable},
	"task_notification": {projector: (*Processor).projectSystemTaskNotification, delivery: systemMessageDurable},
	"task_progress":     {projector: (*Processor).projectSystemTaskProgress, delivery: systemMessageDurable},
	"task_started":      {projector: (*Processor).projectSystemTaskStarted, delivery: systemMessageDurable},
	"task_updated":      {projector: (*Processor).projectSystemTaskUpdated, delivery: systemMessageDurable},
}

func (p *Processor) processSystemMessage(system sdkprotocol.SystemMessage) ([]protocol.Message, []protocol.Message) {
	projection, supported := systemMessageProjections[strings.TrimSpace(system.Subtype)]
	if !supported {
		return nil, nil
	}
	projected := projection.projector(p, system)
	if projected == nil {
		return nil, nil
	}
	if projection.delivery == systemMessageEphemeral {
		return nil, []protocol.Message{*projected}
	}
	return []protocol.Message{*projected}, nil
}

func (p *Processor) projectSystemTaskStarted(message sdkprotocol.SystemMessage) *protocol.Message {
	return p.projectTaskStarted(*message.TaskStarted)
}

func (p *Processor) projectSystemTaskProgress(message sdkprotocol.SystemMessage) *protocol.Message {
	return p.projectTaskProgress(*message.TaskProgress)
}

func (p *Processor) projectSystemTaskNotification(message sdkprotocol.SystemMessage) *protocol.Message {
	return p.projectTaskNotification(*message.TaskNotification)
}

func (p *Processor) projectSystemTaskUpdated(message sdkprotocol.SystemMessage) *protocol.Message {
	return p.projectTaskUpdated(*message.TaskUpdated)
}

func (p *Processor) projectMemorySavedSystemMessage(message sdkprotocol.SystemMessage) *protocol.Message {
	saved := *message.MemorySaved
	metadata := cloneMapOrEmpty(saved.Additional)
	metadata["subtype"] = "memory_saved"
	metadata["verb"] = strings.TrimSpace(saved.Verb)
	metadata["written_paths"] = append([]string(nil), saved.WrittenPaths...)
	return p.buildSystemEventMessage(
		"system_memory_saved_"+p.ctx.RoundID,
		memorySavedContent(saved.Verb),
		metadata,
	)
}

func (p *Processor) projectAPIRetrySystemMessage(message sdkprotocol.SystemMessage) *protocol.Message {
	metadata := normalizeAPIRetryMetadata(message.Data)
	return p.buildSystemEventMessage(
		"system_api_retry_"+p.ctx.RoundID,
		textutil.FirstNonEmpty(
			textutil.AnyString(metadata["error_details"]),
			textutil.AnyString(metadata["message"]),
			apiRetryDefaultMessage(metadata),
		),
		metadata,
	)
}

func (p *Processor) projectCompactBoundarySystemMessage(message sdkprotocol.SystemMessage) *protocol.Message {
	return p.buildSystemEventMessage(
		"system_compact_boundary_"+p.ctx.RoundID,
		textutil.FirstNonEmpty(textutil.AnyString(message.Data["content"]), "上下文已压缩"),
		normalizeCompactBoundaryMetadata(message.Data),
	)
}

func (p *Processor) buildSystemEventMessage(messageID string, content string, metadata map[string]any) *protocol.Message {
	payload := baseMessageEnvelope(p.ctx, p.sessionID, messageID, "system")
	payload["content"] = content
	payload["metadata"] = metadata
	messageValue := protocol.Message(payload)
	return &messageValue
}

// projectRuntimeStatus 只接受 SDK 的公开状态集合；null 由空字符串表示并用于结束状态。
func projectRuntimeStatus(message *sdkprotocol.SystemMessage) (protocol.RuntimeStatus, bool) {
	if message == nil || strings.TrimSpace(message.Subtype) != "status" {
		return "", false
	}
	status := protocol.RuntimeStatus(strings.TrimSpace(message.Status.Status))
	switch status {
	case protocol.RuntimeStatusCompacting, "":
		return status, true
	default:
		return "", false
	}
}

// memorySavedContent 把 runtime 动词收口成稳定的产品文案。
func memorySavedContent(verb string) string {
	if strings.EqualFold(strings.TrimSpace(verb), "Improved") {
		return "长期记忆已整理"
	}
	return "长期记忆已保存"
}

func taskUpdatedContent(status string) string {
	switch strings.TrimSpace(status) {
	case "running":
		return "后台子 Agent 正在运行"
	case "completed":
		return "后台子 Agent 已完成"
	case "failed", "error":
		return "后台子 Agent 执行失败"
	case "killed", "stopped", "cancelled":
		return "后台子 Agent 已停止"
	default:
		return "后台子 Agent 状态已更新"
	}
}

func normalizeAPIRetryMetadata(data map[string]any) map[string]any {
	metadata := cloneMapOrEmpty(data)
	metadata["subtype"] = "api_retry"
	for _, field := range []string{"attempt", "max_retries", "retry_delay_ms", "error_status"} {
		if value := normalizeInt(data[field]); value > 0 {
			metadata[field] = value
		}
	}
	if rawError, ok := data["error"]; ok && rawError != nil {
		if _, isString := rawError.(string); !isString {
			metadata["raw_error"] = rawError
		}
		metadata["error"] = normalizeAPIRetryError(fmt.Sprint(rawError))
	}
	return metadata
}

func apiRetryDefaultMessage(metadata map[string]any) string {
	if textutil.AnyString(metadata["error"]) == "rate_limit" {
		return "模型请求暂时受限，正在自动重试。"
	}
	return "API 请求失败，正在自动重试。"
}

func normalizeAPIRetryError(value string) string {
	normalized := strings.ToLower(strings.TrimSpace(value))
	switch {
	case strings.Contains(normalized, "rate_limit"),
		strings.Contains(normalized, "rate limit"),
		strings.Contains(normalized, "overloaded_error"),
		strings.Contains(normalized, "529"),
		strings.Contains(normalized, "429"):
		return "rate_limit"
	case strings.Contains(normalized, "timeout") || strings.Contains(normalized, "timed out"):
		return "timeout"
	case strings.Contains(normalized, "connection") || strings.Contains(normalized, "connect"):
		return "connection"
	default:
		return textutil.FirstNonEmpty(normalized, "api_error")
	}
}

func normalizeCompactBoundaryMetadata(data map[string]any) map[string]any {
	metadata := cloneMapOrEmpty(data)
	metadata["subtype"] = "compact_boundary"
	if metadata["compact_metadata"] == nil {
		if compactMetadata := mapValue(data["compactMetadata"]); len(compactMetadata) > 0 {
			metadata["compact_metadata"] = compactMetadata
		}
	}
	return metadata
}

const SystemMessageSubtypeGuidedInput = "guided_input"

// SystemMessageSubtypeHostRunOutcome 是主窗口宿主 run 没有回复时的结局记录（metadata.outcome：quiet / failed / stopped）；
// 它同时是该轮的 durable 终态，恢复上下文据此判断上一轮是否失败。
const SystemMessageSubtypeHostRunOutcome = "host_run_outcome"

// GuidedInputMessageInput 描述历史时间线中的用户引导。
type GuidedInputMessageInput struct {
	MessageID     string
	SessionKey    string
	AgentID       string
	RoundID       string
	SourceRoundID string
	Content       string
	SessionID     string
	Timestamp     int64
}

// NewGuidedInputMessage 把运行时引导投影成系统消息。
func NewGuidedInputMessage(input GuidedInputMessageInput) protocol.Message {
	message := protocol.Message{
		"message_id":  strings.TrimSpace(input.MessageID),
		"session_key": strings.TrimSpace(input.SessionKey),
		"agent_id":    strings.TrimSpace(input.AgentID),
		"round_id":    input.RoundID,
		"role":        "system",
		"content":     input.Content,
		"timestamp":   input.Timestamp,
		"metadata": map[string]any{
			"subtype":         SystemMessageSubtypeGuidedInput,
			"delivery_policy": string(protocol.ChatDeliveryPolicyGuide),
			"source_round_id": input.SourceRoundID,
		},
	}
	if sessionID := strings.TrimSpace(input.SessionID); sessionID != "" {
		message["session_id"] = sessionID
	}
	return message
}

// projectPermissionReviewSystemMessage 将一次审核原因保留为会话审计，不生成可操作权限卡。
func (p *Processor) projectPermissionReviewSystemMessage(message sdkprotocol.SystemMessage) *protocol.Message {
	review, ok := message.Data["review"].(map[string]any)
	if !ok {
		return nil
	}
	rationale := textutil.AnyString(review["rationale"])
	toolID := textutil.AnyString(message.Data["tool_use_id"])
	if rationale == "" || toolID == "" {
		return nil
	}
	metadata := cloneMapOrEmpty(message.Data)
	metadata["subtype"] = "permission_review"
	title := permissionReviewTitle(textutil.AnyString(review["status"]))
	return p.buildSystemEventMessage("permission_review_"+p.ctx.RoundID+"_"+toolID, title+rationale, metadata)
}

// permissionReviewTitle 只在运行时确实等待用户时提示批准；拦截和审核失败都不会弹出权限卡。
func permissionReviewTitle(status string) string {
	switch status {
	case "approved":
		return "已自动批准："
	case "needs_approval":
		return "需要你批准："
	case "denied":
		return "已自动拦截："
	case "unavailable":
		return "审核未完成，已拦截："
	default:
		return "自动审核："
	}
}
