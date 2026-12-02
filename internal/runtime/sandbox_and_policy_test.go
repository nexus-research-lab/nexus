// sandbox_and_policy_test.go 覆盖进程策略、资源、沙箱准入、诊断与替换测试。
package runtime

import (
	"context"
	"errors"
	goruntime "runtime"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	agentclient "github.com/nexus-research-lab/nexus-agent-sdk-bridge/client"
	sdkpermission "github.com/nexus-research-lab/nexus-agent-sdk-bridge/permission"
	sdkprotocol "github.com/nexus-research-lab/nexus-agent-sdk-bridge/protocol"
	"github.com/nexus-research-lab/nexus/internal/protocol"
)

// TestProcessPolicyIncludesHostSandboxRequirements 不因 json:"-" 丢失初始化权威。
func TestProcessPolicyIncludesHostSandboxRequirements(t *testing.T) {
	base := agentclient.Options{Sandbox: &agentclient.SandboxSettings{RequireSandbox: true}}
	previous := managedRuntimeProcessPolicyFingerprint(base)
	for _, change := range []func(){
		func() { base.Sandbox.RequireFileTools = true },
		func() { base.Sandbox.RequireSearchTools = true },
		func() { base.Sandbox.RequireMediaFiles = true },
		func() { base.Sandbox.RequireMediaNetwork = true },
		func() { base.Sandbox.RequireMCPNetwork = true },
		func() { base.Sandbox.RequireMCPHelpers = true },
		func() { base.Sandbox.RequireMCPStdio = true },
		func() { base.MCP.StrictConfig = true },
		func() { base.Sandbox.RequireNotebookFiles = true },
		func() { base.Sandbox.RequireSkillFiles = true },
		func() { base.Sandbox.RequireContextFiles = true },
		func() { base.Sandbox.RequireProjectFiles = true },
		func() { base.Sandbox.RequireManagedPolicy = true },
		func() { base.Sandbox.RequireSettingsFiles = true },
		func() { base.Sandbox.RequireSettingsWrites = true },
		func() {
			base.Sandbox.Resources = &agentclient.SandboxResourcePolicy{Version: 1, WriteScope: agentclient.SandboxWriteScopeReadOnly, ScratchRoot: t.TempDir()}
		},
		func() { base.Sandbox.Resources.WriteScope = agentclient.SandboxWriteScopeWorkspaceWrite },
		func() { base.Sandbox.Resources.ScratchRoot = t.TempDir() },
	} {
		change()
		next := managedRuntimeProcessPolicyFingerprint(base)
		if next == previous {
			t.Fatal("host sandbox requirement did not change process identity")
		}
		previous = next
	}
}

func TestProcessPolicyIncludesRuntimeConfigAndUnsetEnv(t *testing.T) {
	enable := true
	disable := false
	base := agentclient.Options{
		UnsetEnv: []string{"DATABASE_URL", "OPENAI_API_KEY"},
		RuntimeConfig: &agentclient.RuntimeConfig{
			Version: 1,
			Memory:  &agentclient.RuntimeMemoryConfig{AutoMemoryExtraction: &enable},
		},
	}
	// UnsetEnv 顺序无关，不应触发无意义替换。
	reordered := base
	reordered.UnsetEnv = []string{"OPENAI_API_KEY", "DATABASE_URL"}
	if managedRuntimeProcessPolicyFingerprint(base) != managedRuntimeProcessPolicyFingerprint(reordered) {
		t.Fatal("reordered UnsetEnv unexpectedly changed process policy fingerprint")
	}

	// RuntimeConfig 变化必须触发替换。
	changedConfig := base
	changedConfig.RuntimeConfig = &agentclient.RuntimeConfig{
		Version: 1,
		Memory:  &agentclient.RuntimeMemoryConfig{AutoMemoryExtraction: &disable},
	}
	if managedRuntimeProcessPolicyFingerprint(base) == managedRuntimeProcessPolicyFingerprint(changedConfig) {
		t.Fatal("RuntimeConfig change did not change process policy fingerprint")
	}

	// UnsetEnv 新增或移除必须触发替换。
	changedUnset := base
	changedUnset.UnsetEnv = []string{"DATABASE_URL"}
	if managedRuntimeProcessPolicyFingerprint(base) == managedRuntimeProcessPolicyFingerprint(changedUnset) {
		t.Fatal("UnsetEnv change did not change process policy fingerprint")
	}

	// EnvInheritance 变化必须触发替换。
	changedInherit := base
	changedInherit.EnvInheritance = agentclient.EnvInheritMinimal
	if managedRuntimeProcessPolicyFingerprint(base) == managedRuntimeProcessPolicyFingerprint(changedInherit) {
		t.Fatal("EnvInheritance change did not change process policy fingerprint")
	}
}

