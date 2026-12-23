// INPUT: 应用配置、数据库与基础服务依赖。
// OUTPUT: AppServices 依赖图、跨域 runtime/Room schema 与基础命令诊断 logger 装配，以及先运行时后数据库的退出顺序。
// POS: HTTP 与 CLI 共用的服务装配根；不持有 HTTP server。
package app

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"log/slog"
	"strings"
	"time"

	appexecution "github.com/nexus-research-lab/nexus/internal/app/execution"
	appgoal "github.com/nexus-research-lab/nexus/internal/app/goal"
	appruntime "github.com/nexus-research-lab/nexus/internal/app/runtime"
	appworkgraph "github.com/nexus-research-lab/nexus/internal/app/workgraph"
	"github.com/nexus-research-lab/nexus/internal/config"
	"github.com/nexus-research-lab/nexus/internal/infra/appfs"
	"github.com/nexus-research-lab/nexus/internal/infra/hostmemory"
	"github.com/nexus-research-lab/nexus/internal/infra/logx"
	executionoperation "github.com/nexus-research-lab/nexus/internal/mcp/command/execution/operation"
	goalcommandcontract "github.com/nexus-research-lab/nexus/internal/mcp/command/goal/contract"
	runtimectx "github.com/nexus-research-lab/nexus/internal/runtime"
	permissionctx "github.com/nexus-research-lab/nexus/internal/runtime/permission"
	"github.com/nexus-research-lab/nexus/internal/runtime/workspaceisolation"
	authsvc "github.com/nexus-research-lab/nexus/internal/service/auth"
	automationsvc "github.com/nexus-research-lab/nexus/internal/service/automation"
	browsersvc "github.com/nexus-research-lab/nexus/internal/service/browser"
	channelauthorizationsvc "github.com/nexus-research-lab/nexus/internal/service/channelauthorization"
	"github.com/nexus-research-lab/nexus/internal/service/channels"
	communicationsvc "github.com/nexus-research-lab/nexus/internal/service/communication"
	computerusesvc "github.com/nexus-research-lab/nexus/internal/service/computeruse"
	configurationsvc "github.com/nexus-research-lab/nexus/internal/service/configuration"
	connectorsvc "github.com/nexus-research-lab/nexus/internal/service/connectors"
	"github.com/nexus-research-lab/nexus/internal/service/conversation/titlegen"
	deliverysvc "github.com/nexus-research-lab/nexus/internal/service/delivery"
	dmsvc "github.com/nexus-research-lab/nexus/internal/service/dm"
	echosvc "github.com/nexus-research-lab/nexus/internal/service/echo"
	goalsvc "github.com/nexus-research-lab/nexus/internal/service/goal"
	"github.com/nexus-research-lab/nexus/internal/service/goalexecution"
	goalobjectivesvc "github.com/nexus-research-lab/nexus/internal/service/goalobjective"
	imagegensvc "github.com/nexus-research-lab/nexus/internal/service/imagegen"
	"github.com/nexus-research-lab/nexus/internal/service/launcher"
	memorymaintenancesvc "github.com/nexus-research-lab/nexus/internal/service/memorymaintenance"
	orchestrationsvc "github.com/nexus-research-lab/nexus/internal/service/orchestration"
	preferencessvc "github.com/nexus-research-lab/nexus/internal/service/preferences"
	projectsvc "github.com/nexus-research-lab/nexus/internal/service/project"
	providercfg "github.com/nexus-research-lab/nexus/internal/service/provider"
	relaysvc "github.com/nexus-research-lab/nexus/internal/service/relay"
	roomrealtime "github.com/nexus-research-lab/nexus/internal/service/room/realtime"
	sharedworkspacesvc "github.com/nexus-research-lab/nexus/internal/service/sharedworkspace"
	skillsvc "github.com/nexus-research-lab/nexus/internal/service/skills"
	slashcommandsvc "github.com/nexus-research-lab/nexus/internal/service/slashcommand"
	subscriptionsvc "github.com/nexus-research-lab/nexus/internal/service/subscription"
	terminalsvc "github.com/nexus-research-lab/nexus/internal/service/terminal"
	threadsvc "github.com/nexus-research-lab/nexus/internal/service/thread"
	usagesvc "github.com/nexus-research-lab/nexus/internal/service/usage"
	workbenchbrowsersvc "github.com/nexus-research-lab/nexus/internal/service/workbenchbrowser"
	workgraphworkflowsvc "github.com/nexus-research-lab/nexus/internal/service/workgraphworkflow"
	workspacepkg "github.com/nexus-research-lab/nexus/internal/service/workspace"
	deliverystore "github.com/nexus-research-lab/nexus/internal/storage/delivery"
	goalstore "github.com/nexus-research-lab/nexus/internal/storage/goal"
	"github.com/nexus-research-lab/nexus/internal/storage/imdelivery"
	inboxstore "github.com/nexus-research-lab/nexus/internal/storage/inbox"
	orchestrationstore "github.com/nexus-research-lab/nexus/internal/storage/orchestration"
	projectstore "github.com/nexus-research-lab/nexus/internal/storage/project"
	queueadmissionstore "github.com/nexus-research-lab/nexus/internal/storage/queueadmission"
	threadstore "github.com/nexus-research-lab/nexus/internal/storage/thread"
	workgraphworkflowstore "github.com/nexus-research-lab/nexus/internal/storage/workgraphworkflow"
	workspacestore "github.com/nexus-research-lab/nexus/internal/storage/workspace"
)

