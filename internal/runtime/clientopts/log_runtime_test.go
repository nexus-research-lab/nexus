package clientopts

import (
	"slices"
	"testing"

	agentclient "github.com/nexus-research-lab/nexus-agent-sdk-bridge/client"
)

func TestRuntimeStartupLogFieldsSlimVsDebug(t *testing.T) {
	traceEnabled := true
	opts := agentclient.Options{
		Runtime:  agentclient.RuntimeOptions{Kind: agentclient.RuntimeNXS},
		CLIPath:  "nxs",
		Model:    "claude-sonnet",
		UnsetEnv: []string{"DATABASE_URL", "OPENAI_API_KEY"},
		RuntimeConfig: &agentclient.RuntimeConfig{
			Version:     1,
			Diagnostics: &agentclient.RuntimeDiagnosticsConfig{TraceJSONL: &traceEnabled},
		},
		Env: map[string]string{
			NexusRuntimeProviderEnvName: "anthropic",
			nexusAPIProviderEnvName:     "anthropic-compatible",
			"EMPTY_SCRUBBER":            "",
		},
	}

	infoFields := kvPairsToMap(RuntimeStartupLogFields(opts))
	for _, forbidden := range []string{"runtime_env_keys", "runtime_explicit_env_keys", "runtime_args", "runtime_unset_env_keys"} {
		if _, exists := infoFields[forbidden]; exists {
			t.Fatalf("RuntimeStartupLogFields(INFO) should not include %q", forbidden)
		}
	}
	if infoFields["runtime_env_count"] != 2 || infoFields["runtime_empty_env_count"] != 1 {
		t.Fatalf("env counts = nonEmpty:%v empty:%v, want 2 and 1", infoFields["runtime_env_count"], infoFields["runtime_empty_env_count"])
	}
	unsetCount, ok := infoFields["runtime_unset_env_count"].(int)
	if !ok || unsetCount < 2 || infoFields["runtime_config_present"] != true || infoFields["diagnostics_enabled"] != true {
		t.Fatalf("unexpected unset/config/diag fields: unset=%v config=%v diag=%v", infoFields["runtime_unset_env_count"], infoFields["runtime_config_present"], infoFields["diagnostics_enabled"])
	}

	debugFields := kvPairsToMap(RuntimeStartupDebugLogFields(opts))
	keys, ok := debugFields["runtime_env_keys"].([]string)
	if !ok || len(keys) != 2 {
		t.Fatalf("RuntimeStartupDebugLogFields runtime_env_keys = %#v, want 2 non-empty keys", debugFields["runtime_env_keys"])
	}
	unsetKeys, ok := debugFields["runtime_unset_env_keys"].([]string)
	if !ok || len(unsetKeys) != unsetCount || !slices.Contains(unsetKeys, "DATABASE_URL") || !slices.Contains(unsetKeys, "OPENAI_API_KEY") {
		t.Fatalf("RuntimeStartupDebugLogFields runtime_unset_env_keys = %#v (count=%d), want DATABASE_URL and OPENAI_API_KEY", debugFields["runtime_unset_env_keys"], unsetCount)
	}
}

func TestAnthropicRuntimeEnvScopesClaudeOnlyAliases(t *testing.T) {
	cfg := &RuntimeConfig{
		Provider:  "anthropic",
		BaseURL:   "https://api.anthropic.com",
		AuthToken: "test-token",
		Model:     "claude-sonnet",
		Reasoning: true,
	}

	nxsEnv := anthropicRuntimeEnvFromConfig(cfg, runtimeKindNXS)
	for _, claudeOnly := range []string{
		"ANTHROPIC_DEFAULT_OPUS_MODEL",
		"ANTHROPIC_DEFAULT_SONNET_MODEL",
		"ANTHROPIC_DEFAULT_HAIKU_MODEL",
		"ANTHROPIC_DEFAULT_OPUS_MODEL_SUPPORTED_CAPABILITIES",
	} {
		if _, exists := nxsEnv[claudeOnly]; exists {
			t.Fatalf("nxs anthropic env should not include Claude-only key %q", claudeOnly)
		}
	}

	claudeEnv := anthropicRuntimeEnvFromConfig(cfg, runtimeKindClaude)
	if claudeEnv["ANTHROPIC_DEFAULT_SONNET_MODEL"] != "claude-sonnet" ||
		claudeEnv["ANTHROPIC_DEFAULT_SONNET_MODEL_SUPPORTED_CAPABILITIES"] != thinkingCapabilityName {
		t.Fatalf("claude anthropic env missing model aliases/capabilities: %+v", claudeEnv)
	}
}

func TestManagedUserRuntimeEnvScopesPlatformAndRuntimeKeys(t *testing.T) {
	env := managedUserRuntimeEnv("owner-a", "/tmp/ws", runtimeKindNXS)
	if _, exists := env["NEXUS_AGENT_RUNTIME_KIND"]; exists {
		t.Fatal("dead NEXUS_AGENT_RUNTIME_KIND should not be injected")
	}
	if _, exists := env["NEXUS_AGENT_RUNTIME"]; exists {
		t.Fatal("dead NEXUS_AGENT_RUNTIME should not be injected")
	}
	// 默认继承策略下，路径类变量必须在所有平台和 runtime 上显式覆盖，防止宿主值透传。
	for _, key := range []string{
		claudeConfigDirEnvName, "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP",
		"XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "TMPDIR",
	} {
		if env[key] == "" {
			t.Fatalf("managedUserRuntimeEnv missing owner-scoped %s: %+v", key, env)
		}
	}
}

func kvPairsToMap(fields []any) map[string]any {
	result := make(map[string]any, len(fields)/2)
	for i := 0; i+1 < len(fields); i += 2 {
		if key, ok := fields[i].(string); ok {
			result[key] = fields[i+1]
		}
	}
	return result
}
