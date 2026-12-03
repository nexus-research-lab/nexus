-- +goose Up
-- 常驻线程：主窗口或项目协调者（或用户）为一件事开的独立对话，主智能体以 agent:<main_agent_id>:ws:dm:<conversation_id> 运行。
-- scope_kind 标出归属的协调者：main 为主窗口（project_id 为空），project 为项目协调者（随项目级联删除）。
-- state 是生命周期：queued 等空位，open 可收消息，done / stopped 已收尾（再收到消息会重新打开）；
-- 「正在跑 / 等用户」是运行时事实，由宿主读取时推导，不落在这里。
-- task 是开线程时的任务说明，user_quotes 是随任务逐字附上的用户原话（JSON 字符串数组），排队的线程在启动时才把两者交给线程；
-- last_reply 是线程最近一轮给用户看的回复。
CREATE TABLE threads (
    thread_id VARCHAR(64) NOT NULL PRIMARY KEY,
    owner_user_id VARCHAR(64) NOT NULL,
    scope_kind VARCHAR(16) NOT NULL,
    project_id VARCHAR(64) NULL REFERENCES projects (project_id) ON DELETE CASCADE,
    conversation_id VARCHAR(64) NOT NULL,
    title VARCHAR(255) NOT NULL,
    state VARCHAR(16) NOT NULL,
    created_by VARCHAR(16) NOT NULL,
    task TEXT NOT NULL,
    user_quotes TEXT NOT NULL DEFAULT '[]',
    last_reply TEXT NOT NULL,
    last_round_id VARCHAR(64) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    CONSTRAINT uq_threads_conversation UNIQUE (conversation_id),
    CONSTRAINT ck_threads_scope CHECK (
        (scope_kind = 'main' AND project_id IS NULL) OR (scope_kind = 'project' AND project_id IS NOT NULL)
    ),
    CONSTRAINT ck_threads_state CHECK (state IN ('queued', 'open', 'done', 'stopped')),
    CONSTRAINT ck_threads_created_by CHECK (created_by IN ('coordinator', 'user'))
);
CREATE INDEX idx_threads_scope ON threads (owner_user_id, scope_kind, project_id, created_at);

INSERT INTO threads (
    thread_id, owner_user_id, scope_kind, project_id, conversation_id, title, state, created_by,
    task, user_quotes, last_reply, last_round_id, created_at, updated_at
)
SELECT
    thread_id, owner_user_id, 'project', project_id, conversation_id, title, state, created_by,
    task, user_quotes, last_reply, last_round_id, created_at, updated_at
FROM project_threads;

DROP INDEX IF EXISTS idx_project_threads_project;
DROP TABLE project_threads;

-- +goose Down
CREATE TABLE project_threads (
    thread_id VARCHAR(64) NOT NULL PRIMARY KEY,
    owner_user_id VARCHAR(64) NOT NULL,
    project_id VARCHAR(64) NOT NULL REFERENCES projects (project_id) ON DELETE CASCADE,
    conversation_id VARCHAR(64) NOT NULL,
    title VARCHAR(255) NOT NULL,
    state VARCHAR(16) NOT NULL,
    created_by VARCHAR(16) NOT NULL,
    task TEXT NOT NULL,
    last_reply TEXT NOT NULL,
    last_round_id VARCHAR(64) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    user_quotes TEXT NOT NULL DEFAULT '[]',
    CONSTRAINT uq_project_threads_conversation UNIQUE (conversation_id),
    CONSTRAINT ck_project_threads_state CHECK (state IN ('queued', 'open', 'done', 'stopped')),
    CONSTRAINT ck_project_threads_created_by CHECK (created_by IN ('coordinator', 'user'))
);
CREATE INDEX idx_project_threads_project ON project_threads (project_id, created_at);

INSERT INTO project_threads (
    thread_id, owner_user_id, project_id, conversation_id, title, state, created_by,
    task, last_reply, last_round_id, created_at, updated_at, user_quotes
)
SELECT
    thread_id, owner_user_id, project_id, conversation_id, title, state, created_by,
    task, last_reply, last_round_id, created_at, updated_at, user_quotes
FROM threads
WHERE scope_kind = 'project';

DROP INDEX IF EXISTS idx_threads_scope;
DROP TABLE threads;
