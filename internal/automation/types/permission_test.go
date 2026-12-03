package types

import "testing"

// TestTaskPermissionModeTiers 固定定时任务只接受 default/auto/bypassPermissions，存量退役值读出为 auto。
func TestTaskPermissionModeTiers(t *testing.T) {
	for input, want := range map[string]string{
		"": "default", "default": "default", " auto ": "auto", "bypassPermissions": "bypassPermissions",
		"acceptEdits": "auto", "plan": "auto", "dontAsk": "auto", "unknown": "default",
	} {
		if got := NormalizePermissionMode(input); got != want {
			t.Errorf("NormalizePermissionMode(%q) = %q, want %q", input, got, want)
		}
	}
	for _, mode := range []string{"", "default", "auto", "bypassPermissions"} {
		if err := validatePermissionMode(mode); err != nil {
			t.Errorf("validatePermissionMode(%q) = %v", mode, err)
		}
	}
	for _, mode := range []string{"acceptEdits", "plan", "dontAsk", "bypass"} {
		if err := validatePermissionMode(mode); err == nil {
			t.Errorf("validatePermissionMode(%q) accepted a retired or unknown mode", mode)
		}
	}
}
