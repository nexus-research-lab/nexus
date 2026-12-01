// INPUT: Active or explicit DesktopLanguage plus message parameters.
// OUTPUT: Localized Chinese (zh) and English (en) copy for Windows native chrome, tray, and dialogs.
// POS: Centralized native string catalog; keeps menus, tooltips, automation names, and dialogs in sync.

namespace Nexus.Desktop.Localization;

internal static class DesktopStrings
{
    private static bool IsEnglish(DesktopLanguage? language) =>
        (language ?? DesktopLocale.Current) == DesktopLanguage.En;

    private static string Pick(string zh, string en, DesktopLanguage? language = null) =>
        IsEnglish(language) ? en : zh;

    // Title bar & window controls
    internal static string WindowMenu(DesktopLanguage? language = null) =>
        Pick("窗口菜单", "Window menu", language);

    internal static string ApplicationMenu(DesktopLanguage? language = null) =>
        Pick("应用菜单", "Application menu", language);

    internal static string Back(DesktopLanguage? language = null) =>
        Pick("后退", "Back", language);

    internal static string Forward(DesktopLanguage? language = null) =>
        Pick("前进", "Forward", language);

    internal static string Minimize(DesktopLanguage? language = null) =>
        Pick("最小化", "Minimize", language);

    internal static string Maximize(DesktopLanguage? language = null) =>
        Pick("最大化", "Maximize", language);

    internal static string Restore(DesktopLanguage? language = null) =>
        Pick("还原", "Restore", language);

    internal static string Close(DesktopLanguage? language = null) =>
        Pick("关闭", "Close", language);

    // Top-level menus (header with access key + plain automation name)
    internal static string FileMenuHeader(DesktopLanguage? language = null) =>
        Pick("_文件", "_File", language);

    internal static string FileMenuName(DesktopLanguage? language = null) =>
        Pick("文件", "File", language);

    internal static string EditMenuHeader(DesktopLanguage? language = null) =>
        Pick("_编辑", "_Edit", language);

    internal static string EditMenuName(DesktopLanguage? language = null) =>
        Pick("编辑", "Edit", language);

    internal static string ViewMenuHeader(DesktopLanguage? language = null) =>
        Pick("_视图", "_View", language);

    internal static string ViewMenuName(DesktopLanguage? language = null) =>
        Pick("视图", "View", language);

    internal static string HelpMenuHeader(DesktopLanguage? language = null) =>
        Pick("_帮助", "_Help", language);

    internal static string HelpMenuName(DesktopLanguage? language = null) =>
        Pick("帮助", "Help", language);

    // File menu items
    internal static string CloseWindow(DesktopLanguage? language = null) =>
        Pick("关闭窗口", "Close Window", language);

    internal static string ExitNexus(DesktopLanguage? language = null) =>
        Pick("退出 Nexus", "Exit Nexus", language);

    // Edit menu items
    internal static string Undo(DesktopLanguage? language = null) =>
        Pick("撤销", "Undo", language);

    internal static string Redo(DesktopLanguage? language = null) =>
        Pick("重做", "Redo", language);

    internal static string Cut(DesktopLanguage? language = null) =>
        Pick("剪切", "Cut", language);

    internal static string Copy(DesktopLanguage? language = null) =>
        Pick("复制", "Copy", language);

    internal static string Paste(DesktopLanguage? language = null) =>
        Pick("粘贴", "Paste", language);

    internal static string SelectAll(DesktopLanguage? language = null) =>
        Pick("全选", "Select All", language);

    // View menu items
    internal static string Reload(DesktopLanguage? language = null) =>
        Pick("重新加载", "Reload", language);

    internal static string ClearCacheAndReload(DesktopLanguage? language = null) =>
        Pick("清除缓存并重新加载", "Clear Cache and Reload", language);

    // Help menu items
    internal static string CheckForUpdates(DesktopLanguage? language = null) =>
        Pick("检查更新", "Check for Updates", language);

    internal static string AboutNexus(DesktopLanguage? language = null) =>
        Pick("关于 Nexus", "About Nexus", language);

    // Dialog common actions & labels
    internal static string Ok(DesktopLanguage? language = null) =>
        Pick("知道了", "OK", language);

