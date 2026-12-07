// INPUT: Agent runtime、主/后台模型、权限/工具/Skill、round capability、内建 MCP 与持久化 MCP 配置。
// OUTPUT: 经统一校验、固定宿主 Provider 所有权、后台模型投影、有限图片消息预算与 MCP 名称隔离后的 SDK client options。
// POS: Agent 数据库配置进入 DM/Room runtime 前的统一启动选项装配边界。
package clientopts

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"os"
	"runtime"
	"slices"
	"strings"

	sdkagent "github.com/nexus-research-lab/nexus-agent-sdk-bridge/agent"
	agentclient "github.com/nexus-research-lab/nexus-agent-sdk-bridge/client"
	sdkmcp "github.com/nexus-research-lab/nexus-agent-sdk-bridge/mcp"
	sdkpermission "github.com/nexus-research-lab/nexus-agent-sdk-bridge/permission"
	"github.com/nexus-research-lab/nexus/internal/infra/appfs"
	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	"github.com/nexus-research-lab/nexus/internal/infra/textutil"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	runtimepermission "github.com/nexus-research-lab/nexus/internal/runtime/permission"
	"github.com/nexus-research-lab/nexus/internal/runtime/workspaceisolation"
)

var agentSessionDeniedTools = []string{
	"EnterPlanMode",
	"ScheduleWakeup",
	"CronCreate",
	"CronList",
	"CronDelete",
}

// A CUA screenshot can contain 16 MiB of PNG data. Reserve bounded room for
// its Base64 encoding and observation metadata in one runtime JSON message.
const runtimeMaxMessageBytes = 32 * 1024 * 1024

// claudeSessionAvailableTools 与 Nexus 当前 nxs 会话的默认模型可见工具保持一致。
var claudeSessionAvailableTools = []string{
	"Agent",
	"AskUserQuestion",
	"Bash",
	"Edit",
	"ExitPlanMode",
	"Read",
	"Skill",
	"TaskCreate",
	"TaskGet",
	"TaskList",
	"TaskOutput",
	"TaskStop",
	"TaskUpdate",
	"WebFetch",
	"WebSearch",
	"Write",
}

// RuntimeConfigResolver 负责解析 Agent 运行时环境。
type RuntimeConfigResolver interface {
	ResolveRuntimeConfig(context.Context, string, string) (*RuntimeConfig, error)
}

// RuntimeConfigForRuntimeResolver 可按 Agent runtime 类型解析 Provider 配置。
type RuntimeConfigForRuntimeResolver interface {
	ResolveRuntimeConfigForRuntime(context.Context, string, string, string) (*RuntimeConfig, error)
}

