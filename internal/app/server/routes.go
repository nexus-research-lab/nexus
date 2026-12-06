// INPUT: 已装配的 HTTP handlers 与统一 API prefix。
// OUTPUT: 核心、可选 Team、Session、Room、能力和 Web 路由表。
// POS: app 层唯一 HTTP route composition root。
package server

import (
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"

	"github.com/go-chi/chi/v5/middleware"

	appruntime "github.com/nexus-research-lab/nexus/internal/app/runtime"
	handlershared "github.com/nexus-research-lab/nexus/internal/handler/shared"
	terminalsvc "github.com/nexus-research-lab/nexus/internal/service/terminal"
)

// mountRoutes 按功能域挂载全部 HTTP 路由。
func (s *Server) mountRoutes() {
	s.router.Post(
		s.prefixPath("/internal/runtime/configuration"),
		appruntime.NewConfigurationHandler(s.services.Configuration, s.services.Permission),
	)
	if s.handlers.browser != nil {
		s.router.Get(
			s.prefixPath("/internal/browser/status"),
			s.handlers.browser.HandleStatus,
		)
		s.router.Get(
			s.prefixPath("/internal/browser/ws"),
			s.handlers.browser.HandleWebSocket,
		)
	}
	s.mountCoreRoutes()
	s.mountRemoteGateway()
	s.mountTeamRoutes()
	s.mountTeamNodeRoutes()
	s.mountProviderRoutes()
	s.mountAdminRoutes()
	s.mountSharedWorkspaceRoutes()
	s.mountProjectRoutes()
	s.mountAgentRoutes()
	s.mountRoomRoutes()
	s.mountCapabilityRoutes()
	s.mountGoalRoutes()
	s.mountExecutionRoutes()
	s.mountPlaceholderRoutes()
	s.mountWebAppRoutes()
}

// mountRemoteGateway 让 Desktop WebView 同源使用线上账号与 Team 能力。
func (s *Server) mountRemoteGateway() {
	if !strings.EqualFold(strings.TrimSpace(s.config.AppMode), "desktop") ||
		strings.TrimSpace(s.config.RemoteURL) == "" {
		return
	}
	target, err := url.Parse(strings.TrimRight(strings.TrimSpace(s.config.RemoteURL), "/"))
	if err != nil || target.Host == "" || (target.Scheme != "http" && target.Scheme != "https") {
		s.api.BaseLogger().Error("Desktop 线上服务地址无效", "remote_url", s.config.RemoteURL)
		return
	}
	s.mountRemoteProxy(target, "/auth/v1", true)
	if !s.config.MultiplayerDisabled {
		s.mountRemoteProxy(target, s.prefixPath("/team"), false)
	}
}

func (s *Server) mountRemoteProxy(target *url.URL, path string, rewriteSessionCookie bool) {
	proxy := httputil.NewSingleHostReverseProxy(target)
	director := proxy.Director
	proxy.Director = func(request *http.Request) {
		director(request)
		stripDesktopCredential(request)
		request.Host = target.Host
		if strings.TrimSpace(request.Header.Get("Origin")) != "" {
			request.Header.Set("Origin", target.Scheme+"://"+target.Host)
		}
		request.Header.Set("X-Forwarded-Proto", target.Scheme)
	}
	proxy.ModifyResponse = func(response *http.Response) error {
		if !rewriteSessionCookie {
			return nil
		}
		cookies := response.Cookies()
		if len(cookies) == 0 {
			return nil
		}
		response.Header.Del("Set-Cookie")
		for _, cookie := range cookies {
			if cookie.Name == s.config.AuthSessionCookieName {
				cookie.Domain = ""
				cookie.Secure = false
				cookie.SameSite = http.SameSiteLaxMode
			}
			response.Header.Add("Set-Cookie", cookie.String())
		}
		return nil
	}
	handler := http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		if request.Method != http.MethodGet && !sameOriginRequest(request) {
			s.api.WriteFailure(writer, http.StatusForbidden, "请求来源无效")
			return
		}
		proxy.ServeHTTP(writer, request)
	})
	s.router.Mount(
		path,
		handlershared.DesktopSessionTokenMiddleware(
			s.api,
			s.config.DesktopSessionToken,
			path,
		)(handler),
	)
}

func stripDesktopCredential(request *http.Request) {
	request.Header.Del(handlershared.DesktopSessionTokenHeader)
	request.Header.Del("Sec-WebSocket-Protocol")
	cookies := request.Cookies()
	request.Header.Del("Cookie")
	for _, cookie := range cookies {
		if cookie.Name != handlershared.DesktopSessionTokenCookie {
			request.AddCookie(cookie)
		}
	}
}

func sameOriginRequest(request *http.Request) bool {
	origin, err := url.Parse(strings.TrimSpace(request.Header.Get("Origin")))
	if err != nil || origin.Scheme == "" || origin.Host == "" || origin.User != nil {
		return false
	}
	scheme := "http"
	if request.TLS != nil {
		scheme = "https"
	}
	return strings.EqualFold(origin.Scheme, scheme) && strings.EqualFold(origin.Host, request.Host)
}

