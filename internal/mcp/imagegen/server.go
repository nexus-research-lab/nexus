// Package imagegenmcp 提供 nexus MCP 的图片生成工具组。
package imagegenmcp

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	sdktool "github.com/nexus-research-lab/nexus/internal/mcp/sdktool"
	imagegensvc "github.com/nexus-research-lab/nexus/internal/service/imagegen"
)

const (
	searchHintGenerateImage = "image generate 生成图片 位图 插画 照片 hero mockup product asset"
	searchHintEditImage     = "image edit 编辑图片 改图 mask 背景替换 修图 inpaint"

	generateDescription = "生成一张位图图片并保存到当前 Agent workspace 的 output/imagegen/。" +
		"适合照片、插画、产品图、UI mockup、hero 图、游戏素材等 raster asset。" +
		"Provider 和模型默认使用 Settings 中的默认生图模型；工具返回 workspace 相对路径、Markdown、MIME type、Provider 和模型。"

	editDescription = "编辑当前 workspace 内已有位图图片，并把结果另存到 output/imagegen/。" +
		"适合背景替换、局部修改、风格调整和 mask 编辑；image_path 与 mask_path 必须是 workspace 相对路径。" +
		"Provider 和模型默认使用 Settings 中的默认生图模型。"
)

var errImagegenServiceMissing = errors.New("图片生成服务未初始化")

// ServerContext 承载当前 Agent 运行时上下文。
type ServerContext struct {
	OwnerUserID   string
	WorkspacePath string
}

// Service 是 nexus MCP 图片生成工具依赖的服务子集。
type Service interface {
	GenerateImage(ctx context.Context, input imagegensvc.GenerateInput) (*imagegensvc.Result, []byte, error)
	EditImage(ctx context.Context, input imagegensvc.EditInput) (*imagegensvc.Result, []byte, error)
}

// BuildTools 根据当前 Agent 会话上下文构建工具定义。
func BuildTools(svc Service, sctx ServerContext) []sdktool.Tool {
	return []sdktool.Tool{
		buildImageTool(svc, sctx, "generate_image", generateDescription, searchHintGenerateImage,
			sdktool.ToolObjectSchema(map[string]any{
				"prompt":             sdktool.StringProp("图片生成提示词。包含主体、风格、构图、文字约束和禁止项。"),
				"size":               sdktool.StringProp("可选图片尺寸，例如 1024x1024、1792x1024；留空使用默认值。"),
				"quality":            sdktool.StringProp("可选质量参数，由当前 Provider 支持情况决定，例如 low、medium、high、auto。"),
				"background":         sdktool.StringProp("可选背景参数，OpenAI 兼容 Provider 可使用 auto、transparent 或 opaque。"),
				"output_format":      outputFormatSchema(),
				"output_compression": compressionSchema(),
				"file_name":          sdktool.StringProp("可选稳定文件名，不需要扩展名。工具会保存到 output/imagegen/。"),
			}, "prompt"),
			func(ctx context.Context, workspacePath string, args map[string]any) (*imagegensvc.Result, []byte, error) {
				return svc.GenerateImage(ctx, imagegensvc.GenerateInput{
					Prompt:            sdktool.StringArg(args, "prompt"),
					WorkspacePath:     workspacePath,
					Size:              sdktool.StringArg(args, "size"),
					Quality:           sdktool.StringArg(args, "quality"),
					Background:        sdktool.StringArg(args, "background"),
					OutputFormat:      sdktool.StringArg(args, "output_format"),
					OutputCompression: intPointerArg(args, "output_compression"),
					FileName:          sdktool.StringArg(args, "file_name"),
				})
			},
		),
		buildImageTool(svc, sctx, "edit_image", editDescription, searchHintEditImage,
			sdktool.ToolObjectSchema(map[string]any{
				"prompt":             sdktool.StringProp("图片编辑提示词。必须明确修改范围和保持不变的内容。"),
				"image_path":         sdktool.StringProp("当前 workspace 内待编辑图片的相对路径。"),
				"mask_path":          sdktool.StringProp("可选 mask 图片的 workspace 相对路径。"),
				"size":               sdktool.StringProp("可选图片尺寸，例如 1024x1024。"),
				"quality":            sdktool.StringProp("可选质量参数，由当前 Provider 支持情况决定。"),
				"output_format":      outputFormatSchema(),
				"output_compression": compressionSchema(),
				"file_name":          sdktool.StringProp("可选稳定文件名，不需要扩展名。工具会保存到 output/imagegen/。"),
			}, "prompt", "image_path"),
			func(ctx context.Context, workspacePath string, args map[string]any) (*imagegensvc.Result, []byte, error) {
				return svc.EditImage(ctx, imagegensvc.EditInput{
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
			},
		),
	}
}

func buildImageTool(
	svc Service,
	sctx ServerContext,
	name, description, searchHint string,
	schema map[string]any,
	run func(ctx context.Context, workspacePath string, args map[string]any) (*imagegensvc.Result, []byte, error),
) sdktool.Tool {
	return sdktool.Tool{
		Name:        name,
		Description: description,
		SearchHint:  searchHint,
		InputSchema: schema,
		Annotations: &sdktool.ToolAnnotations{OpenWorld: true},
		Handler: func(ctx context.Context, args map[string]any) (sdktool.ToolResult, error) {
			if svc == nil {
				return sdktool.ErrorResult(errImagegenServiceMissing), nil
			}
			if sctx.WorkspacePath == "" {
				return sdktool.ErrorResult(errors.New("Nexus 图片生成工具缺少当前 Agent workspace")), nil
			}
			result, payload, err := run(scopedToolContext(ctx, sctx), sctx.WorkspacePath, args)
			if err != nil {
				return sdktool.ErrorResult(err), nil
			}
			return imageResult(name, result, len(payload)), nil
		},
	}
}

func scopedToolContext(ctx context.Context, sctx ServerContext) context.Context {
	if sctx.OwnerUserID == "" {
		return ctx
	}
	return authctx.WithPrincipal(ctx, &authctx.Principal{
		UserID:     sctx.OwnerUserID,
		Username:   sctx.OwnerUserID,
		Role:       authctx.RoleOwner,
		AuthMethod: "imagegen_mcp_runtime",
	})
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

func outputFormatSchema() map[string]any {
	return sdktool.EnumProp("输出图片格式；留空默认 png。", "png", "jpeg", "webp")
}

func compressionSchema() map[string]any {
	return map[string]any{
		"type":        "integer",
		"minimum":     0,
		"maximum":     100,
		"description": "可选输出压缩质量，0 到 100。",
	}
}