    internal static string Cancel(DesktopLanguage? language = null) =>
        Pick("取消", "Cancel", language);

    internal static string Exit(DesktopLanguage? language = null) =>
        Pick("退出", "Exit", language);

    internal static string Details(DesktopLanguage? language = null) =>
        Pick("详情", "Details", language);

    // Close confirmation dialog
    internal static string CloseNexusTitle(DesktopLanguage? language = null) =>
        Pick("关闭 Nexus", "Close Nexus", language);

    internal static string CloseNexusMessage(DesktopLanguage? language = null) =>
        Pick(
            "请选择关闭窗口后的操作。退出会停止本地服务并释放端口；最小化到托盘会继续在后台运行。",
            "Choose what to do when closing the window. Exiting stops the local service and releases its port; minimizing to the tray keeps Nexus running in the background.",
            language);

    internal static string MinimizeToTray(DesktopLanguage? language = null) =>
        Pick("最小化到托盘", "Minimize to Tray", language);

    // About dialog
    internal static string AboutMessage(string version, string buildNumber, DesktopLanguage? language = null) =>
        IsEnglish(language)
            ? $"Nexus {version}\nBuild {buildNumber}"
            : $"Nexus {version}\n构建 {buildNumber}";

    // Tray menu & tooltip
    internal static string TrayOpenNexus(DesktopLanguage? language = null) =>
        Pick("打开 Nexus", "Open Nexus", language);

    internal static string TrayReloadWindow(DesktopLanguage? language = null) =>
        Pick("重新载入界面", "Reload Window", language);

    internal static string TrayClearWebCache(DesktopLanguage? language = null) =>
        Pick("清空 Web 缓存", "Clear Web Cache", language);

    internal static string TrayRunningTooltip(DesktopLanguage? language = null) =>
        Pick("Nexus 正在后台运行", "Nexus is running in the background", language);

    // Version display
    internal static string VersionDisplay(string version, string? buildNumber, DesktopLanguage? language = null)
    {
        if (string.IsNullOrWhiteSpace(buildNumber))
        {
            return IsEnglish(language) ? $"Version {version}" : $"版本 {version}";
        }

        return IsEnglish(language)
            ? $"Version {version}, Build {buildNumber}"
            : $"版本 {version}，构建 {buildNumber}";
    }

    // Update dialogs & progress window
    internal static string UpdateLater(DesktopLanguage? language = null) =>
        Pick("稍后", "Later", language);

    internal static string OpenDownloadPage(DesktopLanguage? language = null) =>
        Pick("打开下载页", "Open Download Page", language);

    internal static string DownloadAndUpdate(DesktopLanguage? language = null) =>
        Pick("下载并更新", "Download and Update", language);

    internal static string UpdateNow(DesktopLanguage? language = null) =>
        Pick("立即更新", "Update Now", language);

    internal static string UpdateUpToDateTitle(DesktopLanguage? language = null) =>
        Pick("Nexus 已是最新版本", "Nexus is up to date", language);

    internal static string UpdateAvailableTitle(DesktopLanguage? language = null) =>
        Pick("发现 Nexus 新版本", "New version of Nexus available", language);

    internal static string ReleaseNotesTitle(DesktopLanguage? language = null) =>
        Pick("更新内容", "Release Notes", language);

    internal static string CurrentVersionLine(string versionDisplay, DesktopLanguage? language = null) =>
        IsEnglish(language) ? $"Current version: {versionDisplay}" : $"当前版本：{versionDisplay}";

    internal static string LatestVersionLine(string versionDisplay, DesktopLanguage? language = null) =>
        IsEnglish(language) ? $"Latest version: {versionDisplay}" : $"最新版本：{versionDisplay}";

    internal static string PublishedAtLine(string publishedAt, DesktopLanguage? language = null) =>
        IsEnglish(language) ? $"Published: {publishedAt}" : $"发布时间：{publishedAt}";

    internal static string PrereleaseNote(DesktopLanguage? language = null) =>
        Pick("这是一个预发布版本。", "This is a pre-release version.", language);