// mountTeamRoutes 仅在 Web Control 与 Relay 均已装配时挂载多人 Team gateway。
func (s *Server) mountTeamRoutes() {
	// Desktop 由远端 Gateway 返回部署能力；本机显式关闭时不访问远端。
	if !s.config.MultiplayerDisabled && strings.EqualFold(strings.TrimSpace(s.config.AppMode), "desktop") && strings.TrimSpace(s.config.RemoteURL) != "" {
		return
	}
	enabled := !s.config.MultiplayerDisabled && s.config.RelayURL != "" && s.handlers.team != nil
	s.router.Get(s.prefixPath("/team/capabilities"), func(writer http.ResponseWriter, request *http.Request) {
		writer.Header().Set("Cache-Control", "no-store")
		s.api.WriteSuccess(writer, map[string]bool{"enabled": enabled})
	})
	if !enabled {
		return
	}
	s.router.Get(s.prefixPath("/team/rooms"), s.handlers.team.HandleListRooms)
	s.router.Post(s.prefixPath("/team/rooms/{room_id}/deliveries/{delivery_id}/cancel"), s.handlers.team.HandleCancelDelivery)
	s.router.Get(s.prefixPath("/team/commands"), s.handlers.team.HandleCommands)
	s.router.Post(s.prefixPath("/team/rooms"), s.handlers.team.HandleCreateRoom)
	s.router.Get(s.prefixPath("/team/invitations"), s.handlers.team.HandleListInvitations)
	s.router.Put(s.prefixPath("/team/rooms/{room_id}/read-state"), s.handlers.team.HandleMarkRead)
	s.router.Get(s.prefixPath("/team/rooms/{room_id}/members"), s.handlers.team.HandleRoomMembers)
	s.router.Get(s.prefixPath("/team/rooms/{room_id}/deliveries"), s.handlers.team.HandleRoomDeliveryStatuses)
	s.router.Get(s.prefixPath("/team/rooms/{room_id}"), s.handlers.team.HandleGetRoom)
	s.router.Get(s.prefixPath("/team/rooms/{room_id}/files"), s.handlers.team.HandleRoomFiles)
	s.router.Post(s.prefixPath("/team/rooms/{room_id}/files"), s.handlers.team.HandleRoomFiles)
	s.router.Get(s.prefixPath("/team/rooms/{room_id}/files/{file_id}"), s.handlers.team.HandleRoomFiles)
	s.router.Post(s.prefixPath("/team/rooms/{room_id}/invitations"), s.handlers.team.HandleInviteMember)
	s.router.Post(s.prefixPath("/team/rooms/{room_id}/agents"), s.handlers.team.HandleAddAgent)
	s.router.Delete(s.prefixPath("/team/rooms/{room_id}/agents/{agent_id}"), s.handlers.team.HandleRemoveAgent)
	s.router.Patch(s.prefixPath("/team/rooms/{room_id}/agents/{agent_id}"), s.handlers.team.HandleUpdateAgent)
	s.router.Patch(s.prefixPath("/team/rooms/{room_id}"), s.handlers.team.HandleUpdateRoom)
	s.router.Post(s.prefixPath("/team/rooms/{room_id}/invitations/accept"), s.handlers.team.HandleAcceptInvitation)
	s.router.Post(s.prefixPath("/team/rooms/{room_id}/invitations/reject"), s.handlers.team.HandleRejectInvitation)
	s.router.Delete(s.prefixPath("/team/rooms/{room_id}/invitations/{user_id}"), s.handlers.team.HandleRevokeInvitation)
	s.router.Patch(s.prefixPath("/team/rooms/{room_id}/members/{user_id}"), s.handlers.team.HandleUpdateMember)
	s.router.Post(s.prefixPath("/team/rooms/{room_id}/transfer"), s.handlers.team.HandleTransferOwnership)
	s.router.Post(
		s.prefixPath("/team/conversations/{conversation_id}/messages"),
		s.handlers.team.HandlePostMessage,
	)
	s.router.Get(
		s.prefixPath("/team/conversations/{conversation_id}/snapshot"),
		s.handlers.team.HandleSnapshot,
	)
	s.router.Get(
		s.prefixPath("/team/sync-streams/{stream_id}/difference"),
		s.handlers.team.HandleDifference,
	)
	s.router.Get(s.prefixPath("/team/stream"), s.handlers.team.HandleStream)
}

// mountProjectRoutes 挂载 Project：一个人在一个工作目录里的长期工作。
func (s *Server) mountProjectRoutes() {
	s.router.Get(s.prefixPath("/projects"), s.handlers.project.HandleList)
	s.router.Post(s.prefixPath("/projects"), s.handlers.project.HandleCreate)
	s.router.Get(s.prefixPath("/projects/work-dir-candidates"), s.handlers.project.HandleListWorkDirCandidates)
	s.router.Post(s.prefixPath("/projects/work-dir-candidates"), s.handlers.project.HandleCreateWorkDirCandidate)
	s.router.Get(s.prefixPath("/projects/{project_id}"), s.handlers.project.HandleGet)
	s.router.Patch(s.prefixPath("/projects/{project_id}"), s.handlers.project.HandleUpdate)
	s.router.Delete(s.prefixPath("/projects/{project_id}"), s.handlers.project.HandleDelete)
	s.router.Get(s.prefixPath("/projects/{project_id}/context-items"), s.handlers.project.HandleListContextItems)
	s.router.Post(s.prefixPath("/projects/{project_id}/context-items"), s.handlers.project.HandleUploadContextItem)
	s.router.Delete(
		s.prefixPath("/projects/{project_id}/context-items/{item_id}"),
		s.handlers.project.HandleDeleteContextItem,
	)
	s.router.Get(s.prefixPath("/projects/{project_id}/threads"), s.handlers.thread.HandleListProject)
	s.router.Post(s.prefixPath("/projects/{project_id}/threads/{thread_id}/close"), s.handlers.thread.HandleCloseProject)
	s.router.Get(s.prefixPath("/projects/{project_id}/deliverables"), s.handlers.delivery.HandleListProject)
	s.router.Get(s.prefixPath("/main/threads"), s.handlers.thread.HandleListMain)
	s.router.Get(s.prefixPath("/main/deliverables"), s.handlers.delivery.HandleListMain)
	s.router.Post(s.prefixPath("/main/threads"), s.handlers.thread.HandleStartMain)
	s.router.Post(s.prefixPath("/main/threads/{thread_id}/close"), s.handlers.thread.HandleCloseMain)
	s.router.Get(s.prefixPath("/projects/{project_id}/files/tree"), s.handlers.project.HandleListWorkDir)
	s.router.Get(s.prefixPath("/projects/{project_id}/files/search"), s.handlers.project.HandleSearchWorkDir)
	s.router.Get(s.prefixPath("/projects/{project_id}/files/file"), s.handlers.project.HandleWorkDirFile)
	s.router.Put(s.prefixPath("/projects/{project_id}/files/file"), s.handlers.project.HandleUpdateWorkDirFile)
	s.router.Post(s.prefixPath("/projects/{project_id}/files/entry"), s.handlers.project.HandleCreateWorkDirEntry)
	s.router.Patch(s.prefixPath("/projects/{project_id}/files/entry"), s.handlers.project.HandleRenameWorkDirEntry)
	s.router.Delete(s.prefixPath("/projects/{project_id}/files/entry"), s.handlers.project.HandleDeleteWorkDirEntry)
	s.router.Post(s.prefixPath("/projects/{project_id}/files/upload"), s.handlers.project.HandleUploadWorkDirFile)
	s.router.Get(s.prefixPath("/projects/{project_id}/files/download"), s.handlers.project.HandleDownloadWorkDirFile)
	s.router.Post(s.prefixPath("/projects/{project_id}/files/reveal"), s.handlers.project.HandleRevealWorkDirFile)
	s.router.Get(s.prefixPath("/projects/{project_id}/memory"), s.handlers.project.HandleMemory)
	s.router.Delete(s.prefixPath("/projects/{project_id}/memory"), s.handlers.project.HandleDeleteMemory)
	s.router.Get(s.prefixPath("/projects/{project_id}/memory/file"), s.handlers.project.HandleMemoryFile)
	s.router.Put(s.prefixPath("/projects/{project_id}/memory/file"), s.handlers.project.HandleUpdateMemoryFile)
}

