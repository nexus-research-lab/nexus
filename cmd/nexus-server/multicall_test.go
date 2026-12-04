package main

import (
	"slices"
	"testing"
)

func TestResolveMultiCall(t *testing.T) {
	tests := []struct {
		name         string
		args         []string
		wantMode     string
		wantArgs     []string
		wantDispatch bool
	}{
		{
			name:         "macos symlink nexusctl",
			args:         []string{"/Applications/Nexus.app/Contents/Resources/bin/nexusctl", "--json", "agent", "list"},
			wantMode:     multiCallModeNexusctl,
			wantArgs:     []string{"--json", "agent", "list"},
			wantDispatch: true,
		},
		{
			name:         "macos symlink nexuscfg",
			args:         []string{"/Applications/Nexus.app/Contents/Resources/bin/nexuscfg", "--help"},
			wantMode:     multiCallModeNexuscfg,
			wantArgs:     []string{"--help"},
			wantDispatch: true,
		},
		{
			name:         "windows uppercase executable name",
			args:         []string{`C:\Users\dev\AppData\Local\Nexus\Resources\bin\NEXUSCTL.EXE`, "--help"},
			wantMode:     multiCallModeNexusctl,
			wantArgs:     []string{"--help"},
			wantDispatch: true,
		},
		{
			name:         "explicit __nexusctl prefix",
			args:         []string{"nexus-server", "__nexusctl", "--json", "room", "list"},
			wantMode:     multiCallModeNexusctl,
			wantArgs:     []string{"--json", "room", "list"},
			wantDispatch: true,
		},
		{
			name:         "explicit __nexuscfg prefix without trailing args",
			args:         []string{"nexus-server.exe", "__nexuscfg"},
			wantMode:     multiCallModeNexuscfg,
			wantArgs:     []string{},
			wantDispatch: true,
		},
		{
			name:         "normal server invocation",
			args:         []string{"/Applications/Nexus.app/Contents/MacOS/nexus-server"},
			wantDispatch: false,
		},
		{
			name:         "server runtime check subcommand",
			args:         []string{"nexus-server", "check-desktop-runtime", "--nxs", "/tmp/nxs"},
			wantDispatch: false,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			mode, forwarded, ok := resolveMultiCall(tc.args)
			if ok != tc.wantDispatch {
				t.Fatalf("resolveMultiCall(%v) ok = %v, want %v", tc.args, ok, tc.wantDispatch)
			}
			if !tc.wantDispatch {
				return
			}
			if mode != tc.wantMode {
				t.Fatalf("mode = %q, want %q", mode, tc.wantMode)
			}
			if forwarded == nil {
				t.Fatalf("forwarded args must be non-nil so cobra does not fall back to os.Args")
			}
			if !slices.Equal(forwarded, tc.wantArgs) {
				t.Fatalf("forwarded = %v, want %v", forwarded, tc.wantArgs)
			}
		})
	}
}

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
