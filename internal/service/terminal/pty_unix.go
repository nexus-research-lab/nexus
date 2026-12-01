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
	cmd := exec.Command(shellPath)
	cmd.Dir = cwd
	cmd.Env = buildTerminalEnv()

	ptmx, err := pty.StartWithSize(cmd, &pty.Winsize{
		Cols: cols,
		Rows: rows,
	})
	if err != nil {
		return nil, err
	}
	return &unixPTY{
		cmd:       cmd,
		ptmx:      ptmx,
		shellPath: filepath.Base(shellPath),
	}, nil
}

func (p *unixPTY) Read(buf []byte) (int, error) {
	return p.ptmx.Read(buf)
}

func (p *unixPTY) Write(buf []byte) (int, error) {
	return p.ptmx.Write(buf)
}

func (p *unixPTY) Resize(cols uint16, rows uint16) error {
	return pty.Setsize(p.ptmx, &pty.Winsize{
		Cols: cols,
		Rows: rows,
	})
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
