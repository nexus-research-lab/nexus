// INPUT: 即将复用 runtime session 的进程路径、目录、沙箱要求、Provider 所有权与身份隔离选项。
// OUTPUT: 不包含明文凭据的稳定 process-policy 指纹。
// POS: Reconfigure 之前的进程级安全边界；指纹变化必须替换旧 runtime。
package runtime

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"slices"
	"strings"

	agentclient "github.com/nexus-research-lab/nexus-agent-sdk-bridge/client"
)

type runtimeHookShape struct {
	Event     string `json:"event"`
	Matcher   string `json:"matcher"`
	Timeout   int64  `json:"timeout"`
	Callbacks int    `json:"callbacks"`
}

type runtimeDirectConnectShape struct {
	URL                  string `json:"url"`
	SessionKey           string `json:"session_key"`
	DeleteSessionOnClose bool   `json:"delete_session_on_close"`
	DialTimeout          int64  `json:"dial_timeout"`
	HTTPClientType       string `json:"http_client_type"`
}

type runtimeProcessPolicy struct {
	CLIPath                       string                             `json:"cli_path"`
	CWD                           string                             `json:"cwd"`
	User                          string                             `json:"user"`
	Executable                    string                             `json:"executable"`
	ExecutableArgs                []string                           `json:"executable_args"`
	PathToExecutable              string                             `json:"path_to_executable"`
	TransportType                 string                             `json:"transport_type"`
	Effort                        string                             `json:"effort,omitempty"`
	DirectConnect                 *runtimeDirectConnectShape         `json:"direct_connect,omitempty"`
	Settings                      string                             `json:"settings"`
	SettingsObject                map[string]any                     `json:"settings_object,omitempty"`
	Sandbox                       *agentclient.SandboxSettings       `json:"sandbox,omitempty"`
	ClaudeNativeSandboxRequired   bool                               `json:"claude_native_sandbox_required,omitempty"`
	SandboxFileToolsRequired      bool                               `json:"sandbox_file_tools_required,omitempty"`
	SandboxSearchToolsRequired    bool                               `json:"sandbox_search_tools_required,omitempty"`
	SandboxMediaFilesRequired     bool                               `json:"sandbox_media_files_required,omitempty"`
	MCPStrictConfig               bool                               `json:"mcp_strict_config"`
	SandboxMCPNetworkRequired     bool                               `json:"sandbox_mcp_network_required,omitempty"`
	SandboxMCPHelpersRequired     bool                               `json:"sandbox_mcp_helpers_required,omitempty"`
	SandboxMCPStdioRequired       bool                               `json:"sandbox_mcp_stdio_required,omitempty"`
	SandboxMediaNetworkRequired   bool                               `json:"sandbox_media_network_required,omitempty"`
	SandboxNotebookFilesRequired  bool                               `json:"sandbox_notebook_files_required,omitempty"`
	SandboxSkillFilesRequired     bool                               `json:"sandbox_skill_files_required,omitempty"`
	SandboxContextFilesRequired   bool                               `json:"sandbox_context_files_required,omitempty"`
	SandboxProjectFilesRequired   bool                               `json:"sandbox_project_files_required,omitempty"`
	SandboxManagedPolicyRequired  bool                               `json:"sandbox_managed_policy_required,omitempty"`
	SandboxSettingsFilesRequired  bool                               `json:"sandbox_settings_files_required,omitempty"`
	SandboxSettingsWritesRequired bool                               `json:"sandbox_settings_writes_required,omitempty"`
	SandboxResources              *agentclient.SandboxResourcePolicy `json:"sandbox_resources,omitempty"`
	ExtraArgs                     map[string]string                  `json:"extra_args,omitempty"`
	ExtraBoolArgs                 []string                           `json:"extra_bool_args,omitempty"`
	AvailableTools                []string                           `json:"available_tools,omitempty"`
	ToolPreset                    string                             `json:"tool_preset,omitempty"`
	EnvInheritance                string                             `json:"env_inheritance,omitempty"`
	UnsetEnv                      []string                           `json:"unset_env,omitempty"`
	RuntimeConfig                 *agentclient.RuntimeConfig         `json:"runtime_config,omitempty"`
	IsolationEnv                  map[string]string                  `json:"isolation_env,omitempty"`
	Hooks                         []runtimeHookShape                 `json:"hooks,omitempty"`
	HookEventsEnabled             bool                               `json:"hook_events_enabled"`
}

