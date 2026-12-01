package runtime

import (
	"cmp"
	"strings"
	"unicode/utf8"

	agentclient "github.com/nexus-research-lab/nexus-agent-sdk-bridge/client"
	"golang.org/x/text/encoding/simplifiedchinese"
)

const (
	// AgentSDKDiagnosticsEnvName 控制 Agent SDK 诊断事件输出。
	AgentSDKDiagnosticsEnvName = "NEXUS_AGENT_SDK_DIAGNOSTICS"
	// AgentSDKDiagnosticsJSONLEnvName 控制 Agent SDK session JSONL 诊断输出。
	AgentSDKDiagnosticsJSONLEnvName = "NEXUS_AGENT_SDK_DIAGNOSTICS_JSONL"
	// AgentSDKDiagnosticsStreamProgressEnvName 控制瞬时 stream 诊断事件输出。
	AgentSDKDiagnosticsStreamProgressEnvName = "NEXUS_AGENT_SDK_DIAGNOSTICS_STREAM_PROGRESS"
	// AgentSDKDebugEnvName 兼容 SDK debug 开关，开启后也输出诊断事件。
	AgentSDKDebugEnvName = "NEXUS_AGENT_SDK_DEBUG"
	// AgentSDKProviderDebugBodyEnvName 控制 provider 请求/响应正文诊断输出范围。
	AgentSDKProviderDebugBodyEnvName = "NEXUS_AGENT_SDK_PROVIDER_DEBUG_BODY"
)

// AgentSDKDiagnosticsEnabled 判断当前 runtime 环境是否开启 Agent SDK 诊断。
func AgentSDKDiagnosticsEnabled(env map[string]string) bool {
	if value, exists := lookupRuntimeEnv(env, AgentSDKDiagnosticsEnvName); exists {
		return runtimeEnvTruthy(value)
	}
	if value, exists := lookupRuntimeEnv(env, AgentSDKDiagnosticsJSONLEnvName); exists {
		return runtimeEnvTruthy(value)
	}
	if value, exists := lookupRuntimeEnv(env, AgentSDKDebugEnvName); exists {
		return runtimeEnvTruthy(value)
	}
	return false
}

// AgentSDKDiagnosticsEnabledForOptions 同时检查结构化 RuntimeConfig 与兼容 Env 诊断开关。
func AgentSDKDiagnosticsEnabledForOptions(options agentclient.Options) bool {
	if options.RuntimeConfig != nil && options.RuntimeConfig.Diagnostics != nil {
		diag := options.RuntimeConfig.Diagnostics
		if (diag.StderrDiagnostics != nil && *diag.StderrDiagnostics) ||
			(diag.TraceJSONL != nil && *diag.TraceJSONL) {
			return true
		}
	}
	return AgentSDKDiagnosticsEnabled(options.Env)
}

// AgentSDKDiagnosticsValue 返回当前生效的诊断开关值。
func AgentSDKDiagnosticsValue(env map[string]string) string {
	if value, exists := lookupRuntimeEnv(env, AgentSDKDiagnosticsEnvName); exists {
		return value
	}
	if value, exists := lookupRuntimeEnv(env, AgentSDKDiagnosticsJSONLEnvName); exists {
		if runtimeEnvTruthy(value) {
			return "jsonl"
		}
		return value
	}
	if value, exists := lookupRuntimeEnv(env, AgentSDKDebugEnvName); exists {
		return value
	}
	return ""
}

// AgentSDKDiagnosticsValueForOptions 返回 Options 中当前生效的诊断模式标签。
func AgentSDKDiagnosticsValueForOptions(options agentclient.Options) string {
	if options.RuntimeConfig != nil && options.RuntimeConfig.Diagnostics != nil {
		diag := options.RuntimeConfig.Diagnostics
		if diag.StderrDiagnostics != nil && *diag.StderrDiagnostics {
			return "stderr"
		}
		if diag.TraceJSONL != nil && *diag.TraceJSONL {
			return "jsonl"
		}
	}
	return AgentSDKDiagnosticsValue(options.Env)
}

// AgentSDKProviderDebugBodyValue 返回正文诊断开关值，仅用于日志摘要。
func AgentSDKProviderDebugBodyValue(env map[string]string) string {
	value, _ := lookupRuntimeEnv(env, AgentSDKProviderDebugBodyEnvName)
	return value
}

// AgentSDKProviderDebugBodyValueForOptions 返回 Options 中生效的正文诊断开关值。
func AgentSDKProviderDebugBodyValueForOptions(options agentclient.Options) string {
	if options.RuntimeConfig != nil &&
		options.RuntimeConfig.Diagnostics != nil &&
		options.RuntimeConfig.Diagnostics.ProviderDebugBody != nil {
		return strings.TrimSpace(*options.RuntimeConfig.Diagnostics.ProviderDebugBody)
	}
	return AgentSDKProviderDebugBodyValue(options.Env)
}

func lookupRuntimeEnv(env map[string]string, key string) (string, bool) {
	if env != nil {
		if value, exists := env[key]; exists {
			return strings.TrimSpace(value), true
		}
	}
	return "", false
}

func runtimeEnvTruthy(value string) bool {
	switch strings.ToLower(value) {
	case "1", "true", "yes", "on", "stderr", "terminal", "debug", "jsonl", "file", "debug-file":
		return true
	default:
		return false
	}
}

// NormalizeRuntimeStderrLine 归一化 runtime 子进程 stderr 单行内容。
func NormalizeRuntimeStderrLine(line string) string {
	trimmed := strings.TrimSpace(line)
	if trimmed == "" || utf8.ValidString(trimmed) {
		return trimmed
	}
	decoded, err := simplifiedchinese.GBK.NewDecoder().String(trimmed)
	if err != nil {
		return trimmed
	}
	decoded = strings.TrimSpace(decoded)
	return cmp.Or(decoded, trimmed)
}
