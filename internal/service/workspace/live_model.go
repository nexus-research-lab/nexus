// INPUT: workspace watcher/API 写入阶段与可选正文快照。
// OUTPUT: 带文件事件版本和稳定正文 revision 的实时事件。
// POS: workspace live 线协议模型；revision 只在完整正文可证明时输出。
package workspace

import (
	"crypto/rand"
	"encoding/hex"
	"io"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/infra/confinedfs"
)

const (
	// LiveEventFileWriteStart 表示文件开始写入。
	LiveEventFileWriteStart = "file_write_start"
	// LiveEventFileWriteDelta 表示文件写入中的增量快照。
	LiveEventFileWriteDelta = "file_write_delta"
	// LiveEventFileWriteEnd 表示文件写入完成。
	LiveEventFileWriteEnd = "file_write_end"
	// LiveEventFileDeleted 表示文件已删除。
	LiveEventFileDeleted = "file_deleted"
	// LiveEventDirChanged 表示目录结构发生变化，供前端按父目录增量失效。
	LiveEventDirChanged = "dir_changed"

	// LiveSourceAgent 表示来自 Agent 运行时的文件变更。
	LiveSourceAgent = "agent"
	// LiveSourceAPI 表示来自 REST/CLI 的文件变更。
	LiveSourceAPI = "api"
	// LiveSourceSystem 表示系统级文件变更。
	LiveSourceSystem = "system"
	// LiveSourceUnknown 表示未知来源的文件变更。
	LiveSourceUnknown = "unknown"
)

// DiffStats 表示一次文件写入的摘要。
type DiffStats struct {
	Additions    int `json:"additions"`
	Deletions    int `json:"deletions"`
	ChangedLines int `json:"changed_lines"`
}

// LiveEvent 表示发送给前端的 workspace 实时事件。
type LiveEvent struct {
	Type            string     `json:"type"`
	AgentID         string     `json:"agent_id"`
	Path            string     `json:"path"`
	Version         int        `json:"version"`
	Source          string     `json:"source"`
	SessionKey      *string    `json:"session_key,omitempty"`
	ToolUseID       *string    `json:"tool_use_id,omitempty"`
	ContentSnapshot *string    `json:"content_snapshot,omitempty"`
	ContentRevision string     `json:"content_revision,omitempty"`
	AppendedText    *string    `json:"appended_text,omitempty"`
	DiffStats       *DiffStats `json:"diff_stats,omitempty"`
	Timestamp       string     `json:"timestamp"`
}

// LiveListener 表示 workspace 实时事件回调。
type LiveListener func(LiveEvent)

func buildDiffStats(before *string, after *string) *DiffStats {
	if before == nil && after == nil {
		return nil
	}
	diff := liveLineDiff{
		before:      before,
		after:       after,
		beforeLines: splitLiveLines(before),
		afterLines:  splitLiveLines(after),
	}
	return diff.stats()
}

type liveLineDiff struct {
	before      *string
	after       *string
	beforeLines []string
	afterLines  []string
}

func (d liveLineDiff) stats() *DiffStats {
	if len(d.beforeLines) == 0 && len(d.afterLines) == 0 {
		return nil
	}
	prefix := commonLinePrefix(d.beforeLines, d.afterLines)
	suffix := commonLineSuffix(d.beforeLines, d.afterLines, prefix)
	additions := max(0, len(d.afterLines)-prefix-suffix)
	deletions := max(0, len(d.beforeLines)-prefix-suffix)
	additions, deletions = d.fullChangeFallback(additions, deletions)
	if additions == 0 && deletions == 0 {
		return nil
	}
	return &DiffStats{
		Additions:    additions,
		Deletions:    deletions,
		ChangedLines: additions + deletions,
	}
}

func commonLinePrefix(before []string, after []string) int {
	length := 0
	for length < len(before) && length < len(after) && before[length] == after[length] {
		length++
	}
	return length
}

func commonLineSuffix(before []string, after []string, prefix int) int {
	length := 0
	for length < len(before)-prefix && length < len(after)-prefix &&
		before[len(before)-1-length] == after[len(after)-1-length] {
		length++
	}
	return length
}

