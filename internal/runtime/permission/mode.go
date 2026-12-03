package permission

import (
	"strings"

	sdkpermission "github.com/nexus-research-lab/nexus-agent-sdk-bridge/permission"
)

// NormalizeMode 将 Agent / Session / 定时任务等可持久化配置归一到产品权限档位。
// 产品只保留 default、auto、bypassPermissions；已退役的 acceptEdits、plan、dontAsk
// 与存量迁移一致落到 auto，旧版本前端或手写 API 的未知值回到安全的 default。
func NormalizeMode(mode sdkpermission.Mode) sdkpermission.Mode {
	normalized := sdkpermission.Mode(strings.TrimSpace(string(mode)))
	switch normalized {
	case sdkpermission.ModeDefault,
		sdkpermission.ModeAuto,
		sdkpermission.ModeBypassPermissions:
		return normalized
	case retiredModeAcceptEdits, sdkpermission.ModePlan, retiredModeDontAsk:
		return sdkpermission.ModeAuto
	default:
		return sdkpermission.ModeDefault
	}
}

// 已退役档位只用于把旧值映射到 auto，不再作为宿主可选择或可下发的模式。
const (
	retiredModeAcceptEdits sdkpermission.Mode = "acceptEdits"
	retiredModeDontAsk     sdkpermission.Mode = "dontAsk"
)

// NormalizeRequestMode 归一单次请求的有效权限：在产品档位之外只额外允许 /plan
// 派生的 plan。plan 不是可保存的档位，只随单次请求进入 runtime。
func NormalizeRequestMode(mode sdkpermission.Mode) sdkpermission.Mode {
	if normalized := sdkpermission.Mode(strings.TrimSpace(string(mode))); normalized == sdkpermission.ModePlan {
		return normalized
	}
	return NormalizeMode(mode)
}
