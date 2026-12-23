// INPUT: 可信 runtime round、Nexus 内建工具组、Goal/Execution/Automation/跟进/线程 services、可信 Subagent control 与 runtime permission context。
// OUTPUT: 单一 round-scoped nexus MCP server（主窗口与项目协调者另挂一级 start_thread / message_thread）、语义结果与 typed mutation receipt，并注入只读调用诊断。
// POS: Nexus 内建工具的唯一 server 装配点；身份、责任、preview、Plan Mode 与真人确认均由宿主固定。
package runtime

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/nexus-research-lab/nexus/internal/service/runtimehost"
	"log/slog"
	"slices"
	"strings"

	sdkmcp "github.com/nexus-research-lab/nexus-agent-sdk-bridge/mcp"
	sdkpermission "github.com/nexus-research-lab/nexus-agent-sdk-bridge/permission"
	appexecution "github.com/nexus-research-lab/nexus/internal/app/execution"
	appgoal "github.com/nexus-research-lab/nexus/internal/app/goal"
	automationdomain "github.com/nexus-research-lab/nexus/internal/automation/types"
	"github.com/nexus-research-lab/nexus/internal/config"
	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	nexusmcp "github.com/nexus-research-lab/nexus/internal/mcp"
	"github.com/nexus-research-lab/nexus/internal/mcp/command"
	computercommand "github.com/nexus-research-lab/nexus/internal/mcp/command/computer"
	executioncontract "github.com/nexus-research-lab/nexus/internal/mcp/command/execution/contract"
	executionoperation "github.com/nexus-research-lab/nexus/internal/mcp/command/execution/operation"
	followupcommand "github.com/nexus-research-lab/nexus/internal/mcp/command/followup"
	goalcontract "github.com/nexus-research-lab/nexus/internal/mcp/command/goal/contract"
	goaloperation "github.com/nexus-research-lab/nexus/internal/mcp/command/goal/operation"
	subagentcommand "github.com/nexus-research-lab/nexus/internal/mcp/command/subagent"
	threadcommand "github.com/nexus-research-lab/nexus/internal/mcp/command/thread"
	"github.com/nexus-research-lab/nexus/internal/mcp/sdktool"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	runtimectx "github.com/nexus-research-lab/nexus/internal/runtime"
	permissionctx "github.com/nexus-research-lab/nexus/internal/runtime/permission"
	automationsvc "github.com/nexus-research-lab/nexus/internal/service/automation"
	computerusesvc "github.com/nexus-research-lab/nexus/internal/service/computeruse"
)

const nexusMCPServerName = "nexus"

// ToolBuilder 为一个 physical round 构建某个内建能力的工具定义。
type ToolBuilder func(context.Context, nexusmcp.RoundContext) []sdktool.Tool

// CombineToolBuilders 合并同一 physical round 的内建工具。
func CombineToolBuilders(builders ...ToolBuilder) ToolBuilder {
	return func(ctx context.Context, round nexusmcp.RoundContext) []sdktool.Tool {
		var tools []sdktool.Tool
		for _, builder := range builders {
			if builder != nil {
				tools = append(tools, builder(ctx, round)...)
			}
		}
		return tools
	}
}

// NewServerBuilder 构建每个 round 唯一的 Nexus MCP server。
func NewServerBuilder(
	cfg config.Config,
	logger *slog.Logger,
	agents AgentResolver,
	automation *automationsvc.Service,
	goals goalcontract.Service,
	execution executioncontract.Service,
	permissions *permissionctx.Context,
	computerUse *computerusesvc.Service,
	followUps followupcommand.Service,
	threads threadcommand.Service,
	builtInTools ToolBuilder,
	workflowServices ...executioncontract.WorkflowService,
) func(context.Context, nexusmcp.RoundContext) (map[string]sdkmcp.ServerConfig, error) {
	return func(ctx context.Context, round nexusmcp.RoundContext) (map[string]sdkmcp.ServerConfig, error) {
		definitions := make([]sdktool.Tool, 0, 1)
		commandTool, actor, ok, err := buildNexusCommandMCPTool(
			ctx,
			cfg,
			logger,
			agents,
			automation,
			goals,
			execution,
			permissions,
			computerUse,
			followUps,
			threads,
			round,
			workflowServices...,
		)
		if err != nil {
			return nil, err
		}
		if ok {
			definitions = append(definitions, commandTool)
			definitions = append(definitions, buildThreadCoordinatorTools(ctx, threads, actor)...)
			definitions = append(definitions, buildDesktopAssistTools(computerUse, permissions, actor)...)
		}
		if builtInTools != nil && !isolatedWorkGraphMCPRound(round.SourceContextType) {
			definitions = append(definitions, builtInTools(ctx, round)...)
		}
		if len(definitions) == 0 {
			return nil, nil
		}
		server := newRoundScopedMCPServer(
			ctx,
			sdktool.NewSimpleSDKMCPServer(
				nexusMCPServerName,
				"1.0.0",
				definitions,
			),
		)
		return map[string]sdkmcp.ServerConfig{
			nexusMCPServerName: sdkmcp.SDKServerConfig{
				Name: nexusMCPServerName, Instance: server,
			},
		}, nil
	}
}

// roundScopedMCPServer 把宿主已核验的真人身份带回 bridge 发起的工具调用，
// 同时保留控制请求自身的取消信号。服务层仍会重新验证 Session、角色与 round lease。
type roundScopedMCPServer struct {
	server              sdkmcp.SDKMCPServer
	principal           *authctx.Principal
	humanEvidenceSource string
}

