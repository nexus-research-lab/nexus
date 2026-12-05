// INPUT: Owner-scoped queue identity and explicit user stop/resume decisions.
// OUTPUT: Durable dispatch gates shared by live dispatch and startup recovery; queue discovery that skips unreadable journals.
// POS: Input queue journal control records; reading snapshots never resumes work.
package workspace

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"time"

	"github.com/nexus-research-lab/nexus/internal/infra/confinedfs"
	"github.com/nexus-research-lab/nexus/internal/protocol"
)

const inputQueueActionPause = "dispatch_pause"

// SetDispatchPaused persists the user's gate independently of queue contents.
func (s *InputQueueStore) SetDispatchPaused(location InputQueueLocation, paused bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.appendActionLocked(location, map[string]any{
		"action": inputQueueActionPause, "paused": paused,
		"scope": string(location.Scope), "owner_user_id": location.OwnerUserID,
		"timestamp": time.Now().UnixMilli(),
	})
}

// DispatchPaused reads the durable gate; callers fail closed on read errors.
func (s *InputQueueStore) DispatchPaused(location InputQueueLocation) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.inputQueueRowsLocked(location)
	if err != nil {
		return false, err
	}
	replay := newInputQueueReplay(location)
	for _, row := range rows {
		replay.apply(row)
	}
	return replay.paused, nil
}

func (r *inputQueueReplay) pause(row map[string]any) {
	item := protocol.InputQueueItem{Scope: protocol.InputQueueScope(stringFromAny(row["scope"])), OwnerUserID: stringFromAny(row["owner_user_id"])}
	if !inputQueueItemMatchesLocationScope(r.location, item) || !inputQueueItemMatchesLocationOwner(r.location, item) {
		return
	}
	r.pauseRevision++
	r.paused, _ = row["paused"].(bool)
	if r.paused {
		clear(r.recoveryAdmissions)
	}
}

// LocationsForWorkspace discovers queues even before a session meta was created.
// The journal's identity must match the canonical physical directory and owner.
// An unreadable session journal (for example a symlink) is skipped and reported
// in the joined error, so one bad session never hides the remaining queues.
func (s *InputQueueStore) LocationsForWorkspace(owner, workspace string) ([]InputQueueLocation, error) {
	root, err := s.files.ForOwner(owner).openWorkspaceRoot(workspace, false)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	defer root.Close()
	// 项目对话的队列在项目状态目录里，这里只收仍归 Agent workspace 的会话；
	// 归属解析失败时照常返回，让之后的队列读写报错，而不是在恢复时静默丢掉队列。
	return s.locationsUnder(root, workspaceSessionsDir, owner, workspace, func(sessionKey string) bool {
		home, homeErr := s.paths.sessionHome(owner, workspace, sessionKey)
		return homeErr != nil || home.root == workspace
	})
}

// LocationsForProjectSessions discovers the main Agent's project conversation
// queues, which live under state/projects/<project_id>/sessions/. A journal is
// accepted only when the session key belongs to agentID and still resolves to
// the project directory it was found in.
func (s *InputQueueStore) LocationsForProjectSessions(owner, agentID, workspace string) ([]InputQueueLocation, error) {
	projectsPath := s.paths.ownerProjectStateRoot(owner)
	projects, err := openManagedSubtree(s.paths.StateRoot, projectsPath, false, storageDirectoryMode())
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	defer projects.Close()
	entries, err := fs.ReadDir(projects.FS(), ".")
	if err != nil {
		return nil, err
	}
	var locations []InputQueueLocation
	var failures []error
	for _, entry := range entries {
		if !entry.IsDir() || entry.Type()&os.ModeSymlink != 0 {
			continue
		}
		projectRoot := filepath.Join(projectsPath, entry.Name())
		found, scanErr := s.locationsUnder(projects, path.Join(entry.Name(), projectSessionsDir), owner, workspace, func(sessionKey string) bool {
			if protocol.ParseSessionKey(sessionKey).AgentID != agentID {
				return false
			}
			home, homeErr := s.paths.sessionHome(owner, workspace, sessionKey)
			return homeErr == nil && home.root == projectRoot
		})
		locations = append(locations, found...)
		if scanErr != nil {
			failures = append(failures, fmt.Errorf("scan project %s: %w", entry.Name(), scanErr))
		}
	}
	return locations, errors.Join(failures...)
}

