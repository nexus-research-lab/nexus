// INPUT: Nexus Session 的宿主签发用途、runtime 覆盖与目录/隔离选项。
// OUTPUT: 跨 DM/runtime/session service 共用的规范化 option key、purpose 与读取投影。
// POS: Session 持久选项和短期业务 Session 身份的 protocol 真相源。
package protocol

import (
	"slices"
	"strings"
)

const (
	// OptionRuntimeKind 表示创建/续用 SDK session 时使用的 runtime 类型。
	OptionRuntimeKind = "runtime_kind"
	// OptionRuntimeProvider 表示创建/续用 SDK session 时使用的 provider key。
	OptionRuntimeProvider = "runtime_provider"
	// OptionRuntimeModel 表示创建/续用 SDK session 时使用的模型。
	OptionRuntimeModel = "runtime_model"
	// OptionRuntimeToolSurfaceFingerprint 表示当前 SDK session 首次采用的模型可见工具面。
	// 该脱敏指纹只用于判断旧物理 session 是否需要 fork，不是 provider cache key。
	OptionRuntimeToolSurfaceFingerprint = "runtime_tool_surface_fingerprint"
	// OptionRuntimeCWD 表示覆盖了 Agent 默认 workspace 的 SDK 运行工作目录（如项目工作目录）；
	// SDK transcript 按该目录的 slug 落盘，meta 与 overlay 仍保留在 Agent workspace。
	OptionRuntimeCWD = "runtime_cwd"
	// OptionRuntimeSegmentedTranscript 表示一次 Nexus Session 跨多个非复制 SDK transcript 续写。
	OptionRuntimeSegmentedTranscript = "runtime_segmented_transcript"
	// OptionRuntimeForkSourceSessionID 表示尚待首次用户输入物化的 fork source。
	OptionRuntimeForkSourceSessionID = "runtime_fork_source_session_id"
	// OptionRuntimeForkMessageID 表示尚待首次用户输入物化的 fork transcript 边界。
	OptionRuntimeForkMessageID = "runtime_fork_message_id"
	// OptionRuntimeForkAtTranscriptTail 表示 fork 边界已经是 source transcript 尾部，runtime 可直接复制完整 source。
	OptionRuntimeForkAtTranscriptTail = "runtime_fork_at_transcript_tail"
	// OptionRuntimeRetainedTranscriptSessionIDs 表示不进入读模型、但由该 Room Session 延迟回收的 transcript。
	OptionRuntimeRetainedTranscriptSessionIDs = "runtime_retained_transcript_session_ids"
	// OptionSessionProvider 表示当前 Nexus Session 显式覆盖的 provider。
	OptionSessionProvider = "session_provider"
	// OptionSessionModel 表示当前 Nexus Session 显式覆盖的模型。
	OptionSessionModel = "session_model"
	// OptionSessionEffort 表示当前 Nexus Session 显式覆盖的思考强度。
	OptionSessionEffort = "session_effort"
	// OptionSessionPermissionMode 表示当前 Nexus Session 显式覆盖的权限模式。
	OptionSessionPermissionMode = "session_permission_mode"
	// OptionSessionConnectorIDs 表示当前 Nexus Session 显式挂载的 Connector。
	OptionSessionConnectorIDs = "session_connector_ids"
	// OptionSessionAdditionalDirectories 表示桌面会话显式挂载的本机目录。
	OptionSessionAdditionalDirectories = "session_additional_directories"
	// OptionSessionHiddenFromDirectory 表示宿主创建、只由精确业务入口读取的短期 Session。
	OptionSessionHiddenFromDirectory = "session_hidden_from_directory"
	// OptionSessionPurpose 表示宿主签发的短期 Session 用途；普通用户输入不能改写。
	OptionSessionPurpose = "session_purpose"
	// OptionSessionDisplayAfterUnixMilli 让嵌入式 Session 只展示业务创建边界后的消息；不代表它继承了 transcript。
	OptionSessionDisplayAfterUnixMilli = "session_display_after_unix_milli"
)

