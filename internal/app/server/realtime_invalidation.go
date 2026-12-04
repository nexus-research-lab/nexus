// INPUT: 已装配的核心/automation/configuration 服务与 websocket broadcaster。
// OUTPUT: Session、conversation 标题、定时任务、Channel 控制状态、Agent 私域、线程（主窗口与项目）与 Room 配置变更的实时失效通知绑定。
// POS: 各服务领域事件到前端实时刷新投影的统一应用装配点。
package server

import (
	"context"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/app"
	automationdomain "github.com/nexus-research-lab/nexus/internal/automation/types"
	"github.com/nexus-research-lab/nexus/internal/handler/websocket"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	automationsvc "github.com/nexus-research-lab/nexus/internal/service/automation"
	sessionsvc "github.com/nexus-research-lab/nexus/internal/service/session"
)

func configureRealtimeInvalidation(
	services *app.AppServices,
	broadcaster *websocket.Handler,
) {
	if services == nil || broadcaster == nil {
		return
	}
	if services.Core != nil && services.Core.Session != nil {
		services.Core.Session.SetDirectoryNotifier(sessionsvc.DirectoryNotifierFunc(
			func(ctx context.Context, reason string, session protocol.Session) {
				broadcaster.BroadcastDirectoryChanged(ctx, reason, map[string]any{
					"agent_id":    strings.TrimSpace(session.AgentID),
					"session_key": strings.TrimSpace(session.SessionKey),
				})
			},
		))
	}
	if services.Title != nil {
		services.Title.SetRoomResyncBroadcaster(broadcaster)
	}
	if services.Automation != nil {
		services.Automation.SetTaskEventNotifier(automationsvc.TaskEventNotifierFunc(
			func(ctx context.Context, event automationdomain.ScheduledTaskEvent) {
				broadcaster.BroadcastScheduledTaskChanged(ctx, event)
			},
		))
		services.Automation.SetPermissionSessionEventNotifier(broadcaster)
	}
	if services.ChannelControl != nil {
		services.ChannelControl.SetControlChangeNotifier(func(ctx context.Context, _ string) {
			broadcaster.BroadcastResourceChanged(ctx, protocol.ResourceChannelControl, nil)
		})
	}
	if services.RoomRealtime != nil {
		services.RoomRealtime.SetPrivateDomainNotifier(func(ctx context.Context, agentIDs []string) {
			broadcaster.BroadcastResourceChanged(ctx, protocol.ResourceAgentPrivateDomain, map[string]any{
				"agent_ids": agentIDs,
			})
		})
	}
	if services.Thread != nil {
		services.Thread.SetChangedNotifier(func(ctx context.Context, _ string, scope protocol.ThreadScope) {
			broadcaster.BroadcastResourceChanged(ctx, protocol.ResourceThreads, map[string]any{
				"scope":      scope.Kind,
				"project_id": scope.ProjectID,
			})
		})
	}
	if services.Delivery != nil {
		services.Delivery.SetChangedNotifier(func(ctx context.Context, _ string) {
			broadcaster.BroadcastResourceChanged(ctx, protocol.ResourceDeliverables, map[string]any{
				"scope": "main",
			})
		})
	}
	if services.Configuration != nil {
		services.Configuration.SetNotifier(configurationRealtimeNotifier{broadcaster: broadcaster})
	}
}
