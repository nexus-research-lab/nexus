//go:build windows

// INPUT: workspace cwd、初始行列尺寸。
// OUTPUT: 基于 Windows ConPTY + Kill-on-Close Job Object 的交互式终端实现。
// POS: Windows 终端后端实现；Close 释放伪终端并由 Job Object 回收全部子进程。
package terminal

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

const procThreadAttributePseudoConsole = 0x00020016

var (
	modKernel32                   = windows.NewLazySystemDLL("kernel32.dll")
	procCreatePseudoConsole       = modKernel32.NewProc("CreatePseudoConsole")
	procResizePseudoConsole       = modKernel32.NewProc("ResizePseudoConsole")
	procClosePseudoConsole        = modKernel32.NewProc("ClosePseudoConsole")
	procUpdateProcThreadAttribute = modKernel32.NewProc("UpdateProcThreadAttribute")
	errConPTYUnsupported          = errors.New("Windows ConPTY API is unavailable on this host")
)

type windowsPTY struct {
	hPC       windows.Handle
	inWrite   *os.File
	outRead   *os.File
	process   windows.Handle
	job       windows.Handle
	shellPath string
	closeOnce sync.Once
	waitOnce  sync.Once
	exitCode  int
	waitErr   error
}

func resolveWindowsShell() string {
	for _, candidate := range []string{"pwsh.exe", "powershell.exe", "cmd.exe"} {
		if resolved, err := exec.LookPath(candidate); err == nil {
			return resolved
		}
	}
	return "cmd.exe"
}

func startPTY(cwd string, cols uint16, rows uint16) (ptyProcess, error) {
	if err := procCreatePseudoConsole.Find(); err != nil {
		return nil, errConPTYUnsupported
	}

	var inRead, inWrite windows.Handle
	var outRead, outWrite windows.Handle
	if err := windows.CreatePipe(&inRead, &inWrite, nil, 0); err != nil {
		return nil, err
	}
	if err := windows.CreatePipe(&outRead, &outWrite, nil, 0); err != nil {
		_ = windows.CloseHandle(inRead)
		_ = windows.CloseHandle(inWrite)
		return nil, err
	}

	coord := uint32(cols) | (uint32(rows) << 16)
	var hPC windows.Handle
	r1, _, _ := procCreatePseudoConsole.Call(
		uintptr(coord),
		uintptr(inRead),
		uintptr(outWrite),
		0,
		uintptr(unsafe.Pointer(&hPC)),
	)
	_ = windows.CloseHandle(inRead)
	_ = windows.CloseHandle(outWrite)
	if r1 != 0 {
		_ = windows.CloseHandle(inWrite)
		_ = windows.CloseHandle(outRead)
		return nil, fmt.Errorf("CreatePseudoConsole failed: 0x%x", r1)
	}

	attrList, err := windows.NewProcThreadAttributeList(1)
	if err != nil {
		procClosePseudoConsole.Call(uintptr(hPC))
		_ = windows.CloseHandle(inWrite)
		_ = windows.CloseHandle(outRead)
		return nil, err
	}
	defer attrList.Delete()

	ok, _, updateErr := procUpdateProcThreadAttribute.Call(
		uintptr(unsafe.Pointer(attrList.List())),
		0,
		uintptr(procThreadAttributePseudoConsole),
		uintptr(hPC),
		unsafe.Sizeof(hPC),
		0,
		0,
	)
	if ok == 0 {
		procClosePseudoConsole.Call(uintptr(hPC))
		_ = windows.CloseHandle(inWrite)
		_ = windows.CloseHandle(outRead)
		return nil, fmt.Errorf("UpdateProcThreadAttribute failed: %w", updateErr)
	}

	shellPath := resolveWindowsShell()
	// 路径可能位于 "C:\Program Files\..."，必须转义为单个参数，避免 CreateProcess 按空格逐段猜测可执行文件。
	commandLine := windows.EscapeArg(shellPath)
	if base := strings.ToLower(filepath.Base(shellPath)); base == "pwsh.exe" || base == "powershell.exe" {
		commandLine += " -NoLogo"
	}
	cmdLine, err := windows.UTF16PtrFromString(commandLine)
	if err != nil {
		procClosePseudoConsole.Call(uintptr(hPC))
		_ = windows.CloseHandle(inWrite)
		_ = windows.CloseHandle(outRead)
		return nil, err
	}
	cwdPtr, err := windows.UTF16PtrFromString(cwd)
	if err != nil {
		procClosePseudoConsole.Call(uintptr(hPC))
		_ = windows.CloseHandle(inWrite)
		_ = windows.CloseHandle(outRead)
		return nil, err
	}
	envBlock := buildWindowsEnvBlock(buildTerminalEnv())

	var siEx windows.StartupInfoEx
	siEx.Cb = uint32(unsafe.Sizeof(siEx))
	siEx.ProcThreadAttributeList = attrList.List()
	var pi windows.ProcessInformation

	createFlags := uint32(
		windows.EXTENDED_STARTUPINFO_PRESENT |
			windows.CREATE_UNICODE_ENVIRONMENT |
			windows.CREATE_SUSPENDED,
	)
	err = windows.CreateProcess(
		nil,
		cmdLine,
		nil,
		nil,
		false,
		createFlags,
		&envBlock[0],
		cwdPtr,
		&siEx.StartupInfo,
		&pi,
	)
	if err != nil {
		procClosePseudoConsole.Call(uintptr(hPC))
		_ = windows.CloseHandle(inWrite)
		_ = windows.CloseHandle(outRead)
		return nil, err
	}

	job, jobErr := createKillOnCloseJob()
	if jobErr != nil {
		_ = windows.TerminateProcess(pi.Process, 1)
		_ = windows.CloseHandle(pi.Thread)
		_ = windows.CloseHandle(pi.Process)
		procClosePseudoConsole.Call(uintptr(hPC))
		_ = windows.CloseHandle(inWrite)
		_ = windows.CloseHandle(outRead)
		return nil, jobErr
	}
	if err = windows.AssignProcessToJobObject(job, pi.Process); err != nil {
		_ = windows.CloseHandle(job)
		_ = windows.TerminateProcess(pi.Process, 1)
		_ = windows.CloseHandle(pi.Thread)
		_ = windows.CloseHandle(pi.Process)
		procClosePseudoConsole.Call(uintptr(hPC))
		_ = windows.CloseHandle(inWrite)
		_ = windows.CloseHandle(outRead)
		return nil, err
	}
	if _, err = windows.ResumeThread(pi.Thread); err != nil {
		_ = windows.CloseHandle(job)
		_ = windows.CloseHandle(pi.Thread)
		_ = windows.CloseHandle(pi.Process)
		procClosePseudoConsole.Call(uintptr(hPC))
		_ = windows.CloseHandle(inWrite)
		_ = windows.CloseHandle(outRead)
		return nil, err
	}
	_ = windows.CloseHandle(pi.Thread)

	return &windowsPTY{
		hPC:       hPC,
		inWrite:   os.NewFile(uintptr(inWrite), "conpty-in"),
		outRead:   os.NewFile(uintptr(outRead), "conpty-out"),
		process:   pi.Process,
		job:       job,
		shellPath: filepath.Base(shellPath),
	}, nil
}

