//go:build darwin || windows

package main

import "testing"

func TestRunMultiCallHelpAndUsageExitCode(t *testing.T) {
	if code := runMultiCall(multiCallModeNexusctl, []string{"--help"}); code != 0 {
		t.Fatalf("nexusctl --help exit code = %d, want 0", code)
	}
	if code := runMultiCall(multiCallModeNexuscfg, []string{"--help"}); code != 0 {
		t.Fatalf("nexuscfg --help exit code = %d, want 0", code)
	}
	if code := runMultiCall(multiCallModeNexusctl, []string{"--unknown-flag-for-test"}); code != 64 {
		t.Fatalf("nexusctl unknown flag exit code = %d, want 64", code)
	}
}
