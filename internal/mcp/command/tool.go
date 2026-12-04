// INPUT: 宿主绑定的 physical-round Actor 与 Goal/Execution/Automation/Subagent 领域分发函数。
// OUTPUT: nexus.command 工具、对象化结果、可信 typed receipt，以及独立于业务回执的可选调用诊断。
// POS: 模型工具协议与 Nexus 领域 command adapter 之间的唯一 MCP 边界。
package command

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	nexusmcp "github.com/nexus-research-lab/nexus/internal/mcp"
	"github.com/nexus-research-lab/nexus/internal/mcp/sdktool"
)

const ToolName = "command"

const requestIDCorrection = "request_id 必须在工具顶层提供，为 8-128 位 ASCII 字母、数字、点、下划线、冒号或连字符；例如 submit-work-20260910-001（每个新意图生成唯一 ID，不要固定复用示例）。本次请求未执行，请补齐或修正 ID 后再调用，不要重复原错误参数；已通过校验的同一意图重试保持原 ID，结果未知时先对账。"

var errInvalidRequestID = errors.New(requestIDCorrection)

// ValidateRequestID 在任何副作用之前验证请求身份，并返回统一纠错说明。
func ValidateRequestID(value string) error {
	if !ValidRequestID(value) {
		return errInvalidRequestID
	}
	return nil
}

// Handler 接收已经通过 MCP envelope 校验的 command 请求。
type Handler func(context.Context, Request) (any, error)

// allDomains 是 command 工具的全部 domain，按描述里的顺序排列。
var allDomains = []string{DomainGoal, DomainExecution, DomainComputer, DomainAutomation, DomainSubagent, DomainFollowUp, DomainThread}

var domainLabels = map[string]string{
	DomainGoal: "Goal", DomainExecution: "Execution", DomainComputer: "Computer Use", DomainAutomation: "Automation",
	DomainSubagent: "Subagent", DomainFollowUp: "跟进（follow_up）", DomainThread: "后台线程（thread）",
}

var domainSearchHints = map[string]string{
	DomainGoal: "goal 目标", DomainExecution: "execution 执行", DomainComputer: "computer use 电脑", DomainAutomation: "automation 自动化",
	DomainSubagent: "subagent", DomainFollowUp: "follow up 跟进", DomainThread: "thread 线程",
}

// NewTool 构建统一 nexus server 中开放全部 domain 的 command 工具定义。
func NewTool(handler Handler, diagnostics ...*Diagnostics) sdktool.Tool {
	return NewToolForDomains(handler, nil, diagnostics...)
}

// NewToolForDomains 构建只描述指定 domain 的 command 工具；domains 为空时开放全部。拒绝其余 domain 由 handler 负责。
func NewToolForDomains(handler Handler, domains []string, diagnostics ...*Diagnostics) sdktool.Tool {
	inputSchema := inputSchema()
	var diagnostic *Diagnostics
	if len(diagnostics) > 0 {
		diagnostic = diagnostics[0]
	}
	if len(domains) == 0 {
		domains = allDomains
	}
	labels := make([]string, 0, len(domains))
	hints := []string{"nexus"}
	for _, domain := range domains {
		labels = append(labels, domainLabels[domain])
		hints = append(hints, domainSearchHints[domain])
	}
	hints = append(hints, "contract inspect invoke plan apply")
	return sdktool.Tool{
		Name: ToolName,
		Description: "调用 Nexus 托管的 " + strings.Join(labels, "、") + " 命令。" +
			"用 contract 获取操作目录和精确输入 schema，再按对应 domain 使用 inspect/invoke 或 plan/apply；Execution 本轮已返回或宿主内联的 exact schema 可直接复用，权限仍以最新 binding 和 allowed_actions 为准。",
		SearchHint:  strings.Join(hints, " "),
		AlwaysLoad:  true,
		InputSchema: inputSchema,
		Annotations: &sdktool.ToolAnnotations{Destructive: true},
		Handler: func(ctx context.Context, input map[string]any) (output sdktool.ToolResult, toolErr error) {
			ctx, call := diagnostic.start(ctx, input)
			returned := false
			defer func() { call.finish(ctx, output, returned) }()
			if err := ValidateInput(inputSchema, input); err != nil {
				observeDiagnosticError(ctx, "invalid_envelope", err)
				returned = true
				if strings.Contains(err.Error(), "at $.request_id ") {
					return errorResult(fmt.Errorf("%w。%s", err, requestIDCorrection)), nil
				}
				return errorResult(err), nil
			}
			if handler == nil {
				observeDiagnosticError(ctx, "handler_unavailable", nil)
				returned = true
				return errorResult(errors.New("Nexus command handler 尚未装配")), nil
			}
			result, err := handler(ctx, requestFromInput(input))
			if err != nil {
				observeDiagnosticError(ctx, "handler_error", err)
				returned = true
				return errorResult(err), nil
			}
			output = toolResult(result)
			returned = true
			return output, nil
		},
	}
}