func newRoundScopedMCPServer(
	ctx context.Context,
	server sdkmcp.SDKMCPServer,
) sdkmcp.SDKMCPServer {
	scoped := &roundScopedMCPServer{
		server:    server,
		principal: clonePrincipal(authctx.PrincipalFromContext(ctx)),
	}
	if evidence, ok := authctx.InteractiveHumanEvidenceFromContext(ctx); ok {
		scoped.humanEvidenceSource = evidence.Source
	}
	return scoped
}

func (s *roundScopedMCPServer) HandleMessage(
	ctx context.Context,
	message map[string]any,
) (map[string]any, error) {
	if params, ok := message["params"].(map[string]any); ok {
		if meta, ok := params["_meta"].(map[string]any); ok {
			if id, ok := meta["claudecode/toolUseId"].(string); ok {
				ctx = subagentcommand.WithToolUseID(ctx, strings.TrimSpace(id))
			}
		}
	}
	ctx = authctx.WithPrincipal(ctx, clonePrincipal(s.principal))
	ctx = authctx.WithInteractiveHumanEvidence(ctx, s.humanEvidenceSource)
	return s.server.HandleMessage(ctx, message)
}

func clonePrincipal(principal *authctx.Principal) *authctx.Principal {
	if principal == nil {
		return nil
	}
	cloned := *principal
	if principal.SessionID != nil {
		sessionID := *principal.SessionID
		cloned.SessionID = &sessionID
	}
	return &cloned
}

func isolatedWorkGraphMCPRound(sourceContextType string) bool {
	sourceContextType = strings.TrimSuffix(strings.TrimSpace(sourceContextType), "_untrusted")
	switch sourceContextType {
	case protocol.SessionPurposeWorkGraphEditor, protocol.SessionPurposeWorkGraphDistillation:
		return true
	default:
		return false
	}
}

func buildNexusCommandMCPTool(
	ctx context.Context,
	cfg config.Config,
	logger *slog.Logger,
	agents AgentResolver,
	automation *automationsvc.Service,
	goals goalcontract.Service,
	execution executioncontract.Service,
	permissions *permissionctx.Context,
	computerUse *computerusesvc.Service,
	followUps followupcommand.Service,
	threads threadcommand.Service,
	round nexusmcp.RoundContext,
	workflowServices ...executioncontract.WorkflowService,
) (sdktool.Tool, command.Actor, bool, error) {
	agentValue := round.CommandContext.Agent
	if agents == nil || agentValue == nil || round.CommandReceipts == nil {
		return sdktool.Tool{}, command.Actor{}, false, nil
	}
	agentID := strings.TrimSpace(agentValue.AgentID)
	lease, hasLease := runtimectx.RuntimeRoundLeaseFromContext(ctx)
	if agentID == "" || !hasLease || lease.SessionKey == "" ||
		lease.RoundID == "" {
		return sdktool.Tool{}, command.Actor{}, false, nil
	}
	if round.CommandAttempts == nil {
		round.CommandAttempts = nexusmcp.NewCommandAttemptState()
	}
	record, err := agents.GetAgent(ctx, agentID)
	if err != nil || record == nil || strings.TrimSpace(record.OwnerUserID) == "" ||
		strings.TrimSpace(record.AgentID) != agentID {
		return sdktool.Tool{}, command.Actor{}, false, err
	}
	actor := command.Actor{
		OwnerUserID: strings.TrimSpace(record.OwnerUserID),
		AgentID:     agentID, AgentName: strings.TrimSpace(record.Name),
		SessionKey: strings.TrimSpace(round.SessionKey), RoundID: strings.TrimSpace(round.RoundID),
		LeaseSessionKey: lease.SessionKey, LeaseRoundID: lease.RoundID,
		SourceContextType:  strings.ToLower(strings.TrimSpace(round.SourceContextType)),
		SourceContextID:    strings.TrimSpace(round.SourceContextID),
		SourceContextLabel: strings.TrimSpace(round.SourceContextLabel),
		SessionLabel:       strings.TrimSpace(round.SourceContextLabel),
		DefaultTimezone:    strings.TrimSpace(cfg.DefaultTimezone),
		Round:              round,
	}
	if normalized := normalizedAutomationRunContext(round.CommandContext.AutomationRun); normalized != nil {
		actor.SourceContextType = "automation_run"
		actor.SourceContextID = normalized.JobID
		actor.SourceContextLabel = normalized.JobName
		actor.CurrentJobID = normalized.JobID
		actor.CurrentRunID = normalized.RunID
	} else if !trustedCommandActor(ctx, record, actor) {
		actor.SourceContextType = strings.TrimSuffix(actor.SourceContextType, "_untrusted") + "_untrusted"
	}
	if round.CommandContext.SubagentCommandAuthority != nil {
		*round.CommandContext.SubagentCommandAuthority = actor.SubagentCommandAuthority()
	}
	actor.MainAgentSession = record.IsMain && mainAgentOwnDMSession(actor)
	actor.IsMainAgent = actor.MainAgentSession && trustedMainCommandActor(actor)
	actor.GoalMutationAuthority = appgoal.ResolveCommandMutationAuthority(
		ctx,
		goals,
		appgoal.ResolveCommandSessionKey(actor.SessionKey, actor.SourceContextType),
		actor.SourceContextType,
		record,
		round.CommandContext.GoalAuthority,
	)
	actor.GoalResponsibilityState = round.CommandContext.ResponsibilityAuthority
	if actor.GoalMutationAuthority != round.CommandContext.GoalAuthority {
		actor.GoalResponsibilityState = nil
	}
	subagents := subagentcommand.NewHandler(actor, round.SubagentControl)
	domainScope := commandDomainScopeFor(ctx, threads, actor, round)
	return command.NewToolForDomains(func(callCtx context.Context, request command.Request) (any, error) {
		domain := strings.ToLower(strings.TrimSpace(request.Domain))
		if err := domainScope.admit(domain, request.Domain); err != nil {
			return nil, err
		}
		if domain == command.DomainSubagent {
			if isolatedWorkGraphMCPRound(actor.SourceContextType) {
				return nil, errors.New("临时 WorkGraph Session 只允许 execution domain")
			}
			return subagents(callCtx, request)
		}
		return dispatchNexusCommand(
			callCtx,
			automation,
			goals,
			execution,
			permissions,
			computerUse,
			followUps,
			threads,
			actor,
			request,
			workflowServices...,
		)
	}, domainScope.allowed(), command.NewDiagnostics(logger, actor)), actor, true, nil
}

