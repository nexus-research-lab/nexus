// agent_client_test.go 覆盖 Agent runtime 选项构造、MCP 配置合并、Provider/视觉/指令环境与准入测试。
package clientopts

import (
	"context"
	"errors"
	"maps"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"

	"github.com/nexus-research-lab/nexus/internal/infra/appfs"
	"github.com/nexus-research-lab/nexus/internal/infra/runtimeadmission"
	"github.com/nexus-research-lab/nexus/internal/protocol"
)

type fakeRuntimeConfigResolver struct {
	config *RuntimeConfig
	err    error
	calls  *int
}

func (r fakeRuntimeConfigResolver) ResolveRuntimeConfig(
	context.Context,
	string,
	string,
) (*RuntimeConfig, error) {
	if r.calls != nil {
		*r.calls = *r.calls + 1
	}
	return r.config, r.err
}

func TestMergeAgentMCPServersRejectsUnsafeStaticHeaders(t *testing.T) {
	for name, headers := range map[string]map[string]any{
		"control-character-name":  {"X-Bad\nName": "value"},
		"control-character-value": {"X-Bad": "value\r\nmore"},
		"non-token-name":          {"X Bad": "value"},
	} {
		t.Run(name, func(t *testing.T) {
			_, err := MergeAgentMCPServers(nil, map[string]any{
				"remote": map[string]any{
					"type":    "http",
					"url":     "https://mcp.example.com/rpc",
					"headers": headers,
				},
			})
			if err == nil || !strings.Contains(err.Error(), "非法") {
				t.Fatalf("unsafe headers accepted: %v", err)
			}
		})
	}
}

func TestMergeAgentMCPServersRejectsInvalidConfigWithServerName(t *testing.T) {
	tests := []struct {
		name       string
		configured any
	}{
		{name: "not an object", configured: []any{"npx"}},
		{name: "unknown field", configured: map[string]any{"command": "npx", "scope": "user"}},
		{name: "wrong args", configured: map[string]any{"command": "npx", "args": []any{1}}},
		{name: "unsupported sdk", configured: map[string]any{"type": "sdk", "name": "internal"}},
		{name: "invalid URL", configured: map[string]any{"type": "http", "url": "not-a-url"}},
		{name: "invalid OAuth metadata URL", configured: map[string]any{
			"type": "sse",
			"url":  "https://mcp.example.com/events",
			"oauth": map[string]any{
				"authServerMetadataUrl": "http://auth.example.com/metadata",
			},
		}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			_, err := MergeAgentMCPServers(nil, map[string]any{"broken_server": test.configured})
			if err == nil {
				t.Fatal("MergeAgentMCPServers() error = nil")
			}
			if !strings.Contains(err.Error(), "broken_server") {
				t.Fatalf("error does not identify server: %v", err)
			}
		})
	}
}

func TestBuildAgentClientOptionsPreservesHostProviderOwnership(t *testing.T) {
	for _, source := range []string{"extra", "configuration"} {
		t.Run(source, func(t *testing.T) {
			input := AgentClientOptionsInput{RuntimeKind: runtimeKindNXS, WorkspacePath: t.TempDir()}
			override := map[string]string{
				nexusProviderManagedByHostEnvName: "0",
				nexusAutoDreamWakeModeEnvName:     "task",
				databaseURLEnvName:                "postgres://smuggled",
				appfs.NexusStateRootEnvName:       "/smuggled-root",
			}
			if source == "extra" {
				input.ExtraEnv = override
			} else {
				input.ConfigurationEnv = map[string]string{
					protocol.NexusConfigBrokerURLEnvName:       "http://127.0.0.1:8010/configuration",
					protocol.NexusConfigCapabilityTokenEnvName: "test-capability",
				}
			}
			options, err := BuildAgentClientOptions(t.Context(), fakeRuntimeConfigResolver{}, input)
			if err != nil {
				t.Fatal(err)
			}
			if options.Env[nexusProviderManagedByHostEnvName] != "1" {
				t.Fatal("runtime environment revoked host provider ownership")
			}
			if options.RuntimeConfig == nil || options.RuntimeConfig.Memory == nil ||
				options.RuntimeConfig.Memory.AutoDreamWakeMode == nil ||
				*options.RuntimeConfig.Memory.AutoDreamWakeMode != "host" {
				t.Fatalf("RuntimeConfig.Memory.AutoDreamWakeMode = %#v, want host", options.RuntimeConfig)
			}
			for _, forbidden := range []string{nexusAutoDreamWakeModeEnvName, databaseURLEnvName, appfs.NexusStateRootEnvName} {
				if _, exists := options.Env[forbidden]; exists {
					t.Fatalf("options.Env should not contain scrubbed/config-owned key %q", forbidden)
				}
				if !slices.Contains(options.UnsetEnv, forbidden) {
					t.Fatalf("options.UnsetEnv missing %q", forbidden)
				}
			}
		})
	}
}

