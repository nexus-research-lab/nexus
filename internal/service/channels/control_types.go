package channels

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	channelmanagement "github.com/nexus-research-lab/nexus/internal/service/channels/management"
)

const (
	// ChannelConfigStatusConfigured 表示通道配置已保存。
	ChannelConfigStatusConfigured = channelmanagement.ChannelConfigStatusConfigured
	ChannelConfigStatusConnected  = channelmanagement.ChannelConfigStatusConnected
	ChannelConfigStatusPending    = channelmanagement.ChannelConfigStatusPending
	ChannelConfigStatusError      = channelmanagement.ChannelConfigStatusError
	ChannelConfigStatusDisabled   = channelmanagement.ChannelConfigStatusDisabled

	PairingStatusPending  = channelmanagement.PairingStatusPending
	PairingStatusActive   = channelmanagement.PairingStatusActive
	PairingStatusDisabled = channelmanagement.PairingStatusDisabled
	PairingStatusRejected = channelmanagement.PairingStatusRejected

	PairingSourceManual   = channelmanagement.PairingSourceManual
	PairingSourceIngress  = channelmanagement.PairingSourceIngress
	PairingSourceWeChatQR = channelmanagement.PairingSourceWeChatQR
)

var (
	ErrChannelNotFound         = channelmanagement.ErrChannelNotFound
	ErrChannelAccountNotFound  = channelmanagement.ErrChannelAccountNotFound
	ErrPairingNotFound         = channelmanagement.ErrPairingNotFound
	ErrPairingApprovalRequired = channelmanagement.ErrPairingApprovalRequired
)

type ChannelCredentialField = channelmanagement.ChannelCredentialField

type ChannelCatalogItem = channelmanagement.ChannelCatalogItem

type ChannelStats = channelmanagement.ChannelStats

type ChannelAccountView = channelmanagement.ChannelAccountView

type ChannelConfigView = channelmanagement.ChannelConfigView

type UpsertChannelConfigRequest = channelmanagement.UpsertChannelConfigRequest

// LocalizeChannelConfigView 把频道视图中的目录文案投影为请求的展示语言。
func LocalizeChannelConfigView(view ChannelConfigView, locale string) ChannelConfigView {
	return channelmanagement.LocalizeChannelConfigView(view, locale)
}

func channelCatalog() []ChannelCatalogItem {
	return channelmanagement.ChannelCatalog()
}

func channelCatalogByType(channelType string) (ChannelCatalogItem, bool) {
	return channelmanagement.ChannelCatalogByType(channelType)
}

func isPlannedChannel(channelType string) bool {
	return channelmanagement.IsPlannedChannel(channelType)
}

type PairingView = channelmanagement.PairingView

type PairingQuery = channelmanagement.PairingQuery

type CreatePairingRequest = channelmanagement.CreatePairingRequest

type UpdatePairingRequest = channelmanagement.UpdatePairingRequest

type channelConfigRow struct {
	OwnerUserID          string
	ChannelType          string
	AgentID              string
	Status               string
	ConfigJSON           string
	CredentialsEncrypted sql.NullString
	LastError            sql.NullString
	CreatedAt            time.Time
	UpdatedAt            time.Time
}

type pairingRow struct {
	TargetRoomID         string
	TargetConversationID string
	BindingVersion       int64
	PairingID            string
	OwnerUserID          string
	ChannelType          string
	AccountID            string
	ChatType             string
	ExternalRef          string
	ThreadID             string
	ExternalName         sql.NullString
	AgentID              string
	Status               string
	Source               string
	SessionKey           string
	SessionMaterialized  bool
	LastMessageAt        sql.NullTime
	CreatedAt            time.Time
	UpdatedAt            time.Time
}

type pairingApprovalError = channelmanagement.PairingApprovalError

type feishuIngressConfig struct {
	OwnerUserID       string
	AppID             string
	VerificationToken string
	EncryptKey        string
}

type sqlScanner interface {
	Scan(dest ...any) error
}

// ControlChangeNotifier 接收 Channel 控制状态提交后的失效通知。
type ControlChangeNotifier func(ctx context.Context, ownerUserID string)

