// INPUT: 协调者工具与 HTTP 的线程操作（开线程、发消息、改标题、捎话、收尾、列出）。
// OUTPUT: 线程行与 protocol.ThreadView（状态由生命周期叠加运行时事实推导）；写进线程 inbox 的任务与写进协调者 inbox 的捎话；
// 并发上限内启动、超出排队、每日上限拒绝。
// POS: 线程生命周期规则；运行时动作只经 Runtime 接缝交给 DM，不直接碰 inbox 或 runtime。
package thread

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/nexus-research-lab/nexus/internal/infra/logx"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	threadstore "github.com/nexus-research-lab/nexus/internal/storage/thread"
)

const (
	threadTitleMaxRunes = 80
	threadReplyMaxRunes = 8000
	// 用户直接开的任务没写标题时，取任务第一行的前 40 个字。
	userTitleMaxRunes = 40
)

// StartInput 是开线程的输入；Task 必填，Title 只有用户直接开的任务可以留空（取任务第一行）。QuoteRoundID 非空时，宿主把用户交给协调者那一轮的原话逐字附给线程。
type StartInput struct {
	Title        string
	Task         string
	CreatedBy    protocol.ThreadCreatedBy
	QuoteRoundID string
}

// MessageInput 是给线程追加的一条输入。FromThreadID 为空时来自协调者，否则来自同一作用域的另一条线程；
// QuoteRoundID 只对协调者有效，含义同 StartInput。
type MessageInput struct {
	Message      string
	FromThreadID string
	QuoteRoundID string
}

// List 列出作用域里的线程，状态按运行时事实推导。
func (s *Service) List(ctx context.Context, ownerUserID string, scope protocol.ThreadScope) ([]protocol.ThreadView, error) {
	if _, err := s.host(ctx, ownerUserID, scope); err != nil {
		return nil, err
	}
	threads, err := s.repo.List(ctx, ownerUserID, scope)
	if err != nil {
		return nil, err
	}
	mainAgentID := s.mainAgentID(ctx)
	views := make([]protocol.ThreadView, 0, len(threads))
	for _, thread := range threads {
		views = append(views, s.view(ctx, thread, mainAgentID))
	}
	return views, nil
}

// Start 开一条线程：并发上限内立即启动，超出则排队，等有空位按先后启动；每日新建数有上限。
// 同一作用域的开线程与排队补位串行；启动失败时撤回这一行，不留没有任务的空线程。
func (s *Service) Start(ctx context.Context, ownerUserID string, scope protocol.ThreadScope, input StartInput) (protocol.ThreadView, error) {
	title, task := input.Title, input.Task
	if title == "" && input.CreatedBy == protocol.ThreadByUser {
		title = titleFromTask(task)
	}
	if !validTitle(title) || task == "" || utf8.RuneCountInString(task) > protocol.ThreadTaskMaxRunes {
		return protocol.ThreadView{}, ErrInvalidInput
	}
	h, err := s.host(ctx, ownerUserID, scope)
	if err != nil {
		return protocol.ThreadView{}, err
	}
	if !h.active {
		return protocol.ThreadView{}, ErrScopeNotActive
	}
	if !h.runnable(s) {
		return protocol.ThreadView{}, ErrThreadsUnavailable
	}
	quotes := s.roundUserQuotes(ctx, ownerUserID, h, input.QuoteRoundID)
	unlock := s.lockScope(ownerUserID, scope)
	defer unlock()
	now := s.now()
	created, err := s.repo.CountCreatedSince(ctx, ownerUserID, scope, now.Add(-24*time.Hour))
	if err != nil {
		return protocol.ThreadView{}, err
	}
	if created >= protocol.ThreadDailyLimit {
		return protocol.ThreadView{}, ErrThreadLimit
	}
	threads, err := s.repo.List(ctx, ownerUserID, scope)
	if err != nil {
		return protocol.ThreadView{}, err
	}
	state := protocol.ThreadOpen
	if s.workingThreads(ctx, threads, h.mainAgentID) >= h.concurrency || hasQueued(threads) {
		state = protocol.ThreadQueued
	}
	thread := threadstore.Thread{
		ThreadID:       protocol.NewThreadID(),
		OwnerUserID:    ownerUserID,
		Scope:          scope,
		ConversationID: protocol.NewThreadConversationID(),
		Title:          title,
		State:          state,
		CreatedBy:      input.CreatedBy,
		Task:           task,
		UserQuotes:     quotes,
		CreatedAt:      now,
		UpdatedAt:      now,
	}
	if err = s.repo.Create(ctx, thread); err != nil {
		return protocol.ThreadView{}, err
	}
	if state == protocol.ThreadOpen {
		if err = s.launch(ctx, thread, h.mainAgentID); err != nil {
			if deleteErr := s.repo.Delete(ctx, ownerUserID, thread.ThreadID); deleteErr != nil {
				logx.FromContext(ctx).Warn("撤回未启动的线程失败", "thread_id", thread.ThreadID, "err", deleteErr)
			}
			return protocol.ThreadView{}, err
		}
	}
	s.notify(ctx, ownerUserID, scope)
	return s.view(ctx, thread, h.mainAgentID), nil
}

