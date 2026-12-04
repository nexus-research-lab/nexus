// INPUT: 宿主环境、owner 身份、Provider 配置与 runtime 选项。
// OUTPUT: 按 owner/runtime 隔离、清除旧辅助视觉路由及 Control/Relay 宿主配置的子进程环境。
// POS: Nexus 宿主到 Agent runtime 环境投影的唯一边界。
package clientopts

import (
	"context"
	"fmt"
	"maps"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"

	agentclient "github.com/nexus-research-lab/nexus-agent-sdk-bridge/client"
	"github.com/nexus-research-lab/nexus/internal/infra/appfs"
	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	runtimectx "github.com/nexus-research-lab/nexus/internal/runtime"
	runtimeprovider "github.com/nexus-research-lab/nexus/internal/runtime/provider"
)

// RuntimeConfig 表示运行时使用的 Provider 解析结果。
type RuntimeConfig struct {
	Provider    string
	DisplayName string
	AuthToken   string
	BaseURL     string
	Model       string
	APIFormat   string
	// UseMaxCompletionTokens 让 Chat Completions 使用现代 token 上限字段。
	UseMaxCompletionTokens bool
	Reasoning              bool
	Vision                 bool
	ContextWindow          int
	MaxOutputTokens        int
}

const nexusctlUserIDEnvName = "NEXUSCTL_USER_ID"
const nexusctlWorkspacePathEnvName = "NEXUSCTL_WORKSPACE_PATH"
const nexusctlCommandPathEnvName = "NEXUSCTL_COMMAND_PATH"
const nexuscfgCommandPathEnvName = "NEXUSCFG_COMMAND_PATH"
const legacyNexusCommandPathEnvName = "NEXUS_COMMAND_PATH"
const nexusConfigDirEnvName = "NEXUS_CONFIG_DIR"
const claudeConfigDirEnvName = "CLAUDE_CONFIG_DIR"
const nexusAppRootEnvName = "NEXUS_APP_ROOT"
const workspacePathEnvName = "WORKSPACE_PATH"
const cacheFileDirEnvName = "CACHE_FILE_DIR"
const logPathEnvName = "LOG_PATH"
const databaseDriverEnvName = "DATABASE_DRIVER"
const databaseURLEnvName = "DATABASE_URL"
const connectorCredentialsKeyEnvName = "CONNECTOR_CREDENTIALS_KEY"
const connectorCredentialsKeyFileEnvName = "CONNECTOR_CREDENTIALS_KEY_FILE"
const nexusDesktopSessionTokenEnvName = "NEXUS_DESKTOP_SESSION_TOKEN"
const nexusNXSRuntimeCacheDirEnvName = "NEXUS_NXS_RUNTIME_CACHE_DIR"
const nexusClaudeCommandPathEnvName = "NEXUS_CLAUDE_COMMAND_PATH"
const nexusMemoryDirEnvName = "NEXUS_MEMORY_DIR"
const nexusEnableRemoteMemoryEnvName = "NEXUS_ENABLE_REMOTE_MEMORY"
const nexusRemoteMemoryDirEnvName = "NEXUS_REMOTE_MEMORY_DIR"
const apiFormatAnthropicMessages = runtimeprovider.APIFormatAnthropicMessages
const apiFormatChatCompletions = runtimeprovider.APIFormatChatCompletions
const apiFormatResponses = runtimeprovider.APIFormatResponses
const nexusNXSCommandPathEnvName = "NEXUS_NXS_COMMAND_PATH"
const nexusAgentRuntimeKindEnvName = "NEXUS_AGENT_RUNTIME_KIND"
const nexusAgentRuntimeEnvName = "NEXUS_AGENT_RUNTIME"
const runtimeKindClaude = runtimeprovider.RuntimeKindClaude
const runtimeKindNXS = runtimeprovider.RuntimeKindNXS
const nexusAutoCompactPctOverrideEnvName = "NEXUS_AUTOCOMPACT_PCT_OVERRIDE"
const claudeAutoCompactPctOverrideEnvName = "CLAUDE_AUTOCOMPACT_PCT_OVERRIDE"
const claudeAutoCompactWindowEnvName = "CLAUDE_CODE_AUTO_COMPACT_WINDOW"
const defaultAutoCompactPctOverrideValue = 70
const defaultAutoCompactPctOverride = "70"
const thinkingCapabilityName = "thinking"
const nexusAPIProviderEnvName = "NEXUS_API_PROVIDER"
const nexusOpenAIProtocolEnvName = "NEXUS_OPENAI_PROTOCOL"
const nexusOpenAIPromptCacheEnvName = "NEXUS_OPENAI_PROMPT_CACHE"
const nexusOpenAIPromptCacheModeEnvName = "NEXUS_OPENAI_PROMPT_CACHE_MODE"
const nexusOpenAIPromptCacheTTLEnvName = "NEXUS_OPENAI_PROMPT_CACHE_TTL"
const nexusOpenAIPromptCacheRetentionEnvName = "NEXUS_OPENAI_PROMPT_CACHE_RETENTION"
const anthropicBaseURLEnvName = "ANTHROPIC_BASE_URL"
const anthropicAPIKeyEnvName = "ANTHROPIC_API_KEY"
const anthropicAuthTokenEnvName = "ANTHROPIC_AUTH_TOKEN"
const anthropicModelEnvName = "ANTHROPIC_MODEL"
const anthropicSmallFastModelEnvName = "ANTHROPIC_SMALL_FAST_MODEL"
const nexusBackgroundModelEnvName = "NEXUS_BACKGROUND_MODEL"
const enableToolSearchEnvName = "ENABLE_TOOL_SEARCH"
const nexusEnableToolSearchEnvName = "NEXUS_ENABLE_TOOL_SEARCH"
const nexusEnableAutoMemoryExtractionEnvName = "NEXUS_ENABLE_AUTO_MEMORY_EXTRACTION"
const nexusDisableAutoMemoryExtractionEnvName = "NEXUS_DISABLE_AUTO_MEMORY_EXTRACTION"
const nexusEnableAutoDreamEnvName = "NEXUS_ENABLE_AUTO_DREAM"
const nexusDisableAutoDreamEnvName = "NEXUS_DISABLE_AUTO_DREAM"
const firstPartyAnthropicAPIHost = "api.anthropic.com"
const nexusDisableProjectInstructionsEnvName = "NEXUS_DISABLE_PROJECT_INSTRUCTIONS"
const nexusWorkspaceInstructionFilesEnvName = "NEXUS_WORKSPACE_INSTRUCTION_FILES"
const nexusCachedMicrocompactEnvName = "NEXUS_CACHED_MICROCOMPACT"
const nexusMaxContextTokensEnvName = "NEXUS_MAX_CONTEXT_TOKENS"
const nexusMaxOutputTokensEnvName = "NEXUS_MAX_OUTPUT_TOKENS"
const nexusModelSupportsVisionEnvName = "NEXUS_MODEL_SUPPORTS_VISION"
const nexusMultimodalUserContentEnvName = "NEXUS_MULTIMODAL_USER_CONTENT"
const nexusMultimodalToolResultEnvName = "NEXUS_MULTIMODAL_TOOL_RESULT"
const nexusRemoteImageURLEnvName = "NEXUS_REMOTE_IMAGE_URL"
const nexusSubagentModelEnvName = "NEXUS_SUBAGENT_MODEL"
const nexusUsePowerShellToolEnvName = "NEXUS_USE_POWERSHELL_TOOL"
const nexusHostSubagentControlEnvName = "NEXUS_HOST_SUBAGENT_CONTROL"
const nexusWebSearchConfigEnvName = "NEXUS_WEBSEARCH_CONFIG"
const nexusWebSearchAPIKeyEnvName = "NEXUS_WEBSEARCH_API_KEY"
const nexusAgentSDKTraceEnvName = "NEXUS_AGENT_SDK_TRACE"

