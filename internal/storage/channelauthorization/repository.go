// INPUT: validated flow identities, encrypted ephemeral payloads, and safe outcomes.
// OUTPUT: CAS state transitions, restart invalidation, and immutable completion audits.
// POS: database trust root for conversational Channel authorization.
package channelauthorization

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/config"
	"github.com/nexus-research-lab/nexus/internal/storage"
)

type Repository struct {
	db      *sql.DB
	dialect storage.SQLDialect
}

func NewRepository(cfg config.Config, db *sql.DB) *Repository {
	return &Repository{db: db, dialect: storage.NewSQLDialect(cfg.DatabaseDriver)}
}

func (r *Repository) Create(ctx context.Context, flow Flow) error {
	if r == nil || r.db == nil {
		return errors.New("channel authorization repository is not configured")
	}
	if err := validateNewFlow(flow); err != nil {
		return err
	}
	now := flow.CreatedAt.UTC()
	if now.IsZero() {
		now = time.Now().UTC()
	}
	err := storage.ExecOnly(ctx, r.db, r.dialect, `INSERT INTO channel_authorization_flows (
    flow_id, owner_user_id, principal_user_id, principal_role,
    principal_auth_method, principal_auth_session_id, agent_id,
    business_session_key, root_round_id,
    runtime_lease_session_key, runtime_lease_round_id, channel_type,
    account_binding, resolved_account_id, start_control_version,
    committed_control_version, flow_generation, process_generation, status,
    runtime_ref_encrypted, human_presentation_encrypted, outcome_code,
    outcome_message, expires_at, created_at, updated_at
) VALUES (`+storage.Placeholders(26)+`)`,
		flow.FlowID, flow.OwnerUserID, flow.PrincipalUserID, flow.PrincipalRole,
		flow.PrincipalAuthMethod, flow.PrincipalAuthSessionID, flow.AgentID,
		flow.BusinessSessionKey, flow.RootRoundID,
		flow.RuntimeLeaseSessionKey, flow.RuntimeLeaseRoundID, flow.ChannelType,
		flow.AccountBinding, flow.ResolvedAccountID, flow.StartControlVersion,
		nullableVersion(flow.CommittedControlVersion), flow.FlowGeneration,
		flow.ProcessGeneration, flow.Status, nullableText(flow.RuntimeRefEncrypted),
		nullableText(flow.HumanPresentationEncrypted), flow.OutcomeCode,
		flow.OutcomeMessage, r.dialect.TimestampValue(flow.ExpiresAt),
		r.dialect.TimestampValue(now), r.dialect.TimestampValue(now),
	)
	if err != nil && isUniqueViolation(err) {
		return ErrActiveFlow
	}
	return err
}

func (r *Repository) AttachRuntime(
	ctx context.Context,
	flow Flow,
	runtimeRefEncrypted, presentationEncrypted, status string,
	expiresAt, now time.Time,
) error {
	if !IsActiveStatus(status) || status == StatusStarting {
		return errors.New("attached channel authorization status must be active")
	}
	return r.expectOne(ctx, r.db, `UPDATE channel_authorization_flows
SET runtime_ref_encrypted = ?, human_presentation_encrypted = ?, status = ?, expires_at = ?, updated_at = ?
WHERE flow_id = ? AND owner_user_id = ? AND flow_generation = ? AND process_generation = ? AND status = 'starting'`,
		nullableText(runtimeRefEncrypted), nullableText(presentationEncrypted), status,
		r.dialect.TimestampValue(expiresAt), r.dialect.TimestampValue(now),
		flow.FlowID, flow.OwnerUserID, flow.FlowGeneration, flow.ProcessGeneration,
	)
}

func (r *Repository) UpdateProgress(
	ctx context.Context,
	flow Flow,
	status, resolvedAccountID string,
	committedVersion int64,
	now time.Time,
) error {
	if status != StatusRunning && status != StatusVerifyCodeRequired {
		return errors.New("channel authorization progress status is invalid")
	}
	return r.expectOne(ctx, r.db, `UPDATE channel_authorization_flows
SET status = ?, resolved_account_id = ?, committed_control_version = ?, updated_at = ?
WHERE flow_id = ? AND owner_user_id = ? AND flow_generation = ? AND process_generation = ?
  AND status IN ('starting', 'running', 'verify_code_required')`,
		status, strings.TrimSpace(resolvedAccountID), nullableVersion(committedVersion),
		r.dialect.TimestampValue(now), flow.FlowID, flow.OwnerUserID,
		flow.FlowGeneration, flow.ProcessGeneration,
	)
}

