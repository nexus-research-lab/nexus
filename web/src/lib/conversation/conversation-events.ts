/**
 * INPUT: 已提交的 WorkGraph 目录变更、Room/DM 目录版本、Session 运行时设置键与工具名。
 * OUTPUT: 跨消费者失效事件广播/订阅，以及内建 generative UI `show_widget` 工具名判定。
 * POS: 跨 Feature 与会话 transport 共用的轻量事件与工具协议边界；不承载刷新策略、保存请求或 React 状态。
 */

export const WORKGRAPH_WORKFLOWS_CHANGED_EVENT =
  "nexus:workgraph-workflows-changed";

/** 识别当前 nexus.show_widget 与历史 transcript 中的旧包装名。 */
const GENERATIVE_UI_TOOL_NAMES = new Set([
  "show_widget",
  "mcp__nexus__show_widget",
  "nexus__show_widget",
  "nexus.show_widget",
  "nexus/show_widget",
  "mcp__nexus_visualize__show_widget",
  "nexus_visualize__show_widget",
  "nexus_visualize.show_widget",
  "nexus_visualize/show_widget",
]);

export function isGenerativeUIWidgetToolName(toolName: string): boolean {
  return GENERATIVE_UI_TOOL_NAMES.has(toolName.trim());
}

const ROOM_DIRECTORY_UPDATED_EVENT_NAME = "nexus:room-directory-updated";

interface RoomDirectoryUpdateDetail {
  directoryRevision?: number;
}

/**
 * Room 与 DM 目录有多个缓存消费者，统一事件只表达快照已经失效。
 * directoryRevision 表示失效对应的已提交目录版本；已加载不早于该版本的目录可跳过重读。
 */
export function notifyRoomDirectoryUpdated(directoryRevision?: number): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<RoomDirectoryUpdateDetail>(
      ROOM_DIRECTORY_UPDATED_EVENT_NAME,
      { detail: { directoryRevision } },
    ));
  }
}

export function subscribeRoomDirectoryUpdates(
  listener: (directoryRevision?: number) => void,
): () => void {
  if (typeof window === "undefined") {
    return () => undefined;
  }
  const handleUpdate = (event: Event) => {
    listener((event as CustomEvent<RoomDirectoryUpdateDetail | null>).detail?.directoryRevision);
  };
  window.addEventListener(ROOM_DIRECTORY_UPDATED_EVENT_NAME, handleUpdate);
  return () => window.removeEventListener(
    ROOM_DIRECTORY_UPDATED_EVENT_NAME,
    handleUpdate,
  );
}

const SESSION_RUNTIME_SETTINGS_UPDATED_EVENT =
  "nexus:session-runtime-settings-updated";

export function notifySessionRuntimeSettingsUpdated(
  sessionKey: string,
): void {
  const normalizedSessionKey = sessionKey.trim();
  if (!normalizedSessionKey || typeof window === "undefined") {
    return;
  }
  window.dispatchEvent(new CustomEvent<string>(
    SESSION_RUNTIME_SETTINGS_UPDATED_EVENT,
    { detail: normalizedSessionKey },
  ));
}

export function subscribeSessionRuntimeSettingsUpdated(
  listener: (sessionKey: string) => void,
): () => void {
  if (typeof window === "undefined") {
    return () => undefined;
  }
  const handleUpdate = (event: Event) => {
    const sessionKey = (event as CustomEvent<string>).detail?.trim();
    if (sessionKey) {
      listener(sessionKey);
    }
  };
  window.addEventListener(
    SESSION_RUNTIME_SETTINGS_UPDATED_EVENT,
    handleUpdate,
  );
  return () => {
    window.removeEventListener(
      SESSION_RUNTIME_SETTINGS_UPDATED_EVENT,
      handleUpdate,
    );
  };
}