// AgentClientOptionsInput 表示构造 SDK options 所需的统一输入。
type AgentClientOptionsInput struct {
	WorkspacePath string
	OwnerUserID   string
	// DesktopSandboxEnabled 由宿主按用户偏好（默认关闭）与桌面模式共同决定；
	// 仅在 AppMode=desktop 时生效，进程环境变量不能单独打开或关闭它。
	DesktopSandboxEnabled bool
	AppMode               string
	// IsMainAgent 表示当前 runtime 是否属于 Nexus 主智能体。
	// 只有该宿主事实可启用 owner-scoped nexusctl；nexuscfg 由独立 round capability 授权。
	IsMainAgent        bool
	RuntimeKind        string
	Provider           string
	Model              string
	BackgroundProvider string
	BackgroundModel    string
	VisionProvider     string
	VisionModel        string
	PermissionMode     sdkpermission.Mode
	PermissionHandler  sdkpermission.Handler
	AllowedTools       []string
	DisallowedTools    []string
	// SkillIDs 是宿主保存的 Skill 引用，进入 SDK 前投影为当前 runtime 的 Skill 名称白名单。
	SkillIDs []string
	// DisabledSkillIDs 是当前 Agent 明确停用或未绑定的 Skill 名称。
	//
	// 项目级 Skill 允许动态发现，不能仅靠启动时白名单表达显式停用状态。
	DisabledSkillIDs []string
	// SkillDirectories 是宿主授予 runtime 的平台与用户级资源根，不随 Agent workspace 变化。
	SkillDirectories []string
	// AdditionalDirectories 是用户为当前 Session 显式挂载的本机工作目录。
	AdditionalDirectories []string
	// SessionWorkspace 是宿主为当前会话解析的运行环境覆盖；nil 时使用 Agent workspace。
	// 覆盖 cwd 的会话只能跑在 nxs 上：其他 runtime 按 cwd 存 transcript，宿主无法稳定恢复。
	SessionWorkspace *SessionWorkspace
	// SessionDataDir 是 nxs 会话文件的固定数据目录（绝对路径），与 cwd 无关；其他 runtime 忽略。
	// 只在 cwd 被覆盖时下发：cwd 就是 Agent workspace 时默认目录与它相同，不必要求 runtime 新能力。
	SessionDataDir string
	// MaintenanceTranscriptDir 是宿主为一次性后台记忆整理准备的隔离输入目录（绝对路径）：
	// 设置时总是作为 nxs 会话目录下发并只读授予，覆盖 SessionDataDir，使整理只看到宿主放进去的会话。
	MaintenanceTranscriptDir string
	SettingSources           []string
	// BaseSystemPrompt 只替换 nxs 内置的静态底座提示词，保留记忆、环境等动态段；其他 runtime 忽略。
	BaseSystemPrompt          string
	AppendSystemPrompt        string
	AppendSystemPromptStatic  string
	AppendSystemPromptDynamic string
	ResumeSessionID           string
	MaxThinkingTokens         *int
	// Effort 是 Session 覆盖的思考强度；空值不下发，由 runtime 按模型默认。
	Effort          string
	MaxTurns        *int
	MCPServers      map[string]sdkmcp.ServerConfig
	AgentMCPServers map[string]any
	ExtraEnv        map[string]string
	// WorkspaceInstructionFiles 是交给 nxs 指令加载的工作区文件名（项目根相对、单段）。
	// 其他 runtime 不认识这一约定，退回用 WorkspaceInstructionPrompt 逐轮拼进附加提示词。
	WorkspaceInstructionFiles  []string
	WorkspaceInstructionPrompt func() (string, error)
	// ConfigurationEnv 只接受宿主按当前 runtime round 签发的 nexuscfg broker capability。
	ConfigurationEnv           map[string]string
	AgentSDKDiagnosticsEnabled bool
	// LongLivedSession 标出主智能体的常驻会话（主窗口、项目协调者、线程）：轮次之间常隔几分钟到几十分钟
	// （等线程回报、等用户回来），在 Anthropic 官方端点上写 1 小时提示缓存。
	LongLivedSession     bool
	AutoMemoryDisabled   bool
	AutoDreamDisabled    bool
	ToolSearchEnabled    bool
	WebSearch            WebSearchConfig
	RuntimeIsolationMode string
	RuntimeLauncherPath  string
	// DesktopSandboxNetworkAdmission is a host-prepared exact-domain grant.
	// A nil value means deny all sandbox network destinations. User/task
	// settings must not manufacture this grant; changing it requires runtime
	// replacement so pending connections cannot outlive the approval epoch.
	DesktopSandboxNetworkAdmission *DesktopSandboxNetworkAdmission
}

// BuildAgentClientOptions 构建统一的 SDK client options。
func BuildAgentClientOptions(
	ctx context.Context,
	resolver RuntimeConfigResolver,
	input AgentClientOptionsInput,
) (agentclient.Options, error) {
	options, _, err := BuildAgentClientOptionsWithConfig(ctx, resolver, input)
	return options, err
}

