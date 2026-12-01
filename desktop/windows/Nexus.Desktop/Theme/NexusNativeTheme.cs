// INPUT: Web theme-tokens.css 三套视觉主题（light / dark / rain）的显式 ARGB 投影与当前主题切换请求。
// OUTPUT: 冻结的 WPF 画刷调色板、Application.Resources 动态资源以及主题变更通知。
// POS: Windows 原生壳层主题真相投影，负责标题栏、菜单浮层、对话框与托盘菜单的实时换肤。

using System.Windows;
using System.Windows.Media;
using Microsoft.Win32;

namespace Nexus.Desktop.Theme;

internal enum NexusNativeVisualTheme
{
    Light,
    Dark,
    Rain,
}

internal sealed record NexusNativeThemePalette(
    NexusNativeVisualTheme Theme,
    bool IsDark,
    double ShadowOpacity,
    SolidColorBrush CanvasBrush,
    SolidColorBrush OverlayBrush,
    SolidColorBrush OverlayBorderBrush,
    SolidColorBrush DividerSubtleBrush,
    SolidColorBrush TextStrongBrush,
    SolidColorBrush TextDefaultBrush,
    SolidColorBrush TextMutedBrush,
    SolidColorBrush IconDefaultBrush,
    SolidColorBrush InteractiveHoverBrush,
    SolidColorBrush InteractiveActiveBrush,
    SolidColorBrush PrimaryBrush,
    SolidColorBrush FocusBrush,
    SolidColorBrush BrandActionBrush,
    SolidColorBrush BrandActionHoverBrush,
    SolidColorBrush BrandForegroundBrush,
    SolidColorBrush DestructiveBrush,
    System.Windows.Media.Color ShadowColor);

public static class NexusNativeTheme
{
    internal const string PersistentStateKey = "desktop.native_theme";

    public const string CanvasBrushKey = "Nexus.CanvasBrush";
    public const string OverlayBrushKey = "Nexus.OverlayBrush";
    public const string OverlayBorderBrushKey = "Nexus.OverlayBorderBrush";
    public const string DividerSubtleBrushKey = "Nexus.DividerSubtleBrush";
    public const string TextStrongBrushKey = "Nexus.TextStrongBrush";
    public const string TextDefaultBrushKey = "Nexus.TextDefaultBrush";
    public const string TextMutedBrushKey = "Nexus.TextMutedBrush";
    public const string IconDefaultBrushKey = "Nexus.IconDefaultBrush";
    public const string InteractiveHoverBrushKey = "Nexus.InteractiveHoverBrush";
    public const string InteractiveActiveBrushKey = "Nexus.InteractiveActiveBrush";
    public const string PrimaryBrushKey = "Nexus.PrimaryBrush";
    public const string FocusBrushKey = "Nexus.FocusBrush";
    public const string BrandActionBrushKey = "Nexus.BrandActionBrush";
    public const string BrandActionHoverBrushKey = "Nexus.BrandActionHoverBrush";
    public const string BrandForegroundBrushKey = "Nexus.BrandForegroundBrush";
    public const string DestructiveBrushKey = "Nexus.DestructiveBrush";
    public const string ShadowColorKey = "Nexus.ShadowColor";
    public const string ShadowOpacityKey = "Nexus.ShadowOpacity";

    internal static readonly NexusNativeThemePalette Light = new(
        Theme: NexusNativeVisualTheme.Light,
        IsDark: false,
        ShadowOpacity: 0.16,
        CanvasBrush: CreateBrush(0xFF, 0xF9, 0xF9, 0xF7),
        OverlayBrush: CreateBrush(0xFF, 0xFF, 0xFF, 0xFF),
        OverlayBorderBrush: CreateBrush(0x1C, 0x0B, 0x0B, 0x0B),
        DividerSubtleBrush: CreateBrush(0x14, 0x0B, 0x0B, 0x0B),
        TextStrongBrush: CreateBrush(0xFF, 0x13, 0x13, 0x13),
        TextDefaultBrush: CreateBrush(0xFF, 0x38, 0x38, 0x35),
        TextMutedBrush: CreateBrush(0xFF, 0x5F, 0x5E, 0x5A),
        IconDefaultBrush: CreateBrush(0xFF, 0x52, 0x51, 0x4E),
        InteractiveHoverBrush: CreateBrush(0xFF, 0xF3, 0xF3, 0xF0),
        InteractiveActiveBrush: CreateBrush(0xFF, 0xF0, 0xEF, 0xEC),
        PrimaryBrush: CreateBrush(0xFF, 0x5B, 0x72, 0xFF),
        FocusBrush: CreateBrush(0x3D, 0x5B, 0x72, 0xFF),
        BrandActionBrush: CreateBrush(0xFF, 0x43, 0x55, 0xC9),
        BrandActionHoverBrush: CreateBrush(0xFF, 0x3B, 0x4A, 0xB5),
        BrandForegroundBrush: CreateBrush(0xFF, 0xFF, 0xFF, 0xFF),
        DestructiveBrush: CreateBrush(0xFF, 0xB5, 0x2F, 0x3E),
        ShadowColor: System.Windows.Media.Color.FromRgb(0x0B, 0x0B, 0x0B)
    );

