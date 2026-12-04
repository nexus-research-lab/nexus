package agent

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/infra/appfs"
	"github.com/nexus-research-lab/nexus/internal/infra/confinedfs"
	"github.com/nexus-research-lab/nexus/internal/protocol"
)

// EnsureReady 确保主智能体和 workspace 根目录存在。
func (s *Service) EnsureReady(ctx context.Context) error {
	s.readyMu.Lock()
	defer s.readyMu.Unlock()
	return s.ensureReady(ctx)
}

func (s *Service) ensureReady(ctx context.Context) error {
	workspaceBase := WorkspaceBasePath(s.config)
	if err := os.MkdirAll(workspaceBase, 0o700); err != nil {
		return err
	}
	ownerUserID := effectiveOwnerUserID(ctx)
	if err := appfs.EnsureUserRuntimeLayout(ownerUserID); err != nil {
		return err
	}
	if err := ensureDirectoryWithinRoot(
		workspaceBase,
		UserWorkspaceBasePath(s.config, ownerUserID),
		agentWorkspaceDirectoryMode(),
	); err != nil {
		return err
	}

	agent, err := s.repository.GetMainAgent(ctx, ownerUserID)
	if err != nil {
		return err
	}
	if agent == nil {
		record := BuildDefaultMainAgentRecord(s.config, ownerUserID)
		workspaceAgent := protocol.Agent{
			AgentID:       record.AgentID,
			OwnerUserID:   record.OwnerUserID,
			Name:          record.Name,
			WorkspacePath: record.WorkspacePath,
			Status:        record.Status,
			IsMain:        record.IsMain,
			CreatedAt:     time.Now().UTC(),
		}
		if err = ensureDirectoryWithinRoot(
			workspaceBase,
			record.WorkspacePath,
			agentWorkspaceDirectoryMode(),
		); err != nil {
			return err
		}
		recordRoot, openErr := s.openAgentWorkspace(workspaceAgent, false)
		if openErr != nil {
			return openErr
		}
		err = ensureRuntimeEmotionStateAt(recordRoot)
		closeErr := recordRoot.Close()
		if err == nil {
			err = closeErr
		}
		if err != nil {
			return err
		}
		// 主 Agent 与普通 Agent 共享同一显式创建生命周期。初始化必须先于
		// 数据库记录提交，避免暴露一个缺少模板、shim 或托管状态的 Agent。
		if err = s.initializeAgentWorkspace(ctx, workspaceAgent); err != nil {
			return err
		}
		agent, err = s.repository.CreateAgent(ctx, record)
		if err != nil {
			return err
		}
	}
	if err = ensureDirectoryWithinRoot(
		workspaceBase,
		agent.WorkspacePath,
		agentWorkspaceDirectoryMode(),
	); err != nil {
		return err
	}
	return s.ensureAgentRuntimeState(*agent)
}

const agentProfileFilePath = "AGENTS.md"

const defaultAgentProfileTemplate = `## Role

- Purpose:
- Responsibilities:
- Out of scope:
- Preferred working style:

## Baseline Rules

- Follow the injected Agent Identity, Agent Profile, and this file first for role-specific behavior.
- Keep file and shell work inside WORKING DIRECTORY unless the user explicitly gives another safe path.
- Inspect the real source of truth before making claims about files, logs, databases, APIs, tools, or prior work.
- The owner control-plane CLI is reserved for Nexus main agent and unavailable here. Use the round-scoped nexuscfg and nexus.command capabilities instead; do not search for or reconstruct a host CLI.
- Do not invent facts, tool results, files, links, or completed actions.
- If a request is ambiguous but inspectable, inspect first. Ask only when acting would be risky.
- Keep replies short: lead with the result, skip greetings, restated requests, step-by-step narration, and closing offers.
`

// DefaultProfileTemplate 返回创建普通 Agent 时使用的行为模板。
func DefaultProfileTemplate() string {
	return normalizeProfileTemplate(defaultAgentProfileTemplate)
}

func writeProfileTemplateAt(root *confinedfs.Root, requested string) error {
	content := normalizeProfileTemplate(requested)
	if strings.TrimSpace(requested) == "" {
		content = DefaultProfileTemplate()
	}
	return root.WriteFileAtomic(
		agentProfileFilePath,
		[]byte(content),
		agentWorkspaceFileMode(0o644),
	)
}

func normalizeProfileTemplate(content string) string {
	return strings.TrimRight(content, "\r\n") + "\n"
}

// UpdateReconcileError 表示 Agent 配置已经持久化，但提交后的本地投影或读取补全没有完成。
type UpdateReconcileError struct {
	cause error
}

func (e *UpdateReconcileError) Error() string {
	if e == nil || e.cause == nil {
		return "Agent 配置已保存，但提交后同步需要 reconcile"
	}
	return fmt.Sprintf("Agent 配置已保存，但提交后同步需要 reconcile: %v", e.cause)
}

func (e *UpdateReconcileError) Unwrap() error {
	if e == nil {
		return nil
	}
	return e.cause
}

// AgentUpdateCommitted 只依据服务层显式提交证据判断，不能根据错误文案猜测。
func AgentUpdateCommitted(err error) bool {
	var committed *UpdateReconcileError
	return errors.As(err, &committed)
}
