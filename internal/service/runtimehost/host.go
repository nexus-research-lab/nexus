// INPUT: app 装配注入的 Provider、admission、队列信任、用量、额度、执行上下文与 MCP 工厂。
// OUTPUT: DM 与 Room realtime 共用的依赖与运行阶段。
// POS: 两个会话宿主的共享骨架；会话拓扑与公私域策略仍归各自宿主。
package runtimehost

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync/atomic"

	sdkmcp "github.com/nexus-research-lab/nexus-agent-sdk-bridge/mcp"
	sdkpermission "github.com/nexus-research-lab/nexus-agent-sdk-bridge/permission"
	"github.com/nexus-research-lab/nexus/internal/config"
	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	"github.com/nexus-research-lab/nexus/internal/infra/logx"
	nexusmcp "github.com/nexus-research-lab/nexus/internal/mcp"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	runtimectx "github.com/nexus-research-lab/nexus/internal/runtime"
	"github.com/nexus-research-lab/nexus/internal/runtime/clientopts"
	permissionctx "github.com/nexus-research-lab/nexus/internal/runtime/permission"
	agentsvc "github.com/nexus-research-lab/nexus/internal/service/agent"
	conversationsvc "github.com/nexus-research-lab/nexus/internal/service/conversation"
	orchestrationsvc "github.com/nexus-research-lab/nexus/internal/service/orchestration"
	orchestrationruntimehook "github.com/nexus-research-lab/nexus/internal/service/orchestration/runtimehook"
	providercfg "github.com/nexus-research-lab/nexus/internal/service/provider"
	slashcommandsvc "github.com/nexus-research-lab/nexus/internal/service/slashcommand"
	usagesvc "github.com/nexus-research-lab/nexus/internal/service/usage"
	queueadmissionstore "github.com/nexus-research-lab/nexus/internal/storage/queueadmission"
	workspacestore "github.com/nexus-research-lab/nexus/internal/storage/workspace"
)

// MCPServerBuilder 由 server app 注入，按当前会话上下文构造一组 MCP server。
// 用 string 形参避免会话宿主反向依赖 automation 子包，防止 import cycle。
type MCPServerBuilder func(
	ctx context.Context,
	agentValue *protocol.Agent,
	sessionKey string,
	roundID string,
	sourceContextType string,
	sourceContextID string,
	sourceContextLabel string,
	goalObjectiveRevision *atomic.Int64,
	permissionMode sdkpermission.Mode,
) map[string]sdkmcp.ServerConfig

// ConfigurationRuntimeEnvironmentBuilder 由宿主为当前 runtime round 签发 nexuscfg 环境。
type ConfigurationRuntimeEnvironmentBuilder func(
	context.Context,
	*protocol.Agent,
	string,
	string,
	string,
	string,
) (map[string]string, error)

// NexusMCPServerBuilder 为当前 physical round 构造唯一 Nexus 内建 MCP server。
type NexusMCPServerBuilder func(
	context.Context,
	nexusmcp.RoundContext,
) (map[string]sdkmcp.ServerConfig, error)

// RuntimeSlashExpander 把 Nexus 产品 Slash 或 owner 的命名 WorkGraph 沉淀展开为 runtime prompt。
type RuntimeSlashExpander interface {
	ExpandRuntimePrompt(context.Context, string, string) (string, error)
}

// QueueAdmissionStore 持久化可信队列受理与一次性领取。
type QueueAdmissionStore interface {
	Record(context.Context, queueadmissionstore.Admission) error
	Claim(context.Context, queueadmissionstore.Binding) (queueadmissionstore.Claim, bool, error)
	Release(context.Context, queueadmissionstore.Claim) error
	Consume(context.Context, queueadmissionstore.Claim) error
	Revoke(context.Context, queueadmissionstore.Binding) error
}

// UsageRecorder 持久化 token usage ledger。
type UsageRecorder interface {
	RecordMessageUsage(context.Context, usagesvc.RecordInput) error
}

// QuotaChecker 在新 runtime 请求前按 owner entitlement 校验额度。
type QuotaChecker interface {
	EnsureQuotaAvailable(context.Context, string) error
}

