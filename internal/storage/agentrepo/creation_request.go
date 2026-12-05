// INPUT: owner-scoped Agent 创建 request identity、intent digest、lease claim 与完整 Agent 记录。
// OUTPUT: 持久 reservation、并发 claim、Agent+Profile+Runtime 原子提交与删除墓碑。
// POS: Agent 创建幂等性的领域仓储；HTTP 诊断 ID 和完整请求永不进入此表。
package agentrepo

import (
	"context"
	"database/sql"
	"errors"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/storage"
)

// ErrCreationClaimLost 表示调用方已不再持有当前 pending reservation。
var ErrCreationClaimLost = errors.New("agent creation claim lost")

const creationRequestSelectSQL = `
SELECT owner_user_id, creation_request_id, intent_digest, agent_id, workspace_path,
       status, stage, COALESCE(claim_token, ''), lease_expires_at_ms, failure_code
FROM agent_creation_requests
WHERE owner_user_id = ? AND creation_request_id = ?`

// ClaimAgentCreation 原子创建 reservation，或在旧 lease 到期后接管同一创建请求。
func (r *SQLRepository) ClaimAgentCreation(ctx context.Context, candidate CreationRequestRecord, nowMS int64) (*CreationRequestRecord, bool, error) {
	type claimResult struct {
		record  *CreationRequestRecord
		claimed bool
	}
	res, err := storage.WithTxValue(ctx, r.db, func(tx *sql.Tx) (claimResult, error) {
		ownerID := strings.TrimSpace(candidate.OwnerUserID)
		reqID := strings.TrimSpace(candidate.CreationRequestID)
		digest := strings.TrimSpace(candidate.IntentDigest)
		claimToken := strings.TrimSpace(candidate.ClaimToken)

		inserted, err := r.execAffected(ctx, tx, `
INSERT INTO agent_creation_requests (
    owner_user_id, creation_request_id, intent_digest, agent_id, workspace_path,
    status, stage, claim_token, lease_expires_at_ms, failure_code
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(owner_user_id, creation_request_id) DO NOTHING`,
			ownerID, reqID, digest, strings.TrimSpace(candidate.AgentID), strings.TrimSpace(candidate.WorkspacePath),
			CreationRequestPending, CreationRequestReserved, claimToken, candidate.LeaseExpiresAtMS, "",
		)
		if err != nil {
			return claimResult{}, err
		}
		claimed := inserted == 1
		current, err := r.getAgentCreationRequest(ctx, tx, ownerID, reqID)
		if err != nil {
			return claimResult{}, err
		}
		if current == nil {
			return claimResult{}, sql.ErrNoRows
		}
		if !claimed && current.Status == CreationRequestPending && current.IntentDigest == digest && current.LeaseExpiresAtMS <= nowMS {
			affected, claimErr := r.execAffected(ctx, tx, `
UPDATE agent_creation_requests
SET claim_token = ?, lease_expires_at_ms = ?, updated_at = `+r.dialect.CurrentTimestamp()+`
WHERE owner_user_id = ? AND creation_request_id = ?
  AND status = 'pending' AND intent_digest = ? AND lease_expires_at_ms <= ?`,
				claimToken, candidate.LeaseExpiresAtMS, ownerID, reqID, digest, nowMS)
			if claimErr != nil {
				return claimResult{}, claimErr
			}
			if claimed = affected == 1; claimed {
				current, err = r.getAgentCreationRequest(ctx, tx, ownerID, reqID)
				if err != nil {
					return claimResult{}, err
				}
			}
		}
		return claimResult{record: current, claimed: claimed}, nil
	})
	return res.record, res.claimed, err
}

// GetAgentCreationRequest 按 exact owner/request identity 返回领域回执。
func (r *SQLRepository) GetAgentCreationRequest(ctx context.Context, ownerUserID string, creationRequestID string) (*CreationRequestRecord, error) {
	return r.getAgentCreationRequest(ctx, r.db, strings.TrimSpace(ownerUserID), strings.TrimSpace(creationRequestID))
}

func (r *SQLRepository) getAgentCreationRequest(ctx context.Context, querier storage.Queryer, ownerUserID string, creationRequestID string) (*CreationRequestRecord, error) {
	return storage.QueryOne(ctx, querier, r.dialect, creationRequestSelectSQL, scanAgentCreationRequest, ownerUserID, creationRequestID)
}

