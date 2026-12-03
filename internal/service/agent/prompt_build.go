// INPUT: Agent 配置、workspace 提示文件、运行时身份，以及项目协调者的工作目录与记忆目录。
// OUTPUT: Agent 基础提示与身份画像（主智能体另按主窗口 / 项目协调者追加语境段）；workspace 人设文件名单（nxs 按名加载）及其逐轮渲染退路。
// POS: Agent 服务的运行时 prompt 装配入口。
package agent

import (
	"context"
	_ "embed"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/config"
	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	"github.com/nexus-research-lab/nexus/internal/infra/confinedfs"
	"github.com/nexus-research-lab/nexus/internal/infra/textutil"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	workspacestore "github.com/nexus-research-lab/nexus/internal/storage/workspace"
)

//go:embed prompt_base.md
var defaultBaseSystemPrompt string

//go:embed prompt_main_agent.md
var defaultMainAgentSystemPrompt string

// 主智能体按所在对话追加一段语境：主窗口负责分流，项目协调者就地在工作目录干活。
//
//go:embed prompt_main_window.md
var mainWindowPrompt string

//go:embed prompt_project_coordinator.md
var projectCoordinatorPrompt string

//go:embed prompt_project_thread.md
var projectThreadPrompt string

var defaultWorkspacePromptFiles = []string{
	"USER.md",
	"SOUL.md",
	"TOOLS.md",
}

var mainAgentWorkspacePromptFiles = []string{
	"USER.md",
}

type promptBuilder struct {
	config config.Config
}

// ProjectCoordinatorPrompt 是项目对话提示词需要的项目路径；随项目稳定，不随轮次变化，不破坏 prompt cache。
// Thread 为真时是项目里的一条线程：换成线程语境，项目记忆只读。
type ProjectCoordinatorPrompt struct {
	WorkDir   string
	MemoryDir string
	Thread    bool
}

// BuildRuntimePrompt 构建运行时附加提示词；主智能体在这里拿到主窗口语境。
func (s *Service) BuildRuntimePrompt(ctx context.Context, agentValue *protocol.Agent) (string, error) {
	if s == nil || s.prompts == nil {
		return "", nil
	}
	return s.prompts.Build(ctx, agentValue, nil)
}

// BuildProjectCoordinatorPrompt 构建项目协调者的附加提示词：主智能体人设加项目语境，工作目录换成项目目录。
func (s *Service) BuildProjectCoordinatorPrompt(ctx context.Context, agentValue *protocol.Agent, project ProjectCoordinatorPrompt) (string, error) {
	if s == nil || s.prompts == nil {
		return "", nil
	}
	return s.prompts.Build(ctx, agentValue, &project)
}

// BuildRuntimeUserMessageSuffixForContext 按用户偏好构建指定情绪上下文的动态上下文。
func (s *Service) BuildRuntimeUserMessageSuffixForContext(
	ctx context.Context,
	agentValue *protocol.Agent,
	emotionContextID string,
	emotionEnabled bool,
) string {
	if s == nil || s.prompts == nil || !emotionEnabled {
		return ""
	}
	return s.prompts.BuildUserMessageSuffix(ctx, agentValue, emotionContextID)
}

type promptBuildScope struct {
	isMainAgent   bool
	ownerUserID   string
	workspacePath string
	workspaceRoot string
	// project 只在项目协调者时非空：对模型展示的工作目录换成项目目录，人设文件仍从 Agent workspace 读。
	project *ProjectCoordinatorPrompt
}

func newPromptBuilder(cfg config.Config) *promptBuilder {
	return &promptBuilder{config: cfg}
}

