package computeruse

import (
	"context"
	"slices"
	"testing"
	"time"

	nexuscua "github.com/nexus-research-lab/nexus-cua/sdk/go"
)

func TestProtectionOverrideStartsWithMacOS273(t *testing.T) {
	for release, want := range map[string]bool{
		"": false, "24.6.0": false, "25.6.0": false, "27.0.0": false, "27.2.0": false,
		"27.3.0": true, "27.10.0": true, "28.0.0": true,
	} {
		if got := releaseUsesProtectionOverride(release); got != want {
			t.Errorf("release %q = %v, want %v", release, got, want)
		}
	}
}

func TestMissingPermissionsFollowsTheSystemVersion(t *testing.T) {
	const granted, denied = nexuscua.PermissionGranted, nexuscua.PermissionDenied
	for _, test := range []struct {
		name     string
		status   nexuscua.PermissionStatus
		override bool
		want     []string
	}{
		{"earlier keeps three", nexuscua.PermissionStatus{Accessibility: denied, ScreenCapture: denied, InputControl: denied}, false,
			[]string{"Accessibility", "Screen Recording", "Input Control"}},
		{"27.3 has two", nexuscua.PermissionStatus{Accessibility: denied, ScreenCapture: denied, InputControl: denied}, true,
			[]string{"System & App Protection Override", "Screen Recording"}},
		{"chosen apps are not enough", nexuscua.PermissionStatus{Accessibility: granted, ScreenCapture: granted, InputControl: denied}, true,
			[]string{"System & App Protection Override"}},
		{"ready", nexuscua.PermissionStatus{Accessibility: granted, ScreenCapture: granted, InputControl: granted}, true, nil},
	} {
		t.Run(test.name, func(t *testing.T) {
			if got := missingPermissions(test.status, test.override); !slices.Equal(got, test.want) {
				t.Fatalf("missing = %v, want %v", got, test.want)
			}
		})
	}
}

type permissionClient struct {
	*fakeClient
	state nexuscua.PermissionState
}

func (c *permissionClient) GetPermissionStatus(context.Context, time.Duration) (nexuscua.PermissionStatus, error) {
	return nexuscua.PermissionStatus{ScreenCapture: nexuscua.PermissionGranted, Accessibility: c.state, InputControl: nexuscua.PermissionGranted}, nil
}

type permissionSupervisor struct {
	fakeSupervisor
	current, fresh Client
}

func (s *permissionSupervisor) Start(context.Context) (Client, error) { return s.current, nil }

func (s *permissionSupervisor) Restart(context.Context) (Client, error) {
	s.restarts++
	s.current = s.fresh
	return s.current, nil
}

func TestPermissionCheckReplacesARuntimeStartedBeforeTheGrant(t *testing.T) {
	ctx := context.Background()
	newService := func(override bool) (*Service, *permissionSupervisor) {
		supervisor := &permissionSupervisor{
			current: &permissionClient{&fakeClient{}, nexuscua.PermissionDenied},
			fresh:   &permissionClient{&fakeClient{}, nexuscua.PermissionGranted},
		}
		service := NewServiceWithSupervisor(true, supervisor)
		service.protectionOverride = override
		// 首次检查刚启动的进程不需要重启。
		if status, err := service.CheckPermissions(ctx); err != nil || status.Accessibility != nexuscua.PermissionDenied || supervisor.restarts != 0 {
			t.Fatalf("first check = %+v, %v, restarts %d", status, err, supervisor.restarts)
		}
		return service, supervisor
	}

	service, supervisor := newService(true)
	for range 2 {
		status, err := service.CheckPermissions(ctx)
		if err != nil || status.Accessibility != nexuscua.PermissionGranted || supervisor.restarts != 1 {
			t.Fatalf("recheck = %+v, %v, restarts %d", status, err, supervisor.restarts)
		}
	}

	busy, supervisor := newService(true)
	if _, err := busy.Round(ctx, "owner-a", "round-a"); err != nil {
		t.Fatal(err)
	}
	if _, err := busy.CheckPermissions(ctx); err != nil || supervisor.restarts != 0 {
		t.Fatalf("active round was interrupted: %v, restarts %d", err, supervisor.restarts)
	}

	earlier, supervisor := newService(false)
	if _, err := earlier.CheckPermissions(ctx); err != nil || supervisor.restarts != 0 {
		t.Fatalf("earlier macOS restarted: %v, restarts %d", err, supervisor.restarts)
	}
}
