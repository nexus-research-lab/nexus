// INPUT: Room inline overlay、成员 transcript 引用与 Agent 执行身份。
// OUTPUT: 保留 root/agent round、parent 关系与 host-owned public handoff reply 因果的 Room 共享历史。
// POS: Room 公区历史在 JSONL overlay 与成员 transcript 之间的持久化边界。
package workspace

import (
	"context"
	"errors"
	"os"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/infra/logx"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	"github.com/nexus-research-lab/nexus/internal/storage/roomrepo"
)

const overlayKindTranscriptRef = "transcript_ref"

// RoomTranscriptReference 是删除 Room 产物所需的稳定 transcript 引用。
type RoomTranscriptReference struct {
	AgentID           string `json:"agent_id"`
	ConversationID    string `json:"conversation_id"`
	PrivateSessionKey string `json:"private_session_key"`
	SessionID         string `json:"session_id"`
	WorkspacePath     string `json:"workspace_path"`
}

// RoomHistoryStore 负责 Room 共享历史读写。
// 共享层只保存两类数据：
// 1. Room 自己的 inline overlay（用户消息、synthetic result 等）。
// 2. 指向成员 transcript 的引用行，真正正文从 transcript 投影恢复。
type RoomHistoryStore struct {
	replyPreviews *roomrepo.SQLRepository
	paths         *Store
	files         *SessionFileStore
	agentHistory  *AgentHistoryStore
	history       *conversationHistoryStore
}

// NewRoomHistoryStore 创建 Room 共享历史门面。
func NewRoomHistoryStore(root string) *RoomHistoryStore {
	paths := New(root)
	agentHistory := NewAgentHistoryStore(root)
	return &RoomHistoryStore{
		paths:        paths,
		files:        newSessionFileStore(paths),
		agentHistory: agentHistory,
		history:      agentHistory.history,
	}
}

// AppendInlineMessage 追加一条 Room inline overlay。
func (s *RoomHistoryStore) AppendInlineMessage(
	ownerUserID string,
	conversationID string,
	message protocol.Message,
) error {
	message = protocol.Clone(message)
	message["conversation_id"] = strings.TrimSpace(conversationID)
	if err := s.appendRoomLedgerRow(ownerUserID, conversationID, message, message); err != nil {
		return err
	}
	s.recordReplyPreview(ownerUserID, conversationID, message)
	return nil
}

// AppendTranscriptReference 追加一条 transcript 引用。
// 当引用条件不完整时，退回成 inline overlay，避免共享历史丢数据。
func (s *RoomHistoryStore) AppendTranscriptReference(
	ownerUserID string,
	conversationID string,
	workspacePath string,
	privateSessionKey string,
	message protocol.Message,
) error {
	row := buildRoomTranscriptReference(message, workspacePath, privateSessionKey)
	if row == nil || !s.paths.workspacePathIsConfinedForOwner(ownerUserID, workspacePath) {
		return s.AppendInlineMessage(ownerUserID, conversationID, message)
	}
	row["conversation_id"] = strings.TrimSpace(conversationID)
	// 写时投影存解析后的消息：与 canonical 解析 transcript_ref 时一样，以引用行上的身份字段为准。
	projected := protocol.Clone(message)
	overrideRoomTranscriptFields(projected, protocol.Message(row))
	projected["conversation_id"] = strings.TrimSpace(conversationID)
	if err := s.appendRoomLedgerRow(ownerUserID, conversationID, row, projected); err != nil {
		return err
	}
	s.recordReplyPreview(ownerUserID, conversationID, message)
	return nil
}

// ReadMessages 读取 Room 共享历史。
func (s *RoomHistoryStore) ReadMessages(
	ownerUserID string,
	conversationID string,
	activeRoundIDs []string,
) ([]protocol.Message, error) {
	rows, err := s.readResolvedRows(ownerUserID, conversationID)
	if err != nil {
		return nil, err
	}
	return normalizeHistoryRows(rows, normalizeActiveRoundIDs(activeRoundIDs)), nil
}