// AppServices 表示完整应用运行所需的核心依赖容器。
type AppServices struct {
	DB                     *sql.DB
	Core                   *CoreServices
	Auth                   authsvc.Authority
	Provider               *providercfg.Service
	Subscription           *subscriptionsvc.Service
	Workspace              *workspacepkg.Service
	Terminal               *terminalsvc.Service
	SharedWorkspace        *sharedworkspacesvc.Service
	Project                *projectsvc.Service
	Thread                 *threadsvc.Service
	Delivery               *deliverysvc.Service
	Skills                 *skillsvc.Service
	Connectors             *connectorsvc.Service
	ConnectorAuthorization *connectorsvc.AuthorizationControl
	Configuration          *configurationsvc.Service
	Launcher               *launcher.Service
	Title                  *titlegen.Service
	Usage                  *usagesvc.Service
	Preferences            *preferencessvc.Service
	Permission             *permissionctx.Context
	Runtime                *runtimectx.Manager
	Channels               *channels.Router
	ChannelControl         *channels.ControlService
	ChannelAuthorization   *channelauthorizationsvc.Service
	Communication          *communicationsvc.Service
	DM                     *dmsvc.Service
	Echo                   *echosvc.Service
	Ingress                *channels.IngressService
	RoomRealtime           *roomrealtime.Service
	Automation             *automationsvc.Service
	Imagegen               *imagegensvc.Service
	Goal                   *goalsvc.Service
	GoalCommand            goalcommandcontract.Service
	Orchestration          *orchestrationsvc.Service
	WorkGraphWorkflow      *workgraphworkflowsvc.Service
	MemoryMaintenance      *memorymaintenancesvc.Coordinator
	Browser                *browsersvc.Service
	WorkbenchBrowser       *workbenchbrowsersvc.Service
	ComputerUse            *computerusesvc.Service
	Relay                  *relaysvc.Client
	SlashCatalog           *slashcommandsvc.Catalog
	SlashRegistry          *slashcommandsvc.Registry
	ownsDB                 bool
}

// Close 先停止 runtime 准入并等待终态持久化，再释放宿主任务和自有数据库。
// 等待超时保留数据库，供共享 runtime 清理继续写入；调用者可再次等待同一次关闭。
func (s *AppServices) Close(ctx context.Context) error {
	if s == nil {
		return nil
	}
	var closeErrors []error
	// Computer Use owns native sessions and its local sidecar. Revoke this
	// authority before stopping the runtime that can still dispatch rounds.
	if s.ComputerUse != nil {
		closeErrors = append(closeErrors, s.ComputerUse.Close(ctx))
		if ctx.Err() != nil {
			return errors.Join(closeErrors...)
		}
	}
	if s.Runtime != nil {
		closeErrors = append(closeErrors, s.Runtime.Close(ctx))
		if ctx.Err() != nil {
			return errors.Join(closeErrors...)
		}
	}
	if s.ChannelAuthorization != nil {
		closeErrors = append(closeErrors, s.ChannelAuthorization.Close(ctx))
	}
	if s.Title != nil {
		closeErrors = append(closeErrors, s.Title.Close(ctx))
	}
	if s.Browser != nil {
		s.Browser.Close()
	}
	if s.Terminal != nil {
		closeErrors = append(closeErrors, s.Terminal.Close(ctx))
	}
	if s.ownsDB && s.DB != nil {
		closeErrors = append(closeErrors, s.DB.Close())
	}
	return errors.Join(closeErrors...)
}

