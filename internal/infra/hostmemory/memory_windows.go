// INPUT: Windows GlobalMemoryStatusEx 物理内存及可提交内存。
// OUTPUT: 两种余量均足够时允许准入；物理内存总量。
// POS: 无 shell、无额外监控进程的 Windows 内存探针。
package hostmemory

import (
	"fmt"
	"unsafe"

	"golang.org/x/sys/windows"
)

var globalMemoryStatusEx = windows.NewLazySystemDLL("kernel32.dll").NewProc("GlobalMemoryStatusEx")

type memoryStatusEx struct {
	Length, MemoryLoad                               uint32
	TotalPhys, AvailPhys                             uint64
	TotalPageFile, AvailPageFile                     uint64
	TotalVirtual, AvailVirtual, AvailExtendedVirtual uint64
}

func readMemoryStatus() (memoryStatusEx, error) {
	status := memoryStatusEx{}
	status.Length = uint32(unsafe.Sizeof(status))
	ok, _, err := globalMemoryStatusEx.Call(uintptr(unsafe.Pointer(&status)))
	if ok == 0 {
		return memoryStatusEx{}, fmt.Errorf("GlobalMemoryStatusEx: %w", err)
	}
	return status, nil
}

func totalMemory() (uint64, error) {
	status, err := readMemoryStatus()
	return status.TotalPhys, err
}

func memoryAvailable(reserveMiB uint64) (bool, string, error) {
	status, err := readMemoryStatus()
	if err != nil {
		return false, "", err
	}
	// 分别校验可用物理内存与当前可提交余量：系统自动扩展分页文件在扩容前 AvailPageFile 常偏低，
	// 不能把 AvailPageFile 直接套进大额物理内存保留线，同时仍要防禁用/固定分页文件耗尽提交额度。
	ok, err := windowsEnoughMemory(status.TotalPhys, status.AvailPhys, status.TotalPageFile, status.AvailPageFile, reserveMiB)
	if err != nil || ok {
		return ok, "", err
	}
	return false, fmt.Sprintf(
		"avail_phys_mb=%d total_phys_mb=%d avail_pagefile_mb=%d total_pagefile_mb=%d memory_load=%d reserve_mb=%d",
		status.AvailPhys>>20,
		status.TotalPhys>>20,
		status.AvailPageFile>>20,
		status.TotalPageFile>>20,
		status.MemoryLoad,
		reserveMiB,
	), nil
}
