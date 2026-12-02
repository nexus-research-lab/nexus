// INPUT: 源码正文、语言标识、只读/可编辑模式、Nexus 三主题与外部变更/失焦回调。
// OUTPUT: 内置视口虚拟化、行号、语法高亮与搜索的 CodeMirror 6 源码视图/编辑器。
// POS: Workspace 大文件与源码预览/编辑内核；经 React.lazy 懒加载，不进入首屏主分块。

"use client";

import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import {
  highlightSelectionMatches,
  openSearchPanel,
  search,
  searchKeymap,
} from "@codemirror/search";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { useEffect, useRef } from "react";

import { useTheme } from "@/shared/theme/theme-context";
import { cn } from "@/shared/ui/class-name";

import { loadCodeMirrorLanguageExtension } from "./codemirror-language-loader";

interface CodeMirrorSourceEditorProps {
  ariaLabel?: string;
  className?: string;
  disabled?: boolean;
  focusOnMount?: boolean;
  id?: string;
  language?: string | null;
  onBlur?: () => void;
  onChange?: (value: string) => void;
  readOnly?: boolean;
  value: string;
}

const LIGHT_HIGHLIGHT_STYLE = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword, tags.controlKeyword], color: "rgb(129, 0, 194)" },
  { tag: [tags.string, tags.special(tags.string), tags.regexp], color: "rgb(0, 128, 0)" },
  { tag: [tags.function(tags.variableName), tags.className, tags.typeName, tags.definition(tags.typeName)], color: "rgb(0, 81, 194)" },
  { tag: [tags.number, tags.bool, tags.null, tags.atom, tags.constant(tags.variableName)], color: "rgb(0, 128, 128)" },
  { tag: [tags.propertyName, tags.attributeName, tags.variableName], color: "rgb(20, 24, 31)" },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: "rgb(109, 107, 103)", fontStyle: "italic" },
  { tag: [tags.tagName, tags.heading], color: "rgb(184, 79, 5)" },
]);

const DARK_HIGHLIGHT_STYLE = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword, tags.controlKeyword], color: "#c586c0" },
  { tag: [tags.string, tags.special(tags.string), tags.regexp], color: "#ce9178" },
  { tag: [tags.function(tags.variableName), tags.className, tags.typeName, tags.definition(tags.typeName)], color: "#4ec9b0" },
  { tag: [tags.number, tags.bool, tags.null, tags.atom, tags.constant(tags.variableName)], color: "#b5cea8" },
  { tag: [tags.propertyName, tags.attributeName, tags.variableName], color: "#9cdcfe" },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: "#6a9955", fontStyle: "italic" },
  { tag: [tags.tagName, tags.heading], color: "#569cd6" },
]);

function buildNexusEditorTheme(isDark: boolean, readOnly: boolean): Extension {
  return [
    EditorView.theme(
      {
        "&": {
          backgroundColor: "transparent",
          color: "var(--text-strong)",
          fontFamily: "var(--font-mono)",
          fontSize: "0.875rem",
          height: "100%",
        },
        "&.cm-focused": {
          outline: "none",
        },
        ".cm-scroller": {
          fontFamily: "var(--font-mono)",
          lineHeight: "1.625",
          overflow: "auto",
        },
        ".cm-content": {
          caretColor: "var(--primary)",
          padding: "0 0 16px 0",
        },
        ".cm-gutters": {
          // 行号栏为 sticky 吸左，必须使用不透明表面底色，防止长行横向滚动时正文穿透重叠在行号上。
          backgroundColor: "var(--surface-popover-background)",
          borderRight: "1px solid var(--border)",
          color: "var(--text-muted)",
          minWidth: "2.5rem",
          paddingRight: "6px",
          userSelect: "none",
        },
        ".cm-activeLine": {
          backgroundColor: readOnly
            ? "transparent"
            : "var(--surface-interactive-hover-background)",
        },
        ".cm-activeLineGutter": {
          backgroundColor: "transparent",
          color: readOnly ? "var(--text-muted)" : "var(--text-strong)",
        },
        ".cm-selectionBackground, ::selection": {
          backgroundColor: "color-mix(in srgb, var(--primary) 22%, transparent)",
        },
        ".cm-panels": {
          backgroundColor: "var(--surface-popover-background)",
          borderColor: "var(--border)",
          color: "var(--text-strong)",
        },
        ".cm-searchMatch": {
          backgroundColor: "color-mix(in srgb, var(--primary) 26%, transparent)",
          borderRadius: "2px",
        },
      },
      { dark: isDark },
    ),
    syntaxHighlighting(isDark ? DARK_HIGHLIGHT_STYLE : LIGHT_HIGHLIGHT_STYLE),
  ];
}

function buildContentAttributes(
  ariaLabel: string | undefined,
  id: string | undefined,
  isReadOnlyMode: boolean,
): Record<string, string> {
  return {
    ...(ariaLabel ? { "aria-label": ariaLabel } : {}),
    ...(id ? { id } : {}),
    // 只读态关闭 contenteditable 后仍保留可聚焦能力，确保点击正文即可按 Cmd/Ctrl+F 打开内置搜索。
    ...(isReadOnlyMode ? { tabindex: "0" } : {}),
  };
}

