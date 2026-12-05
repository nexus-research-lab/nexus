// INPUT: SQL driver、database connection、command identity 与 expected Execution version。
// OUTPUT: Repository、事务性幂等/CAS 与 append-only event sequence。
// POS: 所有 Orchestration mutation 共享的根事务边界。
package orchestration

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/config"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	"github.com/nexus-research-lab/nexus/internal/storage"
)

type sqlQueryer = storage.Queryer
type sqlExecutor = storage.Executor

// Repository 封装 Execution Orchestration 的跨方言 SQL 事务。
type Repository struct {
	db      *sql.DB
	dialect storage.SQLDialect
	now     func() time.Time
}

// NewRepository 使用应用配置创建 Repository。
func NewRepository(cfg config.Config, db *sql.DB) *Repository {
	return NewSQLRepository(cfg.DatabaseDriver, db)
}

// NewSQLRepository 使用显式 database/sql driver 创建 Repository。
func NewSQLRepository(driver string, db *sql.DB) *Repository {
	return &Repository{
		db:      db,
		dialect: storage.NewSQLDialect(driver),
		now:     time.Now,
	}
}

func (r *Repository) bind(index int) string {
	return r.dialect.Bind(index)
}

func (r *Repository) jsonBind(index int) string {
	return r.dialect.JSONValue(index)
}

func (r *Repository) jsonPlaceholder() string {
	return r.dialect.JSONPlaceholder()
}

func (r *Repository) exec(ctx context.Context, executor sqlExecutor, query string, args ...any) (sql.Result, error) {
	return storage.Exec(ctx, executor, r.dialect, query, args...)
}

func (r *Repository) execAffected(ctx context.Context, executor sqlExecutor, query string, args ...any) (int64, error) {
	return storage.ExecAffected(ctx, executor, r.dialect, query, args...)
}

func (r *Repository) query(ctx context.Context, queryer sqlQueryer, query string, args ...any) (*sql.Rows, error) {
	return queryer.QueryContext(ctx, r.dialect.Rebind(query), args...)
}

func (r *Repository) queryRow(ctx context.Context, queryer sqlQueryer, query string, args ...any) *sql.Row {
	return queryer.QueryRowContext(ctx, r.dialect.Rebind(query), args...)
}

func (r *Repository) timestamp(value time.Time) any {
	return r.dialect.TimestampValue(value)
}

func (r *Repository) currentTime() time.Time {
	return r.now().UTC()
}

func validateMeta(meta CommandMeta) error {
	if strings.TrimSpace(meta.CommandID) == "" || strings.TrimSpace(meta.EventID) == "" {
		return fmt.Errorf("%w: command id and event id are required", ErrInvariant)
	}
	switch meta.ActorKind {
	case protocol.ExecutionActorUser,
		protocol.ExecutionActorAgent,
		protocol.ExecutionActorRuntime,
		protocol.ExecutionActorSystem:
	default:
		return fmt.Errorf("%w: actor kind %q is invalid", ErrInvariant, meta.ActorKind)
	}
	return nil
}

func validateExpectedVersion(value int64, name string) error {
	if value <= 0 {
		return fmt.Errorf("%w: %s must be positive", ErrVersionConflict, name)
	}
	return nil
}

type mutation struct {
	tx              *sql.Tx
	executionID     string
	commandID       string
	expectedVersion int64
	eventType       protocol.ExecutionEventType
	replayed        bool
}

