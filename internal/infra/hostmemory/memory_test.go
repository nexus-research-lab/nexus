package hostmemory

import (
	"runtime"
	"testing"
)

func TestNativeMemoryProbe(t *testing.T) {
	if runtime.GOOS != "darwin" && runtime.GOOS != "windows" && runtime.GOOS != "linux" {
		t.Skip("no native probe")
	}
	if _, _, err := memoryAvailable(512); err != nil {
		t.Fatal(err)
	}
	if total, err := totalMemory(); err != nil || total == 0 {
		t.Fatalf("totalMemory = %d, %v", total, err)
	}
	limit := DefaultSessionLimit()
	if limit < minDefaultSessions || limit > maxDefaultSessions {
		t.Fatalf("DefaultSessionLimit = %d", limit)
	}
	t.Logf("host accepts new work: %v, default sessions: %d", NewAdmissionProbe(512, nil, nil)(), limit)
}

func TestEnoughMemoryHonorsConfiguredReserve(t *testing.T) {
	for _, tt := range []struct {
		total, available, reserve uint64
		want, wantErr             bool
	}{
		// 16 GiB 宿主机仅按显式保留线判断，不再额外强求 15%/2 GiB。
		{16 << 30, 1536 << 20, 512, true, false},
		{16 << 30, 512 << 20, 512, true, false},
		{16 << 30, 511 << 20, 512, false, false},
		{16 << 30, 300 << 20, 256, true, false},
		{64 << 30, 1024 << 20, 1024, true, false},
		{0, 0, 512, false, true},
		{8 << 30, 9 << 30, 512, false, true},
	} {
		got, err := enoughMemory(tt.total, tt.available, tt.reserve)
		if got != tt.want || (err != nil) != tt.wantErr {
			t.Errorf("snapshot=%+v got=%v err=%v", tt, got, err)
		}
	}
}

func TestWindowsEnoughMemorySeparatesPhysicalAndCommitHeadroom(t *testing.T) {
	const gib = 1 << 30
	const mib = 1 << 20
	for _, tt := range []struct {
		name          string
		totalPhys     uint64
		availPhys     uint64
		totalPageFile uint64
		availPageFile uint64
		reserve       uint64
		want          bool
		wantErr       bool
	}{
		{
			name:          "normal desktop with auto-expanding pagefile",
			totalPhys:     16 * gib,
			availPhys:     1536 * mib,
			totalPageFile: 20 * gib,
			availPageFile: 700 * mib,
			reserve:       512,
			want:          true,
		},
		{
			name:          "larger physical reserve keeps commit floor capped at 256MiB",
			totalPhys:     16 * gib,
			availPhys:     1536 * mib,
			totalPageFile: 20 * gib,
			availPageFile: 400 * mib,
			reserve:       1024,
			want:          true,
		},
		{
			name:          "avail pagefile exceeding total phys is valid",
			totalPhys:     16 * gib,
			availPhys:     4 * gib,
			totalPageFile: 32 * gib,
			availPageFile: 20 * gib,
			reserve:       512,
			want:          true,
		},
		{
			name:          "commit headroom near exhaustion rejects",
			totalPhys:     16 * gib,
			availPhys:     4 * gib,
			totalPageFile: 16 * gib,
			availPageFile: 200 * mib,
			reserve:       512,
			want:          false,
		},
		{
			name:          "physical headroom below reserve rejects",
			totalPhys:     16 * gib,
			availPhys:     400 * mib,
			totalPageFile: 24 * gib,
			availPageFile: 4 * gib,
			reserve:       512,
			want:          false,
		},
		{
			name:          "custom small reserve lowers both thresholds",
			totalPhys:     8 * gib,
			availPhys:     200 * mib,
			totalPageFile: 10 * gib,
			availPageFile: 150 * mib,
			reserve:       128,
			want:          true,
		},
		{
			name:          "invalid avail phys errors",
			totalPhys:     8 * gib,
			availPhys:     9 * gib,
			totalPageFile: 10 * gib,
			availPageFile: 4 * gib,
			reserve:       512,
			wantErr:       true,
		},
		{
			name:          "invalid avail pagefile errors",
			totalPhys:     8 * gib,
			availPhys:     4 * gib,
			totalPageFile: 10 * gib,
			availPageFile: 11 * gib,
			reserve:       512,
			wantErr:       true,
		},
	} {
		t.Run(tt.name, func(t *testing.T) {
			got, err := windowsEnoughMemory(tt.totalPhys, tt.availPhys, tt.totalPageFile, tt.availPageFile, tt.reserve)
			if got != tt.want || (err != nil) != tt.wantErr {
				t.Fatalf("got=(%v, %v), want=(%v, err=%v)", got, err, tt.want, tt.wantErr)
			}
		})
	}
}
