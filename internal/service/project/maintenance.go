// INPUT: 跨 owner 活跃项目清单、协调者 transcript ID、线程结果摘要与自动记忆整理结果。
// OUTPUT: 项目级记忆整理目标、隔离在 state/projects/<id>/dream/sessions/ 的输入目录与最近整理状态持久化。
// POS: 项目记忆整理的存储与文件边界；全部文件读写经 confinedfs 从 owner 数据根进入，不触碰个人记忆与其他项目。
package project

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/infra/appfs"
	"github.com/nexus-research-lab/nexus/internal/infra/confinedfs"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	workspacesvc "github.com/nexus-research-lab/nexus/internal/service/workspace"
	workspacestore "github.com/nexus-research-lab/nexus/internal/storage/workspace"
)

const (
	stateDreamDir         = "dream"
	stateDreamSessionsDir = "sessions"
	stateDreamStatusFile  = "last_run.json"
)

// MaintenanceProject 是后台自动记忆整理所需的项目只读快照。
type MaintenanceProject struct {
	ProjectID      string
	OwnerUserID    string
	Name           string
	WorkDir        string
	Status         protocol.ProjectStatus
	ConversationID string
	MemoryDir      string
}

// ThreadDreamSummary 是线程交回的结果摘要，写入项目隔离的 dream 输入目录。
type ThreadDreamSummary struct {
	ThreadID  string
	Title     string
	State     protocol.ThreadState
	Task      string
	LastReply string
	UpdatedAt time.Time
}

// ListProjectsForMemoryMaintenance 返回全部处于 active 状态的项目，暂停与归档项目不参与整理。
func (s *Service) ListProjectsForMemoryMaintenance(ctx context.Context) ([]MaintenanceProject, error) {
	if s == nil || s.repo == nil {
		return nil, nil
	}
	items, err := s.repo.ListAllActiveForMaintenance(ctx)
	if err != nil {
		return nil, err
	}
	result := make([]MaintenanceProject, 0, len(items))
	for _, item := range items {
		if item.Status != protocol.ProjectStatusActive {
			continue
		}
		memoryDir := filepath.Join(appfs.UserDataRoot(item.OwnerUserID), stateRelative(item.ProjectID, stateMemoryDir))
		result = append(result, MaintenanceProject{
			ProjectID:      item.ProjectID,
			OwnerUserID:    item.OwnerUserID,
			Name:           item.Name,
			WorkDir:        item.WorkDir,
			Status:         item.Status,
			ConversationID: item.ConversationID,
			MemoryDir:      memoryDir,
		})
	}
	return result, nil
}

