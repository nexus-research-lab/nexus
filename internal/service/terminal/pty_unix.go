//go:build !windows

// INPUT: workspace cwd、初始行列尺寸。
// OUTPUT: 基于 creack/pty 的 Unix 交互式 Shell PTY 进程，关闭时按进程组清理后代进程。
// POS: macOS/Linux 终端后端实现；Close 释放 PTY fd 并发送 SIGHUP/SIGKILL 回收整组进程。
package terminal

import (
	"bytes"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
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
			// 交互式 zsh/bash 会把 `&` 后台作业放入独立 PGID；若任务带 nohup 忽略 SIGHUP，
			// 仅杀 `-pid` 会遗留孤儿进程。在杀 shell 前先快照整棵后代 PID/PGID 与会话成员，再统一回收。
			descendantPIDs, pgids := collectUnixSessionTargets(pid, p.ptmx)
			signalProcessTargets(pgids, descendantPIDs, syscall.SIGHUP)
			done := make(chan struct{})
			go func() {
				_, _ = p.Wait()
				close(done)
			}()
			select {
			case <-done:
			case <-time.After(1500 * time.Millisecond):
				signalProcessTargets(pgids, descendantPIDs, syscall.SIGKILL)
				<-done
			}
			// shell 退出后，忽略 SIGHUP 的 nohup 后台任务可能仍存活在独立 PGID 中，补发 SIGKILL 清场。
			signalProcessTargets(pgids, descendantPIDs, syscall.SIGKILL)
		}
		closeErr = p.ptmx.Close()
	})
	return closeErr
}

func signalProcessTargets(pgids []int, pids []int, sig syscall.Signal) {
	selfPID := os.Getpid()
	selfPGID, _ := syscall.Getpgid(selfPID)
	for _, pgid := range pgids {
		if pgid <= 1 || pgid == selfPGID || pgid == selfPID {
			continue
		}
		_ = syscall.Kill(-pgid, sig)
	}
	for _, pid := range pids {
		if pid <= 1 || pid == selfPID {
			continue
		}
		_ = syscall.Kill(pid, sig)
	}
}

func collectUnixSessionTargets(rootPID int, ptmx *os.File) ([]int, []int) {
	pgidSet := map[int]struct{}{rootPID: {}}
	pidSet := map[int]struct{}{}

	if ptmx != nil {
		if conn, err := ptmx.SyscallConn(); err == nil {
			_ = conn.Control(func(fd uintptr) {
				if fg, ioctlErr := unix.IoctlGetInt(int(fd), unix.TIOCGPGRP); ioctlErr == nil && fg > 1 {
					pgidSet[fg] = struct{}{}
				}
			})
		}
	}

	var procRows []unixProcRow
	if runtime.GOOS == "linux" {
		procRows = readLinuxProcTable()
	} else {
		procRows = readPSProcTable()
	}

	childrenByPPID := make(map[int][]unixProcRow, len(procRows))
	for _, row := range procRows {
		childrenByPPID[row.ppid] = append(childrenByPPID[row.ppid], row)
		if row.sid == rootPID && row.pid != rootPID {
			pidSet[row.pid] = struct{}{}
			if row.pgid > 1 {
				pgidSet[row.pgid] = struct{}{}
			}
		}
	}

	queue := []int{rootPID}
	visited := map[int]bool{rootPID: true}
	for len(queue) > 0 {
		current := queue[0]
		queue = queue[1:]
		for _, child := range childrenByPPID[current] {
			if visited[child.pid] {
				continue
			}
			visited[child.pid] = true
			pidSet[child.pid] = struct{}{}
			if child.pgid > 1 {
				pgidSet[child.pgid] = struct{}{}
			}
			queue = append(queue, child.pid)
		}
	}

	pids := make([]int, 0, len(pidSet))
	for pid := range pidSet {
		pids = append(pids, pid)
	}
	pgids := make([]int, 0, len(pgidSet))
	for pgid := range pgidSet {
		pgids = append(pgids, pgid)
	}
	return pids, pgids
}

type unixProcRow struct {
	pid  int
	ppid int
	pgid int
	sid  int
}

func readLinuxProcTable() []unixProcRow {
	entries, err := os.ReadDir("/proc")
	if err != nil {
		return nil
	}
	rows := make([]unixProcRow, 0, len(entries))
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		pid, convErr := strconv.Atoi(entry.Name())
		if convErr != nil || pid <= 0 {
			continue
		}
		data, readErr := os.ReadFile(filepath.Join("/proc", entry.Name(), "stat"))
		if readErr != nil {
			continue
		}
		rparen := bytes.LastIndexByte(data, ')')
		if rparen < 0 || rparen+2 >= len(data) {
			continue
		}
		fields := strings.Fields(string(data[rparen+2:]))
		// /proc/<pid>/stat 在 ')' 之后依次是 state(0), ppid(1), pgrp(2), session(3)
		if len(fields) < 4 {
			continue
		}
		ppid, err1 := strconv.Atoi(fields[1])
		pgid, err2 := strconv.Atoi(fields[2])
		sid, err3 := strconv.Atoi(fields[3])
		if err1 != nil || err2 != nil || err3 != nil {
			continue
		}
		rows = append(rows, unixProcRow{pid: pid, ppid: ppid, pgid: pgid, sid: sid})
	}
	return rows
}

func readPSProcTable() []unixProcRow {
	out, err := exec.Command("ps", "-axo", "pid=,ppid=,pgid=").Output()
	if err != nil {
		return nil
	}
	lines := strings.Split(string(out), "\n")
	rows := make([]unixProcRow, 0, len(lines))
	for _, line := range lines {
		fields := strings.Fields(line)
		if len(fields) < 3 {
			continue
		}
		pid, err1 := strconv.Atoi(fields[0])
		ppid, err2 := strconv.Atoi(fields[1])
		pgid, err3 := strconv.Atoi(fields[2])
		if err1 != nil || err2 != nil || err3 != nil || pid <= 0 {
			continue
		}
		rows = append(rows, unixProcRow{pid: pid, ppid: ppid, pgid: pgid})
	}
	return rows
}