// mountSharedWorkspaceRoutes 挂载 shared workspace ACL 控制面。
func (s *Server) mountSharedWorkspaceRoutes() {
	s.router.Get(s.prefixPath("/shared-workspaces"), s.handlers.sharedWorkspace.HandleList)
	s.router.Post(s.prefixPath("/shared-workspaces"), s.handlers.sharedWorkspace.HandleEnsure)
	s.router.Put(
		s.prefixPath("/shared-workspaces/{shared_workspace_id}/members/{owner_user_id}"),
		s.handlers.sharedWorkspace.HandleGrantMember,
	)
}

// mountAdminRoutes 挂载管理员运营接口。
func (s *Server) mountAdminRoutes() {
	s.router.Get(s.prefixPath("/admin/subscription/usage"), s.handlers.subscription.HandleUsage)
	s.router.Get(s.prefixPath("/admin/subscription/providers"), s.handlers.provider.HandleListSubscriptionProviderConfigs)
	s.router.Post(s.prefixPath("/admin/subscription/providers"), s.handlers.provider.HandleCreateSubscriptionProviderConfig)
	s.router.Post(s.prefixPath("/admin/subscription/providers/{provider}/models/fetch"), s.handlers.provider.HandleFetchSubscriptionProviderModels)
	s.router.Put(s.prefixPath("/admin/subscription/providers/{provider}/models/{model_id}"), s.handlers.provider.HandleUpdateSubscriptionProviderModel)
	s.router.Delete(s.prefixPath("/admin/subscription/providers/{provider}/models/{model_id}"), s.handlers.provider.HandleDeleteSubscriptionProviderModel)
	s.router.Post(s.prefixPath("/admin/subscription/providers/{provider}/models/{model_id}/default"), s.handlers.provider.HandleSetSubscriptionDefaultProviderModel)
	s.router.Post(s.prefixPath("/admin/subscription/providers/{provider}/test"), s.handlers.provider.HandleTestSubscriptionProviderConfig)
	s.router.Post(s.prefixPath("/admin/subscription/providers/{provider}/models/{model_id}/test"), s.handlers.provider.HandleTestSubscriptionProviderModel)
	s.router.Put(s.prefixPath("/admin/subscription/providers/{provider}"), s.handlers.provider.HandleUpdateSubscriptionProviderConfig)
	s.router.Delete(s.prefixPath("/admin/subscription/providers/{provider}"), s.handlers.provider.HandleDeleteSubscriptionProviderConfig)
}

// prefixPath 返回带 config.APIPrefix 前缀的完整路径。
func (s *Server) prefixPath(p string) string {
	return s.config.APIPrefix + p
}

// mountCoreRoutes 挂载 HTTP 基础能力路由。
func (s *Server) mountCoreRoutes() {
	s.router.Get(s.prefixPath("/health"), s.handlers.core.HandleHealth)
	s.router.Get(s.prefixPath("/system/version"), s.handlers.core.HandleSystemVersion)
	s.router.Get(s.prefixPath("/auth/status"), s.handlers.auth.HandleAuthStatus)
	s.router.Get(s.prefixPath("/runtime/options"), s.handlers.core.HandleRuntimeOptions)
	s.router.Get(s.prefixPath("/settings/profile"), s.handlers.auth.HandlePersonalProfile)
	if strings.EqualFold(strings.TrimSpace(s.config.AppMode), "desktop") {
		s.router.Patch(s.prefixPath("/settings/profile"), s.handlers.auth.HandleUpdatePersonalProfile)
	}
	s.router.Get(s.prefixPath("/settings/preferences"), s.handlers.core.HandleGetPreferences)
	s.router.Patch(s.prefixPath("/settings/preferences"), s.handlers.core.HandleUpdatePreferences)
	s.router.Get(s.prefixPath("/settings/echo"), s.handlers.echo.HandleGetEcho)
	s.router.Put(s.prefixPath("/settings/echo"), s.handlers.echo.HandleUpdateEcho)
	s.router.Get(s.prefixPath("/settings/runtime/nxs/status"), s.handlers.core.HandleNXSRuntimeStatus)
	s.router.Get(s.prefixPath("/settings/runtime/computer-use"), s.handlers.computerUse.HandleStatus)
	s.router.Post(s.prefixPath("/settings/runtime/computer-use/install"), s.handlers.computerUse.HandleInstall)
	s.router.Post(s.prefixPath("/settings/runtime/computer-use/enable"), s.handlers.computerUse.HandleEnable)
	s.router.Post(s.prefixPath("/settings/runtime/computer-use/disable"), s.handlers.computerUse.HandleDisable)
	s.router.Post(s.prefixPath("/settings/runtime/computer-use/permissions/check"), s.handlers.computerUse.HandleCheckPermissions)
	s.router.Get(s.prefixPath("/chat/ws"), s.handlers.websocket.HandleWebSocket)
}

// mountProviderRoutes 挂载 Provider 配置与模型管理路由。
func (s *Server) mountProviderRoutes() {
	s.router.Get(s.prefixPath("/settings/provider-presets"), s.handlers.provider.HandleListProviderPresets)
	s.router.Get(s.prefixPath("/settings/providers"), s.handlers.provider.HandleListProviderConfigs)
	s.router.Get(s.prefixPath("/settings/providers/options"), s.handlers.provider.HandleListProviderOptions)
	s.router.Post(s.prefixPath("/settings/provider-imports/cc-switch/preview"), s.handlers.provider.HandlePreviewCCSwitch)
	s.router.Post(s.prefixPath("/settings/provider-imports/cc-switch/sync"), s.handlers.provider.HandleSyncCCSwitch)
	s.router.Post(s.prefixPath("/settings/providers"), s.handlers.provider.HandleCreateProviderConfig)
	s.router.Post(s.prefixPath("/settings/providers/{provider}/models/fetch"), s.handlers.provider.HandleFetchProviderModels)
	s.router.Put(s.prefixPath("/settings/providers/{provider}/models/{model_id}"), s.handlers.provider.HandleUpdateProviderModel)
	s.router.Delete(s.prefixPath("/settings/providers/{provider}/models/{model_id}"), s.handlers.provider.HandleDeleteProviderModel)
	s.router.Post(s.prefixPath("/settings/providers/{provider}/models/{model_id}/default"), s.handlers.provider.HandleSetDefaultProviderModel)
	s.router.Post(s.prefixPath("/settings/providers/{provider}/test"), s.handlers.provider.HandleTestProviderConfig)
	s.router.Post(s.prefixPath("/settings/providers/{provider}/models/{model_id}/test"), s.handlers.provider.HandleTestProviderModel)
	s.router.Put(s.prefixPath("/settings/providers/{provider}"), s.handlers.provider.HandleUpdateProviderConfig)
	s.router.Delete(s.prefixPath("/settings/providers/{provider}"), s.handlers.provider.HandleDeleteProviderConfig)
}

