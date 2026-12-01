// INPUT: Embedded-page desktop bridge calls, document locale changes, and native callbacks.
// OUTPUT: Promise settlement with localized delivery/timeout copy and live web.locale sync to native.
// POS: Windows bridge client boundary injected at document creation.

namespace Nexus.Desktop.Bridge;

internal static class DesktopBridgeScript
{
    public static string Make()
    {
        return """
(() => {
  if (window.__NEXUS_DESKTOP_BRIDGE__) {
    return;
  }

  const pending = new Map();
  const localeStorageKey = "nexus-locale";
  let lastSyncedLocale = null;

  function normalizeLocale(raw) {
    if (typeof raw !== "string") {
      return null;
    }
    const value = raw.trim().toLowerCase();
    if (value === "zh" || value.startsWith("zh-") || value.startsWith("zh_")) {
      return "zh";
    }
    if (value === "en" || value.startsWith("en-") || value.startsWith("en_")) {
      return "en";
    }
    return null;
  }

  function readStoredLocale() {
    try {
      return normalizeLocale(window.localStorage.getItem(localeStorageKey));
    } catch {
      return null;
    }
  }

  function detectInitialWebLocale() {
    return readStoredLocale() || normalizeLocale(window.navigator?.language) || "en";
  }

  function currentWebLocale() {
    return normalizeLocale(document.documentElement?.lang) || detectInitialWebLocale();
  }

  function isEnglishLocale() {
    return currentWebLocale() === "en";
  }

  function bridgeUnavailableMessage() {
    return isEnglishLocale()
      ? "The desktop action could not be sent because Nexus's local connection is not ready yet. Existing settings, sessions, tasks, and files were not modified. Reload this page; if it still fails, restart Nexus Desktop."
      : "桌面操作无法发送，因为 Nexus 的本地连接尚未就绪。已有设置、会话、任务和文件未被修改。重新加载当前页面；如果仍然失败，重启 Nexus Desktop。";
  }

  function bridgeFailedMessage() {
    return isEnglishLocale()
      ? "The desktop action result needs confirmation. Check the relevant page to verify settings or content before repeating the action."
      : "桌面操作结果待确认。相关设置或内容需要到对应页面核对；确认前不要重复操作。";
  }

  function timeoutMessage(kind) {
    const en = isEnglishLocale();
    if ([
      "app.get_app_version",
      "app.get_system_fonts",
      "app.set_attention",
      "app.get_state_root",
      "app.get_workspace_file_applications",
      "app.get_persistent_state",
      "app.get_global_shortcut_status",
    ].includes(kind)) {
      return en
        ? "Desktop information did not return in time. This read did not modify existing settings, sessions, tasks, or files. Keep Nexus Desktop running and reload this page."
        : "桌面信息没有及时返回。这次读取不会修改已有设置、会话、任务或文件。保持 Nexus Desktop 运行并重新加载当前页面。";
    }
    if (kind === "app.relocate_state_root") {
      return en
        ? "The data directory migration request did not return in time and needs confirmation. Do not move or delete the old or new data directories; reopen Nexus and verify the active directory before retrying."
        : "数据目录迁移请求没有及时返回，迁移结果待核对。不要移动或删除新旧数据目录；重新打开 Nexus 并确认当前数据目录后，再决定是否重试。";
    }
    if ([
      "app.set_persistent_state",
      "app.remove_persistent_state",
      "app.set_theme",
      "app.set_global_shortcut_enabled",
      "app.set_global_shortcut_accelerator",
      "app.reset_global_shortcut_accelerator",
    ].includes(kind)) {
      return en
        ? "The desktop setting request did not return in time and needs confirmation. Conversations, tasks, and files were not modified; reopen Settings to verify before retrying."
        : "桌面设置请求没有及时返回，保存结果待核对。对话、任务和文件未被这项设置修改；重新打开设置并核对当前状态，再决定是否重试。";
    }
    if (kind === "app.start_update") {
      return en
        ? "The update request did not return in time and needs confirmation. Your current version, sessions, and files were not changed; wait for the native update window or check from the application menu."
        : "更新请求没有及时返回，更新状态待核对。当前版本、已有会话和文件没有因此改变；先等待原生更新窗口，未出现时再从应用菜单检查。";
    }
    if (kind === "app.export_logs") {
      return en
        ? "Log export did not return in time and needs confirmation. Existing sessions, tasks, and files are unaffected; check the target location before exporting again."
        : "日志导出没有及时返回，导出结果待核对。已有会话、任务和文件未受影响；先检查所选位置，没有日志文件时再重新导出。";
    }
    return en
      ? "Could not confirm whether the window or page opened. Existing sessions, tasks, and files in Nexus were not modified; check your screen before retrying."
      : "窗口或页面的打开结果待确认。Nexus 中已有的会话、任务和文件没有被修改；先检查屏幕，未出现目标窗口或页面时再重试。";
  }

  function makeRequestID() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return `desktop_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  }

  function postToNative(channel, payload) {
    if (!window.chrome?.webview?.postMessage) {
      throw new Error(bridgeUnavailableMessage());
    }
    window.chrome.webview.postMessage({ channel, payload });
  }

  function sendLocaleToNative(locale, source) {
    const normalized = normalizeLocale(locale);
    if (!normalized || normalized === lastSyncedLocale) {
      return;
    }
    lastSyncedLocale = normalized;
    try {
      postToNative("nexusDesktopLifecycle", {
        kind: "web.locale",
        locale: normalized,
        source,
      });
    } catch {
      lastSyncedLocale = null;
    }
  }

  function observeDocumentLocale() {
    sendLocaleToNative(detectInitialWebLocale(), "initial");
    if (!document.documentElement || typeof MutationObserver !== "function") {
      return;
    }
    const observer = new MutationObserver(() => {
      const langLocale = normalizeLocale(document.documentElement.lang);
      if (langLocale) {
        sendLocaleToNative(langLocale, "dom_lang");
      }
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["lang"],
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", observeDocumentLocale, { once: true });
  } else {
    observeDocumentLocale();
  }

  function rejectPending(requestID, message) {
    const callback = pending.get(requestID);
    if (!callback) {
      return;
    }
    pending.delete(requestID);
    callback.reject(new Error(message || bridgeFailedMessage()));
  }

  window.webkit = window.webkit || {};
  window.webkit.messageHandlers = window.webkit.messageHandlers || {};
  window.webkit.messageHandlers.nexusDesktopLifecycle = {
    postMessage(message) {
      postToNative("nexusDesktopLifecycle", message);
    },
  };
  window.webkit.messageHandlers.nexusDesktop = {
    postMessage(message) {
      postToNative("nexusDesktop", message);
    },
  };

  window.__NEXUS_DESKTOP_BRIDGE__ = {
    invoke(message) {
      const request = {
        schema_version: 1,
        request_id: message?.request_id || makeRequestID(),
        kind: message?.kind || "",
        payload: message?.payload || {},
      };
      return new Promise((resolve, reject) => {
        pending.set(request.request_id, { resolve, reject });
        try {
          postToNative("nexusDesktop", request);
        } catch (error) {
          pending.delete(request.request_id);
          console.warn("[Nexus DesktopBridge] request delivery failed", error);
          reject(new Error(bridgeUnavailableMessage()));
          return;
        }
        if (request.kind !== "app.choose_state_root") {
          window.setTimeout(() => {
            rejectPending(request.request_id, timeoutMessage(request.kind));
          }, 60000);
        }
      });
    },
    resolve(requestID, payload) {
      const callback = pending.get(requestID);
      if (!callback) {
        return;
      }
      pending.delete(requestID);
      callback.resolve(payload || {});
    },
    reject(requestID, message) {
      rejectPending(requestID, message);
    },
  };
})();
""";
    }
}