// ExecutionContextProvider 读取每轮权威 WorkGraph 上下文。
type ExecutionContextProvider interface {
	RuntimeContext(context.Context, orchestrationsvc.ActorContext) (string, error)
}

// Host 是 DM 与 Room realtime 共用的宿主依赖集合；两者的 Service 嵌入它。
type Host struct {
	Config     config.Config
	Agents     *agentsvc.Service
	Runtime    *runtimectx.Manager
	Permission *permissionctx.Context
	Files      *workspacestore.SessionFileStore
	History    *workspacestore.AgentHistoryStore
	InputQueue *workspacestore.InputQueueStore

	Providers               clientopts.RuntimeConfigResolver
	Preferences             RuntimePreferences
	Admission               clientopts.AgentRuntimeAdmissionResolver
	QueueTrust              QueueAdmissionStore
	Usage                   UsageRecorder
	Quota                   QuotaChecker
	ExecutionContext        ExecutionContextProvider
	SubagentAdmission       orchestrationruntimehook.Provider
	Logger                  *slog.Logger
	MCPServers              MCPServerBuilder
	ConfigurationRuntimeEnv ConfigurationRuntimeEnvironmentBuilder
	NexusMCP                NexusMCPServerBuilder
	RuntimeSlashExpander    RuntimeSlashExpander
	// Announcements 记录易变宿主事实已告知模型的快照，变化时才追加上下文。
	Announcements *ContextAnnouncements
	// RuntimeWakeGates 由 Service 指针持有，交接期间阻挡同会话的普通 round 抢跑。
	RuntimeWakeGates RuntimeWakeGates
}

// NewHost 创建会话宿主共用的基础依赖与 workspace 存储；其余依赖由 app 装配注入。
func NewHost(
	cfg config.Config,
	agentService *agentsvc.Service,
	runtimeManager *runtimectx.Manager,
	permission *permissionctx.Context,
) Host {
	return Host{
		Config:     cfg,
		Agents:     agentService,
		Runtime:    runtimeManager,
		Permission: permission,
		Files:      workspacestore.NewSessionFileStore(cfg.WorkspacePath),
		History:    workspacestore.NewAgentHistoryStore(cfg.WorkspacePath),
		InputQueue: workspacestore.NewInputQueueStore(cfg.WorkspacePath),
		Logger:     logx.NewDiscardLogger(),

		Announcements: &ContextAnnouncements{},
	}
}

// SetLogger 注入业务日志实例。
func (h *Host) SetLogger(logger *slog.Logger) {
	if logger == nil {
		h.Logger = logx.NewDiscardLogger()
		return
	}
	h.Logger = logger
}

// SetProviderResolver 注入 Provider 运行时解析器。
func (h *Host) SetProviderResolver(resolver clientopts.RuntimeConfigResolver) {
	h.Providers = resolver
}

// SetRuntimeAdmissionResolver 注入认证转场与动态强隔离 admission。
func (h *Host) SetRuntimeAdmissionResolver(resolver clientopts.AgentRuntimeAdmissionResolver) {
	h.Admission = resolver
}

// SetQueueAdmissionStore 注入可信队列受理存储。
func (h *Host) SetQueueAdmissionStore(store QueueAdmissionStore) {
	h.QueueTrust = store
}

// SetUsageRecorder 注入 token usage 持久化 ledger。
func (h *Host) SetUsageRecorder(recorder UsageRecorder) {
	h.Usage = recorder
}

// SetQuotaChecker 注入订阅额度检查器。
func (h *Host) SetQuotaChecker(checker QuotaChecker) {
	h.Quota = checker
}

// SetExecutionContextProvider 注入每轮权威 WorkGraph 上下文读取器。
func (h *Host) SetExecutionContextProvider(provider ExecutionContextProvider) {
	h.ExecutionContext = provider
}

// SetSubagentAdmissionProvider 注入 Agent tool 的权威 WorkGraph 准入与 Attempt lifecycle。
func (h *Host) SetSubagentAdmissionProvider(provider orchestrationruntimehook.Provider) {
	h.SubagentAdmission = provider
}

// SetMCPServerBuilder 注入按会话上下文构造 MCP server 的工厂。
func (h *Host) SetMCPServerBuilder(builder MCPServerBuilder) {
	h.MCPServers = builder
}

