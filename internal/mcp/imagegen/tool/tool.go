// Package tool 定义 nexus MCP 暴露的图片生成工具。
//
// L2 | 父级: internal/mcp（L1 见 AGENTS.md）
//
// [PROTOCOL]: 变更时更新此头部，然后检查父级入口 AGENTS.md（L1）
package tool

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	"github.com/nexus-research-lab/nexus/internal/mcp/imagegen/contract"
	sdktool "github.com/nexus-research-lab/nexus/internal/mcp/sdktool"
	imagegensvc "github.com/nexus-research-lab/nexus/internal/service/imagegen"
)

const (
	searchHintGenerateImage = "image generate 生成图片 位图 插画 照片 hero mockup product asset"
	searchHintEditImage     = "image edit 编辑图片 改图 mask 背景替换 修图 inpaint"
)

// BuildAll 汇集全部图片生成工具。
func BuildAll(svc contract.Service, sctx contract.ServerContext) []sdktool.Tool {
	return []sdktool.Tool{
		generate(svc, sctx),
		edit(svc, sctx),
	}
}

func scopedToolContext(ctx context.Context, sctx contract.ServerContext) context.Context {
	ownerUserID := sctx.OwnerUserID
	if ownerUserID == "" {
		return ctx
	}
	return authctx.WithPrincipal(ctx, &authctx.Principal{
		UserID:     ownerUserID,
		Username:   ownerUserID,
		Role:       authctx.RoleOwner,
		AuthMethod: "imagegen_mcp_runtime",
	})
}

func requireWorkspacePath(sctx contract.ServerContext) (string, error) {
	workspacePath := sctx.WorkspacePath
	if workspacePath == "" {
		return "", errors.New("Nexus 图片生成工具缺少当前 Agent workspace")
	}
	return workspacePath, nil
}

func intPointerArg(args map[string]any, key string) *int {
	if args == nil {
		return nil
	}
	raw, ok := args[key]
	if !ok || raw == nil {
		return nil
	}
	var value int
	switch v := raw.(type) {
	case int:
		value = v
	case int64:
		value = int(v)
	case float64:
		if math.Trunc(v) != v {
			return nil
		}
		value = int(v)
	case string:
		if _, err := fmt.Sscanf(strings.TrimSpace(v), "%d", &value); err != nil {
			return nil
		}
	default:
		return nil
	}
	return &value
}

const generateDescription = "生成一张位图图片并保存到当前 Agent workspace 的 output/imagegen/。" +
	"适合照片、插画、产品图、UI mockup、hero 图、游戏素材等 raster asset。" +
	"Provider 和模型默认使用 Settings 中的默认生图模型；工具返回 workspace 相对路径、Markdown、MIME type、Provider 和模型。"

func generate(svc contract.Service, sctx contract.ServerContext) sdktool.Tool {
	return sdktool.Tool{
		Name:        "generate_image",
		Description: generateDescription,
		SearchHint:  searchHintGenerateImage,
		InputSchema: generateSchema(),
		Annotations: &sdktool.ToolAnnotations{OpenWorld: true},
		Handler: func(ctx context.Context, args map[string]any) (sdktool.ToolResult, error) {
			if svc == nil {
				return sdktool.ErrorResult(errImagegenServiceMissing), nil
			}
			workspacePath, err := requireWorkspacePath(sctx)
			if err != nil {
				return sdktool.ErrorResult(err), nil
			}
			result, payload, err := svc.GenerateImage(scopedToolContext(ctx, sctx), imagegensvc.GenerateInput{
				Prompt:            sdktool.StringArg(args, "prompt"),
				WorkspacePath:     workspacePath,
				Size:              sdktool.StringArg(args, "size"),
				Quality:           sdktool.StringArg(args, "quality"),
				Background:        sdktool.StringArg(args, "background"),
				OutputFormat:      sdktool.StringArg(args, "output_format"),
				OutputCompression: intPointerArg(args, "output_compression"),
				FileName:          sdktool.StringArg(args, "file_name"),
			})
			if err != nil {
				return sdktool.ErrorResult(err), nil
			}
			return imageResult("generate_image", result, len(payload)), nil
		},
	}
}

var errImagegenServiceMissing = errors.New("图片生成服务未初始化")

const editDescription = "编辑当前 workspace 内已有位图图片，并把结果另存到 output/imagegen/。" +
	"适合背景替换、局部修改、风格调整和 mask 编辑；image_path 与 mask_path 必须是 workspace 相对路径。" +
	"Provider 和模型默认使用 Settings 中的默认生图模型。"

