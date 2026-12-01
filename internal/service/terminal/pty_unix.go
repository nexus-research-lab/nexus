//go:build !windows

// INPUT: workspace cwd、初始行列尺寸。
// OUTPUT: 基于 creack/pty 的 Unix 交互式 Shell PTY 进程，关闭时按进程组清理后代进程。
// POS: macOS/Linux 终端后端实现；Close 释放 PTY fd 并发送 SIGHUP/SIGKILL 回收整组进程。
package terminal

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"syscall"
	"time"

	"github.com/creack/pty"
	"golang.org/x/sys/unix"
)

type unixPTY struct {
	cmd       *exec.Cmd
	ptmx      *os.File
	shellPath string
	closeOnce sync.Once
	waitOnce  sync.Once
	exitCode  int
	waitErr   error
}

func resolveUnixShell() string {
	if candidate := os.Getenv("SHELL"); candidate != "" {
		if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
			return candidate
		}
	}
	for _, fallback := range []string{"/bin/zsh", "/bin/bash", "/bin/sh"} {
		if info, err := os.Stat(fallback); err == nil && !info.IsDir() {
			return fallback
		}
	}
	return "/bin/sh"
}

func startPTY(cwd string, cols uint16, rows uint16) (ptyProcess, error) {
	shellPath := resolveUnixShell()
	// 以登录 shell 启动：桌面 App 由 Finder/Dock 拉起时继承的 PATH 极简，需由用户 profile 补齐工具链。
	cmd := exec.Command(shellPath, "-l")
	cmd.Dir = cwd
	cmd.Env = buildTerminalEnv()

	ptmx, err := pty.StartWithSize(cmd, &pty.Winsize{
		Cols: cols,
		Rows: rows,
	})
	if err != nil {
		return nil, err
	}
	pollable, err := pollableMaster(ptmx)
	if err != nil {
		_ = syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
		_ = ptmx.Close()
		_ = cmd.Wait()
		return nil, err
	}
	return &unixPTY{
		cmd:       cmd,
		ptmx:      pollable,
		shellPath: filepath.Base(shellPath),
	}, nil
}

// pollableMaster 把 PTY 主端换成非阻塞、由 Go poller 管理的文件。
// creack/pty 在 ioctl 时调用 File.Fd() 会把描述符切回阻塞模式，此时 Close 无法打断进行中的 Read：
// shell 退出后只要后台任务仍持有从端，读循环就会一直挂住。之后的 ioctl 一律经 SyscallConn，不再调用 Fd()。
func pollableMaster(ptmx *os.File) (*os.File, error) {
	dupFD, err := unix.Dup(int(ptmx.Fd()))
	if err != nil {
		return nil, err
	}
	unix.CloseOnExec(dupFD)
	if err = unix.SetNonblock(dupFD, true); err != nil {
		_ = unix.Close(dupFD)
		return nil, err
	}
	_ = ptmx.Close()
	return os.NewFile(uintptr(dupFD), "/dev/ptmx"), nil
}

func (p *unixPTY) Read(buf []byte) (int, error) {
	return p.ptmx.Read(buf)
}

func (p *unixPTY) Write(buf []byte) (int, error) {
	return p.ptmx.Write(buf)
}

func (p *unixPTY) Resize(cols uint16, rows uint16) error {
	conn, err := p.ptmx.SyscallConn()
	if err != nil {
		return err
	}
	var ioctlErr error
	if err = conn.Control(func(fd uintptr) {
		ioctlErr = unix.IoctlSetWinsize(int(fd), unix.TIOCSWINSZ, &unix.Winsize{Col: cols, Row: rows})
	}); err != nil {
		return err
	}
	return ioctlErr
}

func (p *unixPTY) Shell() string {
	return p.shellPath
}

func (p *unixPTY) Wait() (int, error) {
	p.waitOnce.Do(func() {
		err := p.cmd.Wait()
		p.waitErr = err
		if err == nil {
			p.exitCode = 0
			return
		}
		var exitErr *exec.ExitError
		if errors.As(err, &exitErr) {
			p.exitCode = exitErr.ExitCode()
			p.waitErr = nil
			return
		}
		p.exitCode = -1
	})
	return p.exitCode, p.waitErr
}

func (p *unixPTY) Close() error {
	var closeErr error
	p.closeOnce.Do(func() {
		if p.cmd.Process != nil && p.cmd.Process.Pid > 0 {
			pid := p.cmd.Process.Pid
			// creack/pty 已为子进程建立独立 session/pgid，先向进程组发 SIGHUP 优雅收口。
			_ = syscall.Kill(-pid, syscall.SIGHUP)
			done := make(chan struct{})
			go func() {
				_, _ = p.Wait()
				close(done)
			}()
			select {
			case <-done:
			case <-time.After(1500 * time.Millisecond):
				_ = syscall.Kill(-pid, syscall.SIGKILL)
				<-done
			}
		}
		closeErr = p.ptmx.Close()
	})
	return closeErr
}
