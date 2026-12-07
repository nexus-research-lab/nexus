// INPUT: owner 受限根、nxs transcript 目录、记忆根与后台整理需要排除的会话 transcript。
// OUTPUT: 只含本次整理输入的隔离目录（按 size + mtime 同步、清理过期文件）与宿主侧预检所需的完成时间、新输入计数。
// POS: AutoDream 输入目录的唯一文件边界；Agent 个人整理与 Project 整理共用，全部读写经 confinedfs。
package workspace

import (
	"bytes"
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/infra/appfs"
	"github.com/nexus-research-lab/nexus/internal/infra/confinedfs"
)

// dreamCompletionMarker 是 nxs 在记忆根下记录最近一次整理完成时间的文件（memory/.consolidated-at）。
var dreamCompletionMarker = filepath.Join("memory", ".consolidated-at")

// TranscriptSessionDataRelDir 返回 Agent workspace 的 nxs 会话目录相对 owner 数据根的位置（runtime/projects/<name>）。
func TranscriptSessionDataRelDir(workspacePath string) string {
	return filepath.Join("runtime", "projects", TranscriptProjectDirectoryName(workspacePath))
}

// DreamConsolidatedAt 读取记忆根（相对 root）最近一次整理完成时间；尚未整理过时返回零值。
func DreamConsolidatedAt(root *confinedfs.Root, memoryRootRel string) (time.Time, error) {
	info, err := root.Lstat(filepath.Join(memoryRootRel, dreamCompletionMarker))
	if errors.Is(err, fs.ErrNotExist) {
		return time.Time{}, nil
	}
	if err != nil {
		return time.Time{}, err
	}
	if !info.Mode().IsRegular() {
		return time.Time{}, errors.New("auto dream completion marker is not a regular file")
	}
	return info.ModTime(), nil
}