// mountAgentRoutes 挂载 Agent、Session 与工作区相关路由。
func (s *Server) mountAgentRoutes() {
	s.router.Get(s.prefixPath("/agents"), s.handlers.agent.HandleListAgents)
	s.router.Post(s.prefixPath("/agents"), s.handlers.agent.HandleCreateAgent)
	s.router.Get(s.prefixPath("/agents/profile-template"), s.handlers.agent.HandleGetAgentProfileTemplate)
	s.router.Get(s.prefixPath("/agents/validate/name"), s.handlers.agent.HandleValidateAgentName)
	s.router.Get(s.prefixPath("/agents/create-requests/{creation_request_id}"), s.handlers.agent.HandleGetAgentCreationRequest)
	s.router.Get(s.prefixPath("/agents/{agent_id}"), s.handlers.agent.HandleGetAgent)
	s.router.Patch(s.prefixPath("/agents/{agent_id}"), s.handlers.agent.HandleUpdateAgent)
	s.router.Delete(s.prefixPath("/agents/{agent_id}"), s.handlers.agent.HandleDeleteAgent)
	s.router.Get(s.prefixPath("/agents/{agent_id}/contacts"), s.handlers.agent.HandleListAgentContacts)
	s.router.Post(s.prefixPath("/agents/{agent_id}/contacts"), s.handlers.agent.HandleAddAgentContact)
	s.router.Delete(s.prefixPath("/agents/{agent_id}/contacts/{contact_agent_id}"), s.handlers.agent.HandleDeleteAgentContact)
	s.router.Post(s.prefixPath("/agents/{agent_id}/contacts/{contact_agent_id}/channel"), s.handlers.agent.HandleOpenAgentContactChannel)
	s.router.Post(s.prefixPath("/agents/{agent_id}/communications/messages"), s.handlers.agent.HandleSendAgentCommunicationMessage)
	s.router.Get(s.prefixPath("/agents/{agent_id}/sessions"), s.handlers.agent.HandleListAgentSessions)
	s.router.Get(s.prefixPath("/agents/{agent_id}/private-domain/threads"), s.handlers.room.HandleListAgentPrivateThreads)
	s.router.Get(s.prefixPath("/agents/{agent_id}/private-domain/threads/{thread_id}/events"), s.handlers.room.HandleListAgentPrivateEvents)
	s.router.Get(s.prefixPath("/agents/{agent_id}/workspace/files"), s.handlers.workspace.HandleWorkspaceFiles)
	s.router.Get(s.prefixPath("/agents/{agent_id}/workspace/tree"), s.handlers.workspace.HandleWorkspaceTree)
	s.router.Get(s.prefixPath("/agents/{agent_id}/workspace/search"), s.handlers.workspace.HandleWorkspaceSearch)
	s.router.Post(s.prefixPath("/agents/{agent_id}/workspace/stat"), s.handlers.workspace.HandleWorkspaceStat)
	s.router.Get(s.prefixPath("/agents/{agent_id}/workspace/memory"), s.handlers.workspace.HandleWorkspaceMemory)
	s.router.Delete(s.prefixPath("/agents/{agent_id}/workspace/memory"), s.handlers.workspace.HandleDeleteWorkspaceMemory)
	s.router.Get(s.prefixPath("/agents/{agent_id}/workspace/file"), s.handlers.workspace.HandleWorkspaceFile)
	s.router.Put(s.prefixPath("/agents/{agent_id}/workspace/file"), s.handlers.workspace.HandleUpdateWorkspaceFile)
	s.router.Post(s.prefixPath("/agents/{agent_id}/workspace/upload"), s.handlers.workspace.HandleUploadWorkspaceFile)
	s.router.Post(s.prefixPath("/agents/{agent_id}/workspace/reveal"), s.handlers.workspace.HandleRevealWorkspaceFile)
	s.router.Get(s.prefixPath("/agents/{agent_id}/workspace/download"), s.handlers.workspace.HandleDownloadWorkspaceFile)
	s.router.Post(s.prefixPath("/agents/{agent_id}/workspace/entry"), s.handlers.workspace.HandleCreateWorkspaceEntry)
	s.router.Patch(s.prefixPath("/agents/{agent_id}/workspace/entry"), s.handlers.workspace.HandleRenameWorkspaceEntry)
	s.router.Delete(s.prefixPath("/agents/{agent_id}/workspace/entry"), s.handlers.workspace.HandleDeleteWorkspaceEntry)
	// 交互式终端只属于桌面 App：网页部署不挂载这些路由，浏览器无法在服务器上开 Shell。
	if s.desktopTerminalAllowed() {
		s.router.Post(s.prefixPath("/agents/{agent_id}/terminals"), s.handlers.terminal.HandleCreateTerminal)
		s.router.Get(s.prefixPath("/agents/{agent_id}/terminals"), s.handlers.terminal.HandleListTerminals)
		s.router.Delete(s.prefixPath("/agents/{agent_id}/terminals/{terminal_id}"), s.handlers.terminal.HandleCloseTerminal)
		s.router.Get(s.prefixPath("/ws/terminals/{terminal_id}"), s.handlers.terminal.HandleTerminalWebSocket)
		if s.handlers.workbenchBrowser != nil {
			s.router.Get(s.prefixPath("/ws/workbench-browser"), s.handlers.workbenchBrowser.HandleWebSocket)
		}
	}
	s.router.Get(s.prefixPath("/agents/{agent_id}/skills"), s.handlers.skill.HandleAgentSkills)
	s.router.Post(s.prefixPath("/agents/{agent_id}/skills"), s.handlers.skill.HandleInstallAgentSkill)
	s.router.Patch(s.prefixPath("/agents/{agent_id}/skills/{skill_name}"), s.handlers.skill.HandleSetAgentSkillEnabled)
	s.router.Delete(s.prefixPath("/agents/{agent_id}/skills/{skill_name}"), s.handlers.skill.HandleUninstallAgentSkill)

	s.router.Get(s.prefixPath("/sessions"), s.handlers.agent.HandleListSessions)
	s.router.Post(s.prefixPath("/sessions"), s.handlers.agent.HandleCreateSession)
	s.router.Get(s.prefixPath("/sessions/messages"), s.handlers.agent.HandleSessionMessagesByQuery)
	s.router.Get(s.prefixPath("/sessions/message-detail"), s.handlers.agent.HandleSessionMessageDetailByQuery)
	s.router.Get(s.prefixPath("/sessions/rounds"), s.handlers.agent.HandleSessionRoundsByQuery)
	s.router.Get(s.prefixPath("/sessions/{session_key}/messages"), s.handlers.agent.HandleSessionMessages)
	s.router.Get(s.prefixPath("/sessions/{session_key}/runtime-settings"), s.handlers.agent.HandleSessionRuntimeSettings)
	s.router.Put(s.prefixPath("/sessions/{session_key}/runtime-settings"), s.handlers.agent.HandleUpdateSessionRuntimeSettings)
	s.router.Get(s.prefixPath("/sessions/{session_key}/local-directories"), s.handlers.agent.HandleSessionLocalDirectories)
	s.router.Put(s.prefixPath("/sessions/{session_key}/local-directories"), s.handlers.agent.HandleUpdateSessionLocalDirectories)
	s.router.Get(s.prefixPath("/sessions/{session_key}/tasks"), s.handlers.agent.HandleSessionSubagentTasks)
	s.router.Get(s.prefixPath("/sessions/{session_key}/tasks/{task_id}/messages"), s.handlers.agent.HandleSessionSubagentTaskMessages)
	s.router.Post(s.prefixPath("/sessions/{session_key}/tasks/{task_id}/messages"), s.handlers.agent.HandleSendSessionSubagentTaskMessage)
	s.router.Post(s.prefixPath("/sessions/{session_key}/tasks/{task_id}/stop"), s.handlers.agent.HandleStopSessionSubagentTask)
	s.router.Patch(s.prefixPath("/sessions/{session_key}"), s.handlers.agent.HandleUpdateSession)
	s.router.Delete(s.prefixPath("/sessions/{session_key}"), s.handlers.agent.HandleDeleteSession)
}