// commandDomainScope 是常驻会话本轮 command 工具的 domain 收窄：开放哪些 domain 与越界时给模型的提示按会话身份一起决定。
// nil 表示不收窄，开放全部 domain。
type commandDomainScope struct {
	domains []string
	denial  func(requested string) error
}

// coordinatorCommandScope 是前厅（主窗口与项目协调者）：提醒、跟进、线程与电脑操作；其余活交给后台线程。
// Goal、Execution 不进主智能体常驻对话，子智能体只在后台线程里用；已绑定 Goal 的续跑轮次保留全部，旧会话的 Goal 能收尾。
var coordinatorCommandScope = &commandDomainScope{
	domains: []string{command.DomainComputer, command.DomainAutomation, command.DomainFollowUp, command.DomainThread},
	denial: func(requested string) error {
		return fmt.Errorf("前厅对话不处理 %s domain：耗时或多步的工作用 start_thread 交给后台任务", requested)
	},
}

// threadCommandScope 是主窗口线程与项目线程：去掉 Goal / Execution，保留子智能体与线程协作。
var threadCommandScope = &commandDomainScope{
	domains: []string{command.DomainComputer, command.DomainAutomation, command.DomainFollowUp, command.DomainThread, command.DomainSubagent},
	denial: func(requested string) error {
		return fmt.Errorf("后台任务不使用 %s domain", requested)
	},
}

// desktopAssistCommandScope 是桌面助手：command 只剩提醒；操作应用走 act 工具，不再逐步检查、选目标。
var desktopAssistCommandScope = &commandDomainScope{
	domains: []string{command.DomainAutomation},
	denial: func(requested string) error {
		return fmt.Errorf("桌面助手不使用 %s domain：直接在当前对话里完成，操作应用用 act 工具", requested)
	},
}

// allowed 返回开放的 domain；nil 表示全部。
func (s *commandDomainScope) allowed() []string {
	if s == nil {
		return nil
	}
	return s.domains
}

// admit 拒绝本轮未开放的 domain；domain 是归一化后的值，requested 是模型原样传入、用于提示的值。
func (s *commandDomainScope) admit(domain string, requested string) error {
	if s == nil || slices.Contains(s.domains, domain) {
		return nil
	}
	return s.denial(requested)
}

// commandDomainScopeFor 按会话拓扑返回本轮 command 工具的 domain 收窄（与本轮来源是否可信无关，见 permission-runtime-spec §6）；
// 非主智能体常驻会话与已绑定 Goal 的轮次返回 nil。
func commandDomainScopeFor(ctx context.Context, threads threadcommand.Service, actor command.Actor, round nexusmcp.RoundContext) *commandDomainScope {
	if !actor.MainAgentSession {
		return nil
	}
	if _, bound := round.CommandContext.GoalAuthority.Load(); bound {
		return nil
	}
	if protocol.ParseSessionKey(actor.SessionKey).IsDesktopAssist() {
		return desktopAssistCommandScope
	}
	if threads == nil {
		return nil
	}
	ownerCtx := runtimehost.ContextWithExactOwner(ctx, actor.OwnerUserID)
	scope, err := threads.CommandScopeOf(ownerCtx, actor.OwnerUserID, protocol.ParseSessionKey(actor.SessionKey).Ref)
	if err != nil || scope == nil {
		return nil
	}
	if scope.ThreadID != "" {
		return threadCommandScope
	}
	return coordinatorCommandScope
}

func normalizedAutomationRunContext(value *protocol.AutomationRunContext) *protocol.AutomationRunContext {
	if value == nil {
		return nil
	}
	normalized := value.Normalized()
	if !normalized.Valid() {
		return nil
	}
	return &normalized
}

