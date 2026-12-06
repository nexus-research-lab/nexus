// INPUT: 真实 Unix PTY 终端进程、owner 上下文与隔离策略配置。
// OUTPUT: PTY 读写回环、256 KiB 环形缓冲回放、缩放、并发上限、enforce 门禁与关闭清理回归。
// POS: terminal 服务核心单元测试。
package terminal

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"runtime"
	"strings"
	"testing"
	"time"
	"unicode/utf16"

	"github.com/nexus-research-lab/nexus/internal/handler/handlertest"
	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	agentsvc "github.com/nexus-research-lab/nexus/internal/service/agent"
	"github.com/nexus-research-lab/nexus/internal/storage/agentrepo"
	_ "modernc.org/sqlite"
)

func newTestTerminalService(t *testing.T, isolationMode string) (*Service, *agentsvc.Service, string) {
	t.Helper()
	cfg := handlertest.NewConfig(t)
	cfg.RuntimeIsolationMode = isolationMode
	handlertest.MigrateSQLite(t, cfg.DatabaseURL)
	db, err := sql.Open("sqlite", cfg.DatabaseURL)
	if err != nil {
		t.Fatalf("打开测试数据库失败: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })

	agentService := agentsvc.NewService(cfg, agentrepo.NewSQLRepository("sqlite", db))
	termService := NewService(cfg, agentService, nil)
	t.Cleanup(func() { _ = termService.Close(context.Background()) })

	agentValue, err := agentService.CreateAgent(context.Background(), protocol.CreateRequest{Name: "终端助手"})
	if err != nil {
		t.Fatalf("创建测试 Agent 失败: %v", err)
	}
	return termService, agentService, agentValue.AgentID
}

func TestRingBufferWraparound(t *testing.T) {
	rb := newRingBuffer(8)
	rb.Write([]byte("abcd"))
	rb.Write([]byte("efgh"))
	if got := string(rb.Snapshot()); got != "abcdefgh" {
		t.Fatalf("snapshot = %q, want abcdefgh", got)
	}
	rb.Write([]byte("123"))
	if got := string(rb.Snapshot()); got != "defgh123" {
		t.Fatalf("wrapped snapshot = %q, want defgh123", got)
	}
	rb.Write([]byte("0123456789"))
	if got := string(rb.Snapshot()); got != "23456789" {
		t.Fatalf("oversized write snapshot = %q, want 23456789", got)
	}
}

func TestTerminalServiceEnforceIsolationRejected(t *testing.T) {
	svc, _, agentID := newTestTerminalService(t, "enforce")
	_, err := svc.Create(context.Background(), CreateParams{AgentID: agentID})
	if !errors.Is(err, ErrSandboxUnavailable) {
		t.Fatalf("enforce 模式下应返回 ErrSandboxUnavailable, got %v", err)
	}
}

func TestTerminalServicePTYRoundTripReplayAndTeardown(t *testing.T) {
	svc, _, agentID := newTestTerminalService(t, "off")
	ctx := context.Background()

	info, err := svc.Create(ctx, CreateParams{
		AgentID: agentID,
		Cols:    80,
		Rows:    24,
	})
	if err != nil {
		t.Fatalf("创建终端失败: %v", err)
	}
	if info.Status != StatusRunning || info.Cwd != "." {
		t.Fatalf("终端初始状态异常: %+v", info)
	}

	// 跨 owner 隔离检查。
	otherOwnerCtx := authctx.WithPrincipal(ctx, &authctx.Principal{
		UserID: "other-user",
		Role:   authctx.RoleOwner,
	})
	if _, err = svc.Attach(otherOwnerCtx, info.TerminalID); !errors.Is(err, ErrTerminalNotFound) {
		t.Fatalf("其他 owner 不应访问终端, got %v", err)
	}

	// 写入回显标记并验证输出到达。
	att, err := svc.Attach(ctx, info.TerminalID)
	if err != nil {
		t.Fatalf("挂载终端失败: %v", err)
	}
	defer att.Unsubscribe()

	if err = svc.Resize(ctx, info.TerminalID, 120, 32); err != nil {
		t.Fatalf("调整终端尺寸失败: %v", err)
	}
	lineEnd := "\n"
	if runtime.GOOS == "windows" {
		lineEnd = "\r\n"
	}
	if err = svc.Write(ctx, info.TerminalID, []byte("echo NEXUS_PTY_MARKER_OK"+lineEnd)); err != nil {
		t.Fatalf("写入终端失败: %v", err)
	}

	var received bytes.Buffer
	received.Write(att.Snapshot)
	deadline := time.After(5 * time.Second)
	for !strings.Contains(received.String(), "NEXUS_PTY_MARKER_OK") {
		select {
		case chunk, ok := <-att.Output:
			if !ok {
				t.Fatalf("等待标记前输出通道已关闭, 已收: %q", received.String())
			}
			received.Write(chunk)
		case <-deadline:
			t.Fatalf("等待 PTY 输出超时, 已收: %q", received.String())
		}
	}

	// 重新挂载应从 256 KiB 环形缓冲立即回放历史输出。
	att2, err := svc.Attach(ctx, info.TerminalID)
	if err != nil {
		t.Fatalf("二次挂载终端失败: %v", err)
	}
	defer att2.Unsubscribe()
	if !strings.Contains(string(att2.Snapshot), "NEXUS_PTY_MARKER_OK") {
		t.Fatalf("二次挂载快照未包含历史输出: %q", string(att2.Snapshot))
	}

	// 拒绝越界 cwd。
	if _, err = svc.Create(ctx, CreateParams{AgentID: agentID, Cwd: "../outside"}); !errors.Is(err, ErrInvalidCwd) {
		t.Fatalf("越界 cwd 应返回 ErrInvalidCwd, got %v", err)
	}

	if err = svc.CloseSession(ctx, info.TerminalID); err != nil {
		t.Fatalf("关闭终端失败: %v", err)
	}
	list, err := svc.List(ctx, agentID)
	if err != nil || len(list) != 0 {
		t.Fatalf("关闭后列表应为空: list=%+v err=%v", list, err)
	}
}

func TestTerminalServiceRejectsAuditModeAndDesktopSandbox(t *testing.T) {
	auditSvc, _, auditAgentID := newTestTerminalService(t, "audit")
	if _, err := auditSvc.Create(context.Background(), CreateParams{AgentID: auditAgentID}); !errors.Is(err, ErrSandboxUnavailable) {
		t.Fatalf("audit 模式下应返回 ErrSandboxUnavailable, got %v", err)
	}

	svc, _, agentID := newTestTerminalService(t, "off")
	svc.cfg.DesktopSandboxEnabled = true
	svc.desktopSandbox = func(context.Context, string) (bool, error) { return true, nil }
	if _, err := svc.Create(context.Background(), CreateParams{AgentID: agentID}); !errors.Is(err, ErrSandboxUnavailable) {
		t.Fatalf("开启桌面沙箱偏好时应返回 ErrSandboxUnavailable, got %v", err)
	}
	svc.desktopSandbox = func(context.Context, string) (bool, error) { return false, errors.New("prefs unavailable") }
	if _, err := svc.Create(context.Background(), CreateParams{AgentID: agentID}); !errors.Is(err, ErrSandboxUnavailable) {
		t.Fatalf("偏好读取失败时应按拒绝处理, got %v", err)
	}
}

func TestProjectTerminalEnvUsesAllowlist(t *testing.T) {
	env := projectTerminalEnv([]string{
		"HOME=/home/a",
		"PATH=/usr/bin",
		"LC_CTYPE=zh_CN.UTF-8",
		"ANTHROPIC_AUTH_TOKEN=secret",
		"CLAUDE_CODE_OAUTH_TOKEN=secret",
		"CONNECTOR_CREDENTIALS_KEY=secret",
		"NEXUS_DESKTOP_SESSION_TOKEN=secret",
		"DATABASE_URL=postgres://u:p@h/db",
	}, "linux")
	joined := strings.Join(env, "\n")
	if strings.Contains(joined, "secret") || strings.Contains(joined, "DATABASE_URL") {
		t.Fatalf("宿主凭据不应进入终端环境: %v", env)
	}
	for _, want := range []string{"HOME=/home/a", "PATH=/usr/bin", "LC_CTYPE=zh_CN.UTF-8", "TERM=xterm-256color"} {
		if !strings.Contains(joined, want) {
			t.Fatalf("终端环境缺少 %q: %v", want, env)
		}
	}
	if strings.Contains(joined, "LANG=") {
		t.Fatalf("已有 LC_CTYPE 时不应补 LANG: %v", env)
	}
}

func TestTerminalServiceExitWithBackgroundJobAndLimit(t *testing.T) {
	svc, _, agentID := newTestTerminalService(t, "off")
	ctx := context.Background()

	info, err := svc.Create(ctx, CreateParams{AgentID: agentID})
	if err != nil {
		t.Fatalf("创建终端失败: %v", err)
	}
	att, err := svc.Attach(ctx, info.TerminalID)
	if err != nil {
		t.Fatalf("挂载终端失败: %v", err)
	}
	defer att.Unsubscribe()
	// 后台子进程继续持有 PTY 从端时，shell 退出仍必须收口为 exited；
	// macOS 默认交互式 zsh 首次 exit 会提示 "you have running jobs."，连发两次 exit 3 兼容 bash/zsh/sh。
	bgAndExit := "sleep 30 &\nexit 3\nexit 3\n"
	if runtime.GOOS == "windows" {
		if strings.EqualFold(info.Shell, "cmd.exe") {
			bgAndExit = "start /b ping -n 30 127.0.0.1 >nul\r\nexit 3\r\n"
		} else {
			bgAndExit = "Start-Process -NoNewWindow -FilePath cmd.exe -ArgumentList '/c ping -n 30 127.0.0.1 >nul'\r\nexit 3\r\n"
		}
	}
	if err = svc.Write(ctx, info.TerminalID, []byte(bgAndExit)); err != nil {
		t.Fatalf("写入终端失败: %v", err)
	}
	select {
	case <-att.Done:
	case <-time.After(10 * time.Second):
		t.Fatal("shell 退出后会话未收口")
	}
	exited, err := svc.GetInfo(ctx, info.TerminalID)
	if err != nil || exited.Status != StatusExited || exited.ExitCode == nil || *exited.ExitCode != 3 {
		t.Fatalf("退出状态异常: info=%+v err=%v", exited, err)
	}

	for i := 0; i < maxTerminalsPerOwner; i++ {
		if _, err = svc.Create(ctx, CreateParams{AgentID: agentID}); err != nil {
			t.Fatalf("创建第 %d 个终端失败: %v", i+1, err)
		}
	}
	if _, err = svc.Create(ctx, CreateParams{AgentID: agentID}); !errors.Is(err, ErrTerminalLimitReached) {
		t.Fatalf("超过上限应返回 ErrTerminalLimitReached, got %v", err)
	}
}

func TestEncodeWindowsEnvBlock(t *testing.T) {
	block := encodeWindowsEnvBlock([]string{
		"TERM=xterm-256color",
		"USERPROFILE=C:\\Users\\测试",
		"BAD=a\x00b",
	})
	if len(block) < 2 || block[len(block)-1] != 0 || block[len(block)-2] != 0 {
		t.Fatalf("环境块必须以双 NUL 结尾: %v", block)
	}
	var entries []string
	start := 0
	for i := 0; i < len(block)-1; i++ {
		if block[i] == 0 {
			if i > start {
				entries = append(entries, string(utf16.Decode(block[start:i])))
			}
			start = i + 1
		}
	}
	want := []string{"TERM=xterm-256color", "USERPROFILE=C:\\Users\\测试", "BAD=ab"}
	if strings.Join(entries, "|") != strings.Join(want, "|") {
		t.Fatalf("decoded env = %q, want %q", entries, want)
	}

	emptyBlock := encodeWindowsEnvBlock(nil)
	if len(emptyBlock) != 2 || emptyBlock[0] != 0 || emptyBlock[1] != 0 {
		t.Fatalf("空环境块应返回 [0 0], got %v", emptyBlock)
	}
}

func TestTerminalSubscriberCoalescesBurstAndCapsLag(t *testing.T) {
	// 模拟 macOS 非阻塞 PTY 突发 1000 个 24B 小包（约 24KB，如 seq 1 5000）：不应触发 1013 慢消费者断连。
	sub := newTerminalSubscriber()
	var want bytes.Buffer
	chunk := bytes.Repeat([]byte("a"), 24)
	for i := 0; i < 1000; i++ {
		if !sub.enqueue(chunk) {
			t.Fatalf("第 %d 个 24B 小包不应触发慢消费者摘除", i)
		}
		want.Write(chunk)
	}
	sub.close(false)

	var got bytes.Buffer
	frames := 0
	for frame := range sub.out {
		frames++
		got.Write(frame)
	}
	if !bytes.Equal(got.Bytes(), want.Bytes()) {
		t.Fatalf("收到字节数 = %d, want %d", got.Len(), want.Len())
	}
	if frames >= 500 {
		t.Fatalf("小包应当合并投递, 实际帧数 = %d", frames)
	}

	// 真正卡死且积压超过 512 KiB 的慢消费者仍必须被摘除。
	stalled := newTerminalSubscriber()
	defer stalled.close(true)
	big := bytes.Repeat([]byte("x"), 64*1024)
	rejected := false
	for i := 0; i < 16; i++ {
		if !stalled.enqueue(big) {
			rejected = true
			break
		}
	}
	if !rejected {
		t.Fatal("超过 512 KiB 积压上限的慢消费者必须被摘除")
	}
}

func TestTerminalServiceReapsDetachedSessions(t *testing.T) {
	svc, _, agentID := newTestTerminalService(t, "off")
	ctx := context.Background()
	info, err := svc.Create(ctx, CreateParams{AgentID: agentID})
	if err != nil {
		t.Fatalf("创建终端失败: %v", err)
	}
	svc.reapDetached(time.Now().Add(detachedIdleTimeout - time.Minute))
	if _, err = svc.GetInfo(ctx, info.TerminalID); err != nil {
		t.Fatalf("未到空闲上限不应回收: %v", err)
	}
	svc.reapDetached(time.Now().Add(detachedIdleTimeout + time.Minute))
	if _, err = svc.GetInfo(ctx, info.TerminalID); !errors.Is(err, ErrTerminalNotFound) {
		t.Fatalf("超过空闲上限应回收, got %v", err)
	}
}

type stubProjectResolver struct {
	view protocol.ProjectView
	err  error
}

func (s stubProjectResolver) Get(context.Context, string) (protocol.ProjectView, error) {
	return s.view, s.err
}

func TestTerminalServiceProjectWorkDirFailures(t *testing.T) {
	svc, _, agentID := newTestTerminalService(t, "off")
	ctx := context.Background()

	if _, err := svc.Create(ctx, CreateParams{AgentID: agentID, ProjectID: "proj-1"}); !errors.Is(err, ErrProjectWorkDirUnavailable) {
		t.Fatalf("未注入项目解析时应返回 ErrProjectWorkDirUnavailable, got %v", err)
	}

	notFound := errors.New("project not found")
	svc.SetProjects(stubProjectResolver{err: notFound})
	if _, err := svc.Create(ctx, CreateParams{AgentID: agentID, ProjectID: "proj-1"}); !errors.Is(err, notFound) {
		t.Fatalf("项目不存在应原样返回项目错误, got %v", err)
	}

	svc.SetProjects(stubProjectResolver{view: protocol.ProjectView{
		ProjectID: "proj-1", WorkDir: t.TempDir(), WorkDirState: protocol.ProjectWorkDirMissing,
	}})
	if _, err := svc.Create(ctx, CreateParams{AgentID: agentID, ProjectID: "proj-1"}); !errors.Is(err, ErrProjectWorkDirUnavailable) {
		t.Fatalf("工作目录失效应返回 ErrProjectWorkDirUnavailable, got %v", err)
	}
}
