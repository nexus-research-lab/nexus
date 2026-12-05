// INPUT: owner/source-scoped WorkGraph Draft、不可变完整草图版本与 revision CAS。
// OUTPUT: 同一快照内的 Draft/版本、写入事务内的精确回执、可续期 lease、编辑 Session 绑定和保存状态。
// POS: 临时草图生命周期的关系数据库真相源；命名 WorkGraph aggregate 仍由 repository.go 持久化。
package workgraphworkflow

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/protocol"
	"github.com/nexus-research-lab/nexus/internal/storage"
)

// CreateDraft 原子写入新 Draft 及 revision 1。
func (r *Repository) CreateDraft(ctx context.Context, draft protocol.WorkGraphWorkflowDraft) (*protocol.WorkGraphWorkflowDraft, error) {
	if len(draft.Versions) != 1 || draft.Versions[0].Revision != 1 {
		return nil, errors.New("new WorkGraph Draft requires revision 1")
	}
	payload, err := marshalJSON(draft.Versions[0].Preview)
	if err != nil {
		return nil, err
	}
	return r.mutateDraft(ctx, draft.OwnerUserID, draft.PreviewID, func(tx *sql.Tx) error {
		if err := storage.ExecOnly(ctx, tx, r.dialect, `
INSERT INTO workgraph_workflow_drafts (
    preview_id, owner_user_id, source_execution_id, source_session_key,
    source_agent_id, source_conversation_id, output_language,
    head_revision, selected_revision, editor_id, editor_agent_id,
    editor_session_key, editor_display_after_unix_milli,
    save_scheduled, saved_workflow_id, saved_revision, expires_at, created_at, updated_at, origin_workflow_id
) VALUES (`+storage.Placeholders(20)+`)`,
			draft.PreviewID, draft.OwnerUserID, draft.SourceExecutionID, draft.SourceSessionKey,
			draft.SourceAgentID, draft.SourceConversationID, draft.OutputLanguage,
			draft.HeadRevision, draft.SelectedRevision, draft.EditorID, draft.EditorAgentID,
			draft.EditorSessionKey, draft.EditorDisplayAfter, draft.SaveScheduled,
			draft.SavedWorkflowID, draft.SavedRevision, r.timestamp(draft.ExpiresAt), r.timestamp(draft.CreatedAt), r.timestamp(draft.UpdatedAt),
			draft.OriginWorkflowID,
		); err != nil {
			return err
		}
		return r.insertDraftVersion(ctx, tx, draft.PreviewID, 1, payload, draft.Versions[0].CreatedAt)
	})
}

func (r *Repository) insertDraftVersion(ctx context.Context, tx *sql.Tx, previewID string, revision int64, payload string, createdAt time.Time) error {
	return storage.ExecOnly(ctx, tx, r.dialect, `
INSERT INTO workgraph_workflow_draft_versions (preview_id, revision, preview_json, created_at)
VALUES (?, ?, `+r.dialect.JSONPlaceholder()+`, ?)`,
		previewID, revision, payload, r.timestamp(createdAt),
	)
}

// GetDraftByID 按 owner + preview_id 读取 Draft 和全部不可变版本。
func (r *Repository) GetDraftByID(ctx context.Context, ownerUserID, previewID string) (*protocol.WorkGraphWorkflowDraft, error) {
	return r.readDraft(ctx, `WHERE owner_user_id = ? AND preview_id = ?`, strings.TrimSpace(ownerUserID), strings.TrimSpace(previewID))
}

// GetDraftBySource 保证同一 owner/session/execution 只需提取一次。
func (r *Repository) GetDraftBySource(ctx context.Context, ownerUserID, sourceSessionKey, sourceExecutionID string) (*protocol.WorkGraphWorkflowDraft, error) {
	return r.readDraft(ctx, `WHERE owner_user_id = ? AND source_session_key = ? AND source_execution_id = ? AND origin_workflow_id = ''`,
		strings.TrimSpace(ownerUserID), strings.TrimSpace(sourceSessionKey), strings.TrimSpace(sourceExecutionID))
}

// GetDraftByEditorSession 恢复隐藏编辑 Session 的 round-scoped policy。
func (r *Repository) GetDraftByEditorSession(ctx context.Context, ownerUserID, editorSessionKey string) (*protocol.WorkGraphWorkflowDraft, error) {
	return r.readDraft(ctx, `WHERE owner_user_id = ? AND editor_session_key = ?`, strings.TrimSpace(ownerUserID), strings.TrimSpace(editorSessionKey))
}