// PrepareDreamSessionsDir 在项目状态目录下准备仅包含本项目输入的隔离 transcript 目录：
// 1. 仅复制本项目协调者会话的 transcript（按 size + mtime 跳过未变更文件，保持 mtime 稳定）；
// 2. 将本项目线程交回的结果摘要写入 thread-<id>.jsonl（正文不变时不重写）；
// 3. 清理不属于当前集合的过期 .jsonl 文件，确保 nxs AutoDream 不会读到其他项目或个人会话。
func (s *Service) PrepareDreamSessionsDir(
	ctx context.Context,
	ownerUserID string,
	projectID string,
	mainAgentWorkspace string,
	coordinatorSessionIDs []string,
	threads []ThreadDreamSummary,
) (string, int, error) {
	if err := ctx.Err(); err != nil {
		return "", 0, err
	}
	if ownerUserID == "" || projectID == "" {
		return "", 0, ErrInvalidInput
	}
	ownerRoot, err := openOwnerRoot(ownerUserID)
	if err != nil {
		return "", 0, err
	}
	defer ownerRoot.Close()

	// 项目已被删除时不重新建出其状态目录。
	if _, err = ownerRoot.Stat(stateRelative(projectID)); err != nil {
		return "", 0, err
	}
	dirMode := appfs.RuntimeCollaborativeDirectoryMode(0o700)
	fileMode := appfs.RuntimeCollaborativeFileMode(0o600)
	// 确保记忆目录存在，避免新项目首次整理前缺目录。
	if err = ownerRoot.MkdirAll(stateRelative(projectID, stateMemoryDir), dirMode); err != nil {
		return "", 0, err
	}
	sessionsRel := stateRelative(projectID, stateDreamDir, stateDreamSessionsDir)
	sessionsRoot, err := ownerRoot.OpenOrCreateRootNoSymlink(sessionsRel, dirMode)
	if err != nil {
		return "", 0, err
	}
	defer sessionsRoot.Close()

	expected := map[string]struct{}{}
	inputCount := 0

	if mainAgentWorkspace != "" && len(coordinatorSessionIDs) > 0 {
		projectSlug := workspacestore.TranscriptProjectDirectoryName(mainAgentWorkspace)
		for _, sessionID := range coordinatorSessionIDs {
			if err = ctx.Err(); err != nil {
				return "", 0, err
			}
			if !isSingleSafeSegment(sessionID) {
				continue
			}
			fileName := sessionID + ".jsonl"
			srcRel := filepath.Join("runtime", "projects", projectSlug, fileName)
			copied, copyErr := syncTranscriptFile(ownerRoot, srcRel, sessionsRoot, fileName, fileMode)
			if copyErr != nil {
				return "", 0, copyErr
			}
			if copied {
				expected[fileName] = struct{}{}
				inputCount++
			}
		}
	}

	for _, summary := range threads {
		if err = ctx.Err(); err != nil {
			return "", 0, err
		}
		if !isSingleSafeSegment(summary.ThreadID) || strings.TrimSpace(summary.LastReply) == "" {
			continue
		}
		fileName := "thread-" + summary.ThreadID + ".jsonl"
		payload, marshalErr := marshalThreadDreamJSONL(summary)
		if marshalErr != nil {
			return "", 0, marshalErr
		}
		if err = syncBytesIfChanged(sessionsRoot, fileName, payload, fileMode); err != nil {
			return "", 0, err
		}
		expected[fileName] = struct{}{}
		inputCount++
	}

	if err = pruneStaleDreamSessions(sessionsRoot, expected); err != nil {
		return "", 0, err
	}
	absDir := filepath.Join(appfs.UserDataRoot(ownerUserID), sessionsRel)
	return absDir, inputCount, nil
}

// RecordMemoryMaintenanceStatus 原子写入项目最近一次自动记忆整理的时间与结果。
// 项目状态目录已删除时返回错误而不重建目录。
func (s *Service) RecordMemoryMaintenanceStatus(
	ctx context.Context,
	ownerUserID string,
	projectID string,
	status workspacesvc.MemoryMaintenanceStatus,
) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if ownerUserID == "" || projectID == "" {
		return ErrInvalidInput
	}
	ownerRoot, err := openOwnerRoot(ownerUserID)
	if err != nil {
		return err
	}
	defer ownerRoot.Close()

	if _, err = ownerRoot.Stat(stateRelative(projectID)); err != nil {
		return err
	}
	dreamRoot, err := ownerRoot.OpenOrCreateRootNoSymlink(
		stateRelative(projectID, stateDreamDir),
		appfs.RuntimeCollaborativeDirectoryMode(0o700),
	)
	if err != nil {
		return err
	}
	defer dreamRoot.Close()

	status.WrittenPaths = normalizeWrittenPaths(
		filepath.Join(appfs.UserDataRoot(ownerUserID), stateRelative(projectID, stateMemoryDir)),
		status.WrittenPaths,
	)
	payload, err := json.Marshal(status)
	if err != nil {
		return err
	}
	return dreamRoot.WriteFileAtomic(stateDreamStatusFile, payload, appfs.RuntimeCollaborativeFileMode(0o600))
}