// Message 给线程追加一条输入：fromThreadID 为空时来自协调者，否则来自同一作用域的另一条线程。
// 已收尾的线程随之重新打开，排队中的线程拒绝，线程不能给自己发。
func (s *Service) Message(
	ctx context.Context,
	ownerUserID string,
	scope protocol.ThreadScope,
	threadID string,
	input MessageInput,
) (protocol.ThreadView, error) {
	message, fromThreadID := input.Message, input.FromThreadID
	if message == "" || utf8.RuneCountInString(message) > protocol.ThreadTaskMaxRunes {
		return protocol.ThreadView{}, ErrInvalidInput
	}
	h, err := s.host(ctx, ownerUserID, scope)
	if err != nil {
		return protocol.ThreadView{}, err
	}
	if !h.active {
		return protocol.ThreadView{}, ErrScopeNotActive
	}
	thread, err := s.repo.Get(ctx, ownerUserID, scope, threadID)
	if err != nil {
		return protocol.ThreadView{}, err
	}
	if thread.State == protocol.ThreadQueued {
		return protocol.ThreadView{}, ErrThreadQueued
	}
	var from *Peer
	if fromThreadID != "" {
		if fromThreadID == threadID {
			return protocol.ThreadView{}, ErrInvalidInput
		}
		sender, senderErr := s.repo.Get(ctx, ownerUserID, scope, fromThreadID)
		if senderErr != nil {
			return protocol.ThreadView{}, senderErr
		}
		from = &Peer{ThreadID: sender.ThreadID, Title: sender.Title}
	}
	if !h.runnable(s) {
		return protocol.ThreadView{}, ErrThreadsUnavailable
	}
	if _, err = s.repo.Transition(ctx, ownerUserID, threadID,
		[]protocol.ThreadState{protocol.ThreadDone, protocol.ThreadStopped}, protocol.ThreadOpen); err != nil {
		return protocol.ThreadView{}, err
	}
	thread.State = protocol.ThreadOpen
	defer s.notify(ctx, ownerUserID, scope)
	outgoing := Message{ThreadID: thread.ThreadID, Title: thread.Title, Content: message, From: from}
	// 只有协调者能附用户原话；线程之间的消息不带。
	if from == nil {
		outgoing.UserQuotes = s.roundUserQuotes(ctx, ownerUserID, h, input.QuoteRoundID)
	}
	if err = s.runtime.SendToThread(ctx, ownerUserID, sessionKeyOf(h.mainAgentID, thread.ConversationID), outgoing); err != nil {
		return protocol.ThreadView{}, err
	}
	return s.view(ctx, thread, h.mainAgentID), nil
}

// Rename 改线程标题；协调者头部的线程索引随之更新。
func (s *Service) Rename(ctx context.Context, ownerUserID string, scope protocol.ThreadScope, threadID string, title string) (protocol.ThreadView, error) {
	if !validTitle(title) {
		return protocol.ThreadView{}, ErrInvalidInput
	}
	thread, err := s.repo.Get(ctx, ownerUserID, scope, threadID)
	if err != nil {
		return protocol.ThreadView{}, err
	}
	if err = s.repo.Rename(ctx, ownerUserID, threadID, title); err != nil {
		return protocol.ThreadView{}, err
	}
	thread.Title = title
	s.notify(ctx, ownerUserID, scope)
	return s.view(ctx, thread, s.mainAgentID(ctx)), nil
}

