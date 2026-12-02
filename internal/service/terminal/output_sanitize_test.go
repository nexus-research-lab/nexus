// INPUT: 含 ANSI 转义、进度条重绘、退格与超长输出的原始字节流及多终端隔离场景。
// OUTPUT: 纯文本清洗、有界截断以及 Service.ReadOutput 作用域隔离与沙箱 fail-closed 回归。
// POS: terminal 服务只读输出感知单元测试。
package terminal

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/nexus-research-lab/nexus/internal/config"
	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	"github.com/nexus-research-lab/nexus/internal/protocol"
)

func TestSanitizeTerminalOutputStripsANSIAndResolvesEdits(t *testing.T) {
	raw := "" +
		"\x1b]0;pnpm dev\x07" +
		"\x1b[32mVITE v7.0.0\x1b[0m  ready in 320 ms\r\n" +
		"Downloading 10%\r\x1b[2KDownloading 100%\r\x1b[2KDone!\r\n" +
		"typx\bo fixed\r\n" +
		"\x1b[31mError: listen EADDRINUSE :::3000\x1b[0m\r\n" +
		"\r\n\r\n"

	got, lineCount, truncated := sanitizeTerminalOutput([]byte(raw), 50, 4096)
	want := strings.Join([]string{
		"VITE v7.0.0  ready in 320 ms",
		"Done!",
		"typo fixed",
		"Error: listen EADDRINUSE :::3000",
	}, "\n")
	if got != want {
		t.Fatalf("sanitized output mismatch:\ngot:\n%q\nwant:\n%q", got, want)
	}
	if lineCount != 4 || truncated {
		t.Fatalf("lineCount=%d truncated=%v, want 4/false", lineCount, truncated)
	}
}

func TestSanitizeTerminalOutputTailLinesAndUTF8ByteBudget(t *testing.T) {
	var b strings.Builder
	for i := 1; i <= 20; i++ {
		fmt.Fprintf(&b, "日志行-%02d: 构建输出内容\r\n", i)
	}

	// 按行数截断。
	gotLines, count, truncated := sanitizeTerminalOutput([]byte(b.String()), 3, 4096)
	if !truncated || count != 3 {
		t.Fatalf("tail lines count=%d truncated=%v, want 3/true", count, truncated)
	}
	if !strings.Contains(gotLines, "日志行-18") || !strings.Contains(gotLines, "日志行-20") || strings.Contains(gotLines, "日志行-17") {
		t.Fatalf("unexpected tail lines:\n%s", gotLines)
	}

	// 按字节预算截断且保持合法 UTF-8。
	longOutput := strings.Repeat("中文报错信息-ERROR-1234567890\n", 100)
	gotBytes, _, byteTruncated := sanitizeTerminalOutput([]byte(longOutput), 400, minReadMaxBytes)
	if !byteTruncated {
		t.Fatal("expected byte budget truncation")
	}
	if len(gotBytes) > minReadMaxBytes {
		t.Fatalf("len(gotBytes) = %d > %d", len(gotBytes), minReadMaxBytes)
	}
	if !utf8.ValidString(gotBytes) {
		t.Fatalf("truncated output is not valid UTF-8: %q", gotBytes)
	}
}

func TestDesktopHostAllowedRequiresAllThreeConditions(t *testing.T) {
	valid := config.Config{
		AppMode:             "desktop",
		Host:                "127.0.0.1",
		DesktopSessionToken: "secret-token",
	}
	if !DesktopHostAllowed(valid) {
		t.Fatal("expected valid desktop config to be allowed")
	}

	for _, tc := range []struct {
		name string
		cfg  config.Config
	}{
		{"web mode", config.Config{AppMode: "", Host: "127.0.0.1", DesktopSessionToken: "secret"}},
		{"missing token", config.Config{AppMode: "desktop", Host: "127.0.0.1"}},
		{"non-loopback host", config.Config{AppMode: "desktop", Host: "0.0.0.0", DesktopSessionToken: "secret"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if DesktopHostAllowed(tc.cfg) {
				t.Fatalf("%s should not be allowed", tc.name)
			}
		})
	}
}

