import type { AgentConversationDefaultDeliveryPolicy } from "@/types/agent/agent-conversation";
import type { AgentOptions } from "@/types/agent/agent";

export type AgentRuntimeKind = "claude" | "nxs";

export function normalizeAgentRuntimeKind(value?: string | null): AgentRuntimeKind {
  switch (value?.trim().toLowerCase()) {
    case "nxs":
    case "go":
    case "go-native":
    case "gonative":
      return "nxs";
    case "claude":
    case "claude-code":
    case "claudecode":
      return "claude";
    default:
      return "nxs";
  }
}

export type NXSSandboxDiagnosticState = "unknown" | "unsupported" | "missing_dependencies" | "dependencies_available";

export interface NXSRuntimeStatus {
  available: boolean;
  path?: string;
  source?: "env" | string;
  can_download: boolean;
  sandbox?: { state: NXSSandboxDiagnosticState; platform?: string; message?: string };
  message?: string;
}

export type CUAInstallationPermissionState =
  | "granted"
  | "denied"
  | "not_determined"
  | "not_applicable"
  | "unknown"
  | string;

export interface CUAInstallationPermissions {
  screen_capture: CUAInstallationPermissionState;
  accessibility: CUAInstallationPermissionState;
  input_control: CUAInstallationPermissionState;
}

export type CUAInstallationPermissionKey = keyof CUAInstallationPermissions;

export interface CUAInstallationStatus {
  installed: boolean;
  enabled: boolean;
  version?: string;
  required_version?: string;
  update_required?: boolean;
  architecture?: string;
  source?: string;
  release_url?: string;
  message?: string;
  /** macOS 27.3+ 用一项系统权限同时管理控件与键鼠。 */
  protection_override?: boolean;
  permissions?: CUAInstallationPermissions;
}

export interface ModelSelectionPreference {
  provider?: string;
  model?: string;
}

export interface RuntimeSettingsForKind {
  auto_memory_enabled?: boolean;
  auto_dream_enabled?: boolean;
  tool_search?: boolean;
}

export type WebSearchProvider =
  | "brave"
  | "tavily"
  | "exa"
  | "firecrawl"
  | "searxng"
  | "anysearch";

export const DEFAULT_WEB_SEARCH_PROVIDER: WebSearchProvider = "anysearch";

export interface AnySearchSettings {
  domain?: string;
  tag?: string;
  content_types?: string[];
  params?: Record<string, unknown>;
}

export interface WebSearchSettings {
  enabled: boolean;
  provider?: WebSearchProvider;
  base_url?: string;
  allow_private_network?: boolean;
  use_provider_extract?: boolean;
  default_count?: number;
  timeout_seconds?: number;
  cache_ttl_seconds?: number;
  country?: string;
  language?: string;
  search_language?: string;
  freshness?: string;
  search_depth?: "basic" | "advanced";
  extract_depth?: "basic" | "advanced";
  anysearch?: AnySearchSettings;
  api_key_configured?: boolean;
  api_key_masked?: string;
}

export type RuntimeSettings = Partial<
  Record<AgentRuntimeKind, RuntimeSettingsForKind>
>;

export interface UserPreferences {
  /** Server-owned monotonic revision used only for conditional writes. */
  version?: number;
  chat_default_delivery_policy: AgentConversationDefaultDeliveryPolicy;
  agent_runtime_kind?: AgentRuntimeKind;
  agent_sdk_diagnostics_enabled?: boolean;
  emotion_enabled?: boolean;
  browser_cdp_enabled?: boolean;
  echo_enabled?: boolean;
  /** Desktop app only; off by default and opted in from Permissions settings. */
  desktop_sandbox_enabled?: boolean;
  runtime_settings?: RuntimeSettings;
  web_search?: WebSearchSettings;
  web_search_api_key?: string;
  default_agent_options: Partial<AgentOptions>;
  default_image_model_selection?: ModelSelectionPreference;
  default_vision_model_selection?: ModelSelectionPreference;
  default_background_model_selection?: ModelSelectionPreference;
  updated_at?: string;
}

export interface UpdateUserPreferencesParams {
  chat_default_delivery_policy?: AgentConversationDefaultDeliveryPolicy;
  agent_runtime_kind?: AgentRuntimeKind;
  agent_sdk_diagnostics_enabled?: boolean;
  emotion_enabled?: boolean;
  browser_cdp_enabled?: boolean;
  desktop_sandbox_enabled?: boolean;
  runtime_settings?: RuntimeSettings;
  web_search?: WebSearchSettings;
  web_search_api_key?: string;
  default_agent_options?: Partial<AgentOptions>;
  default_image_model_selection?: ModelSelectionPreference;
  default_vision_model_selection?: ModelSelectionPreference;
  default_background_model_selection?: ModelSelectionPreference;
}
