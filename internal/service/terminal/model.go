// INPUT: 客户端创建终端参数与 PTY 进程运行态。
// OUTPUT: 对外可序列化的终端会话信息模型。
// POS: terminal 服务传输模型；不暴露底层进程句柄或环境变量。
package terminal

import "time"

const (
	// StatusRunning 表示 PTY 进程正在运行。
	StatusRunning = "running"
	// StatusExited 表示 PTY 进程已退出。
	StatusExited = "exited"
)

// CreateParams 表示创建交互式终端会话的输入参数。
type CreateParams struct {
	AgentID   string
	ProjectID string
	Cwd       string
	Cols      int
	Rows      int
}

// SessionInfo 表示一个交互式终端会话的公开投影。
type SessionInfo struct {
	TerminalID   string    `json:"terminal_id"`
	AgentID      string    `json:"agent_id"`
	Cwd          string    `json:"cwd"`
	Shell        string    `json:"shell"`
	Cols         int       `json:"cols"`
	Rows         int       `json:"rows"`
	Status       string    `json:"status"`
	ExitCode     *int      `json:"exit_code,omitempty"`
	CreatedAt    time.Time `json:"created_at"`
	LastOutputAt time.Time `json:"last_output_at"`
}

// ReadOutputParams 表示只读查询当前 Agent 终端输出的输入参数。
type ReadOutputParams struct {
	AgentID    string
	TerminalID string
	TailLines  int
	MaxBytes   int
	ListOnly   bool
}

// OutputSnapshot 表示清洗、截断后的只读终端输出快照与会话列表。
type OutputSnapshot struct {
	Terminals []SessionInfo `json:"terminals"`
	Selected  *SessionInfo  `json:"selected,omitempty"`
	Output    string        `json:"output,omitempty"`
	LineCount int           `json:"line_count"`
	Truncated bool          `json:"truncated"`
}
