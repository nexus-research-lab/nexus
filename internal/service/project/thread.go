// INPUT: 协调者工具与 HTTP 的线程操作（开线程、发消息、收尾、列出），DM 在线程一轮结束时的回报，以及项目生命周期变化。
// OUTPUT: 线程行与 protocol.ProjectThreadView（状态由生命周期叠加运行时事实推导）；线程对话的运行时事实（ThreadByConversation）；
// 写进线程 inbox 的任务与写进协调者 inbox 的线程结果；并发上限内启动、超出排队、每日上限拒绝。
// POS: 线程的领域规则；运行时动作只经 Coordinators 接缝交给 DM，不直接碰 inbox 或 runtime。
package project

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/nexus-research-lab/nexus/internal/infra/logx"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	"github.com/nexus-research-lab/nexus/internal/runtime/clientopts"
	projectstore "github.com/nexus-research-lab/nexus/internal/storage/project"
)

var (
	// ErrThreadLimit 表示今天在这个项目里开的线程已达上限。
	ErrThreadLimit = errors.New("今天在这个项目里开的线程已达上限")
	// ErrThreadQueued 表示线程还在排队，启动后才能发消息。
	ErrThreadQueued = errors.New("线程还在排队，启动后才能发消息")
	// ErrProjectNotActive 表示项目已暂停或归档，不能开线程或给线程发消息。
	ErrProjectNotActive = errors.New("项目已暂停或归档")
	// ErrThreadsUnavailable 表示主智能体不可用，项目暂时没有线程入口。
	ErrThreadsUnavailable = errors.New("主智能体不可用，暂时不能开线程")
)

const (
	threadTitleMaxRunes = 80
	threadReplyMaxRunes = 8000
)

// StartThreadInput 是开线程的输入；Title 与 Task 必填。QuoteRoundID 非空时，宿主把用户交给协调者那一轮的原话逐字附给线程。
type StartThreadInput struct {
	Title        string
	Task         string
	CreatedBy    protocol.ProjectThreadCreatedBy
	QuoteRoundID string
}

// ThreadMessageInput 是给线程追加的一条输入。FromThreadID 为空时来自协调者，否则来自另一条线程；
// QuoteRoundID 只对协调者有效，含义同 StartThreadInput。
type ThreadMessageInput struct {
	Message      string
	FromThreadID string
	QuoteRoundID string
}

// ThreadCommandScope 是线程工具的调用方：协调者（ThreadID 为空）或某条线程自己。
type ThreadCommandScope struct {
	OwnerUserID string
	ProjectID   string
	ThreadID    string
}

