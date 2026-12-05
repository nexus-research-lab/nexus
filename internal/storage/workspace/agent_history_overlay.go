// INPUT: durable round marker、assistant/result overlay 与 source round 元数据。
// OUTPUT: append-only Agent 历史 overlay、其重放状态与按 round ID 的存在性核对。
// POS: workspace Agent 历史的 overlay 写入边界。
package workspace

import (
	"context"
	"errors"
	"os"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/infra/logx"
	"github.com/nexus-research-lab/nexus/internal/protocol"
)

// AppendOverlayMessage 追加一条 Nexus overlay 消息。
func (s *AgentHistoryStore) AppendOverlayMessage(workspacePath string, sessionKey string, message protocol.Message) error {
	root, overlayPath, err := s.sessionOverlay(workspacePath, sessionKey)
	if err != nil {
		return err
	}
	if err = s.files.appendJSONLAt(root, overlayPath, message); err != nil {
		return err
	}
	s.projectDMConversationRows(workspacePath, sessionKey, message)
	s.RecordReplyPreview(sessionKey, message)
	return nil
}

// AppendExternalDeliveryReceipt 追加一条外部 IM 投递回执 overlay 控制行。
func (s *AgentHistoryStore) AppendExternalDeliveryReceipt(
	workspacePath string,
	sessionKey string,
	receipt ExternalDeliveryReceipt,
) error {
	normalized := normalizeExternalDeliveryReceipt(receipt)
	if !normalized.hasAddress() || !normalized.hasDeliveryData() {
		return nil
	}

	timestamp := normalized.Timestamp
	if timestamp.IsZero() {
		timestamp = time.Now().UTC()
	}
	row := protocol.Message{
		overlayKindField:              overlayKindExternalDelivery,
		"message_id":                  externalDeliveryReceiptMessageID(normalized, timestamp),
		"role":                        overlayKindExternalDelivery,
		"round_id":                    normalized.RoundID,
		"assistant_message_id":        normalized.MessageID,
		"channel":                     normalized.Channel,
		"target":                      normalized.Target,
		"thread_id":                   normalized.ThreadID,
		"primary_platform_message_id": normalized.PrimaryPlatformMessageID,
		"platform_message_ids":        normalized.PlatformMessageIDs,
		"timestamp":                   timestamp.UnixMilli(),
	}
	return s.AppendOverlayMessage(workspacePath, sessionKey, row)
}

// AppendRoundMarker 记录一条 transcript round 对齐标记。
func (s *AgentHistoryStore) AppendRoundMarker(
	workspacePath string,
	sessionKey string,
	roundID string,
	content string,
	timestamp int64,
	deliveryPolicies ...string,
) error {
	var deliveryPolicy string
	if len(deliveryPolicies) > 0 {
		deliveryPolicy = strings.TrimSpace(deliveryPolicies[0])
	}
	return s.AppendRoundMarkerWithAttachments(workspacePath, sessionKey, roundID, content, timestamp, deliveryPolicy, nil)
}

// AppendRoundMarkerWithAttachments 记录一条带附件 metadata 的 transcript round 对齐标记。
func (s *AgentHistoryStore) AppendRoundMarkerWithAttachments(
	workspacePath string,
	sessionKey string,
	roundID string,
	content string,
	timestamp int64,
	deliveryPolicy string,
	attachments []protocol.ChatAttachment,
) error {
	return s.AppendRoundMarkerWithOptions(workspacePath, sessionKey, roundID, content, timestamp, RoundMarkerOptions{
		DeliveryPolicy: deliveryPolicy,
		Attachments:    attachments,
	})
}

