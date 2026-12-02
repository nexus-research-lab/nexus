// INPUT: 宿主元素的 --font-mono 计算值、桌面端已安装系统字体列表与浏览器 FontFace 能力。
// OUTPUT: 去除前置泛型截断、分层拼接 Nerd Font / 符号 / Emoji / CJK 回退的终端字体栈，以及内置符号字体的按需加载器。
// POS: 工作台终端字体解析与符号字体懒加载模块；仅在 Terminal 挂载时触发，不进入应用首屏加载。

import { getDesktopSystemFonts, isDesktopBridgeAvailable } from "@/lib/desktop-bridge";

export const TERMINAL_SYMBOLS_FONT_FAMILY = "NexusNerdSymbols";
export const TERMINAL_SYMBOLS_FONT_URL = "/fonts/SymbolsNerdFontMono-Terminal.woff2";
const TERMINAL_SYMBOLS_PROBE_GLYPH = "\uF179";

const GENERIC_FONT_FAMILIES = new Set([
  "cursive",
  "emoji",
  "fangsong",
  "fantasy",
  "math",
  "monospace",
  "sans-serif",
  "serif",
  "system-ui",
  "ui-monospace",
  "ui-rounded",
  "ui-sans-serif",
  "ui-serif",
]);

const DEFAULT_PRIMARY_MONO_FONTS = [
  "PT Mono",
  "SFMono-Regular",
  "Menlo",
  "Monaco",
  "Consolas",
] as const;

const STATIC_NERD_SYMBOL_FONTS = [
  "Symbols Nerd Font Mono",
  "Symbols Nerd Font",
] as const;

const STATIC_NERD_FONT_FALLBACKS = [
  "MesloLGS NF",
  "JetBrainsMono Nerd Font Mono",
  "JetBrainsMono Nerd Font",
  "FiraCode Nerd Font Mono",
  "FiraCode Nerd Font",
  "Hack Nerd Font Mono",
  "Hack Nerd Font",
  "CaskaydiaCove Nerd Font Mono",
  "CaskaydiaCove Nerd Font",
  "Maple Mono NF",
  "Maple Mono NF CN",
] as const;

const STATIC_OS_SYMBOL_AND_CJK_FALLBACKS = [
  "Apple Symbols",
  "Segoe UI Symbol",
  "Apple Color Emoji",
  "Segoe UI Emoji",
  "Noto Color Emoji",
  "PingFang SC",
  "Hiragino Sans GB",
  "Microsoft YaHei",
  "Noto Sans CJK SC",
] as const;

const GENERIC_MONO_TAIL = ["ui-monospace", "monospace"] as const;

const SYMBOLS_NERD_FONT_PATTERN = /symbols\s*nerd\s*font/i;
const NERD_OR_POWERLINE_FONT_PATTERN = /(?:\bnerd\s*font\b|nerdfont|(?:^|\s)nf[mp]?(?:\s|$)|\bpowerline\b)/i;
const MONO_VARIANT_PATTERN = /(?:\bmono\b|\bnfm\b)/i;
const SIMPLE_CSS_IDENTIFIER_PATTERN = /^[A-Za-z_][A-Za-z0-9_-]*$/;

let cachedSystemFonts: string[] | null = null;
let systemFontsPromise: Promise<string[]> | null = null;
let symbolsFontLoaded = false;
let symbolsFontPromise: Promise<boolean> | null = null;

/** 解析 CSS font-family 列表，保留引号内空格并去掉外层引号。 */
export function parseFontFamilyList(raw: string): string[] {
  const result: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;

  for (let index = 0; index < raw.length; index += 1) {
    const ch = raw[index];
    if (quote) {
      if (ch === "\\" && index + 1 < raw.length) {
        current += raw[index + 1];
        index += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
        continue;
      }
      current += ch;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === ",") {
      const cleaned = current.trim();
      if (cleaned) {
        result.push(cleaned);
      }
      current = "";
      continue;
    }
    current += ch;
  }

  const tail = current.trim();
  if (tail) {
    result.push(tail);
  }
  return result;
}

/** 从系统已安装字体中筛出 Nerd Font / Symbols / Powerline 字体，优先 Mono 变体。 */
export function extractInstalledNerdFonts(systemFamilies: readonly string[]): {
  nerdFonts: string[];
  symbolsFonts: string[];
} {
  const symbolsFonts: string[] = [];
  const nerdFonts: string[] = [];
  const seen = new Set<string>();

  for (const rawFamily of systemFamilies) {
    const family = rawFamily.trim();
    if (!family) continue;
    const key = family.toLowerCase();
    if (seen.has(key)) continue;

    if (SYMBOLS_NERD_FONT_PATTERN.test(family)) {
      seen.add(key);
      symbolsFonts.push(family);
    } else if (NERD_OR_POWERLINE_FONT_PATTERN.test(family)) {
      seen.add(key);
      nerdFonts.push(family);
    }
  }

  const compareMonoFirst = (left: string, right: string): number => {
    const leftMono = MONO_VARIANT_PATTERN.test(left) ? 0 : 1;
    const rightMono = MONO_VARIANT_PATTERN.test(right) ? 0 : 1;
    if (leftMono !== rightMono) {
      return leftMono - rightMono;
    }
    return left.localeCompare(right);
  };

  symbolsFonts.sort(compareMonoFirst);
  nerdFonts.sort(compareMonoFirst);
  return { nerdFonts, symbolsFonts };
}

