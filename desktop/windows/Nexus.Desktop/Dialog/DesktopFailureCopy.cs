// INPUT: A native failure stage and, for bridge failures, the requested operation kind.
// OUTPUT: Plain-language localized copy that states the failure, its data impact, and the next action.
// POS: Windows user-facing failure boundary; raw exceptions and filesystem paths stay in diagnostics only.

using Nexus.Desktop.Localization;

namespace Nexus.Desktop.Dialog;

internal static class DesktopFailureCopy
{
    internal static string StartupTitle => DesktopStrings.StartupFailureTitle();
    internal static string UpdateCheckTitle => DesktopStrings.UpdateCheckFailureTitle();
    internal static string UpdateIncompleteTitle => DesktopStrings.UpdateIncompleteTitle();
    internal static string AutomaticUpdateUnavailableTitle => DesktopStrings.AutomaticUpdateUnavailableTitle();

    internal static string StartupMessage(bool diagnosticsAvailable) =>
        DesktopStrings.StartupFailureMessage(diagnosticsAvailable);

    internal static string UpdateCheckMessage => DesktopStrings.UpdateCheckFailureMessage();

    internal static string UpdateIncompleteMessage => DesktopStrings.UpdateIncompleteMessage();

    internal static string AutomaticUpdateUnavailableMessage => DesktopStrings.AutomaticUpdateUnavailableMessage();

    internal static string StateRootMigrationMessage => DesktopStrings.StateRootMigrationFailureMessage();

    internal static string BridgeMessage(string kind) => DesktopStrings.BridgeFailureMessage(kind);
}
