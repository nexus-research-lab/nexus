// INPUT: Handler 已验证的请求体、HTTP 状态与显式 opt-in 的失败事实。
// OUTPUT: 保持旧 envelope 的 JSON 响应、安全文案与可选 FailureCore 解析失败。
// POS: Handler 共享 HTTP 边界；不推断业务结果、不改变身份或事务。
package shared

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/infra/logx"
	"github.com/nexus-research-lab/nexus/internal/protocol"
)

// API 提供处理器共享的 HTTP 响应与上下文辅助能力。
type API struct {
	logger *slog.Logger
}

// NewAPI 创建共享 API 辅助器。
func NewAPI(logger *slog.Logger) *API {
	return &API{logger: logger}
}

// BaseLogger 返回处理器基础 logger。
func (a *API) BaseLogger() *slog.Logger {
	if a != nil && a.logger != nil {
		return a.logger
	}
	return logx.NewDiscardLogger()
}

// HandleNotImplemented 返回占位路由 handler。
func (a *API) HandleNotImplemented(group string) http.HandlerFunc {
	return func(writer http.ResponseWriter, request *http.Request) {
		a.WriteJSON(writer, http.StatusNotImplemented, map[string]any{
			"code": 1,
			"msg":  "not_implemented",
			"data": map[string]any{
				"group": group,
				"path":  request.URL.Path,
			},
		})
	}
}

// WriteJSON 写入原始 JSON 响应。
func (a *API) WriteJSON(writer http.ResponseWriter, status int, payload map[string]any) {
	writer.Header().Set("Content-Type", "application/json; charset=utf-8")
	writer.WriteHeader(status)
	encoder := json.NewEncoder(writer)
	encoder.SetEscapeHTML(false)
	_ = encoder.Encode(payload)
}

// WriteSuccess 写入成功响应。
func (a *API) WriteSuccess(writer http.ResponseWriter, data any) {
	a.WriteJSON(writer, http.StatusOK, map[string]any{
		"code":    "0000",
		"message": "success",
		"success": true,
		"data":    data,
	})
}

// WriteFailure 写入失败响应。
func (a *API) WriteFailure(writer http.ResponseWriter, status int, detail string) {
	clientDetail := strings.TrimSpace(detail)
	if status >= http.StatusInternalServerError && isClientCanceledDetail(clientDetail) {
		status = 499
	}
	if clientDetail != "" {
		if isClientCanceledDetail(clientDetail) {
			a.BaseLogger().Debug("HTTP 请求已取消", "status", status, "has_detail", true)
		} else {
			// 旧 Handler 只提供一段无法区分来源的文本，其中可能包含用户输入、
			// Provider 正文、路径或秘密。兼容响应继续按旧规则投影，但共享日志
			// 只记录存在性；需要原因详情的领域应改用结构化、已脱敏日志。
			a.BaseLogger().Warn("HTTP 请求失败", "status", status, "has_detail", true)
		}
	}
	clientDetail = GatewayClientErrorDetail(status, clientDetail)
	a.WriteJSON(writer, status, map[string]any{
		"code":    strconv.Itoa(status),
		"message": "failed",
		"success": false,
		"data": map[string]any{
			"detail": clientDetail,
		},
	})
}

// BindJSON 解析 JSON 请求体。
func (a *API) BindJSON(writer http.ResponseWriter, request *http.Request, target any) bool {
	return a.bindJSONWithOptions(writer, request, target, false)
}

// BindJSONError 解析已显式接入 FailureCore 的 JSON 请求体。
//
// 旧 BindJSON 保持原有 wire；只有能够证明 Handler 尚未进入业务阶段的端点
// 才应使用本入口，并由调用方提供稳定 code 和 not_applied 证据。
func (a *API) BindJSONError(
	writer http.ResponseWriter,
	request *http.Request,
	target any,
	spec FailureSpec,
) bool {
	if err := DecodeJSONBody(request.Body, target, false); err != nil {
		spec.Cause = err
		a.WriteError(writer, request, http.StatusBadRequest, spec)
		return false
	}
	return true
}

