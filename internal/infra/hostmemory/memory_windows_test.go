package hostmemory

import "testing"

func TestEnoughWindowsMemory(t *testing.T) {
	const (
		mib = 1 << 20
		gib = 1 << 30
	)
	cases := []struct {
		name       string
		status     memoryStatusEx
		reserveMiB uint64
		wantOK     bool
		wantErr    bool
	}{
		{
			name: "70 percent physical usage with auto-managed pagefile headroom below 2 GiB",
			status: memoryStatusEx{
				TotalPhys:     16 * gib,
				AvailPhys:     4915 * mib,
				TotalPageFile: 18 * gib,
				AvailPageFile: 1536 * mib,
			},
			reserveMiB: 1024,
			wantOK:     true,
		},
		{
			name: "82 percent physical usage with tight pre-expansion commit headroom",
			status: memoryStatusEx{
				TotalPhys:     16 * gib,
				AvailPhys:     2949 * mib,
				TotalPageFile: 18 * gib,
				AvailPageFile: 800 * mib,
			},
			reserveMiB: 1024,
			wantOK:     true,
		},
		{
			name: "genuine commit exhaustion still rejects even with free physical RAM",
			status: memoryStatusEx{
				TotalPhys:     16 * gib,
				AvailPhys:     4915 * mib,
				TotalPageFile: 16 * gib,
				AvailPageFile: 128 * mib,
			},
			reserveMiB: 1024,
			wantOK:     false,
		},
		{
			name: "physical memory below proportional reserve still rejects",
			status: memoryStatusEx{
				TotalPhys:     16 * gib,
				AvailPhys:     1536 * mib,
				TotalPageFile: 20 * gib,
				AvailPageFile: 4 * gib,
			},
			reserveMiB: 1024,
			wantOK:     false,
		},
		{
			name: "lower configured reserve lowers commit floor",
			status: memoryStatusEx{
				TotalPhys:     16 * gib,
				AvailPhys:     4 * gib,
				TotalPageFile: 16 * gib,
				AvailPageFile: 160 * mib,
			},
			reserveMiB: 128,
			wantOK:     true,
		},
		{
			name: "invalid commit snapshot returns error",
			status: memoryStatusEx{
				TotalPhys:     16 * gib,
				AvailPhys:     4 * gib,
				TotalPageFile: 16 * gib,
				AvailPageFile: 17 * gib,
			},
			reserveMiB: 1024,
			wantErr:    true,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := enoughWindowsMemory(tc.status, tc.reserveMiB)
			if tc.wantErr {
				if err == nil {
					t.Fatalf("expected error, got ok=%v", got)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if got != tc.wantOK {
				t.Fatalf("enoughWindowsMemory() = %v, want %v", got, tc.wantOK)
			}
		})
	}
}