// NexusRuntimeProviderEnvName 表示当前 SDK runtime 实际解析出的 provider key。
const NexusRuntimeProviderEnvName = "NEXUS_RUNTIME_PROVIDER"
const nexusRuntimeScopeModeEnvName = "NEXUS_RUNTIME_SCOPE_MODE"
const nexusRuntimeUserIDEnvName = "NEXUS_RUNTIME_USER_ID"

const (
	nexusAutoDreamWakeModeEnvName     = "NEXUS_AUTO_DREAM_WAKE_MODE"
	nexusProviderManagedByHostEnvName = "NEXUS_PROVIDER_MANAGED_BY_HOST"
	claudeDisableCronEnvName          = "CLAUDE_CODE_DISABLE_CRON"
)

var visionRuntimeEnvKeys = []string{
	"NEXUS_VISION_PROVIDER_REF",
	"NEXUS_VISION_API_PROVIDER",
	"NEXUS_VISION_BASE_URL",
	"NEXUS_VISION_API_KEY",
	"NEXUS_VISION_MODEL",
	"NEXUS_VISION_MULTIMODAL_USER_CONTENT",
	"NEXUS_VISION_MULTIMODAL_TOOL_RESULT",
	"NEXUS_VISION_REMOTE_IMAGE_URL",
	"NEXUS_VISION_CONFIG_ERROR",
}

type runtimeProfile struct {
	kind string
}

func resolveRuntimeProfile(runtimeKind string, getenv func(string) string) runtimeProfile {
	return runtimeProfileForKind(resolveRuntimeKind(runtimeKind, getenv))
}

func runtimeProfileForKind(runtimeKind string) runtimeProfile {
	if runtimeKind == runtimeKindNXS {
		return runtimeProfile{kind: runtimeKindNXS}
	}
	return runtimeProfile{kind: runtimeKindClaude}
}

func (p runtimeProfile) isNXS() bool {
	return p.kind == runtimeKindNXS
}

func (p runtimeProfile) supportsAPIFormat(apiFormat string) bool {
	return runtimeprovider.SupportsAPIFormat(p.kind, apiFormat)
}

func resolveRuntimeKind(runtimeKind string, getenv func(string) string) string {
	// 调用方显式选择代表本次会话；进程环境只作为未指定时的默认值。
	if getenv == nil {
		getenv = func(string) string { return "" }
	}
	for _, value := range []string{
		runtimeKind,
		getenv(nexusAgentRuntimeKindEnvName),
		getenv(nexusAgentRuntimeEnvName),
	} {
		switch strings.ToLower(strings.TrimSpace(value)) {
		case runtimeKindNXS, "go", "go-native", "gonative":
			return runtimeKindNXS
		case runtimeKindClaude, "claude-code", "claudecode":
			return runtimeKindClaude
		case "":
			continue
		}
	}
	return runtimeKindNXS
}

func runtimeEnvFromConfig(runtimeConfig *RuntimeConfig, runtimeKind string) map[string]string {
	if runtimeConfig == nil {
		return nil
	}
	profile := resolveRuntimeProfile(runtimeKind, os.Getenv)
	var env map[string]string
	apiFormat := strings.TrimSpace(runtimeConfig.APIFormat)
	switch apiFormat {
	case "", apiFormatAnthropicMessages:
		env = anthropicRuntimeEnvFromConfig(runtimeConfig, runtimeKind)
	case apiFormatChatCompletions:
		if profile.isNXS() {
			env = openAIRuntimeEnvFromConfig(runtimeConfig, "openai")
		}
	case apiFormatResponses:
		if profile.isNXS() {
			env = openAIRuntimeEnvFromConfig(runtimeConfig, "responses")
		}
	}
	// nxs 模型能力与上下文窗口改走 initialize.runtime_config，不再平铺进子进程环境。
	if !profile.isNXS() {
		applyClaudeModelMetadataEnv(env, runtimeConfig)
	}
	return env
}