// BindJSONAllowEmpty 解析可为空的 JSON 请求体。
func (a *API) BindJSONAllowEmpty(writer http.ResponseWriter, request *http.Request, target any) bool {
	return a.bindJSONWithOptions(writer, request, target, true)
}

func (a *API) bindJSONWithOptions(
	writer http.ResponseWriter,
	request *http.Request,
	target any,
	allowEmpty bool,
) bool {
	if err := DecodeJSONBody(request.Body, target, allowEmpty); err != nil {
		if allowEmpty && errors.Is(err, io.EOF) {
			return true
		}
		a.WriteFailure(writer, http.StatusBadRequest, "请求参数错误")
		return false
	}
	return true
}

// DecodeJSONBody 解析并校验单个 JSON 顶层值。
func DecodeJSONBody(body io.Reader, target any, allowEmpty bool) error {
	decoder := json.NewDecoder(body)
	if err := decoder.Decode(target); err != nil {
		if allowEmpty && errors.Is(err, io.EOF) {
			return io.EOF
		}
		return err
	}
	var extra any
	if err := decoder.Decode(&extra); err != nil {
		if errors.Is(err, io.EOF) {
			return nil
		}
	}
	return errors.New("json body must contain a single top-level value")
}

// GatewayClientErrorDetail 规范化客户端可见错误文案。
func GatewayClientErrorDetail(status int, detail string) string {
	switch status {
	case 499:
		return "请求已取消"
	case http.StatusBadRequest:
		if IsClientMessageText(detail) {
			return detail
		}
		return "请求参数错误"
	case http.StatusUnauthorized:
		return "未授权"
	case http.StatusForbidden:
		return "禁止访问"
	case http.StatusNotFound:
		return "资源不存在"
	case http.StatusConflict:
		return "请求冲突"
	case http.StatusUnprocessableEntity:
		if IsClientMessageText(detail) {
			return detail
		}
		return "请求无效"
	default:
		if status >= http.StatusInternalServerError {
			return "服务内部错误"
		}
		if IsClientMessageText(detail) {
			return detail
		}
		return "请求失败"
	}
}

func isClientCanceledDetail(detail string) bool {
	normalized := strings.ToLower(strings.TrimSpace(detail))
	return normalized == "context canceled" ||
		normalized == "context deadline exceeded" ||
		strings.Contains(normalized, "client disconnected") ||
		strings.Contains(normalized, "request canceled")
}

// IsClientMessageError 判断错误是否适合直接返回给客户端。
func IsClientMessageError(err error) bool {
	if err == nil {
		return false
	}
	return IsClientMessageText(err.Error())
}

// IsClientMessageText 判断文本是否属于客户端可理解错误。
func IsClientMessageText(message string) bool {
	return strings.Contains(message, "不能为空") ||
		strings.Contains(message, "不一致") ||
		strings.Contains(message, "不正确") ||
		strings.Contains(message, "已存在") ||
		strings.Contains(message, "至少") ||
		strings.Contains(message, "不支持") ||
		strings.Contains(message, "不能作为") ||
		strings.Contains(message, "不能超过") ||
		(strings.Contains(message, "默认模型仍使用 Provider") &&
			strings.Contains(message, "请先在设置中切换默认模型")) ||
		strings.Contains(message, " is required") ||
		strings.Contains(message, " must be ") ||
		strings.Contains(message, "正在运行中")
}

// IsStructuredSessionKeyError 判断错误是否为结构化 session key 错误。
func IsStructuredSessionKeyError(err error) bool {
	if err == nil {
		return false
	}
	var target protocol.StructuredSessionKeyError
	return errors.As(err, &target)
}

// Int64Value 读取 map[string]any 中的整数值。
func Int64Value(value any) int64 {
	switch typed := value.(type) {
	case int:
		return int64(typed)
	case int64:
		return typed
	case float64:
		return int64(typed)
	default:
		return 0
	}
}

