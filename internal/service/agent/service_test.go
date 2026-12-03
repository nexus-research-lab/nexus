// service_test.go 覆盖 Agent 服务与创建请求集成测试。
package agent_test

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"slices"
	"strings"
	"testing"

	"github.com/nexus-research-lab/nexus/internal/app"
	"github.com/nexus-research-lab/nexus/internal/config"
	"github.com/nexus-research-lab/nexus/internal/handler/handlertest"
	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	agentpkg "github.com/nexus-research-lab/nexus/internal/service/agent"
	_ "modernc.org/sqlite"
)

// TestAgentPermissionModeStaysOutOfWorkspaceSettings 验证权限模式只在数据库与启动参数中：
// 投影移除项目 settings 的旧默认值且保留规则，local 文件不由读写路径触碰，坏 local 文件不阻断 Agent 读取。
func TestAgentPermissionModeStaysOutOfWorkspaceSettings(t *testing.T) {
	cfg := newTestConfig(t)
	migrateSQLite(t, cfg.DatabaseURL)
	service, _ := newAgentTestService(t, cfg)
	ctx := context.Background()
	item, err := service.CreateAgent(ctx, protocol.CreateRequest{Name: "permission-projection"})
	if err != nil {
		t.Fatal(err)
	}
	projectPath := filepath.Join(item.WorkspacePath, ".nexus", "settings.json")
	localPath := filepath.Join(item.WorkspacePath, ".nexus", "settings.local.json")
	body, err := os.ReadFile(projectPath)
	if err != nil {
		t.Fatal(err)
	}
	var projected map[string]any
	if err := json.Unmarshal(body, &projected); err != nil {
		t.Fatal(err)
	}
	projected["permissions"] = map[string]any{
		"defaultMode": "acceptEdits",
		"ask":         []any{"Bash(rm:*)"},
		"deny":        []any{"Read(.env)"},
		"allow":       []any{"Bash(ls:*)"},
	}
	projected["env"] = map[string]any{"USER_SETTING": "keep"}
	legacy, err := json.Marshal(projected)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(projectPath, legacy, 0o600); err != nil {
		t.Fatal(err)
	}
	localLegacy := `{"permissions":{"defaultMode":"acceptEdits","allow":["Bash(ls:*)"]}}`
	if err := os.WriteFile(localPath, []byte(localLegacy), 0o600); err != nil {
		t.Fatal(err)
	}

	updated, err := service.UpdateAgent(ctx, item.AgentID, protocol.UpdateRequest{
		Options: &protocol.Options{PermissionMode: "bypassPermissions"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if updated.Options.PermissionMode != "bypassPermissions" {
		t.Fatalf("permission mode = %q", updated.Options.PermissionMode)
	}
	settings, err := service.LoadRuntimeSettingsProjection(*updated)
	if err != nil {
		t.Fatal(err)
	}
	permissions := settings["permissions"].(map[string]any)
	if _, exists := permissions["defaultMode"]; exists {
		t.Fatalf("project settings kept defaultMode: %+v", permissions)
	}
	for key, rule := range map[string]string{"ask": "Bash(rm:*)", "deny": "Read(.env)", "allow": "Bash(ls:*)"} {
		if !reflect.DeepEqual(permissions[key], []any{rule}) {
			t.Fatalf("project settings lost %s: %+v", key, permissions)
		}
	}
	if settings["env"].(map[string]any)["USER_SETTING"] != "keep" {
		t.Fatal("unrelated settings changed")
	}
	projectedBody, err := os.ReadFile(projectPath)
	if err != nil {
		t.Fatal(err)
	}
	if err := service.EnsureRuntimeSettingsProjection(*updated); err != nil {
		t.Fatal(err)
	}
	if repeated, err := os.ReadFile(projectPath); err != nil || string(repeated) != string(projectedBody) {
		t.Fatalf("projection not idempotent: %v", err)
	}
	// local 属于用户与 runtime；宿主运行期不读写它，旧值由一次性迁移清理。
	if current, err := os.ReadFile(localPath); err != nil || string(current) != localLegacy {
		t.Fatalf("local settings touched: %q %v", current, err)
	}

	if err := os.WriteFile(localPath, []byte(`{"permissions":{"allow":["Read"],}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := service.UpdateAgent(ctx, item.AgentID, protocol.UpdateRequest{
		Options: &protocol.Options{PermissionMode: "default"},
	}); err != nil {
		t.Fatalf("malformed local settings blocked update: %v", err)
	}
	if _, err := service.GetAgent(ctx, item.AgentID); err != nil {
		t.Fatalf("malformed local settings blocked GetAgent: %v", err)
	}
	if _, err := service.ListAgents(ctx); err != nil {
		t.Fatalf("malformed local settings blocked ListAgents: %v", err)
	}
}

func TestServiceKeepsBusinessTagsOutOfRuntimeProfile(t *testing.T) {
	cfg := newTestConfig(t)
	migrateSQLite(t, cfg.DatabaseURL)
	service, _ := newAgentTestService(t, cfg)
	ctx := context.Background()

	agentValue, err := service.CreateAgent(ctx, protocol.CreateRequest{
		Name:         "business-tag-agent",
		BusinessTags: []string{"catalog-enterprise-x9"},
		VibeTags:     []string{"style-deliberate-y7"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(agentValue.BusinessTags, []string{"catalog-enterprise-x9"}) {
		t.Fatalf("业务标签未独立持久化: %+v", agentValue.BusinessTags)
	}

	agentValue, err = service.UpdateAgent(ctx, agentValue.AgentID, protocol.UpdateRequest{
		BusinessTags: []string{"Catalog-Retail-Z8", " catalog-retail-z8 ", ""},
	})
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(agentValue.BusinessTags, []string{"Catalog-Retail-Z8"}) {
		t.Fatalf("业务标签应去空并忽略大小写重复: %+v", agentValue.BusinessTags)
	}
	if !slices.Equal(agentValue.VibeTags, []string{"style-deliberate-y7"}) {
		t.Fatalf("更新业务标签不应改写风格标签: %+v", agentValue.VibeTags)
	}

	prompt, err := service.BuildRuntimePrompt(ctx, agentValue)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(prompt, "style-deliberate-y7") {
		t.Fatal("运行时画像应保留风格标签")
	}
	if strings.Contains(prompt, "Catalog-Retail-Z8") {
		t.Fatal("业务标签不应进入运行时提示词")
	}
}

func TestServiceManagesSymmetricAgentContacts(t *testing.T) {
	cfg := newTestConfig(t)
	migrateSQLite(t, cfg.DatabaseURL)
	service, _ := newAgentTestService(t, cfg)
	ctx := authctx.WithPrincipal(context.Background(), &authctx.Principal{
		UserID: "contact-owner", Role: authctx.RoleOwner,
	})
	amy, err := service.CreateAgent(ctx, protocol.CreateRequest{Name: "Amy"})
	if err != nil {
		t.Fatal(err)
	}
	devin, err := service.CreateAgent(ctx, protocol.CreateRequest{Name: "Devin"})
	if err != nil {
		t.Fatal(err)
	}

	created, err := service.AddAgentContact(ctx, amy.AgentID, protocol.CreateAgentContactRequest{
		ContactAgentID: devin.AgentID, Alias: "开发搭档",
	})
	if err != nil {
		t.Fatalf("AddAgentContact() error = %v", err)
	}
	if created.ContactAgentID != devin.AgentID || created.Alias != "开发搭档" {
		t.Fatalf("created contact = %+v", created)
	}
	reverse, err := service.ListAgentContacts(ctx, devin.AgentID)
	if err != nil {
		t.Fatal(err)
	}
	if len(reverse) != 1 || reverse[0].ContactAgentID != amy.AgentID || reverse[0].Alias != "" {
		t.Fatalf("reverse contacts = %+v", reverse)
	}
	if _, err = service.AddAgentContact(ctx, devin.AgentID, protocol.CreateAgentContactRequest{
		ContactAgentID: amy.AgentID, Alias: "产品搭档",
	}); err != nil {
		t.Fatal(err)
	}
	forward, err := service.ListAgentContacts(ctx, amy.AgentID)
	if err != nil {
		t.Fatal(err)
	}
	if len(forward) != 1 || forward[0].Alias != "开发搭档" {
		t.Fatalf("peer alias update changed owner alias: %+v", forward)
	}
	mainAgent, err := service.GetDefaultAgent(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = service.AddAgentContact(ctx, mainAgent.AgentID, protocol.CreateAgentContactRequest{
		ContactAgentID: amy.AgentID,
	}); !errors.Is(err, agentpkg.ErrAgentContactUnsupported) {
		t.Fatalf("main Agent contact error = %v", err)
	}
	if err = service.DeleteAgentContact(ctx, devin.AgentID, amy.AgentID); err != nil {
		t.Fatal(err)
	}
	for _, agentID := range []string{amy.AgentID, devin.AgentID} {
		items, listErr := service.ListAgentContacts(ctx, agentID)
		if listErr != nil || len(items) != 0 {
			t.Fatalf("contacts after delete for %s = %+v, err = %v", agentID, items, listErr)
		}
	}
}

func newTestConfig(t *testing.T) config.Config {
	t.Helper()

	root := t.TempDir()
	stateRoot := filepath.Join(root, ".nexus")
	t.Setenv("NEXUS_STATE_ROOT", stateRoot)
	t.Setenv("NEXUS_CONFIG_DIR", stateRoot)
	return config.Config{
		Host:           "127.0.0.1",
		Port:           18010,
		ProjectName:    "nexus-test",
		APIPrefix:      "/nexus/v1",
		WebSocketPath:  "/nexus/v1/chat/ws",
		DefaultAgentID: "nexus",
		WorkspacePath:  filepath.Join(root, "workspace"),
		DatabaseDriver: "sqlite",
		DatabaseURL:    filepath.Join(root, "nexus.db"),
	}
}

func migrateSQLite(t *testing.T, databaseURL string) {
	t.Helper()
	handlertest.MigrateSQLiteFromDir(t, databaseURL, testMigrationDir(t))
}

func newAgentTestService(t *testing.T, cfg config.Config) (*agentpkg.Service, *sql.DB) {
	t.Helper()
	service, db, err := app.NewAgentService(cfg)
	if err != nil {
		t.Fatalf("创建 service 失败: %v", err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Errorf("关闭 Agent 测试数据库失败: %v", err)
		}
	})
	return service, db
}

func testMigrationDir(t *testing.T) string {
	t.Helper()

	_, file, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("定位测试文件失败")
	}
	return filepath.Join(filepath.Dir(file), "..", "..", "..", "db", "migrations", "sqlite")
}

func TestAgentCreationRequestReplaysExactResultAndSurvivesDeletion(t *testing.T) {
	cfg := newTestConfig(t)
	migrateSQLite(t, cfg.DatabaseURL)
	service, _ := newAgentTestService(t, cfg)
	ctx := context.Background()
	request := protocol.CreateRequest{
		Name:              "Recovery Agent",
		CreationRequestID: "web-create:recovery-agent",
	}

	created, err := service.CreateAgent(ctx, request)
	if err != nil {
		t.Fatalf("first CreateAgent() error = %v", err)
	}
	replayed, err := service.CreateAgent(ctx, request)
	if err != nil {
		t.Fatalf("replayed CreateAgent() error = %v", err)
	}
	if replayed.AgentID != created.AgentID {
		t.Fatalf("replayed agent_id = %q, want %q", replayed.AgentID, created.AgentID)
	}
	result, err := service.GetAgentCreationRequestResult(ctx, request.CreationRequestID)
	if err != nil || result.Status != protocol.AgentCreationRequestCommitted ||
		result.Agent == nil || result.Agent.AgentID != created.AgentID {
		t.Fatalf("creation result = %#v, err=%v", result, err)
	}

	conflict := request
	conflict.Name = "Different Agent"
	if _, err = service.CreateAgent(ctx, conflict); !errors.Is(err, agentpkg.ErrAgentCreationRequestConflict) {
		t.Fatalf("conflicting replay error = %v", err)
	}
	if err = service.DeleteAgent(ctx, created.AgentID); err != nil {
		t.Fatalf("DeleteAgent() error = %v", err)
	}
	deletedResult, err := service.GetAgentCreationRequestResult(ctx, request.CreationRequestID)
	if err != nil || deletedResult.Status != protocol.AgentCreationRequestDeleted {
		t.Fatalf("deleted creation result = %#v, err=%v", deletedResult, err)
	}
	if _, err = service.CreateAgent(ctx, request); !errors.Is(err, agentpkg.ErrAgentCreationResultDeleted) {
		t.Fatalf("late replay error = %v, want deleted tombstone", err)
	}
}

func TestAgentCreationWorkspaceFailureBecomesTerminalWithoutAgent(t *testing.T) {
	cfg := newTestConfig(t)
	migrateSQLite(t, cfg.DatabaseURL)
	blockedRoot := filepath.Join(t.TempDir(), "workspace-is-a-file")
	if err := os.WriteFile(blockedRoot, []byte("blocked"), 0o600); err != nil {
		t.Fatal(err)
	}
	cfg.WorkspacePath = blockedRoot
	service, db := newAgentTestService(t, cfg)
	request := protocol.CreateRequest{
		Name:              "Blocked Workspace Agent",
		CreationRequestID: "web-create:blocked-workspace",
	}
	if _, err := service.CreateAgent(context.Background(), request); !errors.Is(err, agentpkg.ErrAgentCreationFailed) {
		t.Fatalf("CreateAgent() error = %v, want terminal creation failure", err)
	}
	result, err := service.GetAgentCreationRequestResult(context.Background(), request.CreationRequestID)
	if err != nil || result.Status != protocol.AgentCreationRequestFailed {
		t.Fatalf("creation result = %#v, err=%v", result, err)
	}
	var count int
	if err = db.QueryRow(`SELECT COUNT(*) FROM agents WHERE name = ?`, request.Name).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 0 {
		t.Fatalf("failed creation wrote %d Agent rows", count)
	}
}