func managedRuntimeProcessPolicyFingerprint(options agentclient.Options) string {
	policy := runtimeProcessPolicy{
		CLIPath:          strings.TrimSpace(options.CLIPath),
		CWD:              strings.TrimSpace(options.CWD),
		User:             strings.TrimSpace(options.User),
		Executable:       strings.TrimSpace(options.Executable),
		ExecutableArgs:   append([]string(nil), options.ExecutableArgs...),
		PathToExecutable: strings.TrimSpace(options.PathToExecutable),
		TransportType:    fmt.Sprintf("%T", options.Transport),
		// bridge 只在启动参数里下发 effort，没有热更新控制；变化时必须换进程才会生效。
		Effort:         strings.TrimSpace(string(options.Runtime.Effort)),
		Settings:       options.Settings,
		SettingsObject: options.SettingsObject,
		Sandbox:        options.Sandbox,
		ExtraArgs:      options.ExtraArgs,
		ExtraBoolArgs:  append([]string(nil), options.ExtraBoolArgs...),
		AvailableTools: append([]string(nil), options.Tools.Available...),
		// EnvInheritance、UnsetEnv 与 RuntimeConfig 均只在进程启动或 initialize 时生效，
		// 且按契约不含明文凭据；纳入进程策略指纹确保变更时触发替换而非静默失效。
		EnvInheritance:    strings.TrimSpace(string(options.EnvInheritance)),
		UnsetEnv:          normalizedUnsetEnvKeys(options.UnsetEnv),
		RuntimeConfig:     options.RuntimeConfig,
		IsolationEnv:      runtimeIsolationEnvironment(options.Env),
		Hooks:             runtimeHookShapes(options),
		HookEventsEnabled: options.Hooks.IncludeEvents,
	}
	if options.Tools.Preset != nil {
		policy.ToolPreset = options.Tools.Preset.Preset
	}
	if options.Sandbox != nil {
		// 这些项是宿主 initialize 合同，普通 sandbox JSON 故意不序列化它们。
		policy.SandboxFileToolsRequired = options.Sandbox.RequireFileTools
		policy.ClaudeNativeSandboxRequired = options.Sandbox.RequireClaudeNativeSandbox
		policy.SandboxSearchToolsRequired = options.Sandbox.RequireSearchTools
		policy.SandboxMediaFilesRequired = options.Sandbox.RequireMediaFiles
		policy.SandboxMediaNetworkRequired = options.Sandbox.RequireMediaNetwork
		policy.SandboxMCPNetworkRequired = options.Sandbox.RequireMCPNetwork
		policy.SandboxMCPHelpersRequired = options.Sandbox.RequireMCPHelpers
		policy.SandboxMCPStdioRequired = options.Sandbox.RequireMCPStdio
		policy.MCPStrictConfig = options.MCP.StrictConfig
		policy.SandboxNotebookFilesRequired = options.Sandbox.RequireNotebookFiles
		policy.SandboxSkillFilesRequired = options.Sandbox.RequireSkillFiles
		policy.SandboxContextFilesRequired = options.Sandbox.RequireContextFiles
		policy.SandboxProjectFilesRequired = options.Sandbox.RequireProjectFiles
		policy.SandboxManagedPolicyRequired = options.Sandbox.RequireManagedPolicy
		policy.SandboxSettingsFilesRequired = options.Sandbox.RequireSettingsFiles
		policy.SandboxSettingsWritesRequired = options.Sandbox.RequireSettingsWrites
		policy.SandboxResources = options.Sandbox.Resources
	}
	if options.DirectConnect != nil {
		policy.DirectConnect = &runtimeDirectConnectShape{
			URL:                  strings.TrimSpace(options.DirectConnect.URL),
			SessionKey:           strings.TrimSpace(options.DirectConnect.SessionKey),
			DeleteSessionOnClose: options.DirectConnect.DeleteSessionOnClose,
			DialTimeout:          int64(options.DirectConnect.DialTimeout),
			HTTPClientType:       fmt.Sprintf("%T", options.DirectConnect.HTTPClient),
		}
	}
	payload, err := json.Marshal(policy)
	if err != nil {
		payload = []byte(fmt.Sprintf("%#v", policy))
	}
	return fmt.Sprintf("sha256:%x", sha256.Sum256(payload))
}

