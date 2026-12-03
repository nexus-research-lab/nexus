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

  it("loads CSS @font-face NexusNerdSymbols (regular and bold) via document.fonts.load with PUA probe glyph", async () => {
    const loadSpy = vi.fn().mockResolvedValue([{}]);
    const originalFonts = document.fonts;
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: { load: loadSpy },
    });

    try {
      expect(await ensureTerminalSymbolsFontLoaded()).toBe(true);
      expect(await ensureTerminalSymbolsFontLoaded()).toBe(true);

      expect(loadSpy).toHaveBeenCalledTimes(2);
      expect(loadSpy).toHaveBeenNthCalledWith(1, `400 13px ${TERMINAL_SYMBOLS_FONT_FAMILY}`, "\uF179");
      expect(loadSpy).toHaveBeenNthCalledWith(2, `700 13px ${TERMINAL_SYMBOLS_FONT_FAMILY}`, "\uF179");
    } finally {
      Object.defineProperty(document, "fonts", {
        configurable: true,
        value: originalFonts,
      });
    }
  });
});
