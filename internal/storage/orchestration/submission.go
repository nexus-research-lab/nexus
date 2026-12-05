// INPUT: succeeded（或随交付同事务收口的）Attempt 的 immutable Submission 与 reviewer Acceptance command。
// OUTPUT: append-only Submission/Acceptance、随交付原子成功的 Attempt、accepted Review completion audit receipt、Assignment completion/release 与事件。
// POS: worker 交付和 reviewer 决策不可混写的事务边界。
package orchestration

import (
	"context"
	"database/sql"
	"fmt"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/protocol"
	"github.com/nexus-research-lab/nexus/internal/storage"
)

func (r *Repository) rejectUnreviewedSubmission(
	ctx context.Context,
	queryer sqlQueryer,
	executionID string,
	workItemID string,
	specID string,
) error {
	var pending int
	if err := r.queryRow(ctx, queryer, `
SELECT COUNT(1)
FROM execution_submissions submission
LEFT JOIN execution_acceptances acceptance ON acceptance.submission_id = submission.submission_id
WHERE submission.execution_id = ?
  AND submission.work_item_id = ?
  AND submission.spec_id = ?
  AND `+activeSubmissionSQL("submission")+`
  AND acceptance.acceptance_id IS NULL`,
		executionID, workItemID, specID,
	).Scan(&pending); err != nil {
		return err
	}
	if pending != 0 {
		return fmt.Errorf("%w: Work Item has an unreviewed Submission", ErrInvariant)
	}
	return nil
}

