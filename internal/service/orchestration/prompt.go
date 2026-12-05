// INPUT: 编译期稳定的最小 execution capability contract（Room 完整版与 DM 精简版）。
// OUTPUT: Room 与 DM 各自适用的稳定执行提示段；主智能体常驻会话（主窗口、项目协调者及线程）由 dm 层跳过，仅存量已绑定 Goal 续航保留。
// POS: 常驻安全边界；详细选择方法按需加载 execution-orchestrator Skill。
package orchestration

import (
	_ "embed"
	"strings"
)

//go:embed prompt_policy.md
var stablePrompt string

//go:embed prompt_policy_dm.md
var dmStablePrompt string

// StablePrompt 返回 Room 多成员协作使用的稳定执行契约。
func StablePrompt() string {
	return strings.TrimSpace(stablePrompt)
}

// DMStablePrompt 返回单 Agent DM（非主智能体，或存量已绑定 Goal 续航）使用的精简执行契约（不含 Room 多成员术语）。
func DMStablePrompt() string {
	return strings.TrimSpace(dmStablePrompt)
}
