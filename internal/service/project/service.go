// INPUT: owner 作用域内的创建、修改（带 revision）、删除请求。
// OUTPUT: protocol.ProjectView（含协调者 session key）；工作目录、指令长度与状态非法时返回可映射为 4xx 的哨兵错误；状态变化交给 coordinator.go 作用到协调者。
// POS: Project 领域入口；HTTP 与以后的协调者工具共用，所有读写按 owner 鉴权。
package project

import (
	"context"
	"errors"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	"github.com/nexus-research-lab/nexus/internal/infra/logx"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	projectstore "github.com/nexus-research-lab/nexus/internal/storage/project"
)

var (
	// ErrNotFound 表示 owner 下没有该项目或条目。
	ErrNotFound = projectstore.ErrNotFound
	// ErrRevisionConflict 表示修改基于的 revision 已过期。
	ErrRevisionConflict = projectstore.ErrRevisionConflict
	// ErrWorkDirTaken 表示同一 owner 下已有项目使用该工作目录。
	ErrWorkDirTaken = projectstore.ErrWorkDirTaken
	// ErrInvalidInput 表示名称、指令、状态或设置不合法。
	ErrInvalidInput = errors.New("invalid project input")
)

const nameMaxRunes = 120

// Service 是 Project 领域服务。
type Service struct {
	repo         *projectstore.Repository
	now          func() time.Time
	appMode      string
	mainAgents   MainAgents
	coordinators Coordinators
	tasks        CoordinatorTasks
	threads      Threads
}

// NewService 创建 Project 服务。
func NewService(repo *projectstore.Repository) *Service {
	return &Service{repo: repo, now: func() time.Time { return time.Now().UTC() }}
}

// SetAppMode 注入当前运行形态（如 desktop），供本机文件定位等桌面专用能力判定。
func (s *Service) SetAppMode(appMode string) {
	s.appMode = strings.TrimSpace(appMode)
}

// CreateInput 是新建项目的输入；WorkDir 必填，Name 为空时取目录名。
type CreateInput struct {
	WorkDir      string
	Name         string
	Goal         string
	Instructions string
	Settings     protocol.ProjectSettings
}

// UpdateInput 是 PATCH 输入；nil 字段保持不变，Revision 必须等于当前 revision。
type UpdateInput struct {
	Revision     int64
	WorkDir      *string
	Name         *string
	Goal         *string
	Instructions *string
	Status       *protocol.ProjectStatus
	Settings     *protocol.ProjectSettings
}

// Create 规范化工作目录、建状态目录并落库。
func (s *Service) Create(ctx context.Context, input CreateInput) (protocol.ProjectView, error) {
	ownerUserID := authctx.OwnerUserID(ctx)
	workDir, err := s.resolveWorkDir(ctx, ownerUserID, input.WorkDir)
	if err != nil {
		return protocol.ProjectView{}, err
	}
	name := input.Name
	if name == "" {
		name = filepath.Base(workDir)
	}
	if err = validate(name, input.Instructions, input.Settings); err != nil {
		return protocol.ProjectView{}, err
	}
	now := s.now()
	value := projectstore.Project{
		ProjectID:      protocol.NewProjectID(),
		OwnerUserID:    ownerUserID,
		WorkDir:        workDir,
		Name:           name,
		Goal:           input.Goal,
		Instructions:   input.Instructions,
		Status:         protocol.ProjectStatusActive,
		WorkDirState:   protocol.ProjectWorkDirOK,
		Settings:       input.Settings,
		ConversationID: protocol.NewProjectConversationID(),
		Revision:       1,
		CreatedAt:      now,
		UpdatedAt:      now,
	}
	if err = ensureStateDir(ownerUserID, value.ProjectID); err != nil {
		return protocol.ProjectView{}, err
	}
	if err = s.repo.Create(ctx, value); err != nil {
		s.removeStateDir(ctx, ownerUserID, value.ProjectID)
		return protocol.ProjectView{}, err
	}
	view := projectView(value, s.mainAgentID(ctx))
	s.prepareCoordinator(ctx, value, view.CoordinatorSessionKey)
	return view, nil
}

// List 返回 owner 的项目；includeArchived 为 false 时隐藏已归档的。
func (s *Service) List(ctx context.Context, includeArchived bool) ([]protocol.ProjectView, error) {
	ownerUserID := authctx.OwnerUserID(ctx)
	values, err := s.repo.List(ctx, ownerUserID)
	if err != nil {
		return nil, err
	}
	result := make([]protocol.ProjectView, 0, len(values))
	mainAgentID := s.mainAgentID(ctx)
	for _, value := range values {
		if value.Status == protocol.ProjectStatusArchived && !includeArchived {
			continue
		}
		result = append(result, projectView(s.refreshWorkDirState(ctx, value), mainAgentID))
	}
	return result, nil
}