// BuildAutoMemoryRuntimeEnv 把用户偏好投影到 nxs 的自动记忆抽取开关（供运行期热更新使用）。
func BuildAutoMemoryRuntimeEnv(runtimeKind string, disabled bool) map[string]string {
	if !runtimeProfileForKind(runtimeKind).isNXS() {
		return nil
	}
	enabledValue, disabledValue := "1", "0"
	if disabled {
		enabledValue, disabledValue = "0", "1"
	}
	return map[string]string{
		nexusDisableAutoMemoryExtractionEnvName: disabledValue,
		nexusEnableAutoMemoryExtractionEnvName:  enabledValue,
	}
}

// BuildAutoDreamRuntimeEnv 把用户总开关投影到 nxs（供运行期热更新使用）；开启时仍尊重 Agent 自身设置。
func BuildAutoDreamRuntimeEnv(runtimeKind string, disabled bool) map[string]string {
	if !runtimeProfileForKind(runtimeKind).isNXS() {
		return nil
	}
	disabledValue := "0"
	if disabled {
		disabledValue = "1"
	}
	return map[string]string{
		nexusDisableAutoDreamEnvName: disabledValue,
		nexusEnableAutoDreamEnvName:  "0",
	}
}

// applyClaudeModelMetadataEnv 使用 Claude Code 对外支持的窗口上限控制本地压缩决策。
// CLAUDE_CODE_MAX_CONTEXT_TOKENS 仅供 Claude 内部用户使用，外部运行时不能依赖它。
func applyClaudeModelMetadataEnv(env map[string]string, runtimeConfig *RuntimeConfig) {
	if len(env) == 0 || runtimeConfig == nil || runtimeConfig.ContextWindow <= 0 {
		return
	}
	env[claudeAutoCompactWindowEnvName] = strconv.Itoa(runtimeConfig.ContextWindow)
}

// visionRuntimeEnvFromConfig 为辅助视觉模型生成独立命名空间，只写入实际生效的非空键；
// 未配置或失效时的旧视觉键通过 Options.UnsetEnv 彻底移除，不再注入空值占位。
func visionRuntimeEnvFromConfig(runtimeConfig *RuntimeConfig, visionErr error) map[string]string {
	env := map[string]string{}
	if visionErr != nil {
		env["NEXUS_VISION_CONFIG_ERROR"] = visionErr.Error()
		return env
	}
	if runtimeConfig == nil {
		return nil
	}
	providerType := "anthropic-compatible"
	switch strings.TrimSpace(runtimeConfig.APIFormat) {
	case apiFormatChatCompletions:
		providerType = "openai"
	case apiFormatResponses:
		providerType = "responses"
	}
	setNonEmptyEnv(env, "NEXUS_VISION_PROVIDER_REF", runtimeConfig.Provider)
	env["NEXUS_VISION_API_PROVIDER"] = providerType
	setNonEmptyEnv(env, "NEXUS_VISION_BASE_URL", runtimeConfig.BaseURL)
	setNonEmptyEnv(env, "NEXUS_VISION_API_KEY", runtimeConfig.AuthToken)
	setNonEmptyEnv(env, "NEXUS_VISION_MODEL", runtimeConfig.Model)
	env["NEXUS_VISION_MULTIMODAL_USER_CONTENT"] = "1"
	return env
}

func anthropicRuntimeEnvFromConfig(runtimeConfig *RuntimeConfig, runtimeKind string) map[string]string {
	isNXS := runtimeProfileForKind(runtimeKind).isNXS()
	env := map[string]string{}
	if isNXS {
		env[nexusAPIProviderEnvName] = "anthropic-compatible"
	}
	setNonEmptyEnv(env, anthropicBaseURLEnvName, runtimeConfig.BaseURL)
	if !isNXS {
		setNonEmptyEnv(env, anthropicModelEnvName, runtimeConfig.Model)
		setNonEmptyEnv(env, nexusSubagentModelEnvName, runtimeConfig.Model)
		setNonEmptyEnv(env, "ANTHROPIC_DEFAULT_OPUS_MODEL", runtimeConfig.Model)
		setNonEmptyEnv(env, "ANTHROPIC_DEFAULT_SONNET_MODEL", runtimeConfig.Model)
		setNonEmptyEnv(env, "ANTHROPIC_DEFAULT_HAIKU_MODEL", runtimeConfig.Model)
	}
	applyAnthropicCredentialsEnv(env, runtimeConfig, runtimeKind)
	if !isNXS && runtimeConfig.Reasoning {
		applyDefaultModelCapabilitiesEnv(env, thinkingCapabilityName)
	}
	return env
}

func applyAnthropicCredentialsEnv(env map[string]string, runtimeConfig *RuntimeConfig, runtimeKind string) {
	token := strings.TrimSpace(runtimeConfig.AuthToken)
	if token == "" {
		return
	}
	// 另一侧未选中的凭据键（ANTHROPIC_AUTH_TOKEN 或 ANTHROPIC_API_KEY）
	// 由 Options.UnsetEnv 移除，不再写入空字符串占位。
	if isFirstPartyAnthropicBaseURL(runtimeConfig.BaseURL) {
		env[anthropicAPIKeyEnvName] = token
		return
	}
	// The nxs provider accepts ANTHROPIC_API_KEY for compatible gateways and
	// adds x-api-key plus its compatibility Authorization header in the SDK
	// request path. Claude Code keeps the separate auth-token projection so its
	// native CLI semantics remain unchanged; its real provider authentication
	// is a separate acceptance track.
	if runtimeProfileForKind(runtimeKind).isNXS() {
		env[anthropicAPIKeyEnvName] = token
		return
	}
	env[anthropicAuthTokenEnvName] = token
}

