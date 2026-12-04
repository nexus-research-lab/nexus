// INPUT: 宿主固定的线程工具调用方（主窗口或项目协调者，或其中的某条线程）与模型提交的线程输入。
// OUTPUT: 线程的 inspect/invoke 操作目录与 applied/rejected 结果（协调者的 start_thread / message_thread 由 tool.go 作为一级工具暴露）；标题、任务与消息在这里裁剪一次。
// POS: 线程的唯一模型适配层；协调者能开线程、发消息与收尾，线程能改自己的标题、给协调者捎话、给有依赖的线程发消息、把自己标为办完；
// 作用域由宿主判定，模型不能冒充别的对话或跨作用域指定线程。
package thread

import (
	"bytes"
	"context"
	"encoding/json"
	"strings"

	command "github.com/nexus-research-lab/nexus/internal/mcp/command"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	threadsvc "github.com/nexus-research-lab/nexus/internal/service/thread"
)

// InspectOperation 是 thread domain 的固定 inspect 操作。
const InspectOperation = "list_threads"

// Service 是 thread service 提供的线程能力。
type Service interface {
	CommandScopeOf(ctx context.Context, ownerUserID string, conversationID string) (*threadsvc.CommandScope, error)
	List(ctx context.Context, ownerUserID string, scope protocol.ThreadScope) ([]protocol.ThreadView, error)
	Start(ctx context.Context, ownerUserID string, scope protocol.ThreadScope, input threadsvc.StartInput) (protocol.ThreadView, error)
	Message(ctx context.Context, ownerUserID string, scope protocol.ThreadScope, threadID string, input threadsvc.MessageInput) (protocol.ThreadView, error)
	Rename(ctx context.Context, ownerUserID string, scope protocol.ThreadScope, threadID string, title string) (protocol.ThreadView, error)
	MessageCoordinator(ctx context.Context, ownerUserID string, scope protocol.ThreadScope, threadID string, message string, requestKey string) error
	Close(ctx context.Context, ownerUserID string, scope protocol.ThreadScope, threadID string, outcome protocol.ThreadState) (protocol.ThreadView, error)
}

type registry struct {
	service Service
	scope   threadsvc.CommandScope
	// roundID 是调用方当前这一轮；协调者要求附上用户原话时，宿主只从这一轮取。
	roundID string
}

// BuildAll 返回绑定当前常驻对话的线程操作：协调者列出与收尾自己作用域的线程（开线程与续用线程走一级 start_thread / message_thread 工具，见 tool.go），
// 线程只能管自己、捎话给协调者或有依赖的线程。
func BuildAll(service Service, scope threadsvc.CommandScope, roundID string) []command.Operation {
	r := registry{service: service, scope: scope, roundID: roundID}
	if scope.ThreadID != "" {
		return []command.Operation{r.list(), r.renameSelf(), r.messageCoordinator(), r.messagePeer(), r.closeSelf()}
	}
	return []command.Operation{r.list(), r.close()}
}

func (r registry) list() command.Operation {
	return command.Operation{
		Name:        InspectOperation,
		Description: "List the threads in this conversation's scope (the ones you or the coordinator opened) in the order they were opened, each with its status (queued, working, waiting_on_you, ready, idle, done, stopped) and its latest reply.",
		SearchHint:  "thread list status project 线程 列表 状态",
		InputSchema: objectSchema(map[string]any{}),
		ReadOnly:    true,
		Annotations: &command.OperationAnnotations{ReadOnlyHint: true, ReadOnly: true},
		Handler: func(ctx context.Context, _ map[string]any) (command.Result, error) {
			items, err := r.service.List(ctx, r.scope.OwnerUserID, r.scope.Scope)
			if err != nil {
				return rejected(err), nil
			}
			return structured(map[string]any{"threads": items}), nil
		},
	}
}

type startInput struct {
	Title     string `json:"title"`
	Task      string `json:"task"`
	QuoteUser bool   `json:"quote_user,omitempty"`
}

// quoteUserSchema 让协调者要求宿主把用户这一轮的原话逐字附给线程。
var quoteUserSchema = map[string]any{
	"type": "boolean",
	"description": "Set true when this work comes from what the user said in this turn: the host attaches their messages verbatim, " +
		"so the thread hears the user's own words (including approval for a step they explicitly asked for) instead of your retelling.",
}

func (r registry) quoteRound(quote bool) string {
	if quote {
		return r.roundID
	}
	return ""
}

