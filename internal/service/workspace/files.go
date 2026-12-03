// INPUT: 调用方已打开的 confined-fd 文件根与其路径；Agent workspace 另带实时广播。
// OUTPUT: Files——单目录列举、整文件读取、条件写入、记忆快照与记忆文档删除共用的根级入口。
// POS: workspace 文件规则与具体根的分界；Agent 方法解析 Agent 后委托 Files，项目工作目录与项目记忆目录直接使用。
package workspace

import (
	"github.com/nexus-research-lab/nexus/internal/infra/confinedfs"
	"github.com/nexus-research-lab/nexus/internal/protocol"
)

// Files 是一个已打开的文件根，沿用 workspace 的路径、隐藏、revision 与记忆布局规则。
// rootPath 只用于词法越界检查，真正的边界由 confinedfs 保证；根的生命周期归调用方。
type Files struct {
	root     *confinedfs.Root
	rootPath string
	observer fileObserver
}

// NewFiles 包装调用方已打开的根；没有实时广播。
func NewFiles(root *confinedfs.Root, rootPath string) Files {
	return Files{root: root, rootPath: rootPath, observer: noFileObserver{}}
}

// agentFiles 让 Agent workspace 的写入与删除经实时通道广播，并抑制自身写入触发的监听回声。
func (s *Service) agentFiles(agentValue *protocol.Agent, root *confinedfs.Root) Files {
	files := NewFiles(root, agentValue.WorkspacePath)
	if s.live != nil {
		files.observer = agentLiveObserver{live: s.live, agentID: agentValue.AgentID}
	}
	return files
}

// fileObserver 在宿主写入前后通知实时通道。
type fileObserver interface {
	suppress(path string)
	wrote(path string, content string)
	deleted(path string)
}

type noFileObserver struct{}

func (noFileObserver) suppress(string)      {}
func (noFileObserver) wrote(string, string) {}
func (noFileObserver) deleted(string)       {}

type agentLiveObserver struct {
	live    *liveManager
	agentID string
}

func (o agentLiveObserver) suppress(path string) { o.live.SuppressWatcher(o.agentID, path) }

func (o agentLiveObserver) wrote(path string, content string) {
	o.live.EmitAPIWrite(o.agentID, path, content)
}

func (o agentLiveObserver) deleted(path string) { o.live.EmitAPIDelete(o.agentID, path) }
