// INPUT: Windows GlobalMemoryStatusEx 物理内存及可提交内存。
// OUTPUT: 物理内存满足保留阈值且提交余量高于临界底线时允许准入；物理内存总量。
// POS: 无 shell、无额外监控进程的 Windows 内存探针。
package hostmemory

import (
	"errors"
	"fmt"
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	// Windows 自动管理页面文件时，AvailPageFile 仅反映当前提交上限的余量，
	// 尚未触及自动扩容阈值前常低于 2 GiB；提交余量只保临界底线，避免物理内存充裕时误拒。
	minCommitReserveMiB = 256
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

func memoryAvailable(reserveMiB uint64) (bool, error) {
	status, err := readMemoryStatus()
	if err != nil {
		return false, err
	}
	return enoughWindowsMemory(status, reserveMiB)
}

func enoughWindowsMemory(status memoryStatusEx, reserveMiB uint64) (bool, error) {
	ok, err := enoughMemory(status.TotalPhys, status.AvailPhys, reserveMiB)
	if err != nil || !ok {
		return ok, err
	}
	if status.TotalPageFile == 0 || status.AvailPageFile > status.TotalPageFile {
		return false, errors.New("invalid host commit memory snapshot")
	}
	return status.AvailPageFile>>20 >= min(reserveMiB, minCommitReserveMiB), nil
}
