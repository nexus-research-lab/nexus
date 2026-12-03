// INPUT: owner 作用域内的线程写入、改标题、按条件的生命周期迁移与最近回复记录。
// OUTPUT: 线程行；按项目、按对话标识读取；排队队首与当日新建数。
// POS: project_threads 的唯一 SQL 边界；生命周期只经条件更新推进，并发下只有一方迁移成功。
package project

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"github.com/nexus-research-lab/nexus/internal/protocol"
)

// Thread 是项目里的一条线程；ConversationID 标识线程对话，session key 为 agent:<main_agent_id>:ws:dm:<ConversationID>。
type Thread struct {
	ThreadID       string
	OwnerUserID    string
	ProjectID      string
	ConversationID string
	Title          string
	State          protocol.ProjectThreadState
	CreatedBy      protocol.ProjectThreadCreatedBy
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

const threadColumns = `thread_id, owner_user_id, project_id, conversation_id, title, state, created_by, task, user_quotes, last_reply, last_round_id, created_at, updated_at`

// CreateThread 写入新线程；项目不存在时返回 ErrNotFound。
func (r *Repository) CreateThread(ctx context.Context, value Thread) error {
	return r.inTx(ctx, func(tx *sql.Tx) error {
		if _, err := r.get(ctx, tx, value.OwnerUserID, value.ProjectID); err != nil {
			return err
		}
		quotes, err := json.Marshal(append([]string{}, value.UserQuotes...))
		if err != nil {
			return err
		}
		d := r.dialect
		_, err = tx.ExecContext(ctx, `INSERT INTO project_threads (`+threadColumns+`) VALUES (`+d.BindList(13)+`)`,
			value.ThreadID, value.OwnerUserID, value.ProjectID, value.ConversationID, value.Title, value.State,
			value.CreatedBy, value.Task, string(quotes), value.LastReply, value.LastRoundID,
			d.TimestampValue(value.CreatedAt), d.TimestampValue(value.UpdatedAt))
		return err
	})
}

// GetThread 读取 owner 项目里的一条线程。
func (r *Repository) GetThread(ctx context.Context, ownerUserID string, projectID string, threadID string) (Thread, error) {
	d := r.dialect
	return scanThreadRow(r.db.QueryRowContext(ctx, `SELECT `+threadColumns+` FROM project_threads WHERE owner_user_id = `+
		d.Bind(1)+` AND project_id = `+d.Bind(2)+` AND thread_id = `+d.Bind(3), ownerUserID, projectID, threadID))
}

// GetThreadByConversation 按线程对话标识读取 owner 的线程。
func (r *Repository) GetThreadByConversation(ctx context.Context, ownerUserID string, conversationID string) (Thread, error) {
	d := r.dialect
	return scanThreadRow(r.db.QueryRowContext(ctx, `SELECT `+threadColumns+` FROM project_threads WHERE owner_user_id = `+
		d.Bind(1)+` AND conversation_id = `+d.Bind(2), ownerUserID, conversationID))
}

// ListThreads 按开线程的先后列出 owner 项目的全部线程。
func (r *Repository) ListThreads(ctx context.Context, ownerUserID string, projectID string) ([]Thread, error) {
	d := r.dialect
	rows, err := r.db.QueryContext(ctx, `SELECT `+threadColumns+` FROM project_threads WHERE owner_user_id = `+
		d.Bind(1)+` AND project_id = `+d.Bind(2)+` ORDER BY created_at, thread_id`, ownerUserID, projectID)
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

// CountThreadsCreatedSince 统计项目自 since 起新建的线程数，用于每日上限。
func (r *Repository) CountThreadsCreatedSince(ctx context.Context, ownerUserID string, projectID string, since time.Time) (int, error) {
	d := r.dialect
	var count int
	err := r.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM project_threads WHERE owner_user_id = `+d.Bind(1)+
		` AND project_id = `+d.Bind(2)+` AND created_at >= `+d.Bind(3), ownerUserID, projectID, d.TimestampValue(since)).Scan(&count)
	return count, err
}

// TransitionThread 只在线程处于 from 之一时迁到 to，返回是否迁移成功。
func (r *Repository) TransitionThread(
	ctx context.Context,
	ownerUserID string,
	threadID string,
	from []protocol.ProjectThreadState,
	to protocol.ProjectThreadState,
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
	result, err := r.db.ExecContext(ctx, `UPDATE project_threads SET state = `+d.Bind(1)+`, updated_at = `+d.Bind(2)+
		` WHERE owner_user_id = `+d.Bind(3)+` AND thread_id = `+d.Bind(4)+` AND state IN (`+placeholders+`)`, args...)
	if err != nil {
		return false, err
	}
	affected, err := result.RowsAffected()
	return affected > 0, err
}

// RenameThread 改线程标题。
func (r *Repository) RenameThread(ctx context.Context, ownerUserID string, threadID string, title string) error {
	d := r.dialect
	_, err := r.db.ExecContext(ctx, `UPDATE project_threads SET title = `+d.Bind(1)+`, updated_at = `+d.Bind(2)+
		` WHERE owner_user_id = `+d.Bind(3)+` AND thread_id = `+d.Bind(4),
		title, d.TimestampValue(time.Now().UTC()), ownerUserID, threadID)
	return err
}

// RecordThreadReply 记下线程一轮结束时给用户看的回复；同一轮重复记录无副作用。
func (r *Repository) RecordThreadReply(ctx context.Context, ownerUserID string, threadID string, roundID string, reply string) error {
	d := r.dialect
	_, err := r.db.ExecContext(ctx, `UPDATE project_threads SET last_reply = `+d.Bind(1)+`, last_round_id = `+d.Bind(2)+
		`, updated_at = `+d.Bind(3)+` WHERE owner_user_id = `+d.Bind(4)+` AND thread_id = `+d.Bind(5),
		reply, roundID, d.TimestampValue(time.Now().UTC()), ownerUserID, threadID)
	return err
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
	var quotes string
	err := scanner.Scan(&value.ThreadID, &value.OwnerUserID, &value.ProjectID, &value.ConversationID, &value.Title,
		&value.State, &value.CreatedBy, &value.Task, &quotes, &value.LastReply, &value.LastRoundID, &value.CreatedAt, &value.UpdatedAt)
	if err != nil {
		return value, err
	}
	return value, json.Unmarshal([]byte(quotes), &value.UserQuotes)
}