// SetConfigurationRuntimeEnvironmentBuilder 注入可信 nexuscfg capability 签发器。
func (h *Host) SetConfigurationRuntimeEnvironmentBuilder(builder ConfigurationRuntimeEnvironmentBuilder) {
	h.ConfigurationRuntimeEnv = builder
}

// SetNexusMCPServerBuilder 注入可信的 Nexus 内建 MCP server 工厂。
func (h *Host) SetNexusMCPServerBuilder(builder NexusMCPServerBuilder) {
	h.NexusMCP = builder
}

// SetRuntimeSlashExpander 注入 owner-scoped WorkGraph 沉淀 prompt 展开器。
func (h *Host) SetRuntimeSlashExpander(expander RuntimeSlashExpander) {
	h.RuntimeSlashExpander = expander
}

// LoggerFor 返回绑定请求上下文字段的业务日志。
func (h *Host) LoggerFor(ctx context.Context) *slog.Logger {
	return logx.Resolve(ctx, h.Logger)
}

// EnsureQuotaAvailable 在启动新 runtime 请求前校验当前 owner 额度；未装配时放行。
func (h *Host) EnsureQuotaAvailable(ctx context.Context) error {
	if h.Quota == nil {
		return nil
	}
	return h.Quota.EnsureQuotaAvailable(ctx, authctx.OwnerUserID(ctx))
}

// ExecutionContextualInputs 读取 actor 的权威 WorkGraph 上下文并投影为下一轮隐藏输入。
func (h *Host) ExecutionContextualInputs(
	ctx context.Context,
	actor orchestrationsvc.ActorContext,
) ([]runtimectx.ContextualInputBlock, error) {
	if h.ExecutionContext == nil {
		return nil, nil
	}
	content, err := h.ExecutionContext.RuntimeContext(ctx, actor)
	if err != nil {
		return nil, err
	}
	return runtimectx.ExecutionContextualInputs(content), nil
}

// ExecutionObserver 返回统一的 DM/Room 运行观察器。
func (h *Host) ExecutionObserver() orchestrationruntimehook.Observer {
	return orchestrationruntimehook.Observer{Provider: h.ExecutionContext, Logger: h.Logger}
}

// ExpandRuntimeSlashPrompt 展开产品 Slash 或 owner 命名 WorkGraph 的 runtime prompt。
func (h *Host) ExpandRuntimeSlashPrompt(ctx context.Context, content string) (string, error) {
	if h.RuntimeSlashExpander != nil {
		return h.RuntimeSlashExpander.ExpandRuntimePrompt(ctx, authctx.OwnerUserID(ctx), content)
	}
	return slashcommandsvc.ExpandProductPrompt(content), nil
}

type imagegenDefaultResolver interface {
	ResolveImageConfig(context.Context, string) (*providercfg.ImageConfig, error)
}

// RuntimeImagegenDefaultEnabled 判断 owner 默认生图配置是否可用。
func (h *Host) RuntimeImagegenDefaultEnabled(ctx context.Context) bool {
	resolver, ok := h.Providers.(imagegenDefaultResolver)
	if !ok || resolver == nil {
		return false
	}
	_, err := resolver.ResolveImageConfig(ctx, "")
	return err == nil
}

// WriteRuntimeUsage 以缓存与责任归因写入一条 runtime 用量。宿主维护的 Goal 归属始终计入
// goalBound（在 Goal mutation 权限授予前也成立，且不反向授予能力）；execution 与 lane
// 以本轮责任权限为准，权限状态不可用时退回宿主绑定的 execution。
func (h *Host) WriteRuntimeUsage(
	sessionKey string,
	input usagesvc.RecordInput,
	authorityState *runtimectx.ResponsibilityAuthorityState,
	hostGoalID string,
	hostExecutionID string,
) error {
	goalBound := strings.TrimSpace(hostGoalID) != ""
	executionBound := strings.TrimSpace(hostExecutionID) != ""
	lane := string(runtimectx.ResponsibilityLaneUnbound)
	if executionBound {
		lane = string(runtimectx.ResponsibilityLaneExecution)
	}
	if authorityState != nil {
		if authority, ok := authorityState.Load(); ok {
			goalBound = goalBound || strings.TrimSpace(authority.GoalID) != ""
			executionBound = strings.TrimSpace(authority.ExecutionID) != ""
			lane = string(authority.Lane)
		}
	}
	surface, observed := h.Runtime.CacheSurface(sessionKey)
	input.CacheAttribution = usagesvc.RuntimeCacheAttribution(surface.Input(), observed, goalBound, executionBound, lane)
	return h.Usage.RecordMessageUsage(context.Background(), input)
}

