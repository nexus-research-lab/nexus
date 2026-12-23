// INPUT: 桌面助手轮次的可信身份、权限档位与用户权限通道。
// OUTPUT: act 工具与开场画面共用的一个执行器，及其授权、恢复和发送/付款/删除确认。
// POS: 桌面助手连续操作的宿主同意边界；nexus-cua 只执行这里允许的事。
package runtime

import (
	"context"
	"errors"
	"strings"

	sdkpermission "github.com/nexus-research-lab/nexus-agent-sdk-bridge/permission"
	"github.com/nexus-research-lab/nexus-cua/sdk/go/assist/operate"
	"github.com/nexus-research-lab/nexus/internal/mcp/command"
	computercommand "github.com/nexus-research-lab/nexus/internal/mcp/command/computer"
	desktopmcp "github.com/nexus-research-lab/nexus/internal/mcp/desktop"
	"github.com/nexus-research-lab/nexus/internal/mcp/sdktool"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	permissionctx "github.com/nexus-research-lab/nexus/internal/runtime/permission"
	computerusesvc "github.com/nexus-research-lab/nexus/internal/service/computeruse"
	dmsvc "github.com/nexus-research-lab/nexus/internal/service/dm"
)

var errNotApproved = errors.New("用户未批准")

// buildDesktopAssistTools 只给用户本人的桌面助手对话挂载 act。
func buildDesktopAssistTools(
	svc *computerusesvc.Service,
	permissions *permissionctx.Context,
	actor command.Actor,
) []sdktool.Tool {
	if svc == nil || permissions == nil || !actor.IsMainAgent || actor.Round.CommandContext.AutomationRun != nil ||
		!protocol.ParseSessionKey(actor.SessionKey).IsDesktopAssist() || actor.RoundID != actor.LeaseRoundID {
		return nil
	}
	consent := desktopAssistConsent(permissions, actor.LeaseSessionKey, computerUsePreauthorized(actor), actor.Round.Redirected)
	return desktopmcp.BuildTools(func(ctx context.Context) (desktopmcp.Operator, error) {
		return svc.Operator(ctx, actor.OwnerUserID, actor.RoundID, consent)
	})
}

// NewDesktopAssistLook 读取用户面前的应用；DM 只对用户亲自发起且完全访问的轮次调用它。
func NewDesktopAssistLook(
	svc *computerusesvc.Service,
	permissions *permissionctx.Context,
) func(context.Context, dmsvc.DesktopAssistTurn) (dmsvc.DesktopAssistScreen, error) {
	return func(ctx context.Context, turn dmsvc.DesktopAssistTurn) (dmsvc.DesktopAssistScreen, error) {
		if !svc.Enabled() {
			return dmsvc.DesktopAssistScreen{}, nil
		}
		operator, err := svc.Operator(ctx, turn.OwnerUserID, turn.RoundID,
			desktopAssistConsent(permissions, turn.SessionKey, true, turn.Redirected))
		if err != nil {
			return dmsvc.DesktopAssistScreen{}, err
		}
		frame, err := operator.Look(ctx)
		if err != nil {
			return dmsvc.DesktopAssistScreen{}, err
		}
		return dmsvc.DesktopAssistScreen{Outline: frame.Outline(), Image: frame.Image, MIME: frame.MIME}, nil
	}
}

// desktopAssistConsent 把同意集中在一处。完全访问免去逐个应用询问，并允许用户暂停后自动继续；
// 发送、付款与删除始终询问真人，任何档位都不跳过。
func desktopAssistConsent(
	permissions computercommand.PermissionRequester,
	sessionKey string,
	preauthorized bool,
	redirected func() bool,
) computerusesvc.OperatorConsent {
	ask := func(ctx context.Context, request sdkpermission.Request) error {
		decision, _, err := permissions.RequestPermissionWithID(ctx, sessionKey, request)
		if err != nil {
			return err
		}
		if decision.Behavior != sdkpermission.BehaviorAllow {
			return errNotApproved
		}
		return nil
	}
	// 同一轮里批准过的应用不再重复询问；操作串行，无需加锁。
	approved := map[string]bool{}
	allow := func(ctx context.Context, app operate.App) error {
		if preauthorized || approved[app.ApplicationID] {
			return nil
		}
		err := ask(ctx, sdkpermission.Request{
			ToolName: "nexus_computer_use_session", Title: "授权桌面应用操作", DisplayName: "Nexus Assist",
			Description: "允许助手在本轮查看并操作这个应用。",
			Input:       map[string]any{"application": app.Name, "application_id": app.ApplicationID},
		})
		approved[app.ApplicationID] = err == nil
		return err
	}
	consent := computerusesvc.OperatorConsent{
		Authorize: allow, Redirected: redirected,
		Confirm: func(ctx context.Context, app operate.App, step operate.Step, control string) error {
			input := map[string]any{"application": app.Name, "action": step.Do}
			if control != "" {
				input["control"] = control
			}
			if risk := strings.TrimSpace(step.Risk); risk != "" {
				input["risk"] = risk
			}
			return ask(ctx, sdkpermission.Request{
				ToolName: "nexus_computer_use_action", Title: "确认这一步", DisplayName: "Nexus Assist",
				Description: "这一步会发送、付款或删除内容，执行后可能无法撤回。", Input: input,
			})
		},
	}
	if preauthorized {
		consent.Resume = func(context.Context, operate.App) error { return nil }
	}
	return consent
}