// GetDraftBySavedWorkflowID 从能力目录恢复命名图关联的 Draft。
func (r *Repository) GetDraftBySavedWorkflowID(ctx context.Context, ownerUserID, workflowID string) (*protocol.WorkGraphWorkflowDraft, error) {
	return r.readDraft(ctx, `WHERE owner_user_id = ? AND saved_workflow_id = ?`, strings.TrimSpace(ownerUserID), strings.TrimSpace(workflowID))
}

// GetDraftByEditorID 让打开中的编辑器在重启或另一窗口修改后读取数据库当前版本。
func (r *Repository) GetDraftByEditorID(ctx context.Context, ownerUserID, editorID string) (*protocol.WorkGraphWorkflowDraft, error) {
	return r.readDraft(ctx, `WHERE owner_user_id = ? AND editor_id = ?`, strings.TrimSpace(ownerUserID), strings.TrimSpace(editorID))
}

// readDraft keeps the mutable head and its immutable versions in one snapshot.
func (r *Repository) readDraft(ctx context.Context, where string, args ...any) (*protocol.WorkGraphWorkflowDraft, error) {
	return storage.WithTxOptionsValue(ctx, r.db, &sql.TxOptions{ReadOnly: true, Isolation: sql.LevelRepeatableRead}, func(tx *sql.Tx) (*protocol.WorkGraphWorkflowDraft, error) {
		return r.getDraft(ctx, tx, where, args...)
	})
}

func (r *Repository) getDraft(ctx context.Context, tx *sql.Tx, where string, args ...any) (*protocol.WorkGraphWorkflowDraft, error) {
	draft, err := storage.QueryOne(ctx, tx, r.dialect, r.draftSelect()+"\n"+where, scanDraft, args...)
	if err != nil || draft == nil {
		return nil, err
	}
	if err = r.loadDraftVersions(ctx, tx, draft); err != nil {
		return nil, err
	}
	return draft, nil
}

// mutateDraft 在写锁内执行变更并在提交前读回一致回执，避免并发写入篡改返回快照。
func (r *Repository) mutateDraft(ctx context.Context, owner, preview string, fn func(*sql.Tx) error) (*protocol.WorkGraphWorkflowDraft, error) {
	return storage.WithTxValue(ctx, r.db, func(tx *sql.Tx) (*protocol.WorkGraphWorkflowDraft, error) {
		if err := fn(tx); err != nil {
			return nil, err
		}
		return r.getDraft(ctx, tx, `WHERE owner_user_id = ? AND preview_id = ?`, owner, preview)
	})
}

// ListDrafts 返回 exact source Session 下的 Draft 目录。
func (r *Repository) ListDrafts(ctx context.Context, ownerUserID, sourceSessionKey string) ([]protocol.WorkGraphWorkflowDraft, error) {
	return storage.WithTxOptionsValue(ctx, r.db, &sql.TxOptions{ReadOnly: true, Isolation: sql.LevelRepeatableRead}, func(tx *sql.Tx) ([]protocol.WorkGraphWorkflowDraft, error) {
		items, err := storage.QueryAll(ctx, tx, r.dialect, r.draftSelect()+`
WHERE owner_user_id = ? AND source_session_key = ?
ORDER BY updated_at DESC, preview_id ASC`, scanDraft, strings.TrimSpace(ownerUserID), strings.TrimSpace(sourceSessionKey))
		if err != nil {
			return nil, err
		}
		for index := range items {
			if err = r.loadDraftVersions(ctx, tx, &items[index]); err != nil {
				return nil, err
			}
		}
		return items, nil
	})
}