func trustedCommandActor(ctx context.Context, agent *protocol.Agent, actor command.Actor) bool {
	if agent == nil || actor.SessionKey == "" || actor.RoundID == "" ||
		actor.LeaseSessionKey == "" || actor.LeaseRoundID == "" {
		return false
	}
	switch actor.SourceContextType {
	case protocol.SessionPurposeWorkGraphEditor:
		if _, _, _, ok := trustedPrincipal(ctx, actor.OwnerUserID); !ok {
			return false
		}
		if actor.RoundID != actor.LeaseRoundID {
			return false
		}
		parsed := protocol.ParseSessionKey(actor.SessionKey)
		return actor.SessionKey == actor.LeaseSessionKey &&
			parsed.IsStructured && parsed.Kind == protocol.SessionKeyKindAgent &&
			parsed.Channel == protocol.SessionChannelWebSocketSegment &&
			parsed.ChatType == protocol.RoomTypeDM &&
			strings.TrimSpace(parsed.AgentID) == actor.AgentID &&
			actor.SourceContextID == actor.AgentID
	case protocol.SessionPurposeWorkGraphDistillation:
		if _, _, _, ok := trustedPrincipal(ctx, actor.OwnerUserID); !ok {
			return false
		}
		if actor.RoundID != actor.LeaseRoundID {
			return false
		}
		parsed := protocol.ParseSessionKey(actor.SessionKey)
		return actor.SessionKey == actor.LeaseSessionKey &&
			parsed.IsStructured && parsed.Kind == protocol.SessionKeyKindAgent &&
			parsed.Channel == protocol.SessionChannelInternalSegment &&
			parsed.ChatType == protocol.RoomTypeDM &&
			strings.TrimSpace(parsed.AgentID) == actor.AgentID &&
			actor.SourceContextID == actor.AgentID &&
			strings.TrimSpace(actor.Round.CommandContext.ScopeSessionKey) != "" &&
			actor.Round.CommandContext.WorkGraphPreviewID != ""
	case "agent":
		if _, _, _, ok := trustedPrincipal(ctx, actor.OwnerUserID); !ok {
			return false
		}
		_, ok := trustedRoute(
			actor.AgentID, "agent", actor.SessionKey, actor.RoundID,
			actor.LeaseSessionKey, actor.LeaseRoundID,
		)
		return ok && actor.SourceContextID == actor.AgentID
	case "room":
		if _, _, _, ok := trustedPrincipal(ctx, actor.OwnerUserID); !ok {
			return false
		}
		// Room commands keep the business root in Actor.RoundID; the runtime
		// lease is owned by the member's physical AgentRoundID.
		physicalRoundID := strings.TrimSpace(actor.Round.CommandContext.AgentRoundID)
		if physicalRoundID == "" {
			return false
		}
		_, ok := trustedRoute(
			actor.AgentID, "room", actor.SessionKey, physicalRoundID,
			actor.LeaseSessionKey, actor.LeaseRoundID,
		)
		return ok && actor.SourceContextID != ""
	case "agent_paired":
		parsed := protocol.ParseSessionKey(actor.SessionKey)
		return actor.RoundID == actor.LeaseRoundID &&
			actor.SessionKey == actor.LeaseSessionKey && parsed.IsStructured &&
			parsed.Kind == protocol.SessionKeyKindAgent && parsed.ChatType == protocol.RoomTypeDM &&
			strings.TrimSpace(parsed.AgentID) == actor.AgentID &&
			protocol.NormalizeStoredChannelType(parsed.Channel) != protocol.SessionChannelWebSocket &&
			protocol.NormalizeStoredChannelType(parsed.Channel) != protocol.SessionChannelInternalSegment
	case runtimectx.SourceContextGoalContinuation:
		return trustedGoalContinuationCommandActor(actor)
	default:
		return false
	}
}

func trustedGoalContinuationCommandActor(actor command.Actor) bool {
	authority := actor.Round.CommandContext.GoalContinuationAuthority
	if authority == nil || !authority.Valid() {
		return false
	}
	normalized := cloneGoalContinuationAuthorityForActor(authority)
	parsed := protocol.ParseSessionKey(actor.SessionKey)
	if actor.SessionKey != actor.LeaseSessionKey ||
		actor.SourceContextID != actor.AgentID ||
		!parsed.IsStructured || parsed.Kind != protocol.SessionKeyKindAgent ||
		parsed.Channel != protocol.SessionChannelWebSocketSegment ||
		parsed.ChatType != protocol.RoomTypeDM ||
		strings.TrimSpace(parsed.AgentID) != actor.AgentID {
		return false
	}
	if normalized.OwnerUserID != strings.TrimSpace(actor.OwnerUserID) ||
		normalized.AgentID != strings.TrimSpace(actor.AgentID) ||
		normalized.ScopeSessionKey != strings.TrimSpace(actor.SessionKey) ||
		normalized.RootRoundID != actor.RoundID ||
		normalized.RootRoundID != actor.LeaseRoundID {
		return false
	}
	goal, goalOK := actor.Round.CommandContext.GoalAuthority.Load()
	responsibility := actor.Round.CommandContext.ResponsibilityAuthority
	if !goalOK || responsibility == nil {
		return false
	}
	current, responsibilityOK := responsibility.Load()
	return responsibilityOK && goal.GoalID == normalized.GoalID &&
		goal.ObjectiveRevision == normalized.ObjectiveRevision &&
		goal.ExecutionID == normalized.ExecutionID &&
		current.GoalID == normalized.GoalID &&
		current.ObjectiveRevision == normalized.ObjectiveRevision &&
		current.ExecutionID == normalized.ExecutionID
}

func cloneGoalContinuationAuthorityForActor(
	authority *runtimectx.GoalContinuationAuthority,
) runtimectx.GoalContinuationAuthority {
	if authority == nil {
		return runtimectx.GoalContinuationAuthority{}
	}
	return authority.Normalized()
}