// SetControlChangeNotifier 注入控制状态失效通知器。
func (s *ControlService) SetControlChangeNotifier(notifier ControlChangeNotifier) {
	s.changeNotifier = notifier
}

func (s *ControlService) notifyControlChanged(ctx context.Context, ownerUserID string) {
	if s.changeNotifier != nil {
		s.changeNotifier(ctx, ownerUserID)
	}
}

// ControlMutationEffect 是 Channel 领域能够证明的持久化结果。
//
// 它刻意不复用 HTTP FailureCore，避免 service 依赖传输层；Handler 负责把
// 这里的领域证据映射为开放 wire 值。
type ControlMutationEffect string

const (
	ControlMutationNotApplied ControlMutationEffect = "not_applied"
	ControlMutationCommitted  ControlMutationEffect = "committed"
	ControlMutationUnknown    ControlMutationEffect = "unknown"
)

var (
	// ErrChannelControlInvalid 表示请求在进入持久化阶段前即可确定无效。
	ErrChannelControlInvalid = errors.New("channel control request is invalid")
	// ErrChannelConfigRequired 表示登录等动作要求已有 Channel 配置。
	ErrChannelConfigRequired = errors.New("channel configuration is required")
	// ErrChannelCredentialStoreUnavailable 表示宿主无法安全读写 Channel 凭据。
	ErrChannelCredentialStoreUnavailable = errors.New("channel credential store is unavailable")
)

// ControlMutationError 为失败附加领域已经证明的数据影响；Cause 保持原错误链。
type ControlMutationError struct {
	effect ControlMutationEffect
	cause  error
}

func (e *ControlMutationError) Error() string {
	if e == nil || e.cause == nil {
		return "channel control mutation failed"
	}
	return e.cause.Error()
}

func (e *ControlMutationError) Unwrap() error {
	if e == nil {
		return nil
	}
	return e.cause
}

// ChannelControlMutationEffect 返回最外层 Channel 写入阶段证据。
func ChannelControlMutationEffect(err error) (ControlMutationEffect, bool) {
	var mutationErr *ControlMutationError
	if !errors.As(err, &mutationErr) || mutationErr == nil {
		return "", false
	}
	switch mutationErr.effect {
	case ControlMutationNotApplied, ControlMutationCommitted, ControlMutationUnknown:
		return mutationErr.effect, true
	default:
		return "", false
	}
}

func channelControlMutationFailure(effect ControlMutationEffect, cause error) error {
	if cause == nil {
		return nil
	}
	return &ControlMutationError{effect: effect, cause: cause}
}

func invalidChannelControl(cause error) error {
	if cause == nil {
		cause = ErrChannelControlInvalid
	}
	return channelControlMutationFailure(
		ControlMutationNotApplied,
		&channelClassifiedError{marker: ErrChannelControlInvalid, cause: cause},
	)
}

type channelClassifiedError struct {
	marker error
	cause  error
}

func (e *channelClassifiedError) Error() string {
	if e == nil || e.cause == nil {
		return "channel control failed"
	}
	return e.cause.Error()
}

func (e *channelClassifiedError) Unwrap() error {
	if e == nil {
		return nil
	}
	return e.cause
}

func (e *channelClassifiedError) Is(target error) bool {
	return e != nil && (target == e.marker || errors.Is(e.cause, target))
}

func classifyChannelControlError(marker error, cause error) error {
	if cause == nil {
		cause = marker
	}
	return &channelClassifiedError{marker: marker, cause: cause}
}

var ErrChannelControlVersionConflict = errors.New("channel control version conflict")

type channelStore interface {
	ExecContext(context.Context, string, ...any) (sql.Result, error)
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
	QueryRowContext(context.Context, string, ...any) *sql.Row
}