// Get 读取一个项目，顺带探测工作目录是否还在，并补建存量项目缺少的协调者会话。
func (s *Service) Get(ctx context.Context, projectID string) (protocol.ProjectView, error) {
	value, err := s.repo.Get(ctx, authctx.OwnerUserID(ctx), projectID)
	if err != nil {
		return protocol.ProjectView{}, err
	}
	value = s.refreshWorkDirState(ctx, value)
	view := projectView(value, s.mainAgentID(ctx))
	s.prepareCoordinator(ctx, value, view.CoordinatorSessionKey)
	return view, nil
}

// Update 在 revision 匹配时应用 PATCH；改工作目录同样校验规则与唯一性，校验通过即恢复为 ok。
func (s *Service) Update(ctx context.Context, projectID string, input UpdateInput) (protocol.ProjectView, error) {
	ownerUserID := authctx.OwnerUserID(ctx)
	value, err := s.repo.Get(ctx, ownerUserID, projectID)
	if err != nil {
		return protocol.ProjectView{}, err
	}
	before := value
	if input.WorkDir != nil {
		if value.WorkDir, err = s.resolveWorkDir(ctx, ownerUserID, *input.WorkDir); err != nil {
			return protocol.ProjectView{}, err
		}
		value.WorkDirState = protocol.ProjectWorkDirOK
	}
	if input.Name != nil {
		value.Name = *input.Name
	}
	if input.Goal != nil {
		value.Goal = *input.Goal
	}
	if input.Instructions != nil {
		value.Instructions = *input.Instructions
	}
	if input.Settings != nil {
		value.Settings = *input.Settings
	}
	if input.Status != nil {
		if !validStatus(*input.Status) {
			return protocol.ProjectView{}, ErrInvalidInput
		}
		value.Status = *input.Status
	}
	if err = validate(value.Name, value.Instructions, value.Settings); err != nil {
		return protocol.ProjectView{}, err
	}
	updated, err := s.repo.Update(ctx, value, input.Revision)
	if err != nil {
		return protocol.ProjectView{}, err
	}
	s.applyLifecycle(ctx, before, updated)
	return projectView(updated, s.mainAgentID(ctx)), nil
}

// Delete 先删定时任务、撤销协调者待处理事件，再删除项目记录、项目状态目录与附加文件；用户的工作目录原样保留。
func (s *Service) Delete(ctx context.Context, projectID string) error {
	ownerUserID := authctx.OwnerUserID(ctx)
	value, err := s.repo.Get(ctx, ownerUserID, projectID)
	if err != nil {
		return err
	}
	if err = s.retireCoordinator(ctx, value); err != nil {
		return err
	}
	if err := s.repo.Delete(ctx, ownerUserID, projectID); err != nil {
		return err
	}
	s.removeStateDir(ctx, ownerUserID, projectID)
	return nil
}

// removeStateDir 在记录已删除后清理状态目录；失败只记日志，残留目录不再被任何记录引用。
func (s *Service) removeStateDir(ctx context.Context, ownerUserID string, projectID string) {
	if err := removeStateDir(ownerUserID, projectID); err != nil {
		logx.FromContext(ctx).Warn("清理 Project 状态目录失败", "project_id", projectID, "err", err)
	}
}

func validate(name string, instructions string, settings protocol.ProjectSettings) error {
	if name == "" || utf8.RuneCountInString(name) > nameMaxRunes || strings.ContainsAny(name, "\r\n") {
		return ErrInvalidInput
	}
	if utf8.RuneCountInString(instructions) > protocol.ProjectInstructionsMaxRunes {
		return ErrInvalidInput
	}
	if settings.ThreadMaxConcurrency < 0 {
		return ErrInvalidInput
	}
	return nil
}

func validStatus(status protocol.ProjectStatus) bool {
	switch status {
	case protocol.ProjectStatusActive, protocol.ProjectStatusPaused, protocol.ProjectStatusArchived:
		return true
	default:
		return false
	}
}

func projectView(value projectstore.Project, mainAgentID string) protocol.ProjectView {
	return protocol.ProjectView{
		CoordinatorSessionKey: coordinatorSessionKey(mainAgentID, value),
		ProjectID:             value.ProjectID,
		Name:                  value.Name,
		WorkDir:               value.WorkDir,
		WorkDirState:          value.WorkDirState,
		Goal:                  value.Goal,
		Instructions:          value.Instructions,
		Status:                value.Status,
		Settings:              value.Settings,
		Revision:              value.Revision,
		CreatedAt:             value.CreatedAt,
		UpdatedAt:             value.UpdatedAt,
	}
}