// Submit 追加 immutable Submission，并可在同一事务内成功收口其 Attempt；不会隐式 Acceptance。
func (r *Repository) Submit(ctx context.Context, command SubmitCommand) (*protocol.ExecutionSnapshot, error) {
	item := command.Submission
	item.ID = strings.TrimSpace(item.ID)
	item.ExecutionID = strings.TrimSpace(item.ExecutionID)
	item.AssignmentID = strings.TrimSpace(item.AssignmentID)
	item.AttemptID = strings.TrimSpace(item.AttemptID)
	item.SubmitterAgentID = strings.TrimSpace(item.SubmitterAgentID)
	if item.ID == "" || item.ExecutionID == "" || item.AssignmentID == "" ||
		item.AttemptID == "" || item.SubmitterAgentID == "" ||
		strings.TrimSpace(item.ResultSummary) == "" {
		return nil, fmt.Errorf("%w: Submission identity, submitter and summary are required", ErrInvariant)
	}
	for _, collection := range []struct {
		field string
		count int
	}{
		{field: "result_refs", count: len(item.ResultRefs)},
		{field: "submission_evidence", count: len(item.Evidence)},
	} {
		if err := protocol.ValidateExecutionProjectionLimit(collection.field, collection.count); err != nil {
			return nil, err
		}
	}
	finish := command.FinishAttempt
	if finish != nil {
		if finish.Attempt.ID != item.AttemptID || finish.Attempt.ExecutionID != item.ExecutionID ||
			finish.Attempt.Status != protocol.WorkAttemptStatusSucceeded {
			return nil, fmt.Errorf("%w: Submission can only finish its own Attempt as succeeded", ErrInvariant)
		}
		if err := validateMeta(finish.Meta); err != nil {
			return nil, err
		}
	}
	return r.runMutation(ctx, item.ExecutionID, command.ExpectedExecutionVersion, command.Meta, protocol.ExecutionEventWorkSubmitted,
		func(tx *sql.Tx) (protocol.ExecutionEvent, error) {
			if finish != nil {
				event, err := r.finishAttemptTx(ctx, tx, finish.Attempt, finish.ExpectedAttemptVersion)
				if err == nil {
					err = r.insertEvent(ctx, tx, r.commandEvent(item.ExecutionID, protocol.ExecutionEventAttemptTerminal, finish.Meta, event))
				}
				if err != nil {
					return protocol.ExecutionEvent{}, err
				}
			}
			assignment, err := r.getAssignment(ctx, tx, item.AssignmentID)
			if err != nil {
				return protocol.ExecutionEvent{}, err
			}
			if assignment == nil || assignment.Status != protocol.WorkAssignmentStatusActive ||
				assignment.ExecutionID != item.ExecutionID || assignment.PlanID != item.PlanID ||
				assignment.WorkItemID != item.WorkItemID || assignment.SpecID != item.SpecID ||
				assignment.OwnerAgentID != item.SubmitterAgentID {
				return protocol.ExecutionEvent{}, fmt.Errorf("%w: Submission is outside active Assignment or wrong owner", ErrInvariant)
			}
			attempt, err := r.getAttempt(ctx, tx, item.AttemptID)
			if err != nil {
				return protocol.ExecutionEvent{}, err
			}
			if attempt == nil || !attemptMatchesAssignment(*attempt, *assignment) ||
				attempt.Status != protocol.WorkAttemptStatusSucceeded {
				return protocol.ExecutionEvent{}, fmt.Errorf("%w: Submission requires succeeded Attempt in the same chain", ErrInvariant)
			}
			if err = validateExpectedVersion(command.ExpectedAssignmentVersion, "expected Assignment version"); err != nil {
				return protocol.ExecutionEvent{}, err
			}
			var pending int
			if err = r.queryRow(ctx, tx, `
SELECT COUNT(1)
FROM execution_submissions submission
LEFT JOIN execution_acceptances acceptance ON acceptance.submission_id = submission.submission_id
WHERE submission.work_item_id = ? AND submission.spec_id = ?
  AND `+activeSubmissionSQL("submission")+`
  AND acceptance.acceptance_id IS NULL`,
				item.WorkItemID, item.SpecID,
			).Scan(&pending); err != nil {
				return protocol.ExecutionEvent{}, err
			}
			if pending != 0 {
				return protocol.ExecutionEvent{}, fmt.Errorf("%w: Work Item already has an unreviewed Submission", ErrInvariant)
			}
			var nextSequence int64
			if err = r.queryRow(ctx, tx, `SELECT COALESCE(MAX(submission_sequence), 0) + 1 FROM execution_submissions WHERE work_item_id = ?`, item.WorkItemID).Scan(&nextSequence); err != nil {
				return protocol.ExecutionEvent{}, err
			}
			if item.Sequence != 0 && item.Sequence != nextSequence {
				return protocol.ExecutionEvent{}, fmt.Errorf("%w: Submission sequence is stale", ErrVersionConflict)
			}
			item.Sequence = nextSequence
			item.CreatedAt = timeOr(item.CreatedAt, r.currentTime())
			reviewDispatch, err := r.normalizeReviewDispatch(command.ReviewDispatch, item, *assignment, command.Meta, item.CreatedAt)
			if err != nil {
				return protocol.ExecutionEvent{}, err
			}
			result, err := r.exec(ctx, tx, `UPDATE execution_work_assignments SET version = version + 1 WHERE assignment_id = ? AND version = ? AND status = 'active'`, assignment.ID, command.ExpectedAssignmentVersion)
			if err != nil {
				return protocol.ExecutionEvent{}, err
			}
			if err = requireOne(result); err != nil {
				return protocol.ExecutionEvent{}, err
			}
			if err = r.insertSubmission(ctx, tx, item); err != nil {
				return protocol.ExecutionEvent{}, err
			}
			if reviewDispatch != nil {
				if err = r.insertReviewDispatch(ctx, tx, *reviewDispatch); err != nil {
					return protocol.ExecutionEvent{}, err
				}
			}
			event := protocol.ExecutionEvent{
				EntityType:    protocol.ExecutionEntitySubmission,
				EntityID:      item.ID,
				EntityVersion: item.Sequence,
				PlanID:        item.PlanID,
				WorkItemID:    item.WorkItemID,
				SpecID:        item.SpecID,
				AssignmentID:  item.AssignmentID,
				AttemptID:     item.AttemptID,
				SubmissionID:  item.ID,
			}
			if reviewDispatch != nil {
				event.ReviewDispatchID = reviewDispatch.ID
			}
			return event, nil
		},
	)
}