// AppendRoundMarkerWithOptions 记录一条带展示语义的 transcript round 对齐标记。
func (s *AgentHistoryStore) AppendRoundMarkerWithOptions(
	workspacePath string,
	sessionKey string,
	roundID string,
	content string,
	timestamp int64,
	options RoundMarkerOptions,
) error {
	row := map[string]any{
		overlayKindField: overlayKindRoundMarker,
		"round_id":       strings.TrimSpace(roundID),
		"content":        strings.TrimSpace(content),
		"timestamp":      timestamp,
	}
	if userMessageID := strings.TrimSpace(options.UserMessageID); userMessageID != "" {
		row["user_message_id"] = userMessageID
	}
	if agentRoundID := strings.TrimSpace(options.AgentRoundID); agentRoundID != "" {
		row["agent_round_id"] = agentRoundID
	}
	if clientMessageID := strings.TrimSpace(options.ClientMessageID); clientMessageID != "" {
		row["client_message_id"] = clientMessageID
	}
	inputSeq := options.InputSeq
	if inputSeq <= 0 {
		inputSeq = protocol.NewInputSeq()
	}
	row[protocol.InputSeqField] = inputSeq
	if sourceRoundID := options.SourceRoundID; sourceRoundID != "" {
		row["source_round_id"] = sourceRoundID
	}
	if options.DeliveryPolicy != "" {
		row["delivery_policy"] = string(protocol.NormalizeChatDeliveryPolicy(options.DeliveryPolicy))
	}
	if normalizedAttachments := protocol.NormalizeChatAttachments(options.Attachments, ""); len(normalizedAttachments) > 0 {
		row["attachments"] = normalizedAttachments
	}
	if options.HiddenFromUser {
		row["hidden_from_user"] = true
	}
	if options.Synthetic {
		row["is_synthetic"] = true
	}
	if options.ControlOnly {
		row["control_only"] = true
	}
	if purpose := strings.TrimSpace(options.Purpose); purpose != "" {
		row["purpose"] = purpose
	}
	if len(options.Metadata) > 0 {
		metadata := make(map[string]string, len(options.Metadata))
		for key, value := range options.Metadata {
			if trimmedKey := strings.TrimSpace(key); trimmedKey != "" {
				metadata[trimmedKey] = strings.TrimSpace(value)
			}
		}
		if len(metadata) > 0 {
			row["metadata"] = metadata
		}
	}
	root, overlayPath, err := s.sessionOverlay(workspacePath, sessionKey)
	if err != nil {
		return err
	}
	if err = s.files.appendJSONLAt(root, overlayPath, row); err != nil {
		return err
	}
	s.projectDMRoundMarker(workspacePath, sessionKey, row)
	return nil
}

// AppendRoomPublicCursor 追加 Room 公区消费位置控制行。
func (s *AgentHistoryStore) AppendRoomPublicCursor(workspacePath string, sessionKey string, cursor RoomPublicCursor) error {
	now := time.Now().UnixMilli()
	if cursor.Timestamp == 0 {
		cursor.Timestamp = now
	}
	row := map[string]any{
		overlayKindField:         overlayKindRoomPublicCursor,
		"room_id":                strings.TrimSpace(cursor.RoomID),
		"conversation_id":        strings.TrimSpace(cursor.ConversationID),
		"agent_id":               strings.TrimSpace(cursor.AgentID),
		"round_id":               strings.TrimSpace(cursor.RoundID),
		"last_public_message_id": strings.TrimSpace(cursor.LastPublicMessageID),
		"last_public_timestamp":  cursor.LastPublicTimestamp,
		"timestamp":              cursor.Timestamp,
	}
	root, overlayPath, err := s.sessionOverlay(workspacePath, sessionKey)
	if err != nil {
		return err
	}
	return s.files.appendJSONLAt(root, overlayPath, row)
}

// ReadRoomPublicCursor 读取 Room agent 最新公区消费位置。
func (s *AgentHistoryStore) ReadRoomPublicCursor(
	workspacePath string,
	sessionKey string,
	conversationID string,
	agentID string,
) (RoomPublicCursor, bool, error) {
	root, overlayPath, err := s.sessionOverlay(workspacePath, sessionKey)
	if err != nil {
		return RoomPublicCursor{}, false, err
	}
	rows, err := s.files.readJSONLAt(root, overlayPath)
	if errors.Is(err, os.ErrNotExist) {
		return RoomPublicCursor{}, false, nil
	}
	if err != nil {
		return RoomPublicCursor{}, false, err
	}

	conversationID = strings.TrimSpace(conversationID)
	agentID = strings.TrimSpace(agentID)
	var latest RoomPublicCursor
	found := false
	for _, row := range rows {
		if stringFromAny(row[overlayKindField]) != overlayKindRoomPublicCursor {
			continue
		}
		if conversationID != "" && stringFromAny(row["conversation_id"]) != conversationID {
			continue
		}
		if agentID != "" && stringFromAny(row["agent_id"]) != agentID {
			continue
		}
		cursor := RoomPublicCursor{
			RoomID:              stringFromAny(row["room_id"]),
			ConversationID:      stringFromAny(row["conversation_id"]),
			AgentID:             stringFromAny(row["agent_id"]),
			RoundID:             stringFromAny(row["round_id"]),
			LastPublicMessageID: stringFromAny(row["last_public_message_id"]),
			LastPublicTimestamp: messageTimestamp(protocol.Message(row)),
			Timestamp:           messageTimestamp(protocol.Message(row)),
		}
		if value := protocol.Int64FromAny(row["last_public_timestamp"]); value > 0 {
			cursor.LastPublicTimestamp = value
		}
		if !found || cursor.Timestamp >= latest.Timestamp {
			latest = cursor
			found = true
		}
	}
	return latest, found, nil
}