const (
	SessionPurposeWorkGraphEditor       = "workgraph_editor"
	SessionPurposeWorkGraphDistillation = "workgraph_distillation"
	// SessionPurposeProjectCoordinator 标出主智能体在 Project 语境里的协调者对话，它不进普通目录。
	SessionPurposeProjectCoordinator = "project_coordinator"
	// SessionPurposeProjectThread 标出项目里的线程对话，同样只经 Project 入口出现。
	SessionPurposeProjectThread = "project_thread"
	// SessionPurposeMainThread 标出主窗口开的后台线程对话，只经主窗口任务面板出现。
	SessionPurposeMainThread = "main_thread"
)

// ScopedSessionRuntimePolicy 是宿主为精确业务 Session 签发的系统提示与完整工具覆盖。
type ScopedSessionRuntimePolicy struct {
	SystemPrompt      string
	ToolPolicy        RuntimeToolPolicy
	AllowedSkillNames []string
	DisableSkills     bool
	DisableConnectors bool
}

// SessionIsHiddenFromDirectory 判断 Session 是否只属于精确业务入口。
func SessionIsHiddenFromDirectory(session Session) bool {
	hidden, _ := session.Options[OptionSessionHiddenFromDirectory].(bool)
	return hidden
}

// SessionPurpose 返回宿主签发的 Session 用途。
func SessionPurpose(session Session) string {
	purpose, _ := session.Options[OptionSessionPurpose].(string)
	return strings.TrimSpace(purpose)
}

// SessionTranscriptWorkspace 返回该 Session 的 SDK transcript 对应的工作目录：
// 项目对话等覆盖了运行 cwd 时返回 runtime_cwd，其余返回 Agent workspacePath。
func SessionTranscriptWorkspace(workspacePath string, session Session) string {
	if cwd, _ := session.Options[OptionRuntimeCWD].(string); cwd != "" {
		if trimmed := strings.TrimSpace(cwd); trimmed != "" {
			return trimmed
		}
	}
	return strings.TrimSpace(workspacePath)
}

// SessionRuntimeSettings 表示当前 Nexus Session 的运行时覆盖。
//
// Provider 与 Model 必须同时为空或同时有值；空值表示继续继承 Agent / 用户默认值。
// Effort 为空表示交给 runtime 按模型默认；它与模型同归目标 Agent Session。
// Room 中模型归目标 Agent Session，权限由服务端同步到同一 Conversation 的全部主 Session。
type SessionRuntimeSettings struct {
	Provider       string `json:"provider"`
	Model          string `json:"model"`
	Effort         string `json:"effort"`
	PermissionMode string `json:"permission_mode"`
	// ConnectorIDs 为 nil 时继承 Agent 默认值；空数组表示当前 Session 显式不挂载。
	ConnectorIDs *[]string `json:"connector_ids"`
}

// SessionEffortLevels 是宿主接受的思考强度全集，按强度从低到高排列；
// 具体模型只开放其中一部分，由 Provider 模型目录投影。
var SessionEffortLevels = []string{"low", "medium", "high", "xhigh", "max"}

// IsSessionEffortLevel 判断思考强度是否属于宿主协议全集。
func IsSessionEffortLevel(value string) bool {
	return slices.Contains(SessionEffortLevels, value)
}

// SessionConnectorSelection 是 Session Connector 覆盖的可比较快照。
// Inherit 区分“继承 Agent 默认值”和“显式选择空集合”。
type SessionConnectorSelection struct {
	Inherit      bool
	ConnectorIDs []string
}

// SessionConnectorSelectionFromOptions 生成顺序无关、去重的 Connector 选择快照。
func SessionConnectorSelectionFromOptions(options map[string]any) SessionConnectorSelection {
	settings := SessionRuntimeSettingsFromOptions(options)
	if settings.ConnectorIDs == nil {
		return SessionConnectorSelection{Inherit: true}
	}
	seen := make(map[string]struct{}, len(*settings.ConnectorIDs))
	connectorIDs := make([]string, 0, len(*settings.ConnectorIDs))
	for _, connectorID := range *settings.ConnectorIDs {
		connectorID = strings.TrimSpace(connectorID)
		if connectorID == "" {
			continue
		}
		if _, exists := seen[connectorID]; exists {
			continue
		}
		seen[connectorID] = struct{}{}
		connectorIDs = append(connectorIDs, connectorID)
	}
	slices.Sort(connectorIDs)
	return SessionConnectorSelection{ConnectorIDs: connectorIDs}
}

