// INPUT: 宿主固定的协调者线程作用域（主窗口或项目协调者）、当前轮次与模型提交的线程输入。
// OUTPUT: 一级 start_thread / message_thread 工具：参数扁平，结果与 nexus.command 的同名操作相同。
// POS: 协调者开线程与续用线程的唯一入口；不必先 contract 再 invoke，续用已有线程和开新线程一样顺手。
package thread

import (
	"context"

	command "github.com/nexus-research-lab/nexus/internal/mcp/command"
	"github.com/nexus-research-lab/nexus/internal/mcp/sdktool"
	threadsvc "github.com/nexus-research-lab/nexus/internal/service/thread"
)

// CoordinatorTools 返回绑定协调者作用域的一级线程工具；线程自己的作用域不应调用。
func CoordinatorTools(service Service, scope threadsvc.CommandScope, roundID string) []sdktool.Tool {
	r := registry{service: service, scope: scope, roundID: roundID}
	return []sdktool.Tool{firstClassTool(r.start()), firstClassTool(r.message())}
}

func firstClassTool(operation command.Operation) sdktool.Tool {
	return sdktool.Tool{
		Name:        operation.Name,
		Description: operation.Description,
		SearchHint:  operation.SearchHint,
		AlwaysLoad:  true,
		InputSchema: operation.InputSchema,
		Handler: func(ctx context.Context, input map[string]any) (sdktool.ToolResult, error) {
			result, err := operation.Handler(ctx, input)
			if err != nil {
				return sdktool.ErrorResult(err), nil
			}
			return sdktool.ToolResult{Content: result.Content, StructuredContent: result.StructuredContent, IsError: result.IsError}, nil
		},
	}
}
