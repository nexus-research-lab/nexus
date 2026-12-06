// INPUT: owner、Agent workspace、session_key，以及宿主按状态根注册的项目会话归属解析。
// OUTPUT: session 目录（meta.json / overlay.jsonl / input_queue.jsonl）所在的 owner 受限根与相对位置。
// POS: session 目录位置的唯一判定：项目对话（项目协调者与项目线程）随项目状态目录存放在
// state/projects/<project_id>/sessions/，其余会话留在 Agent workspace 的 .agents/sessions/。
// transcript 不经过这里，仍按 Agent workspace 落在 runtime/projects/ 下。
package workspace

import (
	"errors"
	"fmt"
	"path"
	"path/filepath"
	"strings"
	"sync"

	"github.com/nexus-research-lab/nexus/internal/infra/appfs"
	"github.com/nexus-research-lab/nexus/internal/infra/confinedfs"
)

const (
	workspaceSessionsDir = ".agents/sessions"
	projectSessionsDir   = "sessions"
)

// ProjectSessionResolver 判定 session_key 是否属于项目对话；属于时返回 project_id，否则返回空串。
// 无法判定时必须返回错误：存储层据此 fail closed，不把项目会话误写进 Agent workspace。
type ProjectSessionResolver interface {
	SessionProjectID(ownerUserID string, sessionKey string) (string, error)
}

// projectSessionResolvers 按状态根保存解析器，与历史读模型一样进程内共享；测试状态根互不影响。
var projectSessionResolvers sync.Map

// RegisterProjectSessionResolver 为状态根注册项目会话归属解析；未注册或传 nil 时全部会话留在 Agent workspace。
func RegisterProjectSessionResolver(stateRoot string, resolver ProjectSessionResolver) {
	key := filepath.Clean(strings.TrimSpace(stateRoot))
	if resolver == nil {
		projectSessionResolvers.Delete(key)
		return
	}
	projectSessionResolvers.Store(key, resolver)
}

// sessionHome 是一个 session 目录的物理位置：root 是 owner 受限根的绝对路径，
// sessions 是 root 内 session 目录的父目录（斜杠相对路径），name 是 session 目录名。
type sessionHome struct {
	root     string
	sessions string
	name     string
}

// dir 返回 session 目录相对 root 的斜杠路径。
func (h sessionHome) dir() string {
	return path.Join(h.sessions, h.name)
}

// file 返回 session 目录内文件的绝对路径。
func (h sessionHome) file(name string) string {
	return filepath.Join(h.root, filepath.FromSlash(h.dir()), name)
}

// sessionHome 判定 session 目录位置。没有 owner 的视图不解析项目归属，保持 Agent workspace 布局。
func (s *Store) sessionHome(ownerUserID string, workspacePath string, sessionKey string) (sessionHome, error) {
	home := sessionHome{
		root:     workspacePath,
		sessions: workspaceSessionsDir,
		name:     encodeSessionDirName(sessionKey),
	}
	ownerUserID = strings.TrimSpace(ownerUserID)
	if ownerUserID == "" {
		return home, nil
	}
	value, ok := projectSessionResolvers.Load(filepath.Clean(s.StateRoot))
	if !ok {
		return home, nil
	}
	projectID, err := value.(ProjectSessionResolver).SessionProjectID(ownerUserID, strings.TrimSpace(sessionKey))
	if err != nil {
		return sessionHome{}, fmt.Errorf("resolve project session home: %w", err)
	}
	projectID = strings.TrimSpace(projectID)
	if projectID == "" {
		return home, nil
	}
	if !validProjectDirName(projectID) {
		return sessionHome{}, fmt.Errorf("resolve project session home: invalid project_id %q", projectID)
	}
	home.root = filepath.Join(s.ownerProjectStateRoot(ownerUserID), projectID)
	home.sessions = projectSessionsDir
	return home, nil
}

// ownerProjectStateRoot 返回 owner 全部项目状态目录的父目录。
func (s *Store) ownerProjectStateRoot(ownerUserID string) string {
	return filepath.Join(appfs.UserStateRootAt(s.StateRoot, ownerUserID), "projects")
}

// isOwnerProjectStateDir 判断 rootPath 是否是 owner 某个项目的状态目录。
func (s *Store) isOwnerProjectStateDir(ownerUserID string, rootPath string) bool {
	return strings.TrimSpace(ownerUserID) != "" &&
		directChildPath(s.ownerProjectStateRoot(ownerUserID), rootPath)
}

// openOwnerProjectStateDir 从状态根逐级打开项目状态目录。只打开、不创建：
// 目录随项目创建，项目删除后迟到的写入失败，而不是把已删除的项目目录重新建出来。
func (s *Store) openOwnerProjectStateDir(rootPath string) (*confinedfs.Root, error) {
	return openManagedSubtree(s.StateRoot, rootPath, false, storageDirectoryMode())
}

func validProjectDirName(projectID string) bool {
	return projectID != "." && projectID != ".." &&
		!strings.ContainsAny(projectID, `/\`) &&
		filepath.Base(projectID) == projectID
}

// home 返回当前 owner 视图下的 session 目录位置。
func (s *SessionFileStore) home(workspacePath string, sessionKey string) (sessionHome, error) {
	if s == nil || s.paths == nil {
		return sessionHome{}, errors.New("workspace storage root is nil")
	}
	return s.paths.sessionHome(s.ownerUserID, workspacePath, sessionKey)
}

// sessionOverlay 返回 overlay.jsonl 的受限根与绝对路径。
func (s *AgentHistoryStore) sessionOverlay(workspacePath string, sessionKey string) (string, string, error) {
	home, err := s.paths.sessionHome(s.ownerUserID, workspacePath, sessionKey)
	if err != nil {
		return "", "", err
	}
	return home.root, home.file("overlay.jsonl"), nil
}
