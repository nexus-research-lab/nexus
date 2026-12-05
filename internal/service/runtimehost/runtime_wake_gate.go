// INPUT: idle drain 识别到 runtime 自行开启 turn 的会话键，以及准备启动普通 round 的请求。
// OUTPUT: 自唤醒交接期间的会话闸门；普通输入在交接完成前等待，随后按“已有运行 round”路由到队列或引导。
// POS: DM/Room 共用的自唤醒交接互斥边界；只保护 drain 识别 → 自唤醒 round 登记这一窗口，不承载 round 生命周期。
package runtimehost

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"sync"

	sdkprotocol "github.com/nexus-research-lab/nexus-agent-sdk-bridge/protocol"
	messagepkg "github.com/nexus-research-lab/nexus/internal/message"
)

// ErrRuntimeWakeHandoffPending 表示普通 round 撞上了正在交接的自唤醒 turn；调用方应等待后从路由阶段重试。
var ErrRuntimeWakeHandoffPending = errors.New("runtime 自唤醒 turn 正在交接")

// ErrRuntimeWakeLost 表示交接期间 runtime 进程已被替换，原 turn 无从接续。
var ErrRuntimeWakeLost = errors.New("runtime 进程已切换，自唤醒 turn 无法接续")

// RuntimeWakeOutboundOptions 构造自唤醒 round 的统一出站选项。
func RuntimeWakeOutboundOptions(trigger messagepkg.RuntimeWakeTrigger, hiddenFromUser bool) sdkprotocol.OutboundMessageOptions {
	return sdkprotocol.OutboundMessageOptions{
		Purpose:        messagepkg.RuntimeWakePurpose,
		Synthetic:      true,
		Metadata:       trigger.Metadata(),
		HiddenFromUser: hiddenFromUser,
	}
}

// RunRuntimeWakeHandoff 执行自唤醒交接并在失败时按进程切换或回退 drain 分类处理；始终释放闸门。
func RunRuntimeWakeHandoff(
	ctx context.Context,
	release func(),
	run func(context.Context) error,
	onFallback func(),
	logger *slog.Logger,
	prefix string,
) {
	defer release()
	err := run(ctx)
	if err == nil {
		return
	}
	if errors.Is(err, ErrRuntimeWakeLost) {
		logger.Info(prefix + "runtime 自唤醒交接时进程已切换，放弃接续")
		return
	}
	logger.Warn(prefix+"runtime 自唤醒 round 启动失败，回退 idle drain", "err", err)
	if onFallback != nil {
		onFallback()
	}
}

// KeyedLock 按字符串键提供引用计数互斥锁；零值可用，等待者归零后自动回收条目。
type KeyedLock struct {
	mu      sync.Mutex
	entries map[string]*keyedLockEntry
}

type keyedLockEntry struct {
	token chan struct{}
	refs  int
}

// Lock 阻塞获取 key 的互斥锁，返回幂等的释放函数。
func (l *KeyedLock) Lock(key string) func() {
	unlock, _ := l.LockContext(context.Background(), key)
	return unlock
}

// LockContext 获取 key 的互斥锁，ctx 取消时放弃等待并返回 ctx.Err()。
func (l *KeyedLock) LockContext(ctx context.Context, key string) (func(), error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	entry := l.join(key)
	select {
	case <-ctx.Done():
		l.leave(key, entry)
		return nil, ctx.Err()
	case <-entry.token:
	}
	var once sync.Once
	return func() {
		once.Do(func() {
			entry.token <- struct{}{}
			l.leave(key, entry)
		})
	}, nil
}

func (l *KeyedLock) join(key string) *keyedLockEntry {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.entries == nil {
		l.entries = make(map[string]*keyedLockEntry)
	}
	entry := l.entries[key]
	if entry == nil {
		entry = &keyedLockEntry{token: make(chan struct{}, 1)}
		entry.token <- struct{}{}
		l.entries[key] = entry
	}
	entry.refs++
	return entry
}

func (l *KeyedLock) leave(key string, entry *keyedLockEntry) {
	l.mu.Lock()
	defer l.mu.Unlock()
	entry.refs--
	if entry.refs == 0 && l.entries[key] == entry {
		delete(l.entries, key)
	}
}

// RuntimeWakeGates 以会话键登记正在交接的自唤醒 turn；零值可用。
type RuntimeWakeGates struct {
	mu      sync.Mutex
	pending map[string]chan struct{}
}

// Begin 在 drain 识别到自唤醒时同步登记；返回的 release 幂等，交接成功或失败都必须调用。
func (g *RuntimeWakeGates) Begin(key string) func() {
	key = strings.TrimSpace(key)
	if g == nil || key == "" {
		return func() {}
	}
	done := make(chan struct{})
	g.mu.Lock()
	if g.pending == nil {
		g.pending = make(map[string]chan struct{})
	}
	g.pending[key] = done
	g.mu.Unlock()
	var once sync.Once
	return func() {
		once.Do(func() {
			g.mu.Lock()
			if g.pending[key] == done {
				delete(g.pending, key)
			}
			g.mu.Unlock()
			close(done)
		})
	}
}

// Pending 返回 key 当前交接的完成信号；没有交接时为 nil。
func (g *RuntimeWakeGates) Pending(key string) <-chan struct{} {
	if g == nil {
		return nil
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	if done, ok := g.pending[strings.TrimSpace(key)]; ok {
		return done
	}
	return nil
}

// Wait 阻塞到 key 的交接结束；返回是否真的等待过。
func (g *RuntimeWakeGates) Wait(ctx context.Context, key string) (bool, error) {
	done := g.Pending(key)
	if done == nil {
		return false, nil
	}
	select {
	case <-done:
		return true, nil
	case <-ctx.Done():
		return true, ctx.Err()
	}
}