// ThreadByConversation 读取以该对话为线程的项目事实；不是线程对话时返回 nil。
// 线程与协调者共用同一份可写的项目记忆，学到就写。
func (s *Service) ThreadByConversation(ctx context.Context, ownerUserID string, conversationID string) (*Coordinator, error) {
	thread, err := s.repo.GetThreadByConversation(ctx, ownerUserID, conversationID)
	if errors.Is(err, projectstore.ErrNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	value, err := s.repo.Get(ctx, ownerUserID, thread.ProjectID)
	if err != nil {
		return nil, err
	}
	value = s.refreshWorkDirState(ctx, value)
	items, err := s.repo.ListContextItems(ctx, ownerUserID, value.ProjectID)
	if err != nil {
		return nil, err
	}
	resident := projectResident(value, items, clientopts.MemoryReadWrite)
	resident.Thread = &ThreadFacts{
		ThreadID:              thread.ThreadID,
		Title:                 thread.Title,
		State:                 thread.State,
		CoordinatorSessionKey: coordinatorSessionKey(s.mainAgentID(ctx), value),
	}
	return resident, nil
}

// ThreadCommandScopeOf 判定一条项目对话在线程工具里的身份；不是项目对话时返回 nil。
func (s *Service) ThreadCommandScopeOf(ctx context.Context, ownerUserID string, conversationID string) (*ThreadCommandScope, error) {
	value, err := s.repo.GetByConversation(ctx, ownerUserID, conversationID)
	if err == nil {
		return &ThreadCommandScope{OwnerUserID: ownerUserID, ProjectID: value.ProjectID}, nil
	}
	if !errors.Is(err, projectstore.ErrNotFound) {
		return nil, err
	}
	thread, err := s.repo.GetThreadByConversation(ctx, ownerUserID, conversationID)
	if errors.Is(err, projectstore.ErrNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &ThreadCommandScope{OwnerUserID: ownerUserID, ProjectID: thread.ProjectID, ThreadID: thread.ThreadID}, nil
}

// ListThreads 列出项目的线程，状态按运行时事实推导。
func (s *Service) ListThreads(ctx context.Context, ownerUserID string, projectID string) ([]protocol.ProjectThreadView, error) {
	threads, err := s.repo.ListThreads(ctx, ownerUserID, projectID)
	if err != nil {
		return nil, err
	}
	mainAgentID := s.mainAgentID(ctx)
	views := make([]protocol.ProjectThreadView, 0, len(threads))
	for _, thread := range threads {
		views = append(views, s.threadView(ctx, thread, mainAgentID))
	}
	return views, nil
}

// StartThread 开一条线程：并发上限内立即启动，超出则排队，等有空位按先后启动；每日新建数有上限。
func (s *Service) StartThread(ctx context.Context, ownerUserID string, projectID string, input StartThreadInput) (protocol.ProjectThreadView, error) {
	title, task := strings.TrimSpace(input.Title), strings.TrimSpace(input.Task)
	if !validThreadTitle(title) || task == "" || utf8.RuneCountInString(task) > protocol.ProjectInstructionsMaxRunes {
		return protocol.ProjectThreadView{}, ErrInvalidInput
	}
	value, err := s.repo.Get(ctx, ownerUserID, projectID)
	if err != nil {
		return protocol.ProjectThreadView{}, err
	}
	if value.Status != protocol.ProjectStatusActive {
		return protocol.ProjectThreadView{}, ErrProjectNotActive
	}
	mainAgentID := s.mainAgentID(ctx)
	if mainAgentID == "" || s.coordinators == nil {
		return protocol.ProjectThreadView{}, ErrThreadsUnavailable
	}
	now := s.now()
	created, err := s.repo.CountThreadsCreatedSince(ctx, ownerUserID, projectID, now.Add(-24*time.Hour))
	if err != nil {
		return protocol.ProjectThreadView{}, err
	}
	if created >= protocol.ProjectThreadDailyLimit {
		return protocol.ProjectThreadView{}, ErrThreadLimit
	}
	threads, err := s.repo.ListThreads(ctx, ownerUserID, projectID)
	if err != nil {
		return protocol.ProjectThreadView{}, err
	}
	state := protocol.ProjectThreadOpen
	if s.workingThreads(ctx, threads, mainAgentID) >= threadConcurrency(value) || hasQueued(threads) {
		state = protocol.ProjectThreadQueued
	}
	quotes := s.roundUserQuotes(ctx, ownerUserID, value, mainAgentID, input.QuoteRoundID)
	thread := projectstore.Thread{
		ThreadID:       protocol.NewProjectThreadID(),
		OwnerUserID:    ownerUserID,
		ProjectID:      projectID,
		ConversationID: protocol.NewProjectThreadConversationID(),
		Title:          title,
		State:          state,
		CreatedBy:      input.CreatedBy,
		Task:           task,
		UserQuotes:     quotes,
		CreatedAt:      now,
		UpdatedAt:      now,
	}
	if err = s.repo.CreateThread(ctx, thread); err != nil {
		return protocol.ProjectThreadView{}, err
	}
	defer s.notifyThreads(ctx, ownerUserID, projectID)
	if state == protocol.ProjectThreadOpen {
		if err = s.launchThread(ctx, thread, mainAgentID); err != nil {
			return protocol.ProjectThreadView{}, err
		}
	}
	return s.threadView(ctx, thread, mainAgentID), nil
}

// MessageThread 给线程追加一条输入：fromThreadID 为空时来自协调者，否则来自同一项目里的另一条线程。
// 已收尾的线程随之重新打开，排队中的线程拒绝，线程不能给自己发。
func (s *Service) MessageThread(
	ctx context.Context,
	ownerUserID string,
	projectID string,
	threadID string,
	input ThreadMessageInput,
) (protocol.ProjectThreadView, error) {
	message, fromThreadID := strings.TrimSpace(input.Message), input.FromThreadID
	if message == "" || utf8.RuneCountInString(message) > protocol.ProjectInstructionsMaxRunes {
		return protocol.ProjectThreadView{}, ErrInvalidInput
	}
	value, err := s.repo.Get(ctx, ownerUserID, projectID)
	if err != nil {
		return protocol.ProjectThreadView{}, err
	}
	if value.Status != protocol.ProjectStatusActive {
		return protocol.ProjectThreadView{}, ErrProjectNotActive
	}
	thread, err := s.repo.GetThread(ctx, ownerUserID, projectID, threadID)
	if err != nil {
		return protocol.ProjectThreadView{}, err
	}
	if thread.State == protocol.ProjectThreadQueued {
		return protocol.ProjectThreadView{}, ErrThreadQueued
	}
	var from *ThreadPeer
	if fromThreadID != "" {
		if fromThreadID == threadID {
			return protocol.ProjectThreadView{}, ErrInvalidInput
		}
		sender, senderErr := s.repo.GetThread(ctx, ownerUserID, projectID, fromThreadID)
		if senderErr != nil {
			return protocol.ProjectThreadView{}, senderErr
		}
		from = &ThreadPeer{ThreadID: sender.ThreadID, Title: sender.Title}
	}
	mainAgentID := s.mainAgentID(ctx)
	if mainAgentID == "" || s.coordinators == nil {
		return protocol.ProjectThreadView{}, ErrThreadsUnavailable
	}
	if _, err = s.repo.TransitionThread(ctx, ownerUserID, threadID,
		[]protocol.ProjectThreadState{protocol.ProjectThreadDone, protocol.ProjectThreadStopped}, protocol.ProjectThreadOpen); err != nil {
		return protocol.ProjectThreadView{}, err
	}
	thread.State = protocol.ProjectThreadOpen
	defer s.notifyThreads(ctx, ownerUserID, projectID)
	if err = s.coordinators.SendToThread(ctx, ownerUserID, threadSessionKey(mainAgentID, thread), ThreadMessage{
		ThreadID: thread.ThreadID,
		Title:    thread.Title,
		Content:  message,
		From:     from,
		// 只有协调者能附用户原话；线程之间的消息不带。
		UserQuotes: func() []string {
			if from != nil {
				return nil
			}
			return s.roundUserQuotes(ctx, ownerUserID, value, mainAgentID, input.QuoteRoundID)
		}(),
	}); err != nil {
		return protocol.ProjectThreadView{}, err
	}
	return s.threadView(ctx, thread, mainAgentID), nil
}

// RenameThread 改线程标题；协调者头部的线程索引随之更新。
func (s *Service) RenameThread(ctx context.Context, ownerUserID string, projectID string, threadID string, title string) (protocol.ProjectThreadView, error) {
	title = strings.TrimSpace(title)
	if !validThreadTitle(title) {
		return protocol.ProjectThreadView{}, ErrInvalidInput
	}
	thread, err := s.repo.GetThread(ctx, ownerUserID, projectID, threadID)
	if err != nil {
		return protocol.ProjectThreadView{}, err
	}
	if err = s.repo.RenameThread(ctx, ownerUserID, threadID, title); err != nil {
		return protocol.ProjectThreadView{}, err
	}
	thread.Title = title
	s.notifyThreads(ctx, ownerUserID, projectID)
	return s.threadView(ctx, thread, s.mainAgentID(ctx)), nil
}

// MessageCoordinator 让线程给协调者捎一句话（用户看不到），例如请协调者为不属于本线程的事另开线程。
// requestKey 让同一次工具调用重试只写一条事件。
func (s *Service) MessageCoordinator(
	ctx context.Context,
	ownerUserID string,
	projectID string,
	threadID string,
	message string,
	requestKey string,
) error {
	message = strings.TrimSpace(message)
	if message == "" || utf8.RuneCountInString(message) > protocol.ProjectInstructionsMaxRunes {
		return ErrInvalidInput
	}
	value, err := s.repo.Get(ctx, ownerUserID, projectID)
	if err != nil {
		return err
	}
	thread, err := s.repo.GetThread(ctx, ownerUserID, projectID, threadID)
	if err != nil {
		return err
	}
	mainAgentID := s.mainAgentID(ctx)
	coordinatorKey := coordinatorSessionKey(mainAgentID, value)
	if coordinatorKey == "" || s.coordinators == nil {
		return ErrThreadsUnavailable
	}
	return s.coordinators.NotifyCoordinator(ctx, ownerUserID, coordinatorKey, ThreadUpdate{
		ThreadID:  thread.ThreadID,
		Title:     thread.Title,
		Status:    s.threadView(ctx, thread, mainAgentID).Status,
		Reply:     message,
		Message:   true,
		DedupeKey: requestKey,
	})
}

// CloseThread 收尾一条线程：done 表示事情办完，stopped 同时中断运行并撤销它还没处理的输入。空出的位置交给排队的线程。
func (s *Service) CloseThread(ctx context.Context, ownerUserID string, projectID string, threadID string, outcome protocol.ProjectThreadState) (protocol.ProjectThreadView, error) {
	if outcome != protocol.ProjectThreadDone && outcome != protocol.ProjectThreadStopped {
		return protocol.ProjectThreadView{}, ErrInvalidInput
	}
	thread, err := s.repo.GetThread(ctx, ownerUserID, projectID, threadID)
	if err != nil {
		return protocol.ProjectThreadView{}, err
	}
	mainAgentID := s.mainAgentID(ctx)
	if outcome == protocol.ProjectThreadStopped && mainAgentID != "" && thread.State == protocol.ProjectThreadOpen {
		if err = s.silenceThread(ctx, ownerUserID, threadSessionKey(mainAgentID, thread)); err != nil {
			return protocol.ProjectThreadView{}, err
		}
	}
	if _, err = s.repo.TransitionThread(ctx, ownerUserID, threadID,
		[]protocol.ProjectThreadState{protocol.ProjectThreadQueued, protocol.ProjectThreadOpen}, outcome); err != nil {
		return protocol.ProjectThreadView{}, err
	}
	thread.State = outcome
	s.startQueuedThreads(ctx, ownerUserID, projectID)
	s.notifyThreads(ctx, ownerUserID, projectID)
	return s.threadView(ctx, thread, mainAgentID), nil
}

// ThreadRoundFinished 由 DM 在线程一轮结束时调用（含线程自设跟进与定时任务的延迟提交轮）：记下回复、有回复时交给协调者，并让排队的线程补上空位。
// 同一轮重复回报只会写一次协调者事件（去重键为 thread_id + round_id）。
func (s *Service) ThreadRoundFinished(ctx context.Context, ownerUserID string, conversationID string, roundID string, reply string) {
	logger := logx.FromContext(ctx)
	thread, err := s.repo.GetThreadByConversation(ctx, ownerUserID, conversationID)
	if err != nil {
		logger.Warn("读取线程失败，结果未交给协调者", "conversation_id", conversationID, "err", err)
		return
	}
	reply = clipRunes(strings.TrimSpace(reply), threadReplyMaxRunes)
	if reply != "" {
		if err = s.repo.RecordThreadReply(ctx, ownerUserID, thread.ThreadID, roundID, reply); err != nil {
			logger.Warn("记录线程回复失败", "thread_id", thread.ThreadID, "err", err)
		}
		thread.LastReply = reply
	}
	value, err := s.repo.Get(ctx, ownerUserID, thread.ProjectID)
	if err != nil {
		logger.Warn("读取线程所属项目失败", "thread_id", thread.ThreadID, "err", err)
		return
	}
	mainAgentID := s.mainAgentID(ctx)
	coordinatorKey := coordinatorSessionKey(mainAgentID, value)
	// 没有回复（线程沉默或失败）时不打扰协调者；排队的线程照样补位。
	if reply != "" && coordinatorKey != "" && s.coordinators != nil && thread.State != protocol.ProjectThreadStopped {
		view := s.threadView(ctx, thread, mainAgentID)
		if err = s.coordinators.NotifyCoordinator(ctx, ownerUserID, coordinatorKey, ThreadUpdate{
			ThreadID: thread.ThreadID,
			Title:    thread.Title,
			RoundID:  roundID,
			Status:   view.Status,
			Reply:    reply,
		}); err != nil {
			logger.Warn("线程结果交给协调者失败", "thread_id", thread.ThreadID, "err", err)
		}
	}
	s.startQueuedThreads(ctx, ownerUserID, thread.ProjectID)
	s.notifyThreads(ctx, ownerUserID, thread.ProjectID)
}

// launchThread 建好线程会话并把任务说明交给线程。
func (s *Service) launchThread(ctx context.Context, thread projectstore.Thread, mainAgentID string) error {
	sessionKey := threadSessionKey(mainAgentID, thread)
	if err := s.coordinators.PrepareCoordinator(ctx, thread.OwnerUserID, sessionKey); err != nil {
		return fmt.Errorf("建线程会话: %w", err)
	}
	return s.coordinators.SendToThread(ctx, thread.OwnerUserID, sessionKey, ThreadMessage{
		ThreadID:   thread.ThreadID,
		Title:      thread.Title,
		Content:    thread.Task,
		Start:      true,
		UserQuotes: thread.UserQuotes,
		DedupeKey:  "thread_start:" + thread.ThreadID,
	})
}

// startQueuedThreads 按排队先后启动线程，直到占满并发上限；项目不在运行时不启动。失败只记日志，下次空位再试。
func (s *Service) startQueuedThreads(ctx context.Context, ownerUserID string, projectID string) {
	mainAgentID := s.mainAgentID(ctx)
	if mainAgentID == "" || s.coordinators == nil {
		return
	}
	value, err := s.repo.Get(ctx, ownerUserID, projectID)
	if err != nil || value.Status != protocol.ProjectStatusActive {
		return
	}
	threads, err := s.repo.ListThreads(ctx, ownerUserID, projectID)
	if err != nil {
		logx.FromContext(ctx).Warn("读取排队线程失败", "project_id", projectID, "err", err)
		return
	}
	free := threadConcurrency(value) - s.workingThreads(ctx, threads, mainAgentID)
	for _, thread := range threads {
		if free <= 0 {
			return
		}
		if thread.State != protocol.ProjectThreadQueued {
			continue
		}
		moved, err := s.repo.TransitionThread(ctx, ownerUserID, thread.ThreadID,
			[]protocol.ProjectThreadState{protocol.ProjectThreadQueued}, protocol.ProjectThreadOpen)
		if err != nil || !moved {
			continue
		}
		thread.State = protocol.ProjectThreadOpen
		if err = s.launchThread(ctx, thread, mainAgentID); err != nil {
			logx.FromContext(ctx).Warn("启动排队线程失败", "thread_id", thread.ThreadID, "err", err)
			continue
		}
		free--
	}
}

// silenceThread 中断线程正在运行的 run 并撤销它还没处理的输入。
func (s *Service) silenceThread(ctx context.Context, ownerUserID string, sessionKey string) error {
	if err := s.coordinators.StopCoordinator(ctx, ownerUserID, sessionKey); err != nil {
		return fmt.Errorf("中断线程: %w", err)
	}
	return s.coordinators.ForgetCoordinator(ctx, ownerUserID, sessionKey)
}

// workingThreads 统计正在占用并发位置的线程：打开着、且有 run 在跑或有待处理输入。
func (s *Service) workingThreads(ctx context.Context, threads []projectstore.Thread, mainAgentID string) int {
	count := 0
	for _, thread := range threads {
		if thread.State == protocol.ProjectThreadOpen &&
			s.coordinators.ResidentActivity(ctx, thread.OwnerUserID, threadSessionKey(mainAgentID, thread)).Working {
			count++
		}
	}
	return count
}

func (s *Service) threadView(ctx context.Context, thread projectstore.Thread, mainAgentID string) protocol.ProjectThreadView {
	sessionKey := threadSessionKey(mainAgentID, thread)
	var activity ResidentActivity
	if sessionKey != "" && s.coordinators != nil && thread.State == protocol.ProjectThreadOpen {
		activity = s.coordinators.ResidentActivity(ctx, thread.OwnerUserID, sessionKey)
	}
	return protocol.ProjectThreadView{
		ThreadID:   thread.ThreadID,
		Title:      thread.Title,
		Status:     threadStatus(thread, activity),
		CreatedBy:  thread.CreatedBy,
		SessionKey: sessionKey,
		LastReply:  thread.LastReply,
		CreatedAt:  thread.CreatedAt,
		UpdatedAt:  thread.UpdatedAt,
	}
}

// threadStatus 把生命周期与运行时事实合成一个状态；等用户优先于在跑。
func threadStatus(thread projectstore.Thread, activity ResidentActivity) protocol.ProjectThreadStatus {
	switch {
	case thread.State == protocol.ProjectThreadQueued:
		return protocol.ProjectThreadStatusQueued
	case thread.State == protocol.ProjectThreadDone:
		return protocol.ProjectThreadStatusDone
	case thread.State == protocol.ProjectThreadStopped:
		return protocol.ProjectThreadStatusStopped
	case activity.WaitingOnYou:
		return protocol.ProjectThreadStatusWaitingOnYou
	case activity.Working:
		return protocol.ProjectThreadStatusWorking
	case thread.LastReply != "":
		return protocol.ProjectThreadStatusReady
	default:
		return protocol.ProjectThreadStatusIdle
	}
}

// threadSessionKey 是线程对话的 session key；主智能体不可用时为空。
func threadSessionKey(mainAgentID string, thread projectstore.Thread) string {
	if mainAgentID == "" || thread.ConversationID == "" {
		return ""
	}
	return protocol.BuildRoomAgentSessionKey(thread.ConversationID, mainAgentID, protocol.RoomTypeDM)
}

func threadConcurrency(value projectstore.Project) int {
	if value.Settings.ThreadMaxConcurrency > 0 {
		return value.Settings.ThreadMaxConcurrency
	}
	return protocol.ProjectThreadDefaultConcurrency
}

func hasQueued(threads []projectstore.Thread) bool {
	for _, thread := range threads {
		if thread.State == protocol.ProjectThreadQueued {
			return true
		}
	}
	return false
}

// threadIndex 是协调者头部的线程索引：只列打开与排队的线程，一行一条，只在线程开合时变化。
func threadIndex(threads []projectstore.Thread) string {
	var builder strings.Builder
	for _, thread := range threads {
		if thread.State != protocol.ProjectThreadOpen && thread.State != protocol.ProjectThreadQueued {
			continue
		}
		fmt.Fprintf(&builder, "- %s [%s] %s\n", thread.ThreadID, thread.State, thread.Title)
	}
	if builder.Len() == 0 {
		return ""
	}
	return "\n<threads>\nOpen and queued threads in this project. Each one reports back with a <thread-update> when it finishes a turn.\n" +
		builder.String() + "</threads>"
}

// roundUserQuotes 逐字读出用户交给协调者那一轮的消息；读不到时不附，线程照常开工。
func (s *Service) roundUserQuotes(ctx context.Context, ownerUserID string, value projectstore.Project, mainAgentID string, roundID string) []string {
	coordinatorKey := coordinatorSessionKey(mainAgentID, value)
	if roundID == "" || coordinatorKey == "" || s.coordinators == nil {
		return nil
	}
	quotes, err := s.coordinators.RoundUserMessages(ctx, ownerUserID, coordinatorKey, roundID)
	if err != nil {
		logx.FromContext(ctx).Warn("读取用户原话失败，线程不附原话", "project_id", value.ProjectID, "err", err)
		return nil
	}
	return quotes
}

func validThreadTitle(title string) bool {
	return title != "" && utf8.RuneCountInString(title) <= threadTitleMaxRunes && !strings.ContainsAny(title, "\r\n")
}

func clipRunes(value string, limit int) string {
	if utf8.RuneCountInString(value) <= limit {
		return value
	}
	runes := []rune(value)
	return string(runes[:limit]) + "…"
}

// ReopenThread 在用户直接给已收尾的线程发消息时重新打开它；已打开或排队的线程不变。
func (s *Service) ReopenThread(ctx context.Context, ownerUserID string, conversationID string) error {
	thread, err := s.repo.GetThreadByConversation(ctx, ownerUserID, conversationID)
	if err != nil {
		return err
	}
	moved, err := s.repo.TransitionThread(ctx, ownerUserID, thread.ThreadID,
		[]protocol.ProjectThreadState{protocol.ProjectThreadDone, protocol.ProjectThreadStopped}, protocol.ProjectThreadOpen)
	if moved {
		s.notifyThreads(ctx, ownerUserID, thread.ProjectID)
	}
	return err
}

// ThreadActivityChanged 由 DM 在线程开始一轮或等用户回答的状态变化时调用，让线程列表重读状态。
func (s *Service) ThreadActivityChanged(ctx context.Context, ownerUserID string, conversationID string) {
	thread, err := s.repo.GetThreadByConversation(ctx, ownerUserID, conversationID)
	if err != nil {
		return
	}
	s.notifyThreads(ctx, ownerUserID, thread.ProjectID)
}

// SetThreadsChangedNotifier 注入线程变化的实时通知。
func (s *Service) SetThreadsChangedNotifier(notify func(ctx context.Context, ownerUserID string, projectID string)) {
	s.threadsChanged = notify
}

func (s *Service) notifyThreads(ctx context.Context, ownerUserID string, projectID string) {
	if s.threadsChanged != nil {
		s.threadsChanged(ctx, ownerUserID, projectID)
	}
}
