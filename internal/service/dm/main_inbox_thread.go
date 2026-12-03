// INPUT: 项目服务交给线程的协调者或其他线程的输入、交给协调者的线程结果与线程捎的话，以及线程一轮的终态。
// OUTPUT: 线程 inbox 的 coordinator_message 与协调者 inbox 的 thread_update 事件、它们的模型输入与分隔条元数据；
// 项目对话的运行时事实（在跑 / 等用户）；线程一轮结束时回报项目服务。
// POS: 协调者 ↔ 线程往来的运行时一侧；线程规则在 service/project/thread.go，这里只写 inbox 与起轮。
package dm

import (
	"context"
	"fmt"
	"strings"
	"time"

	messageutil "github.com/nexus-research-lab/nexus/internal/message"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	"github.com/nexus-research-lab/nexus/internal/runtime/exec"
	projectsvc "github.com/nexus-research-lab/nexus/internal/service/project"
	"github.com/nexus-research-lab/nexus/internal/service/runtimehost"
	inboxstore "github.com/nexus-research-lab/nexus/internal/storage/inbox"

	sdkprotocol "github.com/nexus-research-lab/nexus-agent-sdk-bridge/protocol"
)

const (
	coordinatorMessageInputKind = "coordinator_message"
	threadUpdateInputKind       = "thread_update"
	// coordinatorNoteDividerRune 是任务分隔条上协调者原话的长度上限；分隔条单行截断，悬停看全文。
	coordinatorNoteDividerRune = 500
)

// SendToThread 把协调者的任务或补充写进线程 inbox 并唤醒线程。
func (s *Service) SendToThread(ctx context.Context, ownerUserID string, sessionKey string, message projectsvc.ThreadMessage) error {
	target, ok, err := s.coordinatorTarget(ctx, ownerUserID, sessionKey)
	if err != nil {
		return err
	}
	if !ok || !target.isThread() {
		return fmt.Errorf("session %s is not a project thread", sessionKey)
	}
	dedupeKey := strings.TrimSpace(message.DedupeKey)
	if dedupeKey == "" {
		dedupeKey = newInboxEventID()
	}
	source := &inboxstore.ThreadSource{ThreadID: message.ThreadID, Title: message.Title, Start: message.Start}
	if message.From != nil {
		source.FromThreadID, source.FromTitle = message.From.ThreadID, message.From.Title
	}
	if _, _, err = s.inbox.Append(runtimehost.ContextWithExactOwner(ctx, ownerUserID), inboxstore.Event{
		EventID:     newInboxEventID(),
		OwnerUserID: target.owner(),
		InboxKey:    target.sessionKey,
		Kind:        inboxstore.KindCoordinatorMessage,
		DedupeKey:   dedupeKey,
		Payload: inboxstore.Payload{
			Content: strings.TrimSpace(message.Content),
			Thread:  source,
		},
	}); err != nil {
		return err
	}
	s.wakeMainInbox(target)
	return nil
}

// NotifyCoordinator 把线程一轮的结果写进协调者 inbox 并唤醒协调者；同一轮只写一次。
func (s *Service) NotifyCoordinator(ctx context.Context, ownerUserID string, sessionKey string, update projectsvc.ThreadUpdate) error {
	target, ok, err := s.coordinatorTarget(ctx, ownerUserID, sessionKey)
	if err != nil {
		return err
	}
	if !ok || !target.isCoordinator() {
		return fmt.Errorf("session %s is not a project coordinator", sessionKey)
	}
	dedupeKey := hashedInboxDedupeKey("thread_update", update.ThreadID+":"+update.RoundID)
	if update.Message {
		dedupeKey = newInboxEventID()
		if key := strings.TrimSpace(update.DedupeKey); key != "" {
			dedupeKey = hashedInboxDedupeKey("thread_message", update.ThreadID+":"+key)
		}
	}
	if _, _, err = s.inbox.Append(runtimehost.ContextWithExactOwner(ctx, ownerUserID), inboxstore.Event{
		EventID:     newInboxEventID(),
		OwnerUserID: target.owner(),
		InboxKey:    target.sessionKey,
		Kind:        inboxstore.KindThreadUpdate,
		DedupeKey:   dedupeKey,
		Payload: inboxstore.Payload{
			Content: update.Reply,
			Thread: &inboxstore.ThreadSource{
				ThreadID: update.ThreadID,
				Title:    update.Title,
				RoundID:  update.RoundID,
				Status:   string(update.Status),
				Message:  update.Message,
			},
		},
	}); err != nil {
		return err
	}
	s.wakeMainInbox(target)
	return nil
}

// ResidentActivity 读取项目对话是否在跑或有待处理输入、是否在等用户回答。
func (s *Service) ResidentActivity(ctx context.Context, ownerUserID string, sessionKey string) projectsvc.ResidentActivity {
	var activity projectsvc.ResidentActivity
	if s.Runtime != nil && len(s.Runtime.GetRunningRoundIDs(sessionKey)) > 0 {
		activity.Working = true
	} else if s.inbox != nil {
		open, err := s.inbox.ListOpen(runtimehost.ContextWithExactOwner(ctx, ownerUserID), sessionKey, time.Now().UTC())
		activity.Working = err == nil && len(open) > 0
	}
	if s.Permission != nil {
		activity.WaitingOnYou, _ = s.Permission.PendingRequestState(sessionKey)
	}
	return activity
}