// Equal 把 Connector 集合作为无序选择比较，同时保留继承语义。
func (s SessionConnectorSelection) Equal(other SessionConnectorSelection) bool {
	return s.Inherit == other.Inherit && slices.Equal(s.ConnectorIDs, other.ConnectorIDs)
}

// SessionLocalDirectories 表示当前 Session 额外挂载的本机目录。
type SessionLocalDirectories struct {
	Directories []string `json:"directories"`
}

// SessionRuntimeSettingsFromOptions 从 Session options 读取规范化覆盖。
func SessionRuntimeSettingsFromOptions(options map[string]any) SessionRuntimeSettings {
	if len(options) == 0 {
		return SessionRuntimeSettings{}
	}
	settings := SessionRuntimeSettings{
		Provider:       sessionOptionString(options[OptionSessionProvider]),
		Model:          sessionOptionString(options[OptionSessionModel]),
		Effort:         sessionOptionString(options[OptionSessionEffort]),
		PermissionMode: sessionOptionString(options[OptionSessionPermissionMode]),
	}
	if raw, exists := options[OptionSessionConnectorIDs]; exists {
		values := sessionOptionStringSlice(raw)
		settings.ConnectorIDs = &values
	}
	return settings
}

// WithSessionRuntimeSettings 返回应用覆盖后的 options 副本。
//
// 空覆盖会删除对应 key，避免把“继承默认值”误持久化为另一份默认配置。
func WithSessionRuntimeSettings(
	options map[string]any,
	settings SessionRuntimeSettings,
) map[string]any {
	result := make(map[string]any, len(options)+4)
	for key, value := range options {
		result[key] = value
	}
	setSessionOption(result, OptionSessionProvider, settings.Provider)
	setSessionOption(result, OptionSessionModel, settings.Model)
	setSessionOption(result, OptionSessionEffort, settings.Effort)
	setSessionOption(result, OptionSessionPermissionMode, settings.PermissionMode)
	if settings.ConnectorIDs == nil {
		delete(result, OptionSessionConnectorIDs)
	} else {
		result[OptionSessionConnectorIDs] = slices.Clone(*settings.ConnectorIDs)
	}
	return result
}

// EffectiveSessionConnectorIDs 返回 Session 覆盖或 Agent 默认 Connector 列表。
func EffectiveSessionConnectorIDs(
	agentConnectorIDs []string,
	sessionOptions map[string]any,
) []string {
	settings := SessionRuntimeSettingsFromOptions(sessionOptions)
	if settings.ConnectorIDs != nil {
		return slices.Clone(*settings.ConnectorIDs)
	}
	return slices.Clone(agentConnectorIDs)
}

// SessionAdditionalDirectoriesFromOptions 从 Session options 读取附加目录。
func SessionAdditionalDirectoriesFromOptions(options map[string]any) []string {
	return sessionOptionStringSlice(options[OptionSessionAdditionalDirectories])
}

// WithSessionAdditionalDirectories 返回应用附加目录后的 options 副本。
func WithSessionAdditionalDirectories(
	options map[string]any,
	directories []string,
) map[string]any {
	result := make(map[string]any, len(options)+1)
	for key, value := range options {
		result[key] = value
	}
	normalized := sessionOptionStringSlice(directories)
	if len(normalized) == 0 {
		delete(result, OptionSessionAdditionalDirectories)
	} else {
		result[OptionSessionAdditionalDirectories] = normalized
	}
	return result
}

func setSessionOption(options map[string]any, key string, value string) {
	value = strings.TrimSpace(value)
	if value == "" {
		delete(options, key)
		return
	}
	options[key] = value
}

func sessionOptionString(value any) string {
	text, _ := value.(string)
	return strings.TrimSpace(text)
}

func sessionOptionStringSlice(value any) []string {
	var values []string
	switch typed := value.(type) {
	case []string:
		values = typed
	case []any:
		values = make([]string, 0, len(typed))
		for _, item := range typed {
			text, _ := item.(string)
			values = append(values, text)
		}
	}
	result := make([]string, 0, len(values))
	seen := make(map[string]struct{}, len(values))
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value == "" {
			continue
		}
		if _, exists := seen[value]; exists {
			continue
		}
		seen[value] = struct{}{}
		result = append(result, value)
	}
	return result
}
