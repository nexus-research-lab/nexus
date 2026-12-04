-- +goose Up
-- 文件交付记录：智能体经 nexus.deliver_files 登记的最终产物，一次调用每个路径一行。
-- session_key 是交付所在的对话（主窗口、后台线程或其他 DM / Room 成员会话），主窗口「产出」面板按它筛出主窗口与主窗口线程的交付；
-- 同一轮重复登记同一路径只留一行。文件本身仍在智能体 workspace，这里不存内容。
CREATE TABLE file_deliveries (
    owner_user_id VARCHAR(64) NOT NULL,
    agent_id VARCHAR(64) NOT NULL,
    session_key VARCHAR(255) NOT NULL,
    agent_round_id VARCHAR(64) NOT NULL,
    path TEXT NOT NULL,
    delivered_at TIMESTAMPTZ NOT NULL,
    CONSTRAINT uq_file_deliveries_round_path UNIQUE (owner_user_id, agent_id, agent_round_id, path)
);
CREATE INDEX idx_file_deliveries_agent ON file_deliveries (owner_user_id, agent_id, delivered_at);

-- +goose Down
DROP INDEX IF EXISTS idx_file_deliveries_agent;
DROP TABLE file_deliveries;
