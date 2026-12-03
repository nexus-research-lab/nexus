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

// ProjectSettings 是协调者与 thread 的默认配置；P1 只存不用。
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

// ProjectGoalDraft 是「转为项目」时由对话摘要出的目标草稿。
type ProjectGoalDraft struct {
	Goal string `json:"goal"`
}