func (r *Repository) Get(ctx context.Context, ownerUserID, flowID string) (*Flow, error) {
	if r == nil || r.db == nil {
		return nil, errors.New("channel authorization repository is not configured")
	}
	return r.getWith(ctx, r.db, strings.TrimSpace(ownerUserID), strings.TrimSpace(flowID))
}

// GetActiveByGeneration resolves the exact in-process flow bound into a
// Channel login immediately before that login may persist credentials.
func (r *Repository) GetActiveByGeneration(
	ctx context.Context,
	ownerUserID, channelType, flowGeneration, processGeneration string,
) (*Flow, error) {
	if r == nil || r.db == nil {
		return nil, errors.New("channel authorization repository is not configured")
	}
	flow, err := storage.QueryOne(ctx, r.db, r.dialect, flowSelect+`
WHERE owner_user_id = ? AND channel_type = ? AND flow_generation = ? AND process_generation = ?
  AND status IN ('starting', 'running', 'verify_code_required')`,
		scanFlow,
		strings.TrimSpace(ownerUserID), strings.TrimSpace(channelType),
		strings.TrimSpace(flowGeneration), strings.TrimSpace(processGeneration),
	)
	if err != nil {
		return nil, err
	}
	if flow == nil {
		return nil, ErrFlowNotFound
	}
	return flow, nil
}

// ListActiveForProcess returns the bounded shutdown set after the service
// lifecycle fence has prevented every new Start and commit lease.
func (r *Repository) ListActiveForProcess(ctx context.Context, processGeneration string) ([]Flow, error) {
	if r == nil || r.db == nil {
		return nil, errors.New("channel authorization repository is not configured")
	}
	return storage.QueryAll(ctx, r.db, r.dialect, flowSelect+`
WHERE process_generation = ?
  AND status IN ('starting', 'running', 'verify_code_required')
ORDER BY created_at, flow_id`, scanFlow, strings.TrimSpace(processGeneration))
}

func (r *Repository) Finish(ctx context.Context, flow Flow, update TerminalUpdate) (*Flow, error) {
	if !IsTerminalStatus(update.Status) {
		return nil, errors.New("channel authorization terminal status is invalid")
	}
	if strings.TrimSpace(update.AuditID) == "" {
		return nil, errors.New("channel authorization audit_id is required")
	}
	finishedAt := update.FinishedAt.UTC()
	if finishedAt.IsZero() {
		finishedAt = time.Now().UTC()
	}
	return storage.WithTxValue(ctx, r.db, func(tx *sql.Tx) (*Flow, error) {
		affected, err := storage.ExecAffected(ctx, tx, r.dialect, `UPDATE channel_authorization_flows
SET status = ?, resolved_account_id = ?, committed_control_version = ?,
    outcome_code = ?, outcome_message = ?,
    runtime_ref_encrypted = NULL, human_presentation_encrypted = NULL,
    finished_at = ?, updated_at = ?
WHERE flow_id = ? AND owner_user_id = ? AND flow_generation = ? AND process_generation = ?
  AND status IN ('starting', 'running', 'verify_code_required')`,
			update.Status, update.ResolvedAccountID, nullableVersion(update.CommittedControlVersion),
			update.OutcomeCode, update.OutcomeMessage,
			r.dialect.TimestampValue(finishedAt), r.dialect.TimestampValue(finishedAt),
			flow.FlowID, flow.OwnerUserID, flow.FlowGeneration, flow.ProcessGeneration,
		)
		if err != nil {
			return nil, err
		}
		current, err := r.getWith(ctx, tx, flow.OwnerUserID, flow.FlowID)
		if err != nil {
			return nil, err
		}
		if affected == 0 {
			if IsTerminalStatus(current.Status) {
				return current, nil
			}
			return nil, ErrFlowConflict
		}
		if err = r.insertAudit(ctx, tx, update.AuditID, *current, finishedAt); err != nil {
			return nil, err
		}
		return current, nil
	})
}

