// INPUT: 已验证的 WorkGraph 沉淀 aggregate、owner/name 查询与 SQL 方言。
// OUTPUT: 原子持久化的 workflow、节点和依赖；owner scope 外一律不可见。
// POS: 可复用 WorkGraph 沉淀的关系数据库边界。
package workgraphworkflow

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/config"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	"github.com/nexus-research-lab/nexus/internal/storage"
)

// Repository 持久化 WorkGraph 沉淀 aggregate。
type Repository struct {
	db      *sql.DB
	dialect storage.SQLDialect
}

// NewRepository 创建跨 SQLite/PostgreSQL 的 Workflow repository。
func NewRepository(cfg config.Config, db *sql.DB) *Repository {
	return &Repository{db: db, dialect: storage.NewSQLDialect(cfg.DatabaseDriver)}
}

// Create 原子写入 Workflow、节点与依赖。
func (r *Repository) Create(ctx context.Context, workflow protocol.WorkGraphWorkflow) (*protocol.WorkGraphWorkflow, error) {
	if err := storage.WithTx(ctx, r.db, func(tx *sql.Tx) error {
		return r.createWorkflow(ctx, tx, workflow)
	}); err != nil {
		return nil, err
	}
	return r.GetByID(ctx, workflow.OwnerUserID, workflow.ID)
}

func (r *Repository) createWorkflow(ctx context.Context, tx *sql.Tx, workflow protocol.WorkGraphWorkflow) error {
	criteriaJSON, parametersJSON, artifactContractJSON, err := encodeWorkflowJSONFields(workflow)
	if err != nil {
		return err
	}
	jp := r.dialect.JSONPlaceholder()
	if err = storage.ExecOnly(ctx, tx, r.dialect, `
INSERT INTO workgraph_workflows (
    workflow_id, owner_user_id, slash_name, title, description,
    source_execution_id, source_session_key, objective,
    completion_criteria_json, artifact_contract_json, version, created_at, updated_at, parameters_json
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, `+jp+`, `+jp+`, ?, ?, ?, ?)`,
		workflow.ID, workflow.OwnerUserID, workflow.SlashName, workflow.Title, storage.NullString(workflow.Description),
		workflow.SourceExecutionID, workflow.SourceSessionKey, workflow.Objective,
		criteriaJSON, artifactContractJSON, workflow.Version,
		r.timestamp(workflow.CreatedAt), r.timestamp(workflow.UpdatedAt), parametersJSON,
	); err != nil {
		return err
	}
	return r.insertWorkflowGraph(ctx, tx, workflow)
}

// Update 以 aggregate version CAS 原子替换命名图语义、节点和依赖。
func (r *Repository) Update(ctx context.Context, workflow protocol.WorkGraphWorkflow) (*protocol.WorkGraphWorkflow, error) {
	if err := storage.WithTx(ctx, r.db, func(tx *sql.Tx) error {
		return r.updateWorkflow(ctx, tx, workflow)
	}); err != nil {
		return nil, err
	}
	return r.GetByID(ctx, workflow.OwnerUserID, workflow.ID)
}

func (r *Repository) updateWorkflow(ctx context.Context, tx *sql.Tx, workflow protocol.WorkGraphWorkflow) error {
	if workflow.Version <= 1 {
		return errors.New("updated WorkGraph workflow requires version > 1")
	}
	criteriaJSON, parametersJSON, artifactContractJSON, err := encodeWorkflowJSONFields(workflow)
	if err != nil {
		return err
	}
	jp := r.dialect.JSONPlaceholder()
	affected, err := storage.ExecAffected(ctx, tx, r.dialect, `
UPDATE workgraph_workflows
SET slash_name = ?, title = ?, description = ?,
    source_execution_id = ?, source_session_key = ?,
    objective = ?, completion_criteria_json = `+jp+`,
    artifact_contract_json = `+jp+`, version = ?, updated_at = ?, parameters_json = ?
WHERE owner_user_id = ? AND workflow_id = ? AND version = ?`,
		workflow.SlashName, workflow.Title, storage.NullString(workflow.Description),
		workflow.SourceExecutionID, workflow.SourceSessionKey, workflow.Objective,
		criteriaJSON, artifactContractJSON, workflow.Version, r.timestamp(workflow.UpdatedAt),
		parametersJSON, workflow.OwnerUserID, workflow.ID, workflow.Version-1,
	)
	if err != nil {
		return err
	}
	if affected != 1 {
		return ErrRevisionConflict
	}
	if err = storage.ExecOnly(ctx, tx, r.dialect, `DELETE FROM workgraph_workflow_dependencies WHERE workflow_id = ?`, workflow.ID); err != nil {
		return err
	}
	if err = storage.ExecOnly(ctx, tx, r.dialect, `DELETE FROM workgraph_workflow_nodes WHERE workflow_id = ?`, workflow.ID); err != nil {
		return err
	}
	return r.insertWorkflowGraph(ctx, tx, workflow)
}

