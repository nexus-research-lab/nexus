package protocol

import "time"

// ThreadScopeKind 是线程所属的常驻协调者：主窗口（main）或某个 Project 的协调者（project）。
type ThreadScopeKind string

// 线程作用域。
const (
	ThreadScopeMain    ThreadScopeKind = "main"
	ThreadScopeProject ThreadScopeKind = "project"
)

// ThreadScope 标出一组线程的归属；ProjectID 只在 project 作用域非空。
type ThreadScope struct {
	Kind      ThreadScopeKind `json:"scope"`
	ProjectID string          `json:"project_id,omitempty"`
}

// MainThreadScope 是主窗口的线程作用域。
func MainThreadScope() ThreadScope { return ThreadScope{Kind: ThreadScopeMain} }

// ProjectThreadScope 是某个项目的线程作用域。
func ProjectThreadScope(projectID string) ThreadScope {
	return ThreadScope{Kind: ThreadScopeProject, ProjectID: projectID}
}

// ThreadState 是线程的生命周期：queued 等并发空位，open 可收消息，done / stopped 已收尾，再收到消息会重新打开。
type ThreadState string

// 线程生命周期。
const (
	ThreadQueued  ThreadState = "queued"
	ThreadOpen    ThreadState = "open"
	ThreadDone    ThreadState = "done"
	ThreadStopped ThreadState = "stopped"
)

// ThreadStatus 是给人和协调者看的线程状态：生命周期叠加运行时事实（是否在跑、是否在等用户），读取时推导。
type ThreadStatus string

// 线程状态：working 有 run 或待处理输入；waiting_on_you 在等用户审批或回答；ready 已回复、等协调者或用户看；
// idle 已打开但还没有回复；queued / done / stopped 与生命周期同名。
const (
	ThreadStatusQueued       ThreadStatus = "queued"
	ThreadStatusWorking      ThreadStatus = "working"
	ThreadStatusWaitingOnYou ThreadStatus = "waiting_on_you"
	ThreadStatusReady        ThreadStatus = "ready"
	ThreadStatusIdle         ThreadStatus = "idle"
	ThreadStatusDone         ThreadStatus = "done"
	ThreadStatusStopped      ThreadStatus = "stopped"
)

// 每个作用域的默认并发上限与每日新建上限；项目可在设置里改并发上限。
const (
	ThreadDefaultConcurrency = 3
	ThreadDailyLimit         = 20
)

// ThreadTaskMaxRunes 是开线程任务说明与给线程追加输入的长度上限。
const ThreadTaskMaxRunes = ProjectInstructionsMaxRunes

// ThreadCreatedBy 标出线程是协调者开的还是用户自己开的。
type ThreadCreatedBy string

// 线程来源。
const (
	ThreadByCoordinator ThreadCreatedBy = "coordinator"
	ThreadByUser        ThreadCreatedBy = "user"
)

// ThreadView 是一条线程的视图；SessionKey 是线程对话的 session key，前端用它收发消息。
type ThreadView struct {
	ThreadID   string          `json:"thread_id"`
	Title      string          `json:"title"`
	Status     ThreadStatus    `json:"status"`
	CreatedBy  ThreadCreatedBy `json:"created_by"`
	SessionKey string          `json:"session_key,omitempty"`
	// LastReply 是线程最近一轮给用户看的回复，即它的工作总结。
	LastReply string    `json:"last_reply,omitempty"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}