// HasRoundMarker reports whether the session already persisted a round marker
// with this exact round ID. Queue recovery uses it to consume a surviving
// dispatch claim whose round was accepted before the claim could be removed.
func (s *AgentHistoryStore) HasRoundMarker(workspacePath string, sessionKey string, roundID string) (bool, error) {
	state, err := s.readOverlayHistoryState(workspacePath, sessionKey)
	if err != nil {
		return false, err
	}
	for _, marker := range state.RoundMarkers {
		if marker.RoundID == roundID {
			return true, nil
		}
	}
	return false, nil
}

func (s *AgentHistoryStore) readOverlayHistoryState(
	workspacePath string,
	sessionKey string,
) (overlayHistoryState, error) {
	return s.readOverlayHistoryStateContext(context.Background(), workspacePath, sessionKey)
}

func (s *AgentHistoryStore) readOverlayHistoryStateContext(
	ctx context.Context,
	workspacePath string,
	sessionKey string,
) (overlayHistoryState, error) {
	var state overlayHistoryState
	err := s.replaySessionOverlay(workspacePath, sessionKey, func(entry *overlayReplayEntry, file *os.File) error {
		var err error
		state, err = entry.history.read(ctx, file)
		return err
	})
	if errors.Is(err, os.ErrNotExist) {
		return overlayHistoryState{
			MessageRows:  []protocol.Message{},
			RoundMarkers: []transcriptRoundMarker{},
		}, nil
	}
	return state, err
}

func overlayHistoryStateFromRows(rows []map[string]any) overlayHistoryState {
	messageRows := make([]protocol.Message, 0, len(rows))
	roundMarkers := make([]transcriptRoundMarker, 0)
	for _, row := range rows {
		switch stringFromAny(row[overlayKindField]) {
		case overlayKindRoundMarker:
			roundMarkers = append(roundMarkers, roundMarkerFromOverlayRow(row))
			continue
		}
		if isSessionOverlayControlRow(row) {
			continue
		}
		messageRows = append(messageRows, protocol.Message(row))
	}
	return overlayHistoryState{
		MessageRows:  messageRows,
		RoundMarkers: roundMarkers,
	}
}

// roundMarkerFromOverlayRow 把一行 round marker overlay 解码成 marker；读取与写时投影共用。
func roundMarkerFromOverlayRow(row map[string]any) transcriptRoundMarker {
	return transcriptRoundMarker{
		RoundID:         stringFromAny(row["round_id"]),
		SourceRoundID:   stringFromAny(row["source_round_id"]),
		UserMessageID:   stringFromAny(row["user_message_id"]),
		AgentRoundID:    stringFromAny(row["agent_round_id"]),
		ClientMessageID: stringFromAny(row["client_message_id"]),
		InputSeq:        protocol.Int64FromAny(row[protocol.InputSeqField]),
		Content:         stringFromAny(row["content"]),
		Attachments:     protocol.ChatAttachmentsFromAny(row["attachments"]),
		Timestamp:       messageTimestamp(protocol.Message(row)),
		DeliveryPolicy:  stringFromAny(row["delivery_policy"]),
		HiddenFromUser:  boolValueAny(row["hidden_from_user"]),
		Synthetic:       boolValueAny(row["is_synthetic"]),
		ControlOnly:     boolValueAny(row["control_only"]),
		Purpose:         stringFromAny(row["purpose"]),
		Metadata:        stringMapFromAny(row["metadata"]),
	}
}

func isSessionOverlayControlRow(row map[string]any) bool {
	switch stringFromAny(row[overlayKindField]) {
	case "history_rewrite", overlayKindRoomPublicCursor, "room_context_checkpoint":
		return true
	default:
		return false
	}
}

// RecordReplyPreview 只在 transcript/overlay 的 durable 消息已落盘后调用。
func (s *AgentHistoryStore) RecordReplyPreview(sessionKey string, message protocol.Message) {
	if s.replyPreviews == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	parsed := protocol.ParseSessionKey(sessionKey)
	if err := s.replyPreviews.RecordReplyPreview(ctx, s.ownerUserID, parsed.Ref, sessionKey, false, message); err != nil {
		logx.FromContext(ctx).Warn("DM 摘要写入失败", "session_key", sessionKey, "err", err)
	}
}

// InvalidateReplyPreview 在编辑历史前失效摘要，失败时阻止继续改写。
func (s *AgentHistoryStore) InvalidateReplyPreview(ctx context.Context, sessionKey string) error {
	return s.replyPreviews.InvalidateReplyPreview(ctx, s.ownerUserID, sessionKey)
}