func TestProviderOwnershipChangeReplacesRuntime(t *testing.T) {
	for _, key := range []string{"NEXUS_PROVIDER_MANAGED_BY_HOST", "NEXUS_SUBPROCESS_ENV_SCRUB", "CLAUDE_CODE_SUBPROCESS_ENV_SCRUB", "NEXUS_AUTO_DREAM_WAKE_MODE", "NEXUS_MEMORY_DIR", "NEXUS_ENABLE_REMOTE_MEMORY", "NEXUS_REMOTE_MEMORY_DIR"} {
		t.Run(key, func(t *testing.T) {
			stale, fresh := &fakeRuntimeClient{}, &fakeRuntimeClient{}
			manager := NewManagerWithFactory(&fakeRuntimeFactory{clients: []*fakeRuntimeClient{stale, fresh}})
			base := agentclient.Options{CWD: t.TempDir(), Env: map[string]string{key: "0"}}
			first, err := manager.GetOrCreate(t.Context(), "agent:nexus:ws:dm:provider-policy", base)
			if err != nil {
				t.Fatal(err)
			}
			next := base
			next.Env = map[string]string{key: "1"}
			if key == "NEXUS_AUTO_DREAM_WAKE_MODE" {
				next.Env[key] = "host"
			}
			second, err := manager.GetOrCreate(t.Context(), "agent:nexus:ws:dm:provider-policy", next)
			if err != nil {
				t.Fatal(err)
			}
			if first != stale || second != fresh || stale.reconfigureCalls != 0 || stale.disconnectCalls != 1 {
				t.Fatal("process-owned environment change reused the old runtime")
			}
		})
	}
}

// 同 key 排队与等待全局名额共享一次等待预算。
func TestResourceAdmissionWaitBudgetIncludesSameSessionQueue(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		m := NewManagerWithFactory(runtimeFactoryFunc(func(agentclient.Options) Client { return &fakeRuntimeClient{} }))
		m.SetResourceLimits(ResourceLimits{MaxSessions: 1})
		if _, err := m.GetOrCreate(t.Context(), "occupied", agentclient.Options{}); err != nil {
			t.Fatal(err)
		}
		if err := m.StartRound(t.Context(), "occupied", "r", nil); err != nil {
			t.Fatal(err)
		}
		started := time.Now()
		done := make(chan error, 3)
		for range cap(done) {
			go func() { _, err := m.GetOrCreate(t.Context(), "same", agentclient.Options{}); done <- err }()
		}
		for range cap(done) {
			if err := <-done; !errors.Is(err, ErrRuntimeResourceBusy) || !errors.Is(err, context.DeadlineExceeded) {
				t.Fatal(err)
			}
		}
		if elapsed := time.Since(started); elapsed != runtimeResourceWaitTimeout {
			t.Fatalf("three concurrent requests waited %s", elapsed)
		}
	})
}

type followupReceiptClient struct {
	fakeRuntimeClient
	deliver func() (sdkprotocol.TaskRunState, error)
}

