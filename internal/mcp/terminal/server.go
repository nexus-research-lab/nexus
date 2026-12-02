// INPUT: 不可变的宿主 Agent/owner 身份与只读终端查询参数（terminal_id / tail_lines / list_only）。
// OUTPUT: 当前 Agent 工作台终端的清洗尾部输出与会话摘要（严格只读，不可写入 stdin 或启停终端）。
// POS: nexus.read_terminal MCP 传输边界；仅在桌面宿主模式挂载，永不接受模型传入的 owner 或 agent_id。
package terminal

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	"github.com/nexus-research-lab/nexus/internal/mcp/sdktool"
)

const (
	// ToolName 是挂载在单一 nexus MCP server 下的只读终端感知工具名。
	ToolName = "read_terminal"

	maxTailLines = 400
)

// SessionSummary 表示单个工作台终端会话的只读摘要。
type SessionSummary struct {
	TerminalID   string    `json:"terminal_id"`
	Cwd          string    `json:"cwd"`
	Shell        string    `json:"shell"`
	Status       string    `json:"status"`
	ExitCode     *int      `json:"exit_code,omitempty"`
	CreatedAt    time.Time `json:"created_at"`
	LastOutputAt time.Time `json:"last_output_at"`
}

// ReadParams 表示消费侧窄接口的终端输出查询参数。
type ReadParams struct {
	AgentID    string
	TerminalID string
	TailLines  int
	ListOnly   bool
}

// Snapshot 表示返回给模型的只读终端输出快照。
type Snapshot struct {
	Terminals []SessionSummary `json:"terminals"`
	Selected  *SessionSummary  `json:"selected,omitempty"`
	Output    string           `json:"output,omitempty"`
	LineCount int              `json:"line_count"`
	Truncated bool             `json:"truncated"`
}

// Service 是 read_terminal 依赖的最小只读终端读取端口。
type Service interface {
	ReadOutput(context.Context, ReadParams) (*Snapshot, error)
}

// Context 持有宿主在 physical round 中固化的不可变身份。
type Context struct {
	OwnerUserID string
	AgentID     string
}

// BuildTools 构建绑定当前 Agent 身份的只读工作台终端感知工具。
func BuildTools(service Service, scope Context) []sdktool.Tool {
	return []sdktool.Tool{{
		Name: ToolName,
		Description: "只读查看用户在右侧工作台为当前智能体打开的交互式终端输出（如运行中的 dev server、测试或构建报错）。" +
			"省略 terminal_id 时默认读取最近活跃的终端；传入 list_only=true 可仅列出当前打开的终端列表。" +
			"本工具严格只读，不能向终端输入命令或控制进程；若需执行命令请使用常规命令工具。",
		SearchHint: "terminal console shell output logs dev server error build 终端 输出 日志 报错",
		InputSchema: map[string]any{
			"type":                 "object",
			"additionalProperties": false,
			"properties": map[string]any{
				"terminal_id": map[string]any{
					"type":        "string",
					"description": "可选。要读取的终端 ID；省略时自动选择当前智能体最近活跃的终端。",
				},
				"tail_lines": map[string]any{
					"type":        "integer",
					"minimum":     1,
					"maximum":     maxTailLines,
					"description": "可选。返回末尾多少行清洗后的纯文本输出，默认 120，最大 400。",
				},
				"list_only": map[string]any{
					"type":        "boolean",
					"description": "可选。为 true 时仅返回终端会话元数据列表，不读取输出正文。",
				},
			},
		},
		Annotations: &sdktool.ToolAnnotations{
			ReadOnly:     true,
			ReadOnlyHint: true,
		},
		Handler: func(ctx context.Context, input map[string]any) (sdktool.ToolResult, error) {
			params, err := parseReadParams(input, scope.AgentID)
			if err != nil {
				return sdktool.ErrorResult(err), nil
			}
			if service == nil || scope.OwnerUserID == "" || scope.AgentID == "" {
				return sdktool.ErrorResult(errors.New("read_terminal requires an active desktop Agent round")), nil
			}
			scopedCtx := authctx.WithPrincipal(ctx, &authctx.Principal{
				UserID:     scope.OwnerUserID,
				Role:       authctx.RoleOwner,
				AuthMethod: "terminal_mcp_runtime",
			})
			snapshot, err := service.ReadOutput(scopedCtx, params)
			if err != nil {
				return sdktool.ErrorResult(err), nil
			}
			return renderSnapshot(snapshot), nil
		},
	}}
}

func parseReadParams(input map[string]any, agentID string) (ReadParams, error) {
	for key := range input {
		switch key {
		case "terminal_id", "tail_lines", "list_only":
		default:
			return ReadParams{}, errors.New("unsupported parameter: " + key)
		}
	}

	params := ReadParams{
		AgentID: agentID,
	}
	if rawID, exists := input["terminal_id"]; exists && rawID != nil {
		id, ok := rawID.(string)
		if !ok {
			return ReadParams{}, errors.New("terminal_id must be a string")
		}
		params.TerminalID = strings.TrimSpace(id)
	}
	if rawLines, exists := input["tail_lines"]; exists && rawLines != nil {
		lines := sdktool.IntArg(input, "tail_lines")
		if lines < 1 || lines > maxTailLines {
			return ReadParams{}, errors.New("tail_lines must be an integer between 1 and 400")
		}
		params.TailLines = lines
	}
	if rawListOnly, exists := input["list_only"]; exists && rawListOnly != nil {
		listOnly, ok := rawListOnly.(bool)
		if !ok {
			return ReadParams{}, errors.New("list_only must be a boolean")
		}
		params.ListOnly = listOnly
	}
	return params, nil
}

func renderSnapshot(snapshot *Snapshot) sdktool.ToolResult {
	if snapshot == nil {
		snapshot = &Snapshot{Terminals: []SessionSummary{}}
	}
	terminals := snapshot.Terminals
	if terminals == nil {
		terminals = []SessionSummary{}
	}
	payload := map[string]any{
		"terminals":  terminals,
		"line_count": snapshot.LineCount,
		"truncated":  snapshot.Truncated,
	}
	if snapshot.Selected != nil {
		payload["selected"] = snapshot.Selected
		payload["output"] = snapshot.Output
	} else if len(terminals) == 0 {
		payload["message"] = "No workbench terminal is currently open for this agent."
	}
	return sdktool.StructuredJSONResult(payload)
}
