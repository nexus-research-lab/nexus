package main

import (
	"slices"
	"testing"
)

func TestResolveMultiCall(t *testing.T) {
	const macServer = "/Applications/Nexus.app/Contents/MacOS/nexus-server"
	const macCtl = "/Applications/Nexus.app/Contents/Resources/bin/nexusctl"
	const macCfg = "/Applications/Nexus.app/Contents/Resources/bin/nexuscfg"
	const winServer = `C:\Users\dev\AppData\Local\Nexus\Resources\nexus-server.exe`
	tests := []struct {
		name         string
		goos         string
		executable   string
		args         []string
		wantMode     string
		wantArgs     []string
		wantDispatch bool
	}{
		{
			name:         "macos symlink nexusctl",
			goos:         "darwin",
			executable:   macCtl,
			args:         []string{"nexusctl", "--json", "agent", "list"},
			wantMode:     multiCallModeNexusctl,
			wantArgs:     []string{"--json", "agent", "list"},
			wantDispatch: true,
		},
		{
			name:         "macos symlink nexuscfg without args",
			goos:         "darwin",
			executable:   macCfg,
			args:         []string{macCfg},
			wantMode:     multiCallModeNexuscfg,
			wantArgs:     []string{},
			wantDispatch: true,
		},
		{
			name:         "macos spoofed argv0 keeps real executable identity",
			goos:         "darwin",
			executable:   macCfg,
			args:         []string{"nexusctl", "agent", "list"},
			wantMode:     multiCallModeNexuscfg,
			wantArgs:     []string{"agent", "list"},
			wantDispatch: true,
		},
		{
			name:         "macos spoofed argv0 on server does not dispatch",
			goos:         "darwin",
			executable:   macServer,
			args:         []string{"nexusctl", "agent", "list"},
			wantDispatch: false,
		},
		{
			name:         "macos ignores windows prefix",
			goos:         "darwin",
			executable:   macServer,
			args:         []string{macServer, "__nexusctl", "agent", "list"},
			wantDispatch: false,
		},
		{
			name:         "windows shim prefix nexusctl",
			goos:         "windows",
			executable:   winServer,
			args:         []string{winServer, "__nexusctl", "--json", "room", "list"},
			wantMode:     multiCallModeNexusctl,
			wantArgs:     []string{"--json", "room", "list"},
			wantDispatch: true,
		},
		{
			name:         "windows shim prefix nexuscfg without trailing args",
			goos:         "windows",
			executable:   winServer,
			args:         []string{winServer, "__nexuscfg"},
			wantMode:     multiCallModeNexuscfg,
			wantArgs:     []string{},
			wantDispatch: true,
		},
		{
			name:         "windows uppercase executable name",
			goos:         "windows",
			executable:   `C:\Nexus\Resources\bin\NEXUSCTL.EXE`,
			args:         []string{"x", "--help"},
			wantMode:     multiCallModeNexusctl,
			wantArgs:     []string{"--help"},
			wantDispatch: true,
		},
		{
			name:         "windows spoofed argv0 does not dispatch",
			goos:         "windows",
			executable:   winServer,
			args:         []string{"nexusctl.exe", "agent", "list"},
			wantDispatch: false,
		},
		{
			name:         "linux never dispatches by name",
			goos:         "linux",
			executable:   "/usr/local/bin/nexusctl",
			args:         []string{"nexusctl", "--help"},
			wantDispatch: false,
		},
		{
			name:         "linux never dispatches by prefix",
			goos:         "linux",
			executable:   "/usr/local/bin/nexus-server",
			args:         []string{"nexus-server", "__nexusctl", "agent", "list"},
			wantDispatch: false,
		},
		{
			name:         "server runtime check subcommand",
			goos:         "darwin",
			executable:   macServer,
			args:         []string{macServer, "check-desktop-runtime", "--nxs", "/tmp/nxs"},
			wantDispatch: false,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			mode, forwarded, ok := resolveMultiCall(tc.goos, tc.executable, tc.args)
			if ok != tc.wantDispatch {
				t.Fatalf("resolveMultiCall ok = %v, want %v", ok, tc.wantDispatch)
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