    internal static string ReleaseNotesBelowNote(DesktopLanguage? language = null) =>
        Pick(
            "更新内容显示在下方，完整内容可打开官方下载页查看。",
            "Release notes are shown below. Open the official download page for the full notes.",
            language);

    internal static string DownloadVerifyPromptNote(DesktopLanguage? language = null) =>
        Pick(
            "选择“下载并更新”后，Nexus 会先验证更新包安全性，再询问是否退出并安装。",
            "Choosing \"Download and Update\" verifies the update package before asking to exit and install.",
            language);

    internal static string ManualDownloadAlternativeNote(DesktopLanguage? language = null) =>
        Pick(
            "也可以打开官方下载页手动安装，或稍后再处理。",
            "You can also open the official download page to install manually, or handle this later.",
            language);

    internal static string ManualDownloadOnlyNote(DesktopLanguage? language = null) =>
        Pick(
            "这个版本暂时不能通过应用内更新。可以打开官方下载页手动安装。",
            "In-app updates are not available for this version. Open the official download page to install manually.",
            language);

    internal static string UpdateReadyTitle(string version, DesktopLanguage? language = null) =>
        IsEnglish(language)
            ? $"Nexus {version} update is ready"
            : $"Nexus {version} 更新已就绪";

    internal static string UpdateReadyMessage(DesktopLanguage? language = null) =>
        Pick(
            "更新已完成安全校验。继续后应用会退出，由安装程序完成更新。",
            "The update package passed verification. Continuing will exit Nexus and launch the installer.",
            language);

    internal static string DownloadUpdateWindowTitle(DesktopLanguage? language = null) =>
        Pick("下载更新", "Download Update", language);

    internal static string DownloadPreparing(DesktopLanguage? language = null) =>
        Pick("准备中…", "Preparing…", language);

    internal static string DownloadingVersionHeader(string version, DesktopLanguage? language = null) =>
        IsEnglish(language)
            ? $"Downloading Nexus {version}"
            : $"正在下载 Nexus {version}";

    // Failure copy
    internal static string StartupFailureTitle(DesktopLanguage? language = null) =>
        Pick("Nexus 未能启动", "Nexus failed to start", language);

    internal static string StartupFailureMessage(bool diagnosticsAvailable, DesktopLanguage? language = null)
    {
        if (IsEnglish(language))
        {
            string recovery = diagnosticsAvailable
                ? "Exit and reopen Nexus. If it still fails, contact support with the generated startup diagnostics report."
                : "Exit and reopen Nexus. If it still fails, contact support.";
            return string.Join(
                Environment.NewLine + Environment.NewLine,
                "Nexus could not reach a ready state. Whether existing local data is affected cannot be confirmed right now; do not delete or move the Nexus data directory.",
                recovery);
        }

        string zhRecovery = diagnosticsAvailable
            ? "退出后重新打开 Nexus；如果仍然失败，联系支持人员并提供已生成的启动诊断报告。"
            : "退出后重新打开 Nexus；如果仍然失败，联系支持人员。";
        return string.Join(
            Environment.NewLine + Environment.NewLine,
            "Nexus 没有进入可用状态。现有本地数据是否受影响目前无法确认，不要删除或移动 Nexus 数据目录。",
            zhRecovery);
    }

    internal static string UpdateCheckFailureTitle(DesktopLanguage? language = null) =>
        Pick("无法检查 Nexus 更新", "Unable to check for Nexus updates", language);

    internal static string UpdateCheckFailureMessage(DesktopLanguage? language = null) =>
        IsEnglish(language)
            ? string.Join(
                Environment.NewLine + Environment.NewLine,
                "Nexus could not retrieve the latest version information. Your current installation, sessions, and files are unaffected, and you can continue using Nexus.",
                "Try checking for updates again later from the application menu.")
            : string.Join(
                Environment.NewLine + Environment.NewLine,
                "Nexus 没有取得最新版本信息。当前安装、已有会话和文件未受影响，你可以继续使用 Nexus。",
                "稍后从应用菜单重新检查更新。");

    internal static string UpdateIncompleteTitle(DesktopLanguage? language = null) =>
        Pick("Nexus 更新未完成", "Nexus update did not complete", language);