func inputSchema() map[string]any {
	return map[string]any{
		"type": "object",
		"properties": map[string]any{
			"domain": map[string]any{
				"type": "string", "enum": []string{DomainAutomation, DomainGoal, DomainExecution, DomainComputer, DomainSubagent, DomainFollowUp, DomainThread},
			},
			"action": map[string]any{
				"description": "goal/execution：contract、inspect（固定读取，省略 operation）、invoke（提供 operation 和 request_id）；automation：contract、inspect（提供查询 operation）、plan、apply；subagent：contract、inspect（list）、invoke（其他 operation）；follow_up：contract、inspect（固定读取，省略 operation）、invoke；thread（仅主窗口、项目协调者与它们的线程）：contract、inspect（固定读取，省略 operation）、invoke。",
				"type":        "string", "enum": []string{
					ActionContract, ActionInspect, ActionInvoke, ActionPlan, ActionApply,
				},
			},
			"operation": map[string]any{"type": "string", "description": "使用宿主提供或 contract 返回的精确 operation；contract 可指定它以读取精确 input_schema。goal/execution/subagent/follow_up/thread 的固定 inspect 必须省略。"},
			"input":     map[string]any{"type": "object", "additionalProperties": true},
			"request_id": map[string]any{
				"type": "string", "minLength": 8, "maxLength": 128,
				"pattern":     requestIDPattern.String(),
				"description": "顶层请求 ID，不放在 input 中。goal/execution/follow_up/thread 的 action=invoke、automation 的 action=apply 和 subagent 的 mutation 必填；contract/inspect 及 subagent 只读操作可省略。仅允许 8-128 位 ASCII 字母、数字、点、下划线、冒号或连字符，例如 submit-work-20260910-001。每个新意图生成唯一 ID；同一意图重试复用，结果未知先对账，不要通过换 ID 重放。",
			},
			"expected_revision": map[string]any{"type": "string", "description": "automation apply 必填的顶层字段，原样复制最近 plan 返回的 current_revision；其他 domain 省略。"},
			"plan_digest":       map[string]any{"type": "string", "description": "automation apply 必填的顶层字段，原样复制同一 plan 返回的 plan_digest，并保持 input 一致；其他 domain 省略。"},
		},
		"required":             []string{"domain", "action"},
		"additionalProperties": false,
	}
}

func requestFromInput(input map[string]any) Request {
	request := Request{
		Domain:           stringValue(input["domain"]),
		Action:           stringValue(input["action"]),
		Operation:        stringValue(input["operation"]),
		RequestID:        stringValue(input["request_id"]),
		ExpectedRevision: stringValue(input["expected_revision"]),
		PlanDigest:       stringValue(input["plan_digest"]),
	}
	request.Input, _ = input["input"].(map[string]any)
	return request
}

func toolResult(value any) sdktool.ToolResult {
	if result, ok := value.(Result); ok {
		return sdktool.ToolResult{
			Content: result.Content, StructuredContent: result.StructuredContent, IsError: result.IsError,
		}
	}
	payload, err := json.Marshal(value)
	if err != nil {
		return errorResult(err)
	}
	var decoded any
	if err = json.Unmarshal(payload, &decoded); err != nil {
		return errorResult(err)
	}
	structured, ok := decoded.(map[string]any)
	if !ok {
		// MCP 结构结果必须是对象；列表等值放入 result，文本仍保留原始 JSON。
		structured = map[string]any{"result": decoded}
	}
	return sdktool.ToolResult{
		Content:           []map[string]any{{"type": "text", "text": string(payload)}},
		StructuredContent: structured,
	}
}

func errorResult(err error) sdktool.ToolResult {
	message := "Nexus command 失败"
	if err != nil && strings.TrimSpace(err.Error()) != "" {
		message = err.Error()
	}
	structured := map[string]any{"error": message}
	var invalid *OperationInputError
	if errors.As(err, &invalid) {
		structured["operation"] = invalid.Operation
		structured["input_schema"] = invalid.Schema
		structured["executed"] = false
	}
	return sdktool.ToolResult{
		Content:           []map[string]any{{"type": "text", "text": message}},
		StructuredContent: structured,
		IsError:           true,
	}
}

