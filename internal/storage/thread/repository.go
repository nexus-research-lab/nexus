// INPUT: owner 与作用域内的线程写入、改标题、按条件的生命周期迁移与最近回复记录。
// OUTPUT: 线程行；按作用域、按线程、按对话标识读取；当日新建数。
// POS: threads 的唯一 SQL 边界；生命周期只经条件更新推进，并发下只有一方迁移成功。
package thread

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"github.com/nexus-research-lab/nexus/internal/config"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	"github.com/nexus-research-lab/nexus/internal/storage"
)

// ErrNotFound 表示 owner 的作用域里没有该线程。
var ErrNotFound = errors.New("thread not found")

// Thread 是一条常驻线程；ConversationID 标识线程对话，session key 为 agent:<main_agent_id>:ws:dm:<ConversationID>。
type Thread struct {
	ThreadID       string
	OwnerUserID    string
	Scope          protocol.ThreadScope
	ConversationID string
	Title          string
	State          protocol.ThreadState
	CreatedBy      protocol.ThreadCreatedBy
	// Task 是开线程时的任务说明；排队的线程在启动时才把它交给线程。
	Task string
	// UserQuotes 是随任务附上的用户原话。
	UserQuotes []string
	// LastReply 是线程最近一轮给用户看的回复；LastRoundID 是那一轮的 round_id。
	LastReply   string
	LastRoundID string
	CreatedAt   time.Time
	UpdatedAt   time.Time
}

// Repository 读写 threads。
type Repository struct {
	db      *sql.DB
	dialect storage.SQLDialect
}

// NewRepository 创建线程仓储。
func NewRepository(cfg config.Config, db *sql.DB) *Repository {
	return &Repository{db: db, dialect: storage.NewSQLDialect(cfg.DatabaseDriver)}
}

const threadColumns = `thread_id, owner_user_id, scope_kind, project_id, conversation_id, title, state, created_by, task, user_quotes, last_reply, last_round_id, created_at, updated_at`

// Create 写入新线程。
func (r *Repository) Create(ctx context.Context, value Thread) error {
	quotes, err := json.Marshal(append([]string{}, value.UserQuotes...))
	if err != nil {
		return err
	}
	d := r.dialect
	_, err = r.db.ExecContext(ctx, `INSERT INTO threads (`+threadColumns+`) VALUES (`+d.BindList(14)+`)`,
		value.ThreadID, value.OwnerUserID, value.Scope.Kind, nullableProjectID(value.Scope), value.ConversationID,
		value.Title, value.State, value.CreatedBy, value.Task, string(quotes), value.LastReply, value.LastRoundID,
		d.TimestampValue(value.CreatedAt), d.TimestampValue(value.UpdatedAt))
	return err
}

// Delete 删除一条线程；只用于撤回刚写入、但没能启动的线程。
func (r *Repository) Delete(ctx context.Context, ownerUserID string, threadID string) error {
	d := r.dialect
	_, err := r.db.ExecContext(ctx, `DELETE FROM threads WHERE owner_user_id = `+d.Bind(1)+` AND thread_id = `+d.Bind(2), ownerUserID, threadID)
	return err
}

// Get 读取 owner 作用域里的一条线程；不在该作用域时返回 ErrNotFound，调用方不能跨作用域操作线程。
func (r *Repository) Get(ctx context.Context, ownerUserID string, scope protocol.ThreadScope, threadID string) (Thread, error) {
	d := r.dialect
	where, args := r.scopeWhere(ownerUserID, scope)
	args = append(args, threadID)
	return scanThreadRow(r.db.QueryRowContext(ctx, `SELECT `+threadColumns+` FROM threads WHERE `+where+
		` AND thread_id = `+d.Bind(len(args)), args...))
}

// GetByConversation 按线程对话标识读取 owner 的线程。
func (r *Repository) GetByConversation(ctx context.Context, ownerUserID string, conversationID string) (Thread, error) {
	d := r.dialect
	return scanThreadRow(r.db.QueryRowContext(ctx, `SELECT `+threadColumns+` FROM threads WHERE owner_user_id = `+
		d.Bind(1)+` AND conversation_id = `+d.Bind(2), ownerUserID, conversationID))
}