func (c *followupReceiptClient) SendTaskMessageWithState(context.Context, string, string, string) (sdkprotocol.TaskRunState, error) {
	return c.deliver()
}

// 回执与消息流可以乱序；续跑投递前占位，旧终态和迟到的 running 回执不能覆盖新状态。
func TestResourceAdmissionFollowupSurvivesEvictionAndReleasesOnTerminal(t *testing.T) {
	client := &followupReceiptClient{}
	m := NewManagerWithFactory(runtimeFactoryFunc(func(agentclient.Options) Client { return client }))
	m.SetResourceLimits(ResourceLimits{MaxSubagents: 1})
	if _, err := m.GetOrCreate(t.Context(), "parent", agentclient.Options{}); err != nil {
		t.Fatal(err)
	}
	update := func(gen int, status string) {
		m.ObserveSubagentRun("parent", client, sdkprotocol.ReceivedMessage{TaskUpdated: &sdkprotocol.TaskUpdatedMessage{TaskID: "child", RunGeneration: gen, Patch: sdkprotocol.TaskUpdatedPatch{Status: status}, Additional: map[string]any{"task_type": "local_agent"}}})
	}
	update(1, "completed")
	count := func() int { m.mu.RLock(); defer m.mu.RUnlock(); return activeSubagentBindings(m.sessions["parent"]) }
	client.deliver = func() (sdkprotocol.TaskRunState, error) {
		if closed, err := m.closeIdleSessions(t.Context(), 0, 1); closed != 0 || err != nil {
			t.Fatalf("evicted during delivery: %d, %v", closed, err)
		}
		if err := m.SendTaskMessage(t.Context(), "parent", "other", "message", ""); !errors.Is(err, ErrRuntimeResourceBusy) {
			t.Fatalf("second child admitted: %v", err)
		}
		return sdkprotocol.TaskRunState{Generation: 2, Status: "running"}, nil
	}
	if err := m.SendTaskMessage(t.Context(), "parent", "child", "resume", ""); err != nil {
		t.Fatal(err)
	}
	update(1, "completed")
	if got := count(); got != 1 {
		t.Fatalf("late previous completion released resumed run: %d", got)
	}
	client.deliver = func() (sdkprotocol.TaskRunState, error) {
		update(2, "completed")
		return sdkprotocol.TaskRunState{Generation: 2, Status: "running"}, nil
	}
	if err := m.SendTaskMessage(t.Context(), "parent", "child", "continue", ""); err != nil {
		t.Fatal(err)
	}
	if got := count(); got != 0 {
		t.Fatalf("late receipt resurrected completed run: %d", got)
	}
}

// 内存压力可能来自宿主外的程序；一个等待者最多回收一个空闲会话。
func TestResourceAdmissionMemoryPressureReclaimsOncePerWaiter(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		m := NewManagerWithFactory(runtimeFactoryFunc(func(agentclient.Options) Client { return &fakeRuntimeClient{} }))
		keys := []string{"a", "b", "c"}
		for _, key := range keys {
			if _, err := m.GetOrCreate(t.Context(), key, agentclient.Options{}); err != nil {
				t.Fatal(err)
			}
		}
		m.SetResourceLimits(ResourceLimits{MemoryAvailable: func() bool { return false }})
		if _, err := m.GetOrCreate(t.Context(), "new", agentclient.Options{}); !errors.Is(err, ErrRuntimeMemoryPressure) {
			t.Fatalf("memory pressure admitted startup: %v", err)
		}
		remaining := 0
		for _, key := range keys {
			if m.SessionClient(key) != nil {
				remaining++
			}
		}
		if remaining != len(keys)-1 {
			t.Fatalf("memory pressure reclaimed %d sessions, want 1", len(keys)-remaining)
		}
	})
}

type statefulConnectedClient struct {
	fakeRuntimeClient
	connected bool
}

func (c *statefulConnectedClient) IsConnected() bool { return c.connected }

func (c *statefulConnectedClient) Connect(context.Context) error {
	c.connected = true
	return nil
}

