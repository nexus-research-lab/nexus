package main

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestParseRoleNameUsesExecutablePath(t *testing.T) {
	tests := []struct {
		exePath string
		want    string
		wantOK  bool
	}{
		{exePath: `C:\Apps\Nexus\Resources\bin\nexusctl.exe`, want: "nexusctl", wantOK: true},
		{exePath: `C:\Apps\Nexus\Resources\bin\NEXUSCFG.EXE`, want: "nexuscfg", wantOK: true},
		{exePath: "/tmp/nexus-cli-shim", wantOK: false},
	}
	for _, tc := range tests {
		got, ok := parseRoleName(tc.exePath)
		if ok != tc.wantOK || got != tc.want {
			t.Fatalf("parseRoleName(%q) = (%q, %v), want (%q, %v)", tc.exePath, got, ok, tc.want, tc.wantOK)
		}
	}
}

func TestRunIgnoresSpoofedArgv0(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture runs on Unix")
	}
	root := t.TempDir()
	binDir := filepath.Join(root, "bin")
	if err := os.MkdirAll(binDir, 0o755); err != nil {
		t.Fatalf("mkdir bin: %v", err)
	}
	capturePath := filepath.Join(root, "captured.txt")
	script := "#!/bin/sh\nprintf '%s\\n' \"$1\" > '" + capturePath + "'\n"
	if err := os.WriteFile(filepath.Join(root, "nexus-server"), []byte(script), 0o755); err != nil {
		t.Fatalf("write fake server: %v", err)
	}
	shimPath := filepath.Join(binDir, "nexuscfg")
	if code := run([]string{"nexusctl", "agent", "list"}, func() (string, error) { return shimPath, nil }); code != 0 {
		t.Fatalf("exit code = %d, want 0", code)
	}
	raw, err := os.ReadFile(capturePath)
	if err != nil {
		t.Fatalf("read captured args: %v", err)
	}
	if got := strings.TrimSpace(string(raw)); got != "__nexuscfg" {
		t.Fatalf("forwarded role = %q, want __nexuscfg", got)
	}
}

func TestResolveServerExecutable(t *testing.T) {
	gotWin := resolveServerExecutable(filepath.Join("C:", "Nexus", "Resources", "bin", "nexusctl.exe"), "windows")
	wantWin := filepath.Join("C:", "Nexus", "Resources", "nexus-server.exe")
	if gotWin != wantWin {
		t.Fatalf("windows server path = %q, want %q", gotWin, wantWin)
	}
	gotUnix := resolveServerExecutable("/opt/nexus/Resources/bin/nexuscfg", "darwin")
	wantUnix := "/opt/nexus/Resources/nexus-server"
	if gotUnix != wantUnix {
		t.Fatalf("unix server path = %q, want %q", gotUnix, wantUnix)
	}
}

func TestRunForwardsArgsAndExitCode(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script fixture runs on Unix")
	}
	root := t.TempDir()
	binDir := filepath.Join(root, "bin")
	if err := os.MkdirAll(binDir, 0o755); err != nil {
		t.Fatalf("mkdir bin: %v", err)
	}
	capturePath := filepath.Join(root, "captured.txt")
	serverPath := filepath.Join(root, "nexus-server")
	script := "#!/bin/sh\nprintf '%s\\n' \"$@\" > '" + capturePath + "'\nexit 42\n"
	if err := os.WriteFile(serverPath, []byte(script), 0o755); err != nil {
		t.Fatalf("write fake server: %v", err)
	}

	shimPath := filepath.Join(binDir, "nexuscfg")
	code := run(
		[]string{shimPath, "--json", "plan", "--input", `{"name":"测试&符号"}`},
		func() (string, error) { return shimPath, nil },
	)
	if code != 42 {
		t.Fatalf("exit code = %d, want 42", code)
	}
	raw, err := os.ReadFile(capturePath)
	if err != nil {
		t.Fatalf("read captured args: %v", err)
	}
	got := strings.Split(strings.TrimSpace(string(raw)), "\n")
	want := []string{"__nexuscfg", "--json", "plan", "--input", `{"name":"测试&符号"}`}
	if strings.Join(got, "|") != strings.Join(want, "|") {
		t.Fatalf("forwarded args = %#v, want %#v", got, want)
	}
}