// RecordTrustedQueueAdmission 为已由宿主确认归属的用户队列条目持久化可信受理，
// 绑定发起请求的真人 principal；非用户来源或未装配信任存储时不记录。
func (h *Host) RecordTrustedQueueAdmission(
	ctx context.Context,
	location workspacestore.InputQueueLocation,
	item protocol.InputQueueItem,
) error {
	if h.QueueTrust == nil || item.Source != protocol.InputQueueSourceUser {
		return nil
	}
	binding, err := queueadmissionstore.NewBinding(location, item)
	if err != nil {
		return err
	}
	principal, ok := authctx.DirectHumanPrincipalBindingFromContext(ctx, binding.OwnerUserID)
	if !ok {
		return errors.New("trusted queue admission requires the authenticated owner principal")
	}
	return h.QueueTrust.Record(ctx, queueadmissionstore.Admission{
		Binding: binding,
		Principal: queueadmissionstore.PrincipalBinding{
			UserID:     principal.UserID,
			AuthMethod: principal.AuthMethod,
			SessionID:  principal.SessionID,
		},
	})
}

// WiringCheck 描述一条必需依赖的装配断言。
type WiringCheck struct {
	Name  string
	Wired bool
}

// RequireWiring 统一校验 Host 共享依赖及宿主特有依赖是否已装配。
func (h *Host) RequireWiring(serviceName string, extra ...WiringCheck) error {
	checks := []WiringCheck{
		{"agents", h.Agents != nil},
		{"runtime", h.Runtime != nil},
		{"permission", h.Permission != nil},
		{"providers", h.Providers != nil},
		{"admission", h.Admission != nil},
		{"preferences", h.Preferences != nil},
		{"queue admission store", h.QueueTrust != nil},
		{"usage recorder", h.Usage != nil},
		{"quota checker", h.Quota != nil},
		{"execution context provider", h.ExecutionContext != nil},
		{"subagent admission provider", h.SubagentAdmission != nil},
		{"MCP server builder", h.MCPServers != nil},
		{"configuration runtime environment builder", h.ConfigurationRuntimeEnv != nil},
		{"Nexus MCP server builder", h.NexusMCP != nil},
		{"runtime slash expander", h.RuntimeSlashExpander != nil},
	}
	checks = append(checks, extra...)
	var missing []string
	for _, check := range checks {
		if !check.Wired {
			missing = append(missing, check.Name)
		}
	}
	if len(missing) > 0 {
		return fmt.Errorf("%s missing dependencies: %s", serviceName, strings.Join(missing, ", "))
	}
	return nil
}

// ResolveAgentWorkspaceAttachment 解析并打开指定 Agent workspace 内的附件文件。
func (h *Host) ResolveAgentWorkspaceAttachment(
	ctx context.Context,
	attachment protocol.ChatAttachment,
) (conversationsvc.ResolvedAttachment, error) {
	agentValue, err := h.Agents.GetAgent(ctx, strings.TrimSpace(attachment.WorkspaceAgentID))
	if err != nil {
		return conversationsvc.ResolvedAttachment{}, err
	}
	return conversationsvc.OpenAgentWorkspaceAttachment(ctx, h.Config.WorkspacePath, *agentValue, attachment.WorkspacePath)
}

// ClaimTrustedQueueAdmission 为已确认归属的用户队列条目领取一次性可信配置受理。
func (h *Host) ClaimTrustedQueueAdmission(
	ctx context.Context,
	location workspacestore.InputQueueLocation,
	item protocol.InputQueueItem,
) (queueadmissionstore.Claim, bool, error) {
	if h.QueueTrust == nil || item.Source != protocol.InputQueueSourceUser {
		return queueadmissionstore.Claim{}, false, nil
	}
	binding, err := queueadmissionstore.NewBinding(location, item)
	if err != nil {
		return queueadmissionstore.Claim{}, false, err
	}
	return h.QueueTrust.Claim(ctx, binding)
}