func isFirstPartyAnthropicBaseURL(baseURL string) bool {
	trimmed := strings.TrimSpace(baseURL)
	if trimmed == "" {
		return true
	}
	parsed, err := url.Parse(trimmed)
	if err != nil {
		return false
	}
	host := parsed.Hostname()
	if host == "" {
		return false
	}
	return strings.EqualFold(host, firstPartyAnthropicAPIHost)
}

func openAIRuntimeEnvFromConfig(runtimeConfig *RuntimeConfig, apiProvider string) map[string]string {
	env := map[string]string{
		nexusAPIProviderEnvName: apiProvider,
	}
	setNonEmptyEnv(env, "OPENAI_API_KEY", runtimeConfig.AuthToken)
	setNonEmptyEnv(env, "OPENAI_BASE_URL", runtimeConfig.BaseURL)
	return env
}

func applyDefaultModelCapabilitiesEnv(env map[string]string, capabilities ...string) {
	capabilityValue := strings.Join(capabilities, ",")
	for _, key := range []string{
		"ANTHROPIC_DEFAULT_OPUS_MODEL_SUPPORTED_CAPABILITIES",
		"ANTHROPIC_DEFAULT_SONNET_MODEL_SUPPORTED_CAPABILITIES",
		"ANTHROPIC_DEFAULT_HAIKU_MODEL_SUPPORTED_CAPABILITIES",
	} {
		env[key] = capabilityValue
	}
}

func defaultRuntimeEnv(runtimeKind string) map[string]string {
	if runtimeProfileForKind(runtimeKind).isNXS() {
		return nil
	}
	return map[string]string{
		claudeAutoCompactPctOverrideEnvName: defaultAutoCompactPctOverride,
	}
}

// nxsHostManagedRuntimeEnv 声明 Nexus 是 nxs provider 路由的唯一宿主；
// AutoDream 唤醒模式经 initialize.runtime_config 强类型下发。
func nxsHostManagedRuntimeEnv(runtimeKind string) map[string]string {
	if !runtimeProfileForKind(runtimeKind).isNXS() {
		return nil
	}
	return map[string]string{
		nexusProviderManagedByHostEnvName: "1",
	}
}

// withWorkspaceInstructionPrompt 在 runtime 不按项目根加载人设文件时（Claude Code，或 cwd 被会话覆盖）把它拼进附加提示词。
func withWorkspaceInstructionPrompt(runtimeLoadsFiles bool, prompt string, render func() (string, error)) (string, error) {
	if render == nil || runtimeLoadsFiles {
		return prompt, nil
	}
	workspacePrompt, err := render()
	if err != nil {
		return "", err
	}
	parts := make([]string, 0, 2)
	for _, part := range []string{prompt, workspacePrompt} {
		if part = strings.TrimSpace(part); part != "" {
			parts = append(parts, part)
		}
	}
	return strings.Join(parts, "\n\n---\n\n"), nil
}

// hostManagedScheduleRuntimeEnv 关闭仍内置调度器的第三方内核。
func hostManagedScheduleRuntimeEnv(runtimeKind string) map[string]string {
	if runtimeProfileForKind(runtimeKind).isNXS() {
		return nil
	}
	return map[string]string{claudeDisableCronEnvName: "1"}
}

func diagnosticsRuntimeEnv(runtimeKind string, enabled bool) map[string]string {
	if !enabled || runtimeProfileForKind(runtimeKind).isNXS() {
		return nil
	}
	return map[string]string{runtimectx.AgentSDKDiagnosticsEnvName: "1"}
}

// buildNXSRuntimeConfig 为 nxs 构造 initialize.runtime_config（runtime_config_v1），
// 收口所有非敏感模型元数据、上下文/缓存、记忆开关、指令/工具与单会话诊断配置。
func buildNXSRuntimeConfig(
	input AgentClientOptionsInput,
	mainConfig *RuntimeConfig,
	backgroundModel string,
	getenv func(string) string,
) *agentclient.RuntimeConfig {
	if getenv == nil {
		getenv = os.Getenv
	}
	cfg := &agentclient.RuntimeConfig{
		Version: 1,
	}
	if meta := buildNXSModelMetadataConfig(mainConfig, backgroundModel); meta != nil {
		cfg.ModelMetadata = meta
	}
	cfg.ContextAndCache = buildNXSContextCacheConfig(getenv)
	if longLivedPromptCache(input, mainConfig, runtimeKindNXS) {
		allowlist := longLivedPromptCacheAllowlist
		cfg.ContextAndCache.PromptCache1hAllowlist = &allowlist
	}
	cfg.Memory = buildNXSMemoryConfig(input)
	cfg.InstructionsAndTools = buildNXSInstructionsToolsConfig(input, getenv)
	if diag := buildNXSDiagnosticsConfig(input.AgentSDKDiagnosticsEnabled, getenv); diag != nil {
		cfg.Diagnostics = diag
	}
	return cfg
}

func buildNXSModelMetadataConfig(
	mainConfig *RuntimeConfig,
	backgroundModel string,
) *agentclient.RuntimeModelMetadataConfig {
	meta := &agentclient.RuntimeModelMetadataConfig{}
	populated := false
	if mainConfig != nil {
		if mainConfig.ContextWindow > 0 {
			value := mainConfig.ContextWindow
			meta.ContextWindow = &value
			populated = true
		}
		if mainConfig.MaxOutputTokens > 0 {
			value := mainConfig.MaxOutputTokens
			meta.MaxOutputTokens = &value
			populated = true
		}
		supportsVision := mainConfig.Vision
		meta.SupportsVision = &supportsVision
		populated = true
		apiFormat := strings.TrimSpace(mainConfig.APIFormat)
		if apiFormat == "" || apiFormat == apiFormatAnthropicMessages ||
			apiFormat == apiFormatChatCompletions || apiFormat == apiFormatResponses {
			meta.MultimodalUserContent = boolPtr(true)
			meta.MultimodalToolResult = boolPtr(true)
		}
		if model := strings.TrimSpace(mainConfig.Model); model != "" {
			meta.SubagentModel = &model
		}
	}
	if trimmedBG := strings.TrimSpace(backgroundModel); trimmedBG != "" {
		meta.BackgroundModel = &trimmedBG
		populated = true
	}
	if !populated {
		return nil
	}
	return meta
}

