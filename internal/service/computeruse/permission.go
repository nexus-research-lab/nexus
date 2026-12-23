// INPUT: 运行时权限快照与宿主系统版本。
// OUTPUT: 用户实际需要在系统设置中处理的权限名。
// POS: macOS 27.3 起由“系统与 App 保护覆盖”同时管理控件、键鼠与接管检测；更早版本保留三项。
package computeruse

import (
	"strconv"
	"strings"

	nexuscua "github.com/nexus-research-lab/nexus-cua/sdk/go"
)

// UsesProtectionOverride reports whether this Mac manages desktop control
// through System & App Protection Override (macOS 27.3 and later).
func UsesProtectionOverride() bool {
	return releaseUsesProtectionOverride(darwinRelease())
}

// Darwin 与 macOS 自 27 起使用相同的主次版本。这里不读产品版本号，
// 它可能对使用旧 SDK 构建的进程返回兼容值。
func releaseUsesProtectionOverride(release string) bool {
	parts := strings.SplitN(release, ".", 3)
	if len(parts) < 2 {
		return false
	}
	major, majorErr := strconv.Atoi(parts[0])
	minor, minorErr := strconv.Atoi(parts[1])
	return majorErr == nil && minorErr == nil && (major > 27 || major == 27 && minor >= 3)
}

// MissingPermissions names the macOS permissions that still block desktop work.
func MissingPermissions(status nexuscua.PermissionStatus) []string {
	return missingPermissions(status, UsesProtectionOverride())
}

func missingPermissions(status nexuscua.PermissionStatus, protectionOverride bool) []string {
	var missing []string
	accessibility := permissionSatisfied(status.Accessibility)
	inputControl := permissionSatisfied(status.InputControl)
	switch {
	case protectionOverride && (!accessibility || !inputControl):
		missing = append(missing, "System & App Protection Override")
	case !accessibility:
		missing = append(missing, "Accessibility")
	}
	if !permissionSatisfied(status.ScreenCapture) {
		missing = append(missing, "Screen Recording")
	}
	if !protectionOverride && !inputControl {
		missing = append(missing, "Input Control")
	}
	return missing
}

func permissionSatisfied(state nexuscua.PermissionState) bool {
	return state == nexuscua.PermissionGranted || string(state) == "not_applicable"
}
