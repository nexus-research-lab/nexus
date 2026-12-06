// INPUT: 当前 Agent round 与 Browser（扩展/工作台）、Imagegen、Visualize、Workspace、Terminal 服务。
// OUTPUT: 按当前配置动态可见的 Nexus 内建工具。
// POS: nexus MCP 的通用内建工具装配入口。
package runtime

import (
	"context"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/config"
	nexusmcp "github.com/nexus-research-lab/nexus/internal/mcp"
	artifactmcp "github.com/nexus-research-lab/nexus/internal/mcp/artifact"
	browsermcp "github.com/nexus-research-lab/nexus/internal/mcp/browser"
	imagegenmcp "github.com/nexus-research-lab/nexus/internal/mcp/imagegen"
	"github.com/nexus-research-lab/nexus/internal/mcp/sdktool"
	terminalmcp "github.com/nexus-research-lab/nexus/internal/mcp/terminal"
	visualizemcp "github.com/nexus-research-lab/nexus/internal/mcp/visualize"
	browsersvc "github.com/nexus-research-lab/nexus/internal/service/browser"
	"github.com/nexus-research-lab/nexus/internal/service/browsercode"
	preferencessvc "github.com/nexus-research-lab/nexus/internal/service/preferences"
	providercfg "github.com/nexus-research-lab/nexus/internal/service/provider"
	terminalsvc "github.com/nexus-research-lab/nexus/internal/service/terminal"
	workbenchbrowsersvc "github.com/nexus-research-lab/nexus/internal/service/workbenchbrowser"
)

// NewArtifactToolBuilder binds explicit file delivery to the current runtime Agent and session; recorder may be nil.
func NewArtifactToolBuilder(service artifactmcp.Service, recorder artifactmcp.Recorder) ToolBuilder {
	return func(_ context.Context, round nexusmcp.RoundContext) []sdktool.Tool {
		agent := round.CommandContext.Agent
		if agent == nil {
			return nil
		}
		workspacePath := strings.TrimSpace(round.WorkspacePath)
		if workspacePath == "" {
			workspacePath = strings.TrimSpace(agent.WorkspacePath)
		}
		return artifactmcp.BuildTools(service, recorder, artifactmcp.Context{
			OwnerUserID:   agent.OwnerUserID,
			AgentID:       agent.AgentID,
			AgentRoundID:  round.CommandContext.AgentRoundID,
			SessionKey:    round.SessionKey,
			WorkspacePath: workspacePath,
		})
	}
}

// NewTerminalToolBuilder 仅在满足本机桌面宿主条件时挂载只读 read_terminal 工具。
func NewTerminalToolBuilder(cfg config.Config, service *terminalsvc.Service) ToolBuilder {
	if service == nil || !terminalsvc.DesktopHostAllowed(cfg) {
		return nil
	}
	adapter := terminalReadAdapter{service: service}
	return func(_ context.Context, round nexusmcp.RoundContext) []sdktool.Tool {
		agent := round.CommandContext.Agent
		if agent == nil {
			return nil
		}
		return terminalmcp.BuildTools(adapter, terminalmcp.Context{
			OwnerUserID: agent.OwnerUserID,
			AgentID:     agent.AgentID,
		})
	}
}

type terminalReadAdapter struct {
	service *terminalsvc.Service
}

func (a terminalReadAdapter) ReadOutput(
	ctx context.Context,
	params terminalmcp.ReadParams,
) (*terminalmcp.Snapshot, error) {
	snap, err := a.service.ReadOutput(ctx, terminalsvc.ReadOutputParams{
		AgentID:    params.AgentID,
		TerminalID: params.TerminalID,
		TailLines:  params.TailLines,
		ListOnly:   params.ListOnly,
	})
	if err != nil {
		return nil, err
	}
	summaries := make([]terminalmcp.SessionSummary, len(snap.Terminals))
	for i, item := range snap.Terminals {
		summaries[i] = toTerminalSessionSummary(item)
	}
	var selected *terminalmcp.SessionSummary
	if snap.Selected != nil {
		converted := toTerminalSessionSummary(*snap.Selected)
		selected = &converted
	}
	return &terminalmcp.Snapshot{
		Terminals: summaries,
		Selected:  selected,
		Output:    snap.Output,
		LineCount: snap.LineCount,
		Truncated: snap.Truncated,
	}, nil
}