func edit(svc contract.Service, sctx contract.ServerContext) sdktool.Tool {
	return sdktool.Tool{
		Name:        "edit_image",
		Description: editDescription,
		SearchHint:  searchHintEditImage,
		InputSchema: editSchema(),
		Annotations: &sdktool.ToolAnnotations{OpenWorld: true},
		Handler: func(ctx context.Context, args map[string]any) (sdktool.ToolResult, error) {
			if svc == nil {
				return sdktool.ErrorResult(errImagegenServiceMissing), nil
			}
			workspacePath, err := requireWorkspacePath(sctx)
			if err != nil {
				return sdktool.ErrorResult(err), nil
			}
			result, payload, err := svc.EditImage(scopedToolContext(ctx, sctx), imagegensvc.EditInput{
				Prompt:            sdktool.StringArg(args, "prompt"),
				WorkspacePath:     workspacePath,
				ImagePath:         sdktool.StringArg(args, "image_path"),
				MaskPath:          sdktool.StringArg(args, "mask_path"),
				Size:              sdktool.StringArg(args, "size"),
				Quality:           sdktool.StringArg(args, "quality"),
				OutputFormat:      sdktool.StringArg(args, "output_format"),
				OutputCompression: intPointerArg(args, "output_compression"),
				FileName:          sdktool.StringArg(args, "file_name"),
			})
			if err != nil {
				return sdktool.ErrorResult(err), nil
			}
			return imageResult("edit_image", result, len(payload)), nil
		},
	}
}

func imageResult(action string, result *imagegensvc.Result, payloadBytes int) sdktool.ToolResult {
	item := map[string]any{}
	if result != nil {
		item = map[string]any{
			"provider":  result.Provider,
			"model":     result.Model,
			"path":      result.Path,
			"mime_type": result.MIMEType,
			"markdown":  result.Markdown,
		}
		if result.Size != "" {
			item["size"] = result.Size
		}
		if result.RevisedPrompt != "" {
			item["revised_prompt"] = result.RevisedPrompt
		}
	}
	return sdktool.StructuredJSONResult(map[string]any{
		"domain":        "imagegen",
		"action":        action,
		"item":          item,
		"payload_bytes": payloadBytes,
	})
}

func generateSchema() map[string]any {
	return map[string]any{
		"type": "object",
		"properties": map[string]any{
			"prompt": map[string]any{
				"type":        "string",
				"description": "图片生成提示词。包含主体、风格、构图、文字约束和禁止项。",
			},
			"size": map[string]any{
				"type":        "string",
				"description": "可选图片尺寸，例如 1024x1024、1792x1024；留空使用默认值。",
			},
			"quality": map[string]any{
				"type":        "string",
				"description": "可选质量参数，由当前 Provider 支持情况决定，例如 low、medium、high、auto。",
			},
			"background": map[string]any{
				"type":        "string",
				"description": "可选背景参数，OpenAI 兼容 Provider 可使用 auto、transparent 或 opaque。",
			},
			"output_format": outputFormatSchema(),
			"output_compression": map[string]any{
				"type":        "integer",
				"minimum":     0,
				"maximum":     100,
				"description": "可选输出压缩质量，0 到 100。",
			},
			"file_name": map[string]any{
				"type":        "string",
				"description": "可选稳定文件名，不需要扩展名。工具会保存到 output/imagegen/。",
			},
		},
		"required":             []string{"prompt"},
		"additionalProperties": false,
	}
}

func editSchema() map[string]any {
	return map[string]any{
		"type": "object",
		"properties": map[string]any{
			"prompt": map[string]any{
				"type":        "string",
				"description": "图片编辑提示词。必须明确修改范围和保持不变的内容。",
			},
			"image_path": map[string]any{
				"type":        "string",
				"description": "当前 workspace 内待编辑图片的相对路径。",
			},
			"mask_path": map[string]any{
				"type":        "string",
				"description": "可选 mask 图片的 workspace 相对路径。",
			},
			"size": map[string]any{
				"type":        "string",
				"description": "可选图片尺寸，例如 1024x1024。",
			},
			"quality": map[string]any{
				"type":        "string",
				"description": "可选质量参数，由当前 Provider 支持情况决定。",
			},
			"output_format":      outputFormatSchema(),
			"output_compression": compressionSchema(),
			"file_name": map[string]any{
				"type":        "string",
				"description": "可选稳定文件名，不需要扩展名。工具会保存到 output/imagegen/。",
			},
		},
		"required":             []string{"prompt", "image_path"},
		"additionalProperties": false,
	}
}

func outputFormatSchema() map[string]any {
	return map[string]any{
		"type":        "string",
		"enum":        []string{"png", "jpeg", "webp"},
		"description": "输出图片格式；留空默认 png。",
	}
}

func compressionSchema() map[string]any {
	return map[string]any{
		"type":        "integer",
		"minimum":     0,
		"maximum":     100,
		"description": "可选输出压缩质量，0 到 100。",
	}
}