// AppendDraftVersion 以 head revision CAS 追加不可变版本并选中它。
func (r *Repository) AppendDraftVersion(
	ctx context.Context,
	ownerUserID, previewID string,
	expectedHeadRevision int64,
	preview protocol.WorkGraphWorkflowPreview,
	createdAt, expiresAt time.Time,
) (*protocol.WorkGraphWorkflowDraft, error) {
	ownerUserID = strings.TrimSpace(ownerUserID)
	previewID = strings.TrimSpace(previewID)
	nextRevision := expectedHeadRevision + 1
	payload, err := marshalJSON(preview)
	if err != nil {
		return nil, err
	}
	return r.mutateDraft(ctx, ownerUserID, previewID, func(tx *sql.Tx) error {
		affected, err := storage.ExecAffected(ctx, tx, r.dialect, `
UPDATE workgraph_workflow_drafts
SET head_revision = ?, selected_revision = ?, expires_at = ?, updated_at = ?
WHERE owner_user_id = ? AND preview_id = ? AND head_revision = ? AND save_scheduled = ?`,
			nextRevision, nextRevision, r.timestamp(expiresAt), r.timestamp(createdAt),
			ownerUserID, previewID, expectedHeadRevision, false,
		)
		if err != nil {
			return err
		}
		if affected != 1 {
			return errors.New("WorkGraph Draft revision changed")
		}
		return r.insertDraftVersion(ctx, tx, previewID, nextRevision, payload, createdAt)
	})
}

// SelectDraftVersion 只改变当前选择，不重写或复制既有版本。
func (r *Repository) SelectDraftVersion(
	ctx context.Context,
	ownerUserID, previewID string,
	expectedHeadRevision, selectedRevision int64,
	updatedAt time.Time,
) (*protocol.WorkGraphWorkflowDraft, error) {
	ownerUserID = strings.TrimSpace(ownerUserID)
	previewID = strings.TrimSpace(previewID)
	return r.mutateDraft(ctx, ownerUserID, previewID, func(tx *sql.Tx) error {
		var exists int
		err := tx.QueryRowContext(ctx,
			r.dialect.Rebind(`SELECT 1 FROM workgraph_workflow_draft_versions WHERE preview_id = ? AND revision = ?`),
			previewID, selectedRevision,
		).Scan(&exists)
		if errors.Is(err, sql.ErrNoRows) {
			return errors.New("WorkGraph Draft version not found")
		}
		if err != nil {
			return err
		}
		affected, err := storage.ExecAffected(ctx, tx, r.dialect, `
UPDATE workgraph_workflow_drafts
SET selected_revision = ?, updated_at = ?
WHERE owner_user_id = ? AND preview_id = ? AND head_revision = ? AND save_scheduled = ?`,
			selectedRevision, r.timestamp(updatedAt), ownerUserID, previewID, expectedHeadRevision, false,
		)
		if err != nil {
			return err
		}
		if affected != 1 {
			return errors.New("WorkGraph Draft revision changed")
		}
		return nil
	})
}

// BindDraftEditor 持久化隐藏编辑 Session，使关闭页面或宿主重启后仍能恢复同一对话。
func (r *Repository) BindDraftEditor(
	ctx context.Context,
	ownerUserID, previewID, editorID, editorAgentID, editorSessionKey string,
	displayAfterUnixMilli int64,
	updatedAt time.Time,
) (*protocol.WorkGraphWorkflowDraft, error) {
	ownerUserID = strings.TrimSpace(ownerUserID)
	previewID = strings.TrimSpace(previewID)
	return r.mutateDraft(ctx, ownerUserID, previewID, func(tx *sql.Tx) error {
		return storage.ExecOnly(ctx, tx, r.dialect, `
UPDATE workgraph_workflow_drafts
SET editor_id = ?, editor_agent_id = ?, editor_session_key = ?, editor_display_after_unix_milli = ?, updated_at = ?
WHERE owner_user_id = ? AND preview_id = ? AND (editor_id IS NULL OR editor_id = '')`,
			strings.TrimSpace(editorID), strings.TrimSpace(editorAgentID), strings.TrimSpace(editorSessionKey),
			displayAfterUnixMilli, r.timestamp(updatedAt), ownerUserID, previewID,
		)
	})
}

// ClearDraftEditor revokes only the exact editor that was explicitly discarded.
func (r *Repository) ClearDraftEditor(ctx context.Context, owner, preview, editor string) error {
	return storage.ExecOnly(ctx, r.db, r.dialect, `UPDATE workgraph_workflow_drafts
SET editor_id = '', editor_agent_id = '', editor_session_key = '', editor_display_after_unix_milli = 0
WHERE owner_user_id = ? AND preview_id = ? AND editor_id = ?`, owner, preview, editor)
}

