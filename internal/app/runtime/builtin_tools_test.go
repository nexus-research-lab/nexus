// INPUT: 不同 AppMode/Host/Token 配置与真实 terminal 服务及 round 上下文。
// OUTPUT: read_terminal 仅在本机桌面宿主装配，且正确绑定调用 Agent 身份的回归测试。
// POS: internal/app/runtime 内建工具门禁测试。
package runtime

import (
	"context"
	"database/sql"
	"testing"

	"github.com/nexus-research-lab/nexus/internal/config"
	"github.com/nexus-research-lab/nexus/internal/handler/handlertest"
	nexusmcp "github.com/nexus-research-lab/nexus/internal/mcp"
	terminalmcp "github.com/nexus-research-lab/nexus/internal/mcp/terminal"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	agentsvc "github.com/nexus-research-lab/nexus/internal/service/agent"
	terminalsvc "github.com/nexus-research-lab/nexus/internal/service/terminal"
	"github.com/nexus-research-lab/nexus/internal/storage/agentrepo"
	_ "modernc.org/sqlite"
)

func TestNewTerminalToolBuilderDesktopGate(t *testing.T) {
	cfg := handlertest.NewConfig(t)
	handlertest.MigrateSQLite(t, cfg.DatabaseURL)
	db, err := sql.Open("sqlite", cfg.DatabaseURL)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })

	agentService := agentsvc.NewService(cfg, agentrepo.NewSQLRepository("sqlite", db))
	termService := terminalsvc.NewService(cfg, agentService, nil)
	t.Cleanup(func() { _ = termService.Close(context.Background()) })

	for _, tc := range []struct {
		name string
		cfg  config.Config
	}{
		{"web mode", config.Config{AppMode: "", Host: "127.0.0.1", DesktopSessionToken: "tok"}},
		{"missing token", config.Config{AppMode: "desktop", Host: "127.0.0.1"}},
		{"non-loopback", config.Config{AppMode: "desktop", Host: "0.0.0.0", DesktopSessionToken: "tok"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if builder := NewTerminalToolBuilder(tc.cfg, termService); builder != nil {
				t.Fatalf("%s should not produce a terminal tool builder", tc.name)
			}
		})
	}

	desktopCfg := config.Config{
		AppMode:             "desktop",
		Host:                "127.0.0.1",
		DesktopSessionToken: "desktop-tok",
	}
	builder := NewTerminalToolBuilder(desktopCfg, termService)
	if builder == nil {
		t.Fatal("expected terminal tool builder in valid desktop host config")
	}

	agentValue, err := agentService.CreateAgent(context.Background(), protocol.CreateRequest{Name: "测试助手"})
	if err != nil {
		t.Fatalf("create agent: %v", err)
	}
	round := nexusmcp.RoundContext{}
	round.CommandContext.Agent = agentValue

	tools := builder(context.Background(), round)
	if len(tools) != 1 || tools[0].Name != terminalmcp.ToolName {
		t.Fatalf("unexpected tools: %+v", tools)
	}
	res, err := tools[0].Handler(context.Background(), map[string]any{})
	if err != nil || res.IsError {
		t.Fatalf("expected clean empty terminal result, err=%v res=%+v", err, res)
	}
}