// locationsUnder reads every session journal below sessionsDir of root.
func (s *InputQueueStore) locationsUnder(
	root *confinedfs.Root,
	sessionsDir string,
	owner string,
	workspace string,
	accept func(sessionKey string) bool,
) ([]InputQueueLocation, error) {
	sessions, err := root.OpenRootNoSymlink(sessionsDir)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	defer sessions.Close()
	entries, err := fs.ReadDir(sessions.FS(), ".")
	if err != nil {
		return nil, err
	}
	var locations []InputQueueLocation
	var failures []error
	for _, entry := range entries {
		if !entry.IsDir() || entry.Type()&os.ModeSymlink != 0 {
			continue
		}
		rows, err := readJSONLAtRoot(sessions, filepath.Join(entry.Name(), "input_queue.jsonl"))
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			failures = append(failures, fmt.Errorf("read input queue journal %s: %w", entry.Name(), err))
			continue
		}
		seen := map[protocol.InputQueueScope]bool{}
		for _, row := range rows {
			item, ok := inputQueueItemFromAny(row["item"])
			if !ok || item.SessionKey == "" || item.OwnerUserID != owner || entry.Name() != encodeSessionDirName(item.SessionKey) || !accept(item.SessionKey) {
				continue
			}
			scope := protocol.NormalizeInputQueueScope(string(item.Scope))
			if seen[scope] {
				continue
			}
			seen[scope] = true
			locations = append(locations, InputQueueLocation{OwnerUserID: owner, WorkspacePath: workspace, SessionKey: item.SessionKey, Scope: scope, RoomID: item.RoomID, ConversationID: item.ConversationID})
		}
	}
	return locations, errors.Join(failures...)
}

// ClaimDispatch retains the item durably until downstream acceptance is proven.
// A surviving claim after restart is an unknown outcome, never a fresh send.
func (s *InputQueueStore) ClaimDispatch(location InputQueueLocation, id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	items, err := s.snapshotLocked(location)
	if err != nil {
		return err
	}
	for _, item := range items {
		if item.ID != id {
			continue
		}
		if item.DispatchPaused {
			return errors.New("queue dispatch is paused")
		}
		item.DispatchPending = true
		return s.appendActionLocked(location, map[string]any{"action": inputQueueActionUpdate, "item": item, "timestamp": time.Now().UnixMilli()})
	}
	return errors.New("queue dispatch item no longer exists")
}

// ClaimFirstDispatchable selects without deleting; caller holds its dispatch gate.
func (s *InputQueueStore) ClaimFirstDispatchable(location InputQueueLocation) (*protocol.InputQueueItem, []protocol.InputQueueItem, error) {
	items, err := s.Snapshot(location)
	if err != nil {
		return nil, nil, err
	}
	for _, item := range items {
		if item.DispatchPaused || protocol.ShouldGuideRunningRound(item.DeliveryPolicy) {
			continue
		}
		if err := s.ClaimDispatch(location, item.ID); err != nil {
			return nil, nil, err
		}
		return &item, items, nil
	}
	return nil, items, nil
}

// ContinuationPauseRevision reads the stop/resume generation before a durable continuation is accepted.
func (s *InputQueueStore) ContinuationPauseRevision(location InputQueueLocation) (int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.inputQueueRowsLocked(location)
	if err != nil {
		return 0, err
	}
	replay := newInputQueueReplay(location)
	for _, row := range rows {
		replay.apply(row)
	}
	return replay.pauseRevision, nil
}

var ErrContinuationStopped = errors.New("continuation was superseded by a later stop or resume")

func checkContinuationPause(location InputQueueLocation, rows []map[string]any, item protocol.InputQueueItem) error {
	if item.ContinuationPauseRevision == nil {
		return nil
	}
	replay := newInputQueueReplay(location)
	for _, row := range rows {
		replay.apply(row)
	}
	if *item.ContinuationPauseRevision != replay.pauseRevision {
		return ErrContinuationStopped
	}
	return nil
}
