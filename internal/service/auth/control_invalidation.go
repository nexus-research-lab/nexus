package auth

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/infra/logx"
)

const ControlIdentityInvalidationBatchSize = 256

// ControlIdentityInvalidationCursor 返回本 Nexus 副本已持久应用的 Control 事件游标。
func (a *ControlAuthority) ControlIdentityInvalidationCursor(ctx context.Context) (int64, error) {
	var cursor int64
	err := a.bindings.db.QueryRowContext(ctx, `
SELECT identity_invalidation_cursor
FROM control_projection_state
WHERE singleton_id = 1`).Scan(&cursor)
	if err != nil || cursor < 0 {
		return 0, errors.Join(err, errors.New("Control identity invalidation cursor 无效"))
	}
	return cursor, nil
}

// CommitControlIdentityInvalidationCursor 只在本地投影成功后单调推进副本游标。
func (a *ControlAuthority) CommitControlIdentityInvalidationCursor(
	ctx context.Context,
	cursor int64,
) error {
	if cursor <= 0 {
		return errors.New("Control identity invalidation cursor 无效")
	}
	result, err := a.bindings.db.ExecContext(ctx, `
UPDATE control_projection_state
SET identity_invalidation_cursor = `+a.bindings.dialect.Bind(1)+`
WHERE singleton_id = 1 AND identity_invalidation_cursor < `+a.bindings.dialect.Bind(2), cursor, cursor)
	if err != nil {
		return err
	}
	changed, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if changed == 0 {
		current, loadErr := a.ControlIdentityInvalidationCursor(ctx)
		// 共享数据库中的其他副本可能已先推进水位；当前副本仍需继续本机失效流程。
		if loadErr != nil || current < cursor {
			return errors.Join(loadErr, errors.New("Control identity invalidation cursor 未推进"))
		}
	}
	return nil
}

// ControlIdentityInvalidations 读取给定游标之后的有序身份变更。
func (a *ControlAuthority) ControlIdentityInvalidations(
	ctx context.Context,
	after int64,
) ([]ControlIdentityInvalidation, error) {
	if after < 0 {
		return nil, errors.New("Control identity invalidation cursor 无效")
	}
	var response controlInvalidationBatch
	path := fmt.Sprintf(
		"/internal/identity-invalidations?after=%d&limit=%d",
		after,
		ControlIdentityInvalidationBatchSize,
	)
	if err := a.call(ctx, http.MethodGet, path, nil, &response); err != nil {
		return nil, err
	}
	last := after
	for index := range response.Events {
		event := &response.Events[index]
		event.DeploymentID = strings.TrimSpace(event.DeploymentID)
		event.UserID = strings.TrimSpace(event.UserID)
		event.SessionID = strings.TrimSpace(event.SessionID)
		event.Reason = strings.TrimSpace(event.Reason)
		if event.EventID <= last || event.DeploymentID == "" || event.UserID == "" {
			return nil, errors.New("Control identity invalidation event 无效或乱序")
		}
		switch event.Reason {
		case "organization_changed":
			if strings.TrimSpace(event.OrganizationID) == "" || event.SessionID != "" {
				return nil, errors.New("组织失效事件缺少组织或包含 Session")
			}
		case "principal_changed", "profile_changed", "entitlement_changed":
			if event.SessionID != "" {
				return nil, errors.New("Control identity invalidation session_id 与 reason 不匹配")
			}
		case "session_revoked":
			if event.SessionID == "" {
				return nil, errors.New("Control session invalidation 缺少 session_id")
			}
		default:
			return nil, errors.New("Control identity invalidation reason 无效")
		}
		last = event.EventID
	}
	if response.NextCursor != last {
		return nil, errors.New("Control identity invalidation next_cursor 与事件不一致")
	}
	return response.Events, nil
}

// ApplyControlIdentityInvalidation 丢弃身份租约并返回对应的本地 owner。
func (a *ControlAuthority) ApplyControlIdentityInvalidation(
	ctx context.Context,
	event ControlIdentityInvalidation,
) (string, error) {
	localOwnerKey, found, err := a.bindings.localOwnerKey(
		ctx,
		event.DeploymentID,
		event.UserID,
	)
	if err != nil || !found {
		return "", err
	}
	a.humanSessionMu.Lock()
	defer a.humanSessionMu.Unlock()
	if event.Reason == "session_revoked" {
		a.deleteSessionLeases(event.SessionID)
	} else {
		a.deleteOwnerLeases(localOwnerKey)
	}
	if event.Reason == "entitlement_changed" {
		return localOwnerKey, a.refreshEntitlementProjection(
			ctx,
			localOwnerKey,
			event.DeploymentID,
			event.UserID,
		)
	}
	if event.Reason != "principal_changed" {
		return localOwnerKey, nil
	}
	return localOwnerKey, a.refreshPrincipalProjection(ctx, localOwnerKey, event.UserID)
}