func (r registry) start() command.Operation {
	return command.Operation{
		Name: "start_thread",
		Description: "Open a background thread for one piece of work. The thread runs on its own in the same working directory with its own context, shows the user a progress list and a final summary, and reports each finished turn back to you as a <thread-update>; this conversation stays free meanwhile. " +
			"Open one for long or multi-step work, or when the user asks for background work; answer quick questions and do one-step things yourself. Threads beyond the concurrency limit wait in a queue and start in order; a daily cap applies.",
		SearchHint: "thread start open new task parallel 开线程 新任务 并行",
		InputSchema: objectSchema(map[string]any{
			"title":      map[string]any{"type": "string", "description": "Required. What the thread is for, three to six words in the user's language, leading with the verb of the goal, e.g. \"Fix Safari export button\". At most 80 characters, one line."},
			"task":       map[string]any{"type": "string", "description": "Required. The full task for the thread: the goal, the scope, what done looks like, and any facts it needs. The thread starts with nothing else from this conversation."},
			"quote_user": quoteUserSchema,
		}, "title", "task"),
		Handler: func(ctx context.Context, input map[string]any) (command.Result, error) {
			var parsed startInput
			if err := decodeInput(input, &parsed); err != nil {
				return rejected(err), nil
			}
			view, err := r.service.Start(ctx, r.scope.OwnerUserID, r.scope.Scope, threadsvc.StartInput{
				Title:        strings.TrimSpace(parsed.Title),
				Task:         strings.TrimSpace(parsed.Task),
				CreatedBy:    protocol.ThreadByCoordinator,
				QuoteRoundID: r.quoteRound(parsed.QuoteUser),
			})
			if err != nil {
				return rejected(err), nil
			}
			return applied(map[string]any{"thread": view}), nil
		},
	}
}

type messageInput struct {
	ThreadID  string `json:"thread_id"`
	Message   string `json:"message"`
	QuoteUser bool   `json:"quote_user,omitempty"`
}

func (r registry) message() command.Operation {
	return command.Operation{
		Name: "message_thread",
		Description: "Continue an existing thread instead of opening a new one: a follow-up, revision, redo, or extension of work it already did, an answer it needs, or a change of direction. " +
			"The thread keeps its context, files, and history, so prefer this over start_thread whenever the ask builds on a thread's work. A done thread reopens; a queued thread cannot be messaged until it starts.",
		SearchHint: "thread message send follow up 线程 发消息 补充",
		InputSchema: objectSchema(map[string]any{
			"thread_id":  map[string]any{"type": "string", "description": "Required. The thread_id from list_threads or start_thread."},
			"message":    map[string]any{"type": "string", "description": "Required. What the thread should know or do now; it reaches the thread as a message from you, not from the user."},
			"quote_user": quoteUserSchema,
		}, "thread_id", "message"),
		Handler: func(ctx context.Context, input map[string]any) (command.Result, error) {
			var parsed messageInput
			if err := decodeInput(input, &parsed); err != nil {
				return rejected(err), nil
			}
			view, err := r.service.Message(ctx, r.scope.OwnerUserID, r.scope.Scope, parsed.ThreadID, threadsvc.MessageInput{
				Message:      strings.TrimSpace(parsed.Message),
				QuoteRoundID: r.quoteRound(parsed.QuoteUser),
			})
			if err != nil {
				return rejected(err), nil
			}
			return applied(map[string]any{"thread": view}), nil
		},
	}
}

type closeInput struct {
	ThreadID string `json:"thread_id"`
	Outcome  string `json:"outcome"`
}

func (r registry) close() command.Operation {
	return command.Operation{
		Name:        "close_thread",
		Description: "Close a thread. outcome=done when its work is finished; outcome=stopped to abandon it, which also interrupts its running work and drops its unprocessed input. Its slot goes to the next queued thread.",
		SearchHint:  "thread close done stop cancel 线程 收尾 停止",
		InputSchema: objectSchema(map[string]any{
			"thread_id": map[string]any{"type": "string", "description": "Required. The thread_id to close."},
			"outcome":   map[string]any{"type": "string", "enum": []string{string(protocol.ThreadDone), string(protocol.ThreadStopped)}, "description": "Required. done or stopped."},
		}, "thread_id", "outcome"),
		Idempotent: true,
		Handler: func(ctx context.Context, input map[string]any) (command.Result, error) {
			var parsed closeInput
			if err := decodeInput(input, &parsed); err != nil {
				return rejected(err), nil
			}
			return r.closeThread(ctx, parsed.ThreadID, protocol.ThreadState(parsed.Outcome))
		},
	}
}

func (r registry) closeSelf() command.Operation {
	return command.Operation{
		Name:        "close_thread",
		Description: "Mark this thread done once its task is finished and nothing is left for you or the user to do. Send your final reply first. A later message from the user or the coordinator reopens it.",
		SearchHint:  "thread close done finish 线程 收尾 完成",
		InputSchema: objectSchema(map[string]any{}),
		Idempotent:  true,
		Handler: func(ctx context.Context, _ map[string]any) (command.Result, error) {
			return r.closeThread(ctx, r.scope.ThreadID, protocol.ThreadDone)
		},
	}
}

type renameInput struct {
	Title string `json:"title"`
}

