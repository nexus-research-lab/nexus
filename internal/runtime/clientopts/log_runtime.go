package clientopts

import (
	"fmt"
	"os"
	"slices"
	"strings"

	runtimectx "github.com/nexus-research-lab/nexus/internal/runtime"

	agentclient "github.com/nexus-research-lab/nexus-agent-sdk-bridge/client"
)

// ResolvedRuntimeProvider 返回 SDK runtime 实际使用的 provider key。
func ResolvedRuntimeProvider(provider string, options agentclient.Options) string {
	if options.Env != nil {
		if resolved := strings.TrimSpace(options.Env[NexusRuntimeProviderEnvName]); resolved != "" {
			return resolved
		}
	}
	return strings.TrimSpace(provider)
}

// RuntimeStartupLogFields 构造精简且安全的 runtime 启动摘要字段，用于 Info 级生命周期日志与失败诊断。
// 完整参数、环境变量键集合与细分指纹请使用 RuntimeStartupDebugLogFields（Debug 级）。
func RuntimeStartupLogFields(options agentclient.Options) []any {
	nonEmptyEnvCount, emptyEnvCount := countRuntimeEnvEntries(options.Env)
	if !shouldUseBridgeLaunchSnapshot(options) {
		return legacyRuntimeStartupLogFields(options, nonEmptyEnvCount, emptyEnvCount)
	}
	snapshot, err := options.RuntimeLaunchSnapshot()
	if err != nil {
		return append(legacyRuntimeStartupLogFields(options, nonEmptyEnvCount, emptyEnvCount), "launch_snapshot_error", err.Error())
	}
	return []any{
		"runtime_kind", string(snapshot.RuntimeKind),
		"runtime_model", strings.TrimSpace(options.Model),
		"runtime_provider", strings.TrimSpace(options.Env[NexusRuntimeProviderEnvName]),
		"api_provider", strings.TrimSpace(options.Env[nexusAPIProviderEnvName]),
		"permission_mode", string(options.Runtime.PermissionMode),
		"runtime_transport", snapshot.Transport,
		"resume_id_present", strings.TrimSpace(options.Session.ResumeID) != "",
		"allowed_tools_count", len(options.Tools.Allow),
		"mcp_servers_count", len(options.MCP.Servers),
		"runtime_env_count", nonEmptyEnvCount,
		"runtime_empty_env_count", emptyEnvCount,
		"runtime_unset_env_count", len(snapshot.UnsetEnvKeys),
		"runtime_config_present", options.RuntimeConfig != nil,
		"options_fingerprint", snapshot.Fingerprint.Full,
		"diagnostics_enabled", runtimectx.AgentSDKDiagnosticsEnabledForOptions(options),
	}
}

// RuntimeStartupDebugLogFields 构造详细的 runtime 启动诊断字段（仅用于 Debug 日志）。
func RuntimeStartupDebugLogFields(options agentclient.Options) []any {
	nonEmptyEnvKeys, emptyEnvCount := partitionRuntimeEnvKeys(options.Env)
	fields := RuntimeStartupLogFields(options)
	if !shouldUseBridgeLaunchSnapshot(options) {
		return append(fields,
			"cli_path", strings.TrimSpace(options.CLIPath),
			"cwd", strings.TrimSpace(options.CWD),
			"setting_sources", slices.Clone(options.SettingSources),
			"runtime_env_keys", nonEmptyEnvKeys,
			"runtime_empty_env_count", emptyEnvCount,
			"runtime_unset_env_keys", slices.Clone(options.UnsetEnv),
		)
	}
	snapshot, err := options.RuntimeLaunchSnapshot()
	if err != nil {
		return fields
	}
	return append(fields,
		"command_path", strings.TrimSpace(snapshot.CommandPath),
		"cwd", strings.TrimSpace(snapshot.CWD),
		"runtime_args", redactRuntimeStartupArgs(snapshot.Args),
		"runtime_arg_fingerprint", snapshot.ArgFingerprint,
		"setting_sources", slices.Clone(options.SettingSources),
		"max_thinking_tokens", options.Runtime.MaxThinkingTokens,
		"max_turns", options.Runtime.MaxTurns,
		"runtime_env_inheritance", snapshot.EnvInheritance,
		"runtime_env_keys", nonEmptyEnvKeys,
		"runtime_sdk_env_keys", slices.Clone(snapshot.SDKEnvKeys),
		"runtime_unset_env_keys", slices.Clone(snapshot.UnsetEnvKeys),
		"runtime_env_fingerprint", snapshot.EnvFingerprint,
		"restart_sensitive_fingerprint", snapshot.Fingerprint.RestartSensitive,
		"process_env_fingerprint", snapshot.Fingerprint.ProcessEnv,
		"tool_policy_fingerprint", snapshot.Fingerprint.ToolPolicy,
		"mcp_servers_fingerprint", snapshot.Fingerprint.MCPServers,
		"runtime_controls_fingerprint", snapshot.Fingerprint.RuntimeControls,
	)
}

func shouldUseBridgeLaunchSnapshot(options agentclient.Options) bool {
	if options.DirectConnect != nil {
		return true
	}
	if options.Runtime.Kind != agentclient.RuntimeNXS {
		return true
	}
	return strings.TrimSpace(options.CLIPath) != "" ||
		strings.TrimSpace(options.Executable) != "" ||
		strings.TrimSpace(options.PathToExecutable) != "" ||
		strings.TrimSpace(os.Getenv(nexusNXSCommandPathEnvName)) != ""
}

