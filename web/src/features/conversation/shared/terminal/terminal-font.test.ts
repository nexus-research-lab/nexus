import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const desktopBridgeMock = vi.hoisted(() => ({
  getDesktopSystemFonts: vi.fn<() => Promise<{ families: string[] }>>(),
  isDesktopBridgeAvailable: vi.fn<() => boolean>(),
}));

vi.mock("@/lib/desktop-bridge", () => ({
  getDesktopSystemFonts: desktopBridgeMock.getDesktopSystemFonts,
  isDesktopBridgeAvailable: desktopBridgeMock.isDesktopBridgeAvailable,
}));

import {
  buildTerminalFontFamily,
  ensureTerminalSymbolsFontLoaded,
  extractInstalledNerdFonts,
  loadTerminalSystemFonts,
  parseFontFamilyList,
  resetTerminalFontCachesForTest,
  TERMINAL_SYMBOLS_FONT_FAMILY,
  TERMINAL_SYMBOLS_FONT_URL,
} from "./terminal-font";

describe("terminal-font", () => {
  beforeEach(() => {
    resetTerminalFontCachesForTest();
    desktopBridgeMock.getDesktopSystemFonts.mockReset();
    desktopBridgeMock.isDesktopBridgeAvailable.mockReset();
    desktopBridgeMock.isDesktopBridgeAvailable.mockReturnValue(false);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("parses quoted and unquoted CSS font-family lists", () => {
    expect(
      parseFontFamilyList('"PT Mono", \'SFMono-Regular\', Menlo, "JetBrainsMono Nerd Font", monospace'),
    ).toEqual([
      "PT Mono",
      "SFMono-Regular",
      "Menlo",
      "JetBrainsMono Nerd Font",
      "monospace",
    ]);
  });

  it("places Nerd Font, symbol, emoji, and CJK fallbacks before generic monospace", () => {
    const cssMonoToken = '"PT Mono", "SFMono-Regular", Menlo, Monaco, Consolas, monospace';
    const stack = buildTerminalFontFamily(cssMonoToken);
    const families = parseFontFamilyList(stack);

    const ptMonoIndex = families.indexOf("PT Mono");
    const bundledSymbolsIndex = families.indexOf(TERMINAL_SYMBOLS_FONT_FAMILY);
    const mesloIndex = families.indexOf("MesloLGS NF");
    const pingFangIndex = families.indexOf("PingFang SC");
    const uiMonospaceIndex = families.indexOf("ui-monospace");
    const monospaceIndex = families.indexOf("monospace");

    expect(ptMonoIndex).toBe(0);
    expect(bundledSymbolsIndex).toBeGreaterThan(families.indexOf("Consolas"));
    expect(mesloIndex).toBeGreaterThan(bundledSymbolsIndex);
    expect(pingFangIndex).toBeGreaterThan(mesloIndex);
    expect(uiMonospaceIndex).toBe(families.length - 2);
    expect(monospaceIndex).toBe(families.length - 1);
    expect(families.filter((name) => name === "monospace")).toHaveLength(1);
  });

  it("uses default primary mono fonts when --font-mono is empty or generic-only", () => {
    const emptyFamilies = parseFontFamilyList(buildTerminalFontFamily(""));
    const genericOnlyFamilies = parseFontFamilyList(buildTerminalFontFamily("ui-monospace, monospace"));

    expect(emptyFamilies.slice(0, 5)).toEqual(["PT Mono", "SFMono-Regular", "Menlo", "Monaco", "Consolas"]);
    expect(genericOnlyFamilies.slice(0, 5)).toEqual(["PT Mono", "SFMono-Regular", "Menlo", "Monaco", "Consolas"]);
  });

  it("extracts and prioritizes installed Nerd Fonts and Symbols fonts while ignoring unrelated fonts", () => {
    const extracted = extractInstalledNerdFonts([
      "Arial",
      "PingFang SC",
      "Infinium",
      "UnifrakturMaguntia",
      "Symbols Nerd Font",
      "Symbols Nerd Font Mono",
      "Lilex Nerd Font",
      "Lilex Nerd Font Mono",
      "Maple Mono NF CN",
      "MesloLGS NF",
      "Source Code Pro for Powerline",
      "JetBrainsMono NFM",
    ]);

    expect(extracted.symbolsFonts).toEqual([
      "Symbols Nerd Font Mono",
      "Symbols Nerd Font",
    ]);
    expect(extracted.nerdFonts).toEqual([
      "JetBrainsMono NFM",
      "Lilex Nerd Font Mono",
      "Maple Mono NF CN",
      "Lilex Nerd Font",
      "MesloLGS NF",
      "Source Code Pro for Powerline",
    ]);

    const stack = buildTerminalFontFamily('"PT Mono", monospace', [
      "Lilex Nerd Font Mono",
      "Arial",
    ]);
    const families = parseFontFamilyList(stack);
    expect(families).toContain("Lilex Nerd Font Mono");
    expect(families).not.toContain("Arial");
    expect(families.indexOf("Lilex Nerd Font Mono")).toBeLessThan(families.indexOf("monospace"));
  });

  it("caches desktop system fonts and recovers after bridge errors", async () => {
    desktopBridgeMock.isDesktopBridgeAvailable.mockReturnValue(true);
    desktopBridgeMock.getDesktopSystemFonts.mockRejectedValueOnce(new Error("bridge busy"));

    expect(await loadTerminalSystemFonts()).toEqual([]);

    desktopBridgeMock.getDesktopSystemFonts.mockResolvedValueOnce({
      families: ["Menlo", "Maple Mono NF CN"],
    });
    expect(await loadTerminalSystemFonts()).toEqual(["Menlo", "Maple Mono NF CN"]);
    expect(await loadTerminalSystemFonts()).toEqual(["Menlo", "Maple Mono NF CN"]);
    expect(desktopBridgeMock.getDesktopSystemFonts).toHaveBeenCalledTimes(2);
  });

  it("lazily loads and registers bundled SymbolsNerdFontMono WOFF2 via FontFace", async () => {
    const addSpy = vi.fn();
    const loadSpy = vi.fn();
    const fontFaceCalls: Array<{ family: string; source: string }> = [];

    class FakeFontFace {
      family: string;
      source: string;
      constructor(family: string, source: string) {
        this.family = family;
        this.source = source;
        fontFaceCalls.push({ family, source });
      }
      load() {
        loadSpy();
        return Promise.resolve(this);
      }
    }

    vi.stubGlobal("FontFace", FakeFontFace);
    const originalFonts = document.fonts;
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: { add: addSpy },
    });

    try {
      expect(await ensureTerminalSymbolsFontLoaded()).toBe(true);
      expect(await ensureTerminalSymbolsFontLoaded()).toBe(true);

      expect(fontFaceCalls).toEqual([
        {
          family: TERMINAL_SYMBOLS_FONT_FAMILY,
          source: `url("${TERMINAL_SYMBOLS_FONT_URL}") format("woff2")`,
        },
      ]);
      expect(loadSpy).toHaveBeenCalledTimes(1);
      expect(addSpy).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(document, "fonts", {
        configurable: true,
        value: originalFonts,
      });
    }
  });
});