// Review 追加 append-only Acceptance，并按 decision 完成或释放 Assignment。
func (r *Repository) Review(ctx context.Context, command ReviewCommand) (*protocol.ExecutionSnapshot, error) {
	item := command.Acceptance
	item.ID = strings.TrimSpace(item.ID)
	item.ExecutionID = strings.TrimSpace(item.ExecutionID)
	item.SubmissionID = strings.TrimSpace(item.SubmissionID)
	item.ReviewerID = strings.TrimSpace(item.ReviewerID)
	if item.ID == "" || item.ExecutionID == "" || item.SubmissionID == "" || item.ReviewerID == "" {
		return nil, fmt.Errorf("%w: Acceptance identity and reviewer are required", ErrInvariant)
	}
	if err := protocol.ValidateExecutionProjectionLimit("criteria_results", len(item.CriteriaResults)); err != nil {
		return nil, err
	}
	for index, criterion := range item.CriteriaResults {
		if err := protocol.ValidateExecutionProjectionLimit(fmt.Sprintf("criteria_results[%d].evidence", index), len(criterion.Evidence)); err != nil {
			return nil, err
		}
	}
	switch item.Decision {
	case protocol.WorkAcceptanceAccepted, protocol.WorkAcceptanceRejected, protocol.WorkAcceptanceChangesRequested:
	default:
		return nil, fmt.Errorf("%w: Acceptance decision %q is invalid", ErrInvariant, item.Decision)
	}
	if item.Decision == protocol.WorkAcceptanceAccepted {
		for _, criterion := range item.CriteriaResults {
			if !criterion.Passed {
				return nil, fmt.Errorf("%w: accepted decision contains failed criterion %q", ErrInvariant, criterion.Criterion)
			}
		}
	}
	return r.runMutation(ctx, item.ExecutionID, command.ExpectedExecutionVersion, command.Meta, protocol.ExecutionEventAcceptanceRecorded,
		func(tx *sql.Tx) (protocol.ExecutionEvent, error) {
			submission, err := r.getSubmission(ctx, tx, item.SubmissionID)
			if err != nil {
				return protocol.ExecutionEvent{}, err
			}
			if submission == nil || submission.Superseded || submission.ExecutionID != item.ExecutionID ||
				submission.PlanID != item.PlanID || submission.WorkItemID != item.WorkItemID ||
				submission.SpecID != item.SpecID || submission.AssignmentID != item.AssignmentID {
				return protocol.ExecutionEvent{}, fmt.Errorf("%w: Acceptance is outside Submission chain", ErrInvariant)
			}
			assignment, err := r.getAssignment(ctx, tx, submission.AssignmentID)
			if err != nil {
				return protocol.ExecutionEvent{}, err
			}
			if assignment == nil || assignment.Status != protocol.WorkAssignmentStatusActive {
				return protocol.ExecutionEvent{}, fmt.Errorf("%w: Submission Assignment is not active", ErrInvariant)
			}
			if err = validateExpectedVersion(command.ExpectedAssignmentVersion, "expected Assignment version"); err != nil {
				return protocol.ExecutionEvent{}, err
			}
			if item.Decision == protocol.WorkAcceptanceAccepted {
				var accepted int
				if err = r.queryRow(ctx, tx, `
SELECT COUNT(*) FROM execution_acceptances acceptance
WHERE acceptance.work_item_id = ? AND acceptance.spec_id = ? AND acceptance.decision = 'accepted'
  AND NOT EXISTS (SELECT 1 FROM execution_submission_supersessions superseded WHERE superseded.submission_id = acceptance.submission_id)`,
					item.WorkItemID, item.SpecID,
				).Scan(&accepted); err != nil {
					return protocol.ExecutionEvent{}, err
				}
				if accepted != 0 {
					return protocol.ExecutionEvent{}, fmt.Errorf("%w: Work Item already has a current Acceptance", ErrInvariant)
				}
			}
			item.CreatedAt = timeOr(item.CreatedAt, r.currentTime())
			if err = r.insertAcceptance(ctx, tx, item); err != nil {
				return protocol.ExecutionEvent{}, err
			}
			if _, err = r.exec(ctx, tx, `
UPDATE execution_review_dispatches
SET status = 'cancelled', last_error = 'Submission already reviewed',
    version = version + 1, lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
WHERE submission_id = ? AND status IN ('pending', 'claimed', 'failed')`,
				r.timestamp(item.CreatedAt), item.SubmissionID,
			); err != nil {
				return protocol.ExecutionEvent{}, err
			}
			nextStatus, timestampColumn := protocol.WorkAssignmentStatusReleased, "released_at"
			if item.Decision == protocol.WorkAcceptanceAccepted {
				nextStatus, timestampColumn = protocol.WorkAssignmentStatusCompleted, "completed_at"
			}
			result, err := r.exec(ctx, tx, `
UPDATE execution_work_assignments
SET status = ?, version = version + 1, `+timestampColumn+` = ?
WHERE assignment_id = ? AND version = ? AND status = 'active'`,
				nextStatus, r.timestamp(item.CreatedAt), assignment.ID, command.ExpectedAssignmentVersion,
			)
			if err != nil {
				return protocol.ExecutionEvent{}, err
			}
			if err = requireOne(result); err != nil {
				return protocol.ExecutionEvent{}, err
			}
			if item.Decision == protocol.WorkAcceptanceAccepted {
				if err = r.ensureCompletionAuditTx(ctx, tx, item.ExecutionID, item.ID, item.CreatedAt); err != nil {
					return protocol.ExecutionEvent{}, err
				}
			}
			return protocol.ExecutionEvent{
				EntityType:    protocol.ExecutionEntityAcceptance,
				EntityID:      item.ID,
				EntityVersion: 1,
				PlanID:        item.PlanID,
				WorkItemID:    item.WorkItemID,
				SpecID:        item.SpecID,
				AssignmentID:  item.AssignmentID,
				SubmissionID:  item.SubmissionID,
				AcceptanceID:  item.ID,
			}, nil
		},
	)
}