func encodeWorkflowJSONFields(workflow protocol.WorkGraphWorkflow) (string, string, string, error) {
	criteriaJSON, err := marshalJSON(workflow.CompletionCriteria)
	if err != nil {
		return "", "", "", err
	}
	parametersJSON, err := marshalJSON(workflow.Parameters)
	if err != nil {
		return "", "", "", err
	}
	artifactContractJSON, err := marshalJSON(workflow.ArtifactContract)
	if err != nil {
		return "", "", "", err
	}
	return criteriaJSON, parametersJSON, artifactContractJSON, nil
}

func (r *Repository) insertWorkflowGraph(ctx context.Context, tx *sql.Tx, workflow protocol.WorkGraphWorkflow) error {
	jp := r.dialect.JSONPlaceholder()
	for _, node := range workflow.Nodes {
		acceptanceJSON, err := marshalJSON(node.AcceptanceCriteria)
		if err != nil {
			return err
		}
		if err = storage.ExecOnly(ctx, tx, r.dialect, `
INSERT INTO workgraph_workflow_nodes (
    workflow_id, logical_key, source_work_item_id, role, kind,
    subject, objective, deliverable, acceptance_criteria_json,
    is_required, is_terminal, parent_logical_key, position
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, `+jp+`, ?, ?, ?, ?)`,
			workflow.ID, node.LogicalKey, node.SourceWorkItemID, node.Role, node.Kind,
			node.Subject, node.Objective, node.Deliverable, acceptanceJSON,
			node.Required, node.Terminal, nil, node.Position,
		); err != nil {
			return err
		}
	}
	for _, node := range workflow.Nodes {
		if strings.TrimSpace(node.ParentLogicalKey) == "" {
			continue
		}
		if err := storage.ExecOnly(ctx, tx, r.dialect, `
UPDATE workgraph_workflow_nodes SET parent_logical_key = ?
WHERE workflow_id = ? AND logical_key = ?`,
			node.ParentLogicalKey, workflow.ID, node.LogicalKey,
		); err != nil {
			return err
		}
	}
	for _, dependency := range workflow.Dependencies {
		if err := storage.ExecOnly(ctx, tx, r.dialect, `
INSERT INTO workgraph_workflow_dependencies (
    workflow_id, logical_key, depends_on_logical_key, dependency_kind
) VALUES (?, ?, ?, ?)`,
			workflow.ID, dependency.LogicalKey, dependency.DependsOnLogicalKey, dependency.Kind,
		); err != nil {
			return err
		}
	}
	return nil
}

// List 返回 owner 的完整沉淀 aggregates，供 UI 和命令目录共同消费。
func (r *Repository) List(ctx context.Context, ownerUserID string) ([]protocol.WorkGraphWorkflow, error) {
	items, err := storage.QueryAll(ctx, r.db, r.dialect, r.workflowSelect()+`
WHERE owner_user_id = ?
ORDER BY updated_at DESC, workflow_id ASC`, scanWorkflow, strings.TrimSpace(ownerUserID))
	if err != nil {
		return nil, err
	}
	// SQLite intentionally uses one pooled connection; QueryAll has already closed the outer rows.
	for index := range items {
		if err = r.loadGraph(ctx, &items[index]); err != nil {
			return nil, err
		}
	}
	return items, nil
}

// GetByID 按 owner + opaque ID 读取 Workflow。
func (r *Repository) GetByID(ctx context.Context, ownerUserID, workflowID string) (*protocol.WorkGraphWorkflow, error) {
	return r.getWorkflow(ctx, `WHERE owner_user_id = ? AND workflow_id = ?`, strings.TrimSpace(ownerUserID), strings.TrimSpace(workflowID))
}

// GetBySlashName 按 owner + canonical Slash name 读取 Workflow。
func (r *Repository) GetBySlashName(ctx context.Context, ownerUserID, slashName string) (*protocol.WorkGraphWorkflow, error) {
	return r.getWorkflow(ctx, `WHERE owner_user_id = ? AND slash_name = ?`, strings.TrimSpace(ownerUserID), strings.TrimSpace(slashName))
}

func (r *Repository) getWorkflow(ctx context.Context, where string, args ...any) (*protocol.WorkGraphWorkflow, error) {
	workflow, err := storage.QueryOne(ctx, r.db, r.dialect, r.workflowSelect()+"\n"+where, scanWorkflow, args...)
	if err != nil || workflow == nil {
		return nil, err
	}
	if err = r.loadGraph(ctx, workflow); err != nil {
		return nil, err
	}
	return workflow, nil
}

// Delete 删除 owner scope 内的 Workflow；不存在时返回 false。
func (r *Repository) Delete(ctx context.Context, ownerUserID, workflowID string) (bool, error) {
	ownerUserID = strings.TrimSpace(ownerUserID)
	workflowID = strings.TrimSpace(workflowID)
	return storage.WithTxValue(ctx, r.db, func(tx *sql.Tx) (bool, error) {
		if err := storage.ExecOnly(ctx, tx, r.dialect, `UPDATE workgraph_workflow_drafts
SET saved_workflow_id = '', saved_revision = 0, save_scheduled = FALSE
WHERE owner_user_id = ? AND saved_workflow_id = ?`, ownerUserID, workflowID); err != nil {
			return false, err
		}
		affected, err := storage.ExecAffected(ctx, tx, r.dialect,
			`DELETE FROM workgraph_workflows WHERE owner_user_id = ? AND workflow_id = ?`,
			ownerUserID, workflowID,
		)
		return affected > 0, err
	})
}