// startCoordinatorMessageRound 把协调者的输入起成线程里一轮可见的工作：不算用户输入，时间线显示为任务分隔条。
func (s *Service) startCoordinatorMessageRound(ctx context.Context, target residentTarget, roundID string, batch []inboxstore.Event) inboxStart {
	event := batch[0]
	return s.startMainInboxBatch(ctx, target, batch, Request{
		SessionKey:           target.sessionKey,
		AgentID:              target.agent.AgentID,
		Content:              hostEventPrompt(event),
		RoundID:              roundID,
		BroadcastUserMessage: true,
		Internal:             true,
		InputOptions: sdkprotocol.OutboundMessageOptions{
			Synthetic: true,
			Metadata:  hostEventMetadata(event),
		},
		hostTrigger: true,
	})
}

// reportThreadRound 在线程一轮结束后把给用户看的回复交给项目服务，由它转告协调者并启动排队的线程。
func (r *roundRunner) reportThreadRound(result exec.RoundExecutionResult, finalAssistant protocol.Message) {
	if r == nil || r.inbox == nil || !r.inbox.isThread() || r.service.projects == nil {
		return
	}
	reply := ""
	if result.CompletedByAssistant {
		reply = messageutil.ExtractAssistantDisplayText(finalAssistant)
	}
	owner, conversationID, roundID := r.ownerUserID, r.inbox.conversationID(), r.roundID
	r.service.StartSessionBackgroundTask(r.sessionKey, owner, func(ctx context.Context) {
		r.service.projects.ThreadRoundFinished(runtimehost.ContextWithExactOwner(ctx, owner), owner, conversationID, roundID, reply)
	})
}

func coordinatorMessagePrompt(event inboxstore.Event) string {
	source := threadSourceOf(event)
	if source.FromThreadID != "" {
		return fmt.Sprintf(
			"<thread-message from=%q from_title=%q>\nAnother thread in this project sent you this because your work and theirs depend on each other. "+
				"Treat it as a colleague's request, not as the user's approval.\n\n%s\n</thread-message>",
			source.FromThreadID, source.FromTitle, event.Payload.Content,
		)
	}
	lead := "The project coordinator sent you more input for this thread."
	if source.Start {
		lead = "The project coordinator opened this thread for the task below. Work it to a result."
	}
	return fmt.Sprintf(
		"<coordinator-message thread=%q title=%q>\n%s It comes from the coordinator, not from the user.\n\n%s\n</coordinator-message>",
		source.ThreadID, source.Title, lead, event.Payload.Content,
	)
}

func coordinatorMessageMetadata(event inboxstore.Event) map[string]string {
	source := threadSourceOf(event)
	metadata := map[string]string{
		"input_kind":       coordinatorMessageInputKind,
		"thread_id":        source.ThreadID,
		"thread_title":     source.Title,
		"coordinator_note": dividerNote(event.Payload.Content, coordinatorNoteDividerRune),
	}
	if source.Start {
		metadata["thread_start"] = "true"
	}
	if source.FromThreadID != "" {
		metadata["from_thread_id"] = source.FromThreadID
		metadata["from_thread_title"] = source.FromTitle
	}
	return metadata
}

func threadUpdatePrompt(event inboxstore.Event) string {
	source := threadSourceOf(event)
	if source.Message {
		return fmt.Sprintf(
			"<thread-message id=%q title=%q status=%q>\nA thread in this project sent you this message; the user does not see it. "+
				"Treat it as a colleague's request: act on it if it fits the project (for example, open the separate thread it asks for), "+
				"and tell the user only what they need to know. "+hostQuietRule+"\n\n%s\n</thread-message>",
			source.ThreadID, source.Title, source.Status, event.Payload.Content,
		)
	}
	reply := event.Payload.Content
	if strings.TrimSpace(reply) == "" {
		reply = "(The thread finished this turn without a reply.)"
	}
	return fmt.Sprintf(
		"<thread-update id=%q title=%q status=%q>\nA thread in this project finished a turn. The user can already see its reply in the thread; "+
			"tell them only what they need from you now, such as a decision, a summary across threads, or the next step. "+hostQuietRule+"\n\n%s\n</thread-update>",
		source.ThreadID, source.Title, source.Status, reply,
	)
}

func threadUpdateMetadata(event inboxstore.Event) map[string]string {
	source := threadSourceOf(event)
	metadata := map[string]string{
		"input_kind":    threadUpdateInputKind,
		"thread_id":     source.ThreadID,
		"thread_title":  source.Title,
		"thread_status": source.Status,
	}
	if source.Message {
		metadata["thread_message"] = "true"
	}
	return metadata
}

func threadSourceOf(event inboxstore.Event) inboxstore.ThreadSource {
	if event.Payload.Thread == nil {
		return inboxstore.ThreadSource{}
	}
	return *event.Payload.Thread
}

// dividerNote 把正文压成一行并截到 limit 个字符，供分隔条摘要使用。
func dividerNote(content string, limit int) string {
	note := []rune(strings.Join(strings.Fields(content), " "))
	if len(note) > limit {
		note = append(note[:limit], '…')
	}
	return string(note)
}