func runtimeIsolationEnvironment(environment map[string]string) map[string]string {
	result := make(map[string]string)
	for key, value := range environment {
		normalized := strings.ToUpper(strings.TrimSpace(key))
		if runtimeProcessEnvironmentKey(normalized) {
			result[normalized] = value
		}
	}
	if len(result) == 0 {
		return nil
	}
	return result
}

func runtimeProcessEnvironmentKey(key string) bool {
	switch key {
	case "HOME", "PATH", "TMPDIR", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP",
		"NEXUS_STATE_ROOT", "NEXUS_CONFIG_DIR",
		"CLAUDE_CONFIG_DIR", "NEXUS_RUNTIME_USER_ID", "NEXUS_RUNTIME_LAUNCHER",
		"NEXUS_MEMORY_DIR", "NEXUS_ENABLE_REMOTE_MEMORY", "NEXUS_REMOTE_MEMORY_DIR", "CLAUDE_CODE_REMOTE_MEMORY_DIR",
		"NEXUS_PROVIDER_MANAGED_BY_HOST", "NEXUS_SUBPROCESS_ENV_SCRUB",
		"CLAUDE_CODE_SUBPROCESS_ENV_SCRUB", "NEXUS_AUTO_DREAM_WAKE_MODE":
		return true
	}
	return strings.HasPrefix(key, "NEXUS_RUNTIME_IDENTITY_") ||
		strings.HasPrefix(key, "NEXUS_RUNTIME_ISOLATION_") ||
		strings.HasPrefix(key, "NEXUS_RUNTIME_POLICY_")
}

func runtimeHookShapes(options agentclient.Options) []runtimeHookShape {
	result := make([]runtimeHookShape, 0)
	for event, matchers := range options.Hooks.Matchers {
		for _, matcher := range matchers {
			result = append(result, runtimeHookShape{
				Event:     string(event),
				Matcher:   matcher.Matcher,
				Timeout:   int64(matcher.Timeout),
				Callbacks: len(matcher.Hooks),
			})
		}
	}
	slices.SortFunc(result, func(left, right runtimeHookShape) int {
		if order := strings.Compare(left.Event, right.Event); order != 0 {
			return order
		}
		if order := strings.Compare(left.Matcher, right.Matcher); order != 0 {
			return order
		}
		if left.Timeout < right.Timeout {
			return -1
		}
		if left.Timeout > right.Timeout {
			return 1
		}
		return left.Callbacks - right.Callbacks
	})
	return result
}

func normalizedUnsetEnvKeys(keys []string) []string {
	if len(keys) == 0 {
		return nil
	}
	seen := make(map[string]struct{}, len(keys))
	result := make([]string, 0, len(keys))
	for _, key := range keys {
		normalized := strings.TrimSpace(key)
		if normalized == "" {
			continue
		}
		if _, exists := seen[normalized]; exists {
			continue
		}
		seen[normalized] = struct{}{}
		result = append(result, normalized)
	}
	if len(result) == 0 {
		return nil
	}
	slices.Sort(result)
	return result
}
