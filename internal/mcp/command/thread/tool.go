// INPUT: 宿主固定的协调者线程作用域（主窗口或项目协调者）、当前轮次与模型提交的线程标题、任务。
// OUTPUT: 一级 start_thread 工具：参数扁平（title、task、quote_user），结果与 nexus.command 的 start_thread 相同。
// POS: 开后台线程的唯一入口；协调者不必先 contract 再 invoke，开线程与直接干活一样顺手。
package thread

import (
	"context"

	"github.com/nexus-research-lab/nexus/internal/mcp/sdktool"
	threadsvc "github.com/nexus-research-lab/nexus/internal/service/thread"
)

// StartTool 返回绑定协调者作用域的 start_thread 工具；线程自己的作用域不应调用。
func StartTool(service Service, scope threadsvc.CommandScope, roundID string) sdktool.Tool {
	operation := registry{service: service, scope: scope, roundID: roundID}.start()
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
