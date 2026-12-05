// INPUT: Dispatch / ReviewDispatch / CancellationDispatch 三类 lease outbox 的表结构与状态谓词。
// OUTPUT: 统一的 list / claim / retry / get / delivered / cancel CAS 引擎。
// POS: 三套 outbox 共享同一套租约状态机，各自文件仅保留领域规范化与副作用逻辑。
package orchestration

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/storage"
)

type outboxSpec[T any] struct {
	table           string
	idCol           string
	alias           string
	selectFn        func(*Repository, string) string
	scanFn          func(storage.RowScanner) (T, error)
	listFromExtra   string
	listExtraWhere  string
	claimExtraWhere string
	pendingStatuses string // 如 "'pending', 'failed'" 或 "'pending'"
	maxListLimit    int    // <=0 表示不截断上限
	clearErrOnClaim bool
	requireLeaseExp bool // claim/list 检查 lease_expires_at IS NOT NULL
	isRetryTerminal func(T) bool
}

func getOutbox[T any](ctx context.Context, r *Repository, q sqlQueryer, spec outboxSpec[T], id string) (*T, error) {
	return storage.QueryOne(ctx, q, r.dialect,
		spec.selectFn(r, "")+` FROM `+spec.table+` WHERE `+spec.idCol+` = ?`,
		spec.scanFn, strings.TrimSpace(id),
	)
}

func listAvailableOutbox[T any](ctx context.Context, r *Repository, spec outboxSpec[T], limit int) ([]T, error) {
	if limit <= 0 {
		limit = 32
	}
	if spec.maxListLimit > 0 && limit > spec.maxListLimit {
		limit = spec.maxListLimit
	}
	now := r.currentTime()
	a := spec.alias
	leaseCheck := a + `.lease_expires_at <= ?`
	if spec.requireLeaseExp {
		leaseCheck = a + `.lease_expires_at IS NOT NULL AND ` + leaseCheck
	}
	where := `(` + a + `.status IN (` + spec.pendingStatuses + `) AND ` + a + `.available_at <= ?) OR (` + a + `.status = 'claimed' AND ` + leaseCheck + `)`
	if spec.listExtraWhere != "" {
		where = spec.listExtraWhere + ` AND (` + where + `)`
	}
	query := spec.selectFn(r, a+".") +
		` FROM ` + spec.table + ` ` + a + ` ` + spec.listFromExtra +
		` WHERE ` + where +
		` ORDER BY ` + a + `.available_at, ` + a + `.created_at, ` + a + `.` + spec.idCol +
		` LIMIT ?`
	return storage.QueryAll(ctx, r.db, r.dialect, query, spec.scanFn, r.timestamp(now), r.timestamp(now), limit)
}

func claimOutbox[T any](
	ctx context.Context,
	r *Repository,
	spec outboxSpec[T],
	id string,
	expectedVersion int64,
	leaseOwner string,
	leaseDuration time.Duration,
	invariantMsg string,
) (*T, error) {
	id = strings.TrimSpace(id)
	leaseOwner = strings.TrimSpace(leaseOwner)
	if id == "" || leaseOwner == "" || expectedVersion <= 0 {
		return nil, fmt.Errorf("%w: %s", ErrInvariant, invariantMsg)
	}
	if leaseDuration <= 0 {
		leaseDuration = 30 * time.Second
	}
	now := r.currentTime()
	setLastErr := ""
	if spec.clearErrOnClaim {
		setLastErr = ", last_error = NULL"
	}
	leaseCheck := `lease_expires_at <= ?`
	if spec.requireLeaseExp {
		leaseCheck = `lease_expires_at IS NOT NULL AND ` + leaseCheck
	}
	extra := ""
	if spec.claimExtraWhere != "" {
		extra = ` AND ` + spec.claimExtraWhere
	}
	affected, err := r.execAffected(ctx, r.db, `
UPDATE `+spec.table+`
SET status = 'claimed',
    delivery_attempts = delivery_attempts + 1,
    version = version + 1,
    lease_owner = ?,
    lease_expires_at = ?,
    claimed_at = ?,
    updated_at = ?`+setLastErr+`
WHERE `+spec.idCol+` = ?
  AND version = ?`+extra+`
  AND (
      (status IN (`+spec.pendingStatuses+`) AND available_at <= ?)
      OR (status = 'claimed' AND `+leaseCheck+`)
  )`,
		leaseOwner, r.timestamp(now.Add(leaseDuration)), r.timestamp(now), r.timestamp(now),
		id, expectedVersion, r.timestamp(now), r.timestamp(now),
	)
	if err != nil {
		return nil, err
	}
	if affected != 1 {
		return nil, ErrDispatchLease
	}
	item, err := getOutbox(ctx, r, r.db, spec, id)
	if err != nil {
		return nil, err
	}
	if item == nil {
		return nil, ErrDispatchLease
	}
	return item, nil
}

