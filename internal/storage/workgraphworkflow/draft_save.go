// INPUT: exact owner/source Draft revision、已确认元信息与命名图的预期版本。
// OUTPUT: 同事务提交的完整命名图、不可变元信息版本与 Draft 保存标记。
// POS: UI 直接保存与模型保存共用的 CAS 边界，拒绝迟到保存覆盖新版本。
package workgraphworkflow

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"github.com/nexus-research-lab/nexus/internal/protocol"
	"github.com/nexus-research-lab/nexus/internal/storage"
)

// ErrRevisionConflict 表示草图或命名图已变化，本次事务未应用。
var ErrRevisionConflict = errors.New("WorkGraph revision changed")

// SaveDraft 原子提交已确认草图与其命名图；expectedWorkflowVersion 为零时创建。
func (r *Repository) SaveDraft(
	ctx context.Context,
	draft protocol.WorkGraphWorkflowDraft,
	preview protocol.WorkGraphWorkflowPreview,
	workflow protocol.WorkGraphWorkflow,
	expectedWorkflowVersion int64,
	savedAt time.Time,
) (*protocol.WorkGraphWorkflow, error) {
	if draft.OwnerUserID != workflow.OwnerUserID || draft.PreviewID != preview.PreviewID ||
		draft.SourceSessionKey != preview.SourceSessionKey || draft.SourceExecutionID != preview.SourceExecutionID ||
		(draft.SavedWorkflowID != "" && draft.SavedWorkflowID != workflow.ID) {
		return nil, ErrRevisionConflict
	}
	head, selected := draft.HeadRevision, draft.SelectedRevision
	metadataChanged := preview.SlashName != draft.Preview.SlashName ||
		preview.Title != draft.Preview.Title || preview.Description != draft.Preview.Description
	if metadataChanged {
		head++
		selected = head
	}
	if err := storage.WithTx(ctx, r.db, func(tx *sql.Tx) error {
		affected, err := storage.ExecAffected(ctx, tx, r.dialect, `
UPDATE workgraph_workflow_drafts
SET head_revision = ?, selected_revision = ?, save_scheduled = ?, saved_workflow_id = ?, saved_revision = ?, updated_at = ?
WHERE owner_user_id = ? AND preview_id = ?
  AND head_revision = ? AND selected_revision = ?
  AND saved_workflow_id = ? AND saved_revision = ?`,
			head, selected, false, workflow.ID, selected, r.timestamp(savedAt),
			draft.OwnerUserID, draft.PreviewID, draft.HeadRevision, draft.SelectedRevision,
			draft.SavedWorkflowID, draft.SavedRevision,
		)
		if err != nil {
			return err
		}
		if affected != 1 {
			return ErrRevisionConflict
		}
		if metadataChanged {
			payload, err := marshalJSON(preview)
			if err != nil {
				return err
			}
			if err = r.insertDraftVersion(ctx, tx, draft.PreviewID, head, payload, savedAt); err != nil {
				return err
			}
		}
		switch {
		case expectedWorkflowVersion == 0 && workflow.Version == 1:
			return r.createWorkflow(ctx, tx, workflow)
		case expectedWorkflowVersion > 0 && workflow.Version == expectedWorkflowVersion+1:
			return r.updateWorkflow(ctx, tx, workflow)
		case expectedWorkflowVersion > 0 && workflow.Version == expectedWorkflowVersion:
			// Even a content-identical save must fence concurrent aggregate updates.
			var currentVersion int64
			err = tx.QueryRowContext(ctx,
				r.dialect.Rebind(`SELECT version FROM workgraph_workflows WHERE owner_user_id = ? AND workflow_id = ?`),
				workflow.OwnerUserID, workflow.ID,
			).Scan(&currentVersion)
			if err == nil && currentVersion != expectedWorkflowVersion {
				return ErrRevisionConflict
			}
			return err
		default:
			return ErrRevisionConflict
		}
	}); err != nil {
		return nil, err
	}
	return &workflow, nil
}