func (a *ControlAuthority) refreshEntitlementProjection(
	ctx context.Context,
	localOwnerKey string,
	deploymentID string,
	controlUserID string,
) error {
	entitlement, err := a.controlEntitlement(ctx, deploymentID, controlUserID)
	if err != nil {
		return err
	}
	return a.bindings.entitlements.upsert(ctx, localOwnerKey, entitlement)
}

func (a *ControlAuthority) refreshPrincipalProjection(
	ctx context.Context,
	localOwnerKey string,
	controlUserID string,
) error {
	projection, found, err := a.bindings.projections.load(ctx, localOwnerKey)
	if err != nil {
		return err
	}
	if !found {
		return errors.New("Control owner binding 缺少本地资料投影")
	}
	role, err := a.controlRole(ctx, controlUserID)
	if errors.Is(err, ErrUserNotFound) {
		projection.Status = UserStatusDisabled
		return a.bindings.projections.upsert(ctx, projection)
	}
	if err != nil {
		return err
	}
	projection.Role = role
	projection.Status = UserStatusActive
	return a.bindings.projections.upsert(ctx, projection)
}

// FailClosedControlIdentities 持久化所有 Control entitlement 为不可用，清空租约并返回全部已绑定 owner。
func (a *ControlAuthority) FailClosedControlIdentities(ctx context.Context) ([]string, error) {
	owners, err := a.bindings.localOwnerKeys(ctx)
	if err != nil {
		return nil, err
	}
	markErr := a.bindings.entitlements.markUnavailable(ctx, owners)
	a.leaseMu.Lock()
	clear(a.leases)
	a.leaseMu.Unlock()
	return owners, markErr
}

const controlInvalidationApplyAttempts = 3

// ControlIdentityInvalidationSource 提供持久事件序列与本地身份投影。
type ControlIdentityInvalidationSource interface {
	ControlIdentityInvalidationCursor(context.Context) (int64, error)
	CommitControlIdentityInvalidationCursor(context.Context, int64) error
	ControlIdentityInvalidations(context.Context, int64) ([]ControlIdentityInvalidation, error)
	ApplyControlIdentityInvalidation(context.Context, ControlIdentityInvalidation) (string, error)
	FailClosedControlIdentities(context.Context) ([]string, error)
}

// ControlIdentityConnections 表示宿主可撤销的在线连接。
type ControlIdentityConnections interface {
	CloseControlConnections() int
	CloseControlSessionConnections(string) int
	CloseOwnerConnections(string) int
}

// ControlIdentityRuntimes 表示失效 owner 的运行时撤销能力。
type ControlIdentityRuntimes interface {
	CloseOwnerSessions(context.Context, string) (int, error)
}

// ControlIdentityInvalidationCoordinator 统一身份失效策略与持久游标推进。
type ControlIdentityInvalidationCoordinator struct {
	source       ControlIdentityInvalidationSource
	connections  ControlIdentityConnections
	runtimes     ControlIdentityRuntimes
	logger       *slog.Logger
	pollInterval time.Duration
	grace        time.Duration
}

// NewControlIdentityInvalidationCoordinator 绑定宿主能力，构造时不启动任务。
func NewControlIdentityInvalidationCoordinator(source ControlIdentityInvalidationSource, connections ControlIdentityConnections, runtimes ControlIdentityRuntimes, logger *slog.Logger) *ControlIdentityInvalidationCoordinator {
	if logger == nil {
		logger = logx.NewDiscardLogger()
	}
	return &ControlIdentityInvalidationCoordinator{source: source, connections: connections, runtimes: runtimes, logger: logger, pollInterval: time.Second, grace: time.Minute}
}

// Start 从已提交游标恢复；返回的停止函数等待消费退出。
func (c *ControlIdentityInvalidationCoordinator) Start(ctx context.Context) (func(), error) {
	if c.source == nil || c.connections == nil || c.runtimes == nil {
		return nil, errors.New("Control identity invalidation dependencies are unavailable")
	}
	cursor, err := c.source.ControlIdentityInvalidationCursor(ctx)
	if err != nil {
		return nil, fmt.Errorf("load Control identity invalidation cursor: %w", err)
	}
	runCtx, cancel := context.WithCancel(ctx)
	done := make(chan struct{})
	go func() { defer close(done); c.run(runCtx, c.source, cursor) }()
	c.logger.Info("启动 Control identity invalidation coordinator", "cursor", cursor)
	return func() { cancel(); <-done }, nil
}

