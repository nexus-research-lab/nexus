// INPUT: 已验证的 Control 密码 Session Principal 与本地 owner 绑定。
// OUTPUT: 当前用户的即时人类确认、角色校验与固定 audience Relay 短令牌。
// POS: Nexus 消费 Control 人类身份的唯一业务边界。
package auth

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
)

const relayUserPrincipalAudience = "nexus-relay-user"

// ErrOrganizationMemberInvalid 表示建群目标不属于当前 Organization。
var ErrOrganizationMemberInvalid = errors.New("目标用户不属于当前组织")

// ErrAgentOwnerInvalid 表示 Agent 不属于当前真人或当前组织。
var ErrAgentOwnerInvalid = errors.New("目标 Agent 不属于当前真人")

// relayUserTokenMargin 是缓存令牌剩余有效期的下限，避免转发到 Relay 时恰好过期。
const relayUserTokenMargin = 15 * time.Second

type cachedRelayUserToken struct {
	localOwnerKey, sessionID, token string
	expiresAt                       time.Time
}

// ExchangeRelayUserToken 用当前已验证的 Control 远程 Session 换取 Relay 短令牌。
// audience 固定在 Nexus 内部，调用方不能改写 Relay 令牌用途。
// 令牌按 Session 缓存到过期前；Control 身份失效事件会同步清掉对应缓存。
func (a *ControlAuthority) ExchangeRelayUserToken(
	ctx context.Context,
	principal *Principal,
) (string, error) {
	if !IsRelayUserPrincipal(principal) {
		return "", errors.New("Relay 令牌必须来自已验证的 Control 远程 Session")
	}
	controlUserID := strings.TrimSpace(principal.ControlUserID)
	sessionID := strings.TrimSpace(*principal.SessionID)
	key := controlUserID + "\x00" + sessionID
	now := a.verifier.now().UTC()
	a.leaseMu.RLock()
	cached, ok := a.relayTokens[key]
	a.leaseMu.RUnlock()
	if ok && now.Add(relayUserTokenMargin).Before(cached.expiresAt) {
		return cached.token, nil
	}
	// 同一 Session 的并发未命中合并为一次 Control 往返；共享调用不随首个请求取消，由 HTTP 超时兜底。
	flight := a.relayTokenFlights.DoChan(key, func() (any, error) {
		return a.fetchRelayUserToken(context.WithoutCancel(ctx), principal.UserID, controlUserID, sessionID)
	})
	select {
	case <-ctx.Done():
		return "", ctx.Err()
	case result := <-flight:
		if result.Err != nil {
			return "", result.Err
		}
		return result.Val.(string), nil
	}
}

func (a *ControlAuthority) fetchRelayUserToken(ctx context.Context, localOwnerKey, controlUserID, sessionID string) (string, error) {
	a.leaseMu.RLock()
	epoch := a.relayTokenEpoch
	a.leaseMu.RUnlock()
	var response struct {
		PrincipalToken string `json:"principal_token"`
	}
	if err := a.call(ctx, http.MethodPost, "/internal/humans/verify", map[string]string{
		"user_id":    controlUserID,
		"session_id": sessionID,
		"audience":   relayUserPrincipalAudience,
	}, &response); err != nil {
		return "", mapControlError(err)
	}
	token := strings.TrimSpace(response.PrincipalToken)
	if token == "" || len(token) > 16*1024 {
		return "", errors.New("Control 返回的 Relay Principal token 无效")
	}
	// Relay 负责验签；这里只读 exp 决定缓存时长，解析失败或超出 Control 上限时不缓存。
	now := a.verifier.now().UTC()
	if expiresAt, ok := principalTokenExpiry(token); ok && expiresAt.Sub(now) <= 5*time.Minute {
		a.leaseMu.Lock()
		if epoch == a.relayTokenEpoch {
			for id, item := range a.relayTokens {
				if !now.Before(item.expiresAt) {
					delete(a.relayTokens, id)
				}
			}
			a.relayTokens[controlUserID+"\x00"+sessionID] = cachedRelayUserToken{localOwnerKey: localOwnerKey, sessionID: sessionID, token: token, expiresAt: expiresAt}
		}
		a.leaseMu.Unlock()
	}
	return token, nil
}