// MarkAgentCreationWorkspacePrepared 只在 exact claim 仍有效时推进可重入 workspace 阶段。
func (r *SQLRepository) MarkAgentCreationWorkspacePrepared(ctx context.Context, claim CreationRequestRecord) (bool, error) {
	affected, err := r.execAffected(ctx, r.db, `
UPDATE agent_creation_requests
SET stage = 'workspace_prepared', updated_at = `+r.dialect.CurrentTimestamp()+`
WHERE owner_user_id = ? AND creation_request_id = ? AND intent_digest = ?
  AND agent_id = ? AND status = 'pending' AND stage = 'reserved' AND claim_token = ?`,
		strings.TrimSpace(claim.OwnerUserID), strings.TrimSpace(claim.CreationRequestID),
		strings.TrimSpace(claim.IntentDigest), strings.TrimSpace(claim.AgentID), strings.TrimSpace(claim.ClaimToken))
	return affected == 1, err
}

// CommitAgentCreation 在调用方仍持有 exact claim 时，原子提交 Agent 与回执。
func (r *SQLRepository) CommitAgentCreation(ctx context.Context, claim CreationRequestRecord, record CreateRecord) error {
	return storage.WithTx(ctx, r.db, func(tx *sql.Tx) error {
		affected, err := r.execAffected(ctx, tx, `
UPDATE agent_creation_requests
SET status = 'committed', claim_token = NULL, lease_expires_at_ms = 0,
    failure_code = '', updated_at = `+r.dialect.CurrentTimestamp()+`
WHERE owner_user_id = ? AND creation_request_id = ? AND intent_digest = ?
  AND agent_id = ? AND status = 'pending' AND stage = 'workspace_prepared' AND claim_token = ?`,
			strings.TrimSpace(claim.OwnerUserID), strings.TrimSpace(claim.CreationRequestID),
			strings.TrimSpace(claim.IntentDigest), strings.TrimSpace(claim.AgentID), strings.TrimSpace(claim.ClaimToken))
		if err != nil {
			return err
		}
		if affected != 1 {
			return ErrCreationClaimLost
		}
		return r.insertAgent(ctx, tx, record)
	})
}

// FailAgentCreation 只在 exact claim 仍有效时写入终态失败墓碑。
func (r *SQLRepository) FailAgentCreation(ctx context.Context, claim CreationRequestRecord, failureCode string) (bool, error) {
	affected, err := r.execAffected(ctx, r.db, `
UPDATE agent_creation_requests
SET status = 'failed', claim_token = NULL, lease_expires_at_ms = 0,
    failure_code = ?, updated_at = `+r.dialect.CurrentTimestamp()+`
WHERE owner_user_id = ? AND creation_request_id = ? AND intent_digest = ?
  AND agent_id = ? AND status = 'pending' AND claim_token = ?`,
		strings.TrimSpace(failureCode), strings.TrimSpace(claim.OwnerUserID), strings.TrimSpace(claim.CreationRequestID),
		strings.TrimSpace(claim.IntentDigest), strings.TrimSpace(claim.AgentID), strings.TrimSpace(claim.ClaimToken))
	return affected == 1, err
}

func scanAgentCreationRequest(scanner Scanner) (CreationRequestRecord, error) {
	var item CreationRequestRecord
	err := scanner.Scan(
		&item.OwnerUserID, &item.CreationRequestID, &item.IntentDigest, &item.AgentID, &item.WorkspacePath,
		&item.Status, &item.Stage, &item.ClaimToken, &item.LeaseExpiresAtMS, &item.FailureCode,
	)
	return item, err
}

func (r *SQLRepository) markAgentCreationRequestsDeleted(ctx context.Context, tx *sql.Tx, ownerUserID string, agentID string) error {
	return r.exec(ctx, tx, `
UPDATE agent_creation_requests
SET status = 'deleted', claim_token = NULL, lease_expires_at_ms = 0,
    failure_code = '', updated_at = `+r.dialect.CurrentTimestamp()+`
WHERE owner_user_id = ? AND agent_id = ? AND status = 'committed'`,
		strings.TrimSpace(ownerUserID), strings.TrimSpace(agentID))
}
