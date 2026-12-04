package auth

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/storage"
)

func (a *ControlAuthority) controlEntitlement(
	ctx context.Context,
	deploymentID string,
	controlUserID string,
) (controlEntitlement, error) {
	var entitlement controlEntitlement
	path := fmt.Sprintf(
		"/internal/deployments/%s/users/%s/entitlement",
		url.PathEscape(deploymentID),
		url.PathEscape(controlUserID),
	)
	if err := a.call(ctx, http.MethodGet, path, nil, &entitlement); err != nil {
		return controlEntitlement{}, mapControlError(err)
	}
	entitlement.PlanKey = strings.TrimSpace(entitlement.PlanKey)
	entitlement.PlanName = strings.TrimSpace(entitlement.PlanName)
	entitlement.UpdatedAt = entitlement.UpdatedAt.UTC()
	if entitlement.PlanKey == "" || entitlement.PlanName == "" || entitlement.UpdatedAt.IsZero() ||
		(entitlement.MonthlyTokenLimit != nil && *entitlement.MonthlyTokenLimit < 0) {
		return controlEntitlement{}, fmt.Errorf("Control entitlement 无效")
	}
	return entitlement, nil
}

type controlEntitlementProjectionStore struct {
	db      *sql.DB
	dialect storage.SQLDialect
}

func newControlEntitlementProjectionStore(
	cfgDriver string,
	db *sql.DB,
) *controlEntitlementProjectionStore {
	return &controlEntitlementProjectionStore{
		db:      db,
		dialect: storage.NewSQLDialect(cfgDriver),
	}
}

func (s *controlEntitlementProjectionStore) upsert(
	ctx context.Context,
	ownerUserID string,
	entitlement controlEntitlement,
) error {
	return s.upsertWith(ctx, s.db, ownerUserID, entitlement, s.dialect.TimestampValue(time.Now().UTC()))
}

func (s *controlEntitlementProjectionStore) upsertWith(
	ctx context.Context,
	executor ownerProjectionExecutor,
	ownerUserID string,
	entitlement controlEntitlement,
	projectedAt any,
) error {
	_, err := executor.ExecContext(ctx, `
INSERT INTO owner_entitlements (
    owner_user_id, plan_key, plan_name, monthly_token_limit, updated_at, projected_at
) VALUES (`+s.dialect.BindList(6)+`)
ON CONFLICT(owner_user_id) DO UPDATE SET
    plan_key = excluded.plan_key,
    plan_name = excluded.plan_name,
    monthly_token_limit = excluded.monthly_token_limit,
    updated_at = excluded.updated_at,
    projected_at = excluded.projected_at,
    control_unavailable = FALSE
WHERE owner_entitlements.updated_at <= excluded.updated_at`,
		ownerUserID,
		entitlement.PlanKey,
		entitlement.PlanName,
		entitlement.MonthlyTokenLimit,
		s.dialect.TimestampValue(entitlement.UpdatedAt),
		projectedAt,
	)
	return err
}

func (s *controlEntitlementProjectionStore) markUnavailable(
	ctx context.Context,
	ownerUserIDs []string,
) error {
	var joinedErr error
	for _, ownerUserID := range ownerUserIDs {
		if ownerUserID == "" {
			continue
		}
		_, err := s.db.ExecContext(
			ctx,
			`UPDATE owner_entitlements
SET control_unavailable = TRUE
WHERE owner_user_id = `+s.dialect.Bind(1),
			ownerUserID,
		)
		joinedErr = errors.Join(joinedErr, err)
	}
	return joinedErr
}
