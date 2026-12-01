// INPUT: 宿主内存快照与配置的最小保留 MiB。
// OUTPUT: 允许新增工作与否的轻量探针，以及按物理内存推算的默认会话额度。
// POS: 平台内存读数到准入判断的叶子基础设施。
package hostmemory

import (
	"errors"
	"sync/atomic"
)

const (
	// Windows 默认采用系统自动扩展分页文件，AvailPageFile 在扩容前常停留在几百 MiB 到 1–2 GiB；
	// 仅在可提交余量低于较小底线时判定提交接近耗尽，避免误判正常桌面负载。
	windowsMaxCommitReserveMiB = 256
	minDefaultSessions         = 4
	maxDefaultSessions         = 12
)

// NewAdmissionProbe 为非正配置返回 nil；否则读取实时宿主状态。
// Linux 检查 MemAvailable 至少保留指定 MiB；Windows 检查 AvailPhys 至少保留指定 MiB，
// 且 AvailPageFile 至少保留 min(指定 MiB, 256 MiB)；macOS 只在内核报告 critical 压力时拒绝。
// 探针读取失败时放行并经 onError 报告：这是软准入，读不到读数不能让产品停摆。
// onError 与 onPressure 都只在状态翻转时调用一次，避免每次准入轮询重复写日志。
func NewAdmissionProbe(reserveMiB int, onError func(error), onPressure func(string)) func() bool {
	if reserveMiB <= 0 {
		return nil
	}
	var failing atomic.Bool
	var pressured atomic.Bool
	return func() bool {
		available, detail, err := memoryAvailable(uint64(reserveMiB))
		if err != nil {
			pressured.Store(false)
			if !failing.Swap(true) && onError != nil {
				onError(err)
			}
			return true
		}
		failing.Store(false)
		if !available {
			if !pressured.Swap(true) && onPressure != nil {
				onPressure(detail)
			}
			return false
		}
		pressured.Store(false)
		return true
	}
}

// DefaultSessionLimit 每 2 GiB 物理内存一个会话，限制在 [4, 12]；读不到总量时取 4。
func DefaultSessionLimit() int {
	total, err := totalMemory()
	if err != nil || total == 0 {
		return minDefaultSessions
	}
	return min(max(int(total>>31), minDefaultSessions), maxDefaultSessions)
}

func enoughMemory(total, available, reserveMiB uint64) (bool, error) {
	if total == 0 || available > total {
		return false, errors.New("invalid host memory snapshot")
	}
	return available>>20 >= reserveMiB, nil
}

func windowsEnoughMemory(totalPhys, availPhys, totalPageFile, availPageFile, reserveMiB uint64) (bool, error) {
	if totalPhys == 0 || availPhys > totalPhys || totalPageFile == 0 || availPageFile > totalPageFile {
		return false, errors.New("invalid host memory snapshot")
	}
	commitReserveMiB := min(reserveMiB, windowsMaxCommitReserveMiB)
	return availPhys>>20 >= reserveMiB && availPageFile>>20 >= commitReserveMiB, nil
}
