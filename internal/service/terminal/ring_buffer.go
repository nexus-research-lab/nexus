// INPUT: PTY stdout/stderr 原始字节流。
// OUTPUT: 固定容量（256 KiB）的线程安全环形缓冲，支持按顺序读取最近输出快照。
// POS: 终端折叠恢复与 WS 重连回放的唯一输出缓冲，防止长跑构建日志撑爆内存。
package terminal

import "sync"

const defaultRingBufferCapacity = 256 * 1024

type ringBuffer struct {
	mu   sync.Mutex
	buf  []byte
	head int
	size int
}

func newRingBuffer(capacity int) *ringBuffer {
	if capacity <= 0 {
		capacity = defaultRingBufferCapacity
	}
	return &ringBuffer{
		buf: make([]byte, capacity),
	}
}

func (r *ringBuffer) Write(data []byte) {
	if len(data) == 0 {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()

	capLen := len(r.buf)
	if len(data) >= capLen {
		copy(r.buf, data[len(data)-capLen:])
		r.head = 0
		r.size = capLen
		return
	}

	writePos := (r.head + r.size) % capLen
	first := min(len(data), capLen-writePos)
	copy(r.buf[writePos:], data[:first])
	if remaining := len(data) - first; remaining > 0 {
		copy(r.buf[0:], data[first:])
	}

	if r.size+len(data) > capLen {
		overflow := r.size + len(data) - capLen
		r.head = (r.head + overflow) % capLen
		r.size = capLen
	} else {
		r.size += len(data)
	}
}

func (r *ringBuffer) Snapshot() []byte {
	r.mu.Lock()
	defer r.mu.Unlock()

	if r.size == 0 {
		return nil
	}
	out := make([]byte, r.size)
	first := min(r.size, len(r.buf)-r.head)
	copy(out, r.buf[r.head:r.head+first])
	if remaining := r.size - first; remaining > 0 {
		copy(out[first:], r.buf[:remaining])
	}
	return out
}