// MessageCoordinator 让线程给协调者捎一句话（用户看不到），例如请协调者为不属于本线程的事另开线程。
// requestKey 让同一次工具调用重试只写一条事件。
func (s *Service) MessageCoordinator(
	ctx context.Context,
	ownerUserID string,
	scope protocol.ThreadScope,
	threadID string,
	message string,
	requestKey string,
) error {
	if message == "" || utf8.RuneCountInString(message) > protocol.ThreadTaskMaxRunes {
		return ErrInvalidInput
	}
	h, err := s.host(ctx, ownerUserID, scope)
	if err != nil {
		return err
	}
	thread, err := s.repo.Get(ctx, ownerUserID, scope, threadID)
	if err != nil {
		return err
	}
	coordinatorKey := s.coordinatorKey(ctx, h)
	if coordinatorKey == "" || s.runtime == nil {
		return ErrThreadsUnavailable
	}
	return s.runtime.NotifyCoordinator(ctx, ownerUserID, coordinatorKey, Update{
		ThreadID:  thread.ThreadID,
		Title:     thread.Title,
		Status:    s.view(ctx, thread, h.mainAgentID).Status,
		Reply:     message,
		Message:   true,
		DedupeKey: requestKey,
	})
}

// Close 收尾一条线程：done 表示事情办完，stopped 同时中断运行并撤销它还没处理的输入。空出的位置交给排队的线程。
func (s *Service) Close(
	ctx context.Context,
	ownerUserID string,
	scope protocol.ThreadScope,
	threadID string,
	outcome protocol.ThreadState,
) (protocol.ThreadView, error) {
	if outcome != protocol.ThreadDone && outcome != protocol.ThreadStopped {
		return protocol.ThreadView{}, ErrInvalidInput
	}
	thread, err := s.repo.Get(ctx, ownerUserID, scope, threadID)
	if err != nil {
		return protocol.ThreadView{}, err
	}
	mainAgentID := s.mainAgentID(ctx)
	if outcome == protocol.ThreadStopped && mainAgentID != "" && s.runtime != nil && thread.State == protocol.ThreadOpen {
		if err = s.silence(ctx, ownerUserID, sessionKeyOf(mainAgentID, thread.ConversationID)); err != nil {
			return protocol.ThreadView{}, err
		}
	}
	if _, err = s.repo.Transition(ctx, ownerUserID, threadID,
		[]protocol.ThreadState{protocol.ThreadQueued, protocol.ThreadOpen}, outcome); err != nil {
		return protocol.ThreadView{}, err
	}
	thread.State = outcome
	s.startQueued(ctx, ownerUserID, scope)
	s.notify(ctx, ownerUserID, scope)
	return s.view(ctx, thread, mainAgentID), nil
}

// launch 建好线程会话并把任务说明交给线程。
func (s *Service) launch(ctx context.Context, thread threadstore.Thread, mainAgentID string) error {
	sessionKey := sessionKeyOf(mainAgentID, thread.ConversationID)
	if err := s.runtime.PrepareResident(ctx, thread.OwnerUserID, sessionKey); err != nil {
		return fmt.Errorf("建线程会话: %w", err)
	}
	return s.runtime.SendToThread(ctx, thread.OwnerUserID, sessionKey, Message{
		ThreadID:   thread.ThreadID,
		Title:      thread.Title,
		Content:    thread.Task,
		Start:      true,
		ByUser:     thread.CreatedBy == protocol.ThreadByUser,
		UserQuotes: thread.UserQuotes,
		DedupeKey:  "thread_start:" + thread.ThreadID,
	})
}

// startQueued 按排队先后启动线程，直到占满并发上限；宿主不接收新工作时不启动。
// 启动失败的线程退回排队并停止本次补位，下次有空位时再试。
func (s *Service) startQueued(ctx context.Context, ownerUserID string, scope protocol.ThreadScope) {
	h, err := s.host(ctx, ownerUserID, scope)
	if err != nil || !h.active || !h.runnable(s) {
		return
	}
	unlock := s.lockScope(ownerUserID, scope)
	defer unlock()
	threads, err := s.repo.List(ctx, ownerUserID, scope)
	if err != nil {
		logx.FromContext(ctx).Warn("读取排队线程失败", "scope", scope.Kind, "project_id", scope.ProjectID, "err", err)
		return
	}
	free := h.concurrency - s.workingThreads(ctx, threads, h.mainAgentID)
	for _, thread := range threads {
		if free <= 0 {
			return
		}
		if thread.State != protocol.ThreadQueued {
			continue
		}
		moved, err := s.repo.Transition(ctx, ownerUserID, thread.ThreadID,
			[]protocol.ThreadState{protocol.ThreadQueued}, protocol.ThreadOpen)
		if err != nil || !moved {
			continue
		}
		thread.State = protocol.ThreadOpen
		if err = s.launch(ctx, thread, h.mainAgentID); err != nil {
			logx.FromContext(ctx).Warn("启动排队线程失败，退回排队", "thread_id", thread.ThreadID, "err", err)
			if _, revertErr := s.repo.Transition(ctx, ownerUserID, thread.ThreadID,
				[]protocol.ThreadState{protocol.ThreadOpen}, protocol.ThreadQueued); revertErr != nil {
				logx.FromContext(ctx).Warn("线程退回排队失败", "thread_id", thread.ThreadID, "err", revertErr)
			}
			return
		}
		free--
	}
}

