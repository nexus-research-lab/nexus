// permission_mode_migration_test.go 覆盖退役权限档位的存量迁移。
package storage_test

import (
	"database/sql"
	"fmt"
	"strings"
	"testing"
)

// TestRetiredPermissionModesMigrateToAuto 验证 00177 把 Agent、定时任务与 Session 覆盖中的
// acceptEdits/plan/dontAsk 迁为 auto，其他档位与无关 options 原样保留。
func TestRetiredPermissionModesMigrateToAuto(t *testing.T) {
	for _, driver := range []string{"sqlite", "postgres"} {
		t.Run(driver, func(t *testing.T) {
			cfg := integrationDatabase(t, driver)
			migrateIntegrationDatabase(t, cfg, 176)
			db := openIntegrationDatabase(t, cfg)
			bind := func(query string) string {
				if driver != "postgres" {
					return query
				}
				for index := 1; strings.Contains(query, "?"); index++ {
					query = strings.Replace(query, "?", fmt.Sprintf("$%d", index), 1)
				}
				return query
			}
			exec := func(query string, args ...any) {
				t.Helper()
				if _, err := db.ExecContext(t.Context(), bind(query), args...); err != nil {
					t.Fatalf("%s: %v", query, err)
				}
			}
			exec(`INSERT INTO rooms (id, room_type, description, owner_user_id) VALUES ('room-1', 'dm', '', 'owner-1')`)
			exec(`INSERT INTO conversations (id, room_id, conversation_type) VALUES ('conversation-1', 'room-1', 'dm')`)
			modes := []string{"acceptEdits", "plan", "dontAsk", "bypassPermissions", "default"}
			for index, mode := range modes {
				id := fmt.Sprintf("agent-%d", index)
				exec(`INSERT INTO agents (id, slug, name, description, definition, status, workspace_path, owner_user_id, is_main) VALUES (?, ?, ?, '', '', 'active', '/tmp', 'owner-1', FALSE)`, id, id, id)
				exec(`INSERT INTO runtimes (id, agent_id, permission_mode, allowed_tools_json, disallowed_tools_json, mcp_servers_json, setting_sources_json, runtime_version) VALUES (?, ?, ?, '[]', '[]', '{}', '[]', 1)`,
					"runtime-"+id, id, mode)
				exec(`INSERT INTO sessions (id, conversation_id, agent_id, runtime_id, version_no, branch_key, is_primary, status, options_json) VALUES (?, 'conversation-1', ?, ?, 1, ?, FALSE, 'active', ?)`,
					"session-"+id, id, "runtime-"+id, id, `{"session_model":"m","session_permission_mode":"`+mode+`"}`)
				exec(`INSERT INTO automation_scheduled_tasks (job_id, owner_user_id, name, agent_id, schedule_kind, timezone, instruction, session_target_kind, wake_mode, delivery_mode, enabled, permission_mode) VALUES (?, 'owner-1', 'task', ?, 'every', 'UTC', 'run', 'isolated', 'now', 'none', TRUE, ?)`,
					"job-"+id, id, mode)
			}

			migrateIntegrationDatabase(t, cfg, 0)

			want := map[string]string{"acceptEdits": "auto", "plan": "auto", "dontAsk": "auto", "bypassPermissions": "bypassPermissions", "default": "default"}
			for index, mode := range modes {
				id := fmt.Sprintf("agent-%d", index)
				var runtimeMode, taskMode, options string
				queryRow := func(query string, target *string) {
					t.Helper()
					if err := db.QueryRowContext(t.Context(), bind(query), id).Scan(target); err != nil && err != sql.ErrNoRows {
						t.Fatal(err)
					}
				}
				queryRow(`SELECT permission_mode FROM runtimes WHERE agent_id = ?`, &runtimeMode)
				queryRow(`SELECT permission_mode FROM automation_scheduled_tasks WHERE agent_id = ?`, &taskMode)
				queryRow(`SELECT options_json FROM sessions WHERE agent_id = ?`, &options)
				wantOptions := `{"session_model":"m","session_permission_mode":"` + want[mode] + `"}`
				if runtimeMode != want[mode] || taskMode != want[mode] || options != wantOptions {
					t.Fatalf("%s: runtime=%q task=%q options=%s, want %q / %s", mode, runtimeMode, taskMode, options, want[mode], wantOptions)
				}
			}
		})
	}
}