// BuildAgentClientOptionsWithConfig 构建 SDK options，并返回同一次解析得到的模型配置。
// 调用方需要模型窗口等宿主侧元数据时应使用此入口，避免重复解析 Provider。
func BuildAgentClientOptionsWithConfig(
	ctx context.Context,
	resolver RuntimeConfigResolver,
	input AgentClientOptionsInput,
) (agentclient.Options, *RuntimeConfig, error) {
	ownerUserID := strings.TrimSpace(input.OwnerUserID)
	if contextOwner, ok := authctx.CurrentUserID(ctx); ok &&
		ownerUserID != "" && ownerUserID != contextOwner {
		return agentclient.Options{}, nil, errors.New("runtime owner 与认证上下文不一致")
	}
	if ownerUserID == "" {
		// 老的后台调用方可能只把 owner 放在认证上下文里；统一解析后，
		// 配置目录、环境变量和 workspace policy 必须使用同一个 owner。
		ownerUserID = authctx.OwnerUserID(ctx)
	}
	mcpServers, err := MergeAgentMCPServers(input.MCPServers, input.AgentMCPServers)
	if err != nil {
		return agentclient.Options{}, nil, err
	}
	if err := validateConfigurationEnvironment(input.ConfigurationEnv); err != nil {
		return agentclient.Options{}, nil, err
	}
	if err := input.SessionWorkspace.validate(); err != nil {
		return agentclient.Options{}, nil, err
	}
	effectiveRuntimeKind := resolveRuntimeKind(input.RuntimeKind, os.Getenv)
	if err := RejectDesktopSandboxRemoteMCPWithNetworkAdmission(
		input.AgentMCPServers,
		effectiveRuntimeKind,
		input.AppMode,
		input.DesktopSandboxEnabled,
		input.PermissionMode,
		input.DesktopSandboxNetworkAdmission,
	); err != nil {
		return agentclient.Options{}, nil, err
	}
	if err := RejectDesktopSandboxTypedMCPServersWithNetworkAdmission(
		mcpServers,
		effectiveRuntimeKind,
		input.AppMode,
		input.DesktopSandboxEnabled,
		input.PermissionMode,
		input.DesktopSandboxNetworkAdmission,
	); err != nil {
		return agentclient.Options{}, nil, err
	}
	runtimeConfig, err := resolveRuntimeConfig(ctx, resolver, input.Provider, input.Model, effectiveRuntimeKind)
	if err != nil {
		return agentclient.Options{}, nil, err
	}
	isNXS := runtimeProfileForKind(effectiveRuntimeKind).isNXS()
	if input.SessionWorkspace != nil && !isNXS {
		return agentclient.Options{}, nil, ErrSessionWorkspaceRequiresNXS
	}
	backgroundModel := resolveBackgroundModel(
		ctx,
		resolver,
		input,
		runtimeConfig,
		effectiveRuntimeKind,
	)
	visionConfig, visionErr := resolveVisionRuntimeConfig(ctx, resolver, input, effectiveRuntimeKind)
	if visionErr != nil && ctx.Err() != nil {
		return agentclient.Options{}, nil, ctx.Err()
	}

	// 保持 EnvInheritDefault（对齐 Claude Agent SDK，保留用户开发工具链变量），
	// 通过 Options.UnsetEnv 真正删除敏感/隔离键，并先从 ExtraEnv 剔除受控键，
	// 随后按宿主权威顺序投影路径、Provider/Vision/WebSearch 凭据与 round capability。
	runtimeEnv := maps.Clone(input.ExtraEnv)
	if runtimeEnv == nil {
		runtimeEnv = map[string]string{}
	}
	unsetKeys := make(map[string]struct{}, 140)
	addUnsetEnvKeys(unsetKeys, scrubbedInheritedRuntimeEnvKeys()...)
	addUnsetEnvKeys(unsetKeys, managedUserUnsetEnvKeys()...)
	if isNXS {
		addUnsetEnvKeys(unsetKeys, visionRuntimeEnvKeys...)
		addUnsetEnvKeys(unsetKeys, nxsRuntimeConfigEnvKeys()...)
		addUnsetEnvKeys(unsetKeys, nexusWebSearchAPIKeyEnvName)
	}
	removeUnsetKeysFromEnv(runtimeEnv, unsetKeys)

	runtimeEnv = mergeRuntimeEnv(runtimeEnv, defaultRuntimeEnv(effectiveRuntimeKind))
	runtimeEnv = mergeRuntimeEnv(runtimeEnv, diagnosticsRuntimeEnv(effectiveRuntimeKind, input.AgentSDKDiagnosticsEnabled))
	if !isNXS && backgroundModel != "" {
		runtimeEnv[anthropicSmallFastModelEnvName] = backgroundModel
	}
	// 身份与作用域是宿主授权事实，不能交给调用方的 ExtraEnv 覆盖。
	// nexusctl 仍只对主智能体开放，nexuscfg 则只有拿到宿主 round capability 的 runtime 才恢复命令入口。
	runtimeEnv = mergeRuntimeEnv(runtimeEnv, buildScopedRuntimeEnv(ctx, ownerUserID, input.IsMainAgent))
	runtimeEnv = mergeRuntimeEnv(
		runtimeEnv,
		managedUserRuntimeEnv(ownerUserID, effectiveRuntimeKind),
	)
	if input.IsMainAgent || len(input.ConfigurationEnv) > 0 {
		runtimeEnv = mergeRuntimeEnv(
			runtimeEnv,
			workspaceRuntimeEnv(input.WorkspacePath, input.IsMainAgent),
		)
	}
	runtimeEnv = mergeRuntimeEnv(runtimeEnv, input.ConfigurationEnv)
	// 防止上层误把不完整 capability 当成可信环境。
	if len(input.ConfigurationEnv) > 0 &&
		(strings.TrimSpace(runtimeEnv[protocol.NexusConfigBrokerURLEnvName]) == "" ||
			strings.TrimSpace(runtimeEnv[protocol.NexusConfigCapabilityTokenEnvName]) == "") {
		return agentclient.Options{}, nil, errors.New("nexuscfg runtime capability 不完整")
	}
	// Provider, vision and WebSearch credentials are host-resolved inputs. They
	// are projected after ExtraEnv/ConfigurationEnv so task-scoped environment
	// values cannot reroute a request or borrow another owner's secret. This is
	// input ownership only; it does not claim OS process or handle isolation
	// from arbitrary descendants.
	runtimeEnv = mergeRuntimeEnv(runtimeEnv, runtimeEnvFromConfig(runtimeConfig, effectiveRuntimeKind))
	runtimeEnv = mergeRuntimeEnv(runtimeEnv, longLivedPromptCacheEnv(input, runtimeConfig, effectiveRuntimeKind))
	if isNXS {
		// 辅助视觉模型是可选能力：解析失败只降级为能力说明，不得阻断纯文本会话。
		runtimeEnv = mergeRuntimeEnv(runtimeEnv, visionRuntimeEnvFromConfig(visionConfig, visionErr))
		if input.WebSearch.apiKey != "" {
			runtimeEnv[nexusWebSearchAPIKeyEnvName] = input.WebSearch.apiKey
		}
		// Provider 所有权归宿主（同时阻断 settings 覆盖 memory root，使 nxs 始终从 CWD 推导长期记忆目录），
		// 调用方环境不能在装配末尾撤销。
		runtimeEnv = mergeRuntimeEnv(runtimeEnv, nxsHostManagedRuntimeEnv(effectiveRuntimeKind))
	} else {
		// Claude 仍内置 Cron，调用方不得通过 ExtraEnv 重新开启第二套调度器。
		runtimeEnv = mergeRuntimeEnv(runtimeEnv, hostManagedScheduleRuntimeEnv(effectiveRuntimeKind))
	}
	runtimeEnv = mergeRuntimeEnv(runtimeEnv, sessionWorkspaceRuntimeEnv(input.SessionWorkspace))
	unsetEnv := finalizeUnsetEnvKeys(unsetKeys, runtimeEnv)

	var structuredRuntimeConfig *agentclient.RuntimeConfig
	if isNXS {
		if backgroundModel == "" {
			backgroundModel = strings.TrimSpace(input.ExtraEnv[nexusBackgroundModelEnvName])
		}
		structuredRuntimeConfig = buildNXSRuntimeConfig(input, runtimeConfig, backgroundModel, os.Getenv)
	}

	permissionMode := runtimepermission.NormalizeRequestMode(input.PermissionMode)
	writeDirectories := input.writableRoots()
	additionalDirectories := appendDistinctStrings(input.readOnlyRoots(), writeDirectories...)
	appendSystemPrompt, err := withWorkspaceInstructionPrompt(
		input.runtimeLoadsWorkspaceInstructions(effectiveRuntimeKind),
		input.AppendSystemPrompt,
		input.WorkspaceInstructionPrompt,
	)
	if err != nil {
		return agentclient.Options{}, nil, err
	}
	options := agentclient.Options{
		MaxBufferSize:          runtimeMaxMessageBytes,
		CWD:                    input.runtimeCWD(),
		SettingSources:         slices.Clone(input.SettingSources),
		AdditionalDirectories:  additionalDirectories,
		IncludePartialMessages: true,
		Env:                    runtimeEnv,
		UnsetEnv:               unsetEnv,
		RuntimeConfig:          structuredRuntimeConfig,
		System: agentclient.SystemOptions{
			Base:          input.BaseSystemPrompt,
			Append:        appendSystemPrompt,
			AppendStatic:  input.AppendSystemPromptStatic,
			AppendDynamic: input.AppendSystemPromptDynamic,
		},
		Tools: agentclient.ToolOptions{
			Available: runtimeAvailableTools(effectiveRuntimeKind),
			Allow:     runtimePreauthorizedTools(input.AllowedTools),
			Deny:      appendDistinctStrings(input.DisallowedTools, agentSessionDeniedTools...),
		},
		Runtime: agentclient.RuntimeOptions{
			Kind:                            agentRuntimeKind(effectiveRuntimeKind),
			PermissionMode:                  permissionMode,
			AllowDangerouslySkipPermissions: true,
		},
		Callbacks: agentclient.CallbackOptions{
			PermissionHandler: input.PermissionHandler,
		},
	}
	// 对齐 CC SDK 的 agentProgressSummaries：后台子智能体运行期间每 30 秒 fork 一次生成进度摘要，
	// 子任务卡片据此显示它正在做什么。
	options = options.WithAgentProgressSummaries(true)
	if isNXS {
		options = options.WithAgents(map[string]sdkagent.Definition{"general-purpose": {
			Description: "在父智能体给定的任务边界内完成调研、实现或核查，向父智能体返回结果与证据。",
			Prompt:      "你是父智能体派生的子智能体。执行收到的具体任务，遵守其范围、写入限制和当前工具权限；不代表父智能体管理 Goal 或工作图责任，不递归派生。完成后返回简洁结论、证据或产物位置，以及尚未解决的问题。",
		}})
	}
	if effectiveRuntimeKind == runtimeKindClaude {
		// Claude 的项目级 Skill 会在会话期间动态发现；用 deny 规则隔离
		// 未绑定的全局 Skill，不能把启动时的白名单当成完整发现快照。
		options = options.WithAllSkills()
	} else if input.SkillIDs != nil {
		options = options.WithSkills(input.SkillIDs...)
	}
	if input.DisabledSkillIDs != nil {
		options = options.WithDisabledSkills(input.DisabledSkillIDs...)
	}
	if runtimeConfig != nil {
		options.Model = strings.TrimSpace(runtimeConfig.Model)
	}
	if strings.TrimSpace(input.ResumeSessionID) != "" {
		options.Session.ResumeID = strings.TrimSpace(input.ResumeSessionID)
	}
	if dataDir := input.sessionDataDir(isNXS); dataDir != "" {
		options.Session.Dir = dataDir
	}
	if input.MaxThinkingTokens != nil && *input.MaxThinkingTokens > 0 {
		options.Runtime.MaxThinkingTokens = *input.MaxThinkingTokens
	}
	if effort := strings.TrimSpace(input.Effort); effort != "" {
		options.Runtime.Effort = agentclient.EffortLevel(effort)
	}
	if input.MaxTurns != nil && *input.MaxTurns > 0 {
		options.Runtime.MaxTurns = *input.MaxTurns
	}
	if len(mcpServers) > 0 {
		options.MCP.Servers = cloneMCPServers(mcpServers)
	}
	options, err = workspaceisolation.Apply(
		ctx,
		options,
		workspaceisolation.Config{
			Mode:         workspaceisolation.Mode(input.RuntimeIsolationMode),
			LauncherPath: input.RuntimeLauncherPath,
		},
		workspaceisolation.Input{
			OwnerUserID: ownerUserID,
			IsMainAgent: input.IsMainAgent,
			RuntimeKind: effectiveRuntimeKind,
			CWD:         input.runtimeCWD(),
			ReadRoots:   additionalDirectories,
			WriteRoots:  writeDirectories,
			// 会话覆盖只授予工作目录与记忆目录写权限，不继承主智能体的 owner 根写入。
			ConfineWrites: input.SessionWorkspace != nil,
		},
	)
	if err != nil {
		return agentclient.Options{}, nil, fmt.Errorf("装配 runtime workspace isolation: %w", err)
	}
	options, err = applyDesktopSandbox(options, input)
	if err != nil {
		return agentclient.Options{}, nil, err
	}
	home, _ := os.UserHomeDir()
	options, err = applyDesktopHostPaths(options, input, runtime.GOOS, appfs.AppDir(), home)
	if err != nil {
		return agentclient.Options{}, nil, err
	}
	options, err = applyDesktopSandboxNetworkAdmission(options, input)
	if err != nil {
		return agentclient.Options{}, nil, err
	}
	if strings.EqualFold(strings.TrimSpace(input.AppMode), "desktop") &&
		input.DesktopSandboxEnabled && input.WebSearch.AllowPrivateNetwork {
		return agentclient.Options{}, nil, errors.New("desktop sandbox rejects WebSearch private-network access without a host network grant")
	}
	return options, runtimeConfig, nil
}