func principalTokenExpiry(token string) (time.Time, bool) {
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return time.Time{}, false
	}
	payload, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return time.Time{}, false
	}
	var claims struct {
		ExpiresAt int64 `json:"exp"`
	}
	if json.Unmarshal(payload, &claims) != nil || claims.ExpiresAt <= 0 {
		return time.Time{}, false
	}
	return time.Unix(claims.ExpiresAt, 0).UTC(), true
}

// VerifyOrganizationMembers 让 Control 在建群前裁决所有真人成员的组织归属。
func (a *ControlAuthority) VerifyOrganizationMembers(
	ctx context.Context,
	principal *Principal,
	userIDs []string,
) error {
	if !IsRelayUserPrincipal(principal) {
		return errors.New("组织成员校验必须来自已验证的 Control 远程 Session")
	}
	err := a.call(ctx, http.MethodPost, "/internal/organizations/members/verify", map[string]any{
		"deployment_id":   principal.DeploymentID,
		"organization_id": principal.OrganizationID,
		"user_ids":        userIDs,
	}, nil)
	var remote *controlRemoteError
	if errors.As(err, &remote) && remote.Code == "operation_forbidden" {
		return ErrOrganizationMemberInvalid
	}
	return mapControlError(err)
}

// VerifyOwnedAgents 让 Control 裁决一组在线 Agent 的组织与真人归属。
func (a *ControlAuthority) VerifyOwnedAgents(ctx context.Context, principal *Principal, agentIDs []string) error {
	if !IsRelayUserPrincipal(principal) {
		return errors.New("Agent 归属校验必须来自已验证的 Control 远程 Session")
	}
	err := a.call(ctx, http.MethodPost, "/internal/agents/verify", map[string]any{
		"deployment_id": principal.DeploymentID, "organization_id": principal.OrganizationID,
		"owner_user_id": principal.ControlUserID, "agent_ids": agentIDs,
	}, nil)
	var remote *controlRemoteError
	if errors.As(err, &remote) && remote.Code == "operation_forbidden" {
		return ErrAgentOwnerInvalid
	}
	return mapControlError(err)
}

func (a *ControlAuthority) VerifyInteractiveHuman(
	ctx context.Context,
	principal *Principal,
) (*Principal, error) {
	if principal == nil || strings.TrimSpace(principal.AuthMethod) != AuthMethodPassword {
		return nil, errors.New("Control 人类确认必须来自密码 Session")
	}
	sessionID := ""
	if principal.SessionID != nil {
		sessionID = strings.TrimSpace(*principal.SessionID)
	}
	return a.VerifyBoundInteractiveHuman(ctx, principal.UserID, principal.AuthMethod, sessionID)
}

func (a *ControlAuthority) VerifyBoundInteractiveHuman(
	ctx context.Context,
	localOwnerKey string,
	authMethod string,
	sessionID string,
) (*Principal, error) {
	if strings.TrimSpace(authMethod) != AuthMethodPassword || strings.TrimSpace(sessionID) == "" {
		return nil, errors.New("Control 人类确认必须绑定密码 Session")
	}
	binding, err := a.bindings.controlIdentity(ctx, localOwnerKey)
	if err != nil {
		return nil, err
	}
	var response struct {
		PrincipalToken string `json:"principal_token"`
	}
	err = a.call(ctx, http.MethodPost, "/internal/humans/verify", map[string]string{
		"user_id":    binding.ControlUserID,
		"session_id": sessionID,
		"audience":   a.verifier.audience,
	}, &response)
	if err != nil {
		return nil, mapControlError(err)
	}
	claims, err := a.verifier.verify(response.PrincipalToken)
	if err != nil {
		return nil, err
	}
	value := claims.principal()
	if value.UserID != binding.ControlUserID ||
		value.DeploymentID != binding.DeploymentID ||
		value.SessionID != strings.TrimSpace(sessionID) {
		return nil, errors.New("Control 人类 Principal 与本地绑定不匹配")
	}
	return projectControlPrincipal(value, binding.LocalOwnerKey), nil
}

