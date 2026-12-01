// INPUT: Persisted desktop locale, OS UI culture, and live WebView locale updates.
// OUTPUT: Active DesktopLanguage (Zh or En) and change notifications for native surfaces.
// POS: Single source of truth for Windows native UI language; mirrors Web I18nProvider ("zh" / "en").

using System.Globalization;

namespace Nexus.Desktop.Localization;

internal enum DesktopLanguage
{
    Zh,
    En,
}

internal static class DesktopLocale
{
    internal const string PersistentStateKey = "desktop.ui.locale";

    private static readonly object SyncRoot = new();
    private static DesktopLanguage current = ResolveFromCulture(CultureInfo.CurrentUICulture);

    internal static DesktopLanguage Current
    {
        get
        {
            lock (SyncRoot)
            {
                return current;
            }
        }
    }

    internal static event Action<DesktopLanguage>? Changed;

    internal static DesktopLanguage? Parse(string? rawLocale)
    {
        if (string.IsNullOrWhiteSpace(rawLocale))
        {
            return null;
        }

        string normalized = rawLocale.Trim().ToLowerInvariant();
        if (normalized == "zh" || normalized.StartsWith("zh-", StringComparison.Ordinal) ||
            normalized.StartsWith("zh_", StringComparison.Ordinal))
        {
            return DesktopLanguage.Zh;
        }
        if (normalized == "en" || normalized.StartsWith("en-", StringComparison.Ordinal) ||
            normalized.StartsWith("en_", StringComparison.Ordinal))
        {
            return DesktopLanguage.En;
        }

        return null;
    }

    internal static string ToCode(DesktopLanguage language) =>
        language == DesktopLanguage.En ? "en" : "zh";

    internal static DesktopLanguage ResolveInitial(
        string? persistedLocale,
        CultureInfo? systemCulture = null)
    {
        if (Parse(persistedLocale) is DesktopLanguage persisted)
        {
            return persisted;
        }

        return ResolveFromCulture(systemCulture ?? CultureInfo.CurrentUICulture);
    }

    internal static void Initialize(string? persistedLocale, CultureInfo? systemCulture = null)
    {
        DesktopLanguage resolved = ResolveInitial(persistedLocale, systemCulture);
        Set(resolved);
    }

    internal static bool ApplyFromWeb(string? rawLocale, Action<string>? persist = null)
    {
        if (Parse(rawLocale) is not DesktopLanguage parsed)
        {
            return false;
        }

        persist?.Invoke(ToCode(parsed));
        return Set(parsed);
    }

    internal static bool Set(DesktopLanguage language)
    {
        Action<DesktopLanguage>? handlers;
        lock (SyncRoot)
        {
            if (current == language)
            {
                return false;
            }
            current = language;
            handlers = Changed;
        }

        handlers?.Invoke(language);
        return true;
    }

    private static DesktopLanguage ResolveFromCulture(CultureInfo culture) =>
        culture.Name.StartsWith("zh", StringComparison.OrdinalIgnoreCase)
            ? DesktopLanguage.Zh
            : DesktopLanguage.En;
}
