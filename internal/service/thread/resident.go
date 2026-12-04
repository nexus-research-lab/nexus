// INPUT: DM 对常驻会话的判定与回报（线程对话事实、一轮结束、用户直接开口、运行态变化），工具调用方的会话，以及项目生命周期变化。
// OUTPUT: 线程对话事实（Facts）、线程工具的调用方作用域（CommandScope）、协调者头部的线程索引；
// 一轮结束时记回复、有回复才转告协调者并补位排队线程；项目暂停 / 恢复 / 删除时中断、唤醒或撤销线程。
// POS: 线程与常驻运行时、项目生命周期之间的接缝；调用方身份只由宿主按可信会话判定，模型无法跨作用域指定目标。
package thread

import (
	"context"
	"fmt"
	"slices"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/infra/logx"
	"github.com/nexus-research-lab/nexus/internal/protocol"
)

// Facts 是线程对话自己的事实，DM 据此把会话判定为线程并选择运行环境。
type Facts struct {
	ThreadID string
	Title    string
	State    protocol.ThreadState
	Scope    protocol.ThreadScope
}

// CommandScope 是线程工具的调用方：协调者（ThreadID 为空）或某条线程自己，作用域由宿主判定。
type CommandScope struct {
	OwnerUserID string
	Scope       protocol.ThreadScope
	ThreadID    string
}