func createKillOnCloseJob() (windows.Handle, error) {
	job, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return 0, err
	}
	var limit windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION
	limit.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	if _, err = windows.SetInformationJobObject(
		job,
		windows.JobObjectExtendedLimitInformation,
		uintptr(unsafe.Pointer(&limit)),
		uint32(unsafe.Sizeof(limit)),
	); err != nil {
		_ = windows.CloseHandle(job)
		return 0, err
	}
	return job, nil
}

func buildWindowsEnvBlock(env []string) []uint16 {
	var builder strings.Builder
	for _, entry := range env {
		builder.WriteString(entry)
		builder.WriteByte(0)
	}
	builder.WriteByte(0)
	return syscall.StringToUTF16(builder.String())
}

func (p *windowsPTY) Read(buf []byte) (int, error) {
	return p.outRead.Read(buf)
}

func (p *windowsPTY) Write(buf []byte) (int, error) {
	return p.inWrite.Write(buf)
}

func (p *windowsPTY) Resize(cols uint16, rows uint16) error {
	coord := uint32(cols) | (uint32(rows) << 16)
	r1, _, _ := procResizePseudoConsole.Call(uintptr(p.hPC), uintptr(coord))
	if r1 != 0 {
		return fmt.Errorf("ResizePseudoConsole failed: 0x%x", r1)
	}
	return nil
}

func (p *windowsPTY) Shell() string {
	return p.shellPath
}

// Wait 等待 shell 进程退出并独占进程句柄的释放；Close 不关闭进程句柄，避免等待已关闭或被复用的句柄。
func (p *windowsPTY) Wait() (int, error) {
	p.waitOnce.Do(func() {
		defer func() {
			_ = windows.CloseHandle(p.process)
		}()
		_, err := windows.WaitForSingleObject(p.process, windows.INFINITE)
		if err != nil {
			p.exitCode = -1
			p.waitErr = err
			return
		}
		var code uint32
		if err = windows.GetExitCodeProcess(p.process, &code); err != nil {
			p.exitCode = -1
			p.waitErr = err
			return
		}
		p.exitCode = int(code)
	})
	return p.exitCode, p.waitErr
}

// Close 先关闭伪终端使输出管道读到 EOF，再关闭 kill-on-close Job 回收整棵进程树；
// 进程句柄由 Wait 释放，调用方需保证 Wait 最终被调用。
func (p *windowsPTY) Close() error {
	p.closeOnce.Do(func() {
		procClosePseudoConsole.Call(uintptr(p.hPC))
		if p.job != 0 {
			_ = windows.CloseHandle(p.job)
		}
		_ = p.inWrite.Close()
		_ = p.outRead.Close()
	})
	return nil
}
