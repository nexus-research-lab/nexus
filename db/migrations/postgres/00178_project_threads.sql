-- +goose Up
-- Project thread：协调者（或用户）为一件事开的独立对话，主智能体以 agent:<main_agent_id>:ws:dm:<conversation_id> 在项目工作目录里运行。
-- state 是生命周期：queued 等空位，open 可收消息，done / stopped 已收尾（再收到消息会重新打开）；
-- 「正在跑 / 等用户」是运行时事实，由宿主读取时推导，不落在这里。
-- task 是开线程时的任务说明，排队的线程在启动时才把它交给线程；last_reply 是线程最近一轮给用户看的回复。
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
    CONSTRAINT uq_project_threads_conversation UNIQUE (conversation_id),
    CONSTRAINT ck_project_threads_state CHECK (state IN ('queued', 'open', 'done', 'stopped')),
    CONSTRAINT ck_project_threads_created_by CHECK (created_by IN ('coordinator', 'user'))
);
CREATE INDEX idx_project_threads_project ON project_threads (project_id, created_at);

-- +goose Down
DROP INDEX IF EXISTS idx_project_threads_project;
DROP TABLE IF EXISTS project_threads;