// resolveBackgroundModel 解析 owner 后台模型；工具摘要开关不在这里：nxs 与
// Claude Code 都只在显式设置 CLAUDE_CODE_EMIT_TOOL_USE_SUMMARIES 时生成，宿主不覆盖用户的选择。
// 后台模型缺失、解析失败或属于另一 Provider 时回退主模型，不能阻断 Agent 启动。
func resolveBackgroundModel(
	ctx context.Context,
	resolver RuntimeConfigResolver,
	input AgentClientOptionsInput,
	mainConfig *RuntimeConfig,
	runtimeKind string,
) string {
	mainProvider := strings.TrimSpace(input.Provider)
	mainModel := strings.TrimSpace(input.Model)
	mainAPIFormat := ""
	if mainConfig != nil {
		mainProvider = textutil.FirstNonEmpty(mainConfig.Provider, mainProvider)
		mainModel = textutil.FirstNonEmpty(mainConfig.Model, mainModel)
		mainAPIFormat = normalizedRuntimeAPIFormat(mainConfig.APIFormat)
	}
	selectedModel := mainModel
	backgroundProvider := input.BackgroundProvider
	backgroundModel := input.BackgroundModel
	if backgroundProvider != "" && backgroundModel != "" &&
		strings.EqualFold(backgroundProvider, mainProvider) {
		backgroundConfig, err := resolveRuntimeConfig(
			ctx,
			resolver,
			backgroundProvider,
			backgroundModel,
			runtimeKind,
		)
		switch {
		case err != nil:
			// Cosmetic progress falls back to the already validated main model.
		case backgroundConfig == nil:
			if resolver == nil {
				selectedModel = backgroundModel
			}
		case normalizedRuntimeAPIFormat(backgroundConfig.APIFormat) == mainAPIFormat:
			selectedModel = textutil.FirstNonEmpty(backgroundConfig.Model, backgroundModel)
		}
	}
	return selectedModel
}

