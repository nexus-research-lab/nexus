// INPUT: 跨 owner 活跃项目清单、协调者 transcript ID、线程结果摘要与自动记忆整理结果。
// OUTPUT: 项目级记忆整理目标、隔离在 state/projects/<id>/dream/sessions/ 的输入目录与最近整理状态持久化。
// POS: 项目记忆整理的存储与文件边界；全部文件读写经 confinedfs 从 owner 数据根进入，不触碰个人记忆与其他项目。
package project

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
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
	projectstore "github.com/nexus-research-lab/nexus/internal/storage/project"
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
		result = append(result, maintenanceProjectOf(item))
	}
	return result, nil
}

// ListOwnerProjectsForMemoryIsolation 返回 owner 的全部项目（含暂停与归档）。
// 主智能体个人整理据此排除所有项目对话的 transcript，项目内容不进入个人记忆。
func (s *Service) ListOwnerProjectsForMemoryIsolation(ctx context.Context, ownerUserID string) ([]MaintenanceProject, error) {
	if s == nil || s.repo == nil || ownerUserID == "" {
		return nil, nil
	}
	items, err := s.repo.List(ctx, ownerUserID)
	if err != nil {
		return nil, err
	}
	result := make([]MaintenanceProject, 0, len(items))
	for _, item := range items {
		result = append(result, maintenanceProjectOf(item))
	}
	return result, nil
}

func maintenanceProjectOf(item projectstore.Project) MaintenanceProject {
	return MaintenanceProject{
		ProjectID:      item.ProjectID,
		OwnerUserID:    item.OwnerUserID,
		Name:           item.Name,
		WorkDir:        item.WorkDir,
		Status:         item.Status,
		ConversationID: item.ConversationID,
		MemoryDir:      filepath.Join(appfs.UserDataRoot(item.OwnerUserID), stateRelative(item.ProjectID, stateMemoryDir)),
	}
}

// DreamInputs 是项目整理的隔离输入目录与宿主预检数据。
type DreamInputs struct {
	// Dir 是输入目录的绝对路径，作为一次性 nxs 整理的会话目录。
	Dir string
	// Total 是输入目录里的会话总数（协调者 transcript 与有结果的线程摘要）。
	Total int
	// Pending 是项目记忆上次整理后有变化的会话数，口径与 nxs 的会话门槛一致。
	Pending int
	// ConsolidatedAt 是项目记忆最近一次整理完成时间；零值表示尚未整理过。
	ConsolidatedAt time.Time
}

