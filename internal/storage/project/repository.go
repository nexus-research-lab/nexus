// INPUT: owner 作用域内的项目写入、带 revision 的修改与附加上下文条目。
// OUTPUT: 项目与条目的行；工作目录冲突、revision 冲突与不存在分别以哨兵错误返回。
// POS: projects / project_context_items 的唯一 SQL 边界（线程在 storage/thread，删除项目时在同一事务里清掉项目线程）；并发正确性来自唯一约束与条件更新。
package project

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

// Repository 读写 projects 与 project_context_items。
type Repository struct {
	db      *sql.DB
	dialect storage.SQLDialect
}

// NewRepository 创建 Project 仓储。
func NewRepository(cfg config.Config, db *sql.DB) *Repository {
	return &Repository{db: db, dialect: storage.NewSQLDialect(cfg.DatabaseDriver)}
}

type queryer interface {
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

const projectColumns = `project_id, owner_user_id, work_dir, name, goal, instructions, status, work_dir_state, settings, conversation_id, revision, created_at, updated_at`

// Create 写入新项目；同一 owner 下工作目录已被占用时返回 ErrWorkDirTaken。
func (r *Repository) Create(ctx context.Context, value Project) error {
	settings, err := json.Marshal(value.Settings)
	if err != nil {
		return err
	}
	return r.inTx(ctx, func(tx *sql.Tx) error {
		if err := r.ensureWorkDirFree(ctx, tx, value.OwnerUserID, value.WorkDir, ""); err != nil {
			return err
		}
		d := r.dialect
		_, err := tx.ExecContext(ctx, `INSERT INTO projects (`+projectColumns+`) VALUES (`+d.BindList(13)+`)`,
			value.ProjectID, value.OwnerUserID, value.WorkDir, value.Name, value.Goal, value.Instructions,
			value.Status, value.WorkDirState, string(settings), value.ConversationID, value.Revision,
			d.TimestampValue(value.CreatedAt), d.TimestampValue(value.UpdatedAt))
		return err
	})
}

// Get 读取 owner 的一个项目。
func (r *Repository) Get(ctx context.Context, ownerUserID string, projectID string) (Project, error) {
	return r.get(ctx, r.db, ownerUserID, projectID)
}

// GetByConversation 按协调者对话标识读取 owner 的项目。
func (r *Repository) GetByConversation(ctx context.Context, ownerUserID string, conversationID string) (Project, error) {
	d := r.dialect
	value, err := scanProject(r.db.QueryRowContext(ctx, `SELECT `+projectColumns+` FROM projects WHERE owner_user_id = `+
		d.Bind(1)+` AND conversation_id = `+d.Bind(2), ownerUserID, conversationID))
	if errors.Is(err, sql.ErrNoRows) {
		return Project{}, ErrNotFound
	}
	return value, err
}

// List 按最近更新倒序列出 owner 的全部项目，已归档的由调用方过滤。
func (r *Repository) List(ctx context.Context, ownerUserID string) ([]Project, error) {
	rows, err := r.db.QueryContext(ctx, `SELECT `+projectColumns+` FROM projects WHERE owner_user_id = `+
		r.dialect.Bind(1)+` ORDER BY updated_at DESC, project_id`, ownerUserID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanProjects(rows)
}

// ListAllActiveForMaintenance 跨 owner 列出全部处于 active 状态的项目，供后台自动记忆整理使用。
// 暂停与归档项目在此过滤掉，不进入整理调度。
func (r *Repository) ListAllActiveForMaintenance(ctx context.Context) ([]Project, error) {
	rows, err := r.db.QueryContext(ctx, `SELECT `+projectColumns+` FROM projects WHERE status = `+
		r.dialect.Bind(1)+` ORDER BY updated_at DESC, project_id`, protocol.ProjectStatusActive)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanProjects(rows)
}

func scanProjects(rows *sql.Rows) ([]Project, error) {
	result := make([]Project, 0)
	for rows.Next() {
		value, scanErr := scanProject(rows)
		if scanErr != nil {
			return nil, scanErr
		}
		result = append(result, value)
	}
	return result, rows.Err()
}

// Update 在 expectedRevision 匹配时整行覆盖可改字段并推进 revision，返回更新后的行。
func (r *Repository) Update(ctx context.Context, value Project, expectedRevision int64) (Project, error) {
	settings, err := json.Marshal(value.Settings)
	if err != nil {
		return Project{}, err
	}
	var updated Project
	err = r.inTx(ctx, func(tx *sql.Tx) error {
		if err := r.ensureWorkDirFree(ctx, tx, value.OwnerUserID, value.WorkDir, value.ProjectID); err != nil {
			return err
		}
		d := r.dialect
		result, err := tx.ExecContext(ctx, `UPDATE projects SET work_dir = `+d.Bind(1)+`, name = `+d.Bind(2)+
			`, goal = `+d.Bind(3)+`, instructions = `+d.Bind(4)+`, status = `+d.Bind(5)+`, work_dir_state = `+d.Bind(6)+
			`, settings = `+d.Bind(7)+`, revision = revision + 1, updated_at = `+d.Bind(8)+
			` WHERE owner_user_id = `+d.Bind(9)+` AND project_id = `+d.Bind(10)+` AND revision = `+d.Bind(11),
			value.WorkDir, value.Name, value.Goal, value.Instructions, value.Status, value.WorkDirState,
			string(settings), d.TimestampValue(time.Now().UTC()), value.OwnerUserID, value.ProjectID, expectedRevision)
		if err != nil {
			return err
		}
		if affected, err := result.RowsAffected(); err != nil {
			return err
		} else if affected == 0 {
			if _, err := r.get(ctx, tx, value.OwnerUserID, value.ProjectID); err != nil {
				return err
			}
			return ErrRevisionConflict
		}
		updated, err = r.get(ctx, tx, value.OwnerUserID, value.ProjectID)
		return err
	})
	return updated, err
}

// SetWorkDirState 记录探测到的目录状态；它是运行时事实，不推进 revision，避免打断用户的并发编辑。
func (r *Repository) SetWorkDirState(ctx context.Context, ownerUserID string, projectID string, state protocol.ProjectWorkDirState) error {
	d := r.dialect
	_, err := r.db.ExecContext(ctx, `UPDATE projects SET work_dir_state = `+d.Bind(1)+
		` WHERE owner_user_id = `+d.Bind(2)+` AND project_id = `+d.Bind(3), state, ownerUserID, projectID)
	return err
}

// Delete 在一个事务里删除项目行及其附加上下文条目与线程；文件由调用方随项目状态目录一起删除。
func (r *Repository) Delete(ctx context.Context, ownerUserID string, projectID string) error {
	return r.inTx(ctx, func(tx *sql.Tx) error {
		if _, err := r.get(ctx, tx, ownerUserID, projectID); err != nil {
			return err
		}
		d := r.dialect
		if _, err := tx.ExecContext(ctx, `DELETE FROM project_context_items WHERE project_id = `+d.Bind(1), projectID); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM threads WHERE scope_kind = 'project' AND project_id = `+d.Bind(1), projectID); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `DELETE FROM projects WHERE owner_user_id = `+d.Bind(1)+
			` AND project_id = `+d.Bind(2), ownerUserID, projectID)
		return err
	})
}

const contextItemColumns = `i.item_id, i.project_id, i.label, i.blob_ref, i.size, i.created_at, i.updated_at`

// ListContextItems 按上传先后列出 owner 项目的附加上下文条目。
func (r *Repository) ListContextItems(ctx context.Context, ownerUserID string, projectID string) ([]ContextItem, error) {
	d := r.dialect
	rows, err := r.db.QueryContext(ctx, `SELECT `+contextItemColumns+` FROM project_context_items i
JOIN projects p ON p.project_id = i.project_id
WHERE p.owner_user_id = `+d.Bind(1)+` AND i.project_id = `+d.Bind(2)+` ORDER BY i.created_at, i.item_id`,
		ownerUserID, projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := make([]ContextItem, 0)
	for rows.Next() {
		var item ContextItem
		if err = rows.Scan(&item.ItemID, &item.ProjectID, &item.Label, &item.BlobRef, &item.Size,
			&item.CreatedAt, &item.UpdatedAt); err != nil {
			return nil, err
		}
		result = append(result, item)
	}
	return result, rows.Err()
}

// AddContextItem 在 owner 的项目下追加一个条目。
func (r *Repository) AddContextItem(ctx context.Context, ownerUserID string, item ContextItem) error {
	return r.inTx(ctx, func(tx *sql.Tx) error {
		if _, err := r.get(ctx, tx, ownerUserID, item.ProjectID); err != nil {
			return err
		}
		d := r.dialect
		_, err := tx.ExecContext(ctx, `INSERT INTO project_context_items (item_id, project_id, label, blob_ref, size, created_at, updated_at) VALUES (`+
			d.BindList(7)+`)`, item.ItemID, item.ProjectID, item.Label, item.BlobRef, item.Size,
			d.TimestampValue(item.CreatedAt), d.TimestampValue(item.UpdatedAt))
		return err
	})
}

// DeleteContextItem 删除一个条目并返回它，供调用方删除文件副本。
func (r *Repository) DeleteContextItem(ctx context.Context, ownerUserID string, projectID string, itemID string) (ContextItem, error) {
	var item ContextItem
	err := r.inTx(ctx, func(tx *sql.Tx) error {
		d := r.dialect
		err := tx.QueryRowContext(ctx, `SELECT `+contextItemColumns+` FROM project_context_items i
JOIN projects p ON p.project_id = i.project_id
WHERE p.owner_user_id = `+d.Bind(1)+` AND i.project_id = `+d.Bind(2)+` AND i.item_id = `+d.Bind(3),
			ownerUserID, projectID, itemID).Scan(&item.ItemID, &item.ProjectID, &item.Label, &item.BlobRef,
			&item.Size, &item.CreatedAt, &item.UpdatedAt)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `DELETE FROM project_context_items WHERE item_id = `+d.Bind(1), itemID)
		return err
	})
	return item, err
}

func (r *Repository) get(ctx context.Context, q queryer, ownerUserID string, projectID string) (Project, error) {
	d := r.dialect
	value, err := scanProject(q.QueryRowContext(ctx, `SELECT `+projectColumns+` FROM projects WHERE owner_user_id = `+
		d.Bind(1)+` AND project_id = `+d.Bind(2), ownerUserID, projectID))
	if errors.Is(err, sql.ErrNoRows) {
		return Project{}, ErrNotFound
	}
	return value, err
}

// ensureWorkDirFree 在同一事务里查重；唯一约束仍是并发下的最终兜底。
func (r *Repository) ensureWorkDirFree(ctx context.Context, tx *sql.Tx, ownerUserID string, workDir string, selfID string) error {
	d := r.dialect
	var existing string
	err := tx.QueryRowContext(ctx, `SELECT project_id FROM projects WHERE owner_user_id = `+d.Bind(1)+
		` AND work_dir = `+d.Bind(2)+` AND project_id <> `+d.Bind(3), ownerUserID, workDir, selfID).Scan(&existing)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	return ErrWorkDirTaken
}

func (r *Repository) inTx(ctx context.Context, fn func(*sql.Tx) error) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if err = fn(tx); err != nil {
		return err
	}
	return tx.Commit()
}

func scanProject(scanner interface{ Scan(...any) error }) (Project, error) {
	var (
		value    Project
		settings string
	)
	if err := scanner.Scan(&value.ProjectID, &value.OwnerUserID, &value.WorkDir, &value.Name, &value.Goal,
		&value.Instructions, &value.Status, &value.WorkDirState, &settings, &value.ConversationID, &value.Revision,
		&value.CreatedAt, &value.UpdatedAt); err != nil {
		return Project{}, err
	}
	if err := json.Unmarshal([]byte(settings), &value.Settings); err != nil {
		return Project{}, err
	}
	return value, nil
}