// NewAppServices 创建完整应用依赖容器。
func NewAppServices(cfg config.Config, logger *slog.Logger) (*AppServices, error) {
	relayClient, err := newOptionalRelayClient(cfg)
	if err != nil {
		return nil, err
	}
	db, err := OpenDB(cfg)
	if err != nil {
		return nil, err
	}
	services := NewAppServicesWithDB(cfg, db, logger)
	services.Relay = relayClient
	services.ownsDB = true
	return services, nil
}

func newOptionalRelayClient(cfg config.Config) (*relaysvc.Client, error) {
	if cfg.MultiplayerDisabled || cfg.RelayURL == "" {
		return nil, nil
	}
	return relaysvc.NewClient(
		cfg.RelayURL,
		time.Duration(cfg.RelayRequestTimeoutSeconds)*time.Second,
	)
}

// NewAppServicesWithDB 使用共享 DB 创建完整应用依赖容器。
func NewAppServicesWithDB(cfg config.Config, db *sql.DB, logger *slog.Logger) *AppServices {
	if logger == nil {
		logger = logx.NewDiscardLogger()
	}
	core := NewCoreServicesWithDB(cfg, db)
	var authService authsvc.Authority
	usageService := usagesvc.NewServiceWithDB(cfg, db)
	providerService := providercfg.NewServiceWithDB(cfg, db)
	providerService.SetLogger(logger.With("component", "provider"))
	subscriptionService := subscriptionsvc.NewServiceWithDB(cfg, db)
	goalService := goalsvc.NewService(cfg, goalstore.NewRepository(cfg, db))
	goalService.SetLogger(logger.With("component", "goal"))
	goalService.SetSessionOwnershipVerifier(appgoal.NewSessionOwnershipVerifier(
		core.Agent,
		core.Room,
	))
	orchestrationService := orchestrationsvc.NewService(orchestrationstore.NewRepository(cfg, db))
	workGraphWorkflowService := workgraphworkflowsvc.NewService(
		workgraphworkflowstore.NewRepository(cfg, db),
		orchestrationService,
	)

	explicitGoalCoordinator := goalexecution.NewExplicitExecutionCoordinator(goalService, orchestrationService)
	goalService.SetObjectiveRetargetCoordinator(explicitGoalCoordinator)
	orchestrationService.SetExplicitGoalBindingGateway(explicitGoalCoordinator)
	orchestrationService.SetGoalPromotionGateway(goalexecution.NewExecutionPromotionGateway(cfg, goalService))
	goalService.SetExecutionGoalCompletionReadiness(goalexecution.NewExecutionCompletionReadiness(orchestrationService))
	preferencesService := preferencessvc.NewService(cfg)
	workGraphWorkflowService.SetAbstractor(
		workgraphworkflowsvc.NewLLMAbstractor(providerService, preferencesService),
	)
	workGraphWorkflowService.SetMainAgentResolver(core.Agent)
	orchestrationService.SetWorkflowSourceValidator(workGraphWorkflowService)
	providerService.SetDefaultAgentSelectionResolver(func(ctx context.Context, ownerUserID string) (providercfg.DefaultAgentSelection, error) {
		prefs, err := preferencesService.Get(ctx, ownerUserID)
		if err != nil {
			return providercfg.DefaultAgentSelection{}, err
		}
		return providercfg.DefaultAgentSelection{
			Provider:    prefs.DefaultAgentOptions.Provider,
			Model:       prefs.DefaultAgentOptions.Model,
			RuntimeKind: prefs.AgentRuntimeKind,
		}, nil
	})
	imagegenService := imagegensvc.NewService(providerService, cfg.WorkspacePath)
	providerService.SetImageProbeAdapter(imagegenService.ProbeImage)
	var browserService *browsersvc.Service
	if cfg.BrowserEnabled {
		browserService = browsersvc.NewService()
		browserService.SetLogger(logger.With("component", "browser"))
	}
	// 工作台内置浏览器只存在于本机桌面宿主：与交互式终端共用同一门禁。
	var workbenchBrowserService *workbenchbrowsersvc.Service
	if terminalsvc.DesktopHostAllowed(cfg) {
		workbenchBrowserService = workbenchbrowsersvc.NewService()
		workbenchBrowserService.SetLogger(logger.With("component", "workbench-browser"))
	}
	computerUseService := computerusesvc.NewService(cfg)
	computerUseService.SetLogger(logger.With("component", "computer-use"))
	imagegenService.SetPreferences(preferencesService)
	workspaceService := workspacepkg.NewService(cfg, core.Agent)
	sharedWorkspaceService := sharedworkspacesvc.NewService(cfg)
	projectService := projectsvc.NewService(projectstore.NewRepository(cfg, db))
	projectService.SetAppMode(cfg.AppMode)
	threadService := threadsvc.NewService(threadstore.NewRepository(cfg, db))
	deliveryService := deliverysvc.NewService(deliverystore.NewRepository(cfg, db))
	skillService := skillsvc.NewServiceWithDB(cfg, db, core.Agent, workspaceService)
	core.Room.SetSkillCatalog(skillService)
	connectorService := connectorsvc.NewService(cfg, db)
	launcherService := launcher.NewService(cfg, core.Agent, core.Room, core.Session)
	permission := permissionctx.NewContext()
	goalService.SetEventBroadcaster(permission)
	core.Session.SetGoalCompletionUsageProvider(goalService)
	titleService := titlegen.NewService(providerService, core.Session, core.Room, permission, preferencesService)
	titleService.SetLogger(logger.With("component", "title"))
	runtimeManager := runtimectx.NewManager()
	maxSessions := cfg.RuntimeMaxSessions
	if maxSessions < 0 {
		maxSessions = hostmemory.DefaultSessionLimit()
	}
	memoryLogger := logger.With("component", "runtime_resources")
	runtimeManager.SetResourceLimits(runtimectx.ResourceLimits{
		MaxSessions:  maxSessions,
		MaxSubagents: cfg.RuntimeMaxSubagents,
		MemoryAvailable: hostmemory.NewAdmissionProbe(cfg.RuntimeMemoryReserveMB, func(err error) {
			memoryLogger.Warn("host memory probe unavailable; admitting runtime work without memory check", "err", err)
		}, func(detail string) {
			memoryLogger.Warn("host memory pressure active; deferring new runtime work", "snapshot", detail)
		}),
	})
	runtimeManager.SetOwnerProcessReaper(workspaceisolation.OwnerProcessReaper{
		Mode:         workspaceisolation.Mode(cfg.RuntimeIsolationMode),
		LauncherPath: cfg.RuntimeLauncherPath,
	})
	runtimeManager.SetRoundFinishedObserver(func(sessionKey string, roundID string) {
		if browserService != nil {
			go func() {
				if err := browserService.FinalizeRound(context.Background(), sessionKey, roundID); err != nil {
					logger.Warn("Browser round 收尾失败", "session_key", sessionKey, "round_id", roundID, "err", err)
				}
			}()
		}
		if err := computerUseService.CloseRoundByID(context.Background(), roundID); err != nil {
			logger.Warn("Computer Use round 收尾失败", "round_id", roundID, "err", err)
		}
	})
	if strings.TrimSpace(cfg.ControlURL) != "" &&
		!strings.EqualFold(strings.TrimSpace(cfg.AppMode), "desktop") {
		authService = authsvc.NewControlAuthority(cfg, db, nil)
	} else {
		authService = authsvc.NewLocalAuthority(cfg.DatabaseDriver, db, nil)
	}
	sharedWorkspaceService.SetRuntimeSessionCloser(runtimeManager)
	goalService.SetPreviewFiller(titleService)
	goalObjectiveService := goalobjectivesvc.NewService(providerService, preferencesService)
	goalObjectiveService.SetConversationResolvers(core.Agent, core.Room)
	goalService.SetObjectiveRewriter(goalObjectiveService)
	goalService.SetExternalMutationAccountant(runtimeManager)
	core.Agent.SetGoalCleaner(goalService)
	core.Room.SetGoalCleaner(goalService)
	core.Deletion.SetGoalCleaner(goalService)
	core.Room.SetRuntimeManager(runtimeManager)
	core.Session.SetRuntimeManager(runtimeManager)
	channelRouter := channels.NewRouter(cfg, db, core.Agent, permission)
	channelRouter.SetSessionProjectionResolver(core.Session)
	channelRouter.SetLogger(logger.With("component", "channels"))
	channelControl := channels.NewControlService(cfg, db, core.Agent, channelRouter)
	channelControl.SetRoomService(core.Room)
	core.Session.SetExternalSessionIdentityResolver(channelControl)
	core.Room.SetSessionArtifactDeletionCoordinator(core.Session)
	core.Agent.SetDeletionCoordinator(newAgentDeletionCoordinator(channelControl, runtimeManager))
	queueAdmissionRepository := queueadmissionstore.NewRepository(cfg, db)
	dmService := dmsvc.NewService(cfg, core.Agent, runtimeManager, permission)
	dmService.SetReplyPreviewRepository(newRoomRepository(cfg, db))
	dmService.SetLogger(logger.With("component", "dm"))
	dmService.SetProviderResolver(providerService)
	dmService.SetPreferences(preferencesService)
	dmService.SetConnectorRuntimeStateLoader(func(
		ctx context.Context,
		ownerUserID string,
	) ([]dmsvc.ConnectorRuntimeState, error) {
		items, err := connectorService.ListConnectors(ctx, ownerUserID, "", "", "available")
		if err != nil {
			return nil, err
		}
		states := make([]dmsvc.ConnectorRuntimeState, 0, len(items))
		for _, item := range items {
			if item.Kind != connectorsvc.ConnectorKindCatalog {
				continue
			}
			states = append(states, dmsvc.ConnectorRuntimeState{
				ConnectorID: item.ConnectorID,
				Configured:  item.ConnectionState == "connected",
			})
		}
		return states, nil
	})
	dmService.SetDesktopAssistState(func(ctx context.Context) (dmsvc.DesktopAssistState, error) {
		if !computerUseService.Enabled() {
			return dmsvc.DesktopAssistState{}, nil
		}
		permissions, err := computerUseService.CheckPermissions(ctx)
		if err != nil {
			return dmsvc.DesktopAssistState{}, err
		}
		return dmsvc.DesktopAssistState{Enabled: true, Missing: computerusesvc.MissingPermissions(permissions)}, nil
	})
	dmService.SetDesktopAssistLook(appruntime.NewDesktopAssistLook(computerUseService, permission))
	dmService.SetUsageRecorder(usageService)
	dmService.SetQuotaChecker(subscriptionService)
	dmService.SetGoalContextProvider(goalService)
	dmService.SetExecutionContextProvider(orchestrationService)
	dmService.SetRuntimeSlashExpander(workGraphWorkflowService)
	dmService.SetScopedSessionRuntimePolicyProvider(workGraphWorkflowService)
	dmService.SetSubagentAdmissionProvider(orchestrationService)
	dmService.SetRuntimeAdmissionResolver(authService)
	dmService.SetQueueAdmissionStore(queueAdmissionRepository)
	dmService.SetInboxStore(inboxstore.NewRepository(cfg, db))
	dmService.SetMainWindowRooms(core.Room)
	dmService.SetRoomSessionStore(newSessionRepository(cfg, db))
	dmService.SetRoomConversationActivityStore(core.Room)
	core.Room.SetConversationSessionForker(dmService)
	workGraphWorkflowService.SetEditorSessionManager(
		appworkgraph.NewEditorSessionManager(dmService, core.Session),
	)
	dmService.SetTitleGenerator(titleService)
	dmService.SetExternalReplyDispatcher(dmExternalReplyDispatcher{router: channelRouter})
	echoService := echosvc.NewService(cfg, core.Agent, core.Session, providerService, preferencesService)
	echoService.SetLogger(logger.With("component", "echo"))
	dmService.SetEchoPolicy(echoService)
	ingressService := channels.NewIngressService(cfg, core.Agent, dmService, channelRouter)
	ingressService.SetLogger(logger.With("component", "channels.ingress"))
	ingressService.SetControlService(channelControl)
	ingressService.SetRoundIndexReader(core.Session.GetSessionRoundIndex)
	ingressService.SetRuntimePermissionContext(permission)
	channelRouter.SetIngress(ingressService)
	roomRealtime := roomrealtime.NewService(cfg, core.Room, core.Agent, runtimeManager, permission)
	submissionSchema, _ := json.Marshal(executionoperation.SubmitWorkInputSchema())
	roomRealtime.SetExecutionSubmissionContract(string(submissionSchema))
	reviewSchema, _ := json.Marshal(executionoperation.ReviewWorkInputSchema())
	roomRealtime.SetExecutionReviewContract(string(reviewSchema))
	ingressService.SetRoomRealtime(roomRealtime)
	roomRealtime.SetReplyPreviewRepository(newRoomRepository(cfg, db))
	roomRealtime.SetLogger(logger.With("component", "room"))
	roomRealtime.SetProviderResolver(providerService)
	roomRealtime.SetPreferences(preferencesService)
	roomRealtime.SetUsageRecorder(usageService)
	roomRealtime.SetQuotaChecker(subscriptionService)
	roomRealtime.SetGoalContextProvider(goalService)
	roomRealtime.SetExecutionContextProvider(orchestrationService)
	roomRealtime.SetRuntimeSlashExpander(workGraphWorkflowService)
	roomRealtime.SetSubagentAdmissionProvider(orchestrationService)
	roomRealtime.SetRuntimeAdmissionResolver(authService)
	roomRealtime.SetQueueAdmissionStore(queueAdmissionRepository)
	roomRealtime.SetTitleGenerator(titleService)
	orchestrationService.SetAssignmentTargetAuthorizer(roomRealtime)
	orchestrationService.SetExecutionDispatchConsumer(roomRealtime)
	orchestrationService.SetExecutionRecoveryConsumer(appexecution.RecoveryConsumer{DM: dmService, Room: roomRealtime})
	scheduledConsumer := appexecution.ScheduledConsumer{DM: dmService, Room: roomRealtime, Goals: goalService}
	orchestrationService.SetScheduledWorkConsumer(scheduledConsumer)
	orchestrationService.SetExecutionReviewDispatchConsumer(scheduledConsumer)
	orchestrationService.SetExecutionCancellationConsumer(
		appexecution.NewCancellationConsumer(roomRealtime, runtimeManager),
	)
	orchestrationService.SetPendingHumanInteractionReader(newExecutionHumanInteractionReader(permission))
	goalService.SetRoomGoalCompletionReadiness(roomRealtime)
	goalService.SetGuidanceDispatcher(appgoal.NewGuidanceDispatcher(runtimeManager, roomRealtime))
	goalService.SetRuntimeInterrupter(appgoal.NewInterruptDispatcher(dmService, roomRealtime))
	automationService := automationsvc.NewService(
		cfg,
		db,
		core.Agent,
		dmService,
		roomRealtime,
		permission,
		workspaceService,
		channelRouter,
	)
	automationService.SetSessionArtifactDeletionCoordinator(core.Session)
	automationService.SetDeliverySessionResolver(core.Session)
	core.Deletion.SetTaskCleaner(automationService)
	core.Agent.SetDeletionLifecycle(core.Session, automationService)
	automationService.SetProviderResolver(providerService)
	automationService.SetConnectorResolver(connectorService)
	automationService.SetDeliveryGrantResolver(channelControl)
	core.Session.SetTaskReferenceResolver(automationService)
	ingressService.SetCommandHandler(automationService)
	automationService.SetLogger(logger.With("component", "automation"))
	dmService.SetResidentScopes(projectService, threadService)
	projectService.SetCoordinatorRuntime(core.Agent, dmService, automationService, threadService)
	threadService.SetRuntime(core.Agent, dmService, projectService, core.Room)
	// 项目协调者与项目线程的 session 目录随项目状态目录存放；transcript 仍在主智能体 workspace 对应的 runtime 目录。
	workspacestore.RegisterProjectSessionResolver(appfs.StateRoot(), threadService)
	deliveryService.SetMainWindow(core.Agent, core.Room, threadService)
	deliveryService.SetProjects(projectService)
	memoryMaintenance := memorymaintenancesvc.NewCoordinator(cfg, core.Agent, providerService, preferencesService, authService, runtimeManager)
	memoryMaintenance.SetProjectMaintenance(projectService, threadService, core.Session)
	memoryMaintenance.SetLogger(logger.With("component", "memory.maintenance"))
	configurationService := configurationsvc.NewService(
		cfg,
		db,
		core.Agent,
		providerService,
		preferencesService,
		channelControl,
		connectorService,
		skillService,
		runtimeManager,
	)
	configurationService.SetSessionControl(core.Session)
	configurationService.SetRoomControl(core.Room, roomRealtime)
	configurationService.SetPrincipalVerifiers(authService, authService)
	configurationRuntimeEnvironmentBuilder := appruntime.NewConfigurationEnvironmentBuilder(
		cfg,
		configurationService,
		core.Agent,
	)
	dmService.SetConfigurationRuntimeEnvironmentBuilder(configurationRuntimeEnvironmentBuilder)
	roomRealtime.SetConfigurationRuntimeEnvironmentBuilder(configurationRuntimeEnvironmentBuilder)
	connectorAuthorization, err := connectorsvc.NewAuthorizationControl(
		connectorService,
		core.Agent,
		runtimeManager,
		authService,
		authService,
	)
	if err != nil {
		logger.Warn("Connector 对话授权未启用", "err", err)
		connectorAuthorization = nil
	}
	channelAuthorization := channelauthorizationsvc.NewService(
		cfg,
		db,
		configurationService,
		authService,
		channelControl,
		nil,
	)
	if err := channelAuthorization.Initialize(context.Background()); err != nil {
		logger.Warn("Channel 对话授权未启用", "err", err)
		_ = channelAuthorization.Close(context.Background())
		channelAuthorization = nil
	}
	if channelAuthorization != nil {
		channelControl.SetChannelLoginAuthorizationCommitGuard(channelAuthorization)
	}
	permission.SetHumanToolApprovalRecorder(appruntime.NewHumanToolApprovalRouter(
		configurationService,
		connectorAuthorization,
	))
	slashCommandCatalog := slashcommandsvc.NewCatalog()
	slashCommandRegistry := slashcommandsvc.NewRegistry()
	if err := slashcommandsvc.RegisterModelCommand(
		slashCommandRegistry,
		slashcommandsvc.ModelCommandDependencies{
			Agents:      core.Agent,
			Sessions:    core.Session,
			Preferences: preferencesService,
			Providers:   providerService,
		},
	); err != nil {
		// 内置命令依赖由组合根静态装配；失败属于启动期编程错误。
		panic(err)
	}
	if err := slashcommandsvc.RegisterGoalCommand(
		slashCommandRegistry,
		slashcommandsvc.GoalCommandDependencies{
			Executor: appgoal.NewCommandRouter(dmService, roomRealtime, goalService),
		},
	); err != nil {
		// 内置命令依赖由组合根静态装配；失败属于启动期编程错误。
		panic(err)
	}

	// 宿主自有工具按 physical round 合并到唯一 nexus MCP；Connector MCP 保持独立生命周期。
	communicationService := communicationsvc.NewService(
		core.Agent, core.Room, roomRealtime, runtimeManager, channelControl,
	)
	imDeliveryStore := imdelivery.NewRepository(cfg, db)
	channelRouter.SetIMDeliverySupport(imDeliveryStore, channelControl)
	communicationService.SetIMDeliveryAdapter(imDeliveryStore, core.Session, channelControl, dmService)
	dmService.SetIMDeliveryStore(imDeliveryStore, communicationService.ValidateIMReply)
	dmService.SetIMAutomationPolicy(automationService.IMFeedbackPolicy)
	communicationService.SetIMAutomationPolicy(automationService.IMFeedbackPolicy)
	terminalService := terminalsvc.NewService(cfg, core.Agent, func(ctx context.Context, ownerUserID string) (bool, error) {
		prefs, err := preferencesService.Get(ctx, ownerUserID)
		if err != nil {
			return false, err
		}
		return prefs.DesktopSandboxEnabled, nil
	})
	terminalService.SetProjects(projectService)
	connectorBuilder := appruntime.NewConnectorBuilder(connectorService)
	builtInTools := appruntime.CombineToolBuilders(
		appruntime.NewCommunicationToolBuilder(
			communicationService,
			roomRealtime,
			core.Agent,
			core.Room.GetRoom,
		),
		appruntime.NewConnectorAuthorizationToolBuilder(connectorAuthorization, core.Agent),
		appruntime.NewChannelAuthorizationToolBuilder(channelAuthorization, core.Agent),
		appruntime.NewVisualizeToolBuilder(),
		appruntime.NewArtifactToolBuilder(workspaceService, deliveryService),
		appruntime.NewImagegenToolBuilder(imagegenService, providerService),
		appruntime.NewBrowserToolBuilder(browserService, workbenchBrowserService, preferencesService),
		appruntime.NewTerminalToolBuilder(cfg, terminalService),
	)
	nexusMCPBuilder := appruntime.NewServerBuilder(
		cfg,
		logger,
		core.Agent,
		automationService,
		explicitGoalCoordinator,
		orchestrationService,
		permission,
		computerUseService,
		dmService,
		threadService,
		builtInTools,
		workGraphWorkflowService,
	)
	dmService.SetMCPServerBuilder(dmsvc.MCPServerBuilder(connectorBuilder))
	roomRealtime.SetMCPServerBuilder(roomrealtime.MCPServerBuilder(connectorBuilder))
	dmService.SetNexusMCPServerBuilder(nexusMCPBuilder)
	roomRealtime.SetNexusMCPServerBuilder(nexusMCPBuilder)
	core.Session.SetRuntimeSettingsPreparationScheduler(dmService)
	core.Session.SetRoomPermissionModeSynchronizer(roomRealtime)

	warnIfProviderMissing(providerService, logger)
	if err := errors.Join(dmService.RequireWiring(), roomRealtime.RequireWiring()); err != nil {
		// 装配缺失是程序错误；在接受任何请求前失败，而不是让业务方法静默降级。
		panic(err)
	}

	return &AppServices{
		DB:                     db,
		Core:                   core,
		Auth:                   authService,
		Provider:               providerService,
		Subscription:           subscriptionService,
		Preferences:            preferencesService,
		Workspace:              workspaceService,
		Terminal:               terminalService,
		SharedWorkspace:        sharedWorkspaceService,
		Project:                projectService,
		Thread:                 threadService,
		Delivery:               deliveryService,
		Skills:                 skillService,
		Connectors:             connectorService,
		ConnectorAuthorization: connectorAuthorization,
		Configuration:          configurationService,
		Launcher:               launcherService,
		Title:                  titleService,
		Usage:                  usageService,
		Permission:             permission,
		Runtime:                runtimeManager,
		Channels:               channelRouter,
		ChannelControl:         channelControl,
		ChannelAuthorization:   channelAuthorization,
		Communication:          communicationService,
		DM:                     dmService,
		Echo:                   echoService,
		Ingress:                ingressService,
		RoomRealtime:           roomRealtime,
		Automation:             automationService,
		Imagegen:               imagegenService,
		Goal:                   goalService,
		GoalCommand:            explicitGoalCoordinator,
		Orchestration:          orchestrationService,
		WorkGraphWorkflow:      workGraphWorkflowService,
		MemoryMaintenance:      memoryMaintenance,
		Browser:                browserService,
		WorkbenchBrowser:       workbenchBrowserService,
		ComputerUse:            computerUseService,
		SlashCatalog:           slashCommandCatalog,
		SlashRegistry:          slashCommandRegistry,
	}
}

// warnIfProviderMissing 在启动期上报 Provider 配置缺口；不阻塞启动，避免空数据库下无法跑迁移/初始化。
func warnIfProviderMissing(svc *providercfg.Service, logger *slog.Logger) {
	state, err := svc.Availability(context.Background())
	if err != nil {
		logger.Warn("无法读取 Provider 配置，跳过启动检查", "err", err)
		return
	}
	switch {
	case state.Total == 0:
		logger.Warn("尚未配置任何 LLM Provider，请前往 Web Settings 或使用 nexusctl 添加；未配置前 Agent 调用会失败")
	case len(state.EnabledList) == 0:
		logger.Warn("已有 Provider 配置但全部处于禁用状态，请到 Settings 启用至少一个 Provider", "total", state.Total)
	case !state.HasDefault:
		logger.Warn("已启用 Provider 但未指定默认项，未显式声明 provider 的 Agent 将报错", "enabled", state.EnabledList)
	default:
		logger.Info("Provider 配置就绪", "enabled", state.EnabledList)
	}
}