func (r *Repository) loadGraph(ctx context.Context, workflow *protocol.WorkGraphWorkflow) error {
	if workflow == nil {
		return nil
	}
	nodes, err := storage.QueryAll(ctx, r.db, r.dialect, `
SELECT logical_key, source_work_item_id, role, kind, subject, objective,
       deliverable, `+r.dialect.JSONText("acceptance_criteria_json")+`,
       is_required, is_terminal, parent_logical_key, position
FROM workgraph_workflow_nodes
WHERE workflow_id = ?
ORDER BY position ASC, logical_key ASC`, func(row storage.RowScanner) (protocol.WorkGraphWorkflowNode, error) {
		var node protocol.WorkGraphWorkflowNode
		var acceptanceJSON string
		var parent sql.NullString
		if err := row.Scan(
			&node.LogicalKey, &node.SourceWorkItemID, &node.Role, &node.Kind,
			&node.Subject, &node.Objective, &node.Deliverable, &acceptanceJSON,
			&node.Required, &node.Terminal, &parent, &node.Position,
		); err != nil {
			return protocol.WorkGraphWorkflowNode{}, err
		}
		node.WorkflowID = workflow.ID
		node.ParentLogicalKey = parent.String
		if err := unmarshalJSON(acceptanceJSON, &node.AcceptanceCriteria); err != nil {
			return protocol.WorkGraphWorkflowNode{}, err
		}
		return node, nil
	}, workflow.ID)
	if err != nil {
		return err
	}
	workflow.Nodes = nodes

	dependencies, err := storage.QueryAll(ctx, r.db, r.dialect, `
SELECT logical_key, depends_on_logical_key, dependency_kind
FROM workgraph_workflow_dependencies
WHERE workflow_id = ?
ORDER BY logical_key ASC, depends_on_logical_key ASC`, func(row storage.RowScanner) (protocol.WorkGraphWorkflowDependency, error) {
		dependency := protocol.WorkGraphWorkflowDependency{WorkflowID: workflow.ID}
		err := row.Scan(&dependency.LogicalKey, &dependency.DependsOnLogicalKey, &dependency.Kind)
		return dependency, err
	}, workflow.ID)
	if err != nil {
		return err
	}
	workflow.Dependencies = dependencies
	return nil
}

func (r *Repository) workflowSelect() string {
	return `SELECT workflow_id, owner_user_id, slash_name, title, description,
       source_execution_id, source_session_key, objective,
       ` + r.dialect.JSONText("completion_criteria_json") + `,
       ` + r.dialect.JSONText("artifact_contract_json") + `,
       version, created_at, updated_at, parameters_json
FROM workgraph_workflows`
}

func scanWorkflow(scanner storage.RowScanner) (protocol.WorkGraphWorkflow, error) {
	var workflow protocol.WorkGraphWorkflow
	var description sql.NullString
	var criteriaJSON, artifactContractJSON, parametersJSON string
	if err := scanner.Scan(
		&workflow.ID, &workflow.OwnerUserID, &workflow.SlashName, &workflow.Title, &description,
		&workflow.SourceExecutionID, &workflow.SourceSessionKey, &workflow.Objective,
		&criteriaJSON, &artifactContractJSON, &workflow.Version,
		&workflow.CreatedAt, &workflow.UpdatedAt, &parametersJSON,
	); err != nil {
		return protocol.WorkGraphWorkflow{}, err
	}
	if err := unmarshalJSON(parametersJSON, &workflow.Parameters); err != nil {
		return protocol.WorkGraphWorkflow{}, err
	}
	workflow.Description = description.String
	if err := unmarshalJSON(criteriaJSON, &workflow.CompletionCriteria); err != nil {
		return protocol.WorkGraphWorkflow{}, err
	}
	if trimmed := strings.TrimSpace(artifactContractJSON); trimmed != "" && trimmed != "null" {
		if err := unmarshalJSON(artifactContractJSON, &workflow.ArtifactContract); err != nil {
			return protocol.WorkGraphWorkflow{}, err
		}
	}
	workflow.CreatedAt = workflow.CreatedAt.UTC()
	workflow.UpdatedAt = workflow.UpdatedAt.UTC()
	return workflow, nil
}

func (r *Repository) timestamp(value time.Time) any {
	return r.dialect.TimestampValue(value.UTC())
}

func marshalJSON(value any) (string, error) {
	payload, err := json.Marshal(value)
	if err != nil {
		return "", fmt.Errorf("encode workflow JSON: %w", err)
	}
	return string(payload), nil
}

func unmarshalJSON(raw string, target any) error {
	if strings.TrimSpace(raw) == "" {
		raw = "[]"
	}
	if err := json.Unmarshal([]byte(raw), target); err != nil {
		return fmt.Errorf("decode workflow JSON: %w", err)
	}
	return nil
}
