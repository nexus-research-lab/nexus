// INPUT: 桌面助手私聊，以及 Computer Use 本轮的真实启用与授权状态。
// OUTPUT: 工具与写文件边界、思考强度、每轮一条的当前状态、随指示附上的当前画面，以及连续操作中途的改口信号。
// POS: 桌面助手与其他主智能体私聊的差别只在这里判定；状态只作告知，执行仍由 Computer Use 服务鉴权。
package dm

import (
	"context"
	"log/slog"
	"path/filepath"
	"strings"
	"time"

	agentclient "github.com/nexus-research-lab/nexus-agent-sdk-bridge/client"
	sdkhook "github.com/nexus-research-lab/nexus-agent-sdk-bridge/hook"
	sdkpermission "github.com/nexus-research-lab/nexus-agent-sdk-bridge/permission"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	runtimectx "github.com/nexus-research-lab/nexus/internal/runtime"
	workspacestore "github.com/nexus-research-lab/nexus/internal/storage/workspace"
)

const desktopAssistStateTimeout = 3 * time.Second

// DesktopAssistState 是一轮开始时读到的电脑操控状态。
type DesktopAssistState struct {
	Enabled bool
	// Missing 是仍未授予的系统权限名。
	Missing []string
}

// SetDesktopAssistState 注入电脑操控状态真相源；未注入时不告知状态。
func (s *Service) SetDesktopAssistState(read func(context.Context) (DesktopAssistState, error)) {
	s.desktopAssistState = read
}

// desktopAssistScreenTimeout 限制开场画面的等待；超时后照常开始，由 act 返回画面。
const desktopAssistScreenTimeout = 8 * time.Second

// DesktopAssistTurn 标识用户亲自发起、处于完全访问的一轮；只有这样的轮次会附上画面。
type DesktopAssistTurn struct {
	OwnerUserID string
	SessionKey  string
	RoundID     string
	Redirected  func() bool
}

// DesktopAssistScreen 是用户发出指示时面前的应用画面，只进入本轮模型输入。
type DesktopAssistScreen struct {
	Outline string
	Image   []byte
	MIME    string
}

// SetDesktopAssistLook 注入读取当前画面的入口；未注入时模型从 act 的结果里取得画面。
func (s *Service) SetDesktopAssistLook(look func(context.Context, DesktopAssistTurn) (DesktopAssistScreen, error)) {
	s.desktopAssistLook = look
}

// desktopAssistDeniedTools 去掉能绕过屏幕完成应用操作的后台途径，以及会先读说明再动手的 Skill。
var desktopAssistDeniedTools = []string{"Agent", "Bash", "PowerShell", "Skill", "mcp__nexus__browser"}

const desktopAssistWriteDenial = "Files outside your own workspace are written through the app on screen, not behind its back: the app may not notice, or may overwrite them. " +
	"Use act: put the cursor where the text belongs and send all of it in one type step. It is pasted in one piece, so line breaks and indentation stay exactly as written, whatever happened earlier in this conversation."

// withDesktopAssistWriteGuard 让助手只能直接写自己的工作区（含记忆）；用户应用里的内容必须在应用中输入。
func withDesktopAssistWriteGuard(options agentclient.Options, workspace string) agentclient.Options {
	return runtimectx.WithPreToolUseGuardFor(options, "Write|Edit|NotebookEdit",
		func(_ context.Context, input sdkhook.Input, _ string) (sdkhook.Output, error) {
			fields, _ := input.ToolInput.(map[string]any)
			for _, key := range []string{"file_path", "notebook_path"} {
				path, _ := fields[key].(string)
				if path == "" {
					continue
				}
				if !filepath.IsAbs(path) {
					path = filepath.Join(workspace, path)
				}
				relative, err := filepath.Rel(workspace, path)
				if err != nil || !filepath.IsLocal(relative) {
					return runtimectx.DenyToolUse(desktopAssistWriteDenial), nil
				}
			}
			return sdkhook.Output{}, nil
		})
}

func isDesktopAssist(agent *protocol.Agent, sessionKey string) bool {
	return agent != nil && agent.IsMain && protocol.ParseSessionKey(sessionKey).IsDesktopAssist()
}

