package feishudocxmcp

import (
	"context"
	"errors"
	"strings"

	feishudocxapi "github.com/nexus-research-lab/nexus/internal/connectors/feishudocx"
	sdktool "github.com/nexus-research-lab/nexus/internal/mcp/sdktool"
)

// BuildAll 汇集全部飞书云文档 MCP 工具。
func BuildAll(svc Service, sctx ServerContext) []sdktool.Tool {
	return []sdktool.Tool{
		feishuTool(svc, sctx, "read",
			"阅读已授权飞书 Docx 或 Wiki 文档，返回 Markdown，可选择保留 block_id 注释用于后续精准更新。",
			"飞书 文档 docx wiki read export markdown 读取 导出 文档 内容", true,
			sdktool.OpenObjectSchema(map[string]any{
				"url":            sdktool.StringProp("飞书 docx/wiki URL，或直接传 document_id"),
				"with_block_ids": sdktool.BoolProp("是否在 Markdown 中输出 feishu-docx:block_id 注释"),
			}, "url"),
			func(ctx context.Context, client *feishudocxapi.Client, args map[string]any) (any, error) {
				return client.ExportMarkdown(ctx, strings.TrimSpace(stringValue(args["url"])), boolValue(args["with_block_ids"]))
			},
		),
		feishuTool(svc, sctx, "search",
			"全文搜索当前授权账号可访问的飞书云文档，返回匹配文档 token、类型、标题和分页信息。",
			"飞书 云文档 search 搜索 doc docx wiki sheet bitable 文档", true,
			sdktool.OpenObjectSchema(map[string]any{
				"query":      sdktool.StringProp("搜索关键词"),
				"docs_types": sdktool.StringArrayProp("可选：doc / docx / wiki / sheet / slides / bitable / mindnote / file"),
				"owner_ids":  sdktool.StringArrayProp("可选，限定文件所有者 open_id"),
				"chat_ids":   sdktool.StringArrayProp("可选，限定文件所在群 ID"),
				"offset":     sdktool.NumberProp("搜索偏移量，默认 0"),
				"count":      sdktool.NumberProp("返回数量，默认 10，最大 50"),
			}, "query"),
			func(ctx context.Context, client *feishudocxapi.Client, args map[string]any) (any, error) {
				return client.SearchDocuments(ctx, stringValue(args["query"]), stringSliceValue(args["docs_types"]), stringSliceValue(args["owner_ids"]), stringSliceValue(args["chat_ids"]), intValue(args["offset"]), intValue(args["count"]))
			},
		),
		feishuTool(svc, sctx, "sheet_list",
			"列出飞书电子表格内的工作表，返回 sheet_id、标题、行列信息等元数据。",
			"飞书 表格 sheet sheets list 工作表 sheet_id 元数据", true,
			sdktool.OpenObjectSchema(map[string]any{
				"url": sdktool.StringProp("飞书 Sheet URL 或 spreadsheet_token"),
			}, "url"),
			func(ctx context.Context, client *feishudocxapi.Client, args map[string]any) (any, error) {
				return client.ListSheets(ctx, stringValue(args["url"]))
			},
		),
		feishuTool(svc, sctx, "sheet_values",
			"读取飞书电子表格指定范围的具体单元格内容，适合查看表格正文。",
			"飞书 表格 sheet values read range 单元格 读取", true,
			sdktool.OpenObjectSchema(map[string]any{
				"url":   sdktool.StringProp("飞书 Sheet URL 或 spreadsheet_token"),
				"range": sdktool.StringProp("读取范围，例如 Sheet1!A1:D20"),
			}, "url", "range"),
			func(ctx context.Context, client *feishudocxapi.Client, args map[string]any) (any, error) {
				return client.ReadSheetValues(ctx, stringValue(args["url"]), stringValue(args["range"]))
			},
		),
		feishuTool(svc, sctx, "sheet_find",
			"在飞书电子表格指定工作表内查找单元格内容，返回匹配单元格位置。",
			"飞书 表格 sheet find search cell 查找 单元格", true,
			sdktool.OpenObjectSchema(map[string]any{
				"url":               sdktool.StringProp("飞书 Sheet URL 或 spreadsheet_token；URL 可携带 sheet 参数"),
				"sheet_id":          sdktool.StringProp("工作表 ID，URL 已携带时可省略"),
				"query":             sdktool.StringProp("查找文本或正则表达式"),
				"range":             sdktool.StringProp("可选查找范围，例如 Sheet1!A1:D20"),
				"match_case":        sdktool.BoolProp(""),
				"match_entire_cell": sdktool.BoolProp(""),
				"search_by_regex":   sdktool.BoolProp(""),
				"include_formulas":  sdktool.BoolProp(""),
			}, "url", "query"),
			func(ctx context.Context, client *feishudocxapi.Client, args map[string]any) (any, error) {
				return client.FindSheet(ctx, stringValue(args["url"]), stringValue(args["sheet_id"]), stringValue(args["query"]), stringValue(args["range"]), boolValue(args["match_case"]), boolValue(args["match_entire_cell"]), boolValue(args["search_by_regex"]), boolValue(args["include_formulas"]))
			},
		),
		feishuTool(svc, sctx, "bitable_tables",
			"列出飞书多维表格应用内的数据表，返回 table_id、名称和分页信息。",
			"飞书 多维表格 bitable tables list 数据表 table_id", true,
			sdktool.OpenObjectSchema(map[string]any{
				"url":        sdktool.StringProp("飞书 Bitable URL 或 app_token"),
				"page_token": sdktool.StringProp(""),
				"page_size":  sdktool.NumberProp(""),
			}, "url"),
			func(ctx context.Context, client *feishudocxapi.Client, args map[string]any) (any, error) {
				return client.ListBitableTables(ctx, stringValue(args["url"]), stringValue(args["page_token"]), intValue(args["page_size"]))
			},
		),
		feishuTool(svc, sctx, "bitable_fields",
			"列出飞书多维表格指定数据表的字段，返回字段名称、类型、属性和说明。",
			"飞书 多维表格 bitable fields 字段 schema", true,
			sdktool.OpenObjectSchema(map[string]any{
				"url":        sdktool.StringProp("飞书 Bitable URL 或 app_token；URL 可携带 table 参数"),
				"table_id":   sdktool.StringProp("数据表 ID，URL 已携带时可省略"),
				"view_id":    sdktool.StringProp(""),
				"page_token": sdktool.StringProp(""),
				"page_size":  sdktool.NumberProp(""),
			}, "url"),
			func(ctx context.Context, client *feishudocxapi.Client, args map[string]any) (any, error) {
				return client.ListBitableFields(ctx, stringValue(args["url"]), stringValue(args["table_id"]), stringValue(args["view_id"]), stringValue(args["page_token"]), intValue(args["page_size"]))
			},
		),
		feishuTool(svc, sctx, "bitable_records",
			"读取飞书多维表格指定数据表的记录内容，支持字段选择、视图、筛选、排序和分页。",
			"飞书 多维表格 bitable records 记录 查询 筛选", true,
			sdktool.OpenObjectSchema(map[string]any{
				"url":              sdktool.StringProp("飞书 Bitable URL 或 app_token；URL 可携带 table 参数"),
				"table_id":         sdktool.StringProp("数据表 ID，URL 已携带时可省略"),
				"view_id":          sdktool.StringProp(""),
				"field_names":      sdktool.StringArrayProp(""),
				"filter":           sdktool.StringProp("飞书 Bitable 公式筛选条件"),
				"sort":             sdktool.StringProp(`排序 JSON 字符串，例如 ["字段1 DESC"]`),
				"page_token":       sdktool.StringProp(""),
				"page_size":        sdktool.NumberProp(""),
				"automatic_fields": sdktool.BoolProp("是否返回 created_by/created_time 等自动字段"),
			}, "url"),
			func(ctx context.Context, client *feishudocxapi.Client, args map[string]any) (any, error) {
				return client.ListBitableRecords(ctx, stringValue(args["url"]), stringValue(args["table_id"]), stringValue(args["view_id"]), stringSliceValue(args["field_names"]), stringValue(args["filter"]), stringValue(args["sort"]), stringValue(args["page_token"]), intValue(args["page_size"]), boolValue(args["automatic_fields"]))
			},
		),
		feishuTool(svc, sctx, "create",
			"创建飞书 Docx 文档，并可直接把 Markdown 内容写入文档。",
			"飞书 文档 docx create 创建 markdown 写入", false,
			sdktool.OpenObjectSchema(map[string]any{
				"title":        sdktool.StringProp(""),
				"markdown":     sdktool.StringProp(""),
				"folder_token": sdktool.StringProp("可选，目标云空间文件夹 token"),
			}, "title"),
			func(ctx context.Context, client *feishudocxapi.Client, args map[string]any) (any, error) {
				title := strings.TrimSpace(stringValue(args["title"]))
				if title == "" {
					return nil, errors.New("title 不能为空")
				}
				return client.CreateDocument(ctx, title, stringValue(args["markdown"]), stringValue(args["folder_token"]))
			},
		),
		feishuTool(svc, sctx, "append_markdown",
			"向飞书 Docx 或 Wiki 文档末尾追加 Markdown 内容。",
			"飞书 文档 docx append markdown 追加 写入", false,
			sdktool.OpenObjectSchema(map[string]any{
				"url":      sdktool.StringProp("飞书 docx/wiki URL，或直接传 document_id"),
				"markdown": sdktool.StringProp(""),
			}, "url", "markdown"),
			func(ctx context.Context, client *feishudocxapi.Client, args map[string]any) (any, error) {
				markdown := strings.TrimSpace(stringValue(args["markdown"]))
				if markdown == "" {
					return nil, errors.New("markdown 不能为空")
				}
				target, err := client.ResolveDocument(ctx, stringValue(args["url"]))
				if err != nil {
					return nil, err
				}
				result, err := client.AppendMarkdown(ctx, target.DocumentID, markdown)
				if err != nil {
					return nil, err
				}
				return map[string]any{
					"document_id": target.DocumentID, "source_type": target.SourceType,
					"created_blocks": result.CreatedBlocks, "children": result.Children,
				}, nil
			},
		),
		feishuTool(svc, sctx, "update_block",
			"更新飞书 Docx 文档中指定文本 Block 的内容。",
			"飞书 文档 docx update block 修改 block_id", false,
			sdktool.OpenObjectSchema(map[string]any{
				"url":      sdktool.StringProp("飞书 docx/wiki URL，或直接传 document_id"),
				"block_id": sdktool.StringProp(""),
				"content":  sdktool.StringProp(""),
			}, "url", "block_id", "content"),
			func(ctx context.Context, client *feishudocxapi.Client, args map[string]any) (any, error) {
				blockID := strings.TrimSpace(stringValue(args["block_id"]))
				if blockID == "" {
					return nil, errors.New("block_id 不能为空")
				}
				target, err := client.ResolveDocument(ctx, stringValue(args["url"]))
				if err != nil {
					return nil, err
				}
				block, err := client.UpdateTextBlock(ctx, target.DocumentID, blockID, stringValue(args["content"]))
				if err != nil {
					return nil, err
				}
				return map[string]any{"document_id": target.DocumentID, "block": block}, nil
			},
		),
		feishuTool(svc, sctx, "drive_list",
			"列出飞书云空间文件，可按 folder_token 分页浏览文档、知识库节点、文件夹等资源。",
			"飞书 云空间 drive files list 文件夹 浏览 文档", true,
			sdktool.OpenObjectSchema(map[string]any{
				"folder_token": sdktool.StringProp(""),
				"page_token":   sdktool.StringProp(""),
				"page_size":    sdktool.NumberProp(""),
				"order_by":     sdktool.StringProp(""),
				"direction":    sdktool.StringProp(""),
				"option":       sdktool.StringProp("飞书 drive list option，可选"),
				"file_type":    sdktool.StringProp("客户端过滤类型，如 docx / doc / sheet / bitable / wiki / folder / file"),
			}),
			func(ctx context.Context, client *feishudocxapi.Client, args map[string]any) (any, error) {
				result, err := client.ListDriveFiles(ctx, stringValue(args["folder_token"]), stringValue(args["page_token"]), intValue(args["page_size"]), stringValue(args["order_by"]), stringValue(args["direction"]), stringValue(args["option"]))
				if err != nil {
					return nil, err
				}
				result.Files = filterDriveFilesByType(result.Files, stringValue(args["file_type"]))
				return result, nil
			},
		),
		feishuTool(svc, sctx, "wiki_spaces",
			"列出当前授权账号或应用可访问的飞书知识库空间，返回 space_id、名称和分页信息。",
			"飞书 知识库 wiki spaces list 空间", true,
			sdktool.OpenObjectSchema(map[string]any{
				"page_token": sdktool.StringProp(""),
				"page_size":  sdktool.NumberProp(""),
			}),
			func(ctx context.Context, client *feishudocxapi.Client, args map[string]any) (any, error) {
				return client.ListWikiSpaces(ctx, stringValue(args["page_token"]), intValue(args["page_size"]))
			},
		),
		feishuTool(svc, sctx, "wiki_space",
			"获取指定飞书知识库空间详情，用于确认知识库名称、描述和 space_id。",
			"飞书 知识库 wiki space detail 详情 space_id", true,
			sdktool.OpenObjectSchema(map[string]any{"space_id": sdktool.StringProp("")}, "space_id"),
			func(ctx context.Context, client *feishudocxapi.Client, args map[string]any) (any, error) {
				spaceID := strings.TrimSpace(stringValue(args["space_id"]))
				if spaceID == "" {
					return nil, errors.New("space_id 不能为空")
				}
				return client.GetWikiSpace(ctx, spaceID)
			},
		),
		feishuTool(svc, sctx, "wiki_nodes",
			"分页列出飞书知识库空间中的子节点；不传 parent_node_token 时列出顶层节点，可用于逐层浏览操作文档。",
			"飞书 知识库 wiki nodes list 子节点 目录", true,
			sdktool.OpenObjectSchema(map[string]any{
				"space_id":          sdktool.StringProp(""),
				"parent_node_token": sdktool.StringProp("可传 Wiki node_token 或 wiki URL"),
				"page_token":        sdktool.StringProp(""),
				"page_size":         sdktool.NumberProp(""),
			}, "space_id"),
			func(ctx context.Context, client *feishudocxapi.Client, args map[string]any) (any, error) {
				spaceID := strings.TrimSpace(stringValue(args["space_id"]))
				if spaceID == "" {
					return nil, errors.New("space_id 不能为空")
				}
				return client.ListWikiNodes(ctx, spaceID, stringValue(args["parent_node_token"]), stringValue(args["page_token"]), intValue(args["page_size"]))
			},
		),
		feishuTool(svc, sctx, "wiki_node",
			"通过飞书 Wiki URL 或 node_token 解析知识库节点，返回真实 obj_token、obj_type、父节点、标题和是否有子节点。",
			"飞书 知识库 wiki node resolve URL node_token 解析", true,
			sdktool.OpenObjectSchema(map[string]any{
				"token":    sdktool.StringProp("Wiki node_token 或 wiki URL"),
				"obj_type": sdktool.StringProp("可选，默认 wiki"),
			}, "token"),
			func(ctx context.Context, client *feishudocxapi.Client, args map[string]any) (any, error) {
				token := strings.TrimSpace(stringValue(args["token"]))
				if token == "" {
					return nil, errors.New("token 不能为空")
				}
				return client.GetWikiNodeByToken(ctx, token, stringValue(args["obj_type"]))
			},
		),
	}
}