// PrepareDreamSessionsDir 在项目状态目录下准备仅包含本项目输入的隔离 transcript 目录：
// 1. 仅复制本项目协调者会话的 transcript（按 size + mtime 跳过未变更文件，保持 mtime 稳定）；
// 2. 将本项目线程交回的结果摘要写入 thread-<id>.jsonl（任务与回复不变时不重写，改名或状态变化不触发整理）；
// 3. 清理不属于当前集合的过期 .jsonl 文件，确保 nxs AutoDream 不会读到其他项目或个人会话；
// 4. 读取项目记忆的整理完成时间并统计之后有变化的输入，供宿主在启动 runtime 前预检。
func (s *Service) PrepareDreamSessionsDir(
	ctx context.Context,
	ownerUserID string,
	projectID string,
	mainAgentWorkspace string,
	coordinatorSessionIDs []string,
	threads []ThreadDreamSummary,
) (DreamInputs, error) {
	if err := ctx.Err(); err != nil {
		return DreamInputs{}, err
	}
	if ownerUserID == "" || projectID == "" {
		return DreamInputs{}, ErrInvalidInput
	}
	ownerRoot, err := openOwnerRoot(ownerUserID)
	if err != nil {
		return DreamInputs{}, err
	}
	defer ownerRoot.Close()

	// 项目已被删除时不重新建出其状态目录。
	if _, err = ownerRoot.Stat(stateRelative(projectID)); err != nil {
		return DreamInputs{}, err
	}
	dirMode := appfs.RuntimeCollaborativeDirectoryMode(0o700)
	fileMode := appfs.RuntimeCollaborativeFileMode(0o600)
	// 确保记忆目录存在，避免新项目首次整理前缺目录。
	if err = ownerRoot.MkdirAll(stateRelative(projectID, stateMemoryDir), dirMode); err != nil {
		return DreamInputs{}, err
	}
	sessionsRel := stateRelative(projectID, stateDreamDir, stateDreamSessionsDir)
	sessionsRoot, err := ownerRoot.OpenOrCreateRootNoSymlink(sessionsRel, dirMode)
	if err != nil {
		return DreamInputs{}, err
	}
	defer sessionsRoot.Close()

	expected := map[string]struct{}{}
	inputCount := 0

	if mainAgentWorkspace != "" && len(coordinatorSessionIDs) > 0 {
		transcriptsRel := workspacestore.TranscriptSessionDataRelDir(mainAgentWorkspace)
		for _, sessionID := range coordinatorSessionIDs {
			if err = ctx.Err(); err != nil {
				return DreamInputs{}, err
			}
			if !isSingleSafeSegment(sessionID) {
				continue
			}
			fileName := sessionID + ".jsonl"
			srcRel := filepath.Join(transcriptsRel, fileName)
			copied, copyErr := workspacestore.SyncDreamTranscript(ownerRoot, srcRel, sessionsRoot, fileName, fileMode)
			if copyErr != nil {
				return DreamInputs{}, copyErr
			}
			if copied {
				expected[fileName] = struct{}{}
				inputCount++
			}
		}
	}

	for _, summary := range threads {
		if err = ctx.Err(); err != nil {
			return DreamInputs{}, err
		}
		if !isSingleSafeSegment(summary.ThreadID) || strings.TrimSpace(summary.LastReply) == "" {
			continue
		}
		fileName := "thread-" + summary.ThreadID + ".jsonl"
		if err = syncThreadDreamSummary(sessionsRoot, fileName, summary, fileMode); err != nil {
			return DreamInputs{}, err
		}
		expected[fileName] = struct{}{}
		inputCount++
	}

	if err = workspacestore.PruneDreamInputs(sessionsRoot, expected); err != nil {
		return DreamInputs{}, err
	}
	consolidatedAt, err := workspacestore.DreamConsolidatedAt(ownerRoot, stateRelative(projectID, stateMemoryDir))
	if err != nil {
		return DreamInputs{}, err
	}
	pending, err := workspacestore.CountDreamInputsSince(sessionsRoot, consolidatedAt)
	if err != nil {
		return DreamInputs{}, err
	}
	return DreamInputs{
		Dir:            filepath.Join(appfs.UserDataRoot(ownerUserID), sessionsRel),
		Total:          inputCount,
		Pending:        pending,
		ConsolidatedAt: consolidatedAt,
	}, nil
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

type threadDreamRecord struct {
	Type     string `json:"type"`
	ThreadID string `json:"thread_id"`
	// ContentDigest 只覆盖任务与回复：线程改名或状态变化不改变它，摘要文件也就不重写、不触发整理。
	ContentDigest string            `json:"content_digest,omitempty"`
	Title         string            `json:"title,omitempty"`
	State         string            `json:"state,omitempty"`
	Timestamp     string            `json:"timestamp,omitempty"`
	Message       threadDreamMsgDoc `json:"message"`
}

type threadDreamMsgDoc struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

// syncThreadDreamSummary 只在任务或回复变化时重写线程摘要；标题、状态与时间保留回复落地时的值。
func syncThreadDreamSummary(root *confinedfs.Root, name string, summary ThreadDreamSummary, perm os.FileMode) error {
	digest := threadDreamContentDigest(summary)
	if existing, err := root.ReadFile(name); err == nil {
		firstLine, _, _ := bytes.Cut(existing, []byte("\n"))
		var record threadDreamRecord
		if json.Unmarshal(firstLine, &record) == nil && record.ContentDigest == digest {
			return nil
		}
	}
	payload, err := marshalThreadDreamJSONL(summary, digest)
	if err != nil {
		return err
	}
	return root.WriteFileAtomic(name, payload, perm)
}

func threadDreamContentDigest(summary ThreadDreamSummary) string {
	sum := sha256.Sum256([]byte(strings.TrimSpace(summary.Task) + "\x00" + strings.TrimSpace(summary.LastReply)))
	return hex.EncodeToString(sum[:])
}

func marshalThreadDreamJSONL(summary ThreadDreamSummary, digest string) ([]byte, error) {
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
			Type:          "user",
			ThreadID:      summary.ThreadID,
			ContentDigest: digest,
			Title:         summary.Title,
			State:         string(summary.State),
			Timestamp:     ts,
			Message:       threadDreamMsgDoc{Role: "user", Content: promptBuilder.String()},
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
