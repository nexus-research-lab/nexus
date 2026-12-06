// INPUT: 当前 Agent ID、标签持久化的 terminalId、可见性、Composer 草稿作用域与浏览器打开回调。
// OUTPUT: 基于 xterm.js 的交互式终端视图：复用或创建 PTY、断线自动重连并以服务端快照重建屏幕、搜索、链接直开与选中/最近输出作为引用片段发往聊天。
// POS: 工作台 Terminal 标签核心内容；经 React.lazy 懒加载，不进入主包。terminalId 的持久化归 store/workbench.ts。

"use client";

import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import "./terminal-font.css";
import { RotateCcw, Search, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { getDesktopWebsocketProtocols } from "@/config/desktop-runtime";
import { useComposerDraftStore } from "@/features/conversation/shared/composer/composer-draft-store";
import { useWorkspaceFileScope } from "@/hooks/agent/workspace-file-scope";
import {
  buildTerminalWebSocketUrl,
  closeTerminalApi,
  createTerminalApi,
  listTerminalsApi,
  type TerminalSessionInfo,
} from "@/lib/api/agent/terminal-api";
import { ApiRequestError } from "@/lib/api/core/http-error";
import { useI18n } from "@/shared/i18n/i18n-context";
import { useTheme } from "@/shared/theme/theme-context";
import { UiButton, UiIconButton } from "@/shared/ui/button/button";
import { cn } from "@/shared/ui/class-name";
import { UiResourceState } from "@/shared/ui/display/resource-state";
import { UiSearchInput } from "@/shared/ui/form/form-control";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";

import { QuoteReplyIcon } from "../quote-reply-icon";
import { extractRecentTerminalOutput } from "./terminal-buffer-output";
import {
  ensureTerminalSymbolsFontLoaded,
  loadTerminalSystemFonts,
  resolveTerminalFontFamily,
} from "./terminal-font";
import { getWorkbenchTerminalTheme } from "./terminal-theme";

interface WorkbenchTerminalViewProps {
  agentId: string;
  composerDraftScopeKey: string | null;
  cwd?: string;
  isVisible: boolean;
  onBindTerminal?: (terminalId: string | null) => void;
  onOpenUrlInBrowser?: (url: string) => void;
  terminalId: string | null;
}

type TerminalStatus = "connecting" | "running" | "reconnecting" | "exited" | "error";

const RESIZE_DEBOUNCE_MS = 60;
const RECONNECT_DELAYS_MS = [300, 800, 1600, 3000, 5000];

export function WorkbenchTerminalView({
  agentId,
  composerDraftScopeKey,
  cwd,
  isVisible,
  onBindTerminal,
  onOpenUrlInBrowser,
  terminalId,
}: WorkbenchTerminalViewProps) {
  const { t } = useI18n();
  const { theme } = useTheme();
  const fileScope = useWorkspaceFileScope();
  const projectId = fileScope?.kind === "project" ? fileScope.projectId.trim() : "";
  const containerRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const searchAddonRef = useRef<SearchAddon | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  // 当前绑定的 PTY；初值来自持久化标签，新建后立即回写标签，避免刷新或切换 Room 后遗留孤儿进程。
  const boundTerminalIdRef = useRef<string | null>(terminalId);
  const onOpenUrlRef = useRef(onOpenUrlInBrowser);
  const onBindRef = useRef(onBindTerminal);
  onOpenUrlRef.current = onOpenUrlInBrowser;
  onBindRef.current = onBindTerminal;

  const [status, setStatus] = useState<TerminalStatus>("connecting");
  const [sessionInfo, setSessionInfo] = useState<TerminalSessionInfo | null>(null);
  const [exitCode, setExitCode] = useState<number | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [hasSelection, setHasSelection] = useState(false);
  const [hasOutput, setHasOutput] = useState(false);
  const [connectGeneration, setConnectGeneration] = useState(0);
  // 首次可见后才挂接 PTY：隐藏标签的宿主尺寸为 0，提前回放快照会按默认列宽重排 readline 光标序列而错行。
  const [hasBeenVisible, setHasBeenVisible] = useState(isVisible);
  if (isVisible && !hasBeenVisible) {
    setHasBeenVisible(true);
  }

  const sendResize = useCallback((cols: number, rows: number) => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      return;
    }
    socket.send(JSON.stringify({ type: "resize", cols, rows }));
  }, []);

  const fitTerminal = useCallback(() => {
    const fitAddon = fitAddonRef.current;
    const term = terminalRef.current;
    const el = containerRef.current;
    if (!fitAddon || !term || !el || el.clientWidth === 0 || el.clientHeight === 0) {
      return;
    }
    try {
      fitAddon.fit();
      sendResize(term.cols, term.rows);
    } catch {
      // 忽略容器瞬间收缩引起的测量异常。
    }
  }, [sendResize]);

  // 初始化 xterm.js 实例并绑定生命周期。
  useEffect(() => {
    const host = containerRef.current;
    if (!host) {
      return;
    }
    let disposed = false;
    const term = new Terminal({
      allowProposedApi: false,
      convertEol: false,
      cursorBlink: true,
      customGlyphs: true,
      fontFamily: resolveTerminalFontFamily(host),
      fontSize: 13,
      lineHeight: 1.35,
      scrollback: 5000,
      theme: getWorkbenchTerminalTheme(theme),
    });
    const fitAddon = new FitAddon();
    const searchAddon = new SearchAddon();
    const webLinksAddon = new WebLinksAddon((event, uri) => {
      event.preventDefault();
      if (onOpenUrlRef.current) {
        onOpenUrlRef.current(uri);
        return;
      }
      window.open(uri, "_blank", "noopener,noreferrer");
    });

    term.loadAddon(fitAddon);
    term.loadAddon(searchAddon);
    term.loadAddon(webLinksAddon);
    term.open(host);

    terminalRef.current = term;
    fitAddonRef.current = fitAddon;
    searchAddonRef.current = searchAddon;

    const refreshTerminalGlyphs = () => {
      if (disposed) {
        return;
      }
      term.clearTextureAtlas();
      if (term.rows > 0) {
        term.refresh(0, term.rows - 1);
      }
      fitTerminal();
    };

    // 异步读取本机已安装的 Nerd Font 与按需加载内置符号字体；就绪后清空字形缓存并重绘当前屏幕。
    void loadTerminalSystemFonts().then((families) => {
      if (disposed || families.length === 0) {
        return;
      }
      const nextFontFamily = resolveTerminalFontFamily(host, families);
      if (term.options.fontFamily !== nextFontFamily) {
        term.options.fontFamily = nextFontFamily;
        refreshTerminalGlyphs();
      }
    });
    void ensureTerminalSymbolsFontLoaded().then((loaded) => {
      if (loaded) {
        refreshTerminalGlyphs();
      }
    });

    const encoder = new TextEncoder();
    const dataDisposable = term.onData((data) => {
      const socket = socketRef.current;
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(encoder.encode(data));
      }
    });
    const selectionDisposable = term.onSelectionChange(() => {
      setHasSelection(Boolean(term.getSelection().trim()));
    });

    let resizeTimer: number | null = null;
    const resizeObserver = new ResizeObserver(() => {
      if (resizeTimer !== null) {
        window.clearTimeout(resizeTimer);
      }
      resizeTimer = window.setTimeout(() => {
        fitTerminal();
      }, RESIZE_DEBOUNCE_MS);
    });
    resizeObserver.observe(host);

    return () => {
      disposed = true;
      if (resizeTimer !== null) {
        window.clearTimeout(resizeTimer);
      }
      resizeObserver.disconnect();
      selectionDisposable.dispose();
      dataDisposable.dispose();
      term.dispose();
      terminalRef.current = null;
      fitAddonRef.current = null;
      searchAddonRef.current = null;
    };
    // 主题通过独立 effect 热更新，避免切主题销毁终端会话。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitTerminal]);

  // 主题变化时热同步 xterm 配色。
  useEffect(() => {
    const term = terminalRef.current;
    if (term) {
      term.options.theme = getWorkbenchTerminalTheme(theme);
    }
  }, [theme]);

  // 折叠恢复或切回标签时重新测量尺寸并聚焦。
  useEffect(() => {
    if (!isVisible) {
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      fitTerminal();
      terminalRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [fitTerminal, isVisible]);

  // 复用或创建 PTY 会话并建立 WebSocket 双向流；连接意外断开时按退避重连，服务端回放快照重建屏幕。
  useEffect(() => {
    if (!hasBeenVisible) {
      return;
    }
    let cancelled = false;
    let activeSocket: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    const resolveTerminalId = async (): Promise<string> => {
      const existingId = boundTerminalIdRef.current;
      if (existingId) {
        const sessions = await listTerminalsApi(agentId);
        const existing = sessions.find((item) => item.terminal_id === existingId);
        if (existing) {
          setSessionInfo(existing);
          return existingId;
        }
      }
      const term = terminalRef.current;
      const created = await createTerminalApi(agentId, {
        cols: term?.cols ?? 100,
        cwd,
        ...(projectId ? { project_id: projectId } : {}),
        rows: term?.rows ?? 28,
      });
      boundTerminalIdRef.current = created.terminal_id;
      setSessionInfo(created);
      onBindRef.current?.(created.terminal_id);
      return created.terminal_id;
    };

    const openSocket = (id: string) => {
      const protocols = getDesktopWebsocketProtocols();
      const socket = protocols.length > 0
        ? new WebSocket(buildTerminalWebSocketUrl(id), protocols)
        : new WebSocket(buildTerminalWebSocketUrl(id));
      socket.binaryType = "arraybuffer";
      activeSocket = socket;
      socketRef.current = socket;
      let exited = false;

      socket.onopen = () => {
        if (cancelled) return;
        attempt = 0;
        // 服务端首帧是完整环形缓冲快照；先清屏再回放，重连不会叠出重复内容。
        terminalRef.current?.reset();
        setStatus("running");
        fitTerminal();
      };

      socket.onmessage = (event) => {
        if (cancelled) return;
        const term = terminalRef.current;
        if (!term) return;
        if (event.data instanceof ArrayBuffer) {
          if (event.data.byteLength > 0) {
            setHasOutput(true);
            term.write(new Uint8Array(event.data));
          }
          return;
        }
        if (typeof event.data !== "string") return;
        try {
          const payload = JSON.parse(event.data) as { exit_code?: number | null; type?: string };
          if (payload.type === "exit") {
            exited = true;
            setExitCode(payload.exit_code ?? 0);
            setStatus("exited");
          }
        } catch {
          if (event.data.length > 0) {
            setHasOutput(true);
            term.write(event.data);
          }
        }
      };

      socket.onclose = () => {
        if (cancelled) return;
        if (socketRef.current === socket) {
          socketRef.current = null;
        }
        if (exited) return;
        if (attempt >= RECONNECT_DELAYS_MS.length) {
          setErrorCode(null);
          setStatus("error");
          return;
        }
        setStatus("reconnecting");
        const delay = RECONNECT_DELAYS_MS[attempt];
        attempt += 1;
        reconnectTimer = window.setTimeout(() => {
          reconnectTimer = null;
          void connect();
        }, delay);
      };
    };

    const connect = async () => {
      try {
        const id = await resolveTerminalId();
        if (cancelled) return;
        openSocket(id);
      } catch (error) {
        if (cancelled) return;
        const code = error instanceof ApiRequestError
          ? error.failure?.code ?? null
          : null;
        setErrorCode(code);
        setStatus("error");
      }
    };

    setStatus("connecting");
    setErrorCode(null);
    setExitCode(null);
    void connect();

    return () => {
      cancelled = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      activeSocket?.close();
      if (socketRef.current === activeSocket) {
        socketRef.current = null;
      }
    };
  }, [agentId, connectGeneration, cwd, fitTerminal, hasBeenVisible, projectId]);

  const handleRestart = useCallback(() => {
    const previousId = boundTerminalIdRef.current;
    if (previousId) {
      void closeTerminalApi(agentId, previousId).catch(() => undefined);
    }
    boundTerminalIdRef.current = null;
    onBindRef.current?.(null);
    terminalRef.current?.reset();
    setHasOutput(false);
    setSessionInfo(null);
    setConnectGeneration((value) => value + 1);
  }, [agentId]);

  const appendSnippetToChat = useCallback((content: string) => {
    const trimmed = content.trim();
    if (!trimmed || !composerDraftScopeKey) {
      return;
    }
    // 以引用片段进入草稿：输入框只显示单行引用条，发送时才拼成代码块，后一次引用替换前一次。
    useComposerDraftStore.getState().update_composer_draft(
      composerDraftScopeKey,
      (current) => ({ ...current, quote: trimmed }),
    );
  }, [composerDraftScopeKey]);

  const handleSendSelectionToChat = useCallback(() => {
    appendSnippetToChat(terminalRef.current?.getSelection() ?? "");
  }, [appendSnippetToChat]);

  const handleSendRecentOutputToChat = useCallback(() => {
    const recent = extractRecentTerminalOutput(terminalRef.current?.buffer.active);
    appendSnippetToChat(recent);
  }, [appendSnippetToChat]);

  const handleSearchChange = useCallback((value: string) => {
    setSearchQuery(value);
    if (value.trim()) {
      searchAddonRef.current?.findNext(value);
    }
  }, []);

  const errorMessage = errorCode === "terminal.sandbox_unavailable"
    ? t("workbench.terminal_sandbox_unavailable")
    : errorCode === "terminal.limit_reached"
      ? t("workbench.terminal_limit_reached")
      : t("workbench.terminal_connect_failed");
  const statusLabel = status === "exited"
    ? t("workbench.terminal_exited", { code: exitCode ?? 0 })
    : status === "reconnecting"
      ? t("workbench.terminal_reconnecting")
      : null;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex h-8 shrink-0 items-center gap-2 border-b divider-subtle pl-3 pr-1.5">
        <span className={cn("min-w-0 flex-1 truncate", getUiTypographyClassName({ role: "metadata", tone: "muted" }))}>
          {sessionInfo?.shell ?? ""}
          {sessionInfo?.cwd && sessionInfo.cwd !== "." ? ` · ${sessionInfo.cwd}` : ""}
          {statusLabel ? ` · ${statusLabel}` : ""}
        </span>
        <div className="flex shrink-0 items-center gap-0.5">
          {composerDraftScopeKey && hasSelection ? (
            <UiButton onClick={handleSendSelectionToChat} size="xs" variant="ghost">
              <QuoteReplyIcon className="h-3.5 w-3.5" />
              {t("workbench.terminal_send_to_chat")}
            </UiButton>
          ) : composerDraftScopeKey && hasOutput ? (
            <UiButton onClick={handleSendRecentOutputToChat} size="xs" variant="ghost">
              <QuoteReplyIcon className="h-3.5 w-3.5" />
              {t("workbench.terminal_send_recent_to_chat")}
            </UiButton>
          ) : null}
          {status === "exited" ? (
            <UiIconButton
              aria-label={t("workbench.terminal_restart")}
              onClick={handleRestart}
              size="xs"
              tooltip={t("workbench.terminal_restart")}
              variant="ghost"
            >
              <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
            </UiIconButton>
          ) : null}
          <UiIconButton
            aria-label={t("workbench.terminal_search")}
            aria-pressed={searchOpen}
            onClick={() => setSearchOpen((open) => !open)}
            size="xs"
            tooltip={t("workbench.terminal_search")}
            variant="ghost"
          >
            <Search aria-hidden="true" className="h-3.5 w-3.5" />
          </UiIconButton>
        </div>
      </div>

      {searchOpen ? (
        <div className="flex shrink-0 items-center gap-1.5 border-b divider-subtle py-1.5 pl-3 pr-1.5">
          <UiSearchInput
            aria-label={t("workbench.terminal_search")}
            className="flex-1"
            onChange={handleSearchChange}
            onKeyDown={(event) => {
              if (event.key === "Enter" && searchQuery.trim()) {
                if (event.shiftKey) {
                  searchAddonRef.current?.findPrevious(searchQuery);
                } else {
                  searchAddonRef.current?.findNext(searchQuery);
                }
              } else if (event.key === "Escape") {
                setSearchOpen(false);
                terminalRef.current?.focus();
              }
            }}
            placeholder={t("workbench.terminal_search_placeholder")}
            value={searchQuery}
          />
          <UiIconButton
            aria-label={t("common.close")}
            onClick={() => setSearchOpen(false)}
            size="xs"
            variant="ghost"
          >
            <X aria-hidden="true" className="h-3.5 w-3.5" />
          </UiIconButton>
        </div>
      ) : null}

      {/* xterm 宿主常驻：错误态只覆盖其上，重启后仍复用同一 xterm 实例。 */}
      {/* 内边距区域与 xterm 画布同色，终端整块铺满工具条下方，不出现内嵌色块。 */}
      <div
        className="relative min-h-0 flex-1 overflow-hidden"
        style={{ backgroundColor: getWorkbenchTerminalTheme(theme).background }}
      >
        <div
          aria-label={t("workbench.tab_terminal")}
          className={cn("h-full w-full px-3 py-1.5", status === "error" && "invisible")}
          ref={containerRef}
        />
        {status === "error" ? (
          <div className="absolute inset-0 flex items-center justify-center p-4">
            <UiResourceState
              impact={errorMessage}
              primaryAction={
                errorCode === "terminal.sandbox_unavailable"
                  ? undefined
                  : { label: t("workbench.terminal_restart"), onClick: handleRestart }
              }
              size="sm"
              state="error"
              title={t("workbench.terminal_error_title")}
              variant="plain"
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}