    internal static readonly NexusNativeThemePalette Dark = new(
        Theme: NexusNativeVisualTheme.Dark,
        IsDark: true,
        ShadowOpacity: 0.48,
        CanvasBrush: CreateBrush(0xFF, 0x26, 0x26, 0x29),
        OverlayBrush: CreateBrush(0xFB, 0x34, 0x34, 0x39),
        OverlayBorderBrush: CreateBrush(0x24, 0xFF, 0xFF, 0xFF),
        DividerSubtleBrush: CreateBrush(0x12, 0xFF, 0xFF, 0xFF),
        TextStrongBrush: CreateBrush(0xFF, 0xF2, 0xF2, 0xF3),
        TextDefaultBrush: CreateBrush(0xEB, 0xE4, 0xE4, 0xE7),
        TextMutedBrush: CreateBrush(0xD1, 0xAC, 0xAC, 0xB2),
        IconDefaultBrush: CreateBrush(0xD1, 0xBA, 0xBA, 0xC0),
        InteractiveHoverBrush: CreateBrush(0x0D, 0xFF, 0xFF, 0xFF),
        InteractiveActiveBrush: CreateBrush(0x1A, 0xFF, 0xFF, 0xFF),
        PrimaryBrush: CreateBrush(0xFF, 0x8E, 0xA4, 0xFF),
        FocusBrush: CreateBrush(0x33, 0x8E, 0xA4, 0xFF),
        BrandActionBrush: CreateBrush(0xFF, 0x8E, 0xA4, 0xFF),
        BrandActionHoverBrush: CreateBrush(0xFF, 0x9B, 0xAF, 0xFF),
        BrandForegroundBrush: CreateBrush(0xFF, 0x08, 0x11, 0x1D),
        DestructiveBrush: CreateBrush(0xFF, 0xF2, 0x6D, 0x77),
        ShadowColor: System.Windows.Media.Color.FromRgb(0x00, 0x05, 0x0C)
    );

    internal static readonly NexusNativeThemePalette Rain = new(
        Theme: NexusNativeVisualTheme.Rain,
        IsDark: true,
        ShadowOpacity: 0.44,
        CanvasBrush: CreateBrush(0xFF, 0x37, 0x40, 0x4B),
        OverlayBrush: CreateBrush(0xFB, 0x33, 0x3E, 0x4C),
        OverlayBorderBrush: CreateBrush(0x38, 0xCD, 0xDC, 0xF0),
        DividerSubtleBrush: CreateBrush(0x1A, 0xCD, 0xDC, 0xF0),
        TextStrongBrush: CreateBrush(0xFF, 0xEE, 0xF3, 0xF8),
        TextDefaultBrush: CreateBrush(0xEB, 0xDD, 0xE7, 0xF2),
        TextMutedBrush: CreateBrush(0xEB, 0xB3, 0xC2, 0xD3),
        IconDefaultBrush: CreateBrush(0xD1, 0xB8, 0xC7, 0xD8),
        InteractiveHoverBrush: CreateBrush(0x0D, 0xFF, 0xFF, 0xFF),
        InteractiveActiveBrush: CreateBrush(0x1A, 0xFF, 0xFF, 0xFF),
        PrimaryBrush: CreateBrush(0xFF, 0x9A, 0xB7, 0xFF),
        FocusBrush: CreateBrush(0x33, 0x9A, 0xB7, 0xFF),
        BrandActionBrush: CreateBrush(0xFF, 0xB1, 0xC8, 0xFF),
        BrandActionHoverBrush: CreateBrush(0xFF, 0xC0, 0xD2, 0xFF),
        BrandForegroundBrush: CreateBrush(0xFF, 0x08, 0x11, 0x1D),
        DestructiveBrush: CreateBrush(0xFF, 0xFF, 0xB0, 0xB9),
        ShadowColor: System.Windows.Media.Color.FromRgb(0x09, 0x0F, 0x18)
    );

    internal static NexusNativeThemePalette Current { get; private set; } = Light;

    internal static event Action<NexusNativeThemePalette>? ThemeChanged;

