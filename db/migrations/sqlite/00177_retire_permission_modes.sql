-- +goose Up

-- 产品权限档位只保留 default / auto / bypassPermissions。已退役的 acceptEdits、plan、dontAsk
-- 存量统一迁到 auto；/plan 只作用于单次请求，从不持久化，不受影响。
UPDATE runtimes
SET permission_mode = 'auto'
WHERE permission_mode IN ('acceptEdits', 'plan', 'dontAsk');

UPDATE automation_scheduled_tasks
SET permission_mode = 'auto'
WHERE permission_mode IN ('acceptEdits', 'plan', 'dontAsk');

-- sessions.options_json 由 Go encoding/json 紧凑序列化，按精确键值文本替换，
-- 不依赖方言 JSON 函数，也不会因个别无法解析的历史行阻断迁移。
UPDATE sessions
SET options_json = REPLACE(options_json, '"session_permission_mode":"acceptEdits"', '"session_permission_mode":"auto"')
WHERE options_json LIKE '%"session_permission_mode":"acceptEdits"%';

UPDATE sessions
SET options_json = REPLACE(options_json, '"session_permission_mode":"plan"', '"session_permission_mode":"auto"')
WHERE options_json LIKE '%"session_permission_mode":"plan"%';

UPDATE sessions
SET options_json = REPLACE(options_json, '"session_permission_mode":"dontAsk"', '"session_permission_mode":"auto"')
WHERE options_json LIKE '%"session_permission_mode":"dontAsk"%';

-- +goose Down

-- 旧档位已退役，无法也不应恢复。
SELECT 1;
