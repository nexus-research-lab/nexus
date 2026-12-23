type DesktopBridgeKind =
  | "app.assist"
  | "app.get_app_version"
  | "app.get_system_fonts"
  | "app.set_attention"
  | "app.set_theme"
  | "app.get_state_root"
  | "app.choose_state_root"
  | "app.relocate_state_root"
  | "app.open_external_url"
  | "app.start_browser_extension_setup"
  | "app.start_computer_use_permission_setup"
  | "app.update_computer_use_permission_setup"
  | "app.get_workspace_file_applications"
  | "app.open_workspace_file"
  | "app.export_logs"
  | "app.open_route"
  | "app.show_notification"
  | "app.start_update"
  | "app.get_persistent_state"
  | "app.set_persistent_state"
  | "app.remove_persistent_state"
  | "app.get_global_shortcut_status"
  | "app.set_global_shortcut_enabled"
  | "app.set_global_shortcut_accelerator"
  | "app.reset_global_shortcut_accelerator"
  | "browser.create"
  | "browser.navigate"
  | "browser.set_bounds"
  | "browser.set_visible"
  | "browser.go_back"
  | "browser.go_forward"
  | "browser.reload"
  | "browser.stop"
  | "browser.clear_data"
  | "browser.destroy"
  | "browser.evaluate"
  | "browser.screenshot"
  | "browser.click"
  | "browser.key"
  | "browser.insert_text"
  | "browser.cdp";

interface DesktopBridgeRequest<TPayload = Record<string, unknown>> {
  schema_version: 1;
  request_id?: string;
  kind: DesktopBridgeKind;
  payload?: TPayload;
}

export interface DesktopAppVersion {
  app_mode: string;
  app_version: string;
  build_number: string;
  platform: string;
}

export interface DesktopExportLogsResult {
  cancelled: boolean;
  path?: string;
}

export interface DesktopFileApplication {
  name: string;
  path: string;
}

export interface DesktopFileApplicationsResult {
  applications: DesktopFileApplication[];
  default_application?: DesktopFileApplication | null;
}

export type DesktopWorkspaceFileOpenTarget =
  | "default"
  | "file_manager"
  | "terminal"
  | "application";

export interface DesktopStateRootStatus {
  current_path: string;
  default_path: string;
  migration_error?: string | null;
}

export interface DesktopStateRootMigrationResult {
  restarting: boolean;
  target_path: string;
}

export interface DesktopStateRootSelectionResult {
  cancelled: boolean;
  path?: string;
}

export interface DesktopPersistentStateResult {
  key: string;
  value?: string | null;
}

export interface DesktopUpdateStartResult {
  status: "disabled" | "in_progress" | "started" | "unavailable";
}

export interface DesktopBrowserExtensionSetupResult {
  browser: "chrome" | "edge";
  browser_name: string;
  opened: boolean;
}

type ComputerUsePermissionFacts = Partial<Record<"screen_capture" | "accessibility" | "input_control", string>>;

interface NativeDesktopBridge {
  invoke<TPayload, TResult>(message: DesktopBridgeRequest<TPayload>): Promise<TResult>;
}

declare global {
  interface Window {
    __NEXUS_DESKTOP_BRIDGE__?: NativeDesktopBridge;
  }
}

export function isDesktopBridgeAvailable(): boolean {
  return typeof window !== "undefined" && typeof window.__NEXUS_DESKTOP_BRIDGE__?.invoke === "function";
}

export async function getDesktopAppVersion(): Promise<DesktopAppVersion> {
  return invokeDesktopBridge<Record<string, never>, DesktopAppVersion>("app.get_app_version", {});
}

export async function getDesktopStateRoot(): Promise<DesktopStateRootStatus> {
  return invokeDesktopBridge<Record<string, never>, DesktopStateRootStatus>("app.get_state_root", {});
}

export async function chooseDesktopStateRoot(
  initialPath: string,
  title: string,
  prompt: string,
): Promise<DesktopStateRootSelectionResult> {
  return chooseDesktopDirectory(initialPath, title, prompt);
}

export async function chooseDesktopDirectory(
  initialPath: string,
  title: string,
  prompt: string,
): Promise<DesktopStateRootSelectionResult> {
  return invokeDesktopBridge<
    { initial_path: string; prompt: string; title: string },
    DesktopStateRootSelectionResult
  >(
    "app.choose_state_root",
    { initial_path: initialPath, prompt, title },
  );
}

export async function relocateDesktopStateRoot(path: string): Promise<DesktopStateRootMigrationResult> {
  return invokeDesktopBridge<{ path: string }, DesktopStateRootMigrationResult>(
    "app.relocate_state_root",
    { path },
  );
}

export async function openDesktopExternalURL(url: string): Promise<void> {
  await invokeDesktopBridge<{ url: string }, { opened: boolean }>(
    "app.open_external_url",
    { url },
  );
}