    public static SolidColorBrush CanvasBrush => Current.CanvasBrush;
    public static SolidColorBrush OverlayBrush => Current.OverlayBrush;
    public static SolidColorBrush OverlayBorderBrush => Current.OverlayBorderBrush;
    public static SolidColorBrush DividerSubtleBrush => Current.DividerSubtleBrush;
    public static SolidColorBrush TextStrongBrush => Current.TextStrongBrush;
    public static SolidColorBrush TextDefaultBrush => Current.TextDefaultBrush;
    public static SolidColorBrush TextMutedBrush => Current.TextMutedBrush;
    public static SolidColorBrush IconDefaultBrush => Current.IconDefaultBrush;
    public static SolidColorBrush InteractiveHoverBrush => Current.InteractiveHoverBrush;
    public static SolidColorBrush InteractiveActiveBrush => Current.InteractiveActiveBrush;
    public static SolidColorBrush PrimaryBrush => Current.PrimaryBrush;
    public static SolidColorBrush FocusBrush => Current.FocusBrush;
    public static SolidColorBrush BrandActionBrush => Current.BrandActionBrush;
    public static SolidColorBrush BrandActionHoverBrush => Current.BrandActionHoverBrush;
    public static SolidColorBrush BrandForegroundBrush => Current.BrandForegroundBrush;
    public static SolidColorBrush DestructiveBrush => Current.DestructiveBrush;
    public static System.Windows.Media.Color ShadowColor => Current.ShadowColor;

    internal static bool TryParseTheme(string? rawTheme, out NexusNativeVisualTheme theme)
    {
        switch (rawTheme?.Trim().ToLowerInvariant())
        {
            case "light":
            case "sunny":
                theme = NexusNativeVisualTheme.Light;
                return true;
            case "dark":
                theme = NexusNativeVisualTheme.Dark;
                return true;
            case "rain":
                theme = NexusNativeVisualTheme.Rain;
                return true;
            default:
                theme = NexusNativeVisualTheme.Light;
                return false;
        }
    }

    internal static string SerializeTheme(NexusNativeVisualTheme theme) => theme switch
    {
        NexusNativeVisualTheme.Dark => "dark",
        NexusNativeVisualTheme.Rain => "rain",
        _ => "light",
    };

    internal static void Initialize(string? persistedTheme)
    {
        NexusNativeVisualTheme initialTheme = TryParseTheme(persistedTheme, out NexusNativeVisualTheme parsed)
            ? parsed
            : DetectSystemTheme();
        ApplyTheme(initialTheme);
    }

    internal static void ApplyTheme(NexusNativeVisualTheme theme)
    {
        NexusNativeThemePalette palette = theme switch
        {
            NexusNativeVisualTheme.Dark => Dark,
            NexusNativeVisualTheme.Rain => Rain,
            _ => Light,
        };

        Current = palette;
        ApplyResources(System.Windows.Application.Current?.Resources, palette);
        ThemeChanged?.Invoke(palette);
    }

    private static void ApplyResources(ResourceDictionary? resources, NexusNativeThemePalette palette)
    {
        if (resources is null)
        {
            return;
        }

        resources[CanvasBrushKey] = palette.CanvasBrush;
        resources[OverlayBrushKey] = palette.OverlayBrush;
        resources[OverlayBorderBrushKey] = palette.OverlayBorderBrush;
        resources[DividerSubtleBrushKey] = palette.DividerSubtleBrush;
        resources[TextStrongBrushKey] = palette.TextStrongBrush;
        resources[TextDefaultBrushKey] = palette.TextDefaultBrush;
        resources[TextMutedBrushKey] = palette.TextMutedBrush;
        resources[IconDefaultBrushKey] = palette.IconDefaultBrush;
        resources[InteractiveHoverBrushKey] = palette.InteractiveHoverBrush;
        resources[InteractiveActiveBrushKey] = palette.InteractiveActiveBrush;
        resources[PrimaryBrushKey] = palette.PrimaryBrush;
        resources[FocusBrushKey] = palette.FocusBrush;
        resources[BrandActionBrushKey] = palette.BrandActionBrush;
        resources[BrandActionHoverBrushKey] = palette.BrandActionHoverBrush;
        resources[BrandForegroundBrushKey] = palette.BrandForegroundBrush;
        resources[DestructiveBrushKey] = palette.DestructiveBrush;
        resources[ShadowColorKey] = palette.ShadowColor;
        resources[ShadowOpacityKey] = palette.ShadowOpacity;
    }

    private static NexusNativeVisualTheme DetectSystemTheme()
    {
        try
        {
            using RegistryKey? personalize = Registry.CurrentUser.OpenSubKey(
                @"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize");
            object? value = personalize?.GetValue("AppsUseLightTheme");
            if (value is int appsUseLightTheme && appsUseLightTheme == 0)
            {
                return NexusNativeVisualTheme.Dark;
            }
        }
        catch
        {
            // Registry read failure falls back to Light without blocking startup.
        }

        return NexusNativeVisualTheme.Light;
    }

    private static SolidColorBrush CreateBrush(byte alpha, byte red, byte green, byte blue)
    {
        var brush = new SolidColorBrush(
            System.Windows.Media.Color.FromArgb(alpha, red, green, blue));
        brush.Freeze();
        return brush;
    }
}
