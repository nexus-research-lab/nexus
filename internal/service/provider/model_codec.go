// INPUT: Stored model facts and explicit user overrides.
// OUTPUT: Versioned automatic facts; historical inferred positives are not trusted.
// POS: Provider model JSON codec; user overrides never pass through legacy filtering.
package provider

import (
	"encoding/json"
	"errors"
	"regexp"
	"strconv"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/infra/logx"
)

func encodeModelCapabilities(input ModelCapabilities) string {
	payload, err := json.Marshal(input)
	if err != nil {
		return "{}"
	}
	return string(payload)
}

func decodeModelCapabilities(raw string) ModelCapabilities {
	var result ModelCapabilities
	if err := json.Unmarshal([]byte(strings.TrimSpace(raw)), &result); err != nil {
		return ModelCapabilities{}
	}
	return result
}

// facts_version distinguishes observed/imported facts from older records which
// mixed remote metadata with model-name guesses. Re-discovery upgrades the record.
func encodeModelAutoCapabilities(input ModelCapabilities) string {
	payload, _ := json.Marshal(struct {
		ModelCapabilities
		FactsVersion int `json:"facts_version"`
	}{input, 1})
	return string(payload)
}

func decodeModelAutoCapabilities(raw string) ModelCapabilities {
	result := decodeModelCapabilities(raw)
	var metadata struct {
		FactsVersion int `json:"facts_version"`
	}
	_ = json.Unmarshal([]byte(raw), &metadata)
	if metadata.FactsVersion != 1 {
		if result.Vision != nil && *result.Vision {
			result.Vision = nil
		}
		if result.Reasoning != nil && *result.Reasoning {
			result.Reasoning = nil
		}
	}
	return result
}

func encodeProviderOptions(input map[string]any) string {
	if len(input) == 0 {
		return "{}"
	}
	payload, err := json.Marshal(input)
	if err != nil {
		return "{}"
	}
	return string(payload)
}

func decodeProviderOptions(raw string) map[string]any {
	var result map[string]any
	if err := json.Unmarshal([]byte(strings.TrimSpace(raw)), &result); err != nil || result == nil {
		return map[string]any{}
	}
	return result
}

var bearerTokenPattern = regexp.MustCompile(`(?i)(bearer\s+)[a-z0-9._\-]+`)

func sanitizeHTTPError(err error) error {
	if err == nil {
		return nil
	}
	return errors.New(sanitizeErrorMessage(err.Error()))
}

func sanitizeHTTPBody(body []byte, secrets ...string) string {
	value := sanitizeErrorMessage(string(body), secrets...)
	if len(value) > 400 {
		return value[:400] + "..."
	}
	return value
}

func sanitizedBodyPreview(body []byte, secrets ...string) string {
	return logx.PreviewText(sanitizeErrorMessage(string(body), secrets...), 2000)
}

func sanitizeErrorMessage(message string, secrets ...string) string {
	sanitized := bearerTokenPattern.ReplaceAllString(message, "${1}<redacted>")
	for _, marker := range []string{"Authorization", "authorization", "x-api-key", "api-key"} {
		sanitized = strings.ReplaceAll(sanitized, marker, "<redacted-header>")
	}
	for _, secret := range secrets {
		trimmed := strings.TrimSpace(secret)
		if trimmed == "" {
			continue
		}
		sanitized = strings.ReplaceAll(sanitized, trimmed, "<redacted>")
	}
	return strings.TrimSpace(sanitized)
}

var (
	claudeEffortLevels   = []string{"low", "medium", "high", "max"}
	openAIEffortLevels   = []string{"low", "medium", "high"}
	deepSeekEffortLevels = []string{"low", "high", "max"}
	// GLM-5.3 强制思考，档位与 SDK 模型卡一致；5.1/5.2 尚无已验证的强度策略。
	glmEffortLevels = []string{"low", "high", "max"}
)

// modelEffortLevels 按模型家族返回可选强度；未知模型不开放，避免展示无效档位。
func modelEffortLevels(modelID string, reasoning *bool) []string {
	if reasoning != nil && !*reasoning {
		return nil
	}
	normalized := strings.ToLower(strings.TrimSpace(modelID))
	switch {
	case strings.Contains(normalized, "deepseek-v4"), strings.Contains(normalized, "deepseek-flash"):
		return deepSeekEffortLevels
	case strings.Contains(normalized, "glm-5.3"):
		return glmEffortLevels
	case claudeSupportsEffort(normalized):
		return claudeEffortLevels
	case strings.HasPrefix(normalized, "gpt-5"),
		strings.HasPrefix(normalized, "o1"),
		strings.HasPrefix(normalized, "o3"),
		strings.HasPrefix(normalized, "o4"):
		return openAIEffortLevels
	}
	return nil
}

// claudeSupportsEffort 只认 Opus/Sonnet 4.6 及以后；Haiku 与旧版本不接受 effort。
func claudeSupportsEffort(normalized string) bool {
	for _, family := range []string{"opus-", "sonnet-"} {
		index := strings.Index(normalized, family)
		if index < 0 {
			continue
		}
		major, minor := claudeModelVersion(normalized[index+len(family):])
		return major > 4 || (major == 4 && minor >= 6)
	}
	return false
}

// claudeModelVersion 解析 "4-6"、"5"、"5-5[1m]"、"4-5-20250929" 这类版本尾；日期段不算小版本。
func claudeModelVersion(rest string) (int, int) {
	parts := strings.FieldsFunc(rest, func(r rune) bool { return r < '0' || r > '9' })
	if len(parts) == 0 || !strings.HasPrefix(rest, parts[0]) {
		return 0, 0
	}
	major, _ := strconv.Atoi(parts[0])
	minor := 0
	if len(parts) > 1 && len(parts[1]) <= 2 {
		minor, _ = strconv.Atoi(parts[1])
	}
	return major, minor
}
