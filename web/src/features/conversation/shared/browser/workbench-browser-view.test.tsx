// INPUT: 浏览器 URL 校验模型、安全 iframe 预览模式与桌面原生浏览器桥接模拟。
// OUTPUT: 协议安全过滤、历史栈前进后退、桌面原生窗格生命周期/弹窗遮挡/旧宿主平滑降级回归。
// POS: 工作台内置浏览器行为测试；桌面宿主原生调用通过 window.__NEXUS_DESKTOP_BRIDGE__ 替身验证。

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createDesktopBrowserPane, DESKTOP_BROWSER_STATE_EVENT, destroyDesktopBrowserPane } from "@/lib/desktop-bridge";
import { I18N_CONTEXT } from "@/shared/i18n/i18n-context";
import { MESSAGES } from "@/shared/i18n/messages.test-support";

import {
  deriveBrowserTabTitle,
  isLoopbackUrl,
  normalizeBrowserUrl,
} from "./browser-url-model";
import { WorkbenchBrowserView } from "./workbench-browser-view";

function renderBrowser(props: {
  initialUrl?: string;
  isVisible?: boolean;
  keepNativeAlive?: boolean;
  onTabMetaChange?: (patch: { title?: string; url?: string }) => void;
  paneId?: string;
} = {}) {
  return render(
    <I18N_CONTEXT.Provider value={{
      locale: "en",
      setLocale: vi.fn(),
      t: (key, params) => Object.entries(params ?? {}).reduce(
        (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
        MESSAGES.en[key],
      ),
    }}>
      <WorkbenchBrowserView
        initialUrl={props.initialUrl ?? ""}
        isVisible={props.isVisible ?? true}
        keepNativeAlive={props.keepNativeAlive}
        onTabMetaChange={props.onTabMetaChange}
        paneId={props.paneId ?? "wb-browser-1"}
      />
    </I18N_CONTEXT.Provider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  delete window.__NEXUS_DESKTOP_BRIDGE__;
  delete (window as { __NEXUS_DESKTOP_RUNTIME__?: unknown }).__NEXUS_DESKTOP_RUNTIME__;
});

afterEach(() => {
  delete window.__NEXUS_DESKTOP_BRIDGE__;
  delete (window as { __NEXUS_DESKTOP_RUNTIME__?: unknown }).__NEXUS_DESKTOP_RUNTIME__;
  document.querySelectorAll('[role="dialog"]').forEach((node) => node.remove());
  vi.restoreAllMocks();
});

describe("browser-url-model", () => {
  it("normalizes http/https/localhost URLs and rejects unsafe schemes", () => {
    expect(normalizeBrowserUrl(":3000")).toBe("http://localhost:3000/");
    expect(normalizeBrowserUrl("localhost:5173/app")).toBe("http://localhost:5173/app");
    expect(normalizeBrowserUrl("127.0.0.1:8010")).toBe("http://127.0.0.1:8010/");
    expect(normalizeBrowserUrl("example.com/docs")).toBe("https://example.com/docs");
    expect(normalizeBrowserUrl("https://github.com/nexus-research-lab")).toBe("https://github.com/nexus-research-lab");

    expect(normalizeBrowserUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeBrowserUrl("file:///etc/passwd")).toBeNull();
    expect(normalizeBrowserUrl("data:text/html,<h1>x</h1>")).toBeNull();
    expect(normalizeBrowserUrl("not a url")).toBeNull();
    expect(normalizeBrowserUrl("")).toBeNull();
  });

  it("detects loopback URLs and derives tab titles", () => {
    expect(isLoopbackUrl("http://localhost:3000/")).toBe(true);
    expect(isLoopbackUrl("http://127.0.0.1:8010/")).toBe(true);
    expect(isLoopbackUrl("https://example.com/")).toBe(false);

    expect(deriveBrowserTabTitle("http://localhost:3000/app")).toBe("localhost:3000");
    expect(deriveBrowserTabTitle("https://example.com/docs", "Example Docs")).toBe("Example Docs");
  });
});

describe("WorkbenchBrowserView (iframe mode)", () => {
  it("opens quick localhost targets, navigates back/forward, and rejects unsafe schemes", async () => {
    const user = userEvent.setup();
    const onTabMetaChange = vi.fn();

    renderBrowser({ onTabMetaChange });

    // 空态展示快捷本地目标。
    await user.click(screen.getByRole("button", { name: "localhost:3000" }));
    const frame = document.querySelector("iframe");
    expect(frame).not.toBeNull();
    expect(frame?.getAttribute("src")).toBe("http://localhost:3000/");
    expect(frame?.getAttribute("sandbox")).toContain("allow-scripts");
    expect(onTabMetaChange).toHaveBeenLastCalledWith({
      title: "localhost:3000",
      url: "http://localhost:3000/",
    });

    // 地址栏输入外部站点 -> 显示安全内嵌提示并支持前进/后退。
    const addressInput = screen.getByRole("textbox", { name: MESSAGES.en["workbench.browser_url_label"] });
    await user.clear(addressInput);
    await user.type(addressInput, "example.com/guide{enter}");
    expect(document.querySelector("iframe")?.getAttribute("src")).toBe("https://example.com/guide");
    expect(screen.getByText(MESSAGES.en["workbench.browser_iframe_embed_hint"])).toBeTruthy();

    await user.click(screen.getByRole("button", { name: MESSAGES.en["workbench.browser_back"] }));
    expect(document.querySelector("iframe")?.getAttribute("src")).toBe("http://localhost:3000/");

    await user.click(screen.getByRole("button", { name: MESSAGES.en["workbench.browser_forward"] }));
    expect(document.querySelector("iframe")?.getAttribute("src")).toBe("https://example.com/guide");

    // 拒绝危险协议并提示用户，不替换当前 iframe 地址。
    await user.clear(addressInput);
    await user.type(addressInput, "javascript:alert(1){enter}");
    expect(screen.getByRole("alert").textContent).toContain(MESSAGES.en["workbench.browser_invalid_url"]);
    expect(document.querySelector("iframe")?.getAttribute("src")).toBe("https://example.com/guide");
  });

  it("opens current URL in system browser", async () => {
    const user = userEvent.setup();
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);

    renderBrowser({ initialUrl: "http://localhost:5173" });
    await user.click(screen.getByRole("button", { name: MESSAGES.en["workbench.browser_open_external"] }));

    expect(openSpy).toHaveBeenCalledWith(
      "http://localhost:5173/",
      "_blank",
      "noopener,noreferrer",
    );
  });
});