// ListTranscriptReferences 在共享 overlay 删除前抽取所有历史 transcript 引用。
func (s *RoomHistoryStore) ListTranscriptReferences(
	ownerUserID string,
	conversationID string,
) ([]RoomTranscriptReference, error) {
	ownerUserID = strings.TrimSpace(ownerUserID)
	conversationID = strings.TrimSpace(conversationID)
	rows, err := s.files.readRoomJSONL(
		ownerUserID,
		s.paths.RoomConversationOverlayPath(ownerUserID, conversationID),
	)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	seen := make(map[string]struct{})
	result := make([]RoomTranscriptReference, 0)
	for _, row := range rows {
		if stringFromAny(row[overlayKindField]) != overlayKindTranscriptRef {
			continue
		}
		item := RoomTranscriptReference{
			AgentID:           stringFromAny(row["agent_id"]),
			ConversationID:    conversationID,
			PrivateSessionKey: stringFromAny(row["private_session_key"]),
			SessionID:         strings.ToLower(stringFromAny(row["session_id"])),
			WorkspacePath:     stringFromAny(row["workspace_path"]),
		}
		if item.AgentID == "" || item.PrivateSessionKey == "" ||
			!IsTranscriptSessionID(item.SessionID) ||
			!s.paths.workspacePathIsConfinedForOwner(ownerUserID, item.WorkspacePath) {
			continue
		}
		key := strings.Join([]string{
			item.AgentID,
			item.PrivateSessionKey,
			item.SessionID,
			item.WorkspacePath,
		}, "\x00")
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		result = append(result, item)
	}
	return result, nil
}

// ReadMessagesPageContext 按 root round 分页读取 Room 历史；会话未就绪时同步整会话回填。
func (s *RoomHistoryStore) ReadMessagesPageContext(
	ctx context.Context,
	ownerUserID string,
	conversationID string,
	activeRoundIDs []string,
	query HistoryPageQuery,
) (protocol.MessagePage, error) {
	request := historyPageIndexRequest{
		Limit:                query.Limit,
		BeforeRoundID:        query.BeforeRoundID,
		BeforeRoundTimestamp: query.BeforeRoundTimestamp,
		AroundRoundID:        query.AroundRoundID,
		AroundLimit:          query.AroundLimit,
		CollapseRoomRounds:   true,
		ActiveRoundIDs:       activeRoundIDs,
	}
	return readThroughConversationHistory(ctx, "room:"+conversationID,
		s.roomConversationHistoryReadiness(ctx, ownerUserID, conversationID),
		func(scope conversationHistoryScope, identity string) (protocol.MessagePage, bool, error) {
			return s.history.readPage(ctx, scope, identity, request)
		},
		func() (protocol.MessagePage, error) {
			return s.readCanonicalHistoryPage(ctx, ownerUserID, conversationID, request)
		},
	)
}

// ReadTaskMessagesContext 读取 Room 公区里含 subagent 任务事件的轮次，语义同 AgentHistoryStore.ReadTaskMessagesContext。
func (s *RoomHistoryStore) ReadTaskMessagesContext(
	ctx context.Context,
	ownerUserID string,
	conversationID string,
	activeRoundIDs []string,
) ([]protocol.Message, error) {
	return readThroughConversationHistory(ctx, "room:"+conversationID,
		s.roomConversationHistoryReadiness(ctx, ownerUserID, conversationID),
		func(scope conversationHistoryScope, identity string) ([]protocol.Message, bool, error) {
			return s.history.readTaskRounds(ctx, scope, identity, activeRoundIDs)
		},
		func() ([]protocol.Message, error) {
			rows, err := s.readResolvedRowsContext(ctx, ownerUserID, conversationID)
			if err != nil {
				return nil, err
			}
			return normalizeHistoryRows(rows, normalizeActiveRoundIDs(activeRoundIDs)), nil
		},
	)
}

