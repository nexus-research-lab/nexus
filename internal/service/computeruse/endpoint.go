// INPUT: the private Computer Use state directory.
// OUTPUT: a local endpoint the operating system accepts, and its cleanup.
// POS: keeps a deep state directory from breaking sidecar startup.
package computeruse

import (
	"os"
	"path/filepath"
	"runtime"
)

// macOS limits a Unix socket path to 104 bytes including its terminator.
const maxSocketPath = 103

func sidecarEndpoint(stateRoot string) (string, func(), error) {
	if runtime.GOOS == "windows" {
		return `\\.\pipe\nexus-cua-` + randomSuffix(), func() {}, nil
	}
	endpoint := filepath.Join(stateRoot, "service.sock")
	if len(endpoint) <= maxSocketPath {
		return endpoint, func() {}, nil
	}
	// MkdirTemp creates a 0700 directory owned by this user.
	directory, err := os.MkdirTemp("", "nexus-cua-")
	if err != nil {
		return "", nil, err
	}
	return filepath.Join(directory, "s.sock"), func() { _ = os.RemoveAll(directory) }, nil
}
