package permission

import (
	"testing"

	sdkpermission "github.com/nexus-research-lab/nexus-agent-sdk-bridge/permission"
)

// TestNormalizeModeKeepsOnlyProductTiers 固定产品档位：退役模式迁到 auto，未知值回到 default，
// plan 只在单次请求入口保留。
func TestNormalizeModeKeepsOnlyProductTiers(t *testing.T) {
	for _, tc := range []struct {
		input           sdkpermission.Mode
		stored, request sdkpermission.Mode
	}{
		{"default", "default", "default"},
		{" auto ", "auto", "auto"},
		{"bypassPermissions", "bypassPermissions", "bypassPermissions"},
		{"acceptEdits", "auto", "auto"},
		{"dontAsk", "auto", "auto"},
		{"plan", "auto", "plan"},
		{"", "default", "default"},
		{"bypass", "default", "default"},
	} {
		if got := NormalizeMode(tc.input); got != tc.stored {
			t.Errorf("NormalizeMode(%q) = %q, want %q", tc.input, got, tc.stored)
		}
		if got := NormalizeRequestMode(tc.input); got != tc.request {
			t.Errorf("NormalizeRequestMode(%q) = %q, want %q", tc.input, got, tc.request)
		}
	}
}
