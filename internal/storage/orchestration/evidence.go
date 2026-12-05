// INPUT: runtime/scheduler 已观察的持续性证据、Execution CAS 与审计身份。
// OUTPUT: metadata 中不可由模型伪造的 evidence flag 和同事务领域事件。
// POS: adaptive Goal promotion 的持久证据写入边界。
package orchestration

import (
	"context"
	"database/sql"
	"fmt"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/protocol"
)

// RecordEvidence 把一个后端观察到的持续性事实幂等写入 Execution。
func (r *Repository) RecordEvidence(ctx context.Context, command RecordEvidenceCommand) (*protocol.ExecutionSnapshot, error) {
	key := command.MetadataKey
	if key == "" {
		return nil, fmt.Errorf("%w: evidence metadata key is required", ErrInvariant)
	}
	command.Meta.Payload = map[string]any{"evidence_key": key}
	executionID := strings.TrimSpace(command.ExecutionID)
	return r.runMutation(ctx, executionID, command.ExpectedExecutionVersion, command.Meta, protocol.ExecutionEventEvidenceRecorded,
		func(tx *sql.Tx) (protocol.ExecutionEvent, error) {
			execution, err := r.getExecution(ctx, tx, executionID)
			if err != nil {
				return protocol.ExecutionEvent{}, err
			}
			if execution == nil {
				return protocol.ExecutionEvent{}, fmt.Errorf("%w: execution was not found", ErrInvariant)
			}
			metadata := execution.Metadata
			if metadata == nil {
				metadata = map[string]any{}
			}
			metadata[key] = true
			metadataJSON, err := marshalMap(metadata)
			if err != nil {
				return protocol.ExecutionEvent{}, err
			}
			result, err := r.exec(ctx, tx, `UPDATE executions SET metadata_json = `+r.jsonPlaceholder()+` WHERE execution_id = ? AND version = ?`,
				metadataJSON, executionID, command.ExpectedExecutionVersion+1,
			)
			if err != nil {
				return protocol.ExecutionEvent{}, err
			}
			if err = requireOne(result); err != nil {
				return protocol.ExecutionEvent{}, err
			}
			return protocol.ExecutionEvent{
				EntityType:    protocol.ExecutionEntityExecution,
				EntityID:      executionID,
				EntityVersion: command.ExpectedExecutionVersion + 1,
			}, nil
		},
	)
}
