-- +goose Up
-- user_quotes 是开线程时宿主逐字抄来的用户原话（JSON 字符串数组），排队的线程在启动时随任务一起交给线程。
ALTER TABLE project_threads ADD COLUMN user_quotes TEXT NOT NULL DEFAULT '[]';

-- +goose Down
ALTER TABLE project_threads DROP COLUMN user_quotes;