// longLivedPromptCacheAllowlist 只让主对话按 1 小时写缓存；compact、记忆抽取等 fork 沿用主对话的 TTL，
// 子 Agent 一般几分钟内跑完，留在默认 5 分钟。
const longLivedPromptCacheAllowlist = "repl_main_thread*"

const nexusPromptCache1hEligibleEnvName = "NEXUS_PROMPT_CACHE_1H_ELIGIBLE"

// longLivedPromptCache 判定这次启动是否写 1 小时提示缓存：主智能体常驻会话、nxs、Anthropic 官方端点。
// 常驻会话的下一轮多半在 5 分钟之后（线程跑完才回报、用户隔一阵才回来），5 分钟缓存届时已过期，
// 每次唤醒都要按 1.25 倍重写整段历史；1 小时缓存写入是 2 倍，只要一小时内再被唤醒一次就回本。
// 兼容网关不一定认 ttl 字段，不开。
func longLivedPromptCache(input AgentClientOptionsInput, runtimeConfig *RuntimeConfig, runtimeKind string) bool {
	if !input.LongLivedSession || runtimeConfig == nil || !runtimeProfileForKind(runtimeKind).isNXS() {
		return false
	}
	apiFormat := strings.TrimSpace(runtimeConfig.APIFormat)
	return (apiFormat == "" || apiFormat == apiFormatAnthropicMessages) && isFirstPartyAnthropicBaseURL(runtimeConfig.BaseURL)
}

// longLivedPromptCacheEnv 声明 1 小时缓存资格；nxs 只在资格与白名单（runtime_config）同时满足时写 1 小时缓存。
func longLivedPromptCacheEnv(input AgentClientOptionsInput, runtimeConfig *RuntimeConfig, runtimeKind string) map[string]string {
	if !longLivedPromptCache(input, runtimeConfig, runtimeKind) {
		return nil
	}
	return map[string]string{nexusPromptCache1hEligibleEnvName: "1"}
}

func buildNXSContextCacheConfig(getenv func(string) string) *agentclient.RuntimeContextCacheConfig {
	autoCompactPct := defaultAutoCompactPctOverrideValue
	cfg := &agentclient.RuntimeContextCacheConfig{
		AutoCompactPctOverride: &autoCompactPct,
	}
	if parsed := parseOptionalEnvBool(getenv(nexusCachedMicrocompactEnvName)); parsed != nil {
		cfg.CachedMicrocompact = parsed
	}
	if parsed := parseOptionalEnvBool(getenv(nexusOpenAIPromptCacheEnvName)); parsed != nil {
		cfg.OpenAIPromptCache = parsed
	}
	if value := strings.TrimSpace(getenv(nexusOpenAIPromptCacheModeEnvName)); value != "" {
		cfg.OpenAIPromptCacheMode = &value
	}
	if value := strings.TrimSpace(getenv(nexusOpenAIPromptCacheTTLEnvName)); value != "" {
		cfg.OpenAIPromptCacheTTL = &value
	}
	if value := strings.TrimSpace(getenv(nexusOpenAIPromptCacheRetentionEnvName)); value != "" {
		cfg.OpenAIPromptCacheRetention = &value
	}
	return cfg
}

func buildNXSMemoryConfig(input AgentClientOptionsInput) *agentclient.RuntimeMemoryConfig {
	wakeMode := "host"
	// 只读记忆的会话不提取也不整理，避免写入它无权修改的记忆目录。
	readOnly := input.SessionWorkspace != nil && input.SessionWorkspace.MemoryMode == MemoryReadOnly
	cfg := &agentclient.RuntimeMemoryConfig{
		AutoMemoryExtraction: boolPtr(!input.AutoMemoryDisabled && !readOnly),
		AutoDreamWakeMode:    &wakeMode,
	}
	// 用户总开关关闭时显式禁止 AutoDream；未关闭时留空，仍由 Agent 自身 settings 决定。
	if input.AutoDreamDisabled || readOnly {
		cfg.AutoDream = boolPtr(false)
	}
	return cfg
}

func buildNXSInstructionsToolsConfig(
	input AgentClientOptionsInput,
	getenv func(string) string,
) *agentclient.RuntimeInstructionsToolsConfig {
	// Agent workspace 是 cwd 时只加载人设文件；会话覆盖 cwd 后加载工作目录里的 AGENTS.md / CLAUDE.md，人设改走附加提示词。
	files := []string{}
	if input.SessionWorkspace == nil && input.WorkspaceInstructionFiles != nil {
		files = slices.Clone(input.WorkspaceInstructionFiles)
	}
	cfg := &agentclient.RuntimeInstructionsToolsConfig{
		DisableProjectInstructions: boolPtr(input.SessionWorkspace == nil),
		WorkspaceInstructionFiles:  &files,
		EnableToolSearch:           boolPtr(input.ToolSearchEnabled),
		HostSubagentControl:        boolPtr(true),
		WebSearch:                  marshalWebSearchRuntimeConfig(input.WebSearch),
	}
	if parsed := parseOptionalEnvBool(getenv(nexusUsePowerShellToolEnvName)); parsed != nil {
		cfg.UsePowerShellTool = parsed
	}
	return cfg
}