func trustedMainCommandActor(actor command.Actor) bool {
	return actor.SourceContextType == "agent" && mainAgentOwnDMSession(actor)
}

// mainAgentOwnDMSession 是会话拓扑：Agent 在自己的 WebSocket DM 会话里跑本轮（租约就是这条会话）。
// 不看本轮来源是否可信，宿主事件、编辑重跑与用户输入得到同一份工具面。
func mainAgentOwnDMSession(actor command.Actor) bool {
	if actor.SessionKey != actor.LeaseSessionKey {
		return false
	}
	parsed := protocol.ParseSessionKey(actor.SessionKey)
	return parsed.IsStructured && parsed.Kind == protocol.SessionKeyKindAgent &&
		parsed.Channel == protocol.SessionChannelWebSocketSegment && parsed.ChatType == protocol.RoomTypeDM &&
		strings.TrimSpace(parsed.AgentID) == strings.TrimSpace(actor.AgentID)
}

func dispatchNexusCommand(
	ctx context.Context,
	automation *automationsvc.Service,
	goals goalcontract.Service,
	execution executioncontract.Service,
	permissions *permissionctx.Context,
	computerUse *computerusesvc.Service,
	followUps followupcommand.Service,
	threads threadcommand.Service,
	actor command.Actor,
	request command.Request,
	workflowServices ...executioncontract.WorkflowService,
) (any, error) {
	if (actor.SourceContextType == protocol.SessionPurposeWorkGraphEditor ||
		actor.SourceContextType == protocol.SessionPurposeWorkGraphDistillation) &&
		strings.ToLower(strings.TrimSpace(request.Domain)) != command.DomainExecution {
		return nil, errors.New("临时 WorkGraph Session 只允许 execution domain")
	}
	switch strings.ToLower(strings.TrimSpace(request.Domain)) {
	case command.DomainAutomation:
		return handleAutomationCommand(ctx, automation, permissions, actor, request)
	case command.DomainGoal:
		return HandleGoalCommand(ctx, goals, actor, request)
	case command.DomainExecution:
		return HandleExecutionCommand(ctx, execution, actor, request, workflowServices...)
	case command.DomainComputer:
		return HandleComputerCommand(ctx, computerUse, permissions, actor, request)
	case command.DomainFollowUp:
		return HandleFollowUpCommand(ctx, followUps, actor, request)
	case command.DomainThread:
		return HandleThreadCommand(ctx, threads, actor, request)
	default:
		return nil, fmt.Errorf("未知 Nexus command domain %q", request.Domain)
	}
}

// HandleComputerCommand executes the bounded Computer Use surface for the
// current owner and physical round. The adapter never accepts transport
// credentials or native handles from command input.
func HandleComputerCommand(
	ctx context.Context,
	svc *computerusesvc.Service,
	permissions *permissionctx.Context,
	actor command.Actor,
	request command.Request,
) (any, error) {
	if svc == nil {
		return nil, errors.New("Computer Use command service 尚未装配")
	}
	if !actor.Valid() || actor.RoundID != actor.LeaseRoundID {
		return nil, errors.New("Computer Use command 缺少可信 round lease identity")
	}
	sessionKey := strings.TrimSpace(actor.LeaseSessionKey)
	if sessionKey == "" {
		sessionKey = strings.TrimSpace(actor.SessionKey)
	}
	var approvals computercommand.PermissionRequester = permissions
	if computerUsePreauthorized(actor) {
		approvals = preauthorizedComputerUse{}
	}
	operations := computercommand.BuildAllWithPermissions(svc, actor.OwnerUserID, actor.RoundID, sessionKey, approvals)
	return command.HandleSemantic(ctx, actor, command.DomainComputer, "get_computer", operations, request)
}

// computerUsePreauthorized 只对用户本人在桌面助手发起、且处于完全访问的轮次成立；
// 定时任务、宿主事件和其他会话仍逐项确认，会话 ref 单独不构成授权。
func computerUsePreauthorized(actor command.Actor) bool {
	round := actor.Round.CommandContext
	return actor.IsMainAgent && round.AutomationRun == nil &&
		round.PermissionMode == sdkpermission.ModeBypassPermissions &&
		protocol.ParseSessionKey(actor.SessionKey).IsDesktopAssist()
}

type preauthorizedComputerUse struct{}

func (preauthorizedComputerUse) RequestPermissionWithID(
	_ context.Context, _ string, request sdkpermission.Request,
) (sdkpermission.Decision, string, error) {
	return sdkpermission.Allow(request.Input, nil), "", nil
}

// HandleFollowUpCommand 只对主智能体主窗口 round 开放；目标会话由宿主 Actor 固定，模型无法指定。
func HandleFollowUpCommand(
	ctx context.Context,
	svc followupcommand.Service,
	actor command.Actor,
	request command.Request,
) (any, error) {
	if svc == nil {
		return nil, errors.New("跟进 command service 尚未装配")
	}
	if !actor.IsMainAgent {
		return nil, errors.New("跟进只能在主智能体主窗口中设定")
	}
	ctx = runtimehost.ContextWithExactOwner(ctx, actor.OwnerUserID)
	operations := followupcommand.BuildAll(svc, actor.SessionKey, actor.AgentID)
	return command.HandleSemantic(ctx, actor, command.DomainFollowUp, followupcommand.InspectOperation, operations, request)
}