// mountRoomRoutes 挂载 Room 与首屏目录 bootstrap 路由。
func (s *Server) mountRoomRoutes() {
	s.router.Get(s.prefixPath("/rooms/dm/{agent_id}"), s.handlers.room.HandleEnsureDirectRoom)
	s.router.Get(s.prefixPath("/rooms"), s.handlers.room.HandleListRooms)
	s.router.Post(s.prefixPath("/rooms"), s.handlers.room.HandleCreateRoom)
	s.router.Get(s.prefixPath("/rooms/{room_id}"), s.handlers.room.HandleGetRoom)
	s.router.Patch(s.prefixPath("/rooms/{room_id}"), s.handlers.room.HandleUpdateRoom)
	s.router.Delete(s.prefixPath("/rooms/{room_id}"), s.handlers.room.HandleDeleteRoom)
	s.router.Get(s.prefixPath("/rooms/{room_id}/contexts"), s.handlers.room.HandleGetRoomContexts)
	s.router.Post(s.prefixPath("/rooms/{room_id}/members"), s.handlers.room.HandleAddRoomMember)
	s.router.Delete(s.prefixPath("/rooms/{room_id}/members/{agent_id}"), s.handlers.room.HandleRemoveRoomMember)
	s.router.Patch(s.prefixPath("/rooms/{room_id}/members/{agent_id}/participation"), s.handlers.room.HandleSetRoomMemberParticipation)
	s.router.Post(s.prefixPath("/rooms/{room_id}/conversations"), s.handlers.room.HandleCreateConversation)
	s.router.Post(s.prefixPath("/rooms/{room_id}/conversations/{conversation_id}/fork"), s.handlers.room.HandleForkConversation)
	s.router.Get(s.prefixPath("/rooms/{room_id}/conversations/{conversation_id}/messages"), s.handlers.room.HandleConversationMessages)
	s.router.Get(s.prefixPath("/rooms/{room_id}/conversations/{conversation_id}/tasks"), s.handlers.room.HandleConversationSubagentTasks)
	s.router.Get(s.prefixPath("/rooms/{room_id}/conversations/{conversation_id}/tasks/{task_id}/messages"), s.handlers.room.HandleConversationSubagentTaskMessages)
	s.router.Post(s.prefixPath("/rooms/{room_id}/conversations/{conversation_id}/tasks/{task_id}/messages"), s.handlers.room.HandleSendConversationSubagentTaskMessage)
	s.router.Post(s.prefixPath("/rooms/{room_id}/conversations/{conversation_id}/tasks/{task_id}/stop"), s.handlers.room.HandleStopConversationSubagentTask)
	s.router.Post(s.prefixPath("/rooms/{room_id}/conversations/{conversation_id}/attachments/upload"), s.handlers.room.HandleUploadConversationAttachment)
	s.router.Post(s.prefixPath("/rooms/{room_id}/conversations/{conversation_id}/close"), s.handlers.room.HandleCloseConversationRuntime)
	s.router.Patch(s.prefixPath("/rooms/{room_id}/conversations/{conversation_id}"), s.handlers.room.HandleUpdateConversation)
	s.router.Delete(s.prefixPath("/rooms/{room_id}/conversations/{conversation_id}"), s.handlers.room.HandleDeleteConversation)

	s.router.Get(s.prefixPath("/launcher/bootstrap"), s.handlers.launcher.HandleLauncherBootstrap)
}

