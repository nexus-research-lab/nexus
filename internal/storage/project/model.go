// INPUT: projects / project_context_items 两张表的行。
// OUTPUT: 仓储与服务共用的 Project、ContextItem 行模型；settings 列即 protocol.ProjectSettings 的 JSON，conversation_id 标识协调者对话。
// POS: Project 持久化模型；wire 视图在 internal/protocol/project.go，不在这里加 JSON 展示字段。
package project

import (
	"errors"
	"time"

	"github.com/nexus-research-lab/nexus/internal/protocol"
)

var (
	// ErrNotFound 表示 owner 下没有该项目或条目。
	ErrNotFound = errors.New("project not found")
	// ErrRevisionConflict 表示条件更新时 revision 已被别的写入推进。
	ErrRevisionConflict = errors.New("project revision conflict")
	// ErrWorkDirTaken 表示同一 owner 下已有项目使用该工作目录。
	ErrWorkDirTaken = errors.New("project work dir already used by another project")
)

// Project 是一个人在一个工作目录里的长期工作。
type Project struct {
	ProjectID    string
	OwnerUserID  string
	WorkDir      string
	Name         string
	Goal         string
	Instructions string
	Status       protocol.ProjectStatus
	WorkDirState protocol.ProjectWorkDirState
	Settings     protocol.ProjectSettings
	// ConversationID 是协调者对话的会话标识：session key 为 agent:<main_agent_id>:ws:dm:<ConversationID>。
	ConversationID string
	Revision       int64
	CreatedAt      time.Time
	UpdatedAt      time.Time
}

// ContextItem 是用户上传给项目的附加文件；BlobRef 是项目状态目录 context/ 下的文件名。
type ContextItem struct {
	ItemID    string
	ProjectID string
	Label     string
	BlobRef   string
	Size      int64
	CreatedAt time.Time
	UpdatedAt time.Time
}