func (d liveLineDiff) fullChangeFallback(additions int, deletions int) (int, int) {
	if additions != 0 || deletions != 0 || d.before == nil || d.after == nil || *d.before == *d.after {
		return additions, deletions
	}
	return len(d.afterLines), len(d.beforeLines)
}

func splitLiveLines(content *string) []string {
	if content == nil || *content == "" {
		return nil
	}
	return strings.Split(*content, "\n")
}

func (m *liveManager) snapshotListenersLocked(agentID string) []LiveListener {
	entries := m.listeners[agentID]
	if len(entries) == 0 {
		return nil
	}
	result := make([]LiveListener, 0, len(entries))
	for _, listener := range entries {
		if listener != nil {
			result = append(result, listener)
		}
	}
	return result
}

func (m *liveManager) dispatchListeners(listeners []LiveListener, event LiveEvent) {
	for _, listener := range listeners {
		if listener == nil {
			continue
		}
		listener(cloneLiveEvent(event, nil))
	}
}

func normalizeLivePath(relativePath string) string {
	normalized := filepath.ToSlash(strings.TrimSpace(relativePath))
	normalized = strings.TrimPrefix(normalized, "./")
	normalized = strings.TrimPrefix(normalized, "/")
	return normalized
}

func relativeLivePath(root string, absolutePath string) (string, bool) {
	relativePath, err := filepath.Rel(filepath.Clean(root), filepath.Clean(absolutePath))
	if err != nil {
		return "", false
	}
	normalized := normalizeLivePath(relativePath)
	if normalized == "" || normalized == "." {
		return "", false
	}
	return normalized, true
}

func readWorkspaceSnapshot(
	root *confinedfs.Root,
	relativePath string,
	size int64,
) *string {
	if size > liveMaxSnapshotBytes {
		return nil
	}
	relativePath = normalizeLivePath(relativePath)
	if root == nil || relativePath == "" || relativePath == "." {
		return nil
	}
	parent, err := root.OpenRootNoSymlink(path.Dir(relativePath))
	if err != nil {
		return nil
	}
	defer parent.Close()
	file, err := parent.OpenFileNoSymlink(path.Base(relativePath), os.O_RDONLY, 0)
	if err != nil {
		return nil
	}
	defer file.Close()
	content, err := io.ReadAll(io.LimitReader(file, liveMaxSnapshotBytes+1))
	if err != nil {
		return nil
	}
	if len(content) > liveMaxSnapshotBytes {
		return nil
	}
	text := string(content)
	return &text
}

func lstatWorkspacePath(root *confinedfs.Root, relativePath string) (os.FileInfo, error) {
	relativePath = normalizeLivePath(relativePath)
	if relativePath == "" || relativePath == "." {
		return root.Lstat(".")
	}
	parent, err := root.OpenRootNoSymlink(path.Dir(relativePath))
	if err != nil {
		return nil, err
	}
	defer parent.Close()
	return parent.Lstat(path.Base(relativePath))
}

func stringPointer(value string) *string {
	normalized := value
	return &normalized
}

func cloneStringPointer(value *string) *string {
	if value == nil {
		return nil
	}
	cloned := *value
	return &cloned
}

func cloneLiveEvent(event LiveEvent, mutate func(*LiveEvent)) LiveEvent {
	cloned := event
	cloned.SessionKey = cloneStringPointer(event.SessionKey)
	cloned.ToolUseID = cloneStringPointer(event.ToolUseID)
	cloned.ContentSnapshot = cloneStringPointer(event.ContentSnapshot)
	cloned.AppendedText = cloneStringPointer(event.AppendedText)
	if event.DiffStats != nil {
		diff := *event.DiffStats
		cloned.DiffStats = &diff
	}
	if mutate != nil {
		mutate(&cloned)
	}
	return cloned
}

func newLiveToken() string {
	buffer := make([]byte, 8)
	if _, err := rand.Read(buffer); err != nil {
		return time.Now().UTC().Format("20060102150405.000000000")
	}
	return hex.EncodeToString(buffer)
}