func TestBuildClaudeOptionsDoNotClaimNXSProviderOwnership(t *testing.T) {
	options, err := BuildAgentClientOptions(t.Context(), fakeRuntimeConfigResolver{}, AgentClientOptionsInput{RuntimeKind: runtimeKindClaude, WorkspacePath: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	if options.Env[nexusProviderManagedByHostEnvName] == "1" || options.Env[nexusAutoDreamWakeModeEnvName] == "host" {
		t.Fatal("Claude received an nxs-specific ownership contract")
	}
	if options.RuntimeConfig != nil {
		t.Fatalf("Claude should not receive nxs RuntimeConfig: %#v", options.RuntimeConfig)
	}
}

func TestBuildAgentClientOptionsUsesUnsetEnvAndRuntimeConfigForNXS(t *testing.T) {
	t.Setenv("OPENAI_API_KEY", "host-openai-secret")
	t.Setenv("DATABASE_URL", "postgres://host-db")
	t.Setenv("NEXUS_CACHED_MICROCOMPACT", "1")
	ws := t.TempDir()
	options, err := BuildAgentClientOptions(t.Context(), fakeRuntimeConfigResolver{
		config: &RuntimeConfig{
			Provider:        "anthropic-gw",
			AuthToken:       "session-secret",
			BaseURL:         "https://gateway.example.com/anthropic",
			Model:           "claude-sonnet-4-5",
			APIFormat:       apiFormatAnthropicMessages,
			Vision:          true,
			ContextWindow:   200000,
			MaxOutputTokens: 16384,
		},
	}, AgentClientOptionsInput{
		RuntimeKind:                runtimeKindNXS,
		WorkspacePath:              ws,
		OwnerUserID:                "owner-1",
		ToolSearchEnabled:          true,
		AutoMemoryDisabled:         false,
		AutoDreamDisabled:          false,
		AgentSDKDiagnosticsEnabled: true,
		WorkspaceInstructionFiles:  []string{"SOUL.md", "AGENTS.md"},
		WebSearch:                  WebSearchConfig{Enabled: true, Provider: "tavily"}.WithAPIKey("ws-secret"),
		ExtraEnv: map[string]string{
			"OPENAI_API_KEY":                     "extra-openai-must-not-smuggle",
			"NEXUS_ENABLE_AUTO_DREAM":            "1",
			"NEXUS_HOST_SUBAGENT_CONTROL":        "0",
			"NEXUS_AUTOCOMPACT_PCT_OVERRIDE":     "99",
			"NEXUS_DISABLE_PROJECT_INSTRUCTIONS": "0",
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if options.EnvInheritance != "" {
		t.Fatalf("EnvInheritance = %q, want default inheritance", options.EnvInheritance)
	}
	for key, value := range options.Env {
		if value == "" {
			t.Fatalf("options.Env contains empty-string placeholder %q; should use UnsetEnv instead", key)
		}
	}
	if options.Env[anthropicAPIKeyEnvName] != "session-secret" {
		t.Fatalf("ANTHROPIC_API_KEY = %q, want session-secret", options.Env[anthropicAPIKeyEnvName])
	}
	if options.Env[nexusWebSearchAPIKeyEnvName] != "ws-secret" {
		t.Fatalf("NEXUS_WEBSEARCH_API_KEY = %q, want ws-secret", options.Env[nexusWebSearchAPIKeyEnvName])
	}
	for _, mustUnset := range []string{
		"OPENAI_API_KEY", "DATABASE_URL", anthropicAuthTokenEnvName,
		"NEXUS_VISION_MODEL", "NEXUS_ENABLE_AUTO_DREAM", "NEXUS_DISABLE_AUTO_DREAM",
		"NEXUS_HOST_SUBAGENT_CONTROL", "NEXUS_AUTOCOMPACT_PCT_OVERRIDE", "NEXUS_WEBSEARCH_CONFIG",
	} {
		if _, exists := options.Env[mustUnset]; exists {
			t.Fatalf("options.Env unexpectedly contains %q", mustUnset)
		}
		if !slices.Contains(options.UnsetEnv, mustUnset) {
			t.Fatalf("options.UnsetEnv missing %q", mustUnset)
		}
	}
	cfg := options.RuntimeConfig
	if cfg == nil || cfg.Version != 1 {
		t.Fatalf("RuntimeConfig = %#v, want version 1", cfg)
	}
	if cfg.ModelMetadata == nil || *cfg.ModelMetadata.ContextWindow != 200000 ||
		*cfg.ModelMetadata.MaxOutputTokens != 16384 || !*cfg.ModelMetadata.SupportsVision ||
		*cfg.ModelMetadata.SubagentModel != "claude-sonnet-4-5" {
		t.Fatalf("unexpected ModelMetadata: %#v", cfg.ModelMetadata)
	}
	if cfg.ContextAndCache == nil || *cfg.ContextAndCache.AutoCompactPctOverride != 70 ||
		cfg.ContextAndCache.CachedMicrocompact == nil || !*cfg.ContextAndCache.CachedMicrocompact {
		t.Fatalf("unexpected ContextAndCache: %#v", cfg.ContextAndCache)
	}
	if cfg.Memory == nil || !*cfg.Memory.AutoMemoryExtraction ||
		cfg.Memory.AutoDream != nil || *cfg.Memory.AutoDreamWakeMode != "host" {
		t.Fatalf("unexpected Memory config (AutoDream should remain nil when user toggle is open): %#v", cfg.Memory)
	}
	if cfg.InstructionsAndTools == nil || !*cfg.InstructionsAndTools.DisableProjectInstructions ||
		!*cfg.InstructionsAndTools.EnableToolSearch || !*cfg.InstructionsAndTools.HostSubagentControl ||
		!slices.Equal(*cfg.InstructionsAndTools.WorkspaceInstructionFiles, []string{"SOUL.md", "AGENTS.md"}) ||
		len(cfg.InstructionsAndTools.WebSearch) == 0 {
		t.Fatalf("unexpected InstructionsAndTools: %#v", cfg.InstructionsAndTools)
	}
	if cfg.Diagnostics == nil || cfg.Diagnostics.TraceJSONL == nil || !*cfg.Diagnostics.TraceJSONL ||
		cfg.Diagnostics.StreamProgress == nil || *cfg.Diagnostics.StreamProgress {
		t.Fatalf("unexpected Diagnostics: %#v", cfg.Diagnostics)
	}

	// 验证关闭 AutoDream 总开关时显式投影 false。
	disabledOpts, err := BuildAgentClientOptions(t.Context(), fakeRuntimeConfigResolver{}, AgentClientOptionsInput{
		RuntimeKind:       runtimeKindNXS,
		WorkspacePath:     ws,
		AutoDreamDisabled: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if disabledOpts.RuntimeConfig == nil || disabledOpts.RuntimeConfig.Memory == nil ||
		disabledOpts.RuntimeConfig.Memory.AutoDream == nil || *disabledOpts.RuntimeConfig.Memory.AutoDream {
		t.Fatalf("AutoDreamDisabled=true should set RuntimeConfig.Memory.AutoDream=false, got %#v", disabledOpts.RuntimeConfig)
	}
}

// TestBuildAgentClientOptionsEnablesAgentProgressSummaries 验证两种 runtime 都请求后台子智能体进度摘要。
func TestBuildAgentClientOptionsEnablesAgentProgressSummaries(t *testing.T) {
	for _, kind := range []string{runtimeKindNXS, runtimeKindClaude} {
		options, err := BuildAgentClientOptions(t.Context(), fakeRuntimeConfigResolver{}, AgentClientOptionsInput{RuntimeKind: kind, WorkspacePath: t.TempDir()})
		if err != nil {
			t.Fatal(err)
		}
		if enabled := options.System.AgentProgressSummaries; enabled == nil || !*enabled {
			t.Fatalf("%s: agentProgressSummaries = %v, want true", kind, enabled)
		}
	}
}

type fakeRuntimeAdmissionResolver struct {
	err error
}

func (f fakeRuntimeAdmissionResolver) BeginAgentRuntimeAdmission(
	ctx context.Context,
) (*runtimeadmission.Lease, error) {
	return runtimeadmission.NewDetachedLease(ctx), f.err
}

func TestBeginAgentRuntimeAdmissionFailsClosed(t *testing.T) {
	lease, err := BeginAgentRuntimeAdmission(
		context.Background(),
		fakeRuntimeAdmissionResolver{err: errors.New("database unavailable")},
	)
	if lease != nil || err == nil || !strings.Contains(err.Error(), "database unavailable") {
		t.Fatalf("认证状态读取失败必须 fail closed，lease=%v err=%v", lease, err)
	}
}

type visionTestResolver struct {
	main, auxiliary       *RuntimeConfig
	mainErr, auxiliaryErr error
}

func (r visionTestResolver) ResolveRuntimeConfig(_ context.Context, provider, _ string) (*RuntimeConfig, error) {
	if provider == "main" {
		return r.main, r.mainErr
	}
	return r.auxiliary, r.auxiliaryErr
}

func TestVisionAdmissionRetainsValidRouteAndMainFailures(t *testing.T) {
	resolver := visionTestResolver{main: &RuntimeConfig{Model: "main-model", APIFormat: apiFormatChatCompletions}, auxiliary: &RuntimeConfig{Provider: "vision", Model: "visual-model", Vision: true, APIFormat: apiFormatResponses, AuthToken: "visual-key", BaseURL: "https://vision.test"}}
	input := AgentClientOptionsInput{RuntimeKind: "nxs", Provider: "main", Model: "main-model", VisionProvider: "vision", VisionModel: "visual-model"}
	options, err := BuildAgentClientOptions(context.Background(), resolver, input)
	if err != nil || options.Env["NEXUS_VISION_MODEL"] != "visual-model" || options.Env["NEXUS_VISION_API_PROVIDER"] != "responses" {
		t.Fatalf("valid route lost: %v", err)
	}
	resolver.mainErr = errors.New("main model unavailable")
	if _, err = BuildAgentClientOptions(context.Background(), resolver, input); !errors.Is(err, resolver.mainErr) {
		t.Fatalf("main failure swallowed: %v", err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	resolver.mainErr = nil
	resolver.auxiliaryErr = ctx.Err()
	if _, err = BuildAgentClientOptions(ctx, resolver, input); !errors.Is(err, context.Canceled) {
		t.Fatalf("cancellation swallowed: %v", err)
	}
}

func TestBuildAgentClientOptionsMinimalNXSEnvSet(t *testing.T) {
	ws := t.TempDir()
	anthropicOpts, err := BuildAgentClientOptions(t.Context(), fakeRuntimeConfigResolver{
		config: &RuntimeConfig{
			Provider:  "anthropic-gw",
			AuthToken: "secret-token",
			BaseURL:   "https://gateway.example.com/anthropic",
			Model:     "claude-sonnet-4-5",
			APIFormat: apiFormatAnthropicMessages,
		},
	}, AgentClientOptionsInput{
		RuntimeKind:   runtimeKindNXS,
		WorkspacePath: ws,
		OwnerUserID:   "owner-1",
		IsMainAgent:   false,
	})
	if err != nil {
		t.Fatal(err)
	}
	gotKeys := slices.Sorted(maps.Keys(anthropicOpts.Env))
	wantKeys := []string{
		"ANTHROPIC_API_KEY",
		"ANTHROPIC_BASE_URL",
		"HOME",
		"NEXUS_API_PROVIDER",
		"NEXUS_CONFIG_DIR",
		"NEXUS_PROVIDER_MANAGED_BY_HOST",
		"TMPDIR",
	}
	if runtime.GOOS == "windows" {
		wantKeys = []string{
			"ANTHROPIC_API_KEY",
			"ANTHROPIC_BASE_URL",
			"APPDATA",
			"HOME",
			"LOCALAPPDATA",
			"NEXUS_API_PROVIDER",
			"NEXUS_CONFIG_DIR",
			"NEXUS_PROVIDER_MANAGED_BY_HOST",
			"TEMP",
			"TMP",
			"USERPROFILE",
		}
	}
	if !slices.Equal(gotKeys, wantKeys) {
		t.Fatalf("typical nxs non-main Env keys = %v, want exact minimal set %v", gotKeys, wantKeys)
	}
	for _, mustUnset := range []string{
		nexusRuntimeUserIDEnvName, NexusRuntimeProviderEnvName, nexusRuntimeScopeModeEnvName,
		nexusctlUserIDEnvName, nexusMemoryDirEnvName, workspacePathEnvName,
		cacheFileDirEnvName, logPathEnvName, nexusNXSRuntimeCacheDirEnvName,
		claudeConfigDirEnvName, anthropicModelEnvName, "OPENAI_MODEL", nexusOpenAIProtocolEnvName,
		"HOMEDRIVE", "HOMEPATH",
		"XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME",
	} {
		if !slices.Contains(anthropicOpts.UnsetEnv, mustUnset) {
			t.Fatalf("options.UnsetEnv missing %q", mustUnset)
		}
	}

	// OpenAI Responses 协议直接走 NEXUS_API_PROVIDER=responses，不再下发 NEXUS_OPENAI_PROTOCOL 或 OPENAI_MODEL。
	responsesOpts, err := BuildAgentClientOptions(t.Context(), fakeRuntimeConfigResolver{
		config: &RuntimeConfig{
			Provider:  "openai-gw",
			AuthToken: "openai-secret",
			BaseURL:   "https://api.openai.com/v1",
			Model:     "gpt-5",
			APIFormat: apiFormatResponses,
		},
	}, AgentClientOptionsInput{
		RuntimeKind:   runtimeKindNXS,
		WorkspacePath: ws,
		OwnerUserID:   "owner-1",
	})
	if err != nil {
		t.Fatal(err)
	}
	if responsesOpts.Env[nexusAPIProviderEnvName] != "responses" || responsesOpts.Model != "gpt-5" {
		t.Fatalf("responses route = provider:%q model:%q, want responses / gpt-5", responsesOpts.Env[nexusAPIProviderEnvName], responsesOpts.Model)
	}
	if _, exists := responsesOpts.Env[nexusOpenAIProtocolEnvName]; exists {
		t.Fatalf("NEXUS_OPENAI_PROTOCOL should not be injected when NEXUS_API_PROVIDER=responses")
	}
	if _, exists := responsesOpts.Env["OPENAI_MODEL"]; exists {
		t.Fatalf("OPENAI_MODEL should not be injected for nxs when --model is set")
	}
	if !slices.Contains(responsesOpts.UnsetEnv, nexusOpenAIProtocolEnvName) || !slices.Contains(responsesOpts.UnsetEnv, "OPENAI_MODEL") {
		t.Fatalf("UnsetEnv should contain NEXUS_OPENAI_PROTOCOL and OPENAI_MODEL: %v", responsesOpts.UnsetEnv)
	}

	// 主智能体仅在授权 nexusctl 时注入 NEXUSCTL_USER_ID 与 NEXUS_RUNTIME_SCOPE_MODE，仍不注入 NEXUS_RUNTIME_USER_ID。
	mainOpts, err := BuildAgentClientOptions(t.Context(), fakeRuntimeConfigResolver{}, AgentClientOptionsInput{
		RuntimeKind:   runtimeKindNXS,
		WorkspacePath: ws,
		OwnerUserID:   "owner-1",
		IsMainAgent:   true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if mainOpts.Env[nexusctlUserIDEnvName] != "owner-1" || mainOpts.Env[nexusRuntimeScopeModeEnvName] != "user_scoped" {
		t.Fatalf("main agent scope env = user:%q mode:%q, want owner-1 / user_scoped", mainOpts.Env[nexusctlUserIDEnvName], mainOpts.Env[nexusRuntimeScopeModeEnvName])
	}
	if _, exists := mainOpts.Env[nexusRuntimeUserIDEnvName]; exists {
		t.Fatalf("NEXUS_RUNTIME_USER_ID should never be injected into child env")
	}
}

// TestLongLivedSessionWritesHourPromptCacheOnFirstPartyAnthropic 常驻会话在 Anthropic 官方端点写 1 小时缓存；
// 普通会话、兼容网关与 Claude Code runtime 保持默认 5 分钟。
func TestLongLivedSessionWritesHourPromptCacheOnFirstPartyAnthropic(t *testing.T) {
	t.Setenv(nexusPromptCache1hEligibleEnvName, "")
	for _, test := range []struct {
		name     string
		kind     string
		baseURL  string
		longLive bool
		want     bool
	}{
		{name: "resident first party", kind: runtimeKindNXS, baseURL: "https://api.anthropic.com", longLive: true, want: true},
		{name: "resident default base url", kind: runtimeKindNXS, longLive: true, want: true},
		{name: "ordinary session", kind: runtimeKindNXS, baseURL: "https://api.anthropic.com"},
		{name: "resident gateway", kind: runtimeKindNXS, baseURL: "https://open.bigmodel.cn/api/anthropic", longLive: true},
		{name: "resident claude runtime", kind: runtimeKindClaude, baseURL: "https://api.anthropic.com", longLive: true},
	} {
		t.Run(test.name, func(t *testing.T) {
			options, err := BuildAgentClientOptions(t.Context(), fakeRuntimeConfigResolver{config: &RuntimeConfig{
				Provider: "anthropic", AuthToken: "secret", BaseURL: test.baseURL, Model: "claude-opus-4-8", APIFormat: apiFormatAnthropicMessages,
			}}, AgentClientOptionsInput{
				RuntimeKind:      test.kind,
				WorkspacePath:    t.TempDir(),
				LongLivedSession: test.longLive,
				ExtraEnv:         map[string]string{nexusPromptCache1hEligibleEnvName: "0"},
			})
			if err != nil {
				t.Fatal(err)
			}
			eligible := options.Env[nexusPromptCache1hEligibleEnvName] == "1"
			var allowlist string
			if cfg := options.RuntimeConfig; cfg != nil && cfg.ContextAndCache != nil && cfg.ContextAndCache.PromptCache1hAllowlist != nil {
				allowlist = *cfg.ContextAndCache.PromptCache1hAllowlist
			}
			if eligible != test.want || (allowlist == longLivedPromptCacheAllowlist) != test.want {
				t.Fatalf("eligible=%t allowlist=%q, want 1h cache %t", eligible, allowlist, test.want)
			}
		})
	}
}

// TestProjectSessionPinsNXSDataDirAndRejectsOtherRuntimes 覆盖 cwd 的项目会话把 transcript 固定在数据目录，
// 不能固定数据目录的 runtime 直接拒绝；cwd 就是 Agent workspace 的会话保持默认布局。
func TestProjectSessionPinsNXSDataDirAndRejectsOtherRuntimes(t *testing.T) {
	workspacePath, projectDir, dataDir := t.TempDir(), t.TempDir(), filepath.Join(t.TempDir(), "projects", "agent")
	project := &SessionWorkspace{CWD: projectDir, MemoryDir: t.TempDir(), MemoryMode: MemoryReadWrite}

	options, err := BuildAgentClientOptions(t.Context(), fakeRuntimeConfigResolver{}, AgentClientOptionsInput{
		RuntimeKind: runtimeKindNXS, WorkspacePath: workspacePath, SessionWorkspace: project, SessionDataDir: dataDir,
	})
	if err != nil {
		t.Fatal(err)
	}
	if options.CWD != projectDir || options.Session.Dir != dataDir {
		t.Fatalf("cwd=%q session dir=%q, want cwd %q and data dir %q", options.CWD, options.Session.Dir, projectDir, dataDir)
	}

	options, err = BuildAgentClientOptions(t.Context(), fakeRuntimeConfigResolver{}, AgentClientOptionsInput{
		RuntimeKind: runtimeKindNXS, WorkspacePath: workspacePath, SessionDataDir: dataDir,
	})
	if err != nil || options.Session.Dir != "" {
		t.Fatalf("plain session dir=%q err=%v, want default layout", options.Session.Dir, err)
	}

	if _, err = BuildAgentClientOptions(t.Context(), fakeRuntimeConfigResolver{}, AgentClientOptionsInput{
		RuntimeKind: runtimeKindClaude, WorkspacePath: workspacePath, SessionWorkspace: project, SessionDataDir: dataDir,
	}); !errors.Is(err, ErrSessionWorkspaceRequiresNXS) {
		t.Fatalf("claude project session error = %v, want %v", err, ErrSessionWorkspaceRequiresNXS)
	}
}

// TestMaintenanceTranscriptDirAlwaysPinsSessionDir 覆盖后台整理的隔离输入目录：cwd 是 Agent workspace 时也下发为会话目录，
// 并作为只读根授予，使整理只看到宿主放进去的会话。
func TestMaintenanceTranscriptDirAlwaysPinsSessionDir(t *testing.T) {
	workspacePath, inputsDir := t.TempDir(), t.TempDir()
	options, err := BuildAgentClientOptions(t.Context(), fakeRuntimeConfigResolver{}, AgentClientOptionsInput{
		RuntimeKind:              runtimeKindNXS,
		WorkspacePath:            workspacePath,
		SessionDataDir:           filepath.Join(t.TempDir(), "projects", "agent"),
		MaintenanceTranscriptDir: inputsDir,
	})
	if err != nil {
		t.Fatal(err)
	}
	if options.Session.Dir != inputsDir {
		t.Fatalf("session dir = %q, want maintenance inputs %q", options.Session.Dir, inputsDir)
	}
	if !slices.Contains(options.AdditionalDirectories, inputsDir) {
		t.Fatalf("additional directories = %v, want maintenance inputs granted", options.AdditionalDirectories)
	}
}
