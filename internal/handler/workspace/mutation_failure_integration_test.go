// INPUT: 真实 workspace 修改路由，以及可在进入文件修改前证明的失败请求。
// OUTPUT: 兼容 HTTP envelope 中稳定的 not_applied FailureCore 断言。
// POS: workspace 修改失败协议集成回归；不把内部/传输失败伪装成未执行。
package workspace_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"testing"

	serverapp "github.com/nexus-research-lab/nexus/internal/app/server"
	"github.com/nexus-research-lab/nexus/internal/handler/handlertest"
	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	agentsvc "github.com/nexus-research-lab/nexus/internal/service/agent"
)

func TestWorkspaceMutationKnownRejectionsAreNotApplied(t *testing.T) {
	cfg := handlertest.NewConfig(t)
	handlertest.MigrateSQLite(t, cfg.DatabaseURL)
	server, err := serverapp.New(cfg)
	if err != nil {
		t.Fatalf("创建 HTTP 服务失败: %v", err)
	}
	handlertest.CloseServer(t, server)

	tests := []struct {
		body       string
		method     string
		path       string
		wantCode   string
		wantStatus int
	}{
		{
			body:       `{"path":`,
			method:     http.MethodPost,
			path:       "entry",
			wantCode:   "workspace.create_request_invalid",
			wantStatus: http.StatusBadRequest,
		},
		{
			body:       `{"path":"USER.md","entry_type":"file"}`,
			method:     http.MethodPost,
			path:       "entry",
			wantCode:   "workspace.create_invalid",
			wantStatus: http.StatusBadRequest,
		},
		{
			method:     http.MethodDelete,
			path:       "entry?path=" + url.QueryEscape("missing.txt"),
			wantCode:   "workspace.delete_not_found",
			wantStatus: http.StatusNotFound,
		},
		{
			method:     http.MethodPost,
			path:       "upload",
			wantCode:   "workspace.upload_request_invalid",
			wantStatus: http.StatusBadRequest,
		},
	}

	for _, testCase := range tests {
		t.Run(testCase.wantCode, func(t *testing.T) {
			target := fmt.Sprintf(
				"/nexus/v1/agents/%s/workspace/%s",
				url.PathEscape(cfg.DefaultAgentID),
				testCase.path,
			)
			request := httptest.NewRequest(
				testCase.method,
				target,
				bytes.NewBufferString(testCase.body),
			)
			if testCase.body != "" {
				request.Header.Set("Content-Type", "application/json")
			}
			recorder := httptest.NewRecorder()
			server.Router().ServeHTTP(recorder, request)
			if recorder.Code != testCase.wantStatus {
				t.Fatalf("状态码 = %d, body=%s", recorder.Code, recorder.Body.String())
			}

			var payload struct {
				Data struct {
					Failure struct {
						Code   string `json:"code"`
						Effect string `json:"effect"`
					} `json:"failure"`
				} `json:"data"`
			}
			if err = json.Unmarshal(recorder.Body.Bytes(), &payload); err != nil {
				t.Fatalf("解析失败响应: %v", err)
			}
			if payload.Data.Failure.Code != testCase.wantCode ||
				payload.Data.Failure.Effect != "not_applied" {
				t.Fatalf("FailureCore = %+v", payload.Data.Failure)
			}
		})
	}
}

func TestWorkspaceSymlinkRejectsFileAndEntryMutationsWith400(t *testing.T) {
	cfg := handlertest.NewConfig(t)
	handlertest.MigrateSQLite(t, cfg.DatabaseURL)
	server, err := serverapp.New(cfg)
	if err != nil {
		t.Fatalf("创建 HTTP 服务失败: %v", err)
	}
	handlertest.CloseServer(t, server)

	outsideDir := t.TempDir()
	workspaceDir := agentsvc.ResolveWorkspacePath(cfg, authctx.SystemUserID, cfg.DefaultAgentID)
	if err = os.MkdirAll(workspaceDir, 0o755); err != nil {
		t.Fatalf("创建 workspace 目录失败: %v", err)
	}
	linkPath := filepath.Join(workspaceDir, "ext_link")
	if err = os.Symlink(outsideDir, linkPath); err != nil {
		t.Fatalf("创建符号链接失败: %v", err)
	}

	cases := []struct {
		name   string
		method string
		path   string
		body   string
	}{
		{
			name:   "put_file_through_symlink",
			method: http.MethodPut,
			path:   "file",
			body:   `{"path":"ext_link/pwn.txt","content":"nope"}`,
		},
		{
			name:   "put_file_targeting_symlink",
			method: http.MethodPut,
			path:   "file",
			body:   `{"path":"ext_link","content":"nope"}`,
		},
		{
			name:   "post_entry_file_through_symlink",
			method: http.MethodPost,
			path:   "entry",
			body:   `{"path":"ext_link/new.txt","entry_type":"file","content":"nope"}`,
		},
		{
			name:   "post_entry_dir_through_symlink",
			method: http.MethodPost,
			path:   "entry",
			body:   `{"path":"ext_link/subdir","entry_type":"directory"}`,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			target := fmt.Sprintf(
				"/nexus/v1/agents/%s/workspace/%s",
				url.PathEscape(cfg.DefaultAgentID),
				tc.path,
			)
			req := httptest.NewRequest(tc.method, target, bytes.NewBufferString(tc.body))
			req.Header.Set("Content-Type", "application/json")
			rec := httptest.NewRecorder()
			server.Router().ServeHTTP(rec, req)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("%s 状态码 = %d, want 400, body=%s", tc.name, rec.Code, rec.Body.String())
			}
		})
	}

	entries, err := os.ReadDir(outsideDir)
	if err != nil {
		t.Fatalf("读取根外目录失败: %v", err)
	}
	if len(entries) != 0 {
		t.Fatalf("符号链接拦截后根外目录不应出现写入文件: %v", entries)
	}
}