    internal static string UpdateIncompleteMessage(DesktopLanguage? language = null) =>
        IsEnglish(language)
            ? string.Join(
                Environment.NewLine + Environment.NewLine,
                "The update package did not finish downloading, verifying, or preparing to install, so Nexus did not switch to the new version. Your current installation, sessions, and files are unaffected.",
                "Check for updates again later, or open the official download page to install manually.")
            : string.Join(
                Environment.NewLine + Environment.NewLine,
                "更新包没有完成下载、安全校验或安装准备，Nexus 没有切换到新版本。当前安装、已有会话和文件未受影响。",
                "可以稍后重新检查更新，或打开官方下载页手动安装。");

    internal static string AutomaticUpdateUnavailableTitle(DesktopLanguage? language = null) =>
        Pick("Nexus 暂时无法自动更新", "Automatic update is unavailable", language);

    internal static string AutomaticUpdateUnavailableMessage(DesktopLanguage? language = null) =>
        IsEnglish(language)
            ? string.Join(
                Environment.NewLine + Environment.NewLine,
                "In-app updates are temporarily unavailable for this version. Automatic installation did not start, and your current Nexus installation, sessions, and files are unaffected.",
                "Open the official download page to install manually, or handle this later.")
            : string.Join(
                Environment.NewLine + Environment.NewLine,
                "这个版本暂时不能通过应用内更新。自动安装没有开始，当前 Nexus、已有会话和文件未受影响。",
                "可以打开官方下载页手动安装，或稍后再处理。");

    internal static string StateRootMigrationFailureMessage(DesktopLanguage? language = null) =>
        IsEnglish(language)
            ? string.Join(
                Environment.NewLine + Environment.NewLine,
                "The previous data directory migration did not complete. Nexus continues using the original directory and your existing data is preserved. The new directory is not active; do not merge or delete its contents manually.",
                "Verify your recent sessions and files first; to retry, choose an empty directory in Settings.")
            : string.Join(
                Environment.NewLine + Environment.NewLine,
                "上次数据目录迁移没有完成，Nexus 已继续使用原目录，原有数据仍保留。新目录未启用，请勿手动合并或删除其中内容。",
                "先核对最近的会话和文件；需要重试时，从设置中选择一个空目录重新迁移。");