func (r registry) renameSelf() command.Operation {
	return command.Operation{
		Name:        "rename_thread",
		Description: "Rename this thread when its goal changes or narrows and the title no longer says what it works on now. Three to six words in the user's language, leading with the verb of the goal.",
		SearchHint:  "thread rename title 线程 改标题",
		InputSchema: objectSchema(map[string]any{
			"title": map[string]any{"type": "string", "description": "Required. The new title; at most 80 characters, one line."},
		}, "title"),
		Idempotent: true,
		Handler: func(ctx context.Context, input map[string]any) (command.Result, error) {
			var parsed renameInput
			if err := decodeInput(input, &parsed); err != nil {
				return rejected(err), nil
			}
			view, err := r.service.Rename(ctx, r.scope.OwnerUserID, r.scope.Scope, r.scope.ThreadID, strings.TrimSpace(parsed.Title))
			if err != nil {
				return rejected(err), nil
			}
			return applied(map[string]any{"thread": view}), nil
		},
	}
}

type coordinatorInput struct {
	Message string `json:"message"`
}

func (r registry) messageCoordinator() command.Operation {
	return command.Operation{
		Name: "message_coordinator",
		Description: "Send a message to the coordinator that opened this thread (the main chat or the project coordinator); the user does not see it. Use it to ask for a separate thread for work that does not belong to this one, or to pass along something the coordinator needs. " +
			"Do not use it for status: the coordinator already receives every reply you give the user.",
		SearchHint: "thread coordinator message ask separate thread 协调者 捎话 另开线程",
		InputSchema: objectSchema(map[string]any{
			"message": map[string]any{"type": "string", "description": "Required. What you need, in plain prose, with only the background it takes."},
		}, "message"),
		ContextHandler: func(ctx context.Context, input map[string]any, call *command.CallContext) (command.Result, error) {
			var parsed coordinatorInput
			if err := decodeInput(input, &parsed); err != nil {
				return rejected(err), nil
			}
			requestKey := ""
			if call != nil {
				requestKey = call.RequestID
			}
			if err := r.service.MessageCoordinator(ctx, r.scope.OwnerUserID, r.scope.Scope, r.scope.ThreadID, strings.TrimSpace(parsed.Message), requestKey); err != nil {
				return rejected(err), nil
			}
			return applied(map[string]any{}), nil
		},
	}
}

type peerInput struct {
	ThreadID string `json:"thread_id"`
	Message  string `json:"message"`
}

func (r registry) messagePeer() command.Operation {
	return command.Operation{
		Name: "message_thread",
		Description: "Send a message to another thread opened by the same coordinator; the user does not see it, and that thread answers the user in its own conversation. " +
			"Use it only when that thread's work depends on yours or yours depends on theirs, and tell it when you finish something it is waiting on.",
		SearchHint: "thread message other thread dependency 线程 互相 发消息 依赖",
		InputSchema: objectSchema(map[string]any{
			"thread_id": map[string]any{"type": "string", "description": "Required. The other thread's thread_id from list_threads."},
			"message":   map[string]any{"type": "string", "description": "Required. What that thread should know or do now."},
		}, "thread_id", "message"),
		Handler: func(ctx context.Context, input map[string]any) (command.Result, error) {
			var parsed peerInput
			if err := decodeInput(input, &parsed); err != nil {
				return rejected(err), nil
			}
			view, err := r.service.Message(ctx, r.scope.OwnerUserID, r.scope.Scope, parsed.ThreadID, threadsvc.MessageInput{
				Message:      strings.TrimSpace(parsed.Message),
				FromThreadID: r.scope.ThreadID,
			})
			if err != nil {
				return rejected(err), nil
			}
			return applied(map[string]any{"thread": view}), nil
		},
	}
}

func (r registry) closeThread(ctx context.Context, threadID string, outcome protocol.ThreadState) (command.Result, error) {
	view, err := r.service.Close(ctx, r.scope.OwnerUserID, r.scope.Scope, threadID, outcome)
	if err != nil {
		return rejected(err), nil
	}
	return applied(map[string]any{"thread": view}), nil
}

func objectSchema(properties map[string]any, required ...string) map[string]any {
	return map[string]any{
		"type":                 "object",
		"properties":           properties,
		"additionalProperties": false,
		"required":             append([]string{}, required...),
	}
}

func decodeInput(input map[string]any, target any) error {
	payload, err := json.Marshal(input)
	if err != nil {
		return err
	}
	decoder := json.NewDecoder(bytes.NewReader(payload))
	decoder.DisallowUnknownFields()
	return decoder.Decode(target)
}

func structured(data map[string]any) command.Result {
	payload, _ := json.Marshal(data)
	return command.Result{
		Content:           []map[string]any{{"type": "text", "text": string(payload)}},
		StructuredContent: data,
	}
}

func applied(data map[string]any) command.Result {
	data["outcome"] = string(protocol.MutationResultApplied)
	return structured(data)
}

func rejected(err error) command.Result {
	data := map[string]any{"outcome": string(protocol.MutationResultRejected), "message": err.Error()}
	result := structured(data)
	result.IsError = true
	return result
}