func buildNXSDiagnosticsConfig(
	enabled bool,
	getenv func(string) string,
) *agentclient.RuntimeDiagnosticsConfig {
	diag := &agentclient.RuntimeDiagnosticsConfig{}
	populated := false
	if enabled {
		diag.TraceJSONL = boolPtr(true)
		diag.StreamProgress = boolPtr(false)
		populated = true
	}
	if parsed := parseOptionalEnvBool(getenv(runtimectx.AgentSDKDiagnosticsJSONLEnvName)); parsed != nil {
		diag.TraceJSONL = parsed
		populated = true
	}
	if parsed := parseOptionalEnvBool(getenv(runtimectx.AgentSDKDiagnosticsStreamProgressEnvName)); parsed != nil {
		diag.StreamProgress = parsed
		populated = true
	}
	if value := strings.TrimSpace(getenv(runtimectx.AgentSDKProviderDebugBodyEnvName)); value != "" {
		diag.ProviderDebugBody = &value
		populated = true
	}
	if !populated {
		return nil
	}
	return diag
}

// nxsRuntimeConfigEnvKeys 列出已收口进 initialize.runtime_config 的 nxs 行为键。
// 启动 nxs 前把这些键从继承环境和 ExtraEnv 中移除，防止旧进程环境或任务覆写与结构化配置冲突。
func nxsRuntimeConfigEnvKeys() []string {
	return []string{
		nexusMaxContextTokensEnvName,
		nexusMaxOutputTokensEnvName,
		nexusModelSupportsVisionEnvName,
		nexusMultimodalUserContentEnvName,
		nexusMultimodalToolResultEnvName,
		nexusRemoteImageURLEnvName,
		nexusSubagentModelEnvName,
		nexusBackgroundModelEnvName,
		nexusAutoCompactPctOverrideEnvName,
		nexusCachedMicrocompactEnvName,
		nexusOpenAIPromptCacheEnvName,
		nexusOpenAIPromptCacheModeEnvName,
		nexusOpenAIPromptCacheTTLEnvName,
		nexusOpenAIPromptCacheRetentionEnvName,
		nexusEnableAutoMemoryExtractionEnvName,
		nexusDisableAutoMemoryExtractionEnvName,
		nexusEnableAutoDreamEnvName,
		nexusDisableAutoDreamEnvName,
		nexusAutoDreamWakeModeEnvName,
		nexusDisableProjectInstructionsEnvName,
		nexusWorkspaceInstructionFilesEnvName,
		enableToolSearchEnvName,
		nexusEnableToolSearchEnvName,
		nexusHostSubagentControlEnvName,
		nexusUsePowerShellToolEnvName,
		nexusWebSearchConfigEnvName,
		nexusAgentSDKTraceEnvName,
		runtimectx.AgentSDKDiagnosticsEnvName,
		runtimectx.AgentSDKDiagnosticsJSONLEnvName,
		runtimectx.AgentSDKDiagnosticsStreamProgressEnvName,
		runtimectx.AgentSDKProviderDebugBodyEnvName,
	}
}

func buildScopedRuntimeEnv(
	ctx context.Context,
	ownerUserID string,
	isMainAgent bool,
) map[string]string {
	if !isMainAgent {
		return nil
	}
	state, hasState := authctx.StateFromContext(ctx)
	if ownerUserID == "" {
		if hasState && !state.AuthRequired {
			ownerUserID = authctx.SystemUserID
		} else {
			return nil
		}
	}
	scopeMode := "single_user"
	if ownerUserID != authctx.SystemUserID || state.AuthRequired || authctx.PrincipalFromContext(ctx) != nil {
		scopeMode = "user_scoped"
	}
	return map[string]string{
		nexusctlUserIDEnvName:        ownerUserID,
		nexusRuntimeScopeModeEnvName: scopeMode,
	}
}

