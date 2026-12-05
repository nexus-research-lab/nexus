// INPUT: 工具属性定义、必填字段列表与原始参数映射。
// OUTPUT: 统一 JSON Schema 构造原语与严格单对象 JSON 解码函数。
// POS: 各 MCP server 与 command operation 共用的 schema 与输入解码层。
package sdktool

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
)

// ObjectSchema 构造禁止未知字段的对象 schema，始终携带 required 数组（适用于 command operation）。
func ObjectSchema(properties map[string]any, required ...string) map[string]any {
	if properties == nil {
		properties = map[string]any{}
	}
	return map[string]any{
		"type":                 "object",
		"properties":           properties,
		"additionalProperties": false,
		"required":             append([]string{}, required...),
	}
}

// ToolObjectSchema 构造禁止未知字段的对象 schema；required 为空时省略 required 键。
func ToolObjectSchema(properties map[string]any, required ...string) map[string]any {
	schema := OpenObjectSchema(properties, required...)
	schema["additionalProperties"] = false
	return schema
}

// OpenObjectSchema 构造不强制关闭 additionalProperties 的对象 schema。
func OpenObjectSchema(properties map[string]any, required ...string) map[string]any {
	if properties == nil {
		properties = map[string]any{}
	}
	schema := map[string]any{
		"type":       "object",
		"properties": properties,
	}
	if len(required) > 0 {
		schema["required"] = append([]string{}, required...)
	}
	return schema
}

func typedProp(typ, description string) map[string]any {
	prop := map[string]any{"type": typ}
	if description != "" {
		prop["description"] = description
	}
	return prop
}

// StringProp 构造字符串属性 schema。
func StringProp(description string) map[string]any { return typedProp("string", description) }

// NonEmptyStringProp 构造非空字符串属性 schema。
func NonEmptyStringProp(description string) map[string]any {
	return map[string]any{"type": "string", "description": description, "pattern": `\S`}
}

// BoundedStringProp 构造带长度范围的字符串属性 schema。
func BoundedStringProp(description string, minLen, maxLen int) map[string]any {
	return map[string]any{"type": "string", "description": description, "minLength": minLen, "maxLength": maxLen}
}

// BoolProp 构造布尔属性 schema。
func BoolProp(description string) map[string]any { return typedProp("boolean", description) }

// IntProp 构造整数属性 schema。
func IntProp(description string) map[string]any { return typedProp("integer", description) }

// NumberProp 构造数字属性 schema。
func NumberProp(description string) map[string]any { return typedProp("number", description) }

// StringArrayProp 构造字符串数组属性 schema。
func StringArrayProp(description string) map[string]any {
	prop := typedProp("array", description)
	prop["items"] = map[string]any{"type": "string"}
	return prop
}

// EnumProp 构造枚举字符串属性 schema。
func EnumProp(description string, values ...string) map[string]any {
	prop := typedProp("string", description)
	prop["enum"] = values
	return prop
}

// DecodeInput 把 map[string]any 严格解码为单个 JSON 对象并拒绝未知字段。
func DecodeInput(input map[string]any, target any) error {
	payload, err := json.Marshal(input)
	if err != nil {
		return fmt.Errorf("marshal input: %w", err)
	}
	decoder := json.NewDecoder(bytes.NewReader(payload))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(target); err != nil {
		return fmt.Errorf("decode input: %w", err)
	}
	if err := decoder.Decode(&struct{}{}); err != io.EOF {
		return errors.New("decode input: expected one JSON object")
	}
	return nil
}