// SyncDreamTranscript 仅在源文件存在且大小或修改时间变化时流式同步，无变化时保持目标 mtime 稳定。
// 返回目标是否在本次输入集合里（源缺失或为空时为 false）。
func SyncDreamTranscript(
	ownerRoot *confinedfs.Root,
	srcRel string,
	dstRoot *confinedfs.Root,
	dstName string,
	perm os.FileMode,
) (bool, error) {
	srcInfo, err := ownerRoot.Lstat(srcRel)
	if errors.Is(err, fs.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if !srcInfo.Mode().IsRegular() || srcInfo.Size() == 0 {
		return false, nil
	}
	if dstInfo, dstErr := dstRoot.Lstat(dstName); dstErr == nil &&
		dstInfo.Mode().IsRegular() &&
		dstInfo.Size() == srcInfo.Size() &&
		!srcInfo.ModTime().After(dstInfo.ModTime()) {
		return true, nil
	}
	srcFile, err := ownerRoot.OpenFileNoSymlink(srcRel, os.O_RDONLY, 0)
	if errors.Is(err, fs.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	defer srcFile.Close()
	if err = dstRoot.WriteFileAtomicFrom(dstName, srcFile, perm); err != nil {
		return false, err
	}
	return true, nil
}

// SyncDreamBytes 仅在正文变化时重写，保持文件 mtime 在无变化时稳定。
func SyncDreamBytes(root *confinedfs.Root, name string, payload []byte, perm os.FileMode) error {
	if existing, err := root.ReadFile(name); err == nil && bytes.Equal(existing, payload) {
		return nil
	}
	return root.WriteFileAtomic(name, payload, perm)
}

// PruneDreamInputs 删除输入目录里不属于本次集合的 .jsonl，避免 nxs 读到过期或越界的会话。
func PruneDreamInputs(root *confinedfs.Root, expected map[string]struct{}) error {
	entries, err := fs.ReadDir(root.FS(), ".")
	if err != nil {
		return err
	}
	for _, entry := range entries {
		name := entry.Name()
		if !strings.HasSuffix(name, ".jsonl") {
			continue
		}
		if _, keep := expected[name]; keep {
			continue
		}
		if removeErr := root.Remove(name); removeErr != nil && !errors.Is(removeErr, fs.ErrNotExist) {
			return removeErr
		}
	}
	return nil
}

// CountDreamInputsSince 统计输入目录里修改时间晚于 since 的会话文件数，口径与 nxs 的会话门槛一致。
func CountDreamInputsSince(root *confinedfs.Root, since time.Time) (int, error) {
	entries, err := fs.ReadDir(root.FS(), ".")
	if err != nil {
		return 0, err
	}
	count := 0
	for _, entry := range entries {
		name := entry.Name()
		if !strings.HasSuffix(name, ".jsonl") || auxiliaryDreamTranscript(strings.TrimSuffix(name, ".jsonl")) {
			continue
		}
		info, infoErr := root.Lstat(name)
		if errors.Is(infoErr, fs.ErrNotExist) {
			continue
		}
		if infoErr != nil {
			return 0, infoErr
		}
		if info.Mode().IsRegular() && info.ModTime().UnixMilli() > since.UnixMilli() {
			count++
		}
	}
	return count, nil
}

// AgentDreamInputs 是 Agent 个人整理的隔离输入目录与宿主预检数据。
type AgentDreamInputs struct {
	// Dir 是输入目录的绝对路径，作为一次性 nxs 整理的会话目录。
	Dir string
	// ConsolidatedAt 是 Agent 记忆最近一次整理完成时间；零值表示尚未整理过。
	ConsolidatedAt time.Time
	// Pending 是上次整理后有变化、且不属于排除集合的会话数。
	Pending int
}

// StageAgentDreamInputs 为 Agent 个人整理准备隔离输入目录 stagingRel（相对 owner 数据根）：
// 只放 Agent transcript 目录里上次整理后有变化、且不在 exclude 里的会话（项目协调者与项目线程的
// transcript 也落在主智能体目录，必须排除，项目内容不能进入个人记忆）；其余 .jsonl 一律清理。
func StageAgentDreamInputs(
	ctx context.Context,
	ownerUserID string,
	workspacePath string,
	stagingRel string,
	exclude map[string]struct{},
) (AgentDreamInputs, error) {
	if err := ctx.Err(); err != nil {
		return AgentDreamInputs{}, err
	}
	ownerUserID = strings.TrimSpace(ownerUserID)
	if ownerUserID == "" || strings.TrimSpace(workspacePath) == "" || strings.TrimSpace(stagingRel) == "" {
		return AgentDreamInputs{}, errors.New("agent dream inputs require owner, workspace and staging dir")
	}
	// Agent 记忆根就是 workspace（MEMORY.md 与 memory/），完成标记从 workspace 受限根读取。
	workspaceRoot, err := confinedfs.Open(filepath.Clean(workspacePath))
	if err != nil {
		return AgentDreamInputs{}, err
	}
	consolidatedAt, err := DreamConsolidatedAt(workspaceRoot, ".")
	workspaceRoot.Close()
	if err != nil {
		return AgentDreamInputs{}, err
	}
	ownerDataRoot := appfs.UserDataRoot(ownerUserID)
	ownerRoot, err := confinedfs.Open(ownerDataRoot)
	if err != nil {
		return AgentDreamInputs{}, err
	}
	defer ownerRoot.Close()
	dirMode := appfs.RuntimeCollaborativeDirectoryMode(0o700)
	fileMode := appfs.RuntimeCollaborativeFileMode(0o600)
	stagingRoot, err := ownerRoot.OpenOrCreateRootNoSymlink(stagingRel, dirMode)
	if err != nil {
		return AgentDreamInputs{}, err
	}
	defer stagingRoot.Close()

	sourceRel := TranscriptSessionDataRelDir(workspacePath)
	expected := map[string]struct{}{}
	entries, err := fs.ReadDir(ownerRoot.FS(), filepath.ToSlash(sourceRel))
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return AgentDreamInputs{}, err
	}
	for _, entry := range entries {
		if err = ctx.Err(); err != nil {
			return AgentDreamInputs{}, err
		}
		name := entry.Name()
		sessionID := strings.TrimSuffix(name, ".jsonl")
		if !entry.Type().IsRegular() || !strings.HasSuffix(name, ".jsonl") || sessionID == "" ||
			auxiliaryDreamTranscript(sessionID) {
			continue
		}
		if _, skip := exclude[sessionID]; skip {
			continue
		}
		srcRel := filepath.Join(sourceRel, name)
		info, infoErr := ownerRoot.Lstat(srcRel)
		if errors.Is(infoErr, fs.ErrNotExist) {
			continue
		}
		if infoErr != nil {
			return AgentDreamInputs{}, infoErr
		}
		// 只有上次整理后变化过的会话才是本次输入；其余会话已经整理过，不必复制。
		if info.ModTime().UnixMilli() <= consolidatedAt.UnixMilli() {
			continue
		}
		staged, syncErr := SyncDreamTranscript(ownerRoot, srcRel, stagingRoot, name, fileMode)
		if syncErr != nil {
			return AgentDreamInputs{}, syncErr
		}
		if staged {
			expected[name] = struct{}{}
		}
	}
	if err = PruneDreamInputs(stagingRoot, expected); err != nil {
		return AgentDreamInputs{}, err
	}
	pending, err := CountDreamInputsSince(stagingRoot, consolidatedAt)
	if err != nil {
		return AgentDreamInputs{}, err
	}
	return AgentDreamInputs{
		Dir:            filepath.Join(ownerDataRoot, stagingRel),
		ConsolidatedAt: consolidatedAt,
		Pending:        pending,
	}, nil
}

// auxiliaryDreamTranscript 与 nxs 口径一致：子 agent 与旧版会话摘要 fork 不是用户会话，不计入也不作为输入。
func auxiliaryDreamTranscript(sessionID string) bool {
	return strings.HasPrefix(sessionID, "agent-") || strings.HasPrefix(sessionID, "session-memory-")
}