// readCanonicalHistoryPage 是表不可用时的兜底分页：按 canonical 解析整段公区历史后切页，页面不带 detail 引用。
// 交错轮次在这里按 canonical 的相邻分组切页（见 TestHistoryPageKeepsInterleavedRoundsWhole）。
func (s *RoomHistoryStore) readCanonicalHistoryPage(
	ctx context.Context,
	ownerUserID string,
	conversationID string,
	request historyPageIndexRequest,
) (protocol.MessagePage, error) {
	rows, err := s.readResolvedRowsContext(ctx, ownerUserID, conversationID)
	if err != nil {
		return protocol.MessagePage{}, err
	}
	groups, err := buildHistoryPageIndexedGroups(ctx, rows, true)
	if err != nil {
		return protocol.MessagePage{}, err
	}
	return paginateHistoryPageIndexedGroups(groups, request), nil
}

func (s *RoomHistoryStore) readResolvedRows(ownerUserID string, conversationID string) ([]protocol.Message, error) {
	return s.readResolvedRowsContext(context.Background(), ownerUserID, conversationID)
}

func (s *RoomHistoryStore) readResolvedRowsContext(
	ctx context.Context,
	ownerUserID string,
	conversationID string,
) ([]protocol.Message, error) {
	rows, err := readRoomJSONLWithContext(
		ctx,
		s.files,
		ownerUserID,
		s.paths.RoomConversationOverlayPath(ownerUserID, conversationID),
	)
	if errors.Is(err, os.ErrNotExist) {
		return []protocol.Message{}, nil
	}
	if err != nil {
		return nil, err
	}
	return s.resolveRoomHistoryRowsContext(ctx, ownerUserID, conversationID, rows)
}

func (s *RoomHistoryStore) resolveRoomHistoryRowsContext(
	ctx context.Context,
	ownerUserID string,
	conversationID string,
	rows []map[string]any,
) ([]protocol.Message, error) {
	return s.resolveRoomHistoryRowsWithCache(ctx, ownerUserID, conversationID, rows, newRoomTranscriptIndexCache())
}

// roomTranscriptProjection 是一次读取里某个成员 transcript 的投影。
type roomTranscriptProjection struct {
	// Messages 按 message_id 索引。
	Messages map[string]protocol.Message
}

// roomTranscriptIndexCache 以 transcript ref 身份缓存成员 transcript 投影，
// 让一次读取里同一成员的多条引用只读一次 transcript。
type roomTranscriptIndexCache struct {
	members map[string]*roomTranscriptProjection
}

func newRoomTranscriptIndexCache() roomTranscriptIndexCache {
	return roomTranscriptIndexCache{members: make(map[string]*roomTranscriptProjection)}
}

// 校验只在这次遍历的 owner 范围内复用；实际文件仍由固定根句柄打开。
type roomWorkspaceChecks map[string]bool

func (checked roomWorkspaceChecks) allows(paths *Store, owner, workspace string) bool {
	allowed, ok := checked[workspace]
	if !ok {
		allowed = paths.workspacePathIsConfinedForOwner(owner, workspace)
		checked[workspace] = allowed
	}
	return allowed
}

func (s *RoomHistoryStore) resolveRoomHistoryRowsWithCache(
	ctx context.Context,
	ownerUserID string,
	conversationID string,
	rows []map[string]any,
	cache roomTranscriptIndexCache,
) ([]protocol.Message, error) {
	checked := roomWorkspaceChecks{}
	resolved := make([]protocol.Message, 0, len(rows))
	for _, row := range rows {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if stringFromAny(row[overlayKindField]) != overlayKindTranscriptRef {
			message := protocol.Message(row)
			message["conversation_id"] = strings.TrimSpace(conversationID)
			resolved = append(resolved, message)
			continue
		}
		messageValue, ok, resolveErr := s.resolveTranscriptReferenceContext(
			ctx,
			ownerUserID,
			protocol.Message(row),
			cache, checked,
		)
		if resolveErr != nil {
			return nil, resolveErr
		}
		if ok {
			messageValue["conversation_id"] = strings.TrimSpace(conversationID)
			resolved = append(resolved, messageValue)
		}
	}
	return resolved, nil
}

