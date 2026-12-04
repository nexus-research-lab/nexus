// INPUT: 主窗口轮次里模型发起的 Bash / PowerShell 工具调用（Write / Agent 已从主窗口工具面移除）。
// OUTPUT: 带 run_in_background 的调用被拒绝，并告诉模型续用已有线程或改用 start_thread；其余调用原样放行。
// POS: 主窗口前厅定位的工具边界：长活交给后台线程，主聊不自己在后台跑，避免旧对话的写法压过提示词。
package dm

import (
	"context"

	sdkhook "github.com/nexus-research-lab/nexus-agent-sdk-bridge/hook"

	runtimectx "github.com/nexus-research-lab/nexus/internal/runtime"
)

const mainWindowBackgroundDenial = "In the main chat, long or background work goes to a background thread. " +
	"Continue the thread that already has this work with message_thread, or call start_thread with a short title and a self-contained task " +
	"(quote_user: true when it comes from the user's request), " +
	"confirm in one sentence, and end your turn. Do not run it here."

// mainWindowBackgroundGuard 只拦 Bash / PowerShell（Windows）的后台运行；前台的一两步命令照常可用。
func mainWindowBackgroundGuard(_ context.Context, input sdkhook.Input, _ string) (sdkhook.Output, error) {
	if input.ToolName != "Bash" && input.ToolName != "PowerShell" {
		return sdkhook.Output{}, nil
	}
	fields, _ := input.ToolInput.(map[string]any)
	if background, _ := fields["run_in_background"].(bool); !background {
		return sdkhook.Output{}, nil
	}
	return runtimectx.DenyToolUse(mainWindowBackgroundDenial), nil
}
