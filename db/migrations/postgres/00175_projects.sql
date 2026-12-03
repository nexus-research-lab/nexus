-- +goose Up
-- Project：一个人在一个工作目录里的长期工作。work_dir 是规范化绝对路径，同一 owner 下唯一；
-- 项目状态（记忆、附加上下文）不在此表，位于 users/<owner>/state/projects/<project_id>/。
-- revision 每次修改递增，PATCH 只在 revision 匹配时生效。
CREATE TABLE projects (
    project_id VARCHAR(64) NOT NULL PRIMARY KEY,
    owner_user_id VARCHAR(64) NOT NULL,
    work_dir VARCHAR(4096) NOT NULL,
    name VARCHAR(255) NOT NULL,
    goal TEXT NOT NULL,
    instructions TEXT NOT NULL,
    status VARCHAR(16) NOT NULL,
    work_dir_state VARCHAR(16) NOT NULL,
    settings TEXT NOT NULL,
    revision BIGINT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    CONSTRAINT uq_projects_owner_work_dir UNIQUE (owner_user_id, work_dir),
    CONSTRAINT ck_projects_status CHECK (status IN ('active', 'paused', 'archived')),
    CONSTRAINT ck_projects_work_dir_state CHECK (work_dir_state IN ('ok', 'missing'))
);
CREATE INDEX idx_projects_owner_updated ON projects (owner_user_id, updated_at);

-- 用户上传给项目的附加文件；文件副本在项目状态目录的 context/ 下，blob_ref 是其中的文件名。
CREATE TABLE project_context_items (
    item_id VARCHAR(64) NOT NULL PRIMARY KEY,
    project_id VARCHAR(64) NOT NULL REFERENCES projects (project_id) ON DELETE CASCADE,
    label VARCHAR(255) NOT NULL,
    blob_ref VARCHAR(255) NOT NULL,
    size BIGINT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX idx_project_context_items_project ON project_context_items (project_id, created_at);

-- +goose Down
DROP INDEX IF EXISTS idx_project_context_items_project;
DROP TABLE IF EXISTS project_context_items;
DROP INDEX IF EXISTS idx_projects_owner_updated;
DROP TABLE IF EXISTS projects;