// Build 构建运行时附加系统提示词；project 非空时是项目协调者。
func (b *promptBuilder) Build(ctx context.Context, agentValue *protocol.Agent, project *ProjectCoordinatorPrompt) (string, error) {
	if agentValue == nil {
		return "", nil
	}

	scope := b.newBuildScope(agentValue)
	scope.project = project
	sections := make([]string, 0, 8)
	sections = appendPromptSection(sections, b.loadStaticPrompt(scope))
	sections = appendPromptSection(sections, scope.conversationPrompt())
	sections = appendPromptSection(sections, buildRuntimeScopeSection(ctx, agentValue.OwnerUserID))
	for _, section := range buildAgentProfileSections(agentValue, scope) {
		sections = appendPromptSection(sections, section)
	}
	if len(sections) == 0 {
		return "", nil
	}
	return strings.Join(sections, "\n\n---\n\n"), nil
}

// WorkspaceInstructions 返回交给 runtime 指令加载的工作区文件，以及非 nxs runtime 的逐轮渲染退路。
// nxs 与 Claude Code 对 CLAUDE.md 的处理一致：进程启动时加载、compact 后重载、放进首条消息的提醒里，
// 文件被改写不会让 system prompt 逐轮翻转、整段 prompt cache 失效。
func (s *Service) WorkspaceInstructions(agentValue *protocol.Agent) ([]string, func() (string, error)) {
	if s == nil || s.prompts == nil || agentValue == nil {
		return nil, nil
	}
	scope := s.prompts.newBuildScope(agentValue)
	render := func() (string, error) {
		sections, err := loadWorkspacePromptSections(scope)
		if err != nil {
			return "", err
		}
		return strings.Join(sections, "\n\n---\n\n"), nil
	}
	return scope.workspaceInstructionFiles(), render
}

func (b *promptBuilder) newBuildScope(agentValue *protocol.Agent) promptBuildScope {
	workspacePath := strings.TrimSpace(agentValue.WorkspacePath)
	if workspacePath == "" {
		workspacePath = ResolveWorkspacePath(b.config, agentValue.OwnerUserID, agentValue.AgentID)
	}
	return promptBuildScope{
		isMainAgent:   isMainAgentPrompt(agentValue, b.config.DefaultAgentID),
		ownerUserID:   strings.TrimSpace(agentValue.OwnerUserID),
		workspacePath: workspacePath,
		workspaceRoot: strings.TrimSpace(b.config.WorkspacePath),
	}
}

func (b *promptBuilder) loadStaticPrompt(scope promptBuildScope) string {
	if scope.isMainAgent {
		return textutil.FirstNonEmpty(b.config.MainAgentSystemPrompt, defaultMainAgentSystemPrompt)
	}
	return textutil.FirstNonEmpty(b.config.BaseSystemPrompt, defaultBaseSystemPrompt)
}

// conversationPrompt 是主智能体所在对话的语境段；普通 Agent 没有。
func (scope promptBuildScope) conversationPrompt() string {
	switch {
	case !scope.isMainAgent:
		return ""
	case scope.project != nil && scope.project.Thread:
		return projectThreadPrompt
	case scope.project != nil:
		return projectCoordinatorPrompt
	default:
		return mainWindowPrompt
	}
}

func (scope promptBuildScope) workspacePromptFiles() []string {
	if scope.isMainAgent {
		return mainAgentWorkspacePromptFiles
	}
	return defaultWorkspacePromptFiles
}

// workspaceInstructionFiles 在人设文件前加上 Agent 档案 AGENTS.md；主智能体刻意没有该文件。
func (scope promptBuildScope) workspaceInstructionFiles() []string {
	files := scope.workspacePromptFiles()
	if scope.isMainAgent {
		return slices.Clone(files)
	}
	return append([]string{agentProfileFilePath}, files...)
}

func appendPromptSection(sections []string, section string) []string {
	section = strings.TrimSpace(section)
	if section == "" {
		return sections
	}
	return append(sections, section)
}

func isMainAgentPrompt(agentValue *protocol.Agent, defaultAgentID string) bool {
	if agentValue == nil {
		return false
	}
	return agentValue.IsMain || strings.TrimSpace(agentValue.AgentID) == strings.TrimSpace(defaultAgentID)
}