func TestTerminalServiceReadOutputScopingSelectionAndSandbox(t *testing.T) {
	svc, agentSvc, agentID := newTestTerminalService(t, "off")
	ctx := context.Background()

	otherAgent, err := agentSvc.CreateAgent(ctx, protocol.CreateRequest{Name: "其他助手"})
	if err != nil {
		t.Fatalf("创建第二个 Agent 失败: %v", err)
	}

	// 未打开任何终端时返回空列表而非报错。
	emptySnap, err := svc.ReadOutput(ctx, ReadOutputParams{AgentID: agentID})
	if err != nil {
		t.Fatalf("空终端读取不应失败: %v", err)
	}
	if len(emptySnap.Terminals) != 0 || emptySnap.Selected != nil || emptySnap.Output != "" {
		t.Fatalf("意外的非空快照: %+v", emptySnap)
	}

	// 构造两个属于 agentID 的终端，第二个更新 lastOutputAt 更晚，验证默认选中最近活跃终端。
	term1, err := svc.Create(ctx, CreateParams{AgentID: agentID, Cols: 80, Rows: 24})
	if err != nil {
		t.Fatalf("创建终端 1 失败: %v", err)
	}
	term2, err := svc.Create(ctx, CreateParams{AgentID: agentID, Cols: 80, Rows: 24})
	if err != nil {
		t.Fatalf("创建终端 2 失败: %v", err)
	}
	// 直接写入已知标记到两个会话缓冲，避免受 shell 启动竞态影响。
	svc.mu.Lock()
	s1 := svc.sessions[term1.TerminalID]
	s2 := svc.sessions[term2.TerminalID]
	svc.mu.Unlock()
	s1.appendOutput([]byte("\x1b[33mTERM1_MARKER\x1b[0m\r\n"))
	time.Sleep(15 * time.Millisecond)
	s2.appendOutput([]byte("\x1b[31mTERM2_LATEST_ERROR\x1b[0m\r\n"))

	snap, err := svc.ReadOutput(ctx, ReadOutputParams{AgentID: agentID, TailLines: 40})
	if err != nil {
		t.Fatalf("ReadOutput 失败: %v", err)
	}
	if len(snap.Terminals) != 2 || snap.Selected == nil || snap.Selected.TerminalID != term2.TerminalID {
		t.Fatalf("应默认选中最近活跃的 term2 (%s), got %+v", term2.TerminalID, snap)
	}
	if !strings.Contains(snap.Output, "TERM2_LATEST_ERROR") || strings.Contains(snap.Output, "\x1b[") {
		t.Fatalf("输出未包含清洗后的标记: %q", snap.Output)
	}

	// 显式指定 term1 可精确读取。
	snap1, err := svc.ReadOutput(ctx, ReadOutputParams{
		AgentID:    agentID,
		TerminalID: term1.TerminalID,
		TailLines:  40,
	})
	if err != nil {
		t.Fatalf("指定 term1 ReadOutput 失败: %v", err)
	}
	if snap1.Selected == nil || snap1.Selected.TerminalID != term1.TerminalID || !strings.Contains(snap1.Output, "TERM1_MARKER") {
		t.Fatalf("指定 term1 快照异常: %+v", snap1)
	}

	// list_only 不返回正文。
	listSnap, err := svc.ReadOutput(ctx, ReadOutputParams{AgentID: agentID, ListOnly: true})
	if err != nil {
		t.Fatalf("list_only ReadOutput 失败: %v", err)
	}
	if len(listSnap.Terminals) != 2 || listSnap.Selected != nil || listSnap.Output != "" {
		t.Fatalf("list_only 不应返回正文: %+v", listSnap)
	}

	// 跨 Agent 不可读取。
	if _, err = svc.ReadOutput(ctx, ReadOutputParams{
		AgentID:    otherAgent.AgentID,
		TerminalID: term1.TerminalID,
	}); !errors.Is(err, ErrTerminalNotFound) {
		t.Fatalf("跨 Agent 应返回 ErrTerminalNotFound, got %v", err)
	}

	// 跨 owner 不可读取。
	otherOwnerCtx := authctx.WithPrincipal(ctx, &authctx.Principal{
		UserID: "other-owner",
		Role:   authctx.RoleOwner,
	})
	if _, err = svc.ReadOutput(otherOwnerCtx, ReadOutputParams{
		AgentID:    agentID,
		TerminalID: term1.TerminalID,
	}); err == nil {
		t.Fatal("跨 owner 读取应被拒绝")
	}

	// 隔离策略开启时 ReadOutput 同样 fail closed。
	enforcedSvc, _, enforcedAgentID := newTestTerminalService(t, "enforce")
	if _, err = enforcedSvc.ReadOutput(ctx, ReadOutputParams{AgentID: enforcedAgentID}); !errors.Is(err, ErrSandboxUnavailable) {
		t.Fatalf("enforce 模式 ReadOutput 应返回 ErrSandboxUnavailable, got %v", err)
	}
}