// RevokeTrustedQueueAdmission 吊销用户队列条目的可信配置受理。
func (h *Host) RevokeTrustedQueueAdmission(
	ctx context.Context,
	location workspacestore.InputQueueLocation,
	item protocol.InputQueueItem,
) error {
	if h.QueueTrust == nil || item.Source != protocol.InputQueueSourceUser {
		return nil
	}
	binding, err := queueadmissionstore.NewBinding(location, item)
	if err != nil {
		return err
	}
	return h.QueueTrust.Revoke(ctx, binding)
}

// InputQueueItemByID 按 ID 查找队列条目。
func InputQueueItemByID(items []protocol.InputQueueItem, itemID string) (protocol.InputQueueItem, bool) {
	itemID = strings.TrimSpace(itemID)
	for _, item := range items {
		if strings.TrimSpace(item.ID) == itemID {
			return item, true
		}
	}
	return protocol.InputQueueItem{}, false
}

// InputQueueLocationAgentID 从队列位置对应的结构化 session key 中提取 AgentID。
func InputQueueLocationAgentID(location workspacestore.InputQueueLocation) string {
	return protocol.ParseSessionKey(location.SessionKey).AgentID
}

// ValidateInputQueueEnqueue 校验队列入队请求的内容与幂等键。
func ValidateInputQueueEnqueue(content string, attachments []protocol.ChatAttachment, clientMessageID string) error {
	if !protocol.HasChatInput(content, attachments) {
		return errors.New("content is required")
	}
	if clientMessageID == "" {
		return errors.New("client_message_id is required")
	}
	return nil
}

// InFlightGuidanceError 返回已发出引导项被禁止变更时的统一中文提示。
func InFlightGuidanceError(action string) error {
	switch action {
	case "delete":
		return errors.New("该引导已发送给智能体，不能再删除")
	case "reorder":
		return errors.New("已发送给智能体的引导不能重排")
	default:
		return errors.New("该引导正在等待智能体确认，不能更改投递方式")
	}
}

// ContextWithQueueOwner 在 ctx 尚未携带 principal 时补齐队列归属 owner。
func ContextWithQueueOwner(ctx context.Context, ownerUserID string) context.Context {
	ownerUserID = strings.TrimSpace(ownerUserID)
	if ownerUserID == "" {
		return ctx
	}
	if _, ok := authctx.CurrentUserID(ctx); ok {
		return ctx
	}
	return authctx.WithPrincipal(ctx, &authctx.Principal{
		UserID: ownerUserID,
		Role:   authctx.RoleOwner,
	})
}

// ContextWithQueuedPrincipalBinding 为已通过可信队列 admission 校验的 dispatch ctx 绑定 principal。
func ContextWithQueuedPrincipalBinding(ctx context.Context, claim queueadmissionstore.Claim) context.Context {
	return authctx.WithQueuedHumanPrincipalBinding(ctx, authctx.QueuedHumanPrincipalBinding{
		UserID:     claim.Principal.UserID,
		AuthMethod: claim.Principal.AuthMethod,
		SessionID:  claim.Principal.SessionID,
	})
}

// SettleQueueTrustAdmission 按派发结果消费或释放已 claim 的可信队列 admission，并记录失败日志。
func (h *Host) SettleQueueTrustAdmission(
	ctx context.Context,
	scopeLabel string,
	sessionKey string,
	itemID string,
	claim queueadmissionstore.Claim,
	trusted bool,
	succeeded bool,
) {
	if !trusted || h == nil || h.QueueTrust == nil {
		return
	}
	if succeeded {
		if err := h.QueueTrust.Consume(ctx, claim); err != nil {
			h.LoggerFor(ctx).Error("收口 "+scopeLabel+" queue configuration admission 失败",
				"session_key", sessionKey, "item_id", itemID, "err", err)
		}
		return
	}
	if err := h.QueueTrust.Release(ctx, claim); err != nil {
		h.LoggerFor(ctx).Error("释放 "+scopeLabel+" queue configuration admission 失败",
			"session_key", sessionKey, "item_id", itemID, "err", err)
	}
}
