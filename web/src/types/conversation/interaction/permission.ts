import type { UserQuestionAnswer } from "./ask-user-question";
import type { ToolInput } from "../../system/sdk";

export type PermissionRiskLevel = "low" | "medium" | "high";
export type PermissionDecision = "allow" | "deny";
export type PermissionInteractionMode = "permission" | "question";
export type PermissionUpdateType =
  | "addRules"
  | "replaceRules"
  | "removeRules"
  | "setMode"
  | "addDirectories"
  | "removeDirectories";
export type PermissionBehavior = "allow" | "deny" | "ask";
export type PermissionDestination =
  | "userSettings"
  | "projectSettings"
  | "localSettings"
  | "session";

export interface PermissionRule {
  tool_name: string;
  rule_content?: string | null;
}

export interface PermissionUpdate {
  type: PermissionUpdateType;
  rules?: PermissionRule[];
  behavior?: PermissionBehavior;
  /** runtime 权限更新协议镜像：nxs 的建议仍可能携带这些模式，Nexus 只原样回传，不作为可保存档位。 */
  mode?: "default" | "auto" | "acceptEdits" | "plan" | "dontAsk" | "bypassPermissions";
  directories?: string[];
  destination?: PermissionDestination;
}

export interface ConfigurationSecretSlot {
  id: string;
  path: string;
}

export interface AutomationPermissionContext {
  allow_task: boolean;
  job_id: string;
  kind: string;
  policy_revision: number;
  run_id?: string;
  task_name: string;
}

export type ConfigurationSecrets = Record<string, string>;

export interface PendingPermission {
  request_id: string;
  tool_name: string;
  tool_input: ToolInput;
  permission_boundary?: "sandbox_escape" | "sandbox_network" | string;
  configuration_secret_slots?: ConfigurationSecretSlot[];
  session_key?: string | null;
  agent_id?: string | null;
  message_id?: string | null;
  round_id?: string | null;
  agent_round_id?: string | null;
  tool_use_id?: string | null;
  interaction_mode?: PermissionInteractionMode;
  risk_level?: PermissionRiskLevel;
  risk_label?: string;
  summary?: string;
  suggestions?: PermissionUpdate[];
  expires_at?: string;
  source?: "automation";
  automation?: AutomationPermissionContext;
}

export interface PermissionDecisionPayload {
  request_id: string;
  decision: PermissionDecision;
  configuration_secrets?: ConfigurationSecrets;
  user_answers?: UserQuestionAnswer[];
  updated_permissions?: PermissionUpdate[];
  automation_scope?: "once" | "task";
  message?: string;
  interrupt?: boolean;
  /** 用户没批准而是直接写下的做法；宿主据此拒绝并把原话交给模型，本轮继续。 */
  feedback?: string;
}