func normalizedRuntimeAPIFormat(value string) string {
	value = strings.TrimSpace(value)
	if value == "" {
		return apiFormatAnthropicMessages
	}
	return value
}

// runtimePreauthorizedTools 默认授权网页检索；保留用户已有的工具及域名范围规则。
// 文件读取等基础能力由 runtime 自身判定，不能用无范围的 Read 授权绕过路径审批。
func runtimePreauthorizedTools(configured []string) []string {
	result := slices.Clone(configured)
	for _, tool := range []string{"WebFetch", "WebSearch"} {
		configuredTool := slices.ContainsFunc(configured, func(rule string) bool {
			rule = strings.TrimSpace(rule)
			return rule == tool || strings.HasPrefix(rule, tool+"(")
		})
		if !configuredTool {
			result = append(result, tool)
		}
	}
	return result
}

func runtimeAvailableTools(runtimeKind string) []string {
	if runtimeKind != runtimeKindClaude {
		return nil
	}
	return slices.Clone(claudeSessionAvailableTools)
}

func cloneMCPServers(
	current map[string]sdkmcp.ServerConfig,
) map[string]sdkmcp.ServerConfig {
	if len(current) == 0 {
		return nil
	}
	return maps.Clone(current)
}

// resolveVisionRuntimeConfig 只为 nxs 解析用户明确选择的辅助视觉模型。
func resolveVisionRuntimeConfig(
	ctx context.Context,
	resolver RuntimeConfigResolver,
	input AgentClientOptionsInput,
	runtimeKind string,
) (*RuntimeConfig, error) {
	if !runtimeProfileForKind(runtimeKind).isNXS() {
		return nil, nil
	}
	providerName := input.VisionProvider
	model := input.VisionModel
	if providerName == "" && model == "" {
		return nil, nil
	}
	if providerName == "" || model == "" {
		return nil, errors.New("视觉模型必须同时配置 provider 和 model")
	}
	config, err := resolveRuntimeConfig(ctx, resolver, providerName, model, runtimeKind)
	if err != nil {
		return nil, fmt.Errorf("解析视觉模型: %w", err)
	}
	if config == nil || !config.Vision {
		return nil, fmt.Errorf("视觉模型 %s/%s 未声明 vision 能力", providerName, model)
	}
	return config, nil
}

