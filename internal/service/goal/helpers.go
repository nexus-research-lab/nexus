// INPUT: Goal 校验、metadata 与模板渲染所需的共享值。
// OUTPUT: 无状态的 Goal 领域辅助函数。
// POS: service/goal 内部跨流程复用的最小工具层。
package goal

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"maps"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/nexus-research-lab/nexus/internal/protocol"
)

func (s *Service) ensureEnabled() error {
	if s == nil || s.repo == nil {
		return ErrGoalDisabled
	}
	if !s.config.GoalEnabled {
		return ErrGoalDisabled
	}
	return nil
}

func validateCreateRequest(request protocol.CreateGoalRequest) (string, string, error) {
	sessionKey, err := protocol.RequireStructuredSessionKey(request.SessionKey)
	if err != nil {
		return "", "", fmt.Errorf("%w: %v", ErrGoalInvalidInput, err)
	}
	objective, err := normalizeObjective(request.Objective)
	if err != nil {
		return "", "", err
	}
	return sessionKey, objective, nil
}

func createGoalEventSource(createdBy string) protocol.GoalUpdateSource {
	switch strings.TrimSpace(createdBy) {
	case "model":
		return protocol.GoalUpdateSourceModel
	case "system":
		return protocol.GoalUpdateSourceSystem
	case "external", "app_server":
		return protocol.GoalUpdateSourceExternal
	default:
		return protocol.GoalUpdateSourceUser
	}
}

func normalizeObjective(input string) (string, error) {
	objective := strings.TrimSpace(input)
	if objective == "" {
		return "", newGoalInvalidInputError(goalObjectiveEmptyMessage)
	}
	if utf8.RuneCountInString(objective) > maxGoalObjectiveRunes {
		return "", newGoalInvalidInputError(goalObjectiveTooLongMessage)
	}
	return objective, nil
}

func normalizeCreateBudget(input *int64) (*int64, error) {
	if input == nil {
		return nil, nil
	}
	if *input <= 0 {
		return nil, newGoalInvalidInputError(goalBudgetPositiveMessage)
	}
	value := *input
	return &value, nil
}

func normalizeUpdateBudget(input *int64) (*int64, error) {
	if input == nil {
		return nil, nil
	}
	if *input <= 0 {
		return nil, newGoalInvalidInputError(goalBudgetPositiveMessage)
	}
	value := *input
	return &value, nil
}

func goalTokenBudgetEqual(left *int64, right *int64) bool {
	if left == nil || right == nil {
		return left == nil && right == nil
	}
	return *left == *right
}

func cloneMap(input map[string]any) map[string]any {
	return maps.Clone(input)
}

func advanceObjectiveRevision(item *protocol.Goal) {
	if item == nil {
		return
	}
	item.Metadata = cloneMap(item.Metadata)
	if item.Metadata == nil {
		item.Metadata = map[string]any{}
	}
	item.Metadata[protocol.GoalMetadataObjectiveRevision] = item.ObjectiveRevision() + 1
}

func resetGoalContinuationForObjectiveReplacement(item *protocol.Goal) {
	if item == nil {
		return
	}
	item.ContinuationCount = 0
	item.EmptyProgressCount = 0
	item.Metadata = clearContinuationStoppedByUser(clearContinuationReservations(clearCompletionCommandRetryMetadata(item.Metadata)))
	item.Metadata = cloneMap(item.Metadata)
	delete(item.Metadata, protocol.GoalMetadataObjectiveAlignment)
	delete(item.Metadata, protocol.GoalMetadataBlocker)
}

func canRetargetGoalStatus(status protocol.GoalStatus) bool {
	switch protocol.NormalizeGoalStatus(status) {
	case protocol.GoalStatusActive,
		protocol.GoalStatusPaused,
		protocol.GoalStatusBlocked,
		protocol.GoalStatusUsageLimited:
		return true
	default:
		return false
	}
}

func objectiveRevisionMatches(item protocol.Goal, expected int64) bool {
	return expected <= 0 || item.ObjectiveRevision() == expected
}

func firstExpectedObjectiveRevision(values []int64) int64 {
	if len(values) == 0 {
		return 0
	}
	return values[0]
}

func renderGoalPromptTemplate(template string, values map[string]string) string {
	replacements := make([]string, 0, len(values)*2)
	for key, value := range values {
		replacements = append(replacements, "{{ "+key+" }}", value)
	}
	return strings.NewReplacer(replacements...).Replace(template)
}

func newID(prefix string) string {
	buffer := make([]byte, 10)
	if _, err := rand.Read(buffer); err != nil {
		return fmt.Sprintf("%s_%d", strings.TrimSpace(prefix), time.Now().UnixNano())
	}
	return strings.TrimSpace(prefix) + "_" + hex.EncodeToString(buffer)
}