describe("WorkbenchBrowserView (native desktop bridge mode)", () => {
  it("creates, hides during modal occlusion, receives native state events, and destroys pane on unmount", async () => {
    const invoke = vi.fn(async () => ({ created: true, updated: true, destroyed: true }));
    window.__NEXUS_DESKTOP_RUNTIME__ = {
      app_mode: "desktop",
      platform: "macos",
    };
    window.__NEXUS_DESKTOP_BRIDGE__ = { invoke } as never;

    const onTabMetaChange = vi.fn();
    const { unmount } = renderBrowser({
      initialUrl: "https://example.com",
      isVisible: true,
      onTabMetaChange,
      paneId: "wb-browser-native",
    });

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith(expect.objectContaining({
        kind: "browser.create",
        payload: expect.objectContaining({
          pane_id: "wb-browser-native",
          url: "https://example.com/",
        }),
      }));
    });

    // 原生窗格推送标题与历史状态变更。
    act(() => {
      window.dispatchEvent(new CustomEvent(DESKTOP_BROWSER_STATE_EVENT, {
        detail: {
          can_go_back: true,
          can_go_forward: false,
          is_loading: false,
          pane_id: "wb-browser-native",
          title: "Example Domain",
          url: "https://example.com/about",
        },
      }));
    });

    expect(onTabMetaChange).toHaveBeenLastCalledWith({
      title: "Example Domain",
      url: "https://example.com/about",
    });
    expect(
      (screen.getByRole("button", { name: MESSAGES.en["workbench.browser_back"] }) as HTMLButtonElement).disabled,
    ).toBe(false);

    // 打开 React 模态框时自动隐藏原生子窗格，避免覆盖前端对话框。
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    act(() => {
      document.body.appendChild(dialog);
    });

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith(expect.objectContaining({
        kind: "browser.set_visible",
        payload: { pane_id: "wb-browser-native", visible: false },
      }));
    });

    // 关闭对话框后恢复可见。
    act(() => {
      dialog.remove();
    });
    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith(expect.objectContaining({
        kind: "browser.set_visible",
        payload: { pane_id: "wb-browser-native", visible: true },
      }));
    });

    // 卸载销毁原生窗格。
    unmount();
    expect(invoke).toHaveBeenCalledWith(expect.objectContaining({
      kind: "browser.destroy",
      payload: { pane_id: "wb-browser-native" },
    }));
  });

  it("falls back smoothly to iframe preview when desktop host does not support browser.create", async () => {
    const invoke = vi.fn(async () => {
      throw new Error("Unsupported bridge kind: browser.create");
    });
    window.__NEXUS_DESKTOP_RUNTIME__ = {
      app_mode: "desktop",
      platform: "macos",
    };
    window.__NEXUS_DESKTOP_BRIDGE__ = { invoke } as never;

    renderBrowser({ initialUrl: "http://localhost:3000", paneId: "wb-browser-fallback" });

    await waitFor(() => {
      const iframe = document.querySelector("iframe");
      expect(iframe).not.toBeNull();
      expect(iframe?.getAttribute("src")).toBe("http://localhost:3000/");
    });

    const iframe = document.querySelector("iframe");
    if (iframe) {
      fireEvent.load(iframe);
    }
  });

  it("hides native pane during onboarding tour and splitter drag, and auto-focuses blank address bar", async () => {
    const invoke = vi.fn(async () => ({ created: true, updated: true, destroyed: true }));
    window.__NEXUS_DESKTOP_RUNTIME__ = {
      app_mode: "desktop",
      platform: "windows",
    };
    window.__NEXUS_DESKTOP_BRIDGE__ = { invoke } as never;

    const blankView = renderBrowser({ initialUrl: "", isVisible: true, paneId: "wb-browser-blank" });
    await waitFor(() => {
      expect(document.activeElement).toBe(
        screen.getByRole("textbox", { name: MESSAGES.en["workbench.browser_url_label"] }),
      );
    });
    blankView.unmount();

    const { unmount } = renderBrowser({
      initialUrl: "http://localhost:3000",
      isVisible: true,
      paneId: "wb-browser-tour",
    });

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith(expect.objectContaining({ kind: "browser.create" }));
    });

    const tourBackdrop = document.createElement("div");
    tourBackdrop.setAttribute("data-onboarding-tour-backdrop", "true");
    act(() => {
      document.body.appendChild(tourBackdrop);
    });
    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith(expect.objectContaining({
        kind: "browser.set_visible",
        payload: { pane_id: "wb-browser-tour", visible: false },
      }));
    });
    invoke.mockClear();
    act(() => {
      tourBackdrop.remove();
    });
    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith(expect.objectContaining({
        kind: "browser.set_visible",
        payload: { pane_id: "wb-browser-tour", visible: true },
      }));
    });

    invoke.mockClear();
    act(() => {
      document.documentElement.setAttribute("data-resize-cursor", "col-resize");
    });
    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith(expect.objectContaining({
        kind: "browser.set_visible",
        payload: { pane_id: "wb-browser-tour", visible: false },
      }));
    });
    invoke.mockClear();
    act(() => {
      document.documentElement.removeAttribute("data-resize-cursor");
    });
    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith(expect.objectContaining({
        kind: "browser.set_visible",
        payload: { pane_id: "wb-browser-tour", visible: true },
      }));
    });

    unmount();
  });

  it("defers native browser creation for hidden persisted tabs until visible and preserves title", async () => {
    const invoke = vi.fn(async () => ({ created: true, updated: true, destroyed: true }));
    window.__NEXUS_DESKTOP_RUNTIME__ = {
      app_mode: "desktop",
      platform: "macos",
    };
    window.__NEXUS_DESKTOP_BRIDGE__ = { invoke } as never;

    const onTabMetaChange = vi.fn();
    const { rerender } = renderBrowser({
      initialUrl: "https://docs.example.com/guide",
      isVisible: false,
      onTabMetaChange,
      paneId: "wb-browser-hidden",
    });

    // 非活动标签页挂载时不立即创建原生 WKWebView，也不覆盖已持久化的标题。
    expect(invoke).not.toHaveBeenCalled();
    expect(onTabMetaChange).not.toHaveBeenCalled();

    rerender(
      <I18N_CONTEXT.Provider value={{
        locale: "en",
        setLocale: vi.fn(),
        t: (key, params) => Object.entries(params ?? {}).reduce(
          (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
          MESSAGES.en[key],
        ),
      }}>
        <WorkbenchBrowserView
          initialUrl="https://docs.example.com/guide"
          isVisible
          onTabMetaChange={onTabMetaChange}
          paneId="wb-browser-hidden"
        />
      </I18N_CONTEXT.Provider>,
    );

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith(expect.objectContaining({
        kind: "browser.create",
        payload: expect.objectContaining({
          pane_id: "wb-browser-hidden",
          url: "https://docs.example.com/guide",
        }),
      }));
    });
  });

  it("preserves failing URL across trailing KVO events and lets users dismiss the error banner", async () => {
    const user = userEvent.setup();
    const invoke = vi.fn(async () => ({ created: true, updated: true }));
    window.__NEXUS_DESKTOP_RUNTIME__ = {
      app_mode: "desktop",
      platform: "macos",
    };
    window.__NEXUS_DESKTOP_BRIDGE__ = { invoke } as never;

    renderBrowser({
      initialUrl: "https://example.com",
      isVisible: true,
      paneId: "wb-browser-error",
    });

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith(expect.objectContaining({ kind: "browser.create" }));
    });

    // 原生导航失败后保持错误横幅，并保留失败 URL（即使紧随其后的 KVO 未携带 error）。
    act(() => {
      window.dispatchEvent(new CustomEvent(DESKTOP_BROWSER_STATE_EVENT, {
        detail: {
          can_go_back: true,
          can_go_forward: false,
          error: "Could not connect to the server.",
          is_loading: false,
          pane_id: "wb-browser-error",
          title: "",
          url: "http://127.0.0.1:1/",
        },
      }));
      window.dispatchEvent(new CustomEvent(DESKTOP_BROWSER_STATE_EVENT, {
        detail: {
          can_go_back: true,
          can_go_forward: false,
          is_loading: false,
          pane_id: "wb-browser-error",
          title: "",
          url: "http://127.0.0.1:1/",
        },
      }));
    });

    expect(screen.getByRole("alert").textContent).toContain("Could not connect to the server.");
    const addressInput = screen.getByRole("textbox", { name: MESSAGES.en["workbench.browser_url_label"] }) as HTMLInputElement;
    expect(addressInput.value).toBe("http://127.0.0.1:1/");

    // 错误横幅可手动关闭。
    await user.click(screen.getByRole("button", { name: MESSAGES.en["common.close"] }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("unmounts fallback browser iframe while hidden and restores URL when visible again", () => {
    const { rerender } = renderBrowser({
      initialUrl: "http://localhost:5173/demo",
      isVisible: true,
      paneId: "wb-browser-suspend",
    });

    expect(document.querySelector("iframe")?.getAttribute("src")).toBe("http://localhost:5173/demo");

    rerender(
      <I18N_CONTEXT.Provider value={{
        locale: "en",
        setLocale: vi.fn(),
        t: (key, params) => Object.entries(params ?? {}).reduce(
          (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
          MESSAGES.en[key],
        ),
      }}>
        <WorkbenchBrowserView
          initialUrl="http://localhost:5173/demo"
          isVisible={false}
          paneId="wb-browser-suspend"
        />
      </I18N_CONTEXT.Provider>,
    );

    expect(document.querySelector("iframe")).toBeNull();
    expect(document.querySelector('[data-browser-iframe-suspended="true"]')).not.toBeNull();

    rerender(
      <I18N_CONTEXT.Provider value={{
        locale: "en",
        setLocale: vi.fn(),
        t: (key, params) => Object.entries(params ?? {}).reduce(
          (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
          MESSAGES.en[key],
        ),
      }}>
        <WorkbenchBrowserView
          initialUrl="http://localhost:5173/demo"
          isVisible
          paneId="wb-browser-suspend"
        />
      </I18N_CONTEXT.Provider>,
    );

    expect(document.querySelector("iframe")?.getAttribute("src")).toBe("http://localhost:5173/demo");
  });

  it("adopts an Agent-created native pane and only hides it on unmount", async () => {
    const invoke = vi.fn(async () => ({ created: true, updated: true, destroyed: true }));
    window.__NEXUS_DESKTOP_RUNTIME__ = { app_mode: "desktop", platform: "macos" };
    window.__NEXUS_DESKTOP_BRIDGE__ = { invoke } as never;
    await createDesktopBrowserPane("wb-browser-agent", "https://example.com/", { height: 0, width: 0, x: 0, y: 0 });
    invoke.mockClear();

    const { unmount } = renderBrowser({
      initialUrl: "https://example.com/",
      isVisible: true,
      keepNativeAlive: true,
      paneId: "wb-browser-agent",
    });
    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith(expect.objectContaining({
        kind: "browser.set_visible",
        payload: { pane_id: "wb-browser-agent", visible: true },
      }));
    });
    expect(invoke).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "browser.create" }));

    invoke.mockClear();
    unmount();
    expect(invoke).toHaveBeenCalledWith(expect.objectContaining({
      kind: "browser.set_visible",
      payload: { pane_id: "wb-browser-agent", visible: false },
    }));
    expect(invoke).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "browser.destroy" }));
    await destroyDesktopBrowserPane("wb-browser-agent");
  });

  it("caches initial state emitted during browser.create and hydrates remounted Agent pane", async () => {
    const invoke = vi.fn(async (request: { kind: string }) => {
      if (request.kind === "browser.create") {
        // 模拟原生 createPane 在返回前同步派发初始状态事件。
        window.dispatchEvent(new CustomEvent(DESKTOP_BROWSER_STATE_EVENT, {
          detail: {
            can_go_back: true,
            can_go_forward: false,
            is_loading: false,
            pane_id: "wb-browser-agent-hydrated",
            title: "Hydrated Page",
            url: "https://example.com/loaded",
          },
        }));
      }
      return { created: true, updated: true, destroyed: true };
    });
    window.__NEXUS_DESKTOP_RUNTIME__ = { app_mode: "desktop", platform: "macos" };
    window.__NEXUS_DESKTOP_BRIDGE__ = { invoke } as never;

    await createDesktopBrowserPane("wb-browser-agent-hydrated", "https://example.com/loaded", {
      height: 0, width: 0, x: 0, y: 0,
    });

    const onTabMetaChange = vi.fn();
    renderBrowser({
      initialUrl: "https://example.com/loaded",
      isVisible: true,
      keepNativeAlive: true,
      onTabMetaChange,
      paneId: "wb-browser-agent-hydrated",
    });

    // 重挂已有窗格时应立即水合缓存状态：后退按钮可用、不再卡在 loading。
    expect((screen.getByRole("button", { name: MESSAGES.en["workbench.browser_back"] }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByRole("button", { name: MESSAGES.en["workbench.browser_stop"] })).toBeNull();
    expect(onTabMetaChange).toHaveBeenCalledWith({
      title: "Hydrated Page",
      url: "https://example.com/loaded",
    });
    await destroyDesktopBrowserPane("wb-browser-agent-hydrated");
  });
});