func (s *RoomHistoryStore) resolveTranscriptReferenceContext(
	ctx context.Context,
	ownerUserID string,
	row protocol.Message,
	cache roomTranscriptIndexCache,
	checked roomWorkspaceChecks,
) (protocol.Message, bool, error) {
	ref, ok := roomTranscriptRefFromRow(row)
	if !ok || !checked.allows(s.paths, ownerUserID, ref.WorkspacePath) {
		return nil, false, nil
	}
	projection, err := s.loadRoomTranscriptIndex(ctx, ownerUserID, ref, cache)
	if err != nil {
		return nil, false, err
	}
	transcriptMessage, ok := projection.Messages[ref.MessageID]
	if !ok {
		return nil, false, nil
	}

	resolved := protocol.Clone(transcriptMessage)
	overrideRoomTranscriptFields(resolved, row)
	return resolved, true, nil
}

// roomTranscriptRef 是 ledger transcript_ref 行解析所需的完整身份。
type roomTranscriptRef struct {
	WorkspacePath     string
	PrivateSessionKey string
	AgentID           string
	SessionID         string
	MessageID         string
}

func roomTranscriptRefFromRow(row protocol.Message) (roomTranscriptRef, bool) {
	ref := roomTranscriptRef{
		WorkspacePath:     stringFromAny(row["workspace_path"]),
		PrivateSessionKey: stringFromAny(row["private_session_key"]),
		AgentID:           stringFromAny(row["agent_id"]),
		SessionID:         stringFromAny(row["session_id"]),
		MessageID:         stringFromAny(row["message_id"]),
	}
	if ref.WorkspacePath == "" || ref.PrivateSessionKey == "" || ref.AgentID == "" ||
		ref.SessionID == "" || ref.MessageID == "" {
		return roomTranscriptRef{}, false
	}
	return ref, true
}

func (ref roomTranscriptRef) cacheKey() string {
	return buildRoomTranscriptCacheKey(ref.WorkspacePath, ref.PrivateSessionKey, ref.AgentID, ref.SessionID)
}

func (s *RoomHistoryStore) loadRoomTranscriptIndex(
	ctx context.Context,
	ownerUserID string,
	ref roomTranscriptRef,
	cache roomTranscriptIndexCache,
) (*roomTranscriptProjection, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	cacheKey := ref.cacheKey()
	if projection, exists := cache.members[cacheKey]; exists {
		return projection, nil
	}
	ownerHistory := s.agentHistory.ForOwner(ownerUserID)
	overlayState, err := ownerHistory.readOverlayHistoryStateContext(
		ctx,
		ref.WorkspacePath,
		ref.PrivateSessionKey,
	)
	if err != nil {
		return nil, err
	}
	transcriptRows, err := ownerHistory.readTranscriptProjectionContext(
		ctx,
		ref.WorkspacePath,
		ref.PrivateSessionKey,
		ref.AgentID,
		ref.SessionID,
		overlayState.RoundMarkers,
		"",
	)
	if errors.Is(err, os.ErrNotExist) {
		cache.members[cacheKey] = &roomTranscriptProjection{Messages: map[string]protocol.Message{}}
		return cache.members[cacheKey], nil
	}
	if err != nil {
		return nil, err
	}
	cache.members[cacheKey] = &roomTranscriptProjection{Messages: indexRoomTranscriptMessages(transcriptRows)}
	return cache.members[cacheKey], nil
}