// HandleSemantic 执行 contract/inspect/invoke，并为每次 invoke 记录可信回执。
func HandleSemantic(
	ctx context.Context,
	actor Actor,
	domain string,
	inspectOperation string,
	operations []Operation,
	request Request,
) (any, error) {
	observeSemanticOperation(ctx, request, inspectOperation, operations)
	action := strings.ToLower(strings.TrimSpace(request.Action))
	switch action {
	case ActionContract:
		return BuildContract(domain, inspectOperation, request.Operation, operations)
	case ActionInspect:
		if strings.TrimSpace(request.Operation) != "" {
			if inspectOperation == "" {
				return nil, errors.New("当前作用域没有固定 inspect 操作，请使用 contract 查询可用操作")
			}
			return nil, inspectUsageError(domain, inspectOperation)
		}
		operation, ok := FindOperation(operations, inspectOperation)
		if !ok {
			return nil, fmt.Errorf("%s inspect operation 未装配", domain)
		}
		return operation.Invoke(ctx, request.Input, nil)
	case ActionInvoke:
		// 先纠正入口，避免模型为固定 inspect 操作反复补 request_id 或等待注册。
		if inspectOperation != "" && strings.TrimSpace(request.Operation) == inspectOperation {
			return nil, inspectUsageError(domain, inspectOperation)
		}
		if err := ValidateRequestID(request.RequestID); err != nil {
			return nil, fmt.Errorf("invoke %w", err)
		}
		operation, ok := FindOperation(operations, request.Operation)
		if !ok {
			return nil, fmt.Errorf("未知或不可 invoke 的 %s operation %q", domain, request.Operation)
		}
		result, err := operation.Invoke(ctx, request.Input, &CallContext{
			RequestID: request.RequestID,
			SessionID: actor.Round.CommandContext.CurrentSDKSessionID(),
		})
		if err != nil {
			result = Result{
				StructuredContent: map[string]any{
					"outcome": "rejected",
					"message": err.Error(),
				},
				IsError: true,
			}
		}
		recordReceipt(actor, request.RequestID, domain, operation.Name, request.Input, result)
		return result, err
	default:
		return nil, fmt.Errorf("%s 只支持 contract、inspect、invoke", domain)
	}
}

func inspectUsageError(domain, operation string) error {
	return fmt.Errorf("%s 是 %s 的固定 inspect 操作，不能通过 invoke 调用。请调用 {\"domain\":%q,\"action\":\"inspect\"}，不要传 operation；如需指定读取目标，保留符合该操作 schema 的 input。等待注册或重试原调用不会解决此入口错误。", operation, domain, domain)
}

func recordReceipt(
	actor Actor,
	requestID string,
	domain string,
	operation string,
	input map[string]any,
	result Result,
) {
	if actor.Round.CommandReceipts == nil {
		return
	}
	receipt := nexusmcp.CommandReceipt{
		RequestID: requestID, Domain: domain, Operation: operation,
	}
	if result.StructuredContent != nil {
		receipt.Outcome = stringValue(result.StructuredContent["outcome"])
		receipt.Message = stringValue(result.StructuredContent["message"])
		receipt.ReasonCode = stringValue(result.StructuredContent["reason_code"])
		receipt.ErrorCode = stringValue(result.StructuredContent["error_code"])
		receipt.MutationStatus = stringValue(result.StructuredContent["mutation_status"])
		receipt.RecoveryAction = stringValue(result.StructuredContent["recovery_action"])
		receipt.ExecutionID = stringValue(result.StructuredContent["execution_id"])
		receipt.Changed = stringSliceValue(result.StructuredContent["changed"])
		receipt.SnapshotRevision = int64Value(result.StructuredContent["snapshot_revision"])
		if goalValue, ok := result.StructuredContent["goal"].(map[string]any); ok {
			receipt.GoalStatus = stringValue(goalValue["status"])
		}
		if receipt.GoalID == "" {
			receipt.GoalID = stringValue(result.StructuredContent["goalId"])
		}
	}
	authority, ok := actor.GoalMutationAuthority.Load()
	if actor.GoalResponsibilityState != nil {
		if shared, sharedOK := actor.GoalResponsibilityState.LoadGoalAuthority(); sharedOK {
			authority, ok = shared, true
		}
	}
	if ok {
		receipt.GoalID = authority.GoalID
		receipt.GoalBound = strings.TrimSpace(authority.GoalID) != "" &&
			strings.TrimSpace(authority.ExecutionID) != ""
	}
	if state := actor.Round.CommandContext.ResponsibilityAuthority; state != nil {
		if responsibility, loaded := state.Load(); loaded {
			if receipt.ExecutionID == "" {
				receipt.ExecutionID = strings.TrimSpace(responsibility.ExecutionID)
			}
			if binding := responsibility.WorkBinding; binding != nil {
				receipt.WorkItemID = binding.WorkItemID
				receipt.AssignmentID = binding.AssignmentID
				receipt.AttemptID = binding.AttemptID
			}
		}
	}
	if operation == GoalOperationUpdate && receipt.GoalStatus == "" {
		receipt.GoalStatus = stringValue(input["status"])
	}
	actor.Round.CommandReceipts.Record(receipt)
}

func stringValue(value any) string {
	if value == nil {
		return ""
	}
	return strings.TrimSpace(fmt.Sprint(value))
}

func stringSliceValue(value any) []string {
	switch typed := value.(type) {
	case []string:
		return append([]string(nil), typed...)
	case []any:
		result := make([]string, 0, len(typed))
		for _, item := range typed {
			if value := stringValue(item); value != "" {
				result = append(result, value)
			}
		}
		return result
	default:
		return nil
	}
}

func int64Value(value any) int64 {
	switch typed := value.(type) {
	case int64:
		return typed
	case int:
		return int64(typed)
	case float64:
		return int64(typed)
	case json.Number:
		result, _ := typed.Int64()
		return result
	default:
		return 0
	}
}
