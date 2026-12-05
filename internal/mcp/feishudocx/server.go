// Package feishudocxmcp 提供 nexus_feishu_docx MCP server 入口与工具实现。
package feishudocxmcp

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"

	connectordomain "github.com/nexus-research-lab/nexus/internal/connectors"
	feishudocxapi "github.com/nexus-research-lab/nexus/internal/connectors/feishudocx"
	sdktool "github.com/nexus-research-lab/nexus/internal/mcp/sdktool"
)

// ServerName 是 MCP server 的注册名。
const ServerName = "nexus_feishu_docx"

const maxResponseBytes = 256 * 1024

var feishuDocxHTTPClient = &http.Client{Timeout: 20 * time.Second}

// ServerContext 承载当前 owner 作用域。
type ServerContext struct {
	OwnerUserID string
}

// Service 是飞书云文档 MCP server 依赖的服务子集。
type Service interface {
	LoadActiveConnection(ctx context.Context, ownerUserID, connectorID string) (*connectordomain.ConnectionSnapshot, error)
}

// NewServer 根据当前上下文构建 nexus_feishu_docx MCP server。
func NewServer(svc Service, sctx ServerContext) *sdktool.SimpleSDKMCPServer {
	return sdktool.NewSimpleSDKMCPServer(ServerName, "1.0.0", BuildAll(svc, sctx))
}

func feishuTool(
	svc Service,
	sctx ServerContext,
	name, description, searchHint string,
	readOnly bool,
	schema map[string]any,
	run func(ctx context.Context, client *feishudocxapi.Client, args map[string]any) (any, error),
) sdktool.Tool {
	annotations := &sdktool.ToolAnnotations{OpenWorld: true}
	if readOnly {
		annotations.ReadOnly = true
		annotations.MaxResultSizeChars = maxResponseBytes
	}
	return sdktool.Tool{
		Name:        name,
		Description: description,
		SearchHint:  searchHint,
		InputSchema: schema,
		Annotations: annotations,
		Handler: func(ctx context.Context, args map[string]any) (sdktool.ToolResult, error) {
			client, err := loadFeishuDocxClient(ctx, svc, sctx)
			if err != nil {
				return sdktool.ErrorResult(err), nil
			}
			result, err := run(ctx, client, args)
			if err != nil {
				return sdktool.ErrorResult(err), nil
			}
			return sdktool.JSONResult(result), nil
		},
	}
}

func loadFeishuDocxClient(ctx context.Context, svc Service, sctx ServerContext) (*feishudocxapi.Client, error) {
	snapshot, err := svc.LoadActiveConnection(ctx, sctx.OwnerUserID, "feishu-docx")
	if err != nil {
		return nil, err
	}
	if snapshot == nil {
		return nil, errors.New("飞书云文档连接器未连接")
	}
	return feishudocxapi.NewClient(snapshot.APIBaseURL, snapshot.AccessToken, feishuDocxHTTPClient), nil
}

func filterDriveFilesByType(files []map[string]any, fileType string) []map[string]any {
	fileType = strings.TrimSpace(fileType)
	if fileType == "" {
		return files
	}
	result := make([]map[string]any, 0, len(files))
	for _, item := range files {
		if strings.TrimSpace(stringValue(item["type"])) == fileType {
			result = append(result, item)
		}
	}
	return result
}

func boolValue(value any) bool     { typed, _ := value.(bool); return typed }
func stringValue(value any) string { typed, _ := value.(string); return typed }

func intValue(value any) int {
	switch typed := value.(type) {
	case int:
		return typed
	case int64:
		return int(typed)
	case float64:
		return int(typed)
	default:
		return 0
	}
}

func stringSliceValue(value any) []string {
	switch typed := value.(type) {
	case []string:
		return typed
	case []any:
		result := make([]string, 0, len(typed))
		for _, item := range typed {
			if text, ok := item.(string); ok && strings.TrimSpace(text) != "" {
				result = append(result, strings.TrimSpace(text))
			}
		}
		return result
	default:
		return nil
	}
}
