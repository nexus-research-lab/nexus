// INPUT: read_terminal MCP 工具、替身只读终端服务与不可变宿主上下文。
// OUTPUT: 参数校验、不可变身份注入、空终端响应与错误透传回归测试。
// POS: internal/mcp/terminal 行为测试。
package terminal

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
)

type stubTerminalReader struct {
	gotOwner  string
	gotParams ReadParams
	snapshot  *Snapshot
	err       error
}

func (s *stubTerminalReader) ReadOutput(ctx context.Context, params ReadParams) (*Snapshot, error) {
	s.gotOwner = authctx.OwnerUserID(ctx)
	s.gotParams = params
	if s.err != nil {
		return nil, s.err
	}
	return s.snapshot, nil
}

func TestBuildToolsReadTerminalBindsHostIdentityAndValidatesInput(t *testing.T) {
	now := time.Now().UTC()
	reader := &stubTerminalReader{
		snapshot: &Snapshot{
			Terminals: []SessionSummary{{
				TerminalID:   "term_1",
				Cwd:          ".",
				Shell:        "zsh",
				Status:       "running",
				CreatedAt:    now,
				LastOutputAt: now,
			}},
			Selected: &SessionSummary{
				TerminalID:   "term_1",
				Cwd:          ".",
				Shell:        "zsh",
				Status:       "running",
				CreatedAt:    now,
				LastOutputAt: now,
			},
			Output:    "Error: port 3000 in use",
			LineCount: 1,
		},
	}

	tools := BuildTools(reader, Context{OwnerUserID: "owner-1", AgentID: "agent-1"})
	if len(tools) != 1 || tools[0].Name != ToolName {
		t.Fatalf("unexpected tools: %+v", tools)
	}
	if tools[0].Annotations == nil || !tools[0].Annotations.ReadOnly || !tools[0].Annotations.ReadOnlyHint {
		t.Fatalf("read_terminal must declare ReadOnly annotations: %+v", tools[0].Annotations)
	}

	res, err := tools[0].Handler(context.Background(), map[string]any{
		"terminal_id": "  term_1 ",
		"tail_lines":  float64(80),
	})
	if err != nil || res.IsError {
		t.Fatalf("expected success, err=%v res=%+v", err, res)
	}
	if reader.gotOwner != "owner-1" || reader.gotParams.AgentID != "agent-1" || reader.gotParams.TerminalID != "term_1" || reader.gotParams.TailLines != 80 {
		t.Fatalf("unexpected bound call: owner=%q params=%+v", reader.gotOwner, reader.gotParams)
	}
	if res.StructuredContent["output"] != "Error: port 3000 in use" {
		t.Fatalf("unexpected structured content: %+v", res.StructuredContent)
	}

	// 拒绝未知参数（例如试图伪造 agent_id 或 owner）。
	badRes, err := tools[0].Handler(context.Background(), map[string]any{
		"agent_id": "other-agent",
	})
	if err != nil || !badRes.IsError {
		t.Fatalf("expected unsupported parameter error, err=%v res=%+v", err, badRes)
	}

	// 拒绝越界 tail_lines。
	rangeRes, err := tools[0].Handler(context.Background(), map[string]any{
		"tail_lines": float64(999),
	})
	if err != nil || !rangeRes.IsError {
		t.Fatalf("expected tail_lines validation error, err=%v res=%+v", err, rangeRes)
	}
}

func TestBuildToolsReadTerminalEmptyAndErrorHandling(t *testing.T) {
	emptyReader := &stubTerminalReader{
		snapshot: &Snapshot{Terminals: []SessionSummary{}},
	}
	tool := BuildTools(emptyReader, Context{OwnerUserID: "owner-1", AgentID: "agent-1"})[0]
	res, err := tool.Handler(context.Background(), map[string]any{})
	if err != nil || res.IsError {
		t.Fatalf("empty terminal snapshot should succeed, err=%v res=%+v", err, res)
	}
	if res.StructuredContent["message"] == "" {
		t.Fatalf("expected informative message when no terminal is open: %+v", res.StructuredContent)
	}

	failReader := &stubTerminalReader{err: errors.New("sandbox active")}
	failTool := BuildTools(failReader, Context{OwnerUserID: "owner-1", AgentID: "agent-1"})[0]
	failRes, err := failTool.Handler(context.Background(), map[string]any{})
	if err != nil || !failRes.IsError {
		t.Fatalf("expected tool error result, err=%v res=%+v", err, failRes)
	}
}