func (s *ControlService) GetChannelControlVersion(ctx context.Context, ownerUserID string) (int64, error) {
	ownerUserID = normalizeChannelOwnerUserID(ownerUserID)
	query := "SELECT version FROM channel_control_versions WHERE owner_user_id = " + s.bind(1)
	var version int64
	err := s.db.QueryRowContext(ctx, query, ownerUserID).Scan(&version)
	if errors.Is(err, sql.ErrNoRows) {
		return 1, nil
	}
	if err != nil {
		return 0, err
	}
	if version < 1 {
		return 0, fmt.Errorf("invalid channel control version for owner %s: %d", ownerUserID, version)
	}
	return version, nil
}

func (s *ControlService) withChannelControlMutation(
	ctx context.Context,
	ownerUserID string,
	expectedVersion int64,
	mutate func(*sql.Tx) error,
) (int64, error) {
	ownerUserID = normalizeChannelOwnerUserID(ownerUserID)
	if expectedVersion < 0 {
		return 0, fmt.Errorf("expected channel control version must not be negative")
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, channelControlMutationFailure(ControlMutationNotApplied, err)
	}
	defer func() { _ = tx.Rollback() }()

	insertQuery := `
INSERT INTO channel_control_versions (owner_user_id, version, updated_at)
VALUES (` + s.bind(1) + `, 1, CURRENT_TIMESTAMP)
ON CONFLICT (owner_user_id) DO NOTHING`
	if _, err = tx.ExecContext(ctx, insertQuery, ownerUserID); err != nil {
		return 0, channelControlMutationFailure(ControlMutationNotApplied, err)
	}
	versionQuery := "SELECT version FROM channel_control_versions WHERE owner_user_id = " + s.bind(1)
	if s.driver == "pgx" {
		versionQuery += " FOR UPDATE"
	}
	var currentVersion int64
	if err = tx.QueryRowContext(ctx, versionQuery, ownerUserID).Scan(&currentVersion); err != nil {
		return 0, channelControlMutationFailure(ControlMutationNotApplied, err)
	}
	if expectedVersion > 0 && currentVersion != expectedVersion {
		return 0, channelControlMutationFailure(ControlMutationNotApplied, fmt.Errorf(
			"%w: expected=%d current=%d",
			ErrChannelControlVersionConflict,
			expectedVersion,
			currentVersion,
		))
	}
	updateQuery := `
UPDATE channel_control_versions
SET version = version + 1, updated_at = CURRENT_TIMESTAMP
WHERE owner_user_id = ` + s.bind(1) + ` AND version = ` + s.bind(2)
	result, err := tx.ExecContext(ctx, updateQuery, ownerUserID, currentVersion)
	if err != nil {
		return 0, channelControlMutationFailure(ControlMutationNotApplied, err)
	}
	affected, err := result.RowsAffected()
	if err != nil {
		return 0, channelControlMutationFailure(ControlMutationNotApplied, err)
	}
	if affected != 1 {
		return 0, channelControlMutationFailure(ControlMutationNotApplied, fmt.Errorf(
			"%w: expected=%d current changed concurrently",
			ErrChannelControlVersionConflict,
			currentVersion,
		))
	}
	if mutate != nil {
		if err = mutate(tx); err != nil {
			return 0, channelControlMutationFailure(ControlMutationNotApplied, err)
		}
	}
	if err = tx.Commit(); err != nil {
		// database/sql cannot prove whether a commit error reached durable storage.
		// The caller must reconcile the exact Channel aggregate before another write.
		return 0, channelControlMutationFailure(ControlMutationUnknown, err)
	}
	// 所有控制状态写入都经过这里：提交成功后统一通知，调用方无需各自广播。
	s.notifyControlChanged(ctx, ownerUserID)
	return currentVersion + 1, nil
}

func normalizeExpectedChannelControlVersion(expectedVersion int64) (int64, error) {
	if expectedVersion <= 0 {
		return 0, invalidChannelControl(errors.New("channel control mutation requires a positive expected version"))
	}
	return expectedVersion, nil
}

func channelControlVersionError(expectedVersion int64, err error) error {
	if !errors.Is(err, ErrChannelControlVersionConflict) {
		return err
	}
	return fmt.Errorf(
		"Channel 配置版本已变化（expected=%d）；请重新 inspect/plan 后核对: %w",
		expectedVersion,
		err,
	)
}
