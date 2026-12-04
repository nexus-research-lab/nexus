// INPUT: HTTP 或其他产品边界已确认的失败事实。
// OUTPUT: 不包含内部诊断、路由或业务身份的 FailureCore v1 wire 模型。
// POS: 全产品失败事实的最小协议真相；领域状态机仍拥有结果与阶段的决定权。
package protocol

import (
	"strings"
)

const FailureCoreVersion = 1

// FailureCategory 是跨领域共享的粗粒度失败分类。
//
// Wire 使用开放字符串；新增服务端值不能使旧客户端解码失败。
type FailureCategory string

const (
	FailureCategoryValidation     FailureCategory = "validation"
	FailureCategoryAuthentication FailureCategory = "authentication"
	FailureCategoryAuthorization  FailureCategory = "authorization"
	FailureCategoryNotFound       FailureCategory = "not_found"
	FailureCategoryConflict       FailureCategory = "conflict"
	FailureCategoryRateLimited    FailureCategory = "rate_limited"
	FailureCategoryUnavailable    FailureCategory = "unavailable"
	FailureCategoryTimeout        FailureCategory = "timeout"
	FailureCategoryCanceled       FailureCategory = "canceled"
	FailureCategoryInternal       FailureCategory = "internal"
)

// FailureEffect 只表达已有证据能够证明的本次请求数据影响。
//
// 传输中断不得被推断为 not_applied；没有权威证据时必须使用 unknown。
// 多阶段操作不使用 partial，而由对应领域状态机分别投影各阶段结果。
type FailureEffect string

const (
	FailureEffectNotApplicable FailureEffect = "not_applicable"
	FailureEffectNotApplied    FailureEffect = "not_applied"
	FailureEffectAccepted      FailureEffect = "accepted"
	FailureEffectCommitted     FailureEffect = "committed"
	FailureEffectUnknown       FailureEffect = "unknown"
)

// FailureCore 是失败响应可选携带的最小机器可读事实。
//
// TransportRequestID 只关联一次传输尝试，不参与持久化、授权、路由、缓存、幂等或业务身份。
// Code 是带领域前缀的开放字符串；客户端不认识时必须按 Category 安全回退。
type FailureCore struct {
	Version            int             `json:"version"`
	Code               string          `json:"code"`
	Category           FailureCategory `json:"category"`
	Effect             FailureEffect   `json:"effect"`
	TransportRequestID string          `json:"transport_request_id,omitempty"`
}

// ConversationFailureCode 是面向产品恢复语义的稳定分类，不是内部错误文本。
type ConversationFailureCode string

const (
	ConversationFailureConnectionUnavailable ConversationFailureCode = "connection_unavailable"
	ConversationFailureDeliveryUnknown       ConversationFailureCode = "delivery_unknown"
	ConversationFailurePermissionNotSent     ConversationFailureCode = "permission_not_sent"
	ConversationFailureProviderConfiguration ConversationFailureCode = "provider_configuration"
	ConversationFailureProviderUnavailable   ConversationFailureCode = "provider_unavailable"
	ConversationFailureRequestRejected       ConversationFailureCode = "request_rejected"
	ConversationFailureRoundFailed           ConversationFailureCode = "round_failed"
	ConversationFailureSafetyRejected        ConversationFailureCode = "safety_rejected"
	ConversationFailureSessionLoadFailed     ConversationFailureCode = "session_load_failed"
	ConversationFailureUsageLimited          ConversationFailureCode = "usage_limited"
	ConversationFailureValidationFailed      ConversationFailureCode = "validation_failed"
)

// WithConversationFailureCode 为错误事件补充产品分类，不改变原有诊断 message。
func WithConversationFailureCode(event EventMessage, code ConversationFailureCode) EventMessage {
	if event.Data == nil {
		event.Data = make(map[string]any)
	}
	event.Data["failure_code"] = code
	return event
}

const ProviderFailureContentFiltered = "content_filtered"