// 已有连接的热会话续聊不会拉起新子进程，内存紧张时应直接放行且不误回收其他会话；
// 已断开的会话重连仍须经过内存准入。
func TestResourceAdmissionAllowsConnectedWarmSessionUnderMemoryPressure(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		clients := map[string]*statefulConnectedClient{}
		m := NewManagerWithFactory(runtimeFactoryFunc(func(opts agentclient.Options) Client {
			client := &statefulConnectedClient{}
			clients[opts.CWD] = client
			return client
		}))
		for _, key := range []string{"warm", "other"} {
			startup, err := m.BeginClientStartup(t.Context(), key, "")
			if err != nil {
				t.Fatal(err)
			}
			if _, err := startup.GetOrCreateWithFactory(t.Context(), agentclient.Options{CWD: key}, nil); err != nil {
				startup.Close()
				t.Fatal(err)
			}
			if err := startup.Connect(t.Context()); err != nil {
				startup.Close()
				t.Fatal(err)
			}
			startup.Close()
		}
		m.SetResourceLimits(ResourceLimits{MemoryAvailable: func() bool { return false }})

		startup, err := m.BeginClientStartup(t.Context(), "warm", "")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := startup.GetOrCreateWithFactory(t.Context(), agentclient.Options{CWD: "warm"}, nil); err != nil {
			startup.Close()
			t.Fatalf("warm connected session blocked by memory pressure: %v", err)
		}
		if err := startup.Connect(t.Context()); err != nil {
			startup.Close()
			t.Fatalf("warm connected session connect blocked by memory pressure: %v", err)
		}
		startup.Close()
		if m.SessionClient("other") == nil {
			t.Fatal("warm session reuse should not evict other idle sessions")
		}

		// 底层进程断开后重连会拉起新进程，必须重新接受内存准入。
		clients["warm"].connected = false
		if _, err := m.GetOrCreate(t.Context(), "warm", agentclient.Options{CWD: "warm"}); !errors.Is(err, ErrRuntimeMemoryPressure) {
			t.Fatalf("disconnected session bypassed memory pressure: %v", err)
		}
	})
}

func TestDesktopSandboxFullAccessKeepsMCPWithoutRestrictedCapabilities(t *testing.T) {
	options := agentclient.Options{Runtime: agentclient.RuntimeOptions{Kind: agentclient.RuntimeNXS, PermissionMode: sdkpermission.ModeBypassPermissions}}
	options.MCP.StrictConfig = true
	if err := validateDesktopSandboxOptions(options); err != nil {
		t.Fatal(err)
	}
	if len(requiredSandboxCapabilities(options)) != 0 {
		t.Fatal("full access requires sandbox capabilities")
	}
	options.MCP.StrictConfig = false
	if err := validateDesktopSandboxOptions(options); err == nil {
		t.Fatal("full access silently disabled strict MCP")
	}
	options.MCP.StrictConfig = true
	options.Runtime.PermissionMode = sdkpermission.ModeDefault
	if err := validateDesktopSandboxOptions(options); err == nil {
		t.Fatal("restricted mode accepted absent sandbox")
	}
}