// mountCapabilityRoutes 挂载技能、连接器、通道与自动化能力路由。
func (s *Server) mountCapabilityRoutes() {
	s.router.Get(s.prefixPath("/capability/summary"), s.handlers.capability.HandleCapabilitySummary)

	s.router.Get(s.prefixPath("/skills"), s.handlers.skill.HandleListSkills)
	s.router.Get(s.prefixPath("/skills/{skill_name}/agents"), s.handlers.skill.HandleListSkillAgents)
	s.router.Get(s.prefixPath("/skills/{skill_name}"), s.handlers.skill.HandleGetSkillDetail)
	s.router.Post(s.prefixPath("/skills/import/local"), s.handlers.skill.HandleImportLocalSkill)
	s.router.Post(s.prefixPath("/skills/import/git"), s.handlers.skill.HandleImportGitSkill)
	s.router.Get(s.prefixPath("/skills/search/external"), s.handlers.skill.HandleSearchExternalSkills)
	s.router.Get(s.prefixPath("/skills/external/preview"), s.handlers.skill.HandlePreviewExternalSkill)
	s.router.Post(s.prefixPath("/skills/import/skills-sh"), s.handlers.skill.HandleImportSkillsShSkill)
	s.router.Post(s.prefixPath("/skills/import/source"), s.handlers.skill.HandleImportPrivateSkill)
	s.router.Get(s.prefixPath("/skills/sources"), s.handlers.skill.HandleListExternalSkillSources)
	s.router.Post(s.prefixPath("/skills/sources"), s.handlers.skill.HandleCreateExternalSkillSource)
	s.router.Patch(s.prefixPath("/skills/sources/{source_id}"), s.handlers.skill.HandleUpdateExternalSkillSource)
	s.router.Delete(s.prefixPath("/skills/sources/{source_id}"), s.handlers.skill.HandleDeleteExternalSkillSource)
	s.router.Post(s.prefixPath("/skills/check-updates"), s.handlers.skill.HandleCheckSkillUpdates)
	s.router.Post(s.prefixPath("/skills/update-imported"), s.handlers.skill.HandleUpdateImportedSkills)
	s.router.Post(s.prefixPath("/skills/{skill_name}/update"), s.handlers.skill.HandleUpdateSingleSkill)
	s.router.Delete(s.prefixPath("/skills/{skill_name}"), s.handlers.skill.HandleDeleteSkill)

	s.router.Get(s.prefixPath("/connectors"), s.handlers.connector.HandleListConnectors)
	s.router.Get(s.prefixPath("/connectors/categories"), s.handlers.connector.HandleConnectorCategories)
	s.router.Get(s.prefixPath("/connectors/count"), s.handlers.connector.HandleConnectorCount)
	s.router.Get(s.prefixPath("/custom-mcp-servers"), s.handlers.connector.HandleListCustomMCPServers)
	s.router.Post(s.prefixPath("/custom-mcp-servers"), s.handlers.connector.HandleCreateCustomMCPServer)
	s.router.Get(s.prefixPath("/custom-mcp-servers/{connector_id}"), s.handlers.connector.HandleGetCustomMCPServer)
	s.router.Put(s.prefixPath("/custom-mcp-servers/{connector_id}"), s.handlers.connector.HandleUpdateCustomMCPServer)
	s.router.Patch(s.prefixPath("/custom-mcp-servers/{connector_id}/enabled"), s.handlers.connector.HandleSetCustomMCPServerEnabled)
	s.router.Get(s.prefixPath("/custom-mcp-servers/{connector_id}/capabilities"), s.handlers.connector.HandleGetCustomMCPCapabilities)
	s.router.Delete(s.prefixPath("/custom-mcp-servers/{connector_id}"), s.handlers.connector.HandleDeleteCustomMCPServer)
	s.router.Get(s.prefixPath("/connectors/{connector_id}"), s.handlers.connector.HandleConnectorDetail)
	s.router.Put(s.prefixPath("/connectors/{connector_id}/oauth-client"), s.handlers.connector.HandleSaveConnectorOAuthClient)
	s.router.Delete(s.prefixPath("/connectors/{connector_id}/oauth-client"), s.handlers.connector.HandleDeleteConnectorOAuthClient)
	s.router.Get(s.prefixPath("/connectors/{connector_id}/auth-url"), s.handlers.connector.HandleConnectorAuthURL)
	s.router.Post(s.prefixPath("/connectors/oauth/callback"), s.handlers.connector.HandleConnectorOAuthCallback)
	s.router.Post(s.prefixPath("/connectors/{connector_id}/device/start"), s.handlers.connector.HandleConnectorDeviceAuthStart)
	s.router.Post(s.prefixPath("/connectors/{connector_id}/device/poll"), s.handlers.connector.HandleConnectorDeviceAuthPoll)
	s.router.Post(s.prefixPath("/connectors/{connector_id}/pairing/start"), s.handlers.connector.HandleConnectorLocalPairingStart)
	s.router.Post(s.prefixPath("/connectors/{connector_id}/pairing/poll"), s.handlers.connector.HandleConnectorLocalPairingPoll)
	s.router.Get(s.prefixPath("/connectors/{connector_id}/capabilities"), s.handlers.connector.HandleGetConnectorMCPCapabilities)
	s.router.Post(s.prefixPath("/connectors/{connector_id}/connect"), s.handlers.connector.HandleConnectConnector)
	s.router.Post(s.prefixPath("/connectors/{connector_id}/disconnect"), s.handlers.connector.HandleDisconnectConnector)
	appruntime.MountConnectorAuthorizationRoutes(
		s.router,
		s.prefixPath,
		s.services.ConnectorAuthorization,
	)

	s.router.Post(s.prefixPath("/channels/messages"), s.handlers.channel.HandleChannelIngress)
	s.router.Post(s.prefixPath("/channels/internal/messages"), s.handlers.channel.HandleInternalChannelIngress)
	s.router.Post(s.prefixPath("/channels/discord/messages"), s.handlers.channel.HandleDiscordChannelIngress)
	s.router.Post(s.prefixPath("/channels/telegram/messages"), s.handlers.channel.HandleTelegramChannelIngress)
	s.router.Post(s.prefixPath("/channels/dingtalk/messages"), s.handlers.channel.HandleDingTalkChannelIngress)
	s.router.Post(s.prefixPath("/channels/feishu/messages"), s.handlers.channel.HandleFeishuChannelIngress)
	s.router.Post(s.prefixPath("/channels/weixin-personal/messages"), s.handlers.channel.HandleWeixinPersonalChannelIngress)

	s.router.Get(s.prefixPath("/capability/channels"), s.handlers.channel.HandleListChannels)
	s.router.Put(s.prefixPath("/capability/channels/{channel_type}/config"), s.handlers.channel.HandleUpsertChannelConfig)
	s.router.Delete(s.prefixPath("/capability/channels/{channel_type}/config"), s.handlers.channel.HandleDeleteChannelConfig)
	s.router.Delete(s.prefixPath("/capability/channels/{channel_type}/accounts/{account_id}"), s.handlers.channel.HandleDeleteChannelAccount)
	s.router.Post(s.prefixPath("/capability/channels/{channel_type}/login"), s.handlers.channel.HandleStartChannelLogin)
	s.router.Get(s.prefixPath("/capability/channels/{channel_type}/login"), s.handlers.channel.HandleGetCurrentChannelLogin)
	s.router.Get(s.prefixPath("/capability/channels/{channel_type}/login/{login_id}"), s.handlers.channel.HandleGetChannelLogin)
	s.router.Post(s.prefixPath("/capability/channels/{channel_type}/login/{login_id}/verify-code"), s.handlers.channel.HandleSubmitChannelLoginVerifyCode)
	s.router.Get(s.prefixPath("/capability/pairings"), s.handlers.channel.HandleListPairings)
	s.router.Post(s.prefixPath("/capability/pairings"), s.handlers.channel.HandleCreatePairing)
	s.router.Patch(s.prefixPath("/capability/pairings/{pairing_id}"), s.handlers.channel.HandleUpdatePairing)
	s.router.Delete(s.prefixPath("/capability/pairings/{pairing_id}"), s.handlers.channel.HandleDeletePairing)

	s.router.Get(s.prefixPath("/capability/scheduled/reports/daily"), s.handlers.automation.HandleGetScheduledTaskDailyReport)
	s.router.Get(s.prefixPath("/capability/scheduled/permission-requests"), s.handlers.automation.HandleListPermissionRequests)
	s.router.Post(s.prefixPath("/capability/scheduled/permission-requests/{request_id}/decision"), s.handlers.automation.HandleResolvePermissionRequest)
	s.router.Get(s.prefixPath("/capability/scheduled/tasks"), s.handlers.automation.HandleListScheduledTasks)
	s.router.Post(s.prefixPath("/capability/scheduled/tasks"), s.handlers.automation.HandleCreateScheduledTask)
	s.router.Get(s.prefixPath("/capability/scheduled/tasks/create-requests/{request_id}"), s.handlers.automation.HandleGetScheduledTaskCreateRequest)
	s.router.Patch(s.prefixPath("/capability/scheduled/tasks/{job_id}"), s.handlers.automation.HandleUpdateScheduledTask)
	s.router.Delete(s.prefixPath("/capability/scheduled/tasks/{job_id}"), s.handlers.automation.HandleDeleteScheduledTask)
	s.router.Post(s.prefixPath("/capability/scheduled/tasks/{job_id}/deletion/confirm-stopped"), s.handlers.automation.HandleConfirmScheduledTaskDeletionStopped)
	s.router.Post(s.prefixPath("/capability/scheduled/tasks/{job_id}/run"), s.handlers.automation.HandleRunScheduledTask)
	s.router.Post(s.prefixPath("/capability/scheduled/tasks/{job_id}/recover"), s.handlers.automation.HandleRecoverScheduledTask)
	s.router.Get(s.prefixPath("/capability/scheduled/tasks/{job_id}/status"), s.handlers.automation.HandleGetScheduledTaskStatus)
	s.router.Patch(s.prefixPath("/capability/scheduled/tasks/{job_id}/status"), s.handlers.automation.HandleUpdateScheduledTaskStatus)
	s.router.Get(s.prefixPath("/capability/scheduled/tasks/{job_id}/runs"), s.handlers.automation.HandleListScheduledTaskRuns)
	s.router.Get(s.prefixPath("/capability/scheduled/tasks/{job_id}/events"), s.handlers.automation.HandleListScheduledTaskEvents)
	s.router.Post(s.prefixPath("/capability/scheduled/tasks/{job_id}/runs/{run_id}/delivery/retry"), s.handlers.automation.HandleRetryScheduledTaskRunDelivery)
	s.router.Post(s.prefixPath("/capability/scheduled/tasks/{job_id}/runs/{run_id}/permission/resume"), s.handlers.automation.HandleResumePermissionRun)

	s.router.Get(s.prefixPath("/scheduled/reports/daily"), s.handlers.automation.HandleGetScheduledTaskDailyReport)
	s.router.Get(s.prefixPath("/scheduled/permission-requests"), s.handlers.automation.HandleListPermissionRequests)
	s.router.Post(s.prefixPath("/scheduled/permission-requests/{request_id}/decision"), s.handlers.automation.HandleResolvePermissionRequest)
	s.router.Get(s.prefixPath("/scheduled/tasks"), s.handlers.automation.HandleListScheduledTasks)
	s.router.Post(s.prefixPath("/scheduled/tasks"), s.handlers.automation.HandleCreateScheduledTask)
	s.router.Get(s.prefixPath("/scheduled/tasks/create-requests/{request_id}"), s.handlers.automation.HandleGetScheduledTaskCreateRequest)
	s.router.Patch(s.prefixPath("/scheduled/tasks/{job_id}"), s.handlers.automation.HandleUpdateScheduledTask)
	s.router.Delete(s.prefixPath("/scheduled/tasks/{job_id}"), s.handlers.automation.HandleDeleteScheduledTask)
	s.router.Post(s.prefixPath("/scheduled/tasks/{job_id}/deletion/confirm-stopped"), s.handlers.automation.HandleConfirmScheduledTaskDeletionStopped)
	s.router.Post(s.prefixPath("/scheduled/tasks/{job_id}/run"), s.handlers.automation.HandleRunScheduledTask)
	s.router.Post(s.prefixPath("/scheduled/tasks/{job_id}/recover"), s.handlers.automation.HandleRecoverScheduledTask)
	s.router.Get(s.prefixPath("/scheduled/tasks/{job_id}/status"), s.handlers.automation.HandleGetScheduledTaskStatus)
	s.router.Patch(s.prefixPath("/scheduled/tasks/{job_id}/status"), s.handlers.automation.HandleUpdateScheduledTaskStatus)
	s.router.Get(s.prefixPath("/scheduled/tasks/{job_id}/runs"), s.handlers.automation.HandleListScheduledTaskRuns)
	s.router.Get(s.prefixPath("/scheduled/tasks/{job_id}/events"), s.handlers.automation.HandleListScheduledTaskEvents)
	s.router.Post(s.prefixPath("/scheduled/tasks/{job_id}/runs/{run_id}/delivery/retry"), s.handlers.automation.HandleRetryScheduledTaskRunDelivery)
	s.router.Post(s.prefixPath("/scheduled/tasks/{job_id}/runs/{run_id}/permission/resume"), s.handlers.automation.HandleResumePermissionRun)

}