// HandleThreadCommand 只对主智能体的常驻对话开放（主窗口、项目协调者与它们的线程）：调用方是谁、属于哪个作用域由宿主 Actor 的会话决定，模型无法指定。
// 可信与否在这里鉴权，见 admitThreadCommand。
func HandleThreadCommand(
	ctx context.Context,
	svc threadcommand.Service,
	actor command.Actor,
	request command.Request,
) (any, error) {
	if svc == nil {
		return nil, errors.New("线程 command service 尚未装配")
	}
	if err := admitThreadCommand(actor); err != nil {
		return nil, err
	}
	ctx = runtimehost.ContextWithExactOwner(ctx, actor.OwnerUserID)
	scope, err := svc.CommandScopeOf(ctx, actor.OwnerUserID, protocol.ParseSessionKey(actor.SessionKey).Ref)
	if err != nil {
		return nil, err
	}
	if scope == nil {
		return nil, errors.New("线程只能在主窗口或项目对话中使用")
	}
	operations := threadcommand.BuildAll(svc, *scope, actor.RoundID)
	return command.HandleSemantic(ctx, actor, command.DomainThread, threadcommand.InspectOperation, operations, request)
}

// buildThreadCoordinatorTools 给主窗口与项目协调者一级 start_thread / message_thread 工具：开线程与续用线程和 Write、Bash 一样直接可调，
// 不必先 contract 再 invoke。按会话拓扑挂载：用户输入、宿主事件（线程回报、定时任务）与编辑重跑得到同一份工具面，
// 工具面指纹不随来源变化，runtime 续接时不会因此 fork。线程自己、非主智能体会话与读不到作用域时不挂。
func buildThreadCoordinatorTools(ctx context.Context, svc threadcommand.Service, actor command.Actor) []sdktool.Tool {
	if svc == nil || !actor.MainAgentSession {
		return nil
	}
	ownerCtx := runtimehost.ContextWithExactOwner(ctx, actor.OwnerUserID)
	scope, err := svc.CommandScopeOf(ownerCtx, actor.OwnerUserID, protocol.ParseSessionKey(actor.SessionKey).Ref)
	if err != nil || scope == nil || scope.ThreadID != "" {
		return nil
	}
	tools := threadcommand.CoordinatorTools(svc, *scope, actor.RoundID)
	for index := range tools {
		handler := tools[index].Handler
		tools[index].Handler = func(callCtx context.Context, input map[string]any) (sdktool.ToolResult, error) {
			if err := admitThreadCommand(actor); err != nil {
				return sdktool.ErrorResult(err), nil
			}
			return handler(runtimehost.ContextWithExactOwner(callCtx, actor.OwnerUserID), input)
		}
	}
	return tools
}

// admitThreadCommand 是线程操作的执行期鉴权：工具始终挂载，这里 fail closed。
// 主智能体常驻会话里，已认证用户的输入与宿主调度器写入的事件（线程回报、定时任务、恢复等，来源标为 agent_<origin>）
// 都能开、续、收尾线程；冒充用户输入却没通过认证的轮次（agent / agent_untrusted 而非可信主智能体）不能。
func admitThreadCommand(actor command.Actor) error {
	if !actor.MainAgentSession {
		return errors.New("线程只能在主窗口或项目对话中使用")
	}
	if actor.IsMainAgent {
		return nil
	}
	switch strings.ToLower(strings.TrimSpace(actor.Round.SourceContextType)) {
	case "agent", "agent_untrusted":
		return errors.New("本轮输入未经用户认证，不能操作线程")
	}
	return nil
}

func handleAutomationCommand(
	ctx context.Context,
	svc *automationsvc.Service,
	permissions *permissionctx.Context,
	actor command.Actor,
	request command.Request,
) (any, error) {
	if svc == nil {
		return nil, errors.New("Automation service 尚未装配")
	}
	if request.Action == command.ActionContract {
		return svc.RuntimeCommandContract(ctx, actor, request.Operation)
	}
	if err := automationsvc.ValidateRuntimeCommandInput(actor, request.Action, request.Operation, request.Input); err != nil {
		return nil, err
	}
	input, err := decodeAutomationCommandInput(request.Input)
	if err != nil {
		return nil, err
	}
	automationRequest := automationdomain.AutomationCommandRequest{
		Action: request.Action, Operation: request.Operation, Input: input,
		RequestID: request.RequestID, ExpectedRevision: request.ExpectedRevision,
		PlanDigest: request.PlanDigest,
	}
	switch strings.ToLower(strings.TrimSpace(request.Action)) {
	case command.ActionInspect:
		return svc.InspectRuntimeCommand(ctx, actor, request.Operation, input)
	case command.ActionPlan:
		plan, err := svc.PlanRuntimeCommand(ctx, actor, request.Operation, input)
		if err != nil {
			return nil, err
		}
		return automationsvc.RuntimeCommandPlanView(actor, *plan)
	case command.ActionReplay:
		replayed, found, replayErr := svc.ReplayRuntimeCommand(ctx, actor, automationRequest)
		return automationdomain.AutomationCommandReplayResult{Found: found, Result: replayed}, replayErr
	case command.ActionApply:
		replayed, found, replayErr := svc.ReplayRuntimeCommand(ctx, actor, automationRequest)
		if replayErr != nil || found {
			return replayed, replayErr
		}
		plan, planErr := svc.PlanRuntimeCommand(ctx, actor, request.Operation, input)
		if planErr != nil {
			return nil, planErr
		}
		if err := automationsvc.ValidateRuntimeCommandPlan(automationRequest, *plan); err != nil {
			return nil, err
		}
		approvalRequestID, approvalErr := requireAutomationConfirmation(ctx, permissions, actor, *plan)
		if approvalErr != nil {
			return nil, approvalErr
		}
		return svc.ApplyRuntimeCommand(ctx, actor, automationRequest, automationsvc.RuntimeCommandApplyOptions{
			HumanConfirmed: true, HumanApprovalRequestID: approvalRequestID,
		})
	default:
		return nil, errors.New("未知 Nexus Automation command action")
	}
}