func (r *Repository) beginMutation(
	ctx context.Context,
	executionID string,
	expectedVersion int64,
	meta CommandMeta,
	eventType protocol.ExecutionEventType,
	reopenCompleted ...bool,
) (*mutation, error) {
	executionID = strings.TrimSpace(executionID)
	if executionID == "" {
		return nil, fmt.Errorf("%w: execution id is required", ErrInvariant)
	}
	if err := validateExpectedVersion(expectedVersion, "expected execution version"); err != nil {
		return nil, err
	}
	if err := validateMeta(meta); err != nil {
		return nil, err
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	value := &mutation{
		tx:              tx,
		executionID:     executionID,
		commandID:       strings.TrimSpace(meta.CommandID),
		expectedVersion: expectedVersion,
		eventType:       eventType,
	}
	existing, err := r.findEventByCommand(ctx, tx, executionID, value.commandID)
	if err != nil {
		_ = tx.Rollback()
		return nil, err
	}
	if existing != nil {
		if existing.Type != eventType {
			_ = tx.Rollback()
			return nil, fmt.Errorf("%w: command %q was recorded as %q", ErrCommandConflict, value.commandID, existing.Type)
		}
		value.replayed = true
		return value, nil
	}
	statusFence := "status IN ('active', 'waiting', 'paused')"
	if len(reopenCompleted) > 0 && reopenCompleted[0] {
		statusFence = "status IN ('active', 'waiting', 'paused', 'completed', 'failed', 'cancelled')"
	}
	result, err := tx.ExecContext(ctx, `
UPDATE executions
SET version = version + 1,
    updated_at = `+r.bind(1)+`
WHERE execution_id = `+r.bind(2)+`
  AND version = `+r.bind(3)+`
  AND `+statusFence,
		r.timestamp(r.currentTime()),
		executionID,
		expectedVersion,
	)
	if err != nil {
		_ = tx.Rollback()
		return nil, err
	}
	affected, err := result.RowsAffected()
	if err != nil {
		_ = tx.Rollback()
		return nil, err
	}
	if affected != 1 {
		_ = tx.Rollback()
		existing, findErr := r.findEventByCommand(ctx, r.db, executionID, value.commandID)
		if findErr != nil {
			return nil, findErr
		}
		if existing != nil {
			if existing.Type != eventType {
				return nil, fmt.Errorf("%w: command %q was recorded as %q", ErrCommandConflict, value.commandID, existing.Type)
			}
			value.replayed = true
			value.tx = nil
			return value, nil
		}
		return nil, ErrVersionConflict
	}
	return value, nil
}

// runMutation 在统一事务与自动回滚边界内执行 Execution 变更并写入审计事件。
func (r *Repository) runMutation(
	ctx context.Context,
	executionID string,
	expectedVersion int64,
	meta CommandMeta,
	eventType protocol.ExecutionEventType,
	fn func(tx *sql.Tx) (protocol.ExecutionEvent, error),
	reopenCompleted ...bool,
) (*protocol.ExecutionSnapshot, error) {
	m, err := r.beginMutation(ctx, executionID, expectedVersion, meta, eventType, reopenCompleted...)
	if err != nil {
		return nil, err
	}
	defer r.abortMutation(m)
	if m.replayed {
		return r.finishMutation(ctx, m, meta, protocol.ExecutionEvent{})
	}
	event, err := fn(m.tx)
	if err != nil {
		return nil, err
	}
	return r.finishMutation(ctx, m, meta, event)
}

func (r *Repository) finishMutation(
	ctx context.Context,
	value *mutation,
	meta CommandMeta,
	event protocol.ExecutionEvent,
) (*protocol.ExecutionSnapshot, error) {
	if value.replayed {
		if value.tx != nil {
			_ = value.tx.Rollback()
			value.tx = nil
		}
		return r.GetSnapshot(ctx, value.executionID)
	}
	event = r.commandEvent(value.executionID, value.eventType, meta, event)
	if err := r.insertEvent(ctx, value.tx, event); err != nil {
		r.abortMutation(value)
		return nil, err
	}
	if event.Type == protocol.ExecutionEventAcceptanceRecorded || event.Type == protocol.ExecutionEventStatusChanged {
		if _, err := r.exec(ctx, value.tx, `UPDATE execution_dispatch_policies SET next_attempt_at=? WHERE execution_id=? AND state IN ('pending','assigned')`, r.timestamp(r.currentTime()), value.executionID); err != nil {
			r.abortMutation(value)
			return nil, err
		}
	}
	if err := value.tx.Commit(); err != nil {
		return nil, err
	}
	value.tx = nil
	return r.GetSnapshot(ctx, value.executionID)
}

// commandEvent 用 command 元数据补全实体事件的审计身份。
func (r *Repository) commandEvent(
	executionID string,
	eventType protocol.ExecutionEventType,
	meta CommandMeta,
	event protocol.ExecutionEvent,
) protocol.ExecutionEvent {
	event.ID = strings.TrimSpace(meta.EventID)
	event.ExecutionID = executionID
	event.Type = eventType
	event.CommandID = strings.TrimSpace(meta.CommandID)
	event.ActorKind = meta.ActorKind
	event.ActorID = meta.ActorID
	event.RootRoundID = meta.RootRoundID
	event.RuntimeRoundID = meta.RuntimeRoundID
	event.AgentRoundID = meta.AgentRoundID
	event.Payload = meta.Payload
	event.CreatedAt = timeOr(meta.CreatedAt, r.currentTime())
	return event
}

func (r *Repository) abortMutation(value *mutation) {
	if value != nil && value.tx != nil {
		_ = value.tx.Rollback()
		value.tx = nil
	}
}

func (r *Repository) insertEvent(
	ctx context.Context,
	tx *sql.Tx,
	event protocol.ExecutionEvent,
) error {
	if event.ID == "" || event.ExecutionID == "" || event.CommandID == "" ||
		event.EntityID == "" || event.EntityVersion <= 0 {
		return fmt.Errorf("%w: execution event identity is incomplete", ErrInvariant)
	}
	payloadJSON, err := marshalMap(event.Payload)
	if err != nil {
		return fmt.Errorf("marshal execution event payload: %w", err)
	}
	if err = r.queryRow(ctx, tx, `SELECT COALESCE(MAX(sequence), 0) + 1 FROM execution_events WHERE execution_id = ?`, event.ExecutionID).Scan(&event.Sequence); err != nil {
		return err
	}
	_, err = r.exec(ctx, tx, `
INSERT INTO execution_events (
    event_id, execution_id, sequence, command_id, event_type,
    entity_type, entity_id, entity_version, actor_kind, actor_id,
    goal_id, plan_id, work_item_id, spec_id, assignment_id,
    dispatch_id, attempt_id, submission_id, review_dispatch_id, acceptance_id,
    root_round_id, runtime_round_id, agent_round_id, payload_json, created_at
) VALUES (`+storage.Placeholders(23)+`,`+r.jsonPlaceholder()+`,?)`,
		event.ID, event.ExecutionID, event.Sequence, event.CommandID, event.Type,
		event.EntityType, event.EntityID, event.EntityVersion, event.ActorKind, nullString(event.ActorID),
		nullString(event.GoalID), nullString(event.PlanID), nullString(event.WorkItemID), nullString(event.SpecID),
		nullString(event.AssignmentID), nullString(event.DispatchID), nullString(event.AttemptID),
		nullString(event.SubmissionID), nullString(event.ReviewDispatchID), nullString(event.AcceptanceID), nullString(event.RootRoundID),
		nullString(event.RuntimeRoundID), nullString(event.AgentRoundID), payloadJSON, r.timestamp(event.CreatedAt),
	)
	return err
}

func (r *Repository) findEventByCommand(
	ctx context.Context,
	queryer sqlQueryer,
	executionID string,
	commandID string,
) (*protocol.ExecutionEvent, error) {
	return storage.QueryOne(ctx, queryer, r.dialect,
		eventSelect(r.dialect.JSONText("payload_json"))+` WHERE execution_id = ? AND command_id = ?`,
		scanEvent, executionID, commandID,
	)
}