// buildRuntimeScopeSection 只用 Agent owner 这一会话级稳定身份描述作用域。
// 不读取请求主体的 username 等字段：同一会话会被 WebSocket、IM、定向唤醒、自动化等不同入口驱动，
// 入口不同会让 system prompt 逐轮翻转，整段 prompt cache 随之失效。
func buildRuntimeScopeSection(ctx context.Context, ownerUserID string) string {
	userID := strings.TrimSpace(ownerUserID)
	if userID == "" {
		userID, _ = authctx.CurrentUserID(ctx)
	}
	state, hasState := authctx.StateFromContext(ctx)

	lines := []string{"## Runtime Scope"}
	switch {
	case userID != "":
		lines = append(lines,
			"Mode: multi-user user scope",
			"Current user_id: "+userID,
			"Scope: this user only.",
		)
	case hasState && state.AuthRequired:
		lines = append(lines, "Mode: authenticated system scope")
	default:
		lines = append(lines,
			"Mode: single-user system scope",
			"Current principal: "+authctx.SystemUserID,
		)
	}
	lines = append(lines,
		"Temporary files: use $TMPDIR for private data; /tmp is a shared compatibility directory and must not contain secrets.",
	)
	return strings.Join(lines, "\n")
}

func buildAgentProfileSections(agentValue *protocol.Agent, scope promptBuildScope) []string {
	if agentValue == nil {
		return nil
	}
	agentID := strings.TrimSpace(agentValue.AgentID)
	identityName := strings.TrimSpace(agentValue.Name)
	if identityName == "" {
		identityName = agentID
	}

	lines := []string{"## Agent Identity"}
	if identityName != "" || agentID != "" {
		lines = append(lines, fmt.Sprintf("Identity: %s (%s)", identityName, agentID))
	}
	switch {
	case scope.project != nil && scope.project.Thread:
		lines = append(lines,
			"WORKING DIRECTORY: "+strings.TrimSpace(scope.project.WorkDir),
			"PROJECT MEMORY (read-only): "+strings.TrimSpace(scope.project.MemoryDir),
			"Write only inside WORKING DIRECTORY.",
		)
	case scope.project != nil:
		lines = append(lines,
			"WORKING DIRECTORY: "+strings.TrimSpace(scope.project.WorkDir),
			"PROJECT MEMORY: "+strings.TrimSpace(scope.project.MemoryDir),
			"Write only inside WORKING DIRECTORY and PROJECT MEMORY.",
		)
	case strings.TrimSpace(scope.workspacePath) != "":
		lines = append(lines, "WORKING DIRECTORY: "+strings.TrimSpace(scope.workspacePath))
	}
	sections := []string{strings.Join(lines, "\n")}

	description := strings.TrimSpace(agentValue.Description)
	vibeTags := compactStringValues(agentValue.VibeTags)
	if description == "" && len(vibeTags) == 0 {
		return sections
	}

	lines = []string{"## Agent Profile"}
	if description != "" {
		lines = append(lines, "Description: "+description)
	}
	if len(vibeTags) > 0 {
		lines = append(lines, "Vibe Tags: "+strings.Join(vibeTags, ", "))
	}
	return append(sections, strings.Join(lines, "\n"))
}

func compactStringValues(values []string) []string {
	result := make([]string, 0, len(values))
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value == "" {
			continue
		}
		result = append(result, value)
	}
	return result
}

func loadWorkspacePromptSections(scope promptBuildScope) ([]string, error) {
	if strings.TrimSpace(scope.workspacePath) == "" {
		return nil, nil
	}
	files := scope.workspacePromptFiles()
	sections := make([]string, 0, len(files))
	for _, fileName := range files {
		content, err := readOptionalWorkspacePromptFile(scope, fileName)
		if err != nil {
			return nil, err
		}
		sections = appendPromptSection(sections, formatWorkspacePromptSection(fileName, content))
	}
	return sections, nil
}