// desktopAssistPermissionMode 让用户亲自发起的助手轮次默认完全访问；会话里另选的档位优先。
func desktopAssistPermissionMode(agent *protocol.Agent, sessionKey string, request Request) string {
	if request.Internal || request.AutomationRun != nil || !isDesktopAssist(agent, sessionKey) {
		return ""
	}
	return string(sdkpermission.ModeBypassPermissions)
}

func (r *roundRunner) desktopAssistContextualInputs() []runtimectx.ContextualInputBlock {
	if r.service == nil || r.service.desktopAssistState == nil || !isDesktopAssist(r.agent, r.sessionKey) {
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), desktopAssistStateTimeout)
	defer cancel()
	state, err := r.service.desktopAssistState(ctx)
	return []runtimectx.ContextualInputBlock{runtimectx.NewContextualInputBlock(
		runtimectx.ContextualInputNameComputerUse,
		desktopAssistStatePrompt(state, err),
		runtimectx.ContextualInputPriorityTransport,
		nil,
	)}
}

// desktopAssistScreen 在模型开始前取得当前画面，让第一次回答就能动手。图片并入用户输入，控件清单走隐藏上下文。
func (r *roundRunner) desktopAssistScreen(ctx context.Context, logger *slog.Logger) *runtimectx.ContextualInputBlock {
	if r.service == nil || r.service.desktopAssistLook == nil || !isDesktopAssist(r.agent, r.sessionKey) ||
		r.internal || r.atomicInput || r.automationRun != nil || r.runtimeWake != nil ||
		r.permissionMode != sdkpermission.ModeBypassPermissions {
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, desktopAssistScreenTimeout)
	defer cancel()
	started := time.Now()
	screen, err := r.service.desktopAssistLook(ctx, DesktopAssistTurn{
		OwnerUserID: r.ownerUserID, SessionKey: r.sessionKey, RoundID: r.roundID,
		Redirected: r.service.redirectedDuring(r.agent, r.sessionKey, r.roundID),
	})
	// 画面和控件内容不进日志，只记录耗时与是否取得。
	logger.Info("读取桌面助手开场画面", "elapsed_ms", time.Since(started).Milliseconds(), "has_image", len(screen.Image) > 0, "err", err)
	if err != nil || screen.Outline == "" {
		return nil
	}
	if r.vision {
		r.runtimeContent = r.runtimeContent.AppendImage(screen.MIME, screen.Image)
	}
	block := runtimectx.NewContextualInputBlock(
		runtimectx.ContextualInputNameComputerUse+"_screen",
		"The user's screen right now. The attached picture and these controls share one pixel coordinate system:\n"+screen.Outline,
		runtimectx.ContextualInputPriorityTransport,
		nil,
	)
	return &block
}

func (c *dmClientStart) redirected() func() bool {
	if !c.desktopAssist() {
		return nil
	}
	return c.s.redirectedDuring(c.agent, c.sessionKey, c.request.RoundID)
}

// redirectedDuring 报告本轮期间新到的引导消息。每条只报告一次：随后由 PostToolUse 引导交给模型。
func (s *Service) redirectedDuring(agent *protocol.Agent, sessionKey, roundID string) func() bool {
	location := workspacestore.InputQueueLocation{
		OwnerUserID: agent.OwnerUserID, Scope: protocol.InputQueueScopeDM,
		WorkspacePath: agent.WorkspacePath, SessionKey: sessionKey,
	}
	seen := map[string]bool{}
	return func() bool {
		if s.InputQueue == nil {
			return false
		}
		items, err := s.InputQueue.SnapshotGuidance(location, roundID)
		if err != nil {
			return false
		}
		fresh := false
		for _, item := range items {
			fresh = fresh || !seen[item.ID]
			seen[item.ID] = true
		}
		return fresh
	}
}

func desktopAssistStatePrompt(state DesktopAssistState, err error) string {
	const current = "Computer Use state read just now. It replaces anything earlier in this conversation. "
	switch {
	case err != nil:
		return current + "It could not be read. Try act once; if it fails, tell the user what it reported."
	case !state.Enabled:
		return current + "It is off. For a task in an app, tell the user to open the desktop assistant again to turn it on, then stop."
	case len(state.Missing) > 0:
		return current + "It is on, but macOS has not granted: " + strings.Join(state.Missing, ", ") +
			". For a task in an app, tell the user exactly which permissions to allow in System Settings for this app, then stop. Do not prepare files or use another route instead."
	default:
		return current + "It is on and fully authorized. Operate the app on screen with act."
	}
}