func TestDesktopSandboxOptionsRequireMCPContractOnEveryPlatform(t *testing.T) {
	yes := true
	settings := &agentclient.SandboxSettings{
		RequireSandbox: true, RequireFileTools: true, RequireSearchTools: true, RequireMediaFiles: true, RequireMediaNetwork: true, RequireMCPNetwork: true, RequireMCPHelpers: true, RequireMCPStdio: true, RequireNotebookFiles: true, RequireSkillFiles: true, RequireContextFiles: true, RequireProjectFiles: true, RequireManagedPolicy: true, RequireSettingsFiles: true, RequireSettingsWrites: true, Enabled: &yes, FailIfUnavailable: &yes,
	}
	if goruntime.GOOS == "windows" {
		settings.Resources = &agentclient.SandboxResourcePolicy{Version: 1}
	}
	options := agentclient.Options{Runtime: agentclient.RuntimeOptions{Kind: agentclient.RuntimeNXS}, Sandbox: settings}
	options.MCP.StrictConfig = true
	if err := validateDesktopSandboxOptions(options); err != nil {
		t.Fatalf("complete contract rejected: %v", err)
	}
	if got := len(requiredSandboxCapabilities(options)); got != len(nxsSandboxRequirements) {
		t.Fatalf("required %d capabilities, want %d", got, len(nxsSandboxRequirements))
	}
	options.MCP.StrictConfig = false
	if err := validateDesktopSandboxOptions(options); err == nil || !strings.Contains(err.Error(), "mcp_strict_config") {
		t.Fatalf("missing strict MCP config accepted: %v", err)
	}
	options.MCP.StrictConfig = true
	settings.RequireMCPStdio = false
	if err := validateDesktopSandboxOptions(options); err == nil || !strings.Contains(err.Error(), "mcp_stdio") {
		t.Fatalf("missing MCP stdio requirement accepted: %v", err)
	}
}

func TestSandboxStartupExplanationPreservesCause(t *testing.T) {
	cause := errors.New("failed to load processmodel.dll: The specified module could not be found. (os error 126)")
	client := &agentClient{newSession: func(context.Context, agentclient.Options) (*agentclient.Session, error) { return nil, cause }}
	_, err := client.openSession(context.Background(), agentclient.Options{})
	if !errors.Is(err, cause) || !strings.Contains(err.Error(), "当前 Windows 未提供桌面沙箱所需的系统 API") {
		t.Fatalf("lost explanation or cause: %v", err)
	}
}

func TestDesktopSandboxModeChangeRetiresInsteadOfHotUpdate(t *testing.T) {
	for _, modes := range [][2]sdkpermission.Mode{{sdkpermission.ModeDefault, sdkpermission.ModeBypassPermissions}, {sdkpermission.ModeBypassPermissions, sdkpermission.ModeAuto}} {
		client := &agentClient{options: agentclient.Options{Env: map[string]string{protocol.NexusDesktopSandboxPolicyEnvName: "1"}, Runtime: agentclient.RuntimeOptions{PermissionMode: modes[0]}}}
		if err := client.SetPermissionMode(context.Background(), modes[1]); !errors.Is(err, ErrDesktopSandboxPolicyChanged) {
			t.Fatalf("transition did not require replacement: %v", err)
		}
		if !client.retired || client.options.Runtime.PermissionMode != modes[0] {
			t.Fatal("old process was hot-updated or remained usable")
		}
		if err := client.Connect(context.Background()); !errors.Is(err, agentclient.ErrAborted) {
			t.Fatalf("retired client reconnected: %v", err)
		}
	}
	client := &agentClient{options: agentclient.Options{Env: map[string]string{protocol.NexusDesktopSandboxPolicyEnvName: "1"}, Runtime: agentclient.RuntimeOptions{PermissionMode: sdkpermission.ModeDefault}}}
	if err := client.SetPermissionMode(context.Background(), sdkpermission.ModeAuto); err != nil || client.retired {
		t.Fatalf("same sandbox boundary could not hot update: %v", err)
	}
}

func TestManagerHandlesSandboxModeReplacementAsExpectedTransition(t *testing.T) {
	stale := &fakeRuntimeClient{permissionModeErr: ErrDesktopSandboxPolicyChanged}
	manager := NewManagerWithFactory(&fakeRuntimeFactory{clients: []*fakeRuntimeClient{stale}})
	key := "agent:agent-a:ws:dm:policy-switch"
	if _, err := manager.GetOrCreate(context.Background(), key, agentclient.Options{}); err != nil {
		t.Fatal(err)
	}
	if err := manager.SetPermissionModeForAgent(context.Background(), "agent-a", sdkpermission.ModeBypassPermissions); err != nil {
		t.Fatal(err)
	}
	if stale.disconnectCalls != 1 || manager.HasSession(key) {
		t.Fatal("old runtime remained available")
	}
}