func agentRuntimeKind(runtimeKind string) agentclient.RuntimeKind {
	if runtimeProfileForKind(runtimeKind).isNXS() {
		return agentclient.RuntimeNXS
	}
	return agentclient.RuntimeClaude
}

func appendDistinctStrings(base []string, extra ...string) []string {
	result := make([]string, 0, len(base)+len(extra))
	seen := make(map[string]struct{}, len(base)+len(extra))
	for _, tool := range slices.Concat(base, extra) {
		normalized := strings.TrimSpace(tool)
		if normalized == "" {
			continue
		}
		if _, ok := seen[normalized]; ok {
			continue
		}
		seen[normalized] = struct{}{}
		result = append(result, normalized)
	}
	return result
}

func resolveRuntimeConfig(
	ctx context.Context,
	resolver RuntimeConfigResolver,
	provider string,
	model string,
	runtimeKind string,
) (*RuntimeConfig, error) {
	if resolver == nil {
		return nil, nil
	}
	runtimeConfig, err := resolveProviderRuntimeConfig(ctx, resolver, provider, model, runtimeKind)
	if err != nil {
		return nil, err
	}
	if runtimeConfig == nil {
		return nil, nil
	}
	apiFormat := strings.TrimSpace(runtimeConfig.APIFormat)
	if !runtimeSupportsAPIFormat(runtimeKind, apiFormat) {
		return nil, fmt.Errorf("api_format=%s 暂不可用于 %s Agent runtime", apiFormat, runtimeKind)
	}
	return runtimeConfig, nil
}

func resolveProviderRuntimeConfig(
	ctx context.Context,
	resolver RuntimeConfigResolver,
	provider string,
	model string,
	runtimeKind string,
) (*RuntimeConfig, error) {
	provider = strings.TrimSpace(provider)
	model = strings.TrimSpace(model)
	if runtimeResolver, ok := resolver.(RuntimeConfigForRuntimeResolver); ok {
		return runtimeResolver.ResolveRuntimeConfigForRuntime(ctx, provider, model, runtimeKind)
	}
	return resolver.ResolveRuntimeConfig(ctx, provider, model)
}

func runtimeSupportsAPIFormat(runtimeKind string, apiFormat string) bool {
	profile := resolveRuntimeProfile(runtimeKind, os.Getenv)
	return profile.supportsAPIFormat(apiFormat)
}