// IsProviderContentFilterError 判断错误信号是否表示 Provider 内容安全拦截。
func IsProviderContentFilterError(signals ...string) bool {
	for _, signal := range signals {
		normalized := strings.ToLower(strings.TrimSpace(signal))
		if normalized == "" {
			continue
		}
		switch normalized {
		case "1301", "sensitive", "content_filter", ProviderFailureContentFiltered, "content_policy_violation":
			return true
		}
		compact := strings.Join(strings.Fields(normalized), "")
		if strings.Contains(normalized, "系统检测到输入或生成内容可能包含不安全或敏感内容") ||
			strings.Contains(normalized, "[1301]") ||
			strings.Contains(compact, `"code":"1301"`) ||
			strings.Contains(normalized, "content filter") ||
			strings.Contains(normalized, "content_filter") ||
			strings.Contains(normalized, "content policy violation") ||
			strings.Contains(normalized, "sensitive content") ||
			strings.Contains(compact, `"finish_reason":"sensitive"`) {
			return true
		}
	}
	return false
}

// IsProviderTokenLimitError 判断 Provider 是否因为上下文、输出或账户 Token
// 额度达到上限而拒绝请求。不同 Provider 会把这类错误标成
// invalid_request（并在正文带上下文/额度信号）、context_length 或 usage_limit，
// 不能只依赖一个字段名。
func IsProviderTokenLimitError(signals ...string) bool {
	for _, signal := range signals {
		normalized := strings.ToLower(strings.TrimSpace(signal))
		if normalized == "" {
			continue
		}
		compact := strings.NewReplacer("_", "", "-", "", " ", "", ".", "").Replace(normalized)
		switch compact {
		case "contextlength", "contextlengthexceeded", "contextlimit",
			"maxtokens", "maxoutputtokens", "outputtokenlimit", "tokenlimit",
			"tokenlimitexceeded", "toomanytokens", "promptistoolong",
			"requesttoolarge", "outoftokens", "notokensleft",
			"usagelimit", "usagelimitreached", "usagelimitexceeded",
			"quotaexceeded", "quotaexhausted", "insufficientquota",
			"tokenbudgetexceeded":
			return true
		}
		for _, marker := range []string{
			"contextlength", "contextlimit", "maxtokens", "maxoutputtokens",
			"outputtokenlimit", "tokenlimit", "toomanytokens",
			"promptistoolong", "requesttoolarge", "outoftokens",
			"notokensleft", "usagelimit", "quotaexceeded", "quotaexhausted",
			"insufficientquota", "tokenbudgetexceeded",
		} {
			if strings.Contains(compact, marker) {
				return true
			}
		}
		if strings.Contains(normalized, "maximum context length") ||
			strings.Contains(normalized, "context length exceeded") ||
			strings.Contains(normalized, "too many tokens") ||
			strings.Contains(normalized, "prompt is too long") ||
			strings.Contains(normalized, "request is too large") ||
			strings.Contains(normalized, "out of tokens") ||
			strings.Contains(normalized, "no tokens left") ||
			strings.Contains(normalized, "insufficient quota") ||
			strings.Contains(normalized, "token limit") ||
			strings.Contains(normalized, "usage limit") ||
			strings.Contains(normalized, "quota exceeded") ||
			strings.Contains(normalized, "quota exhausted") ||
			strings.Contains(normalized, "token budget exceeded") ||
			(strings.Contains(normalized, "上下文长度") &&
				(strings.Contains(normalized, "超过") || strings.Contains(normalized, "上限"))) ||
			(strings.Contains(normalized, "token") &&
				(strings.Contains(normalized, "耗尽") || strings.Contains(normalized, "上限"))) ||
			(strings.Contains(normalized, "额度") &&
				(strings.Contains(normalized, "用尽") || strings.Contains(normalized, "不足"))) {
			return true
		}
	}
	return false
}

const failureTypeScriptDefinitions = `
export type KnownFailureCategory =
  | 'validation'
  | 'authentication'
  | 'authorization'
  | 'not_found'
  | 'conflict'
  | 'rate_limited'
  | 'unavailable'
  | 'timeout'
  | 'canceled'
  | 'internal';

export type FailureCategory =
  | KnownFailureCategory
  | (string & Record<never, never>);

export type KnownFailureEffect =
  | 'not_applicable'
  | 'not_applied'
  | 'accepted'
  | 'committed'
  | 'unknown';

export type FailureEffect =
  | KnownFailureEffect
  | (string & Record<never, never>);

export interface FailureCore {
  version: number;
  code: string;
  category: FailureCategory;
  effect: FailureEffect;
  transport_request_id?: string;
}
`
