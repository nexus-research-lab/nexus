// INPUT: 主智能体某段对话的 session key、该对话最近的可见消息与 owner 的后台模型选择。
// OUTPUT: 「转为项目」用的项目目标草稿：后台模型基于对话摘录写的一段目标描述，不复制 transcript。
// POS: Project 的目标草拟；只读对话、不写库、不改主窗口会话，失败由前端改为手动填写。
package project

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	messageutil "github.com/nexus-research-lab/nexus/internal/message"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	"github.com/nexus-research-lab/nexus/internal/runtime/clientopts"
	"github.com/nexus-research-lab/nexus/internal/service/llm"
	preferencessvc "github.com/nexus-research-lab/nexus/internal/service/preferences"
)

const (
	goalDraftHistoryLimit = 40
	goalDraftHistoryRunes = 24_000
	goalDraftMaxRunes     = 600
	goalDraftTimeout      = 45 * time.Second
	goalDraftSystemPrompt = `你在帮用户把一段对话转成一个长期项目。根据对话写出这个项目的目标。
要求：
1. 用一到三句话说清要做成什么、范围和完成标准；只写对话里用户明确表达或认可的内容，不补充用户没提的方案、期限或范围。
2. 不复述对话过程，不写当前进度，不写待办列表。
3. 使用用户主要使用的语言；专有名词、路径、仓库名原样保留。
4. 只返回目标正文，不要标题、引号、列表前缀或 Markdown。`
)

// ErrGoalDraftUnavailable 表示这段对话不能用来草拟目标：不是主智能体的对话，或还没有可见内容。
var ErrGoalDraftUnavailable = errors.New("project goal draft unavailable")

// SessionHistory 读取会话历史，由 Session 服务实现。
type SessionHistory interface {
	GetSessionMessages(ctx context.Context, sessionKey string) ([]protocol.Message, error)
}

// ModelProviders 把 provider / model 解析为可调用的模型配置。
type ModelProviders interface {
	ResolveLLMConfig(ctx context.Context, provider string, model string) (*clientopts.RuntimeConfig, error)
}

// Preferences 读取 owner 的后台模型选择。
type Preferences interface {
	Get(ctx context.Context, ownerUserID string) (preferencessvc.Preferences, error)
}

type goalDrafting struct {
	sessions  SessionHistory
	providers ModelProviders
	prefs     Preferences
	client    *llm.Client
}

// SetGoalDrafting 注入目标草拟依赖；未注入时草拟直接失败，前端改为手动填写。
func (s *Service) SetGoalDrafting(sessions SessionHistory, providers ModelProviders, prefs Preferences) {
	s.drafting = &goalDrafting{
		sessions:  sessions,
		providers: providers,
		prefs:     prefs,
		client:    llm.NewClient(http.DefaultClient),
	}
}

// DraftGoal 用后台模型把主智能体的一段对话摘要为项目目标。
func (s *Service) DraftGoal(ctx context.Context, sessionKey string) (string, error) {
	if s.drafting == nil || s.mainAgents == nil {
		return "", errors.New("项目目标草拟未配置")
	}
	mainAgent, err := s.mainAgents.GetDefaultAgent(ctx)
	if err != nil {
		return "", err
	}
	parsed := protocol.ParseSessionKey(sessionKey)
	if mainAgent == nil || parsed.IsShared || parsed.AgentID != mainAgent.AgentID {
		return "", ErrGoalDraftUnavailable
	}
	messages, err := s.drafting.sessions.GetSessionMessages(ctx, parsed.Raw)
	if err != nil {
		return "", err
	}
	transcript := messageutil.RecentVisibleTranscript(messages, goalDraftHistoryLimit, goalDraftHistoryRunes)
	if transcript == "" {
		return "", ErrGoalDraftUnavailable
	}
	config, err := s.goalDraftModel(ctx, mainAgent)
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(ctx, goalDraftTimeout)
	defer cancel()
	text, err := s.drafting.client.GenerateText(ctx, llm.GenerateTextRequest{
		Config:           config,
		System:           goalDraftSystemPrompt,
		Messages:         []llm.Message{{Role: "user", Content: "对话：\n" + transcript}},
		MaxTokens:        2048,
		Temperature:      0,
		DisableReasoning: true,
	})
	if err != nil {
		return "", err
	}
	goal := cleanGoalDraft(text)
	if goal == "" {
		return "", errors.New("项目目标草拟返回为空")
	}
	return goal, nil
}

// goalDraftModel 优先用 owner 的后台模型，未设置时退回主智能体自己的模型。
func (s *Service) goalDraftModel(ctx context.Context, mainAgent *protocol.Agent) (*clientopts.RuntimeConfig, error) {
	provider := strings.TrimSpace(mainAgent.Options.Provider)
	model := strings.TrimSpace(mainAgent.Options.Model)
	if s.drafting.prefs != nil {
		prefs, err := s.drafting.prefs.Get(ctx, authctx.OwnerUserID(ctx))
		if err != nil {
			return nil, err
		}
		background := prefs.DefaultBackgroundModelSelection
		if strings.TrimSpace(background.Provider) != "" && strings.TrimSpace(background.Model) != "" {
			provider, model = strings.TrimSpace(background.Provider), strings.TrimSpace(background.Model)
		}
	}
	return s.drafting.providers.ResolveLLMConfig(ctx, provider, model)
}

func cleanGoalDraft(raw string) string {
	value := strings.TrimSpace(strings.Trim(strings.TrimSpace(raw), "`"))
	value = strings.TrimSpace(strings.Trim(value, "\"'“”‘’"))
	if utf8.RuneCountInString(value) > goalDraftMaxRunes {
		value = strings.TrimSpace(string([]rune(value)[:goalDraftMaxRunes]))
	}
	return value
}
