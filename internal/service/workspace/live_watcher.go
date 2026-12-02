// INPUT: workspace 根目录、受限 Root 句柄与 fsnotify 文件系统事件。
// OUTPUT: 非阻塞按需建监听、有界目录数、200ms 节流增量事件与目录变更通知。
// POS: workspace 实时监听器核心；禁止在订阅建连时同步全仓扫描或将整仓正文读入内存。
package workspace

import (
	"context"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/fsnotify/fsnotify"
	"github.com/nexus-research-lab/nexus/internal/infra/confinedfs"
)

type liveFSEventKind uint8

const (
	liveFSEventIgnored liveFSEventKind = iota
	liveFSEventDirectoryCreated
	liveFSEventDeleted
	liveFSEventWritten
)

type resolvedLiveFSEvent struct {
	state        *agentWatcher
	name         string
	relativePath string
	kind         liveFSEventKind
	content      *string
	// created 表示 fsnotify 报告了 Create：写入前文件不存在，写前基线可确定为空。
	created bool
}

func (m *liveManager) startWatcherLocked(
	agentID string,
	workspacePath string,
	workspaceRoot *confinedfs.Root,
) (*agentWatcher, error) {
	watcher, err := fsnotify.NewWatcher()
	if err != nil {
		workspaceRoot.Close()
		return nil, err
	}
	root := filepath.Clean(strings.TrimSpace(workspacePath))

	state := &agentWatcher{
		AgentID:      agentID,
		Root:         root,
		RootFS:       workspaceRoot,
		Watcher:      watcher,
		WatchedDirs:  make(map[string]struct{}),
		Snapshots:    make(map[string]*string),
		Versions:     make(map[string]int),
		ActiveWrites: make(map[string]*activeWriteState),
		IgnoredUntil: make(map[string]time.Time),
	}
	// 订阅建连阶段只同步挂载根目录（以及 memory 目录若存在），
	// 不再持有全局锁遍历全仓或将全仓文件读入内存。
	if err = m.watchRootSyncLocked(state); err != nil {
		_ = watcher.Close()
		_ = workspaceRoot.Close()
		return nil, err
	}

	ctx, cancel := context.WithCancel(context.Background())
	state.Ctx = ctx
	state.Cancel = cancel
	m.watchers[agentID] = state
	go m.runWatcher(ctx, agentID)
	go m.attachSubdirWatchersAsync(ctx, agentID, state, root)
	return state, nil
}

// UnwatchSubtree 在目录重命名或删除前解除该目录及其子目录的 fsnotify 监听。
// Windows 上 fsnotify 持有每个已监听目录的句柄，不提前释放会导致 Rename/RemoveAll 返回占用错误。
func (m *liveManager) UnwatchSubtree(agentID string, relativePath string) {
	normalizedAgentID := strings.TrimSpace(agentID)
	normalizedPath := normalizeLivePath(relativePath)
	if normalizedAgentID == "" || normalizedPath == "" || normalizedPath == "." {
		return
	}
	prefix := normalizedPath + "/"

	m.mu.Lock()
	state := m.watchers[normalizedAgentID]
	if state == nil || state.Watcher == nil {
		m.mu.Unlock()
		return
	}
	watcher := state.Watcher
	var toRemove []string
	for dir := range state.WatchedDirs {
		if dir == "." {
			continue
		}
		if dir == normalizedPath || strings.HasPrefix(dir, prefix) {
			delete(state.WatchedDirs, dir)
			toRemove = append(toRemove, filepath.Join(state.Root, filepath.FromSlash(dir)))
		}
	}
	m.mu.Unlock()

	// 先卸载更深层的子目录句柄，再卸载父目录。
	slices.SortFunc(toRemove, func(left, right string) int {
		return len(right) - len(left)
	})
	for _, absPath := range toRemove {
		_ = watcher.Remove(absPath)
	}
}

// RewatchSubtree 在目录重命名完成（或操作失败回滚）后重新挂入该目录树的实时监听。
func (m *liveManager) RewatchSubtree(agentID string, relativePath string) {
	normalizedAgentID := strings.TrimSpace(agentID)
	normalizedPath := normalizeLivePath(relativePath)
	if normalizedAgentID == "" || normalizedPath == "" || normalizedPath == "." {
		return
	}

	m.mu.Lock()
	state := m.watchers[normalizedAgentID]
	if state == nil || state.Ctx == nil || state.Ctx.Err() != nil {
		m.mu.Unlock()
		return
	}
	ctx := state.Ctx
	targetDir := filepath.Join(state.Root, filepath.FromSlash(normalizedPath))
	m.mu.Unlock()

	go m.attachSubdirWatchersAsync(ctx, normalizedAgentID, state, targetDir)
}