// scrubbedInheritedRuntimeEnvKeys 列出不应从宿主进程或任务环境透传进 runtime 子进程的敏感与全局配置键。
// 对齐 Claude Agent SDK 做法：保持默认继承以保留用户开发工具链（JAVA_HOME/GOPATH/NVM_DIR/DISPLAY 等），
// 同时通过 bridge Options.UnsetEnv 真正删除这些键，避免向子进程写入大量 KEY="" 占位项。
func scrubbedInheritedRuntimeEnvKeys() []string {
	return []string{
		appfs.NexusStateRootEnvName,
		nexusAppRootEnvName,
		workspacePathEnvName,
		cacheFileDirEnvName,
		logPathEnvName,
		databaseDriverEnvName,
		databaseURLEnvName,
		connectorCredentialsKeyEnvName,
		connectorCredentialsKeyFileEnvName,
		nexusDesktopSessionTokenEnvName,
		"ACCESS_TOKEN",
		"AUTH_INIT_OWNER_USERNAME",
		"AUTH_INIT_OWNER_DISPLAY_NAME",
		"AUTH_INIT_OWNER_PASSWORD",
		"AUTH_SESSION_SECRET",
		"AUTH_SESSION_COOKIE_NAME",
		"CONTROL_SERVICE_TOKEN",
		"CONTROL_SERVICE_TOKEN_FILE",
		"CONTROL_SETUP_TOKEN",
		"CONTROL_SIGNING_PRIVATE_KEY",
		"CONTROL_SIGNING_KEY_FILE",
		"CONTROL_SIGNING_PUBLIC_KEY_FILE",
		"NEXUS_CONTROL_URL",
		"NEXUS_CONTROL_SERVICE_TOKEN",
		"NEXUS_CONTROL_SERVICE_TOKEN_FILE",
		"NEXUS_CONTROL_PRINCIPAL_PUBLIC_KEY",
		"NEXUS_CONTROL_PRINCIPAL_PUBLIC_KEY_FILE",
		"NEXUS_CONTROL_PRINCIPAL_AUDIENCE",
		"NEXUS_CONTROL_REQUEST_TIMEOUT_SECONDS",
		"NEXUS_REMOTE_URL",
		"NEXUS_RELAY_URL",
		"NEXUS_RELAY_REQUEST_TIMEOUT_SECONDS",
		"RELAY_DATABASE_DRIVER",
		"RELAY_DATABASE_URL",
		"RELAY_DEPLOYMENT_ID",
		"RELAY_PRINCIPAL_PUBLIC_KEY",
		"RELAY_PRINCIPAL_PUBLIC_KEY_FILE",
		"DISCORD_BOT_TOKEN",
		"TELEGRAM_BOT_TOKEN",
		// SDK bootstrap credentials may be carried by a descriptor or a
		// well-known environment fallback. The descriptor itself is not a
		// secret, but inheriting it would let a child reopen a host-owned fd.
		"NEXUS_API_KEY",
		"NEXUS_API_KEY_FILE_DESCRIPTOR",
		"NEXUS_OAUTH_TOKEN",
		"NEXUS_OAUTH_TOKEN_FILE_DESCRIPTOR",
		"CLAUDE_CODE_OAUTH_TOKEN",
		// provider 的环境凭据属于宿主全局秘密；当前用户的凭据只能
		// 通过 runtime config 显式投影，不能依赖继承环境。
		anthropicBaseURLEnvName,
		anthropicAPIKeyEnvName,
		anthropicAuthTokenEnvName,
		"ANTHROPIC_CUSTOM_HEADERS",
		"ANTHROPIC_FOUNDRY_API_KEY",
		anthropicModelEnvName,
		"OPENAI_API_KEY",
		"OPENAI_BASE_URL",
		"OPENAI_MODEL",
		"OPENAI_CUSTOM_HEADERS",
		"OPENAI_API_BASE",
		"OPENAI_ORG_ID",
		"OPENAI_ORGANIZATION",
		"OPENAI_PROJECT_ID",
		"OPENAI_PROJECT",
		"AZURE_OPENAI_API_KEY",
		"AZURE_OPENAI_ENDPOINT",
		"AZURE_OPENAI_API_VERSION",
		"AZURE_CLIENT_ID",
		"AZURE_CLIENT_SECRET",
		"AZURE_TENANT_ID",
		"AWS_ACCESS_KEY_ID",
		"AWS_SECRET_ACCESS_KEY",
		"AWS_SESSION_TOKEN",
		"AWS_PROFILE",
		"AWS_BEARER_TOKEN_BEDROCK",
		"AWS_SECURITY_TOKEN",
		"AWS_WEB_IDENTITY_TOKEN_FILE",
		"GOOGLE_API_KEY",
		"GEMINI_API_KEY",
		"GOOGLE_APPLICATION_CREDENTIALS",
		"GOOGLE_OAUTH_ACCESS_TOKEN",
		"COHERE_API_KEY",
		"MISTRAL_API_KEY",
		"DEEPSEEK_API_KEY",
		"XAI_API_KEY",
		"NEXUS_VISION_API_KEY",
		nexusWebSearchAPIKeyEnvName,
		"NEXUS_WEBFETCH_DOMAIN_CHECK_API_KEY",
		"NEXUS_WEBFETCH_SUMMARIZER_API_KEY",
		"NEXUS_CLIENT_CERT",
		"NEXUS_CLIENT_KEY",
		"NEXUS_CLIENT_KEY_PASSPHRASE",
		"NODE_EXTRA_CA_CERTS",
		"OTEL_EXPORTER_OTLP_HEADERS",
		"OTEL_EXPORTER_OTLP_TRACES_HEADERS",
		"OTEL_EXPORTER_OTLP_METRICS_HEADERS",
		"OTEL_EXPORTER_OTLP_LOGS_HEADERS",
		"SSH_AUTH_SOCK",
		"GIT_SSH_COMMAND",
		"GIT_SSH_VARIANT",
		"CONNECTOR_GITHUB_CLIENT_SECRET",
		"CONNECTOR_GOOGLE_CLIENT_SECRET",
		"CONNECTOR_LINKEDIN_CLIENT_SECRET",
		"CONNECTOR_TWITTER_CLIENT_SECRET",
		"CONNECTOR_INSTAGRAM_CLIENT_SECRET",
		"CONNECTOR_SHOPIFY_CLIENT_SECRET",
	}
}

// managedUserUnsetEnvKeys 列出宿主隔离模式下默认必须移除、仅在当前平台/runtime
// 显式授权时重新注入的环境变量键。finalizeUnsetEnvKeys 会自动跳过最终 activeEnv 中
// 实际写入的键，从而确保未使用的跨平台目录键、衍生目录键与宿主内部元数据键全部从子进程移除。
func managedUserUnsetEnvKeys() []string {
	return []string{
		appfs.NexusStateRootEnvName,
		nexusAppRootEnvName,
		databaseDriverEnvName,
		databaseURLEnvName,
		connectorCredentialsKeyEnvName,
		connectorCredentialsKeyFileEnvName,
		nexusDesktopSessionTokenEnvName,
		nexusNXSCommandPathEnvName,
		nexusClaudeCommandPathEnvName,
		nexusNXSRuntimeCacheDirEnvName,
		nexusMemoryDirEnvName,
		nexusEnableRemoteMemoryEnvName,
		nexusRemoteMemoryDirEnvName,
		nexusAPIProviderEnvName,
		"NEXUS_MODEL_PROVIDER",
		"NEXUS_MODEL",
		nexusOpenAIProtocolEnvName,
		nexusRuntimeUserIDEnvName,
		NexusRuntimeProviderEnvName,
		nexusRuntimeScopeModeEnvName,
		claudeConfigDirEnvName,
		"HOME",
		"HOMEDRIVE",
		"HOMEPATH",
		"TMPDIR",
		"USERPROFILE",
		"APPDATA",
		"LOCALAPPDATA",
		"TEMP",
		"TMP",
		"XDG_CONFIG_HOME",
		"XDG_CACHE_HOME",
		"XDG_DATA_HOME",
		"XDG_STATE_HOME",
		nexusctlUserIDEnvName,
		nexusctlCommandPathEnvName,
		nexuscfgCommandPathEnvName,
		protocol.NexusConfigBrokerURLEnvName,
		protocol.NexusConfigCapabilityTokenEnvName,
		legacyNexusCommandPathEnvName,
		nexusctlWorkspacePathEnvName,
	}
}

