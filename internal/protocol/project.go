package protocol

import "time"

// ProjectStatus 是 Project 的生命周期状态。
type ProjectStatus string

// Project 生命周期：暂停时协调者不再处理宿主事件（定时任务、跟进、恢复），用户消息照常；
// 归档后协调者对话只读，定时任务停用。
const (
	ProjectStatusActive   ProjectStatus = "active"
	ProjectStatusPaused   ProjectStatus = "paused"
	ProjectStatusArchived ProjectStatus = "archived"
)

// ProjectWorkDirState 是工作目录最近一次探测的结果；missing 时不再启动新 run。
type ProjectWorkDirState string

// 工作目录状态。
const (
	ProjectWorkDirOK      ProjectWorkDirState = "ok"
	ProjectWorkDirMissing ProjectWorkDirState = "missing"
)

// ProjectInstructionsMaxRunes 是项目指令的长度上限（按字符计）。
const ProjectInstructionsMaxRunes = 16000

// ProjectSettings 是协调者与 thread 的默认配置；目前只用 ThreadMaxConcurrency（0 取默认值），其余只存不用。
type ProjectSettings struct {
	CoordinatorModel      string `json:"coordinator_model,omitempty"`
	ThreadExecutorAgentID string `json:"thread_executor_agent_id,omitempty"`
	ThreadModel           string `json:"thread_model,omitempty"`
	ThreadEffort          string `json:"thread_effort,omitempty"`
	ThreadMaxConcurrency  int    `json:"thread_max_concurrency,omitempty"`
}

// ProjectView 是 Project 的 HTTP 视图。
type ProjectView struct {
	ProjectID    string              `json:"project_id"`
	Name         string              `json:"name"`
	WorkDir      string              `json:"work_dir"`
	WorkDirState ProjectWorkDirState `json:"work_dir_state"`
	Goal         string              `json:"goal"`
	Instructions string              `json:"instructions"`
	Status       ProjectStatus       `json:"status"`
	Settings     ProjectSettings     `json:"settings"`
	// CoordinatorSessionKey 是协调者对话的 session key，前端用它收发消息；主智能体不可用时为空。
	CoordinatorSessionKey string    `json:"coordinator_session_key,omitempty"`
	Revision              int64     `json:"revision"`
	CreatedAt             time.Time `json:"created_at"`
	UpdatedAt             time.Time `json:"updated_at"`
}

// ProjectContextItemView 是一个附加上下文文件；内容按需由协调者读取，不随列表返回。
type ProjectContextItemView struct {
	ItemID    string    `json:"item_id"`
	Label     string    `json:"label"`
	Size      int64     `json:"size"`
	CreatedAt time.Time `json:"created_at"`
}

// ProjectWorkDirCandidate 是服务端部署里可选作工作目录的已有目录。
type ProjectWorkDirCandidate struct {
	Name    string `json:"name"`
	WorkDir string `json:"work_dir"`
	InUse   bool   `json:"in_use"`
}

// ProjectThreadState 是线程的生命周期：queued 等并发空位，open 可收消息，done / stopped 已收尾，再收到消息会重新打开。
type ProjectThreadState string

// 线程生命周期。
const (
	ProjectThreadQueued  ProjectThreadState = "queued"
	ProjectThreadOpen    ProjectThreadState = "open"
	ProjectThreadDone    ProjectThreadState = "done"
	ProjectThreadStopped ProjectThreadState = "stopped"
)

// ProjectThreadStatus 是给人和协调者看的线程状态：生命周期叠加运行时事实（是否在跑、是否在等用户），读取时推导。
type ProjectThreadStatus string

// 线程状态：working 有 run 或待处理输入；waiting_on_you 在等用户审批或回答；ready 已回复、等协调者或用户看；
// idle 已打开但还没有回复；queued / done / stopped 与生命周期同名。
const (
	ProjectThreadStatusQueued       ProjectThreadStatus = "queued"
	ProjectThreadStatusWorking      ProjectThreadStatus = "working"
	ProjectThreadStatusWaitingOnYou ProjectThreadStatus = "waiting_on_you"
	ProjectThreadStatusReady        ProjectThreadStatus = "ready"
	ProjectThreadStatusIdle         ProjectThreadStatus = "idle"
	ProjectThreadStatusDone         ProjectThreadStatus = "done"
	ProjectThreadStatusStopped      ProjectThreadStatus = "stopped"
)

// 线程的默认并发上限与每日新建上限。
const (
	ProjectThreadDefaultConcurrency = 3
	ProjectThreadDailyLimit         = 20
)

// ProjectThreadCreatedBy 标出线程是协调者开的还是用户自己开的。
type ProjectThreadCreatedBy string

// 线程来源。
const (
	ProjectThreadByCoordinator ProjectThreadCreatedBy = "coordinator"
	ProjectThreadByUser        ProjectThreadCreatedBy = "user"
)

// ProjectThreadView 是一条线程的视图；SessionKey 是线程对话的 session key，前端用它收发消息。
type ProjectThreadView struct {
	ThreadID   string                 `json:"thread_id"`
	Title      string                 `json:"title"`
	Status     ProjectThreadStatus    `json:"status"`
	CreatedBy  ProjectThreadCreatedBy `json:"created_by"`
	SessionKey string                 `json:"session_key,omitempty"`
	// LastReply 是线程最近一轮给用户看的回复，即它的工作总结。
	LastReply string    `json:"last_reply,omitempty"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}