// watchRootSyncLocked 仅同步挂载根目录与 memory 子目录（若存在），确保建连即刻可用。
func (m *liveManager) watchRootSyncLocked(state *agentWatcher) error {
	confinedRoot, err := state.RootFS.OpenRootNoSymlink(".")
	if err != nil {
		return err
	}
	defer confinedRoot.Close()

	if err = addPinnedWorkspaceWatch(state, confinedRoot, ".", state.Root); err != nil {
		return err
	}
	state.WatchedDirs["."] = struct{}{}

	// memory 目录由记忆面板依赖实时同步；若存在且可读则同步挂入监听。
	if info, statErr := lstatWorkspacePath(confinedRoot, "memory"); statErr == nil &&
		info != nil && info.IsDir() && info.Mode()&os.ModeSymlink == 0 {
		memoryPath := filepath.Join(state.Root, "memory")
		if watchErr := addPinnedWorkspaceWatch(state, confinedRoot, "memory", memoryPath); watchErr == nil {
			state.WatchedDirs["memory"] = struct{}{}
		}
	}
	return nil
}

// attachSubdirWatchersAsync 在全局锁外渐进式挂载子目录监听，受目录上限与取消上下文约束。
func (m *liveManager) attachSubdirWatchersAsync(
	ctx context.Context,
	agentID string,
	state *agentWatcher,
	startDir string,
) {
	relativeRoot := "."
	if filepath.Clean(startDir) != filepath.Clean(state.Root) {
		var ok bool
		relativeRoot, ok = relativeLivePath(state.Root, startDir)
		if !ok {
			return
		}
	}
	confinedRoot, err := state.RootFS.OpenRootNoSymlink(filepath.ToSlash(relativeRoot))
	if err != nil {
		return
	}
	defer confinedRoot.Close()

	_ = confinedRoot.Walk(".", func(relativePath string, entry fs.DirEntry, walkErr error) error {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if walkErr != nil {
			return handleWorkspaceWalkError(relativePath, entry, walkErr)
		}
		if entry == nil {
			return nil
		}
		normalizedPath := normalizeLivePath(relativePath)
		if normalizedPath == "" {
			normalizedPath = "."
		}
		fullRelPath := normalizedPath
		if relativeRoot != "." {
			if normalizedPath == "." {
				fullRelPath = relativeRoot
			} else {
				fullRelPath = relativeRoot + "/" + normalizedPath
			}
		}
		if fullRelPath != "." && shouldSkipWorkspaceTraversal(fullRelPath) {
			if entry.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		info, infoErr := lstatWorkspacePath(confinedRoot, normalizedPath)
		if infoErr != nil {
			return handleWorkspaceWalkError(normalizedPath, entry, infoErr)
		}
		if info.Mode()&os.ModeSymlink != 0 || !info.IsDir() {
			if entry.IsDir() {
				return fs.SkipDir
			}
			return nil
		}

		m.mu.Lock()
		active := m.watchers[agentID] == state
		_, alreadyWatched := state.WatchedDirs[fullRelPath]
		atCap := len(state.WatchedDirs) >= liveMaxWatchedDirs
		m.mu.Unlock()
		if !active || atCap {
			return fs.SkipAll
		}
		if alreadyWatched {
			return nil
		}

		watchPath := startDir
		if normalizedPath != "." {
			watchPath = filepath.Join(startDir, filepath.FromSlash(normalizedPath))
		}
		if watchErr := addPinnedWorkspaceWatch(state, confinedRoot, normalizedPath, watchPath); watchErr != nil {
			return handleWorkspaceWalkError(normalizedPath, entry, watchErr)
		}

		m.mu.Lock()
		if m.watchers[agentID] == state {
			state.WatchedDirs[fullRelPath] = struct{}{}
		}
		m.mu.Unlock()
		return nil
	})
}

func (m *liveManager) runWatcher(ctx context.Context, agentID string) {
	var settleTimer *time.Timer
	var settle <-chan time.Time
	defer func() {
		if settleTimer != nil {
			settleTimer.Stop()
		}
	}()

	for {
		m.mu.Lock()
		state := m.watchers[agentID]
		m.mu.Unlock()
		if state == nil {
			return
		}

		select {
		case <-ctx.Done():
			return
		case event, ok := <-state.Watcher.Events:
			if !ok {
				return
			}
			if !m.handleFSEvent(ctx, agentID, event) || settle != nil {
				continue
			}
			if settleTimer == nil {
				settleTimer = time.NewTimer(liveQuietWindow)
			} else {
				settleTimer.Reset(liveQuietWindow)
			}
			settle = settleTimer.C
		case watchErr, ok := <-state.Watcher.Errors:
			if !ok {
				return
			}
			slog.Warn("workspace watcher 错误", "agent_id", agentID, "err", watchErr)
		case <-settle:
			settle = nil
			if delay := m.flushSettledWrites(agentID); delay > 0 {
				settleTimer.Reset(delay)
				settle = settleTimer.C
			}
		}
	}
}

func (m *liveManager) handleFSEvent(ctx context.Context, agentID string, event fsnotify.Event) bool {
	resolved, ok := m.resolveFSEvent(agentID, event)
	if !ok || resolved.kind == liveFSEventIgnored {
		return false
	}
	var newDirToWatch string
	m.mu.Lock()
	state := resolved.state
	if m.watchers[agentID] != state || m.ignoreLiveEventLocked(state, resolved.relativePath) {
		m.mu.Unlock()
		return false
	}
	events, dirToWatch := m.applyFSEventLocked(agentID, resolved)
	newDirToWatch = dirToWatch
	listeners := m.snapshotListenersLocked(agentID)
	m.mu.Unlock()

	if newDirToWatch != "" {
		go m.attachSubdirWatchersAsync(ctx, agentID, state, newDirToWatch)
	}
	for _, liveEvent := range events {
		m.dispatchListeners(listeners, liveEvent)
	}
	return resolved.kind == liveFSEventWritten
}

func (m *liveManager) resolveFSEvent(agentID string, event fsnotify.Event) (resolvedLiveFSEvent, bool) {
	m.mu.Lock()
	state := m.watchers[agentID]
	m.mu.Unlock()
	if state == nil {
		return resolvedLiveFSEvent{}, false
	}
	relativePath, ok := relativeLivePath(state.Root, event.Name)
	if !ok || shouldHideWorkspaceEntry(relativePath) {
		return resolvedLiveFSEvent{}, false
	}
	resolved := resolvedLiveFSEvent{state: state, name: event.Name, relativePath: relativePath}
	confinedRoot, rootErr := state.RootFS.OpenRootNoSymlink(".")
	if rootErr != nil {
		return resolvedLiveFSEvent{}, false
	}
	defer confinedRoot.Close()
	info, err := lstatWorkspacePath(confinedRoot, relativePath)
	switch {
	case err == nil && info != nil && info.IsDir() && event.Has(fsnotify.Create):
		resolved.kind = liveFSEventDirectoryCreated
	case event.Has(fsnotify.Remove) || event.Has(fsnotify.Rename) || os.IsNotExist(err):
		resolved.kind = liveFSEventDeleted
	case err != nil || info == nil || info.IsDir() ||
		info.Mode()&os.ModeSymlink != 0 || !info.Mode().IsRegular():
		resolved.kind = liveFSEventIgnored
	default:
		resolved.kind = liveFSEventWritten
		resolved.created = event.Has(fsnotify.Create)
		resolved.content = readWorkspaceSnapshot(state.RootFS, relativePath, info.Size())
	}
	return resolved, true
}

func (m *liveManager) ignoreLiveEventLocked(state *agentWatcher, relativePath string) bool {
	ignoreUntil, exists := state.IgnoredUntil[relativePath]
	if !exists {
		return false
	}
	if time.Now().UTC().Before(ignoreUntil) {
		return true
	}
	delete(state.IgnoredUntil, relativePath)
	return false
}

func (m *liveManager) applyFSEventLocked(agentID string, event resolvedLiveFSEvent) ([]LiveEvent, string) {
	switch event.kind {
	case liveFSEventDirectoryCreated:
		version := event.state.Versions[event.relativePath] + 1
		event.state.Versions[event.relativePath] = version
		return []LiveEvent{{
			Type:      LiveEventDirChanged,
			AgentID:   agentID,
			Path:      event.relativePath,
			Version:   version,
			Source:    LiveSourceAgent,
			Timestamp: time.Now().UTC().Format(time.RFC3339Nano),
		}}, event.name
	case liveFSEventDeleted:
		return []LiveEvent{deleteLiveFileLocked(agentID, event.state, event.relativePath)}, ""
	case liveFSEventWritten:
		return writeLiveFileLocked(agentID, event.state, event.relativePath, event.content, event.created), ""
	default:
		return nil, ""
	}
}

func addPinnedWorkspaceWatch(
	state *agentWatcher,
	root *confinedfs.Root,
	relativePath string,
	watchPath string,
) error {
	expected, err := lstatWorkspacePath(root, relativePath)
	if err != nil {
		return err
	}
	observed, err := os.Lstat(watchPath)
	if err != nil {
		return err
	}
	if observed.Mode()&os.ModeSymlink != 0 || !os.SameFile(expected, observed) {
		return confinedfs.ErrChanged
	}
	if err = state.Watcher.Add(watchPath); err != nil {
		return err
	}
	observed, err = os.Lstat(watchPath)
	if err != nil ||
		observed.Mode()&os.ModeSymlink != 0 ||
		!os.SameFile(expected, observed) {
		_ = state.Watcher.Remove(watchPath)
		if err != nil {
			return err
		}
		return confinedfs.ErrChanged
	}
	return nil
}

func deleteLiveFileLocked(agentID string, state *agentWatcher, relativePath string) LiveEvent {
	version := state.Versions[relativePath] + 1
	state.Versions[relativePath] = version
	delete(state.Snapshots, relativePath)
	delete(state.ActiveWrites, relativePath)
	// 目录被删除时其子目录监听一并失效，否则计数持续占用 liveMaxWatchedDirs 上限。
	delete(state.WatchedDirs, relativePath)
	prefix := relativePath + "/"
	for watched := range state.WatchedDirs {
		if strings.HasPrefix(watched, prefix) {
			delete(state.WatchedDirs, watched)
		}
	}
	return LiveEvent{
		Type:      LiveEventFileDeleted,
		AgentID:   agentID,
		Path:      relativePath,
		Version:   version,
		Source:    LiveSourceAgent,
		Timestamp: time.Now().UTC().Format(time.RFC3339Nano),
	}
}

func writeLiveFileLocked(
	agentID string,
	state *agentWatcher,
	relativePath string,
	content *string,
	created bool,
) []LiveEvent {
	now := time.Now().UTC()
	writeState := state.ActiveWrites[relativePath]
	if writeState != nil {
		writeState.LastChangeAt = now
		writeState.Current = cloneStringPointer(content)
		// 高频写入按 200ms 节流广播，避免 128 KiB 全文快照刷爆 WebSocket。
		if now.Sub(writeState.LastDeltaAt) < liveDeltaThrottleWindow {
			return nil
		}
		writeState.LastDeltaAt = now
		return []LiveEvent{liveWriteDeltaEvent(agentID, relativePath, writeState.Version, content, now)}
	}
	version := state.Versions[relativePath] + 1
	state.Versions[relativePath] = version
	// 监听器不再预读全仓正文，写前基线只有两种可信来源：本会话内已缓存的快照，或本次写入新建了文件。
	// 两者都没有时基线未知，写入结束不报告行数统计，避免把整份既有文件误报为新增。
	before, baselineKnown := state.Snapshots[relativePath]
	if !baselineKnown && created {
		empty := ""
		before, baselineKnown = &empty, true
	}
	state.ActiveWrites[relativePath] = &activeWriteState{
		BeforeContent: cloneStringPointer(before),
		BaselineKnown: baselineKnown,
		Current:       cloneStringPointer(content),
		LastChangeAt:  now,
		LastDeltaAt:   now,
		Version:       version,
	}
	return []LiveEvent{
		{
			Type:      LiveEventFileWriteStart,
			AgentID:   agentID,
			Path:      relativePath,
			Version:   version,
			Source:    LiveSourceAgent,
			Timestamp: now.Format(time.RFC3339Nano),
		},
		liveWriteDeltaEvent(agentID, relativePath, version, content, now),
	}
}

// storeBoundedLiveSnapshot 仅保留最近写入的有界快照集合，避免随文件数量无限增长内存。
func storeBoundedLiveSnapshot(state *agentWatcher, relativePath string, content *string) {
	if _, exists := state.Snapshots[relativePath]; !exists && len(state.Snapshots) >= liveMaxSnapshots {
		for key := range state.Snapshots {
			delete(state.Snapshots, key)
			break
		}
	}
	state.Snapshots[relativePath] = cloneStringPointer(content)
}

func liveWriteDeltaEvent(
	agentID string,
	relativePath string,
	version int,
	content *string,
	now time.Time,
) LiveEvent {
	return LiveEvent{
		Type:            LiveEventFileWriteDelta,
		AgentID:         agentID,
		Path:            relativePath,
		Version:         version,
		Source:          LiveSourceAgent,
		ContentSnapshot: cloneStringPointer(content),
		Timestamp:       now.Format(time.RFC3339Nano),
	}
}
