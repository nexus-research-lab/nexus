// INPUT: 当前 Agent ID、终端标签状态、可见性、Composer 草稿作用域与浏览器打开回调。
// OUTPUT: 基于 xterm.js 的交互式终端视图，支持二进制 PTY 通信、折叠保活、搜索、本地链接直开与选中发往聊天。
// POS: 工作台 Terminal 标签核心内容；经 React.lazy 懒加载，不进入主包。

"use client";

import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import {
  MessageSquarePlus,
  RotateCcw,
  Search,
  Terminal as TerminalIcon,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { getDesktopWebsocketProtocols } from "@/config/desktop-runtime";
import { useComposerDraftStore } from "@/features/conversation/shared/composer/composer-draft-store";
import {
  buildTerminalWebSocketUrl,
  createTerminalApi,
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

import { getWorkbenchTerminalTheme } from "./terminal-theme";

interface WorkbenchTerminalViewProps {
  agentId: string;
  composerDraftScopeKey: string | null;
  cwd?: string;
  initialTerminalId?: string | null;
  isVisible: boolean;
  onOpenUrlInBrowser?: (url: string) => void;
  onTerminalSessionBound?: (session: TerminalSessionInfo) => void;
}

type TerminalStatus = "connecting" | "running" | "exited" | "error";

const RESIZE_DEBOUNCE_MS = 60;

export function WorkbenchTerminalView({
  agentId,
  composerDraftScopeKey,
  cwd,
  initialTerminalId = null,
  isVisible,
  onOpenUrlInBrowser,
  onTerminalSessionBound,
}: WorkbenchTerminalViewProps) {
  const { t } = useI18n();
  const { theme } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const searchAddonRef = useRef<SearchAddon | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const sessionIdRef = useRef<string | null>(initialTerminalId);
  const onOpenUrlRef = useRef(onOpenUrlInBrowser);
  const onBoundRef = useRef(onTerminalSessionBound);
  onOpenUrlRef.current = onOpenUrlInBrowser;
  onBoundRef.current = onTerminalSessionBound;

  const [status, setStatus] = useState<TerminalStatus>("connecting");
  const [sessionInfo, setSessionInfo] = useState<TerminalSessionInfo | null>(null);
  const [exitCode, setExitCode] = useState<number | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [hasSelection, setHasSelection] = useState(false);
  const [restartCounter, setRestartCounter] = useState(0);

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
    const term = new Terminal({
      allowProposedApi: false,
      convertEol: false,
      cursorBlink: true,
      fontFamily: "var(--font-mono), ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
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

  // 创建/绑定 PTY 会话并建立 WebSocket 双向流。
  useEffect(() => {
    let cancelled = false;
    let activeSocket: WebSocket | null = null;

    const connect = async () => {
      setStatus("connecting");
      setErrorCode(null);
      setExitCode(null);

      try {
        let terminalId = restartCounter === 0 ? sessionIdRef.current : null;
        if (!terminalId) {
          const cols = terminalRef.current?.cols ?? 100;
          const rows = terminalRef.current?.rows ?? 28;
          const created = await createTerminalApi(agentId, { cwd, cols, rows });
          if (cancelled) return;
          terminalId = created.terminal_id;
          sessionIdRef.current = terminalId;
          setSessionInfo(created);
          onBoundRef.current?.(created);
        }

        const wsUrl = buildTerminalWebSocketUrl(terminalId);
        const protocols = getDesktopWebsocketProtocols();
        const socket = protocols.length > 0
          ? new WebSocket(wsUrl, protocols)
          : new WebSocket(wsUrl);
        socket.binaryType = "arraybuffer";
        activeSocket = socket;
        socketRef.current = socket;

        socket.onopen = () => {
          if (cancelled) return;
          setStatus("running");
          fitTerminal();
        };

        socket.onmessage = (event) => {
          if (cancelled) return;
          const term = terminalRef.current;
          if (!term) return;
          if (event.data instanceof ArrayBuffer) {
            term.write(new Uint8Array(event.data));
            return;
          }
          if (typeof event.data === "string") {
            try {
              const payload = JSON.parse(event.data) as { exit_code?: number | null; type?: string };
              if (payload.type === "exit") {
                setExitCode(payload.exit_code ?? 0);
                setStatus("exited");
              }
            } catch {
              term.write(event.data);
            }
          }
        };

        socket.onerror = () => {
          if (cancelled) return;
          setStatus((current) => (current === "exited" ? "exited" : "error"));
        };

        socket.onclose = () => {
          if (cancelled) return;
          if (socketRef.current === socket) {
            socketRef.current = null;
          }
          setStatus((current) => (current === "running" ? "exited" : current));
        };
      } catch (error) {
        if (cancelled) return;
        const code = error instanceof ApiRequestError
          ? error.failure?.code ?? null
          : null;
        setErrorCode(code);
        setStatus("error");
      }
    };

    void connect();

    return () => {
      cancelled = true;
      if (activeSocket) {
        activeSocket.close();
      }
      if (socketRef.current === activeSocket) {
        socketRef.current = null;
      }
    };
  }, [agentId, cwd, fitTerminal, restartCounter]);

  const handleRestart = useCallback(() => {
    terminalRef.current?.reset();
    sessionIdRef.current = null;
    setRestartCounter((count) => count + 1);
  }, []);

  const handleClear = useCallback(() => {
    terminalRef.current?.clear();
  }, []);

  const handleSendSelectionToChat = useCallback(() => {
    const selected = terminalRef.current?.getSelection().trim();
    if (!selected || !composerDraftScopeKey) {
      return;
    }
    const snippet = `\`\`\`text\n${selected}\n\`\`\``;
    useComposerDraftStore.getState().update_composer_draft(
      composerDraftScopeKey,
      (current) => ({
        ...current,
        input: current.input.trim()
          ? `${current.input}\n\n${snippet}`
          : snippet,
      }),
    );
  }, [composerDraftScopeKey]);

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

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b divider-subtle px-2.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            aria-hidden="true"
            className={cn(
              "h-2 w-2 shrink-0 rounded-full",
              status === "running"
                ? "bg-(--success)"
                : status === "connecting"
                  ? "bg-(--primary)"
                  : status === "error"
                    ? "bg-(--destructive)"
                    : "bg-(--icon-muted)",
            )}
          />
          <TerminalIcon aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-(--icon-muted)" />
          <span className={cn("truncate font-mono", getUiTypographyClassName({ role: "metadata", tone: "default" }))}>
            {sessionInfo?.shell ?? "shell"}
            {sessionInfo?.cwd && sessionInfo.cwd !== "." ? ` · ${sessionInfo.cwd}` : ""}
          </span>
          {status === "exited" ? (
            <span className={getUiTypographyClassName({ role: "metadata", tone: "muted" })}>
              {t("workbench.terminal_exited", { code: exitCode ?? 0 })}
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {hasSelection && composerDraftScopeKey ? (
            <UiButton
              onClick={handleSendSelectionToChat}
              size="xs"
              variant="ghost"
            >
              <MessageSquarePlus aria-hidden="true" className="h-3.5 w-3.5" />
              {t("workbench.terminal_send_to_chat")}
            </UiButton>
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

          <UiIconButton
            aria-label={t("workbench.terminal_clear")}
            onClick={handleClear}
            size="xs"
            tooltip={t("workbench.terminal_clear")}
            variant="ghost"
          >
            <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
          </UiIconButton>

          {status === "exited" || status === "error" ? (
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
        </div>
      </div>

      {searchOpen ? (
        <div className="flex shrink-0 items-center gap-1.5 border-b divider-subtle px-2.5 py-1.5">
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

      {status === "error" ? (
        <div className="flex min-h-0 flex-1 items-center justify-center p-4">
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
      ) : (
        <div
          aria-label={t("workbench.tab_terminal")}
          className="min-h-0 flex-1 overflow-hidden px-2 py-1.5"
          ref={containerRef}
        />
      )}
    </div>
  );
}