func (a *ControlAuthority) AcquireBoundInteractiveHumanLease(
	ctx context.Context,
	localOwnerKey string,
	authMethod string,
	sessionID string,
) (*Principal, func(), error) {
	a.humanSessionMu.RLock()
	var once sync.Once
	release := func() { once.Do(a.humanSessionMu.RUnlock) }
	principal, err := a.VerifyBoundInteractiveHuman(ctx, localOwnerKey, authMethod, sessionID)
	if err != nil {
		release()
		return nil, nil, err
	}
	// ponytail: 首版所有浏览器认证流都经当前 Nexus gateway，因此本地租约能与
	// Logout 串行；Control 直连开放给其他写入口时，升级为 Control lease receipt。
	return principal, release, nil
}

func (a *ControlAuthority) ResolveActivePrincipalRole(
	ctx context.Context,
	localOwnerKey string,
) (string, error) {
	if strings.TrimSpace(localOwnerKey) == authctx.SystemUserID {
		return "", ErrUserNotFound
	}
	binding, err := a.bindings.controlIdentity(ctx, localOwnerKey)
	if err != nil {
		return "", err
	}
	return a.controlRole(ctx, binding.ControlUserID)
}

func (a *ControlAuthority) controlRole(ctx context.Context, controlUserID string) (string, error) {
	var response struct {
		Role string `json:"role"`
	}
	err := a.call(
		ctx,
		http.MethodGet,
		"/internal/users/"+url.PathEscape(controlUserID)+"/role",
		nil,
		&response,
	)
	if err != nil {
		return "", mapControlError(err)
	}
	switch response.Role {
	case RoleOwner, RoleAdmin, RoleMember:
		return response.Role, nil
	default:
		return "", errors.New("Control 返回了无效角色")
	}
}

type ControlMember struct {
	UserID           string    `json:"user_id"`
	Username         string    `json:"username"`
	DisplayName      string    `json:"display_name"`
	Role             string    `json:"role"`
	MembershipStatus string    `json:"membership_status"`
	UpdatedAt        time.Time `json:"updated_at"`
}

type CreateControlMemberInput struct {
	Username    string `json:"username"`
	DisplayName string `json:"display_name,omitempty"`
	Password    string `json:"password"`
	Role        string `json:"role"`
}

type UpdateControlMemberInput struct {
	DisplayName *string `json:"display_name,omitempty"`
	Role        *string `json:"role,omitempty"`
	Status      *string `json:"status,omitempty"`
}

func (a *ControlAuthority) ManageMembers(ctx context.Context, owner, sessionID, operation, target string, input json.RawMessage, version int64) (json.RawMessage, error) {
	if sessionID == "" {
		return nil, errors.New("成员管理必须绑定管理员的有效登录 Session")
	}
	binding, err := a.bindings.controlIdentity(ctx, owner)
	if err != nil {
		return nil, err
	}
	var result json.RawMessage
	err = a.call(ctx, http.MethodPost, "/internal/deployment-members/manage", struct {
		ActorUserID     string          `json:"actor_user_id"`
		SessionID       string          `json:"session_id"`
		Operation       string          `json:"operation"`
		Target          string          `json:"target"`
		Input           json.RawMessage `json:"input"`
		ExpectedVersion int64           `json:"expected_version"`
	}{binding.ControlUserID, sessionID, operation, target, input, version}, &result)
	return result, err
}