func (r *Repository) insertSubmission(ctx context.Context, tx *sql.Tx, item protocol.WorkSubmission) error {
	resultRefsJSON, err := marshalSlice(item.ResultRefs)
	if err != nil {
		return err
	}
	evidenceJSON, err := marshalSlice(item.Evidence)
	if err != nil {
		return err
	}
	metadataJSON, err := marshalMap(item.Metadata)
	if err != nil {
		return err
	}
	_, err = r.exec(ctx, tx, `
INSERT INTO execution_submissions (
    submission_id, execution_id, plan_id, work_item_id, spec_id,
    assignment_id, attempt_id, submission_sequence, submitter_agent_id,
    result_summary, result_refs_json, evidence_json, created_at, metadata_json
) VALUES (`+storage.Placeholders(10)+`,`+r.jsonPlaceholder()+`,`+r.jsonPlaceholder()+`,?,`+r.jsonPlaceholder()+`)`,
		item.ID, item.ExecutionID, item.PlanID, item.WorkItemID, item.SpecID,
		item.AssignmentID, item.AttemptID, item.Sequence, item.SubmitterAgentID,
		item.ResultSummary, resultRefsJSON, evidenceJSON, r.timestamp(item.CreatedAt), metadataJSON,
	)
	return err
}

func (r *Repository) insertAcceptance(ctx context.Context, tx *sql.Tx, item protocol.WorkAcceptance) error {
	criteriaJSON, err := marshalSlice(item.CriteriaResults)
	if err != nil {
		return err
	}
	metadataJSON, err := marshalMap(item.Metadata)
	if err != nil {
		return err
	}
	_, err = r.exec(ctx, tx, `
INSERT INTO execution_acceptances (
    acceptance_id, execution_id, plan_id, work_item_id, spec_id,
    assignment_id, submission_id, decision, reviewer_kind, reviewer_id,
    criteria_results_json, feedback, decision_round_id, created_at, metadata_json
) VALUES (`+storage.Placeholders(10)+`,`+r.jsonPlaceholder()+`,?,?,?,`+r.jsonPlaceholder()+`)`,
		item.ID, item.ExecutionID, item.PlanID, item.WorkItemID, item.SpecID,
		item.AssignmentID, item.SubmissionID, item.Decision, item.ReviewerKind,
		item.ReviewerID, criteriaJSON, nullString(item.Feedback),
		nullString(item.DecisionRoundID), r.timestamp(item.CreatedAt), metadataJSON,
	)
	return err
}
