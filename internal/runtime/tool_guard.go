// INPUT: Agent runtime Options 与按工具名、工具输入作判断的 PreToolUse 回调。
// OUTPUT: 追加了该回调的 Options，以及带给模型的拒绝结果。
// POS: 宿主按会话语境收窄工具用法的统一挂载点（例如主窗口不在后台跑长活）；放行时返回空响应，不覆盖其他 hook 与权限判断。
package runtime

import (
	"time"

	agentclient "github.com/nexus-research-lab/nexus-agent-sdk-bridge/client"
	sdkhook "github.com/nexus-research-lab/nexus-agent-sdk-bridge/hook"
	sdkpermission "github.com/nexus-research-lab/nexus-agent-sdk-bridge/permission"
)

// WithPreToolUseGuard 在已有 PreToolUse hook 之后追加 callback；callback 放行时应返回空 sdkhook.Output。
func WithPreToolUseGuard(options agentclient.Options, callback sdkhook.Callback) agentclient.Options {
	if callback == nil {
		return options
	}
	hooks := cloneSDKHooks(options.Hooks.Matchers)
	hooks[sdkhook.EventPreToolUse] = append(
		hooks[sdkhook.EventPreToolUse],
		sdkhook.Matcher{Hooks: []sdkhook.Callback{callback}, Timeout: 2 * time.Second},
	)
	options.Hooks.Matchers = hooks
	return options
}

// DenyToolUse 拒绝这次工具调用并把 reason 交给模型，本轮继续。
func DenyToolUse(reason string) sdkhook.Output {
	return sdkhook.Output{
		SpecificOutput: &sdkhook.SpecificOutput{
			HookEventName:            sdkhook.EventPreToolUse,
			PermissionDecision:       sdkpermission.BehaviorDeny,
			PermissionDecisionReason: reason,
		},
	}
}