func decodeAutomationCommandInput(input map[string]any) (automationdomain.AutomationCommandInput, error) {
	if input == nil {
		input = map[string]any{}
	}
	payload, err := json.Marshal(input)
	if err != nil {
		return automationdomain.AutomationCommandInput{}, err
	}
	var result automationdomain.AutomationCommandInput
	decoder := json.NewDecoder(bytes.NewReader(payload))
	decoder.DisallowUnknownFields()
	if err = decoder.Decode(&result); err != nil {
		return result, fmt.Errorf("Automation input 无效: %w", err)
	}
	return result, nil
}

// HandleGoalCommand 执行已绑定身份的 Goal 命令。
func HandleGoalCommand(
	ctx context.Context,
	svc goalcontract.Service,
	actor command.Actor,
	request command.Request,
) (any, error) {
	if svc == nil {
		return nil, errors.New("Goal command service 尚未装配")
	}
	sctx := goalcontract.Context{
		OwnerUserID:       actor.OwnerUserID,
		CurrentSessionKey: appgoal.ResolveCommandSessionKey(actor.SessionKey, actor.SourceContextType),
		CurrentRoundID:    actor.RoundID, CurrentAgentID: actor.AgentID,
		GoalAuthority:           actor.GoalMutationAuthority,
		ResponsibilityAuthority: actor.GoalResponsibilityState,
		AllowUserRetarget:       appgoal.AllowsTrustedUserRetarget(actor.SourceContextType),
		PlanMode:                permissionctx.NormalizeRequestMode(actor.Round.CommandContext.PermissionMode) == sdkpermission.ModePlan,
	}
	operations := goaloperation.BuildAll(svc, sctx)
	return command.HandleSemantic(
		ctx, actor, command.DomainGoal, "get_goal", operations, request,
	)
}

// HandleExecutionCommand 执行已绑定身份的 Execution 命令。
func HandleExecutionCommand(
	ctx context.Context,
	svc executioncontract.Service,
	actor command.Actor,
	request command.Request,
	workflowServices ...executioncontract.WorkflowService,
) (any, error) {
	if actor.SourceContextType == protocol.SessionPurposeWorkGraphDistillation {
		if len(workflowServices) == 0 || workflowServices[0] == nil {
			return nil, errors.New("WorkGraph distillation command service 尚未装配")
		}
		roundContext := actor.Round.CommandContext
		sctx := executioncontract.Context{
			OwnerUserID:        actor.OwnerUserID,
			AgentID:            actor.AgentID,
			ScopeSessionKey:    strings.TrimSpace(roundContext.ScopeSessionKey),
			RuntimeSessionKey:  actor.SessionKey,
			RootRoundID:        actor.RoundID,
			RuntimeRoundID:     actor.LeaseRoundID,
			AgentRoundID:       strings.TrimSpace(roundContext.AgentRoundID),
			CommandAttempts:    actor.Round.CommandAttempts,
			WorkGraphPreviewID: roundContext.WorkGraphPreviewID,
		}
		return command.HandleSemantic(
			ctx,
			actor,
			command.DomainExecution,
			"",
			executionoperation.BuildWorkGraphDistillation(workflowServices[0], sctx),
			request,
		)
	}
	if actor.SourceContextType == protocol.SessionPurposeWorkGraphEditor {
		if len(workflowServices) == 0 || workflowServices[0] == nil {
			return nil, errors.New("WorkGraph editor command service 尚未装配")
		}
		editorService, ok := workflowServices[0].(executioncontract.WorkflowEditorService)
		if !ok || !editorService.RuntimeEditorActive(ctx, actor.OwnerUserID, actor.SessionKey) {
			return nil, errors.New("当前 round 没有有效的 WorkGraph editor command identity")
		}
		sctx := executioncontract.Context{
			OwnerUserID:       actor.OwnerUserID,
			AgentID:           actor.AgentID,
			ScopeSessionKey:   actor.SessionKey,
			RuntimeSessionKey: actor.SessionKey,
			RootRoundID:       actor.RoundID,
			RuntimeRoundID:    actor.LeaseRoundID,
			AgentRoundID:      actor.Round.CommandContext.AgentRoundID,
			CommandAttempts:   actor.Round.CommandAttempts,
		}
		return command.HandleSemantic(
			ctx,
			actor,
			command.DomainExecution,
			"",
			executionoperation.BuildWorkGraphEditor(editorService, sctx),
			request,
		)
	}
	roundContext := actor.Round.CommandContext
	authoringScopeSessionKey := strings.TrimSpace(roundContext.ScopeSessionKey)
	if authoringScopeSessionKey == "" {
		authoringScopeSessionKey = strings.TrimSpace(actor.SessionKey)
	}
	var authoringOperations []command.Operation
	if len(workflowServices) > 0 {
		if authoring, ok := workflowServices[0].(executioncontract.WorkflowAuthoringService); ok {
			authoringOperations = executionoperation.BuildWorkGraphAuthoring(
				authoring,
				executioncontract.Context{
					OwnerUserID: actor.OwnerUserID, AgentID: actor.AgentID,
					ScopeSessionKey: authoringScopeSessionKey, RuntimeSessionKey: actor.SessionKey,
					RootRoundID: actor.RoundID, RuntimeRoundID: actor.LeaseRoundID,
					AgentRoundID:    strings.TrimSpace(roundContext.AgentRoundID),
					CommandAttempts: actor.Round.CommandAttempts,
				},
			)
		}
	}
	if svc == nil {
		if roundContext.SourceContextType == runtimectx.SourceContextGoalContinuation ||
			roundContext.GoalContinuationAuthority != nil {
			return nil, errors.New("DM Goal continuation requires the Execution command service")
		}
		if len(authoringOperations) > 0 {
			return command.HandleSemantic(
				ctx, actor, command.DomainExecution, "", authoringOperations, request,
			)
		}
		return nil, errors.New("Execution command service 尚未装配")
	}
	// Goal create/retarget can advance exact authority during this physical
	// round. Execution must consume the same host-owned state instead of the
	// immutable launch snapshot, or Goal+WorkGraph will self-conflict.
	roundContext.GoalAuthority = actor.GoalMutationAuthority
	roundContext.ResponsibilityAuthority = actor.GoalResponsibilityState
	sctx, ok := appexecution.ResolveCommandContext(ctx, svc, roundContext)
	if !ok {
		if roundContext.SourceContextType == runtimectx.SourceContextGoalContinuation ||
			roundContext.GoalContinuationAuthority != nil {
			return nil, errors.New("DM Goal continuation has no valid exact Execution command identity")
		}
		if len(authoringOperations) > 0 {
			return command.HandleSemantic(
				ctx, actor, command.DomainExecution, "", authoringOperations, request,
			)
		}
		return nil, errors.New("当前 round 没有有效的 Execution command identity")
	}
	sctx.CommandAttempts = actor.Round.CommandAttempts
	operations := executionoperation.BuildAll(svc, sctx, workflowServices...)
	return command.HandleSemantic(
		ctx, actor, command.DomainExecution, "get_execution", operations, request,
	)
}