export function CodeMirrorSourceEditor({
  ariaLabel,
  className,
  disabled = false,
  focusOnMount = false,
  id,
  language,
  onBlur,
  onChange,
  readOnly = false,
  value,
}: CodeMirrorSourceEditorProps) {
  const { theme } = useTheme();
  const isDark = theme === "dark" || theme === "rain";
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const onBlurRef = useRef(onBlur);
  onChangeRef.current = onChange;
  onBlurRef.current = onBlur;

  const languageCompartmentRef = useRef(new Compartment());
  const themeCompartmentRef = useRef(new Compartment());
  const editableCompartmentRef = useRef(new Compartment());
  const a11yCompartmentRef = useRef(new Compartment());

  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }
    const isReadOnlyMode = readOnly || disabled;
    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        bracketMatching(),
        drawSelection(),
        highlightSelectionMatches(),
        search({ top: true }),
        history(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        keymap.of([
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
          indentWithTab,
        ]),
        themeCompartmentRef.current.of(buildNexusEditorTheme(isDark, isReadOnlyMode)),
        languageCompartmentRef.current.of([]),
        editableCompartmentRef.current.of([
          EditorState.readOnly.of(isReadOnlyMode),
          EditorView.editable.of(!isReadOnlyMode),
        ]),
        a11yCompartmentRef.current.of(
          EditorView.contentAttributes.of(buildContentAttributes(ariaLabel, id, isReadOnlyMode)),
        ),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && onChangeRef.current) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
      ],
    });

    const view = new EditorView({
      parent: host,
      state,
    });
    viewRef.current = view;
    if (focusOnMount && !isReadOnlyMode) {
      view.focus();
    }

    // 仅当焦点真正离开整个编辑器容器（包括 .cm-search 搜索栏）时才触发 onBlur，
    // 防止编辑态按 Cmd+F 或点击搜索栏按钮（含 macOS WebKit relatedTarget=null）意外退出编辑。
    let pointerDownInside = false;
    let pointerResetTimer: number | null = null;
    const handleMouseDownCapture = () => {
      pointerDownInside = true;
      if (pointerResetTimer !== null) {
        window.clearTimeout(pointerResetTimer);
      }
      pointerResetTimer = window.setTimeout(() => {
        pointerDownInside = false;
        pointerResetTimer = null;
      }, 0);
    };
    const handleFocusOut = (event: FocusEvent) => {
      const nextTarget = event.relatedTarget;
      if (nextTarget instanceof Node && host.contains(nextTarget)) {
        return;
      }
      if (nextTarget === null && pointerDownInside) {
        return;
      }
      onBlurRef.current?.();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) {
        return;
      }
      if (
        (event.metaKey || event.ctrlKey)
        && !event.altKey
        && event.key.toLowerCase() === "f"
      ) {
        event.preventDefault();
        openSearchPanel(view);
      }
    };

    const keyTarget = host.closest<HTMLElement>('[role="region"]') ?? host;
    host.addEventListener("mousedown", handleMouseDownCapture, true);
    host.addEventListener("focusout", handleFocusOut);
    keyTarget.addEventListener("keydown", handleKeyDown);

    return () => {
      host.removeEventListener("mousedown", handleMouseDownCapture, true);
      host.removeEventListener("focusout", handleFocusOut);
      keyTarget.removeEventListener("keydown", handleKeyDown);
      if (pointerResetTimer !== null) {
        window.clearTimeout(pointerResetTimer);
      }
      view.destroy();
      viewRef.current = null;
    };
    // 仅在挂载/卸载时重建 EditorView，正文、主题、语言与可编辑态通过 Compartment 热更新。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 同步外部受控正文变化（如切文件或后台修订刷新），不覆盖本地同值编辑光标。
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, insert: value, to: current.length },
      });
    }
  }, [value]);

  // 同步 Nexus 主题与只读态变化。
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const isReadOnlyMode = readOnly || disabled;
    view.dispatch({
      effects: [
        themeCompartmentRef.current.reconfigure(buildNexusEditorTheme(isDark, isReadOnlyMode)),
        editableCompartmentRef.current.reconfigure([
          EditorState.readOnly.of(isReadOnlyMode),
          EditorView.editable.of(!isReadOnlyMode),
        ]),
      ],
    });
  }, [disabled, isDark, readOnly]);

  // 同步无障碍标签属性与只读聚焦属性。
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const isReadOnlyMode = readOnly || disabled;
    view.dispatch({
      effects: a11yCompartmentRef.current.reconfigure(
        EditorView.contentAttributes.of(buildContentAttributes(ariaLabel, id, isReadOnlyMode)),
      ),
    });
  }, [ariaLabel, disabled, id, readOnly]);

  // 按语言标识懒加载并热切换语法高亮扩展。
  useEffect(() => {
    let active = true;
    void loadCodeMirrorLanguageExtension(language).then((extension) => {
      if (!active || !viewRef.current) return;
      viewRef.current.dispatch({
        effects: languageCompartmentRef.current.reconfigure(extension ?? []),
      });
    });
    return () => {
      active = false;
    };
  }, [language]);

  return (
    <div
      className={cn("h-full min-h-0 w-full overflow-hidden", className)}
      ref={hostRef}
    />
  );
}