// silence 中断线程正在运行的 run 并撤销它还没处理的输入。
func (s *Service) silence(ctx context.Context, ownerUserID string, sessionKey string) error {
	if err := s.runtime.StopResident(ctx, ownerUserID, sessionKey); err != nil {
		return fmt.Errorf("中断线程: %w", err)
	}
	return s.runtime.ForgetResident(ctx, ownerUserID, sessionKey)
}

// workingThreads 统计正在占用并发位置的线程：打开着、且有 run 在跑或有待处理输入。
func (s *Service) workingThreads(ctx context.Context, threads []threadstore.Thread, mainAgentID string) int {
	if s.runtime == nil {
		return 0
	}
	count := 0
	for _, thread := range threads {
		if thread.State == protocol.ThreadOpen &&
			s.runtime.ResidentActivity(ctx, thread.OwnerUserID, sessionKeyOf(mainAgentID, thread.ConversationID)).Working {
			count++
		}
	}
	return count
}

func (s *Service) view(ctx context.Context, thread threadstore.Thread, mainAgentID string) protocol.ThreadView {
	sessionKey := sessionKeyOf(mainAgentID, thread.ConversationID)
	var activity Activity
	if sessionKey != "" && s.runtime != nil && thread.State == protocol.ThreadOpen {
		activity = s.runtime.ResidentActivity(ctx, thread.OwnerUserID, sessionKey)
	}
	return protocol.ThreadView{
		ThreadID:   thread.ThreadID,
		Title:      thread.Title,
		Status:     status(thread, activity),
		CreatedBy:  thread.CreatedBy,
		SessionKey: sessionKey,
		LastReply:  thread.LastReply,
		CreatedAt:  thread.CreatedAt,
		UpdatedAt:  thread.UpdatedAt,
	}
}

// status 把生命周期与运行时事实合成一个状态；等用户优先于在跑。
func status(thread threadstore.Thread, activity Activity) protocol.ThreadStatus {
	switch {
	case thread.State == protocol.ThreadQueued:
		return protocol.ThreadStatusQueued
	case thread.State == protocol.ThreadDone:
		return protocol.ThreadStatusDone
	case thread.State == protocol.ThreadStopped:
		return protocol.ThreadStatusStopped
	case activity.WaitingOnYou:
		return protocol.ThreadStatusWaitingOnYou
	case activity.Working:
		return protocol.ThreadStatusWorking
	case thread.LastReply != "":
		return protocol.ThreadStatusReady
	default:
		return protocol.ThreadStatusIdle
	}
}

func hasQueued(threads []threadstore.Thread) bool {
	for _, thread := range threads {
		if thread.State == protocol.ThreadQueued {
			return true
		}
	}
	return false
}

// roundUserQuotes 逐字读出用户交给协调者那一轮的消息；读不到时不附，线程照常开工。
func (s *Service) roundUserQuotes(ctx context.Context, ownerUserID string, h host, roundID string) []string {
	if roundID == "" || s.runtime == nil {
		return nil
	}
	coordinatorKey := s.coordinatorKey(ctx, h)
	if coordinatorKey == "" {
		return nil
	}
	quotes, err := s.runtime.RoundUserMessages(ctx, ownerUserID, coordinatorKey, roundID)
	if err != nil {
		logx.FromContext(ctx).Warn("读取用户原话失败，线程不附原话", "scope", h.scope.Kind, "err", err)
		return nil
	}
	return quotes
}

func validTitle(title string) bool {
	return title != "" && utf8.RuneCountInString(title) <= threadTitleMaxRunes && !strings.ContainsAny(title, "\r\n")
}

// titleFromTask 取任务第一行作标题，过长截断。
func titleFromTask(task string) string {
	line, _, _ := strings.Cut(task, "\n")
	return clipRunes(strings.TrimSpace(line), userTitleMaxRunes)
}

func clipRunes(value string, limit int) string {
	if utf8.RuneCountInString(value) <= limit {
		return value
	}
	runes := []rune(value)
	return string(runes[:limit]) + "…"
}

func isNotFound(err error) bool { return errors.Is(err, ErrNotFound) }