func toTerminalSessionSummary(item terminalsvc.SessionInfo) terminalmcp.SessionSummary {
	return terminalmcp.SessionSummary{
		TerminalID:   item.TerminalID,
		Cwd:          item.Cwd,
		Shell:        item.Shell,
		Status:       item.Status,
		ExitCode:     item.ExitCode,
		CreatedAt:    item.CreatedAt,
		LastOutputAt: item.LastOutputAt,
	}
}

// ImagegenConfigResolver 解析当前可用的图片生成配置。
type ImagegenConfigResolver interface {
	ResolveImageConfig(context.Context, string) (*providercfg.ImageConfig, error)
}

// NewBrowserToolBuilder 构建浏览器内建工具；扩展与工作台两个后端都缺席时不挂载。
func NewBrowserToolBuilder(
	extension *browsersvc.Service,
	workbench *workbenchbrowsersvc.Service,
	preferences *preferencessvc.Service,
) ToolBuilder {
	if extension == nil && workbench == nil {
		return nil
	}
	// 代码模式的持久运行时：每个 Session（扩展）或 Agent 标签（工作台）一个，变量跨调用保留。
	codeRuntime := browsercode.NewManager()
	return func(_ context.Context, round nexusmcp.RoundContext) []sdktool.Tool {
		agentValue := round.CommandContext.Agent
		if agentValue == nil {
			return nil
		}
		resolveCDPAccess := func(ctx context.Context) (bool, error) {
			if preferences == nil {
				return false, nil
			}
			item, err := preferences.Get(ctx, agentValue.OwnerUserID)
			return item.BrowserCDPEnabled, err
		}
		workbenchRoomID := strings.TrimSpace(round.WorkbenchRoomID)
		if workbenchRoomID == "" {
			workbenchRoomID = strings.TrimSpace(round.CommandContext.RoomID)
		}
		return browsermcp.BuildTools(browsermcp.Context{
			Runtime:      codeRuntime,
			Extension:    extension,
			Workbench:    workbench,
			SessionKey:   strings.TrimSpace(round.SessionKey),
			RoundID:      strings.TrimSpace(round.RoundID),
			SessionLabel: round.SourceContextLabel,
			WorkbenchScope: workbenchbrowsersvc.Scope{
				OwnerUserID: strings.TrimSpace(agentValue.OwnerUserID),
				AgentID:     strings.TrimSpace(agentValue.AgentID),
				RoomID:      workbenchRoomID,
			},
			ResolveCDPAccess: resolveCDPAccess,
		})
	}
}

// NewImagegenToolBuilder 返回 DM/Room 实时链路所需的图片生成工具构造器。
func NewImagegenToolBuilder(
	svc imagegenmcp.Service,
	configResolver ImagegenConfigResolver,
) ToolBuilder {
	return func(ctx context.Context, round nexusmcp.RoundContext) []sdktool.Tool {
		agentValue := round.CommandContext.Agent
		if svc == nil || configResolver == nil || agentValue == nil ||
			strings.TrimSpace(agentValue.AgentID) == "" ||
			strings.TrimSpace(agentValue.WorkspacePath) == "" {
			return nil
		}
		if _, err := configResolver.ResolveImageConfig(ctx, ""); err != nil {
			return nil
		}
		sctx := imagegenmcp.ServerContext{
			OwnerUserID:   strings.TrimSpace(agentValue.OwnerUserID),
			WorkspacePath: strings.TrimSpace(agentValue.WorkspacePath),
		}
		return imagegenmcp.BuildTools(svc, sctx)
	}
}

// NewVisualizeToolBuilder 构建可视化内建工具。
func NewVisualizeToolBuilder() ToolBuilder {
	return func(_ context.Context, round nexusmcp.RoundContext) []sdktool.Tool {
		if round.CommandContext.Agent == nil {
			return nil
		}
		return visualizemcp.BuildTools()
	}
}