// ReadMemoryMaintenanceStatus 读取项目最近一次自动记忆整理的时间与结果；尚未整理过时返回 nil, nil。
func (s *Service) ReadMemoryMaintenanceStatus(
	ownerUserID string,
	projectID string,
) (*workspacesvc.MemoryMaintenanceStatus, error) {
	if ownerUserID == "" || projectID == "" {
		return nil, nil
	}
	ownerRoot, err := openOwnerRoot(ownerUserID)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return nil, nil
		}
		return nil, err
	}
	defer ownerRoot.Close()

	data, err := ownerRoot.ReadFile(stateRelative(projectID, stateDreamDir, stateDreamStatusFile))
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var status workspacesvc.MemoryMaintenanceStatus
	if err = json.Unmarshal(data, &status); err != nil {
		return nil, err
	}
	if status.LastRunAt == "" || status.Status == "" {
		return nil, nil
	}
	return &status, nil
}

// syncTranscriptFile 仅在源文件存在且大小或修改时间发生变化时流式同步，避免无变更时刷新 mtime 触发误整理。
func syncTranscriptFile(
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

// syncBytesIfChanged 仅在正文变化时重写，保持文件 mtime 在无变更时稳定。
func syncBytesIfChanged(root *confinedfs.Root, name string, payload []byte, perm os.FileMode) error {
	if existing, err := root.ReadFile(name); err == nil && bytes.Equal(existing, payload) {
		return nil
	}
	return root.WriteFileAtomic(name, payload, perm)
}

func pruneStaleDreamSessions(root *confinedfs.Root, expected map[string]struct{}) error {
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

type threadDreamRecord struct {
	Type      string            `json:"type"`
	ThreadID  string            `json:"thread_id"`
	Title     string            `json:"title,omitempty"`
	State     string            `json:"state,omitempty"`
	Timestamp string            `json:"timestamp,omitempty"`
	Message   threadDreamMsgDoc `json:"message"`
}

type threadDreamMsgDoc struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

func marshalThreadDreamJSONL(summary ThreadDreamSummary) ([]byte, error) {
	ts := ""
	if !summary.UpdatedAt.IsZero() {
		ts = summary.UpdatedAt.UTC().Format(time.RFC3339)
	}
	var promptBuilder strings.Builder
	promptBuilder.WriteString("Project thread: ")
	promptBuilder.WriteString(summary.Title)
	if summary.State != "" {
		promptBuilder.WriteString(" (")
		promptBuilder.WriteString(string(summary.State))
		promptBuilder.WriteString(")")
	}
	if task := strings.TrimSpace(summary.Task); task != "" {
		promptBuilder.WriteString("\nTask: ")
		promptBuilder.WriteString(task)
	}
	records := []threadDreamRecord{
		{
			Type:      "user",
			ThreadID:  summary.ThreadID,
			Title:     summary.Title,
			State:     string(summary.State),
			Timestamp: ts,
			Message:   threadDreamMsgDoc{Role: "user", Content: promptBuilder.String()},
		},
		{
			Type:      "assistant",
			ThreadID:  summary.ThreadID,
			Title:     summary.Title,
			State:     string(summary.State),
			Timestamp: ts,
			Message:   threadDreamMsgDoc{Role: "assistant", Content: strings.TrimSpace(summary.LastReply)},
		},
	}
	var out bytes.Buffer
	for _, record := range records {
		line, err := json.Marshal(record)
		if err != nil {
			return nil, err
		}
		out.Write(line)
		out.WriteByte('\n')
	}
	return out.Bytes(), nil
}

func normalizeWrittenPaths(memoryDir string, paths []string) []string {
	if len(paths) == 0 {
		return nil
	}
	cleanRoot := filepath.Clean(memoryDir)
	result := make([]string, 0, len(paths))
	for _, raw := range paths {
		trimmed := strings.TrimSpace(raw)
		if trimmed == "" {
			continue
		}
		display := trimmed
		if rel, err := filepath.Rel(cleanRoot, filepath.Clean(trimmed)); err == nil &&
			rel != "" && rel != "." && !strings.HasPrefix(rel, "..") {
			display = filepath.ToSlash(rel)
		}
		if !slices.Contains(result, display) {
			result = append(result, display)
		}
	}
	return result
}

func isSingleSafeSegment(value string) bool {
	if value == "" || value == "." || value == ".." {
		return false
	}
	return !strings.ContainsAny(value, `/\`) && !strings.ContainsRune(value, 0)
}