export async function startDesktopBrowserExtensionSetup(): Promise<DesktopBrowserExtensionSetupResult> {
  return invokeDesktopBridge<Record<string, never>, DesktopBrowserExtensionSetupResult>(
    "app.start_browser_extension_setup",
    {},
  );
}

/** 权限向导使用原生窗口，运行时的回读仍统一经过设置页的 API。 */
export function startDesktopComputerUsePermissionSetup(locale: string, permissions?: ComputerUsePermissionFacts) {
  return invokeDesktopBridge("app.start_computer_use_permission_setup", { locale, permissions });
}

export function updateDesktopComputerUsePermissionSetup(
  update: { permissions: ComputerUsePermissionFacts } | { check_failed: true } | { dismiss: true },
) {
  return invokeDesktopBridge("app.update_computer_use_permission_setup", update);
}

export async function getDesktopWorkspaceFileApplications(
  path: string,
): Promise<DesktopFileApplicationsResult> {
  return invokeDesktopBridge<
    { path: string },
    DesktopFileApplicationsResult
  >("app.get_workspace_file_applications", { path });
}

export async function openDesktopWorkspaceFile(
  path: string,
  target: DesktopWorkspaceFileOpenTarget,
  applicationPath?: string,
): Promise<void> {
  await invokeDesktopBridge<
    { application_path: string; path: string; target: DesktopWorkspaceFileOpenTarget },
    { opened: boolean }
  >("app.open_workspace_file", {
    application_path: applicationPath ?? "",
    path,
    target,
  });
}

export async function exportDesktopLogs(): Promise<DesktopExportLogsResult> {
  return invokeDesktopBridge<Record<string, never>, DesktopExportLogsResult>("app.export_logs", {});
}

export async function openDesktopRoute(route: string): Promise<void> {
  await invokeDesktopBridge<{ route: string }, { opened: boolean }>("app.open_route", { route });
}

export interface DesktopNotification {
  body: string;
  /** 点击后宿主唤回窗口并打开的应用内路由；为空时只唤回窗口。 */
  route: string | null;
  /** 同一 tag 的新通知替换旧通知。 */
  tag: string;
  title: string;
}

/** 宿主未获系统授权或不在 App bundle 内运行时返回 shown=false，调用方无需重试。 */
export function showDesktopNotification(notification: DesktopNotification): Promise<{ shown: boolean }> {
  return invokeDesktopBridge("app.show_notification", { ...notification, route: notification.route ?? "" });
}

export async function startDesktopUpdate(): Promise<DesktopUpdateStartResult> {
  return invokeDesktopBridge<Record<string, never>, DesktopUpdateStartResult>(
    "app.start_update",
    {},
  );
}

export async function getDesktopPersistentState(key: string): Promise<DesktopPersistentStateResult> {
  return invokeDesktopBridge<{ key: string }, DesktopPersistentStateResult>(
    "app.get_persistent_state",
    { key },
  );
}

export async function setDesktopPersistentState(key: string, value: string): Promise<void> {
  await invokeDesktopBridge<{ key: string; value: string }, { saved: boolean }>(
    "app.set_persistent_state",
    { key, value },
  );
}

export async function removeDesktopPersistentState(key: string): Promise<void> {
  await invokeDesktopBridge<{ key: string }, { removed: boolean }>(
    "app.remove_persistent_state",
    { key },
  );
}

export async function invokeDesktopBridge<TPayload, TResult>(
  kind: DesktopBridgeKind,
  payload: TPayload,
): Promise<TResult> {
  const bridge = typeof window !== "undefined" ? window.__NEXUS_DESKTOP_BRIDGE__ : undefined;
  if (!bridge) {
    throw new Error("Desktop bridge is unavailable");
  }
  return bridge.invoke<TPayload, TResult>({
    schema_version: 1,
    kind,
    payload,
  });
}

export function getDesktopSystemFonts(): Promise<{ families: string[] }> {
  return invokeDesktopBridge("app.get_system_fonts", {});
}

/** 多个会话共用一个窗口，只有最后一项待确认清除后才停止提醒。 */
const attentionSources = new Map<symbol, number>();

export function setDesktopAttention(source: symbol, count: number): void {
  if (Number.isSafeInteger(count) && count > 0) attentionSources.set(source, count);
  else attentionSources.delete(source);
  if (!isDesktopBridgeAvailable()) return;
  const pendingCount = [...attentionSources.values()].reduce((total, value) => total + value, 0);
  void invokeDesktopBridge("app.set_attention", { count: pendingCount })
    .catch((error: unknown) => console.warn("Desktop attention failed", error));
}

export function setDesktopTheme(theme: "light" | "dark" | "rain"): void {
  if (!isDesktopBridgeAvailable()) return;
  void invokeDesktopBridge("app.set_theme", { theme })
    .catch((error: unknown) => console.warn("Desktop theme sync failed", error));
}
