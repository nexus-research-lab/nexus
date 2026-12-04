//go:build windows

// INPUT: 当前 shim 进程。
// OUTPUT: 把本进程放入 KILL_ON_JOB_CLOSE 的 Job；随后启动的子进程自动继承该 Job。
// POS: shim 被强杀时由内核关闭 Job 句柄并结束 nexus-server 子进程，避免孤儿进程与文件锁。
package main

import (
	"unsafe"

	"golang.org/x/sys/windows"
)

// bindChildLifetime 先把 shim 自身加入 Job 再启动子进程，子进程从创建起即在 Job 内，没有分配竞态。
// Windows 8+ 支持嵌套 Job，外层 runtime 已有的 Job 约束继续生效。失败时降级为不绑定，转发功能不受影响。
func bindChildLifetime() {
	job, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return
	}
	info := windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION{
		BasicLimitInformation: windows.JOBOBJECT_BASIC_LIMIT_INFORMATION{
			LimitFlags: windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
		},
	}
	if _, err = windows.SetInformationJobObject(
		job,
		windows.JobObjectExtendedLimitInformation,
		uintptr(unsafe.Pointer(&info)),
		uint32(unsafe.Sizeof(info)),
	); err != nil {
		_ = windows.CloseHandle(job)
		return
	}
	if err = windows.AssignProcessToJobObject(job, windows.CurrentProcess()); err != nil {
		_ = windows.CloseHandle(job)
		return
	}
	// 故意不关闭 job 句柄：它随本进程退出由内核关闭，从而触发 KILL_ON_JOB_CLOSE。
}
