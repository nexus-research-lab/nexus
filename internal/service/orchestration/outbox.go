// INPUT: 各类 orchestration outbox（work dispatch / review dispatch / cancellation）的 list/claim/deliver/retry 函数。
// OUTPUT: 统一的 lease 领取、session 失效通知、重试退避与批次统计循环。
// POS: orchestration service 侧三条 outbox 消费链的共享执行引擎。
package orchestration

import (
	"context"
	"errors"
	"strings"
	"time"

	orchestrationstore "github.com/nexus-research-lab/nexus/internal/storage/orchestration"
)

const defaultOutboxLeaseTTL = 30 * time.Second

type outboxDrainSpec[Item any, Outcome any] struct {
	workerID       string
	workerErr      string
	limit          int
	list           func(context.Context, int) ([]Item, error)
	idAndVersion   func(Item) (id string, version int64, executionID string)
	claim          func(context.Context, string, int64, string, time.Duration) (*Item, error)
	deliver        func(context.Context, *Item) (Outcome, error)
	onRetry        func()
	onOutcome      func(Outcome)
	onClaimedCount func()
}

func drainOutbox[Item any, Outcome any](
	ctx context.Context,
	s *Service,
	spec outboxDrainSpec[Item, Outcome],
) error {
	workerID := strings.TrimSpace(spec.workerID)
	if workerID == "" {
		return errors.New(spec.workerErr)
	}
	candidates, err := spec.list(ctx, spec.limit)
	if err != nil {
		return err
	}
	for _, candidate := range candidates {
		id, version, executionID := spec.idAndVersion(candidate)
		claimed, claimErr := spec.claim(ctx, id, version, workerID, defaultOutboxLeaseTTL)
		if errors.Is(claimErr, orchestrationstore.ErrDispatchLease) {
			continue
		}
		if claimErr != nil {
			return claimErr
		}
		if claimed == nil {
			continue
		}
		spec.onClaimedCount()
		// Claim 本身是持久化状态，必须立即触发 execution 投影失效。
		s.invalidateExecutionID(ctx, executionID)
		outcome, deliveryErr := spec.deliver(ctx, claimed)
		if deliveryErr != nil {
			spec.onRetry()
			s.invalidateExecutionID(ctx, executionID)
			continue
		}
		spec.onOutcome(outcome)
		s.invalidateExecutionID(ctx, executionID)
	}
	return nil
}

func (s *Service) retryOutboxError(
	ctx context.Context,
	attempts int,
	cause error,
	retry func(context.Context, time.Time, string) error,
) error {
	delay := time.Second << min(attempts-1, 6)
	if retryErr := retry(ctx, s.now().UTC().Add(delay), cause.Error()); retryErr != nil {
		return errors.Join(cause, retryErr)
	}
	return cause
}