// InvalidateStale turns every active flow from an older process generation
// into an explicit, audited terminal state. Ephemeral ciphertext is scrubbed.
func (r *Repository) InvalidateStale(
	ctx context.Context,
	processGeneration string,
	now time.Time,
	newAuditID func() (string, error),
) ([]Flow, error) {
	return storage.WithTxValue(ctx, r.db, func(tx *sql.Tx) ([]Flow, error) {
		stale, err := storage.QueryAll(ctx, tx, r.dialect, flowSelect+`
WHERE process_generation <> ? AND status IN ('starting', 'running', 'verify_code_required')`,
			scanFlow, strings.TrimSpace(processGeneration),
		)
		if err != nil {
			return nil, err
		}
		for index := range stale {
			item := &stale[index]
			if err = r.expectOne(ctx, tx, `UPDATE channel_authorization_flows
SET status = 'restart_invalidated',
    outcome_code = 'server_restarted',
    outcome_message = '服务已重启；原授权已安全失效，请重新开始。',
    runtime_ref_encrypted = NULL, human_presentation_encrypted = NULL,
    finished_at = ?, updated_at = ?
WHERE flow_id = ? AND process_generation = ?
  AND status IN ('starting', 'running', 'verify_code_required')`,
				r.dialect.TimestampValue(now), r.dialect.TimestampValue(now),
				item.FlowID, item.ProcessGeneration,
			); err != nil {
				return nil, err
			}
			item.Status = StatusRestartInvalidated
			item.OutcomeCode = "server_restarted"
			item.OutcomeMessage = "服务已重启；原授权已安全失效，请重新开始。"
			item.RuntimeRefEncrypted = ""
			item.HumanPresentationEncrypted = ""
			item.UpdatedAt = now
			item.FinishedAt = timePointer(now)
			auditID, idErr := newAuditID()
			if idErr != nil {
				return nil, idErr
			}
			if err = r.insertAudit(ctx, tx, auditID, *item, now); err != nil {
				return nil, err
			}
		}
		return stale, nil
	})
}

func (r *Repository) GetAudit(ctx context.Context, ownerUserID, flowID string) (*Audit, error) {
	audit, err := storage.QueryOne(ctx, r.db, r.dialect, `SELECT audit_id, flow_id, owner_user_id, principal_user_id,
       principal_role, principal_auth_method, principal_auth_session_id,
       agent_id, business_session_key,
       root_round_id, runtime_lease_session_key, runtime_lease_round_id,
       channel_type, account_binding, resolved_account_id,
       start_control_version, committed_control_version, flow_generation,
       status, outcome_code, outcome_message, created_at, completed_at
FROM channel_authorization_audit
WHERE owner_user_id = ? AND flow_id = ?`,
		scanAudit, strings.TrimSpace(ownerUserID), strings.TrimSpace(flowID),
	)
	if err != nil {
		return nil, err
	}
	if audit == nil {
		return nil, ErrFlowNotFound
	}
	return audit, nil
}

const flowSelect = `SELECT flow_id, owner_user_id, principal_user_id,
       principal_role, principal_auth_method, principal_auth_session_id,
       agent_id, business_session_key,
       root_round_id, runtime_lease_session_key, runtime_lease_round_id,
       channel_type, account_binding, resolved_account_id,
       start_control_version, committed_control_version, flow_generation,
       process_generation, status, runtime_ref_encrypted,
       human_presentation_encrypted, outcome_code, outcome_message,
       expires_at, created_at, updated_at, finished_at
FROM channel_authorization_flows
`

func scanFlow(scanner storage.RowScanner) (Flow, error) {
	var (
		result                Flow
		committedVersion      sql.NullInt64
		runtimeRefEncrypted   sql.NullString
		presentationEncrypted sql.NullString
		finishedAt            sql.NullTime
	)
	if err := scanner.Scan(
		&result.FlowID, &result.OwnerUserID, &result.PrincipalUserID,
		&result.PrincipalRole, &result.PrincipalAuthMethod, &result.PrincipalAuthSessionID,
		&result.AgentID, &result.BusinessSessionKey, &result.RootRoundID,
		&result.RuntimeLeaseSessionKey, &result.RuntimeLeaseRoundID,
		&result.ChannelType, &result.AccountBinding, &result.ResolvedAccountID,
		&result.StartControlVersion, &committedVersion, &result.FlowGeneration,
		&result.ProcessGeneration, &result.Status, &runtimeRefEncrypted,
		&presentationEncrypted, &result.OutcomeCode, &result.OutcomeMessage,
		&result.ExpiresAt, &result.CreatedAt, &result.UpdatedAt, &finishedAt,
	); err != nil {
		return Flow{}, err
	}
	result.CommittedControlVersion = committedVersion.Int64
	result.RuntimeRefEncrypted = runtimeRefEncrypted.String
	result.HumanPresentationEncrypted = presentationEncrypted.String
	if finishedAt.Valid {
		result.FinishedAt = timePointer(finishedAt.Time)
	}
	return result, nil
}