func buildRoomTranscriptReference(
	message protocol.Message,
	workspacePath string,
	privateSessionKey string,
) map[string]any {
	if protocol.MessageRole(message) != "assistant" {
		return nil
	}
	workspacePath = strings.TrimSpace(workspacePath)
	privateSessionKey = strings.TrimSpace(privateSessionKey)
	sessionID := stringFromAny(message["session_id"])
	messageID := stringFromAny(message["message_id"])
	if sessionID == "" || messageID == "" || workspacePath == "" || privateSessionKey == "" {
		return nil
	}

	row := map[string]any{
		overlayKindField:      overlayKindTranscriptRef,
		"message_id":          messageID,
		"conversation_id":     stringFromAny(message["conversation_id"]),
		"agent_id":            stringFromAny(message["agent_id"]),
		"round_id":            stringFromAny(message["round_id"]),
		"session_id":          sessionID,
		"timestamp":           messageTimestamp(message),
		"workspace_path":      workspacePath,
		"private_session_key": privateSessionKey,
	}
	copyRoomTranscriptReferenceIdentity(row, message, "agent_round_id")
	copyRoomTranscriptReferenceIdentity(row, message, "parent_id")
	copyRoomTranscriptReferenceValue(row, message, "agent_mentions")
	copyRoomTranscriptReferenceValue(row, message, "handoff_reply")
	copyRoomTranscriptReferenceValue(row, message, "display_order")
	return row
}

func copyRoomTranscriptReferenceIdentity(target map[string]any, source protocol.Message, key string) {
	if value := stringFromAny(source[key]); value != "" {
		target[key] = value
	}
}

func copyRoomTranscriptReferenceValue(target map[string]any, source protocol.Message, key string) {
	if value, exists := source[key]; exists && value != nil {
		target[key] = value
	}
}

func buildRoomTranscriptCacheKey(
	workspacePath string,
	privateSessionKey string,
	agentID string,
	sessionID string,
) string {
	return strings.Join([]string{workspacePath, privateSessionKey, agentID, sessionID}, "\x00")
}

func indexRoomTranscriptMessages(rows []protocol.Message) map[string]protocol.Message {
	result := make(map[string]protocol.Message, len(rows))
	for _, row := range rows {
		messageID := stringFromAny(row["message_id"])
		if messageID == "" {
			continue
		}
		mergeRoomTranscriptMessage(result, messageID, row)
	}
	return result
}

func mergeRoomTranscriptMessage(result map[string]protocol.Message, id string, row protocol.Message) {
	next := protocol.Clone(row)
	if current, exists := result[id]; exists {
		next = mergeCompactedMessage(current, next)
	}
	result[id] = next
}

func overrideRoomTranscriptFields(target protocol.Message, source protocol.Message) {
	for _, key := range []string{
		"message_id",
		"conversation_id",
		"agent_id",
		"round_id",
		"agent_round_id",
		"parent_id",
	} {
		if value := stringFromAny(source[key]); value != "" {
			target[key] = value
		}
	}
	for _, key := range []string{"agent_mentions", "handoff_reply", "display_order"} {
		if value, exists := source[key]; exists && value != nil {
			target[key] = value
		}
	}
	if timestamp := messageTimestamp(source); timestamp > 0 {
		target["timestamp"] = timestamp
	}
	if sessionID := stringFromAny(source["session_id"]); sessionID != "" {
		target["session_id"] = sessionID
	}
}

// SetReplyPreviewRepository 注入当前宿主数据库的独立摘要投影。
func (s *RoomHistoryStore) SetReplyPreviewRepository(repository *roomrepo.SQLRepository) {
	s.replyPreviews = repository
}

func (s *RoomHistoryStore) recordReplyPreview(owner, conversation string, message protocol.Message) {
	if s.replyPreviews == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if err := s.replyPreviews.RecordReplyPreview(ctx, owner, conversation, protocol.BuildRoomSharedSessionKey(conversation), true, message); err != nil {
		logx.FromContext(ctx).Warn("Room 摘要写入失败", "conversation_id", conversation, "err", err)
	}
}