// ByConversation 读取以该对话为线程的事实；不是线程对话时返回 nil。
func (s *Service) ByConversation(ctx context.Context, ownerUserID string, conversationID string) (*Facts, error) {
	thread, err := s.repo.GetByConversation(ctx, ownerUserID, conversationID)
	if isNotFound(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &Facts{ThreadID: thread.ThreadID, Title: thread.Title, State: thread.State, Scope: thread.Scope}, nil
}

// CommandScopeOf 判定一条主智能体对话在线程工具里的身份：线程、项目协调者或主窗口；都不是时返回 nil。
func (s *Service) CommandScopeOf(ctx context.Context, ownerUserID string, conversationID string) (*CommandScope, error) {
	thread, err := s.ByConversation(ctx, ownerUserID, conversationID)
	if err != nil || thread != nil {
		if thread == nil {
			return nil, err
		}
		return &CommandScope{OwnerUserID: ownerUserID, Scope: thread.Scope, ThreadID: thread.ThreadID}, nil
	}
	if s.projects != nil {
		projectID, projectErr := s.projects.CoordinatorProjectID(ctx, ownerUserID, conversationID)
		if projectErr != nil {
			return nil, projectErr
		}
		if projectID != "" {
			return &CommandScope{OwnerUserID: ownerUserID, Scope: protocol.ProjectThreadScope(projectID)}, nil
		}
	}
	mainConversationID, err := s.mainWindowConversation(ctx, s.mainAgentID(ctx))
	if err != nil {
		return nil, err
	}
	if mainConversationID != "" && mainConversationID == conversationID {
		return &CommandScope{OwnerUserID: ownerUserID, Scope: protocol.MainThreadScope()}, nil
	}
	return nil, nil
}

// recentDoneThreadLimit 是索引里保留的最近办完线程数：协调者据此把追问、返工续到原线程，而不是另开一条。
const recentDoneThreadLimit = 8

// Index 是协调者头部的线程索引：列出打开、排队与最近办完的线程，一行一条，只在线程开合或改名时变化，不破坏 prompt cache。
// 停掉的线程不列：用户已放弃那件事。
func (s *Service) Index(ctx context.Context, ownerUserID string, scope protocol.ThreadScope) string {
	threads, err := s.repo.List(ctx, ownerUserID, scope)
	if err != nil {
		logx.FromContext(ctx).Warn("读取线程索引失败", "scope", scope.Kind, "err", err)
		return ""
	}
	doneSeen := 0
	lines := make([]string, 0, len(threads))
	// 线程按开的先后排列；倒着走才能只留最近办完的几条，再翻回原顺序。
	for index := len(threads) - 1; index >= 0; index-- {
		thread := threads[index]
		switch thread.State {
		case protocol.ThreadOpen, protocol.ThreadQueued:
		case protocol.ThreadDone:
			if doneSeen >= recentDoneThreadLimit {
				continue
			}
			doneSeen++
		default:
			continue
		}
		lines = append(lines, fmt.Sprintf("- %s [%s] %s\n", thread.ThreadID, thread.State, thread.Title))
	}
	if len(lines) == 0 {
		return ""
	}
	slices.Reverse(lines)
	return "<threads>\nThreads you started, oldest first. Open and queued ones report back with a <thread-update> when they finish a turn; " +
		"a done one keeps its context and reopens when you message it, so continue follow-ups to its work there with message_thread.\n" +
		strings.Join(lines, "") + "</threads>"
}

// RoundFinished 由 DM 在线程一轮结束时调用（含线程自设跟进与定时任务的延迟提交轮）：记下回复、有回复时交给协调者，并让排队的线程补上空位。
// 同一轮重复回报只会写一次协调者事件（去重键为 thread_id + round_id）。
func (s *Service) RoundFinished(ctx context.Context, ownerUserID string, conversationID string, roundID string, reply string) {
	logger := logx.FromContext(ctx)
	thread, err := s.repo.GetByConversation(ctx, ownerUserID, conversationID)
	if err != nil {
		logger.Warn("读取线程失败，结果未交给协调者", "conversation_id", conversationID, "err", err)
		return
	}
	reply = clipRunes(strings.TrimSpace(reply), threadReplyMaxRunes)
	if reply != "" {
		if err = s.repo.RecordReply(ctx, ownerUserID, thread.ThreadID, roundID, reply); err != nil {
			logger.Warn("记录线程回复失败", "thread_id", thread.ThreadID, "err", err)
		}
		thread.LastReply = reply
	}
	h, err := s.host(ctx, ownerUserID, thread.Scope)
	if err != nil {
		logger.Warn("读取线程宿主失败", "thread_id", thread.ThreadID, "err", err)
		return
	}
	// 没有回复（线程沉默或失败）时不打扰协调者；排队的线程照样补位。
	if reply != "" && s.runtime != nil && thread.State != protocol.ThreadStopped {
		if coordinatorKey := s.coordinatorKey(ctx, h); coordinatorKey != "" {
			if err = s.runtime.NotifyCoordinator(ctx, ownerUserID, coordinatorKey, Update{
				ThreadID: thread.ThreadID,
				Title:    thread.Title,
				RoundID:  roundID,
				Status:   s.view(ctx, thread, h.mainAgentID).Status,
				Reply:    reply,
			}); err != nil {
				logger.Warn("线程结果交给协调者失败", "thread_id", thread.ThreadID, "err", err)
			}
		}
	}
	s.startQueued(ctx, ownerUserID, thread.Scope)
	s.notify(ctx, ownerUserID, thread.Scope)
}

// Reopen 在用户直接给已收尾的线程发消息时重新打开它；已打开或排队的线程不变。
func (s *Service) Reopen(ctx context.Context, ownerUserID string, conversationID string) error {
	thread, err := s.repo.GetByConversation(ctx, ownerUserID, conversationID)
	if err != nil {
		return err
	}
	moved, err := s.repo.Transition(ctx, ownerUserID, thread.ThreadID,
		[]protocol.ThreadState{protocol.ThreadDone, protocol.ThreadStopped}, protocol.ThreadOpen)
	if moved {
		s.notify(ctx, ownerUserID, thread.Scope)
	}
	return err
}

// ActivityChanged 由 DM 在线程开始一轮或等用户回答的状态变化时调用，让线程列表重读状态。
func (s *Service) ActivityChanged(ctx context.Context, ownerUserID string, conversationID string) {
	thread, err := s.repo.GetByConversation(ctx, ownerUserID, conversationID)
	if err != nil {
		return
	}
	s.notify(ctx, ownerUserID, thread.Scope)
}

// ProjectLifecycleChanged 让项目状态或目录变化作用到它的线程：resume 时唤醒打开着的线程并启动排队的线程，
// paused 时中断线程的 run（输入留在 inbox）。
func (s *Service) ProjectLifecycleChanged(ctx context.Context, ownerUserID string, projectID string, resume bool, paused bool) {
	scope := protocol.ProjectThreadScope(projectID)
	mainAgentID := s.mainAgentID(ctx)
	if mainAgentID == "" || s.runtime == nil {
		return
	}
	threads, err := s.repo.List(ctx, ownerUserID, scope)
	if err != nil {
		logx.FromContext(ctx).Warn("读取项目线程失败", "project_id", projectID, "err", err)
		return
	}
	for _, thread := range threads {
		if thread.State != protocol.ThreadOpen {
			continue
		}
		sessionKey := sessionKeyOf(mainAgentID, thread.ConversationID)
		if resume {
			s.runtime.WakeResident(ctx, ownerUserID, sessionKey)
			continue
		}
		if paused {
			if err := s.runtime.StopResident(ctx, ownerUserID, sessionKey); err != nil {
				logx.FromContext(ctx).Warn("中断线程失败", "thread_id", thread.ThreadID, "err", err)
			}
		}
	}
	if resume {
		s.startQueued(ctx, ownerUserID, scope)
	}
	s.notify(ctx, ownerUserID, scope)
}

// RetireProject 在删除项目前停下它的全部线程并撤销待处理输入；失败时项目不删除，可重试。
func (s *Service) RetireProject(ctx context.Context, ownerUserID string, projectID string) error {
	mainAgentID := s.mainAgentID(ctx)
	if mainAgentID == "" || s.runtime == nil {
		return nil
	}
	threads, err := s.repo.List(ctx, ownerUserID, protocol.ProjectThreadScope(projectID))
	if err != nil {
		return err
	}
	for _, thread := range threads {
		if err := s.silence(ctx, ownerUserID, sessionKeyOf(mainAgentID, thread.ConversationID)); err != nil {
			return err
		}
	}
	return nil
}
