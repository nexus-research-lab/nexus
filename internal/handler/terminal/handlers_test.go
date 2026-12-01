// INPUT: 真实 terminal HTTP/WS 路由与测试服务。
// OUTPUT: REST 创建/列表/关闭与 WS 二进制 PTY 交互端到端回归。
// POS: terminal HTTP/WebSocket 集成测试。
package terminal_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	serverapp "github.com/nexus-research-lab/nexus/internal/app/server"
	"github.com/nexus-research-lab/nexus/internal/handler/handlertest"
	handlershared "github.com/nexus-research-lab/nexus/internal/handler/shared"
)

func TestTerminalHTTPAndWebSocketRoundTrip(t *testing.T) {
	cfg := handlertest.NewConfig(t)
	// 终端路由只给本机桌面宿主挂载：desktop 模式 + loopback + 宿主会话 token。
	const desktopToken = "terminal-test-token"
	cfg.AppMode = "desktop"
	cfg.Host = "127.0.0.1"
	cfg.DesktopSessionToken = desktopToken
	desktopHeader := http.Header{handlershared.DesktopSessionTokenHeader: []string{desktopToken}}
	handlertest.MigrateSQLite(t, cfg.DatabaseURL)
	server, err := serverapp.New(cfg)
	if err != nil {
		t.Fatalf("创建 HTTP 服务失败: %v", err)
	}
	handlertest.CloseServer(t, server)

	ts := httptest.NewServer(server.Router())
	defer ts.Close()

	// 1. POST /terminals
	createURL := fmt.Sprintf("%s/nexus/v1/agents/%s/terminals", ts.URL, url.PathEscape(cfg.DefaultAgentID))
	createBody := bytes.NewBufferString(`{"cols":90,"rows":24}`)
	createReq, _ := http.NewRequest(http.MethodPost, createURL, createBody)
	createReq.Header = desktopHeader.Clone()
	createReq.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(createReq)
	if err != nil {
		t.Fatalf("POST /terminals 失败: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("POST /terminals 状态码 = %d", resp.StatusCode)
	}
	var createPayload struct {
		Data struct {
			TerminalID string `json:"terminal_id"`
			Status     string `json:"status"`
		} `json:"data"`
	}
	if err = json.NewDecoder(resp.Body).Decode(&createPayload); err != nil {
		t.Fatalf("解析创建响应失败: %v", err)
	}
	terminalID := createPayload.Data.TerminalID
	if terminalID == "" || createPayload.Data.Status != "running" {
		t.Fatalf("创建结果异常: %+v", createPayload.Data)
	}

	// 2. Dial /ws/terminals/{terminal_id}
	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http") + "/nexus/v1/ws/terminals/" + url.PathEscape(terminalID)
	ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
	defer cancel()

	conn, _, err := websocket.Dial(ctx, wsURL, &websocket.DialOptions{HTTPHeader: desktopHeader.Clone()})
	if err != nil {
		t.Fatalf("连接终端 WebSocket 失败: %v", err)
	}
	defer func() { _ = conn.Close(websocket.StatusNormalClosure, "") }()

	// 发送 resize 文本控制帧与 echo 二进制输入帧。
	if err = conn.Write(ctx, websocket.MessageText, []byte(`{"type":"resize","cols":100,"rows":30}`)); err != nil {
		t.Fatalf("发送 resize 失败: %v", err)
	}
	if err = conn.Write(ctx, websocket.MessageBinary, []byte("echo NEXUS_WS_TERM_OK\n")); err != nil {
		t.Fatalf("发送 stdin 失败: %v", err)
	}

	var output bytes.Buffer
	for !strings.Contains(output.String(), "NEXUS_WS_TERM_OK") {
		msgType, data, readErr := conn.Read(ctx)
		if readErr != nil {
			t.Fatalf("读取 WS 输出失败: %v, 已收: %q", readErr, output.String())
		}
		if msgType == websocket.MessageBinary {
			output.Write(data)
		}
	}

	// 3. DELETE /terminals/{terminal_id}
	delReq, _ := http.NewRequest(
		http.MethodDelete,
		fmt.Sprintf("%s/nexus/v1/agents/%s/terminals/%s", ts.URL, url.PathEscape(cfg.DefaultAgentID), url.PathEscape(terminalID)),
		nil,
	)
	delReq.Header = desktopHeader.Clone()
	delResp, err := http.DefaultClient.Do(delReq)
	if err != nil {
		t.Fatalf("DELETE /terminals 失败: %v", err)
	}
	defer delResp.Body.Close()
	if delResp.StatusCode != http.StatusOK {
		t.Fatalf("DELETE /terminals 状态码 = %d", delResp.StatusCode)
	}
}
