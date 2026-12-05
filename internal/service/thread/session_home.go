// INPUT: owner 与主智能体的 session key，项目对协调者对话的归属，以及线程表里的线程作用域。
// OUTPUT: 存储层的项目会话归属：项目协调者与项目线程返回 project_id，主窗口、主窗口线程与其他会话返回空。
// POS: workspace 存储判定 session 目录位置的唯一来源；项目对话的 meta / overlay / 队列据此落在项目状态目录。
package thread

import (
	"context"
	"errors"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/protocol"
)

// errProjectsUnavailable 表示还没注入项目事实，无法判定协调者对话归属。
var errProjectsUnavailable = errors.New("项目事实未注入，无法判定协调者会话归属")

// SessionProjectID 判定 session key 是否是项目对话。对话归属在项目或线程创建时确定、之后不变，
// 判定结果按对话缓存；找不到项目或线程时不缓存，留给之后建好的对话。
// 存储层没有请求上下文，查询用独立的 context。
func (s *Service) SessionProjectID(ownerUserID string, sessionKey string) (string, error) {
	conversationID := residentConversationID(sessionKey)
	isProject := strings.HasPrefix(conversationID, protocol.ProjectConversationIDPrefix)
	isThread := strings.HasPrefix(conversationID, protocol.ThreadConversationIDPrefix)
	if !isProject && !isThread {
		return "", nil
	}
	cacheKey := strings.TrimSpace(ownerUserID) + "\x00" + conversationID
	if cached, ok := s.sessionProjects.Load(cacheKey); ok {
		return cached.(string), nil
	}
	ctx := context.Background()
	if isThread {
		thread, err := s.repo.GetByConversation(ctx, ownerUserID, conversationID)
		if isNotFound(err) {
			return "", nil
		}
		if err != nil {
			return "", err
		}
		projectID := ""
		if thread.Scope.Kind == protocol.ThreadScopeProject {
			projectID = thread.Scope.ProjectID
		}
		s.sessionProjects.Store(cacheKey, projectID)
		return projectID, nil
	}
	if s.projects == nil {
		return "", errProjectsUnavailable
	}
	projectID, err := s.projects.CoordinatorProjectID(ctx, ownerUserID, conversationID)
	if err != nil || projectID == "" {
		return "", err
	}
	s.sessionProjects.Store(cacheKey, projectID)
	return projectID, nil
}

// residentConversationID 读取主智能体 WebSocket DM 会话的对话 id；其他会话返回空。
func residentConversationID(sessionKey string) string {
	parsed := protocol.ParseSessionKey(sessionKey)
	if parsed.Kind != protocol.SessionKeyKindAgent ||
		protocol.NormalizeSessionKeyChannelSegment(parsed.Channel) != protocol.SessionChannelWebSocketSegment ||
		strings.TrimSpace(parsed.ChatType) != "dm" {
		return ""
	}
	return strings.TrimSpace(parsed.Ref)
}