func retryOutbox[T any](
	ctx context.Context,
	r *Repository,
	spec outboxSpec[T],
	id string,
	expectedVersion int64,
	leaseOwner string,
	retryAt time.Time,
	cause string,
	invariantMsg string,
) (*T, error) {
	id = strings.TrimSpace(id)
	leaseOwner = strings.TrimSpace(leaseOwner)
	cause = strings.TrimSpace(cause)
	if id == "" || leaseOwner == "" || expectedVersion <= 0 || cause == "" {
		return nil, fmt.Errorf("%w: %s", ErrInvariant, invariantMsg)
	}
	now := r.currentTime()
	if retryAt.IsZero() || retryAt.Before(now) {
		retryAt = now
	}
	affected, err := r.execAffected(ctx, r.db, `
UPDATE `+spec.table+`
SET status = 'pending',
    version = version + 1,
    available_at = ?,
    lease_owner = NULL,
    lease_expires_at = NULL,
    updated_at = ?,
    last_error = ?
WHERE `+spec.idCol+` = ?
  AND version = ?
  AND status = 'claimed'
  AND lease_owner = ?`,
		r.timestamp(retryAt), r.timestamp(now), cause,
		id, expectedVersion, leaseOwner,
	)
	if err != nil {
		return nil, err
	}
	if affected != 1 {
		current, getErr := getOutbox(ctx, r, r.db, spec, id)
		if getErr != nil {
			return nil, getErr
		}
		if current != nil && spec.isRetryTerminal(*current) {
			return current, nil
		}
		return nil, ErrDispatchLease
	}
	return getOutbox(ctx, r, r.db, spec, id)
}

func markDeliveredOutbox[T any](
	ctx context.Context,
	r *Repository,
	spec outboxSpec[T],
	id string,
	expectedVersion int64,
	leaseOwner string,
	handoffArg any,
	queueItemArg any,
	isSameReceipt func(T) bool,
) (*T, error) {
	now := r.currentTime()
	affected, err := r.execAffected(ctx, r.db, `
UPDATE `+spec.table+`
SET status = 'delivered',
    version = version + 1,
    handoff_id = ?,
    queue_item_id = ?,
    lease_owner = NULL,
    lease_expires_at = NULL,
    delivered_at = ?,
    updated_at = ?,
    last_error = NULL
WHERE `+spec.idCol+` = ?
  AND version = ?
  AND status = 'claimed'
  AND lease_owner = ?`,
		handoffArg, queueItemArg, r.timestamp(now), r.timestamp(now),
		id, expectedVersion, leaseOwner,
	)
	if err != nil {
		return nil, err
	}
	if affected == 1 {
		return getOutbox(ctx, r, r.db, spec, id)
	}
	current, getErr := getOutbox(ctx, r, r.db, spec, id)
	if getErr != nil {
		return nil, getErr
	}
	if current != nil && isSameReceipt(*current) {
		return current, nil
	}
	return nil, ErrDispatchLease
}