    internal static string BridgeFailureMessage(string kind, DesktopLanguage? language = null)
    {
        if (IsEnglish(language))
        {
            return kind switch
            {
                "app.relocate_state_root" => string.Join(
                    Environment.NewLine + Environment.NewLine,
                    "The data directory migration result needs confirmation. Reopen Nexus to check your data state, and do not move or delete the old or new data directories.",
                    "Reopen Nexus, confirm the active data directory in Settings, and then decide whether to retry."),
                "app.set_persistent_state" or "app.remove_persistent_state"
                    or "app.set_theme"
                    or "app.set_global_shortcut_enabled" or "app.set_global_shortcut_accelerator"
                    or "app.reset_global_shortcut_accelerator" => string.Join(
                        Environment.NewLine + Environment.NewLine,
                        "The desktop setting change needs confirmation. Conversations, tasks, and files were not modified by this operation.",
                        "Reopen Settings to verify the current state before retrying."),
                "app.export_logs" => string.Join(
                    Environment.NewLine + Environment.NewLine,
                    "Log export did not complete. Existing sessions, tasks, and files are unaffected.",
                    "Check whether the log archive was created at the target location before exporting again."),
                "app.open_external_url" or "app.start_browser_extension_setup"
                    or "app.start_computer_use_permission_setup"
                    or "app.open_workspace_file" or "app.open_route" => string.Join(
                        Environment.NewLine + Environment.NewLine,
                        "Could not confirm whether the window or page opened. Existing sessions, tasks, and files in Nexus were not modified.",
                        "Check whether the target window or page is already open before retrying."),
                "app.get_app_version" or "app.get_state_root" or "app.choose_state_root"
                    or "app.get_workspace_file_applications" or "app.get_persistent_state"
                    or "app.get_global_shortcut_status" => string.Join(
                        Environment.NewLine + Environment.NewLine,
                        "Nexus could not read this desktop information. A failed read does not modify existing settings, sessions, tasks, or files.",
                        "Keep Nexus Desktop running, reopen the current page, and try again."),
                "app.start_update" => string.Join(
                    Environment.NewLine + Environment.NewLine,
                    "The update request did not return in time and its status needs confirmation. The current version, sessions, and files were not changed.",
                    "Wait for the native update window; if it does not appear, check for updates from the application menu."),
                "browser.create" or "browser.navigate" or "browser.set_bounds" or "browser.set_visible"
                    or "browser.go_back" or "browser.go_forward" or "browser.reload" or "browser.stop"
                    or "browser.clear_data" or "browser.destroy" => string.Join(
                        Environment.NewLine + Environment.NewLine,
                        "The built-in browser pane could not complete this action. Your conversations, tasks, and workspace files are unaffected.",
                        "Reload or reopen the browser tab, or open the link in your system browser."),
                _ => string.Join(
                    Environment.NewLine + Environment.NewLine,
                    "The desktop operation result needs confirmation. Check the relevant page to verify the current state.",
                    "Return to the relevant page to verify before retrying."),
            };
        }

        return kind switch
        {
            "app.relocate_state_root" => string.Join(
                Environment.NewLine + Environment.NewLine,
                "数据目录迁移结果待确认。现有数据状态需要在重新打开 Nexus 后核对；不要移动或删除新旧数据目录。",
                "重新打开 Nexus，在设置中确认当前数据目录后，再决定是否重新迁移。"),
            "app.set_persistent_state" or "app.remove_persistent_state"
                or "app.set_theme"
                or "app.set_global_shortcut_enabled" or "app.set_global_shortcut_accelerator"
                or "app.reset_global_shortcut_accelerator" => string.Join(
                    Environment.NewLine + Environment.NewLine,
                    "桌面设置结果待确认。对话、任务和文件未被这次设置操作修改。",
                    "重新打开设置并核对当前状态，再决定是否重试。"),
            "app.export_logs" => string.Join(
                Environment.NewLine + Environment.NewLine,
                "日志导出没有完成。已有会话、任务和文件未受影响。",
                "检查所选位置是否已经生成日志文件；如果没有，再重新导出。"),
            "app.open_external_url" or "app.start_browser_extension_setup"
                or "app.start_computer_use_permission_setup"
                or "app.open_workspace_file" or "app.open_route" => string.Join(
                    Environment.NewLine + Environment.NewLine,
                    "窗口或页面的打开结果待确认。Nexus 中已有的会话、任务和文件没有被修改。",
                    "先检查屏幕上是否已经出现目标窗口或页面；没有出现时再重试。"),
            "app.get_app_version" or "app.get_state_root" or "app.choose_state_root"
                or "app.get_workspace_file_applications" or "app.get_persistent_state"
                or "app.get_global_shortcut_status" => string.Join(
                    Environment.NewLine + Environment.NewLine,
                    "Nexus 没有读取到这项桌面信息。读取失败不会修改已有设置、会话、任务或文件。",
                    "保持 Nexus Desktop 运行并重新打开当前页面，然后再试一次。"),
            "app.start_update" => string.Join(
                Environment.NewLine + Environment.NewLine,
                "更新请求没有及时返回，更新状态待核对。当前版本、已有会话和文件没有因此改变。",
                "先等待原生更新窗口；没有出现时再从应用菜单检查更新。"),
            "browser.create" or "browser.navigate" or "browser.set_bounds" or "browser.set_visible"
                or "browser.go_back" or "browser.go_forward" or "browser.reload" or "browser.stop"
                or "browser.clear_data" or "browser.destroy" => string.Join(
                    Environment.NewLine + Environment.NewLine,
                    "内置浏览器窗格操作未能完成。你的对话、任务和工作区文件未受影响。",
                    "可以刷新或重新打开浏览器标签，或直接在系统浏览器中打开该链接。"),
            _ => string.Join(
                Environment.NewLine + Environment.NewLine,
                "桌面操作结果待确认。相关设置或内容需要到对应页面核对。",
                "返回相关页面核对当前状态，再决定是否重试。"),
        };
    }
}