func requireAutomationConfirmation(
	ctx context.Context,
	permissions *permissionctx.Context,
	actor command.Actor,
	plan automationdomain.AutomationCommandPlan,
) (string, error) {
	if !plan.RequiresConfirmation {
		return "not-required", nil
	}
	if permissions == nil {
		return "", errors.New("Automation 真人确认服务尚未装配")
	}
	decision, requestID, err := permissions.RequestPermissionWithID(ctx, actor.LeaseSessionKey, sdkpermission.Request{
		ToolName: "nexus_automation_apply",
		Input:    automationConfirmationInput(plan),
		Title:    "确认 Nexus 自动化变更", DisplayName: "Nexus Automation",
		Description: plan.Summary,
	})
	if err != nil {
		return requestID, err
	}
	if decision.Behavior != sdkpermission.BehaviorAllow {
		message := strings.TrimSpace(decision.Message)
		if message == "" {
			message = "用户未批准 Automation 变更"
		}
		return requestID, errors.New(message)
	}
	return requestID, nil
}

func automationConfirmationInput(plan automationdomain.AutomationCommandPlan) map[string]any {
	input := map[string]any{
		"operation": plan.Operation, "target": plan.Target, "summary": plan.Summary,
		"risk": plan.Risk, "revision": plan.CurrentRevision, "plan_digest": plan.PlanDigest,
	}
	changes := map[string]any{}
	add := func(name string, value any, present bool) {
		if present {
			changes[name] = value
		}
	}
	command := plan.Input
	add("name", command.Name, strings.TrimSpace(command.Name) != "")
	add("instruction", command.Instruction, strings.TrimSpace(command.Instruction) != "")
	add("instruction_append", command.InstructionAdd, strings.TrimSpace(command.InstructionAdd) != "")
	add("schedule", command.Schedule, command.Schedule != nil)
	add("agent_id", command.AgentID, strings.TrimSpace(command.AgentID) != "")
	add("context_mode", command.ContextMode, strings.TrimSpace(command.ContextMode) != "")
	add("deliver_result", command.DeliverResult, command.DeliverResult != nil)
	add("delivery_session_key", command.DeliverySessionKey, strings.TrimSpace(command.DeliverySessionKey) != "")
	add("permission_mode", command.PermissionMode, strings.TrimSpace(command.PermissionMode) != "")
	add("overlap_policy", command.OverlapPolicy, strings.TrimSpace(command.OverlapPolicy) != "")
	add("expires_at", command.ExpiresAt, strings.TrimSpace(command.ExpiresAt) != "")
	add("clear_expires_at", command.ClearExpiresAt, command.ClearExpiresAt)
	add("enabled", command.Enabled, command.Enabled != nil)
	add("cancel_active_run", command.CancelActiveRun, command.CancelActiveRun)
	add("run_id", command.RunID, strings.TrimSpace(command.RunID) != "")
	if len(changes) > 0 {
		input["changes"] = changes
	}
	return input
}