func readOptionalWorkspacePromptFile(
	scope promptBuildScope,
	fileName string,
) (string, error) {
	root, err := openPromptWorkspace(scope)
	if err != nil {
		if os.IsNotExist(err) {
			return "", nil
		}
		return "", err
	}
	defer root.Close()
	content, err := root.ReadFile(filepath.ToSlash(fileName))
	if err != nil {
		if os.IsNotExist(err) {
			return "", nil
		}
		return "", err
	}
	return strings.TrimSpace(string(content)), nil
}

func openPromptWorkspace(scope promptBuildScope) (*confinedfs.Root, error) {
	if scope.ownerUserID != "" {
		return workspacestore.New(scope.workspaceRoot).OpenOwnerWorkspacePath(
			scope.ownerUserID,
			scope.workspacePath,
			false,
		)
	}
	return confinedfs.Open(strings.TrimSpace(scope.workspacePath))
}

// formatWorkspacePromptSection 在运行时提示词边界注入来源文件名，避免污染用户实际模板。
func formatWorkspacePromptSection(fileName string, content string) string {
	fileName = strings.TrimSpace(fileName)
	content = strings.TrimSpace(content)
	if fileName == "" || content == "" {
		return content
	}
	heading := "# " + fileName
	if content == heading || strings.HasPrefix(content, heading+"\n") {
		return content
	}
	return heading + "\n\n" + content
}

// BuildUserMessageSuffix 构建追加到最后一条用户消息后的动态上下文。
func (b *promptBuilder) BuildUserMessageSuffix(ctx context.Context, agentValue *protocol.Agent, emotionContextID string) string {
	scope := promptBuildScope{}
	if agentValue != nil {
		scope = b.newBuildScope(agentValue)
	}
	// 时间不再由本层注入：runtime（nexus-agent-sdk-go）的基础提示已含权威时间，
	// 且秒级时间戳会污染 prompt 前缀缓存。此处只保留情绪态。
	emotionView := loadRuntimeEmotionViewForScope(scope, emotionContextID, time.Now())
	sections := make([]string, 0, 1)
	sections = appendPromptSection(sections, buildRuntimeEmotionSection(agentValue, emotionView))
	if len(sections) == 0 {
		return ""
	}
	return strings.Join([]string{
		"<nexus_runtime_context>",
		strings.Join(sections, "\n\n"),
		"</nexus_runtime_context>",
	}, "\n")
}

func loadRuntimeEmotionViewForScope(
	scope promptBuildScope,
	contextID string,
	now time.Time,
) RuntimeEmotionView {
	state := defaultRuntimeEmotionState(now)
	if strings.TrimSpace(scope.workspacePath) != "" {
		root, err := openPromptWorkspace(scope)
		if err == nil {
			state = loadRuntimeEmotionStateAt(root, now)
			_ = root.Close()
		}
	}
	return buildRuntimeEmotionView(scope.workspacePath, state, contextID, now)
}

func buildRuntimeEmotionSection(agentValue *protocol.Agent, view RuntimeEmotionView) string {
	name := agentValueName(agentValue)
	if name == "" {
		name = "Nexus"
	}
	lines := []string{
		"## Emotion State",
		fmt.Sprintf("Base: %s (energy %d/10, valence %d/10) - %s", view.Base.Mood, view.Base.Energy, view.Base.Valence, view.Base.Description),
	}
	if view.Context != nil {
		lines = append(lines, fmt.Sprintf("Context: %s (valence %d/10) - %s", view.Context.Mood, view.Context.Valence, view.Context.Trigger))
	}
	lines = append(lines,
		fmt.Sprintf("Composite: %s (energy %d/10, valence %d/10) - %s", view.Composite.Mood, view.Composite.Energy, view.Composite.Valence, view.Composite.Description),
		fmt.Sprintf("Fatigue: %s (%d/100)", view.Fatigue.Status, view.Fatigue.Level),
	)
	return strings.Join(lines, "\n")
}

func agentValueName(agentValue *protocol.Agent) string {
	if agentValue == nil {
		return ""
	}
	if name := strings.TrimSpace(agentValue.Name); name != "" {
		return name
	}
	return strings.TrimSpace(agentValue.AgentID)
}
