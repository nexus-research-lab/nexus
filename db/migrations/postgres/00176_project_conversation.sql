-- +goose Up
-- 协调者对话：主智能体以 agent:<main_agent_id>:ws:dm:<conversation_id> 在项目语境里运行，inbox_key 即该 session key。
-- 已有项目沿用 project_id 作为 conversation_id；之后新建的项目由服务端另行生成。
ALTER TABLE projects ADD COLUMN conversation_id VARCHAR(64);
UPDATE projects SET conversation_id = project_id WHERE conversation_id IS NULL;
CREATE UNIQUE INDEX uq_projects_conversation ON projects (conversation_id);

-- +goose Down
DROP INDEX IF EXISTS uq_projects_conversation;
ALTER TABLE projects DROP COLUMN conversation_id;
