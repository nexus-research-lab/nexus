package migration

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

// TestRunWorkspaceFilesRemovesWorkspacePermissionDefaults 验证只删遗留默认权限，规则、其他设置与不可解析文件原样保留。
func TestRunWorkspaceFilesRemovesWorkspacePermissionDefaults(t *testing.T) {
	stateRoot := t.TempDir()
	appRoot := filepath.Join(stateRoot, "app")
	workspaceRoot := filepath.Join(stateRoot, "users")
	agentSettings := filepath.Join(workspaceRoot, "owner-a", "workspace", "agent-1", ".nexus")
	legacy := `{"permissions":{"defaultMode":"acceptEdits","ask":["Bash(rm:*)"],"deny":["Read(.env)"],"allow":["Bash(ls:*)"]},"env":{"USER_SETTING":"keep"}}`
	for _, name := range []string{"settings.json", "settings.local.json"} {
		writeMigrationTestFile(t, filepath.Join(agentSettings, name), legacy)
	}
	malformed := filepath.Join(workspaceRoot, "owner-a", "workspace", "agent-2", ".nexus", "settings.local.json")
	writeMigrationTestFile(t, malformed, `{"permissions":{"defaultMode":"acceptEdits",}}`)
	untouched := filepath.Join(workspaceRoot, "owner-b", "workspace", "agent-3", ".nexus", "settings.local.json")
	writeMigrationTestFile(t, untouched, `{"permissions":{"allow":["Read"]}}`)
	outside := filepath.Join(stateRoot, "outside.json")
	writeMigrationTestFile(t, outside, legacy)
	linked := filepath.Join(workspaceRoot, "owner-b", "workspace", "agent-4", ".nexus", "settings.local.json")
	if err := os.MkdirAll(filepath.Dir(linked), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, linked); err != nil {
		t.Fatal(err)
	}

	if err := RunWorkspaceFiles(appRoot, workspaceRoot, discardMigrationLogger()); err != nil {
		t.Fatalf("执行工作区文件迁移失败: %v", err)
	}

	for _, name := range []string{"settings.json", "settings.local.json"} {
		path := filepath.Join(agentSettings, name)
		body, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		var settings map[string]any
		if err := json.Unmarshal(body, &settings); err != nil {
			t.Fatal(err)
		}
		want := map[string]any{
			"permissions": map[string]any{"ask": []any{"Bash(rm:*)"}, "deny": []any{"Read(.env)"}, "allow": []any{"Bash(ls:*)"}},
			"env":         map[string]any{"USER_SETTING": "keep"},
		}
		if !reflect.DeepEqual(settings, want) {
			t.Fatalf("%s = %v, want %v", name, settings, want)
		}
		info, err := os.Stat(path)
		if err != nil || info.Mode().Perm() != 0o600 {
			t.Fatalf("%s mode changed: %v %v", name, info.Mode(), err)
		}
	}
	for path, want := range map[string]string{
		malformed: `{"permissions":{"defaultMode":"acceptEdits",}}`,
		untouched: `{"permissions":{"allow":["Read"]}}`,
		outside:   legacy,
	} {
		body, err := os.ReadFile(path)
		if err != nil || string(body) != want {
			t.Fatalf("%s changed: %q %v", path, body, err)
		}
	}
	assertMigrationPathExists(t, workspaceFileMigrationMarker(appRoot, workspacePermissionDefaultsName))
}