func legacyRuntimeStartupLogFields(options agentclient.Options, nonEmptyEnvCount, emptyEnvCount int) []any {
	return []any{
		"runtime_kind", string(options.Runtime.Kind),
		"runtime_model", strings.TrimSpace(options.Model),
		"runtime_provider", strings.TrimSpace(options.Env[NexusRuntimeProviderEnvName]),
		"api_provider", strings.TrimSpace(options.Env[nexusAPIProviderEnvName]),
		"permission_mode", string(options.Runtime.PermissionMode),
		"resume_id_present", strings.TrimSpace(options.Session.ResumeID) != "",
		"allowed_tools_count", len(options.Tools.Allow),
		"mcp_servers_count", len(options.MCP.Servers),
		"runtime_env_count", nonEmptyEnvCount,
		"runtime_empty_env_count", emptyEnvCount,
		"runtime_unset_env_count", len(options.UnsetEnv),
		"runtime_config_present", options.RuntimeConfig != nil,
		"diagnostics_enabled", runtimectx.AgentSDKDiagnosticsEnabledForOptions(options),
	}
}

func countRuntimeEnvEntries(env map[string]string) (nonEmpty int, empty int) {
	for key, value := range env {
		if strings.TrimSpace(key) == "" {
			continue
		}
		if value == "" {
			empty++
			continue
		}
		nonEmpty++
	}
	return nonEmpty, empty
}

func partitionRuntimeEnvKeys(env map[string]string) (nonEmpty []string, emptyCount int) {
	if len(env) == 0 {
		return nil, 0
	}
	for key, value := range env {
		if strings.TrimSpace(key) == "" {
			continue
		}
		if value == "" {
			emptyCount++
			continue
		}
		nonEmpty = append(nonEmpty, key)
	}
	slices.Sort(nonEmpty)
	return nonEmpty, emptyCount
}

func redactRuntimeStartupArgs(args []string) []string {
	result := slices.Clone(args)
	for index := 0; index < len(result); index++ {
		name := runtimeArgName(result[index])
		if name != "--add-dir" {
			continue
		}
		if strings.Contains(result[index], "=") {
			result[index] = "--add-dir=<redacted>"
		} else if index+1 < len(result) {
			result[index+1] = "<redacted>"
			index++
		}
	}
	return result
}

// ShouldLogRuntimeStartupDiagnostic 判断默认模式下是否记录启动诊断事件。
func ShouldLogRuntimeStartupDiagnostic(event agentclient.DiagnosticEvent) bool {
	return strings.TrimSpace(event.Component) == "bridge.process" &&
		strings.TrimSpace(event.Event) == "process_start"
}

// ShouldWarnRuntimeStartupDiagnostic 判断默认模式下是否记录启动告警事件。
func ShouldWarnRuntimeStartupDiagnostic(event agentclient.DiagnosticEvent) bool {
	if strings.TrimSpace(event.Component) != "bridge.process" {
		return false
	}
	switch strings.TrimSpace(event.Event) {
	case "process_exit":
		return diagnosticAttrConfigured(event.Attributes, "error")
	case "stdout_decode_error",
		"stderr_read_error",
		"cli_version_unsupported",
		"process_terminate_error",
		"process_terminate_timeout_kill",
		"process_kill_error",
		"process_descendant_cleanup_error":
		return true
	default:
		return false
	}
}

func diagnosticAttrConfigured(attrs map[string]any, key string) bool {
	if attrs == nil {
		return false
	}
	value, ok := attrs[key]
	if !ok {
		return false
	}
	return strings.TrimSpace(fmt.Sprint(value)) != ""
}

// SanitizeRuntimeDiagnosticAttributes 返回适合落日志的 SDK diagnostics 属性。
func SanitizeRuntimeDiagnosticAttributes(event string, attrs map[string]any) map[string]any {
	if len(attrs) == 0 {
		return nil
	}
	result := make(map[string]any, len(attrs))
	for key, value := range attrs {
		normalizedKey := strings.TrimSpace(key)
		if normalizedKey == "" {
			continue
		}
		switch normalizedKey {
		case "args":
			if strings.TrimSpace(event) == "process_start" {
				result["args_summary"] = summarizeRuntimeArgs(value)
			}
		case "stdout_prefix", "stdout_suffix":
			continue
		default:
			result[normalizedKey] = value
		}
	}
	return result
}

func summarizeRuntimeArgs(value any) map[string]any {
	values, ok := value.([]string)
	if !ok {
		rawValues, rawOK := value.([]any)
		if !rawOK {
			return map[string]any{"count": 0}
		}
		values = make([]string, 0, len(rawValues))
		for _, item := range rawValues {
			values = append(values, fmt.Sprint(item))
		}
	}
	flags := make([]string, 0, len(values))
	for index := 0; index < len(values); index++ {
		arg := strings.TrimSpace(values[index])
		if !strings.HasPrefix(arg, "--") {
			continue
		}
		flagName := runtimeArgName(arg)
		flags = append(flags, flagName)
		if runtimeArgHasValue(flagName) && !strings.Contains(arg, "=") && index+1 < len(values) {
			index++
		}
	}
	return map[string]any{
		"count": len(values),
		"flags": flags,
	}
}

func runtimeArgName(arg string) string {
	name, _, found := strings.Cut(arg, "=")
	if found {
		return strings.TrimSpace(name)
	}
	return strings.TrimSpace(arg)
}

func runtimeArgHasValue(arg string) bool {
	switch strings.TrimSpace(arg) {
	case "--output-format",
		"--input-format",
		"--system-prompt",
		"--system-prompt-file",
		"--append-system-prompt",
		"--tools",
		"--allowedTools",
		"--disallowedTools",
		"--model",
		"--permission-mode",
		"--resume",
		"--session-id",
		"--resume-session-at",
		"--settings",
		"--mcp-config",
		"--debug-file",
		"--add-dir",
		"--max-turns":
		return true
	default:
		return false
	}
}