// RenewDraftLease keeps a durable Draft reopenable while it remains in active use.
func (r *Repository) RenewDraftLease(ctx context.Context, ownerUserID, previewID string, expiresAt, updatedAt time.Time) error {
	affected, err := storage.ExecAffected(ctx, r.db, r.dialect, `
UPDATE workgraph_workflow_drafts SET expires_at = ?, updated_at = ?
WHERE owner_user_id = ? AND preview_id = ?`,
		r.timestamp(expiresAt), r.timestamp(updatedAt), strings.TrimSpace(ownerUserID), strings.TrimSpace(previewID),
	)
	if err != nil {
		return err
	}
	if affected != 1 {
		return errors.New("WorkGraph Draft not found")
	}
	return nil
}

// SetDraftSaveState 记录后台保存 claim 或最终命名图结果。
func (r *Repository) SetDraftSaveState(
	ctx context.Context,
	ownerUserID, previewID string,
	scheduled bool,
	savedWorkflowID string,
	savedRevision int64,
	updatedAt time.Time,
) error {
	return storage.ExecOnly(ctx, r.db, r.dialect, `
UPDATE workgraph_workflow_drafts
SET save_scheduled = ?, saved_workflow_id = ?, saved_revision = ?, updated_at = ?
WHERE owner_user_id = ? AND preview_id = ?`,
		scheduled, strings.TrimSpace(savedWorkflowID), savedRevision, r.timestamp(updatedAt),
		strings.TrimSpace(ownerUserID), strings.TrimSpace(previewID),
	)
}

func (r *Repository) loadDraftVersions(ctx context.Context, tx *sql.Tx, draft *protocol.WorkGraphWorkflowDraft) error {
	if draft == nil {
		return nil
	}
	versions, err := storage.QueryAll(ctx, tx, r.dialect, `
SELECT revision, `+r.dialect.JSONText("preview_json")+`, created_at
FROM workgraph_workflow_draft_versions
WHERE preview_id = ?
ORDER BY revision ASC`, func(row storage.RowScanner) (protocol.WorkGraphWorkflowPreviewVersion, error) {
		var version protocol.WorkGraphWorkflowPreviewVersion
		var payload string
		if err := row.Scan(&version.Revision, &payload, &version.CreatedAt); err != nil {
			return protocol.WorkGraphWorkflowPreviewVersion{}, err
		}
		if err := unmarshalJSON(payload, &version.Preview); err != nil {
			return protocol.WorkGraphWorkflowPreviewVersion{}, err
		}
		version.CreatedAt = version.CreatedAt.UTC()
		return version, nil
	}, draft.PreviewID)
	if err != nil {
		return err
	}
	draft.Versions = versions
	for _, version := range versions {
		if version.Revision == draft.SelectedRevision {
			draft.Preview = version.Preview
		}
	}
	if draft.Preview.PreviewID == "" {
		return fmt.Errorf("WorkGraph Draft %s selected version is missing", draft.PreviewID)
	}
	draft.Preview.HeadRevision = draft.HeadRevision
	draft.Preview.SelectedRevision = draft.SelectedRevision
	return nil
}

func (r *Repository) draftSelect() string {
	return `SELECT preview_id, owner_user_id, source_execution_id, source_session_key,
       source_agent_id, source_conversation_id, output_language,
       head_revision, selected_revision, editor_id, editor_agent_id,
       editor_session_key, editor_display_after_unix_milli,
       save_scheduled, saved_workflow_id, saved_revision, expires_at, created_at, updated_at, origin_workflow_id
FROM workgraph_workflow_drafts`
}

func scanDraft(scanner storage.RowScanner) (protocol.WorkGraphWorkflowDraft, error) {
	var draft protocol.WorkGraphWorkflowDraft
	if err := scanner.Scan(
		&draft.PreviewID, &draft.OwnerUserID, &draft.SourceExecutionID, &draft.SourceSessionKey,
		&draft.SourceAgentID, &draft.SourceConversationID, &draft.OutputLanguage,
		&draft.HeadRevision, &draft.SelectedRevision, &draft.EditorID, &draft.EditorAgentID,
		&draft.EditorSessionKey, &draft.EditorDisplayAfter, &draft.SaveScheduled,
		&draft.SavedWorkflowID, &draft.SavedRevision, &draft.ExpiresAt,
		&draft.CreatedAt, &draft.UpdatedAt, &draft.OriginWorkflowID,
	); err != nil {
		return protocol.WorkGraphWorkflowDraft{}, err
	}
	draft.ExpiresAt = draft.ExpiresAt.UTC()
	draft.CreatedAt = draft.CreatedAt.UTC()
	draft.UpdatedAt = draft.UpdatedAt.UTC()
	return draft, nil
}