// mountGoalRoutes 挂载 Goal 相关路由。
func (s *Server) mountGoalRoutes() {
	s.router.Get(s.prefixPath("/goals/current"), s.handlers.goal.HandleGetCurrentGoal)
	s.router.Post(s.prefixPath("/goals"), s.handlers.goal.HandleCreateGoal)
	s.router.Get(s.prefixPath("/goals/{goal_id}/execution-binding"), s.handlers.goal.HandleGetGoalExecutionBinding)
	s.router.Get(s.prefixPath("/goals/{goal_id}/usage"), s.handlers.goal.HandleGetGoalUsage)
	s.router.Patch(s.prefixPath("/goals/{goal_id}"), s.handlers.goal.HandleUpdateGoal)
	s.router.Post(s.prefixPath("/goals/{goal_id}/pause"), s.handlers.goal.HandlePauseGoal)
	s.router.Post(s.prefixPath("/goals/{goal_id}/resume"), s.handlers.goal.HandleResumeGoal)
	s.router.Post(s.prefixPath("/goals/{goal_id}/clear"), s.handlers.goal.HandleClearGoal)
	s.router.Get(s.prefixPath("/goals/{goal_id}/events"), s.handlers.goal.HandleGoalEvents)
	s.router.Post(s.prefixPath("/app-server/thread/goal/set"), s.handlers.goal.HandleThreadGoalSet)
	s.router.Post(s.prefixPath("/app-server/thread/goal/get"), s.handlers.goal.HandleThreadGoalGet)
	s.router.Post(s.prefixPath("/app-server/thread/goal/clear"), s.handlers.goal.HandleThreadGoalClear)
}