func TestManagerSetPermissionModeForSessionTargetsExactSession(t *testing.T) {
	target := &fakeRuntimeClient{}
	sibling := &fakeRuntimeClient{}
	sandboxStale := &fakeRuntimeClient{permissionModeErr: ErrDesktopSandboxPolicyChanged}
	manager := NewManagerWithFactory(&fakeRuntimeFactory{clients: []*fakeRuntimeClient{target, sibling, sandboxStale}})

	targetKey := "agent:agent-a:ws:dm:sess-1"
	siblingKey := "agent:agent-a:ws:dm:sess-2"
	sandboxKey := "agent:agent-a:ws:dm:sess-3"
	for _, key := range []string{targetKey, siblingKey, sandboxKey} {
		if _, err := manager.GetOrCreate(context.Background(), key, agentclient.Options{}); err != nil {
			t.Fatal(err)
		}
	}

	if err := manager.SetPermissionModeForSession(context.Background(), targetKey, sdkpermission.ModeAuto); err != nil {
		t.Fatalf("SetPermissionModeForSession(target) error = %v", err)
	}
	if len(target.permissionModes) != 1 || target.permissionModes[0] != sdkpermission.ModeAuto {
		t.Fatalf("target permission modes = %#v, want [auto]", target.permissionModes)
	}
	if len(sibling.permissionModes) != 0 {
		t.Fatalf("sibling session should not be touched: %#v", sibling.permissionModes)
	}

	if err := manager.SetPermissionModeForSession(context.Background(), sandboxKey, sdkpermission.ModeBypassPermissions); err != nil {
		t.Fatalf("SetPermissionModeForSession(sandbox) error = %v", err)
	}
	if sandboxStale.disconnectCalls != 1 || manager.HasSession(sandboxKey) {
		t.Fatal("sandbox boundary transition did not close target session")
	}
	if !manager.HasSession(targetKey) || !manager.HasSession(siblingKey) {
		t.Fatal("other sessions were closed unexpectedly")
	}
}

func TestManagerReplacesRuntimeForSandboxTransitions(t *testing.T) {
	for _, startRestricted := range []bool{false, true} {
		name := "enable"
		if startRestricted {
			name = "disable"
		}
		t.Run(name, func(t *testing.T) {
			stale, fresh := &fakeRuntimeClient{}, &fakeRuntimeClient{}
			manager := NewManagerWithFactory(&fakeRuntimeFactory{clients: []*fakeRuntimeClient{stale, fresh}})
			enabled := true
			restricted := &agentclient.SandboxSettings{Enabled: &enabled, FailIfUnavailable: &enabled}
			before := agentclient.Options{CWD: t.TempDir()}
			if startRestricted {
				before.Sandbox = restricted
			}
			key := "agent:nexus:ws:dm:sandbox-transition"
			if _, err := manager.GetOrCreate(context.Background(), key, before); err != nil {
				t.Fatal(err)
			}
			after := before
			if startRestricted {
				after.Sandbox = nil
			} else {
				after.Sandbox = restricted
			}
			got, err := manager.GetOrCreate(context.Background(), key, after)
			if err != nil {
				t.Fatal(err)
			}
			if got != fresh || stale.disconnectCalls != 1 || stale.reconfigureCalls != 0 {
				t.Fatalf("sandbox transition reused stale runtime: got=%p fresh=%p disconnect=%d reconfigure=%d", got, fresh, stale.disconnectCalls, stale.reconfigureCalls)
			}
		})
	}
}