// managedUserRuntimeEnv 注入当前平台与 runtime 必需的最小 owner 目录边界。
// Windows 同时保留 HOME=homeRoot（并经 Options.UnsetEnv 移除 HOMEDRIVE/HOMEPATH），
// 防止 Git for Windows / MSYS 工具在缺失 HOME 时回落到宿主用户的 .gitconfig。
// 其余跨平台目录（如 Unix 上的 USERPROFILE/TEMP、nxs 上的 CLAUDE_CONFIG_DIR）与可由
// HOME/CWD 推导的目录键（XDG_*、WORKSPACE_PATH、NEXUS_MEMORY_DIR、CACHE_FILE_DIR、LOG_PATH）
// 统一经 managedUserUnsetEnvKeys + Options.UnsetEnv 移除，防止宿主环境透传。
func managedUserRuntimeEnv(
	ownerUserID string,
	runtimeKind string,
) map[string]string {
	return managedUserRuntimeEnvForPlatform(ownerUserID, runtimeKind, runtime.GOOS)
}

func managedUserRuntimeEnvForPlatform(
	ownerUserID string,
	runtimeKind string,
	platform string,
) map[string]string {
	runtimeRoot := appfs.UserRuntimeRoot(ownerUserID)
	homeRoot := filepath.Join(runtimeRoot, "home")
	tmpRoot := filepath.Join(runtimeRoot, "tmp")
	env := map[string]string{
		nexusConfigDirEnvName: runtimeRoot,
		"HOME":                homeRoot,
	}
	if !runtimeProfileForKind(runtimeKind).isNXS() {
		env[claudeConfigDirEnvName] = runtimeRoot
	}
	if platform == "windows" {
		env["USERPROFILE"] = homeRoot
		env["APPDATA"] = filepath.Join(homeRoot, "AppData", "Roaming")
		env["LOCALAPPDATA"] = filepath.Join(homeRoot, "AppData", "Local")
		env["TEMP"] = tmpRoot
		env["TMP"] = tmpRoot
		return env
	}
	env["TMPDIR"] = tmpRoot
	return env
}

func workspaceRuntimeEnv(workspacePath string, includeNexusctl bool) map[string]string {
	trimmedWorkspacePath := strings.TrimSpace(workspacePath)
	if trimmedWorkspacePath == "" {
		return nil
	}
	binDir := appfs.RuntimeCLIBinDir()
	configurationCommandPath := strings.TrimSpace(os.Getenv(nexuscfgCommandPathEnvName))
	if configurationCommandPath == "" {
		configurationCommandPath = runtimeCLIShimPath(binDir, "nexuscfg")
	}
	env := map[string]string{
		nexuscfgCommandPathEnvName: configurationCommandPath,
	}
	if !includeNexusctl {
		return env
	}
	commandPath := strings.TrimSpace(os.Getenv(nexusctlCommandPathEnvName))
	if commandPath == "" {
		commandPath = runtimeCLIShimPath(binDir, "nexusctl")
	}
	env[nexusctlCommandPathEnvName] = commandPath
	env[nexusctlWorkspacePathEnvName] = trimmedWorkspacePath
	currentPath := strings.TrimSpace(os.Getenv("PATH"))
	if currentPath == "" {
		env["PATH"] = binDir
	} else {
		env["PATH"] = binDir + string(os.PathListSeparator) + currentPath
	}
	return env
}

func runtimeCLIShimPath(binDir string, name string) string {
	fileName := name
	if runtime.GOOS == "windows" {
		fileName = name + ".cmd"
	}
	return filepath.Join(binDir, fileName)
}

func mergeRuntimeEnv(
	base map[string]string,
	extra map[string]string,
) map[string]string {
	if len(base) == 0 && len(extra) == 0 {
		return nil
	}
	result := make(map[string]string, len(base)+len(extra))
	maps.Copy(result, base)
	maps.Copy(result, extra)
	return result
}

func setNonEmptyEnv(env map[string]string, key string, value string) {
	if trimmed := strings.TrimSpace(value); trimmed != "" {
		env[key] = trimmed
	}
}

func boolPtr(value bool) *bool {
	return &value
}

func parseOptionalEnvBool(raw string) *bool {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "1", "true", "yes", "on":
		return boolPtr(true)
	case "0", "false", "no", "off":
		return boolPtr(false)
	default:
		return nil
	}
}

func addUnsetEnvKeys(unset map[string]struct{}, keys ...string) {
	for _, key := range keys {
		if trimmed := strings.TrimSpace(key); trimmed != "" {
			unset[trimmed] = struct{}{}
		}
	}
}

func removeUnsetKeysFromEnv(env map[string]string, unset map[string]struct{}) {
	for key := range unset {
		delete(env, key)
	}
}

func finalizeUnsetEnvKeys(unset map[string]struct{}, activeEnv map[string]string) []string {
	if len(unset) == 0 {
		return nil
	}
	result := make([]string, 0, len(unset))
	for key := range unset {
		if _, active := activeEnv[key]; active {
			continue
		}
		result = append(result, key)
	}
	if len(result) == 0 {
		return nil
	}
	slices.Sort(result)
	return result
}

// validateConfigurationEnvironment keeps the round-scoped nexuscfg
// capability as a two-variable typed contract.  ConfigurationEnv is supplied
// by an internal host builder today, but accepting arbitrary keys here would
// let a future caller smuggle PATH/HOME, provider credentials, or runtime
// isolation switches into the child after managedUserRuntimeEnv has fixed the
// owner boundary.  Unknown keys therefore fail closed before any process can
// be started.
func validateConfigurationEnvironment(environment map[string]string) error {
	for key := range environment {
		switch strings.TrimSpace(key) {
		case protocol.NexusConfigBrokerURLEnvName, protocol.NexusConfigCapabilityTokenEnvName:
		default:
			return fmt.Errorf("nexuscfg runtime capability contains unsupported environment key %q", key)
		}
	}
	return nil
}