func scanAudit(scanner storage.RowScanner) (Audit, error) {
	var (
		result           Audit
		committedVersion sql.NullInt64
	)
	if err := scanner.Scan(
		&result.AuditID, &result.FlowID, &result.OwnerUserID, &result.PrincipalUserID,
		&result.PrincipalRole, &result.PrincipalAuthMethod, &result.PrincipalAuthSessionID,
		&result.AgentID, &result.BusinessSessionKey, &result.RootRoundID,
		&result.RuntimeLeaseSessionKey, &result.RuntimeLeaseRoundID,
		&result.ChannelType, &result.AccountBinding, &result.ResolvedAccountID,
		&result.StartControlVersion, &committedVersion, &result.FlowGeneration,
		&result.Status, &result.OutcomeCode, &result.OutcomeMessage,
		&result.CreatedAt, &result.CompletedAt,
	); err != nil {
		return Audit{}, err
	}
	result.CommittedControlVersion = committedVersion.Int64
	return result, nil
}

func (r *Repository) getWith(ctx context.Context, queryer storage.Queryer, ownerUserID, flowID string) (*Flow, error) {
	flow, err := storage.QueryOne(ctx, queryer, r.dialect, flowSelect+`WHERE owner_user_id = ? AND flow_id = ?`, scanFlow, ownerUserID, flowID)
	if err != nil {
		return nil, err
	}
	if flow == nil {
		return nil, ErrFlowNotFound
	}
	return flow, nil
}

func (r *Repository) insertAudit(ctx context.Context, tx *sql.Tx, auditID string, flow Flow, completedAt time.Time) error {
	return storage.ExecOnly(ctx, tx, r.dialect, `INSERT INTO channel_authorization_audit (
    audit_id, flow_id, owner_user_id, principal_user_id, principal_role,
    principal_auth_method, principal_auth_session_id, agent_id,
    business_session_key, root_round_id,
    runtime_lease_session_key, runtime_lease_round_id, channel_type,
    account_binding, resolved_account_id, start_control_version,
    committed_control_version, flow_generation, status, outcome_code,
    outcome_message, created_at, completed_at
) VALUES (`+storage.Placeholders(23)+`)
ON CONFLICT (flow_id) DO NOTHING`,
		auditID, flow.FlowID, flow.OwnerUserID, flow.PrincipalUserID, flow.PrincipalRole,
		flow.PrincipalAuthMethod, flow.PrincipalAuthSessionID, flow.AgentID,
		flow.BusinessSessionKey, flow.RootRoundID,
		flow.RuntimeLeaseSessionKey, flow.RuntimeLeaseRoundID, flow.ChannelType,
		flow.AccountBinding, flow.ResolvedAccountID, flow.StartControlVersion,
		nullableVersion(flow.CommittedControlVersion), flow.FlowGeneration,
		flow.Status, flow.OutcomeCode, flow.OutcomeMessage,
		r.dialect.TimestampValue(flow.CreatedAt), r.dialect.TimestampValue(completedAt),
	)
}

func (r *Repository) expectOne(ctx context.Context, executor storage.Executor, query string, args ...any) error {
	affected, err := storage.ExecAffected(ctx, executor, r.dialect, query, args...)
	if err != nil {
		return err
	}
	if affected != 1 {
		return ErrFlowConflict
	}
	return nil
}

func validateNewFlow(flow Flow) error {
	if err := flow.Binding.Validate(); err != nil {
		return err
	}
	if strings.TrimSpace(flow.FlowID) == "" ||
		strings.TrimSpace(flow.FlowGeneration) == "" ||
		strings.TrimSpace(flow.ProcessGeneration) == "" {
		return errors.New("channel authorization opaque identifiers are required")
	}
	if flow.StartControlVersion <= 0 {
		return errors.New("channel authorization start_control_version must be positive")
	}
	if flow.Status != StatusStarting {
		return errors.New("new channel authorization flow must start in starting state")
	}
	if flow.ExpiresAt.IsZero() {
		return errors.New("channel authorization expires_at is required")
	}
	return nil
}

func nullableText(value string) any {
	if strings.TrimSpace(value) == "" {
		return nil
	}
	return value
}

func nullableVersion(value int64) any {
	if value <= 0 {
		return nil
	}
	return value
}

func timePointer(value time.Time) *time.Time {
	copyValue := value
	return &copyValue
}

func isUniqueViolation(err error) bool {
	if err == nil {
		return false
	}
	message := strings.ToLower(err.Error())
	return strings.Contains(message, "unique constraint") ||
		strings.Contains(message, "duplicate key") ||
		strings.Contains(message, "constraint failed")
}

func (f Flow) String() string {
	return fmt.Sprintf(
		"channel authorization flow %s owner=%s channel=%s generation=%s status=%s",
		f.FlowID, f.OwnerUserID, f.ChannelType, f.FlowGeneration, f.Status,
	)
}
