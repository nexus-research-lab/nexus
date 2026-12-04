// INPUT: AppServices 与共享 HTTP API adapter。
// OUTPUT: 含可选 Team gateway、Execution 历史和命名工作图目录管理的完整 handlerSet。
// POS: 领域 service 到 HTTP handler 的唯一装配入口。
package server

import (
	"context"

	"github.com/nexus-research-lab/nexus/internal/app"
	agenthandler "github.com/nexus-research-lab/nexus/internal/handler/agent"
	authhandler "github.com/nexus-research-lab/nexus/internal/handler/auth"
	automationhandler "github.com/nexus-research-lab/nexus/internal/handler/automation"
	browserhandler "github.com/nexus-research-lab/nexus/internal/handler/browser"
	capabilityhandler "github.com/nexus-research-lab/nexus/internal/handler/capability"
	channelhandler "github.com/nexus-research-lab/nexus/internal/handler/channel"
	computerusehandler "github.com/nexus-research-lab/nexus/internal/handler/computeruse"
	connectorhandler "github.com/nexus-research-lab/nexus/internal/handler/connector"
	corehandler "github.com/nexus-research-lab/nexus/internal/handler/core"
	deliveryhandler "github.com/nexus-research-lab/nexus/internal/handler/delivery"
	echohandler "github.com/nexus-research-lab/nexus/internal/handler/echo"
	executionhandler "github.com/nexus-research-lab/nexus/internal/handler/execution"
	goalhandler "github.com/nexus-research-lab/nexus/internal/handler/goal"
	launcherhandler "github.com/nexus-research-lab/nexus/internal/handler/launcher"
	projecthandler "github.com/nexus-research-lab/nexus/internal/handler/project"
	providerhandler "github.com/nexus-research-lab/nexus/internal/handler/provider"
	roomhandler "github.com/nexus-research-lab/nexus/internal/handler/room"
	handlershared "github.com/nexus-research-lab/nexus/internal/handler/shared"
	sharedworkspacehandler "github.com/nexus-research-lab/nexus/internal/handler/sharedworkspace"
	skillhandler "github.com/nexus-research-lab/nexus/internal/handler/skill"
	subscriptionhandler "github.com/nexus-research-lab/nexus/internal/handler/subscription"
	teamhandler "github.com/nexus-research-lab/nexus/internal/handler/team"
	terminalhandler "github.com/nexus-research-lab/nexus/internal/handler/terminal"
	threadhandler "github.com/nexus-research-lab/nexus/internal/handler/thread"
	handlerwebsocket "github.com/nexus-research-lab/nexus/internal/handler/websocket"
	workbenchbrowserhandler "github.com/nexus-research-lab/nexus/internal/handler/workbenchbrowser"
	workspacehandler "github.com/nexus-research-lab/nexus/internal/handler/workspace"
	authsvc "github.com/nexus-research-lab/nexus/internal/service/auth"
)

type handlerSet struct {
	auth             *authhandler.Handlers
	core             *corehandler.Handlers
	agent            *agenthandler.Handlers
	room             *roomhandler.Handlers
	capability       *capabilityhandler.Handlers
	skill            *skillhandler.Handlers
	connector        *connectorhandler.Handlers
	channel          *channelhandler.Handlers
	computerUse      *computerusehandler.Handlers
	automation       *automationhandler.Handlers
	provider         *providerhandler.Handlers
	subscription     *subscriptionhandler.Handlers
	goal             *goalhandler.Handlers
	execution        *executionhandler.Handlers
	echo             *echohandler.Handlers
	launcher         *launcherhandler.Handlers
	workspace        *workspacehandler.Handlers
	terminal         *terminalhandler.Handlers
	sharedWorkspace  *sharedworkspacehandler.Handlers
	project          *projecthandler.Handlers
	thread           *threadhandler.Handlers
	delivery         *deliveryhandler.Handlers
	team             *teamhandler.Handlers
	websocket        *handlerwebsocket.Handler
	browser          *browserhandler.Handler
	workbenchBrowser *workbenchbrowserhandler.Handler
}

func newHandlerSet(
	api *handlershared.API,
	services *app.AppServices,
	websocketHandler *handlerwebsocket.Handler,
	allowedWebSocketOrigins []string,
) handlerSet {
	core := corehandler.New(
		api,
		services.Core.Agent,
		services.Provider,
		services.Preferences,
	)
	core.SetRuntimeManager(services.Runtime)
	core.SetSharedWorkspaces(services.SharedWorkspace)
	if services.WorkGraphWorkflow != nil {
		services.WorkGraphWorkflow.SetChangeNotifier(func(
			ctx context.Context,
			ownerUserID string,
		) {
			websocketHandler.BroadcastDirectoryChanged(
				ctx,
				"workgraph_distillation_changed",
				map[string]any{"owner_user_id": ownerUserID},
			)
		})
	}
	return handlerSet{
		auth: authhandler.New(api, services.Auth, services.Usage, services.Subscription),
		core: core,
		agent: agenthandler.New(
			api,
			services.Core.Agent,
			services.Core.Session,
			services.Runtime,
			services.RoomRealtime,
			services.Communication,
			websocketHandler.BroadcastDirectoryChanged,
			services.Preferences,
		),
		room: roomhandler.New(
			api,
			services.Core.Room,
			services.RoomRealtime,
			services.Core.Session,
			websocketHandler.BroadcastRoomEvent,
			websocketHandler.BroadcastRoomResyncRequired,
			websocketHandler.RemoveRoom,
			websocketHandler.BroadcastDirectoryChanged,
		),
		capability:       capabilityhandler.New(api, services.Skills, services.Connectors, services.Automation, services.ChannelControl, services.WorkGraphWorkflow),
		skill:            skillhandler.New(api, services.Skills),
		connector:        connectorhandler.New(api, services.Connectors),
		channel:          channelhandler.New(api, services.Ingress, services.ChannelControl),
		computerUse:      computerusehandler.New(api, services.ComputerUse),
		automation:       automationhandler.New(api, services.Automation),
		provider:         providerhandler.New(api, services.Provider, services.Preferences),
		subscription:     subscriptionhandler.New(api, services.Subscription),
		goal:             goalhandler.New(api, services.Goal),
		execution:        executionhandler.New(api, services.Orchestration, services.WorkGraphWorkflow),
		echo:             echohandler.New(api, services.Echo),
		launcher:         launcherhandler.New(api, services.Launcher),
		workspace:        workspacehandler.New(api, services.Workspace),
		terminal:         terminalhandler.New(api, services.Terminal, allowedWebSocketOrigins),
		sharedWorkspace:  sharedworkspacehandler.New(api, services.SharedWorkspace),
		project:          projecthandler.New(api, services.Project),
		thread:           threadhandler.New(api, services.Thread),
		delivery:         deliveryhandler.New(api, services.Delivery),
		team:             newTeamHandler(api, services),
		websocket:        websocketHandler,
		browser:          browserhandler.New(api, services.Browser),
		workbenchBrowser: workbenchbrowserhandler.New(services.WorkbenchBrowser, allowedWebSocketOrigins),
	}
}

func newTeamHandler(api *handlershared.API, services *app.AppServices) *teamhandler.Handlers {
	if services == nil || services.Relay == nil {
		return nil
	}
	control, ok := services.Auth.(*authsvc.ControlAuthority)
	if !ok {
		return nil
	}
	return teamhandler.New(api, control, services.Relay)
}
