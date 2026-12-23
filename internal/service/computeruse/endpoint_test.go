// INPUT: state directories of ordinary and excessive depth.
// OUTPUT: a bindable private socket path that leaves nothing behind.
// POS: regression for sidecar startup failing under a deep state directory.
package computeruse

import (
	"net"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestSidecarEndpointStaysBindable(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("named pipes have no such limit")
	}
	short := "/tmp/nexus"
	if endpoint, _, err := sidecarEndpoint(short); err != nil || endpoint != filepath.Join(short, "service.sock") {
		t.Fatalf("short endpoint = %q, %v", endpoint, err)
	}
	endpoint, cleanup, err := sidecarEndpoint(filepath.Join(short, strings.Repeat("deep/", 30)))
	if err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(filepath.Dir(endpoint))
	if err != nil || info.Mode().Perm() != 0o700 {
		t.Fatalf("endpoint directory = %v, %v", info, err)
	}
	listener, err := net.Listen("unix", endpoint)
	if err != nil {
		t.Fatal(err)
	}
	_ = listener.Close()
	cleanup()
	if _, err := os.Stat(filepath.Dir(endpoint)); !os.IsNotExist(err) {
		t.Fatalf("endpoint directory remains: %v", err)
	}
}