// mountExecutionRoutes 挂载 WorkGraph 历史读取、草图预览与已保存草图目录。
func (s *Server) mountExecutionRoutes() {
	s.router.Post(s.prefixPath("/executions/{execution_id}/recover"), s.handlers.execution.HandleRequestWorkRecovery)
	s.router.Get(s.prefixPath("/executions/{execution_id}/recovery-receipt"), s.handlers.execution.HandleGetWorkRecoveryReceipt)
	s.router.Get(s.prefixPath("/executions/{execution_id}/retry-preview"), s.handlers.execution.HandleWorkRetryPreview)
	s.router.Post(s.prefixPath("/executions/{execution_id}/retry"), s.handlers.execution.HandleWorkRetry)
	// WorkGraph 读取是随失效重复拉取的大 JSON；只在这几条只读路由上压缩，
	// 不包裹 WebSocket/流式路由。
	graphReads := s.router.With(middleware.Compress(5, "application/json"))
	graphReads.Get(
		s.prefixPath("/executions/latest"),
		s.handlers.execution.HandleGetLatestExecution,
	)
	s.router.Get(
		s.prefixPath("/executions/history"),
		s.handlers.execution.HandleListExecutionHistory,
	)
	graphReads.Get(
		s.prefixPath("/executions/{execution_id}"),
		s.handlers.execution.HandleGetExecution,
	)
	graphReads.Get(
		s.prefixPath("/executions/{execution_id}/graph-node"),
		s.handlers.execution.HandleGetExecutionGraphNode,
	)
	s.router.Get(
		s.prefixPath("/workgraph/workflows"),
		s.handlers.execution.HandleListWorkGraphWorkflows,
	)
	s.router.Get(
		s.prefixPath("/workgraph/workflows/slash-name-availability"),
		s.handlers.execution.HandleCheckWorkGraphWorkflowSlashName,
	)
	s.router.Post(
		s.prefixPath("/workgraph/workflows/{workflow_id}/preview"),
		s.handlers.execution.HandlePreviewSavedWorkGraphWorkflow,
	)
	s.router.Post(
		s.prefixPath("/workgraph/previews"),
		s.handlers.execution.HandlePreviewWorkGraphWorkflow,
	)
	s.router.Post(
		s.prefixPath("/workgraph/previews/{preview_id}/save"),
		s.handlers.execution.HandleConfirmWorkGraphWorkflowSave,
	)
	s.router.Get(
		s.prefixPath("/workgraph/previews/{preview_id}/save-state"),
		s.handlers.execution.HandleGetWorkGraphWorkflowSaveState,
	)
	s.router.Post(
		s.prefixPath("/workgraph/previews/{preview_id}/editor"),
		s.handlers.execution.HandleStartWorkGraphWorkflowEditor,
	)
	s.router.Get(
		s.prefixPath("/workgraph/editors/{editor_id}"),
		s.handlers.execution.HandleGetWorkGraphWorkflowEditor,
	)
	s.router.Post(
		s.prefixPath("/workgraph/editors/{editor_id}/apply"),
		s.handlers.execution.HandleApplyWorkGraphWorkflowEditor,
	)
	s.router.Post(
		s.prefixPath("/workgraph/editors/{editor_id}/versions/select"),
		s.handlers.execution.HandleSelectWorkGraphWorkflowEditorVersion,
	)
	s.router.Delete(
		s.prefixPath("/workgraph/editors/{editor_id}"),
		s.handlers.execution.HandleCloseWorkGraphWorkflowEditor,
	)
	s.router.Delete(
		s.prefixPath("/workgraph/workflows/{workflow_id}"),
		s.handlers.execution.HandleDeleteWorkGraphWorkflow,
	)
}

// mountPlaceholderRoutes 挂载保留占位路由。
func (s *Server) mountPlaceholderRoutes() {
	for _, group := range []string{} {
		s.mountPlaceholderGroup(group)
	}
}

func (s *Server) mountPlaceholderGroup(group string) {
	base := strings.TrimPrefix(group, "/")
	s.router.HandleFunc(s.prefixPath("/"+base), s.api.HandleNotImplemented(group))
	s.router.HandleFunc(s.prefixPath("/"+base+"/*"), s.api.HandleNotImplemented(group))
}

// desktopTerminalAllowed 判断是否挂载交互式终端：只给本机桌面宿主。
// 三个条件缺一不可——desktop 模式、loopback 监听地址、宿主注入的 DesktopSessionToken。
// 桌面宿主（macOS/Windows sidecar）总是同时设置三者；公网或容器部署误设
// NEXUS_APP_MODE=desktop 时监听地址或 token 不满足，终端仍不挂载，并记录一条告警。
func (s *Server) desktopTerminalAllowed() bool {
	if terminalsvc.DesktopHostAllowed(s.config) {
		return true
	}
	if strings.EqualFold(strings.TrimSpace(s.config.AppMode), "desktop") {
		s.api.BaseLogger().Warn(
			"desktop 模式缺少本机宿主条件，不挂载交互式终端",
			"host", s.config.Host,
			"loopback", terminalsvc.IsLoopbackHost(s.config.Host),
			"has_desktop_session_token", strings.TrimSpace(s.config.DesktopSessionToken) != "",
		)
	}
	return false
}
