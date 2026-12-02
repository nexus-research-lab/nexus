//go:build !windows

// INPUT: 真实 Unix PTY 会话与忽略 SIGHUP 的 nohup 后台子进程。
// OUTPUT: 验证关闭终端标签页后，即使后台作业位于独立 PGID 且忽略 SIGHUP，仍会被完整回收。
// POS: Unix PTY 进程组/会话回收回归测试。
package terminal

import (
	"bytes"
	"context"
	"regexp"
	"strconv"
	"syscall"
	"testing"
	"time"
)

var bgPIDPattern = regexp.MustCompile(`BG_PID=(\d+)[\r\n]`)

func TestUnixPTYCloseReapsNohupBackgroundJob(t *testing.T) {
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

	// 启动忽略 SIGHUP 的后台任务并打印其 PID。
	if err = svc.Write(ctx, info.TerminalID, []byte("nohup sleep 60 >/dev/null 2>&1 & echo BG_PID=$!\n")); err != nil {
		t.Fatalf("写入终端失败: %v", err)
	}

	var received bytes.Buffer
	received.Write(att.Snapshot)
	deadline := time.After(5 * time.Second)
	var bgPID int
	for bgPID == 0 {
		if match := bgPIDPattern.FindSubmatch(received.Bytes()); len(match) == 2 {
			if parsed, convErr := strconv.Atoi(string(match[1])); convErr == nil && parsed > 1 {
				bgPID = parsed
				break
			}
		}
		select {
		case chunk, ok := <-att.Output:
			if !ok {
				t.Fatalf("等待 BG_PID 时输出通道已关闭: %q", received.String())
			}
			received.Write(chunk)
		case <-deadline:
			t.Fatalf("等待 BG_PID 超时: %q", received.String())
		}
	}

	if err = svc.CloseSession(ctx, info.TerminalID); err != nil {
		t.Fatalf("关闭终端失败: %v", err)
	}

	reapDeadline := time.Now().Add(3 * time.Second)
	for {
		err = syscall.Kill(bgPID, 0)
		if err != nil {
			break
		}
		if time.Now().After(reapDeadline) {
			_ = syscall.Kill(bgPID, syscall.SIGKILL)
			t.Fatalf("关闭终端后 nohup 后台进程 %d 仍存活", bgPID)
		}
		time.Sleep(30 * time.Millisecond)
	}
}