function formatCssFontFamily(family: string): string {
  const normalized = family.toLowerCase();
  if (GENERIC_FONT_FAMILIES.has(normalized)) {
    return normalized;
  }
  if (SIMPLE_CSS_IDENTIFIER_PATTERN.test(family)) {
    return family;
  }
  return `"${family.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/**
 * 组合终端专用字体栈：
 * 1. 先提取 --font-mono 中的具体等宽字体，移除其中的 monospace 泛型，避免截断后续回退；
 * 2. 再接入仅含图标的 Symbols Nerd Font 与内置 WOFF2 兜底，保证不改变正文 ASCII/CJK 排版；
 * 3. 再接入已安装与常见 Nerd Font、系统符号、Emoji 与 CJK 字体；
 * 4. 最后再放 ui-monospace, monospace。
 */
export function buildTerminalFontFamily(
  monoToken: string,
  systemFamilies: readonly string[] = [],
): string {
  const parsedPrimary = parseFontFamilyList(monoToken).filter(
    (family) => !GENERIC_FONT_FAMILIES.has(family.toLowerCase()),
  );
  const primaryFonts = parsedPrimary.length > 0 ? parsedPrimary : [...DEFAULT_PRIMARY_MONO_FONTS];
  const { nerdFonts, symbolsFonts } = extractInstalledNerdFonts(systemFamilies);

  const ordered = [
    ...primaryFonts,
    TERMINAL_SYMBOLS_FONT_FAMILY,
    ...symbolsFonts,
    ...STATIC_NERD_SYMBOL_FONTS,
    ...nerdFonts,
    ...STATIC_NERD_FONT_FALLBACKS,
    ...STATIC_OS_SYMBOL_AND_CJK_FALLBACKS,
    ...GENERIC_MONO_TAIL,
  ];

  const seen = new Set<string>();
  const unique: string[] = [];
  for (const family of ordered) {
    const key = family.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(formatCssFontFamily(family));
  }
  return unique.join(", ");
}

/** 从宿主元素读取 --font-mono 并拼出终端可用的完整字体栈。 */
export function resolveTerminalFontFamily(
  host: HTMLElement,
  systemFamilies?: readonly string[],
): string {
  const token = getComputedStyle(host).getPropertyValue("--font-mono").trim();
  return buildTerminalFontFamily(token, systemFamilies ?? cachedSystemFonts ?? []);
}

/** 获取已缓存的桌面系统字体列表（同步，不触发桥接调用）。 */
export function getCachedTerminalSystemFonts(): readonly string[] {
  return cachedSystemFonts ?? [];
}

/** 查询桌面端已安装的系统字体并在当前会话内缓存，供终端动态补齐本机 Nerd Font 回退。 */
export function loadTerminalSystemFonts(): Promise<string[]> {
  if (cachedSystemFonts !== null) {
    return Promise.resolve(cachedSystemFonts);
  }
  if (!isDesktopBridgeAvailable()) {
    cachedSystemFonts = [];
    return Promise.resolve(cachedSystemFonts);
  }
  if (!systemFontsPromise) {
    systemFontsPromise = getDesktopSystemFonts()
      .then((result) => {
        cachedSystemFonts = Array.isArray(result.families) ? result.families : [];
        return cachedSystemFonts;
      })
      .catch(() => {
        systemFontsPromise = null;
        return [];
      });
  }
  return systemFontsPromise;
}

/**
 * 主动触发 terminal-font.css 中 @font-face（NexusNerdSymbols，400/700）加载：
 * 传入私用区探测字符（\uF179），避免默认以空格探测而跳过纯符号字体；同时规避 Safari/WKWebView
 * 对 JS `new FontFace("含空格家族名", ...)` 的匹配差异。
 */
export function ensureTerminalSymbolsFontLoaded(): Promise<boolean> {
  if (symbolsFontLoaded) {
    return Promise.resolve(true);
  }
  if (typeof document === "undefined" || !document.fonts || typeof document.fonts.load !== "function") {
    return Promise.resolve(false);
  }
  if (!symbolsFontPromise) {
    symbolsFontPromise = Promise.all([
      document.fonts.load(`400 13px ${TERMINAL_SYMBOLS_FONT_FAMILY}`, TERMINAL_SYMBOLS_PROBE_GLYPH),
      document.fonts.load(`700 13px ${TERMINAL_SYMBOLS_FONT_FAMILY}`, TERMINAL_SYMBOLS_PROBE_GLYPH),
    ])
      .then((results) => {
        const loaded = results.some((faces) => faces.length > 0);
        if (loaded) {
          symbolsFontLoaded = true;
        } else {
          symbolsFontPromise = null;
        }
        return loaded;
      })
      .catch(() => {
        symbolsFontPromise = null;
        return false;
      });
  }
  return symbolsFontPromise;
}

/** 仅供单测重置模块级缓存。 */
export function resetTerminalFontCachesForTest(): void {
  cachedSystemFonts = null;
  systemFontsPromise = null;
  symbolsFontLoaded = false;
  symbolsFontPromise = null;
}
