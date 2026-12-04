// INPUT: Desktop 本地主体或外部 Control 的认证能力。
// OUTPUT: HTTP、runtime 与高风险人工确认共用的最小认证权威契约。
// POS: app 装配只依赖此契约，不感知身份来自本地还是独立 Control 进程。
package auth

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/http"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	"github.com/nexus-research-lab/nexus/internal/infra/runtimeadmission"
)

// Authority 是 Nexus Server 消费的认证能力；Desktop Local 与 Control adapter 均实现它。
type Authority interface {
	InspectRequest(context.Context, *http.Request) (*Principal, State, error)
	BuildStatusPayload(context.Context, *http.Request) (StatusPayload, error)
	BeginAgentRuntimeAdmission(context.Context) (*runtimeadmission.Lease, error)
	VerifyInteractiveHuman(context.Context, *Principal) (*Principal, error)
	VerifyBoundInteractiveHuman(context.Context, string, string, string) (*Principal, error)
	AcquireBoundInteractiveHumanLease(context.Context, string, string, string) (*Principal, func(), error)
	ResolveActivePrincipalRole(context.Context, string) (string, error)
}

var (
	ErrInvalidCredentials = errors.New("用户名或密码错误")
	ErrUserNotFound       = errors.New("user not found")
)

const (
	// SystemUserID 表示未启用认证时的本地单用户保底主体。
	SystemUserID = authctx.SystemUserID

	// RoleOwner 表示单租户默认 owner。
	RoleOwner = authctx.RoleOwner
	// RoleAdmin 表示管理员角色。
	RoleAdmin = authctx.RoleAdmin
	// RoleMember 表示普通成员角色。
	RoleMember = authctx.RoleMember

	// UserStatusActive 表示用户处于可登录状态。
	UserStatusActive = "active"
	// UserStatusDisabled 表示用户已禁用。
	UserStatusDisabled = "disabled"

	// AuthMethodPassword 表示密码登录签发的浏览器 Session。
	AuthMethodPassword = authctx.AuthMethodPassword
	// AuthMethodLocal 表示桌面端本地免登录身份。
	AuthMethodLocal = authctx.AuthMethodLocal
)

type Principal = authctx.Principal
type State = authctx.State

// IsRelayUserPrincipal 只认可 Control 远程登录签发并绑定到当前 Deployment 的真人 Session。
func IsRelayUserPrincipal(principal *Principal) bool {
	if principal == nil || principal.SessionID == nil {
		return false
	}
	return strings.TrimSpace(principal.AuthMethod) == AuthMethodPassword &&
		strings.TrimSpace(principal.ControlUserID) != "" &&
		strings.TrimSpace(principal.DeploymentID) != "" &&
		strings.TrimSpace(principal.OrganizationID) != "" &&
		strings.TrimSpace(*principal.SessionID) != ""
}

// StatusPayload 表示前端依赖的登录状态响应。
type StatusPayload struct {
	WebAccessDisabled    bool    `json:"web_access_disabled"`
	AuthRequired         bool    `json:"auth_required"`
	PasswordLoginEnabled bool    `json:"password_login_enabled"`
	Authenticated        bool    `json:"authenticated"`
	Username             *string `json:"username"`
	UserID               *string `json:"user_id,omitempty"`
	ControlUserID        *string `json:"control_user_id,omitempty"`
	DisplayName          *string `json:"display_name,omitempty"`
	Role                 *string `json:"role,omitempty"`
	Avatar               *string `json:"avatar,omitempty"`
	AuthMethod           *string `json:"auth_method,omitempty"`
	OrganizationID       *string `json:"organization_id,omitempty"`
	OrganizationName     *string `json:"organization_name,omitempty"`
	OrganizationRole     *string `json:"organization_role,omitempty"`
	SetupRequired        bool    `json:"setup_required,omitempty"`
	SetupEnabled         bool    `json:"setup_enabled"`
	RegistrationEnabled  bool    `json:"registration_enabled"`
}

// WithPrincipal 把认证后的主体写入请求上下文。
func WithPrincipal(ctx context.Context, principal *Principal) context.Context {
	return authctx.WithPrincipal(ctx, principal)
}

// PrincipalFromContext 读取请求上下文中的主体。
func PrincipalFromContext(ctx context.Context) *Principal {
	return authctx.PrincipalFromContext(ctx)
}

// CurrentUserID 从上下文读取当前用户标识。
func CurrentUserID(ctx context.Context) (string, bool) {
	return authctx.CurrentUserID(ctx)
}

// OwnerUserID 返回当前请求的 owner 用户标识，未绑定认证主体时回落到本地单用户主体。
func OwnerUserID(ctx context.Context) string {
	return authctx.OwnerUserID(ctx)
}

// WithState 把认证系统状态写入请求上下文。
func WithState(ctx context.Context, state State) context.Context {
	return authctx.WithState(ctx, state)
}

// RuntimeAdmissionCoordinator 由 app 装配层提供 runtime admission lease。
type RuntimeAdmissionCoordinator interface {
	BeginRuntimeAdmission(context.Context) (*runtimeadmission.Lease, error)
}

func beginAgentRuntimeAdmission(
	ctx context.Context,
	coordinator RuntimeAdmissionCoordinator,
) (*runtimeadmission.Lease, error) {
	lease := runtimeadmission.NewDetachedLease(ctx)
	var err error
	if coordinator != nil {
		lease, err = coordinator.BeginRuntimeAdmission(ctx)
		if err != nil {
			return nil, err
		}
	}
	return lease, nil
}

func normalizeAvatar(avatar string) (string, error) {
	normalized := strings.TrimSpace(avatar)
	if len(normalized) > 255 {
		return "", errors.New("头像标识不能超过 255 个字符")
	}
	return normalized, nil
}

func stringPointer(value string) *string {
	normalized := strings.TrimSpace(value)
	if normalized == "" {
		return nil
	}
	return &normalized
}

func hashSessionToken(sessionToken string) string {
	sum := sha256.Sum256([]byte(strings.TrimSpace(sessionToken)))
	return hex.EncodeToString(sum[:])
}
