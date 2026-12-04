package goal

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/protocol"
)

type objectiveRewriter interface {
	RewriteGoalObjective(context.Context, string, string, string) (string, error)
}

// SetObjectiveRewriter 注入可选的 Goal objective 改写器，用于把 UI 草稿整理成可执行目标。
func (s *Service) SetObjectiveRewriter(rewriter objectiveRewriter) {
	s.rewriter = rewriter
}

func (s *Service) rewriteCreateObjective(ctx context.Context, request protocol.CreateGoalRequest, objective string) (string, map[string]any) {
	metadata := cloneMap(request.Metadata)
	if strings.TrimSpace(request.CreatedBy) == "model" {
		return objective, metadata
	}
	rewritten := s.rewriteObjectiveBestEffort(ctx, request.OwnerUserID, request.SessionKey, objective)
	if rewritten == "" || rewritten == objective {
		return objective, metadata
	}
	if metadata == nil {
		metadata = map[string]any{}
	}
	metadata[protocol.GoalMetadataSourceObjective] = objective
	metadata[protocol.GoalMetadataObjectiveNormalized] = true
	return rewritten, metadata
}

func (s *Service) rewriteUpdateObjective(ctx context.Context, request protocol.UpdateGoalRequest, sessionKey string, objective string, payload map[string]any) (string, map[string]any) {
	rewritten := s.rewriteObjectiveBestEffort(ctx, request.OwnerUserID, sessionKey, objective)
	if rewritten == "" || rewritten == objective {
		return objective, payload
	}
	if payload == nil {
		payload = map[string]any{}
	}
	payload[protocol.GoalMetadataSourceObjective] = objective
	payload[protocol.GoalMetadataObjectiveNormalized] = true
	return rewritten, payload
}

func (s *Service) rewriteObjectiveBestEffort(ctx context.Context, ownerUserID string, sessionKey string, objective string) string {
	if s == nil || s.rewriter == nil {
		return ""
	}
	rewritten, err := s.rewriter.RewriteGoalObjective(ctx, strings.TrimSpace(ownerUserID), strings.TrimSpace(sessionKey), objective)
	if err != nil {
		return ""
	}
	normalized, err := normalizeObjective(rewritten)
	if err != nil {
		return ""
	}
	return normalized
}

type previewFiller interface {
	FillEmptyPreviewFromGoal(context.Context, string, string) error
	ScheduleGoalTitleFromGoal(context.Context, protocol.Goal, string, string)
}

type previewRecoveryFiller interface {
	RepairGoalTitleFromGoal(context.Context, protocol.Goal, string) error
}

// SetPreviewFiller 注入会话预览填充器，用于对齐 Codex create_goal 的空 thread preview 语义。
func (s *Service) SetPreviewFiller(filler previewFiller) {
	if s == nil {
		return
	}
	s.preview = filler
}

func (s *Service) updatePreviewFromGoal(ctx context.Context, item protocol.Goal, ownerUserID string) {
	if s == nil || s.preview == nil {
		return
	}
	sessionKey := strings.TrimSpace(item.SessionKey)
	fallbackTitle := strings.TrimSpace(item.Objective)
	if sessionKey == "" || fallbackTitle == "" {
		return
	}
	_ = s.preview.FillEmptyPreviewFromGoal(ctx, sessionKey, fallbackTitle)
	s.preview.ScheduleGoalTitleFromGoal(ctx, item, ownerUserID, fallbackTitle)
}

// RepairCurrentGoalPreviews replays the idempotent title projection for Goals
// that survived a restart or whose original control response was lost.
func (s *Service) RepairCurrentGoalPreviews(ctx context.Context) error {
	if s == nil || !s.config.GoalEnabled || s.preview == nil {
		return nil
	}
	repairer, ok := s.preview.(previewRecoveryFiller)
	if !ok {
		return nil
	}
	items, err := s.repo.ListCurrentGoals(ctx)
	if err != nil {
		return err
	}
	var repairErrors []error
	for _, item := range items {
		ownerUserID := protocol.GoalMetadataString(item.Metadata, protocol.GoalMetadataOwnerUserID)
		if ownerUserID == "" {
			continue
		}
		if err := repairer.RepairGoalTitleFromGoal(ctx, item, ownerUserID); err != nil {
			repairErrors = append(repairErrors, fmt.Errorf("repair Goal %s preview: %w", item.ID, err))
		}
	}
	return errors.Join(repairErrors...)
}