// List 按开线程的先后列出 owner 作用域里的全部线程。
func (r *Repository) List(ctx context.Context, ownerUserID string, scope protocol.ThreadScope) ([]Thread, error) {
	where, args := r.scopeWhere(ownerUserID, scope)
	rows, err := r.db.QueryContext(ctx, `SELECT `+threadColumns+` FROM threads WHERE `+where+` ORDER BY created_at, thread_id`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := make([]Thread, 0)
	for rows.Next() {
		value, scanErr := scanThread(rows)
		if scanErr != nil {
			return nil, scanErr
		}
		result = append(result, value)
	}
	return result, rows.Err()
}

// CountCreatedSince 统计作用域自 since 起新建的线程数，用于每日上限。
func (r *Repository) CountCreatedSince(ctx context.Context, ownerUserID string, scope protocol.ThreadScope, since time.Time) (int, error) {
	d := r.dialect
	where, args := r.scopeWhere(ownerUserID, scope)
	args = append(args, d.TimestampValue(since))
	var count int
	err := r.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM threads WHERE `+where+` AND created_at >= `+d.Bind(len(args)), args...).Scan(&count)
	return count, err
}

// Transition 只在线程处于 from 之一时迁到 to，返回是否迁移成功。
func (r *Repository) Transition(
	ctx context.Context,
	ownerUserID string,
	threadID string,
	from []protocol.ThreadState,
	to protocol.ThreadState,
) (bool, error) {
	if len(from) == 0 {
		return false, nil
	}
	d := r.dialect
	args := []any{to, d.TimestampValue(time.Now().UTC()), ownerUserID, threadID}
	placeholders := ""
	for index, state := range from {
		if index > 0 {
			placeholders += ", "
		}
		args = append(args, state)
		placeholders += d.Bind(len(args))
	}
	result, err := r.db.ExecContext(ctx, `UPDATE threads SET state = `+d.Bind(1)+`, updated_at = `+d.Bind(2)+
		` WHERE owner_user_id = `+d.Bind(3)+` AND thread_id = `+d.Bind(4)+` AND state IN (`+placeholders+`)`, args...)
	if err != nil {
		return false, err
	}
	affected, err := result.RowsAffected()
	return affected > 0, err
}

// Rename 改线程标题。
func (r *Repository) Rename(ctx context.Context, ownerUserID string, threadID string, title string) error {
	d := r.dialect
	_, err := r.db.ExecContext(ctx, `UPDATE threads SET title = `+d.Bind(1)+`, updated_at = `+d.Bind(2)+
		` WHERE owner_user_id = `+d.Bind(3)+` AND thread_id = `+d.Bind(4),
		title, d.TimestampValue(time.Now().UTC()), ownerUserID, threadID)
	return err
}

// RecordReply 记下线程一轮结束时给用户看的回复；同一轮重复记录无副作用。
func (r *Repository) RecordReply(ctx context.Context, ownerUserID string, threadID string, roundID string, reply string) error {
	d := r.dialect
	_, err := r.db.ExecContext(ctx, `UPDATE threads SET last_reply = `+d.Bind(1)+`, last_round_id = `+d.Bind(2)+
		`, updated_at = `+d.Bind(3)+` WHERE owner_user_id = `+d.Bind(4)+` AND thread_id = `+d.Bind(5),
		reply, roundID, d.TimestampValue(time.Now().UTC()), ownerUserID, threadID)
	return err
}

// scopeWhere 渲染 owner 与作用域条件；主窗口作用域的 project_id 为空。
func (r *Repository) scopeWhere(ownerUserID string, scope protocol.ThreadScope) (string, []any) {
	d := r.dialect
	if scope.Kind == protocol.ThreadScopeProject {
		return `owner_user_id = ` + d.Bind(1) + ` AND scope_kind = ` + d.Bind(2) + ` AND project_id = ` + d.Bind(3),
			[]any{ownerUserID, scope.Kind, scope.ProjectID}
	}
	return `owner_user_id = ` + d.Bind(1) + ` AND scope_kind = ` + d.Bind(2) + ` AND project_id IS NULL`,
		[]any{ownerUserID, scope.Kind}
}

func nullableProjectID(scope protocol.ThreadScope) any {
	if scope.Kind != protocol.ThreadScopeProject {
		return nil
	}
	return scope.ProjectID
}

func scanThreadRow(row *sql.Row) (Thread, error) {
	value, err := scanThread(row)
	if errors.Is(err, sql.ErrNoRows) {
		return Thread{}, ErrNotFound
	}
	return value, err
}

func scanThread(scanner interface{ Scan(...any) error }) (Thread, error) {
	var value Thread
	var projectID sql.NullString
	var quotes string
	err := scanner.Scan(&value.ThreadID, &value.OwnerUserID, &value.Scope.Kind, &projectID, &value.ConversationID, &value.Title,
		&value.State, &value.CreatedBy, &value.Task, &quotes, &value.LastReply, &value.LastRoundID, &value.CreatedAt, &value.UpdatedAt)
	if err != nil {
		return value, err
	}
	value.Scope.ProjectID = projectID.String
	return value, json.Unmarshal([]byte(quotes), &value.UserQuotes)
}
