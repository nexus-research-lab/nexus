// INPUT: 宿主为单个会话解析的运行环境覆盖（cwd、记忆目录、记忆模式与可写根）。
// OUTPUT: 有效 cwd、只读/可写授权根、记忆目录环境与指令加载方式；没有覆盖时全部回落到 Agent workspace 的既有值。
// POS: 会话级运行环境覆盖进入 runtime 选项的唯一投影点；Project 协调者与以后的 thread 共用。
package clientopts

import (
	"errors"
	"path/filepath"
	"slices"
	"strings"
)

// claudeMemoryRootEnvName 让 Claude Code 把自动记忆落在指定根下（其下仍按 cwd 分子目录）。
const claudeMemoryRootEnvName = "CLAUDE_CODE_REMOTE_MEMORY_DIR"

// MemoryMode 表示会话对覆盖记忆目录的写权限。
type MemoryMode string

const (
	// MemoryReadWrite 允许会话读写记忆目录，runtime 照常提取长期记忆。
	MemoryReadWrite MemoryMode = "read_write"
	// MemoryReadOnly 只允许读取记忆目录，宿主同时关闭自动记忆提取与整理。
	MemoryReadOnly MemoryMode = "read_only"
)

// SessionWorkspace 是宿主为单个会话解析的运行环境覆盖，只作用于这一个会话。
// 模型、用户配置与 settings 都不能产生或修改它。
type SessionWorkspace struct {
	// CWD 是会话的工作目录，同时是 runtime 加载 AGENTS.md / CLAUDE.md 的项目根。
	CWD string
	// MemoryDir 是长期记忆根（含 MEMORY.md 索引），替代 Agent workspace 的个人记忆。
	MemoryDir  string
	MemoryMode MemoryMode
	// ReadRoots 是额外只读授予的根，例如 Project 的附加上下文目录。
	ReadRoots []string
}

func (w *SessionWorkspace) validate() error {
	if w == nil {
		return nil
	}
	if !filepath.IsAbs(strings.TrimSpace(w.CWD)) || !filepath.IsAbs(strings.TrimSpace(w.MemoryDir)) {
		return errors.New("会话运行环境的 cwd 与记忆目录必须是绝对路径")
	}
	if w.MemoryMode != MemoryReadWrite && w.MemoryMode != MemoryReadOnly {
		return errors.New("会话运行环境的记忆模式无效")
	}
	return nil
}

// runtimeCWD 是 runtime 实际使用的 cwd。
func (input AgentClientOptionsInput) runtimeCWD() string {
	if input.SessionWorkspace != nil {
		return strings.TrimSpace(input.SessionWorkspace.CWD)
	}
	return strings.TrimSpace(input.WorkspacePath)
}

// readOnlyRoots 是 cwd 之外只读授予的根：Skill 库、会话额外只读根与只读记忆目录。
func (input AgentClientOptionsInput) readOnlyRoots() []string {
	roots := slices.Clone(input.SkillDirectories)
	if ws := input.SessionWorkspace; ws != nil {
		roots = append(roots, ws.ReadRoots...)
		if ws.MemoryMode == MemoryReadOnly {
			roots = append(roots, ws.MemoryDir)
		}
	}
	return roots
}

// writableRoots 是 cwd 之外可写授予的根：用户挂载目录与可写记忆目录。
func (input AgentClientOptionsInput) writableRoots() []string {
	roots := slices.Clone(input.AdditionalDirectories)
	if ws := input.SessionWorkspace; ws != nil && ws.MemoryMode == MemoryReadWrite {
		roots = append(roots, ws.MemoryDir)
	}
	return roots
}

// runtimeLoadsWorkspaceInstructions 表示 Agent 人设文件交给 nxs 按项目根加载；
// cwd 被覆盖后项目根不再是 Agent workspace，人设改由附加提示词注入。
func (input AgentClientOptionsInput) runtimeLoadsWorkspaceInstructions(runtimeKind string) bool {
	return runtimeProfileForKind(runtimeKind).isNXS() && input.SessionWorkspace == nil
}

// sessionWorkspaceRuntimeEnv 把记忆目录交给对应 runtime；在环境装配末尾合并，调用方环境不能覆盖。
func sessionWorkspaceRuntimeEnv(w *SessionWorkspace, runtimeKind string) map[string]string {
	if w == nil {
		return nil
	}
	if runtimeProfileForKind(runtimeKind).isNXS() {
		return map[string]string{nexusMemoryDirEnvName: w.MemoryDir}
	}
	return map[string]string{claudeMemoryRootEnvName: w.MemoryDir}
}
