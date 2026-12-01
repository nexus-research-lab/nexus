// INPUT: 本机认证、Control 身份和 Team 部署能力的认证状态响应字段。
// OUTPUT: 全应用共享的认证快照契约。
// POS: Auth 上下文、owner 身份与账户 API 共同依赖的类型所有者；不发请求，不推断能力。

export interface AuthStatus {
  multiplayer_enabled?: boolean;
  /** 能力探测本身失败（旧服务缺接口、网络或 5xx），区别于部署明确关闭。 */
  multiplayer_unavailable?: boolean;
  web_access_disabled?: boolean;
  auth_required: boolean;
  password_login_enabled: boolean;
  authenticated: boolean;
  username: string | null;
  user_id?: string | null;
  control_user_id?: string | null;
  display_name?: string | null;
  role?: string | null;
  avatar?: string | null;
  auth_method?: string | null;
  organization_id?: string | null;
  organization_name?: string | null;
  organization_role?: "owner" | "admin" | "member" | null;
  registration_enabled?: boolean;
  setup_required?: boolean;
  setup_enabled?: boolean;
}