// Repository 定义 Goal service 依赖的持久化接口。
type Repository interface {
	CreateGoal(context.Context, protocol.Goal) (*protocol.Goal, error)
	CreateGoalWithEvent(context.Context, protocol.Goal, protocol.GoalEvent) (*protocol.Goal, error)
	GetGoal(context.Context, string) (*protocol.Goal, error)
	GetCurrentGoal(context.Context, string) (*protocol.Goal, error)
	ListGoals(context.Context) ([]protocol.Goal, error)
	ListCurrentGoals(context.Context) ([]protocol.Goal, error)
	ListRunnableGoals(context.Context, int) ([]protocol.Goal, error)
	UpdateGoal(context.Context, protocol.Goal, int64) (*protocol.Goal, error)
	UpdateGoalWithEvents(context.Context, protocol.Goal, int64, []protocol.GoalEvent) (*protocol.Goal, error)
	FinalizeGoalUsage(context.Context, protocol.Goal, int64, protocol.GoalEvent) (*protocol.Goal, error)
	DeleteGoal(context.Context, string) (bool, error)
	AppendEvent(context.Context, protocol.GoalEvent) error
	ListEvents(context.Context, string, int) ([]protocol.GoalEvent, error)
}

// continuationPlanRepository is an optional storage capability during rolling
// upgrades. SQL storage implements it; lightweight test repositories retain the
// legacy in-memory reservation behavior until explicitly exercising recovery.
type continuationPlanRepository interface {
	ReserveGoalContinuation(context.Context, protocol.Goal, int64, protocol.GoalEvent, protocol.GoalContinuationPlan) (*protocol.Goal, error)
	GetOpenGoalContinuation(context.Context, string, int64) (*protocol.GoalContinuationPlan, error)
	ClaimGoalContinuation(context.Context, string, time.Time, time.Time) (*protocol.GoalContinuationPlan, error)
	MarkGoalContinuationStarted(context.Context, string, time.Time, time.Time) error
	SettleGoalContinuation(context.Context, string, string, int64, time.Time) error
	RetryGoalContinuation(context.Context, string, string, time.Time, time.Time) error
	ReleaseGoalContinuation(context.Context, protocol.Goal, int64, protocol.GoalEvent, string, time.Time) (*protocol.Goal, error)
}

type continuationDeadlineRepository interface {
	NextGoalContinuationAt(context.Context) (*time.Time, error)
}

var (
	ErrGoalDisabled                 = errors.New("goal feature disabled")
	ErrGoalNotFound                 = errors.New("goal not found")
	ErrGoalConflict                 = errors.New("current goal already exists")
	ErrGoalInvalidInput             = errors.New("goal invalid input")
	ErrGoalInvalidState             = errors.New("goal invalid state")
	ErrGoalForbidden                = errors.New("goal mutation is not allowed for this agent")
	ErrGoalVersionStale             = errors.New("goal version stale")
	ErrGoalRevisionStale            = errors.New("goal objective changed after this round started; this round cannot update the retargeted goal")
	ErrGoalExecutionBindingConflict = errors.New("goal execution binding conflict")
	ErrGoalExecutionNotReady        = errors.New("goal execution completion is not ready")
	ErrGoalAlignmentRefreshRequired = errors.New("goal objective alignment must be refreshed")
	ErrGoalUsageUnavailable         = errors.New("goal usage is unavailable and cannot be finalized authoritatively")
)

var expectedMutationErrors = []error{
	ErrGoalDisabled,
	ErrGoalNotFound,
	ErrGoalInvalidState,
	ErrGoalForbidden,
	ErrGoalVersionStale,
	ErrGoalRevisionStale,
}

// IsExpectedMutationError 识别并发推进和功能关闭产生的可预期结果，调用方无需重复维护哨兵集合。
func IsExpectedMutationError(err error) bool {
	for _, target := range expectedMutationErrors {
		if errors.Is(err, target) {
			return true
		}
	}
	return false
}

// IsAbsent 识别 Goal 功能关闭或目标 Goal 不存在；读取上下文与记录用量的调用方据此静默跳过。
func IsAbsent(err error) bool {
	return errors.Is(err, ErrGoalDisabled) || errors.Is(err, ErrGoalNotFound)
}

// IsInactive 在 IsAbsent 之外还接受 Goal 已离开可计量状态；用于 usage limit 这类尽力标记。
func IsInactive(err error) bool {
	return IsAbsent(err) || errors.Is(err, ErrGoalInvalidState)
}

type goalInvalidInputError struct {
	message string
}

func (err goalInvalidInputError) Error() string {
	return err.message
}

func (err goalInvalidInputError) Is(target error) bool {
	return target == ErrGoalInvalidInput
}

func newGoalInvalidInputError(message string) error {
	if message == "" {
		return ErrGoalInvalidInput
	}
	return goalInvalidInputError{message: message}
}

type goalNotFoundError struct {
	message string
}

func (err goalNotFoundError) Error() string {
	return err.message
}

func (err goalNotFoundError) Is(target error) bool {
	return target == ErrGoalNotFound
}

func newGoalNotFoundError(message string) error {
	if message == "" {
		return ErrGoalNotFound
	}
	return goalNotFoundError{message: message}
}
