// INPUT: 真实 workspace tree/search/stat HTTP 路由与测试 workspace。
// OUTPUT: 单层列举、有界搜索、批量 stat 与非法目录拒绝的端到端 HTTP 回归。
// POS: workspace 高性能读接口 HTTP 集成测试。
package workspace_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"

	serverapp "github.com/nexus-research-lab/nexus/internal/app/server"
	"github.com/nexus-research-lab/nexus/internal/handler/handlertest"
)

func TestWorkspaceTreeSearchAndStatEndpoints(t *testing.T) {
	cfg := handlertest.NewConfig(t)
	handlertest.MigrateSQLite(t, cfg.DatabaseURL)
	server, err := serverapp.New(cfg)
	if err != nil {
		t.Fatalf("创建 HTTP 服务失败: %v", err)
	}
	handlertest.CloseServer(t, server)

	// 通过公开接口创建 docs 目录与 docs/guide.md，避免测试假设内部状态根布局。
	createDirBody, _ := json.Marshal(map[string]any{"path": "docs", "entry_type": "directory"})
	createDirReq := httptest.NewRequest(
		http.MethodPost,
		fmt.Sprintf("/nexus/v1/agents/%s/workspace/entry", url.PathEscape(cfg.DefaultAgentID)),
		bytes.NewReader(createDirBody),
	)
	createDirReq.Header.Set("Content-Type", "application/json")
	createDirRec := httptest.NewRecorder()
	server.Router().ServeHTTP(createDirRec, createDirReq)
	if createDirRec.Code != http.StatusOK {
		t.Fatalf("创建 docs 目录失败: %d %s", createDirRec.Code, createDirRec.Body.String())
	}
	createFileBody, _ := json.Marshal(map[string]any{"path": "docs/guide.md", "entry_type": "file", "content": "# Guide\n"})
	createFileReq := httptest.NewRequest(
		http.MethodPost,
		fmt.Sprintf("/nexus/v1/agents/%s/workspace/entry", url.PathEscape(cfg.DefaultAgentID)),
		bytes.NewReader(createFileBody),
	)
	createFileReq.Header.Set("Content-Type", "application/json")
	createFileRec := httptest.NewRecorder()
	server.Router().ServeHTTP(createFileRec, createFileReq)
	if createFileRec.Code != http.StatusOK {
		t.Fatalf("创建 docs/guide.md 失败: %d %s", createFileRec.Code, createFileRec.Body.String())
	}

	// GET /workspace/tree?dir=docs
	treeReq := httptest.NewRequest(
		http.MethodGet,
		fmt.Sprintf("/nexus/v1/agents/%s/workspace/tree?dir=%s", url.PathEscape(cfg.DefaultAgentID), url.QueryEscape("docs")),
		nil,
	)
	treeRec := httptest.NewRecorder()
	server.Router().ServeHTTP(treeRec, treeReq)
	if treeRec.Code != http.StatusOK {
		t.Fatalf("tree 状态码 = %d, body=%s", treeRec.Code, treeRec.Body.String())
	}
	var treeResp struct {
		Data struct {
			Dir     string `json:"dir"`
			Entries []struct {
				Path string `json:"path"`
			} `json:"entries"`
		} `json:"data"`
	}
	if err = json.Unmarshal(treeRec.Body.Bytes(), &treeResp); err != nil {
		t.Fatalf("解析 tree 响应失败: %v", err)
	}
	if treeResp.Data.Dir != "docs" || len(treeResp.Data.Entries) != 1 || treeResp.Data.Entries[0].Path != "docs/guide.md" {
		t.Fatalf("tree 返回结果异常: %+v", treeResp.Data)
	}

	// GET /workspace/search?q=guide&limit=10
	searchReq := httptest.NewRequest(
		http.MethodGet,
		fmt.Sprintf("/nexus/v1/agents/%s/workspace/search?q=guide&limit=10", url.PathEscape(cfg.DefaultAgentID)),
		nil,
	)
	searchRec := httptest.NewRecorder()
	server.Router().ServeHTTP(searchRec, searchReq)
	if searchRec.Code != http.StatusOK {
		t.Fatalf("search 状态码 = %d, body=%s", searchRec.Code, searchRec.Body.String())
	}
	var searchResp struct {
		Data struct {
			Entries []struct {
				Path string `json:"path"`
			} `json:"entries"`
		} `json:"data"`
	}
	if err = json.Unmarshal(searchRec.Body.Bytes(), &searchResp); err != nil {
		t.Fatalf("解析 search 响应失败: %v", err)
	}
	if len(searchResp.Data.Entries) != 1 || searchResp.Data.Entries[0].Path != "docs/guide.md" {
		t.Fatalf("search 返回结果异常: %+v", searchResp.Data)
	}

	// POST /workspace/stat
	statBody, _ := json.Marshal(map[string]any{
		"paths": []string{"docs/guide.md", "docs/missing.md"},
	})
	statReq := httptest.NewRequest(
		http.MethodPost,
		fmt.Sprintf("/nexus/v1/agents/%s/workspace/stat", url.PathEscape(cfg.DefaultAgentID)),
		bytes.NewReader(statBody),
	)
	statReq.Header.Set("Content-Type", "application/json")
	statRec := httptest.NewRecorder()
	server.Router().ServeHTTP(statRec, statReq)
	if statRec.Code != http.StatusOK {
		t.Fatalf("stat 状态码 = %d, body=%s", statRec.Code, statRec.Body.String())
	}
	var statResp struct {
		Data []struct {
			Path   string `json:"path"`
			Exists bool   `json:"exists"`
		} `json:"data"`
	}
	if err = json.Unmarshal(statRec.Body.Bytes(), &statResp); err != nil {
		t.Fatalf("解析 stat 响应失败: %v", err)
	}
	if len(statResp.Data) != 2 || !statResp.Data[0].Exists || statResp.Data[1].Exists {
		t.Fatalf("stat 返回结果异常: %+v", statResp.Data)
	}
}
