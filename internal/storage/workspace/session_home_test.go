package workspace

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/nexus-research-lab/nexus/internal/infra/appfs"
	"github.com/nexus-research-lab/nexus/internal/protocol"
)

type stubProjectSessions map[string]string

func (s stubProjectSessions) SessionProjectID(_ string, sessionKey string) (string, error) {
	return s[sessionKey], nil
}

func TestProjectSessionFilesLiveInProjectStateDir(t *testing.T) {
	root := t.TempDir()
	t.Setenv(appfs.NexusStateRootEnvName, root)
	t.Setenv("NEXUS_CONFIG_DIR", "")
	const owner = "owner"
	const projectID = "proj_alpha"
	workspacePath := filepath.Join(appfs.UserWorkspaceRootAt(root, owner), "nexus")
	if err := os.MkdirAll(workspacePath, 0o755); err != nil {
		t.Fatal(err)
	}
	projectDir := filepath.Join(appfs.UserStateRootAt(root, owner), "projects", projectID)
	if err := os.MkdirAll(projectDir, 0o700); err != nil {
		t.Fatal(err)
	}
	projectKey := protocol.BuildRoomAgentSessionKey("pconv_alpha", "nexus", protocol.RoomTypeDM)
	dmKey := protocol.BuildRoomAgentSessionKey("conv_main", "nexus", protocol.RoomTypeDM)
	RegisterProjectSessionResolver(root, stubProjectSessions{projectKey: projectID})
	t.Cleanup(func() { RegisterProjectSessionResolver(root, nil) })

	files := NewSessionFileStore("").ForOwner(owner)
	for _, key := range []string{projectKey, dmKey} {
		if _, err := files.UpsertSession(workspacePath, protocol.Session{SessionKey: key, AgentID: "nexus"}); err != nil {
			t.Fatalf("upsert %s: %v", key, err)
		}
	}
	projectSessionDir := filepath.Join(projectDir, "sessions", encodeSessionDirName(projectKey))
	if _, err := os.Stat(filepath.Join(projectSessionDir, "meta.json")); err != nil {
		t.Fatalf("project meta not in project state dir: %v", err)
	}
	if _, err := os.Stat(filepath.Join(workspacePath, ".agents", "sessions", encodeSessionDirName(projectKey))); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("project session leaked into agent workspace: %v", err)
	}
	if _, err := os.Stat(filepath.Join(workspacePath, ".agents", "sessions", encodeSessionDirName(dmKey), "meta.json")); err != nil {
		t.Fatalf("dm meta must stay in agent workspace: %v", err)
	}
	found, foundPath, err := files.FindSession([]string{workspacePath}, projectKey)
	if err != nil || found == nil || foundPath != workspacePath {
		t.Fatalf("find project session = %+v %q %v", found, foundPath, err)
	}
	listed, err := files.ListSessions(workspacePath)
	if err != nil || len(listed) != 1 || listed[0].SessionKey != dmKey {
		t.Fatalf("workspace listing must only hold workspace sessions: %+v %v", listed, err)
	}

	history := NewAgentHistoryStore("").ForOwner(owner)
	if err = history.AppendOverlayMessage(workspacePath, projectKey, protocol.Message{"message_id": "m1", "role": "assistant", "round_id": "r1"}); err != nil {
		t.Fatal(err)
	}
	if _, err = os.Stat(filepath.Join(projectSessionDir, "overlay.jsonl")); err != nil {
		t.Fatalf("project overlay not in project state dir: %v", err)
	}

	queue := NewInputQueueStore("")
	location := InputQueueLocation{OwnerUserID: owner, Scope: protocol.InputQueueScopeDM, WorkspacePath: workspacePath, SessionKey: projectKey}
	if _, err = queue.Enqueue(location, protocol.InputQueueItem{ID: "q1", Content: "queued"}); err != nil {
		t.Fatal(err)
	}
	if _, err = os.Stat(filepath.Join(projectSessionDir, "input_queue.jsonl")); err != nil {
		t.Fatalf("project queue not in project state dir: %v", err)
	}
	if locations, scanErr := queue.LocationsForWorkspace(owner, workspacePath); scanErr != nil || len(locations) != 0 {
		t.Fatalf("workspace scan must not report project queues: %+v %v", locations, scanErr)
	}
	locations, err := queue.LocationsForProjectSessions(owner, "nexus", workspacePath)
	if err != nil || len(locations) != 1 || locations[0].SessionKey != projectKey || locations[0].WorkspacePath != workspacePath {
		t.Fatalf("project queue not discovered: %+v %v", locations, err)
	}
	if locations, err = queue.LocationsForProjectSessions(owner, "other-agent", workspacePath); err != nil || len(locations) != 0 {
		t.Fatalf("project queue reported for another agent: %+v %v", locations, err)
	}

	if deleted, deleteErr := files.DeleteSession(workspacePath, projectKey); deleteErr != nil || !deleted {
		t.Fatalf("delete project session = %v %v", deleted, deleteErr)
	}
	if _, err = os.Stat(projectSessionDir); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("project session dir not removed: %v", err)
	}

	// 项目删除后迟到的写入失败，不把项目状态目录重新建出来。
	if err = os.RemoveAll(projectDir); err != nil {
		t.Fatal(err)
	}
	if _, err = files.UpsertSession(workspacePath, protocol.Session{SessionKey: projectKey, AgentID: "nexus"}); err == nil {
		t.Fatal("write after project deletion must fail")
	}
	if _, err = os.Stat(projectDir); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("deleted project dir recreated: %v", err)
	}
}

type failingProjectSessions struct{}

func (failingProjectSessions) SessionProjectID(string, string) (string, error) {
	return "", errors.New("lookup failed")
}

func TestProjectSessionResolverFailureFailsClosed(t *testing.T) {
	root := t.TempDir()
	t.Setenv(appfs.NexusStateRootEnvName, root)
	t.Setenv("NEXUS_CONFIG_DIR", "")
	workspacePath := filepath.Join(appfs.UserWorkspaceRootAt(root, "owner"), "nexus")
	if err := os.MkdirAll(workspacePath, 0o755); err != nil {
		t.Fatal(err)
	}
	RegisterProjectSessionResolver(root, failingProjectSessions{})
	t.Cleanup(func() { RegisterProjectSessionResolver(root, nil) })
	key := protocol.BuildRoomAgentSessionKey("pconv_alpha", "nexus", protocol.RoomTypeDM)
	if _, err := NewSessionFileStore("").ForOwner("owner").UpsertSession(workspacePath, protocol.Session{SessionKey: key, AgentID: "nexus"}); err == nil {
		t.Fatal("resolver failure must not fall back to the agent workspace")
	}
	if _, err := os.Stat(filepath.Join(workspacePath, ".agents")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("session written to agent workspace despite resolver failure: %v", err)
	}
}