// PublicAuthRoute 判断是否为无需认证的公开路由。
func PublicAuthRoute(request *http.Request) bool {
	if request == nil {
		return true
	}
	if request.Method == http.MethodOptions {
		return true
	}
	path := strings.TrimSpace(request.URL.Path)
	// 桌面 App 的 Web 静态资源不属于 API 面，认证只由 `/nexus/v1` 业务接口承担。
	if path != "/nexus/v1" && !strings.HasPrefix(path, "/nexus/v1/") {
		return true
	}
	if strings.HasPrefix(path, "/nexus/v1/internal/") {
		return true
	}
	if strings.HasSuffix(path, "/internal/runtime/configuration") {
		return true
	}
	switch path {
	case "/nexus/v1/health",
		"/nexus/v1/system/version",
		"/nexus/v1/runtime/options",
		"/nexus/v1/auth/status",
		// 部署能力在登录前就要读取，只暴露 enabled 布尔值，不含身份或组织数据。
		"/nexus/v1/team/capabilities":
		return true
	case "/nexus/v1/connectors/oauth/callback":
		return request.Method == http.MethodPost
	default:
		return false
	}
}

// ErrorRule 描述一条领域错误到旧版 WriteFailure 状态码与文案的映射规则。
// Target 非空时按 errors.Is 匹配，否则按 Match 判定；Detail 为空时沿用 err.Error()。
type ErrorRule struct {
	Target error
	Match  func(error) bool
	Status int
	Detail string
}

// WriteMappedFailure 按顺序匹配 rules 并写入 WriteFailure；未命中时使用兜底状态与文案。
func (a *API) WriteMappedFailure(
	writer http.ResponseWriter,
	err error,
	fallbackStatus int,
	fallbackDetail string,
	rules ...ErrorRule,
) {
	for _, rule := range rules {
		matched := (rule.Target != nil && errors.Is(err, rule.Target)) || (rule.Match != nil && rule.Match(err))
		if !matched {
			continue
		}
		detail := rule.Detail
		if detail == "" {
			detail = err.Error()
		}
		a.WriteFailure(writer, rule.Status, detail)
		return
	}
	if fallbackDetail == "" && err != nil {
		fallbackDetail = err.Error()
	}
	a.WriteFailure(writer, fallbackStatus, fallbackDetail)
}

// FailureRule 描述一条领域错误到 FailureCore 响应的映射规则。
type FailureRule struct {
	Target   error
	Match    func(error) bool
	Status   int
	Code     string
	Category protocol.FailureCategory
	Effect   protocol.FailureEffect
	Detail   string
}

// WriteMappedError 按顺序匹配 rules 并写入 FailureCore；Detail 为空且 Target 非空时使用 Target.Error()。
func (a *API) WriteMappedError(
	writer http.ResponseWriter,
	request *http.Request,
	err error,
	fallbackStatus int,
	fallback FailureSpec,
	rules ...FailureRule,
) {
	for _, rule := range rules {
		matched := (rule.Target != nil && errors.Is(err, rule.Target)) || (rule.Match != nil && rule.Match(err))
		if !matched {
			continue
		}
		detail := rule.Detail
		if detail == "" && rule.Target != nil {
			detail = rule.Target.Error()
		}
		effect := rule.Effect
		if effect == "" {
			effect = protocol.FailureEffectNotApplied
		}
		a.WriteError(writer, request, rule.Status, FailureSpec{
			Code:     rule.Code,
			Category: rule.Category,
			Effect:   effect,
			Detail:   detail,
			Cause:    err,
		})
		return
	}
	fallback.Cause = err
	a.WriteError(writer, request, fallbackStatus, fallback)
}

// ParseBoolQuery 解析常见布尔查询参数（1/true/yes/y/on）。
func ParseBoolQuery(value string) bool {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "1", "true", "yes", "y", "on":
		return true
	default:
		return false
	}
}