func (c *ControlIdentityInvalidationCoordinator) run(
	ctx context.Context,
	source ControlIdentityInvalidationSource,
	cursor int64,
) {
	var unavailableSince time.Time
	failClosed := false
	for ctx.Err() == nil {
		events, err := source.ControlIdentityInvalidations(ctx, cursor)
		if err != nil {
			if unavailableSince.IsZero() {
				unavailableSince = time.Now().UTC()
			}
			c.logger.Warn("读取 Control identity invalidation 失败", "err", err)
			if !failClosed && time.Since(unavailableSince) >= c.grace {
				owners, closeErr := source.FailClosedControlIdentities(ctx)
				connections := c.connections.CloseControlConnections()
				for _, ownerUserID := range owners {
					_, runtimeErr := c.runtimes.CloseOwnerSessions(ctx, ownerUserID)
					closeErr = errors.Join(closeErr, runtimeErr)
				}
				c.logger.Error(
					"Control identity invalidation 超过安全窗口，已关闭认证会话",
					"owners", len(owners),
					"connections", connections,
					"err", closeErr,
				)
				failClosed = closeErr == nil
			}
			if !c.wait(ctx) {
				return
			}
			continue
		}
		unavailableSince = time.Time{}
		failClosed = false
		processedAll := true
		for _, event := range events {
			ownerUserID, connections, applyErr := c.applyControlIdentityInvalidationEvent(ctx, source, event)
			if applyErr != nil {
				attempts := 1
				for attempts < controlInvalidationApplyAttempts && ctx.Err() == nil {
					if !c.wait(ctx) {
						return
					}
					attempts++
					ownerUserID, connections, applyErr = c.applyControlIdentityInvalidationEvent(ctx, source, event)
					if applyErr == nil {
						break
					}
				}
				if ctx.Err() != nil {
					return
				}
				if applyErr != nil {
					owners, closedConnections, failClosedErr := c.failClosedControlIdentities(ctx, source)
					if failClosedErr != nil {
						c.logger.Error(
							"Control identity invalidation 持续失败，且 fail-closed 处理失败",
							"event_id", event.EventID,
							"attempts", attempts,
							"owners", owners,
							"connections", closedConnections,
							"err", errors.Join(applyErr, failClosedErr),
						)
						processedAll = false
						break
					}
					c.logger.Error(
						"Control identity invalidation 持续失败，已隔离并跳过事件",
						"event_id", event.EventID,
						"attempts", attempts,
						"owner_user_id", ownerUserID,
						"owners", owners,
						"connections", closedConnections,
						"err", applyErr,
					)
					applyErr = nil
				}
			}
			if applyErr = source.CommitControlIdentityInvalidationCursor(ctx, event.EventID); applyErr != nil {
				c.logger.Warn(
					"持久化 Control identity invalidation 游标失败",
					"event_id", event.EventID,
					"err", applyErr,
				)
				processedAll = false
				break
			}
			cursor = event.EventID
			c.logger.Info(
				"应用 Control identity invalidation",
				"event_id", event.EventID,
				"owner_user_id", ownerUserID,
				"connections", connections,
			)
		}
		if processedAll && len(events) == ControlIdentityInvalidationBatchSize {
			continue
		}
		if !c.wait(ctx) {
			return
		}
	}
}

func (c *ControlIdentityInvalidationCoordinator) applyControlIdentityInvalidationEvent(
	ctx context.Context,
	source ControlIdentityInvalidationSource,
	event ControlIdentityInvalidation,
) (string, int, error) {
	ownerUserID, applyErr := source.ApplyControlIdentityInvalidation(ctx, event)
	connections := 0
	// 组织撤权由 Relay 关闭协作和执行资格，不中断同账号的私人/本地 Agent。
	if event.Reason == "organization_changed" && event.OrganizationID != "" {
		return ownerUserID, connections, applyErr
	}
	if ownerUserID != "" {
		switch event.Reason {
		case "session_revoked":
			connections = c.connections.CloseControlSessionConnections(event.SessionID)
		case "entitlement_changed":
			// 本地额度投影对下一个请求生效，不中断当前 Agent。
		case "profile_changed":
			connections = c.connections.CloseOwnerConnections(ownerUserID)
		default:
			connections = c.connections.CloseOwnerConnections(ownerUserID)
			_, runtimeErr := c.runtimes.CloseOwnerSessions(ctx, ownerUserID)
			applyErr = errors.Join(applyErr, runtimeErr)
		}
	}
	return ownerUserID, connections, applyErr
}

func (c *ControlIdentityInvalidationCoordinator) failClosedControlIdentities(
	ctx context.Context,
	source ControlIdentityInvalidationSource,
) (int, int, error) {
	owners, closeErr := source.FailClosedControlIdentities(ctx)
	connections := c.connections.CloseControlConnections()
	for _, ownerUserID := range owners {
		_, runtimeErr := c.runtimes.CloseOwnerSessions(ctx, ownerUserID)
		closeErr = errors.Join(closeErr, runtimeErr)
	}
	return len(owners), connections, closeErr
}

func (c *ControlIdentityInvalidationCoordinator) wait(ctx context.Context) bool {
	timer := time.NewTimer(c.pollInterval)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-timer.C:
		return true
	}
}