func TestRuntimeOwnerAndProviderContextWithoutChildEnvMetadata(t *testing.T) {
	ctxOwnerA := WithRuntimeProvider(WithRuntimeOwner(t.Context(), "owner-a"), "provider-alpha")
	ctxOwnerB := WithRuntimeProvider(WithRuntimeOwner(t.Context(), "owner-b"), "provider-beta")

	opts := agentclient.Options{
		CWD:     t.TempDir(),
		Runtime: agentclient.RuntimeOptions{Kind: agentclient.RuntimeNXS},
		Model:   "claude-sonnet",
		Env: map[string]string{
			"NEXUS_API_PROVIDER": "anthropic-compatible",
		},
	}

	// 验证上下文中的 provider 参与 cache surface 归因，且无需写入 NEXUS_RUNTIME_PROVIDER。
	profileA, err := cacheSurfaceProfileFromOptions(ctxOwnerA, opts)
	if err != nil {
		t.Fatal(err)
	}
	profileB, err := cacheSurfaceProfileFromOptions(ctxOwnerB, opts)
	if err != nil {
		t.Fatal(err)
	}
	if profileA.ProviderFingerprint == "" || profileA.ProviderFingerprint == profileB.ProviderFingerprint {
		t.Fatalf("context provider fingerprints did not distinguish providers: A=%q B=%q", profileA.ProviderFingerprint, profileB.ProviderFingerprint)
	}

	// 验证 Manager 通过上下文 owner 强制会话归属校验，无需 NEXUS_RUNTIME_USER_ID。
	manager := NewManagerWithFactory(&fakeRuntimeFactory{clients: []*fakeRuntimeClient{{}, {}}})
	if _, err := manager.GetOrCreate(ctxOwnerA, "agent:nexus:ws:dm:ctx-owner", opts); err != nil {
		t.Fatalf("GetOrCreate(owner-a) error = %v", err)
	}
	if _, err := manager.GetOrCreate(ctxOwnerB, "agent:nexus:ws:dm:ctx-owner", opts); err == nil || !strings.Contains(err.Error(), "owner mismatch") {
		t.Fatalf("GetOrCreate(owner-b) = %v, want owner mismatch", err)
	}

	// 验证 Windows 路径变量变化同样触发 process policy 指纹变更。
	winA := opts
	winA.Env = map[string]string{"USERPROFILE": `C:\nexus\users\owner-a\home`, "TEMP": `C:\nexus\users\owner-a\tmp`}
	winB := opts
	winB.Env = map[string]string{"USERPROFILE": `C:\nexus\users\owner-b\home`, "TEMP": `C:\nexus\users\owner-b\tmp`}
	if managedRuntimeProcessPolicyFingerprint(winA) == managedRuntimeProcessPolicyFingerprint(winB) {
		t.Fatal("Windows USERPROFILE/TEMP change did not change process policy fingerprint")
	}

	// 验证 agentClient 透传前防御性剥离宿主内部元数据键，不污染原 map。
	legacy := opts
	legacy.Env = map[string]string{
		"NEXUS_RUNTIME_USER_ID":  "owner-a",
		"NEXUS_RUNTIME_PROVIDER": "provider-alpha",
		"NEXUS_API_PROVIDER":     "anthropic-compatible",
	}
	stripped := stripHostInternalRuntimeEnv(legacy)
	if _, exists := stripped.Env["NEXUS_RUNTIME_USER_ID"]; exists {
		t.Fatal("stripHostInternalRuntimeEnv leaked NEXUS_RUNTIME_USER_ID")
	}
	if _, exists := stripped.Env["NEXUS_RUNTIME_PROVIDER"]; exists {
		t.Fatal("stripHostInternalRuntimeEnv leaked NEXUS_RUNTIME_PROVIDER")
	}
	if stripped.Env["NEXUS_API_PROVIDER"] != "anthropic-compatible" {
		t.Fatalf("stripHostInternalRuntimeEnv dropped NEXUS_API_PROVIDER: %+v", stripped.Env)
	}
	if legacy.Env["NEXUS_RUNTIME_USER_ID"] != "owner-a" {
		t.Fatal("stripHostInternalRuntimeEnv mutated caller Env map")
	}
}
