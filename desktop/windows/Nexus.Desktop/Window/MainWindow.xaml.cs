// INPUT: Window, tray and menu actions plus the application exit coordinator state.
// OUTPUT: Window presentation and exit requests; Closing never recursively closes the window.
// POS: Windows shell surface; application and backend cleanup are owned by App.
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Interop;
using Microsoft.Web.WebView2.Wpf;
using Microsoft.Win32;
using Nexus.Desktop.Dialog;
using Nexus.Desktop.Diagnostics;
using Nexus.Desktop.Lifecycle;
using Nexus.Desktop.Localization;
using Nexus.Desktop.Runtime;
using Nexus.Desktop.Sidecar;
using Nexus.Desktop.Theme;
using Nexus.Desktop.Update;
using Nexus.Desktop.WebView;

namespace Nexus.Desktop.Window;

public partial class MainWindow : System.Windows.Window
{
    private const double PreferredWindowWidth = 1280;
    private const double PreferredWindowHeight = 820;
    private const double PreferredMinimumWindowWidth = 360;
    private const double PreferredMinimumWindowHeight = 520;
    private const double CompactMinimumWindowWidth = 320;
    private const double CompactMinimumWindowHeight = 480;
    private const double ScreenPadding = 48;
    private const double NativeMenuMinimumWidth = 620;
    private const double NativeNavigationMinimumWidth = 430;

    private readonly SidecarRuntimeConfig runtime;
    private readonly DesktopStartupTimeline startupTimeline;
    private readonly DesktopUpdateChecker updateChecker;
    private readonly DesktopTrayController trayController;
    private WebViewHost? webViewHost;
    private bool needsAttention;
    private bool flashingAttention;
    private bool closed;
    private bool closePromptShown;
    private bool webViewRecreateInFlight;
    // 显示/会话变化后待重建渲染面的原因；窗口不可见时暂存，恢复可见后再重建。
    private string? pendingSurfaceRebuildReason;
    private int surfaceChangeGeneration;
    private bool surfaceSettling;

    internal MainWindow(
        SidecarRuntimeConfig runtime,
        DesktopStartupTimeline startupTimeline,
        DesktopUpdateChecker updateChecker)
    {
        this.runtime = runtime;
        this.startupTimeline = startupTimeline;
        this.updateChecker = updateChecker;
        InitializeComponent();
        if (AppVersionInfo.IsPreview)
        {
            Title = "Nexus CUA Preview";
        }
        ConfigureInitialWindowBounds();
        UpdateTitleBarDensity(Width);
        ConfigureWebViewSurface(MainWebView);
        trayController = new DesktopTrayController(
            startupTimeline,
            RestoreFromTray,
            ReloadFromTray,
            ClearWebCacheFromTray,
            CheckForUpdatesFromTray,
            ExitFromTray);
        ApplyLocalization(DesktopLocale.Current);
        DesktopLocale.Changed += HandleLocaleChanged;
        SystemEvents.DisplaySettingsChanged += HandleDisplaySettingsChanged;
        SystemEvents.SessionSwitch += HandleSessionSwitch;
        NexusNativeTheme.ThemeChanged += HandleNativeThemeChanged;
    }

    protected override void OnSourceInitialized(EventArgs e)
    {
        base.OnSourceInitialized(e);
        IntPtr windowHandle = new WindowInteropHelper(this).Handle;
        ConfigureNativeWindowBackdrop(windowHandle, NexusNativeTheme.Current);
    }

    protected override void OnClosing(CancelEventArgs e)
    {
        if (ShouldCloseForExit())
        {
            webViewHost?.SetHostWindowInteractive(interactive: false, "exit");
            base.OnClosing(e);
            return;
        }

        e.Cancel = true;
        if (App.IsExplicitExitRequested || closePromptShown)
        {
            return;
        }

        closePromptShown = true;
        string? action = NexusDialogWindow.Show(
            this,
            new NexusDialogOptions(
                DesktopStrings.CloseNexusTitle(),
                DesktopStrings.CloseNexusMessage(),
                [
                    new NexusDialogAction("cancel", DesktopStrings.Cancel(), IsCancel: true),
                    new NexusDialogAction("tray", DesktopStrings.MinimizeToTray()),
                    new NexusDialogAction("exit", DesktopStrings.ExitNexus(), NexusDialogActionTone.Primary, IsDefault: true),
                ]));
        closePromptShown = false;

        if (action == "tray")
        {
            HideToTray();
        }
        else if (action == "exit")
        {
            App.RequestApplicationExit(0);
        }
    }

    protected override void OnClosed(EventArgs e)
    {
        closed = true;
        startupTimeline.Mark("main_window.closed");
        // SystemEvents 是静态事件，不解绑会让已关闭窗口继续收到回调。
        DesktopLocale.Changed -= HandleLocaleChanged;
        SystemEvents.DisplaySettingsChanged -= HandleDisplaySettingsChanged;
        SystemEvents.SessionSwitch -= HandleSessionSwitch;
        NexusNativeTheme.ThemeChanged -= HandleNativeThemeChanged;
        trayController.Dispose();
        DisposeWebView();
        base.OnClosed(e);

        if (System.Windows.Application.Current?.Dispatcher.HasShutdownStarted == false)
        {
            App.RequestApplicationExit(0);
        }
    }

    protected override void OnActivated(EventArgs e)
    {
        base.OnActivated(e);
        UpdateAttention();
        webViewHost?.SetHostWindowInteractive(IsWebViewInteractive(), "activated");
        if (!TryRebuildPendingSurface())
        {
            _ = webViewHost?.RecoverAfterWindowShownAsync("activated");
        }
    }

    private void HandleDisplaySettingsChanged(object? sender, EventArgs e) =>
        ScheduleSurfaceRebuild("display_settings_changed");

    private void HandleSessionSwitch(object? sender, SessionSwitchEventArgs e)
    {
        // 只有会话重新挂到某个显示端（远程连上、切回本地控制台）才会换显示设备；
        // 锁屏/解锁不换设备，不为它丢弃页面状态。
        if (e.Reason is SessionSwitchReason.RemoteConnect or SessionSwitchReason.ConsoleConnect)
        {
            ScheduleSurfaceRebuild("session_" + e.Reason.ToString().ToLowerInvariant());
        }
    }

    // SystemEvents 回调在独立线程；远程连接会连发多次显示变化，防抖 1 秒后只重建一次。
    private void ScheduleSurfaceRebuild(string reason)
    {
        Dispatcher.InvokeAsync(async () =>
        {
            if (closed)
            {
                return;
            }

            pendingSurfaceRebuildReason = reason;
            int generation = ++surfaceChangeGeneration;
            startupTimeline.Mark("webview.surface_environment_changed", new Dictionary<string, string>
            {
                ["reason"] = reason,
                ["remote_session"] = SystemParameters.IsRemoteSession.ToString(),
                ["work_area_width"] = SystemParameters.WorkArea.Width.ToString("0"),
                ["work_area_height"] = SystemParameters.WorkArea.Height.ToString("0"),
                ["interactive"] = IsWebViewInteractive().ToString(),
            });
            surfaceSettling = true;
            await Task.Delay(1000);
            if (generation == surfaceChangeGeneration)
            {
                surfaceSettling = false;
                TryRebuildPendingSurface();
            }
        });
    }

    private bool TryRebuildPendingSurface()
    {
        // 防抖窗口内由计时器统一处理，激活事件不抢先重建。
        if (surfaceSettling || pendingSurfaceRebuildReason is not string reason ||
            webViewHost is null || !IsWebViewInteractive())
        {
            return false;
        }

        pendingSurfaceRebuildReason = null;
        _ = webViewHost.RebuildSurfaceAsync(reason);
        return true;
    }

    protected override void OnDeactivated(EventArgs e)
    {
        base.OnDeactivated(e);
        UpdateAttention();
    }

    internal void SetNeedsAttention(bool pending)
    {
        needsAttention = pending;
        UpdateAttention();
    }

    private void UpdateAttention()
    {
        bool flash = needsAttention && (!IsActive || WindowState == WindowState.Minimized);
        IntPtr handle = new WindowInteropHelper(this).Handle;
        if (handle == IntPtr.Zero || flashingAttention == flash) return;
        flashingAttention = flash;
        // FLASHW_TRAY | FLASHW_TIMERNOFG：闪烁任务栏直到窗口回到前台，不抢焦点。
        var info = new FlashWindowInfo
        {
            Size = (uint)Marshal.SizeOf<FlashWindowInfo>(),
            Window = handle,
            Flags = flash ? 0x0000000Eu : 0,
            Count = uint.MaxValue,
            Timeout = 0,
        };
        FlashWindowEx(ref info);
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct FlashWindowInfo
    {
        public uint Size;
        public IntPtr Window;
        public uint Flags;
        public uint Count;
        public uint Timeout;
    }

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool FlashWindowEx(ref FlashWindowInfo info);

    protected override void OnStateChanged(EventArgs e)
    {
        base.OnStateChanged(e);
        UpdateAttention();
        bool interactive = IsWebViewInteractive();
        webViewHost?.SetHostWindowInteractive(
            interactive,
            interactive ? "window_restored" : "window_minimized");
        if (WindowState != WindowState.Minimized && !TryRebuildPendingSurface())
        {
            _ = webViewHost?.RecoverAfterWindowShownAsync("state_changed");
        }
    }

    public async Task ShowRouteAsync(DesktopWebRoute route)
    {
        if (closed)
        {
            return;
        }
        if (webViewHost is null)
        {
            startupTimeline.Mark("main_window.create_begin");
            webViewHost = CreateWebViewHost(GetOrCreateWebViewControl());
            ShowMainWindow();
            await webViewHost.InitializeAsync(IsWebViewInteractive());
            startupTimeline.Mark("main_window.created");
        }
        else
        {
            ShowMainWindow();
        }
        await webViewHost.LoadRouteAsync(route);
    }

    public void DisposeWebView()
    {
        SetNeedsAttention(false);
        webViewHost?.Dispose();
        webViewHost = null;
        SetNavigationAvailability(canGoBack: false, canGoForward: false);
    }

    private WebViewHost CreateWebViewHost(WebView2CompositionControl webView)
    {
        return new WebViewHost(
            webView,
            runtime,
            startupTimeline,
            RecreateWebViewAsync,
            () => updateChecker.StartAvailableUpdate(this));
    }

    private WebView2CompositionControl GetOrCreateWebViewControl()
    {
        foreach (UIElement child in WebViewContainer.Children)
        {
            if (child is WebView2CompositionControl webView)
            {
                return webView;
            }
        }

        WebView2CompositionControl nextWebView = new();
        ConfigureWebViewSurface(nextWebView);
        WebViewContainer.Children.Add(nextWebView);
        return nextWebView;
    }

    private async Task RecreateWebViewAsync(DesktopWebRoute route, string trigger, string reason)
    {
        if (!Dispatcher.CheckAccess())
        {
            await Dispatcher.InvokeAsync(() =>
            {
                _ = RecreateWebViewAsync(route, trigger, reason);
            });
            return;
        }
        if (closed || webViewRecreateInFlight)
        {
            return;
        }

        webViewRecreateInFlight = true;
        try
        {
            startupTimeline.Mark(WebViewRecreateEventName(trigger, "begin"), new Dictionary<string, string>
            {
                ["path"] = route.Path,
                ["reason"] = reason,
                ["trigger"] = trigger,
            });
            await Task.Delay(300);
            if (closed)
            {
                return;
            }

            DisposeWebView();
            WebViewContainer.Children.Clear();
            WebView2CompositionControl replacement = new();
            ConfigureWebViewSurface(replacement);
            WebViewContainer.Children.Add(replacement);
            webViewHost = CreateWebViewHost(replacement);
            await webViewHost.InitializeAsync(IsWebViewInteractive());
            startupTimeline.Mark(WebViewRecreateEventName(trigger, "ready"), new Dictionary<string, string>
            {
                ["path"] = route.Path,
                ["reason"] = reason,
                ["trigger"] = trigger,
            });
            await webViewHost.LoadRouteAsync(route);
        }
        catch (Exception exception)
        {
            startupTimeline.Mark(WebViewRecreateEventName(trigger, "failed"), new Dictionary<string, string>
            {
                ["error"] = TrimMetadata(exception.Message),
                ["path"] = route.Path,
                ["reason"] = reason,
                ["trigger"] = trigger,
            });
        }
        finally
        {
            webViewRecreateInFlight = false;
        }
    }

    private static string WebViewRecreateEventName(string trigger, string phase)
    {
        if (string.Equals(trigger, "process_failed", StringComparison.OrdinalIgnoreCase))
        {
            return "webview.process_failed_recreate_" + phase;
        }
        string normalizedTrigger = string.IsNullOrWhiteSpace(trigger) ? "manual" : trigger.Trim().Replace('.', '_');
        return "webview." + normalizedTrigger + "_recreate_" + phase;
    }

    private bool ShouldCloseForExit()
    {
        return App.IsExitCleanupComplete;
    }

    private void HideToTray()
    {
        if (closed || !IsVisible)
        {
            return;
        }

        startupTimeline.Mark("main_window.hidden_to_tray");
        webViewHost?.SetHostWindowInteractive(interactive: false, "tray_hide");
        Hide();
    }

    /// <summary>
    /// 发一条系统通知；点击后唤回窗口，再把路由交给页面内跳转，避免整页重载。
    /// </summary>
    public void ShowNotification(string title, string body, string route)
    {
        trayController.ShowNotification(title, body, () => OpenNotificationRoute(route));
    }

    private void OpenNotificationRoute(string route)
    {
        if (!Dispatcher.CheckAccess())
        {
            Dispatcher.Invoke(() => OpenNotificationRoute(route));
            return;
        }
        RestoreFromTray();
        WebView2CompositionControl? webView = GetActiveWebView();
        if (string.IsNullOrWhiteSpace(route) || webView?.CoreWebView2 is null)
        {
            return;
        }
        string detailJSON = JsonSerializer.Serialize(new { route });
        _ = webView.CoreWebView2.ExecuteScriptAsync(
            $"window.dispatchEvent(new CustomEvent('nexus:notification-open', {{ detail: {detailJSON} }}));");
    }

    private void RestoreFromTray()
    {
        if (!Dispatcher.CheckAccess())
        {
            Dispatcher.Invoke(RestoreFromTray);
            return;
        }
        if (closed)
        {
            return;
        }

        startupTimeline.Mark("main_window.restored_from_tray");
        ShowMainWindow();
        _ = webViewHost?.RecoverAfterWindowShownAsync("tray_restore");
    }

    private void ExitFromTray()
    {
        if (!Dispatcher.CheckAccess())
        {
            Dispatcher.Invoke(ExitFromTray);
            return;
        }

        App.RequestApplicationExit(0);
    }

    private void CheckForUpdatesFromTray()
    {
        if (!Dispatcher.CheckAccess())
        {
            Dispatcher.Invoke(CheckForUpdatesFromTray);
            return;
        }

        startupTimeline.Mark("tray.update_check_requested");
        _ = updateChecker.CheckNowAsync(this);
    }

    private void ReloadFromTray()
    {
        if (!Dispatcher.CheckAccess())
        {
            Dispatcher.Invoke(ReloadFromTray);
            return;
        }
        if (closed)
        {
            return;
        }

        ShowMainWindow();
        _ = webViewHost?.ReloadAsync("tray_reload");
    }

    private void ClearWebCacheFromTray()
    {
        if (!Dispatcher.CheckAccess())
        {
            Dispatcher.Invoke(ClearWebCacheFromTray);
            return;
        }
        if (closed)
        {
            return;
        }

        ShowMainWindow();
        _ = webViewHost?.ClearCacheAndReloadAsync("tray_clear_cache");
    }

    private void ShowMainWindow()
    {
        Show();
        if (WindowState == WindowState.Minimized)
        {
            WindowState = WindowState.Normal;
        }
        webViewHost?.SetHostWindowInteractive(interactive: true, "window_shown");
        Activate();
        Focus();
    }

    private bool IsWebViewInteractive()
    {
        return !closed && IsVisible && WindowState != WindowState.Minimized;
    }

    private static string TrimMetadata(string value)
    {
        string normalized = value.Trim();
        const int maxLength = 240;
        if (normalized.Length <= maxLength)
        {
            return normalized;
        }
        return normalized[..maxLength] + "...";
    }

    private void ConfigureInitialWindowBounds()
    {
        Rect workArea = SystemParameters.WorkArea;
        double width = Math.Min(PreferredWindowWidth, Math.Max(320, workArea.Width - ScreenPadding));
        double height = Math.Min(PreferredWindowHeight, Math.Max(320, workArea.Height - ScreenPadding));
        MinWidth = AdaptiveMinimum(PreferredMinimumWindowWidth, CompactMinimumWindowWidth, width);
        MinHeight = AdaptiveMinimum(PreferredMinimumWindowHeight, CompactMinimumWindowHeight, height);
        Width = width;
        Height = height;
        startupTimeline.Mark("main_window.initial_bounds", new Dictionary<string, string>
        {
            ["height"] = MetadataDimension(height),
            ["min_height"] = MetadataDimension(MinHeight),
            ["min_width"] = MetadataDimension(MinWidth),
            ["width"] = MetadataDimension(width),
            ["work_area_height"] = MetadataDimension(workArea.Height),
            ["work_area_width"] = MetadataDimension(workArea.Width),
        });
    }

    private static double AdaptiveMinimum(double preferred, double compact, double current)
    {
        if (current >= preferred)
        {
            return preferred;
        }
        return Math.Min(current, compact);
    }

    private static string MetadataDimension(double value) => ((int)Math.Round(value)).ToString();

    private void HandleWindowSizeChanged(object sender, SizeChangedEventArgs e) =>
        UpdateTitleBarDensity(e.NewSize.Width);

    private void UpdateTitleBarDensity(double width)
    {
        NativeMenu.Visibility = width >= NativeMenuMinimumWidth
            ? Visibility.Visible
            : Visibility.Collapsed;
        NativeNavigation.Visibility = width >= NativeNavigationMinimumWidth
            ? Visibility.Visible
            : Visibility.Collapsed;
    }

    private void ShowWindowMenu(object sender, RoutedEventArgs e)
    {
        System.Windows.Point menuPoint = NativeTitleBar.PointToScreen(
            new System.Windows.Point(0, NativeTitleBar.ActualHeight));
        SystemCommands.ShowSystemMenu(this, menuPoint);
    }

    private void NavigateBack(object sender, RoutedEventArgs e)
    {
        WebView2CompositionControl? webView = GetActiveWebView();
        if (webView?.CanGoBack == true)
        {
            webView.GoBack();
        }
    }

    private void NavigateForward(object sender, RoutedEventArgs e)
    {
        WebView2CompositionControl? webView = GetActiveWebView();
        if (webView?.CanGoForward == true)
        {
            webView.GoForward();
        }
    }

    private async void ExecuteWebEditCommand(object sender, RoutedEventArgs e)
    {
        if (sender is not MenuItem { Tag: string command })
        {
            return;
        }

        WebView2CompositionControl? webView = GetActiveWebView();
        if (webView?.CoreWebView2 is null)
        {
            return;
        }

        webView.Focus();
        try
        {
            string commandJSON = JsonSerializer.Serialize(command);
            await webView.CoreWebView2.ExecuteScriptAsync(
                $"document.execCommand({commandJSON})");
        }
        catch (Exception exception)
        {
            startupTimeline.Mark("titlebar.edit_command_failed", new Dictionary<string, string>
            {
                ["command"] = command,
                ["error"] = TrimMetadata(exception.Message),
            });
        }
    }

    private void ReloadFromTitleBar(object sender, RoutedEventArgs e) =>
        _ = webViewHost?.ReloadAsync("titlebar_reload");

    private void ClearWebCacheFromTitleBar(object sender, RoutedEventArgs e) =>
        _ = webViewHost?.ClearCacheAndReloadAsync("titlebar_clear_cache");

    private void CheckForUpdatesFromTitleBar(object sender, RoutedEventArgs e)
    {
        startupTimeline.Mark("titlebar.update_check_requested");
        _ = updateChecker.CheckNowAsync(this);
    }

    private void ShowAbout(object sender, RoutedEventArgs e)
    {
        NexusDialogWindow.ShowMessage(
            this,
            DesktopStrings.AboutNexus(),
            DesktopStrings.AboutMessage(AppVersionInfo.Version, AppVersionInfo.BuildNumber));
    }

    private void HandleLocaleChanged(DesktopLanguage language)
    {
        if (closed || Dispatcher.HasShutdownStarted)
        {
            return;
        }
        if (!Dispatcher.CheckAccess())
        {
            _ = Dispatcher.InvokeAsync(() =>
            {
                if (!closed)
                {
                    ApplyLocalization(language);
                }
            });
            return;
        }
        ApplyLocalization(language);
    }

    private void ApplyLocalization(DesktopLanguage language)
    {
        SetButtonLabel(WindowMenuButton, DesktopStrings.WindowMenu(language));
        SetButtonLabel(BackNavigationButton, DesktopStrings.Back(language));
        SetButtonLabel(ForwardNavigationButton, DesktopStrings.Forward(language));
        AutomationProperties.SetName(NativeMenu, DesktopStrings.ApplicationMenu(language));

        SetMenuLabel(FileMenuItem, DesktopStrings.FileMenuHeader(language), DesktopStrings.FileMenuName(language));
        SetMenuLabel(CloseWindowMenuItem, DesktopStrings.CloseWindow(language));
        SetMenuLabel(ExitApplicationMenuItem, DesktopStrings.ExitNexus(language));

        SetMenuLabel(EditMenuItem, DesktopStrings.EditMenuHeader(language), DesktopStrings.EditMenuName(language));
        SetMenuLabel(UndoMenuItem, DesktopStrings.Undo(language));
        SetMenuLabel(RedoMenuItem, DesktopStrings.Redo(language));
        SetMenuLabel(CutMenuItem, DesktopStrings.Cut(language));
        SetMenuLabel(CopyMenuItem, DesktopStrings.Copy(language));
        SetMenuLabel(PasteMenuItem, DesktopStrings.Paste(language));
        SetMenuLabel(SelectAllMenuItem, DesktopStrings.SelectAll(language));

        SetMenuLabel(ViewMenuItem, DesktopStrings.ViewMenuHeader(language), DesktopStrings.ViewMenuName(language));
        SetMenuLabel(BackNavigationMenuItem, DesktopStrings.Back(language));
        SetMenuLabel(ForwardNavigationMenuItem, DesktopStrings.Forward(language));
        SetMenuLabel(ReloadMenuItem, DesktopStrings.Reload(language));
        SetMenuLabel(ClearCacheMenuItem, DesktopStrings.ClearCacheAndReload(language));

        SetMenuLabel(HelpMenuItem, DesktopStrings.HelpMenuHeader(language), DesktopStrings.HelpMenuName(language));
        SetMenuLabel(CheckForUpdatesMenuItem, DesktopStrings.CheckForUpdates(language));
        SetMenuLabel(AboutNexusMenuItem, DesktopStrings.AboutNexus(language));

        SetButtonLabel(MinimizeWindowButton, DesktopStrings.Minimize(language));
        SetButtonLabel(MaximizeWindowButton, DesktopStrings.Maximize(language));
        SetButtonLabel(RestoreWindowButton, DesktopStrings.Restore(language));
        SetButtonLabel(CloseWindowButton, DesktopStrings.Close(language));

        trayController.ApplyLocalization(language);
    }

    private static void SetButtonLabel(System.Windows.Controls.Button button, string label)
    {
        button.ToolTip = label;
        AutomationProperties.SetName(button, label);
    }

    private static void SetMenuLabel(MenuItem item, string header, string? automationName = null)
    {
        item.Header = header;
        AutomationProperties.SetName(item, automationName ?? header);
    }

    private void ExitApplication(object sender, RoutedEventArgs e) => ExitFromTray();

    private void MinimizeWindow(object sender, RoutedEventArgs e)
    {
        webViewHost?.SetHostWindowInteractive(interactive: false, "window_minimized");
        WindowState = WindowState.Minimized;
    }

    private void MaximizeWindow(object sender, RoutedEventArgs e) => SystemCommands.MaximizeWindow(this);

    private void RestoreWindow(object sender, RoutedEventArgs e) => SystemCommands.RestoreWindow(this);

    private void CloseWindow(object sender, RoutedEventArgs e) => SystemCommands.CloseWindow(this);

    private void ConfigureWebViewSurface(WebView2CompositionControl webView)
    {
        webView.DefaultBackgroundColor = System.Drawing.Color.Transparent;
        webView.NavigationCompleted += (_, _) => UpdateNavigationState(webView);
        webView.SourceChanged += (_, _) => UpdateNavigationState(webView);
    }

    private WebView2CompositionControl? GetActiveWebView() =>
        WebViewContainer.Children
            .OfType<WebView2CompositionControl>()
            .LastOrDefault();

    private void UpdateNavigationState(WebView2CompositionControl webView)
    {
        if (!ReferenceEquals(webView, GetActiveWebView()))
        {
            return;
        }

        SetNavigationAvailability(webView.CanGoBack, webView.CanGoForward);
    }

    private void SetNavigationAvailability(bool canGoBack, bool canGoForward)
    {
        BackNavigationButton.IsEnabled = canGoBack;
        ForwardNavigationButton.IsEnabled = canGoForward;
        BackNavigationMenuItem.IsEnabled = canGoBack;
        ForwardNavigationMenuItem.IsEnabled = canGoForward;
    }

    private void HandleNativeThemeChanged(NexusNativeThemePalette palette)
    {
        if (closed)
        {
            return;
        }
        IntPtr windowHandle = new WindowInteropHelper(this).Handle;
        ConfigureNativeWindowBackdrop(windowHandle, palette);
    }

    private static void ConfigureNativeWindowBackdrop(IntPtr hwnd, NexusNativeThemePalette palette)
    {
        if (hwnd == IntPtr.Zero)
        {
            return;
        }

        System.Windows.Media.Color captionColor = palette.CanvasBrush.Color;
        System.Windows.Media.Color textColor = palette.TextStrongBrush.Color;
        int borderColor = palette.Theme switch
        {
            NexusNativeVisualTheme.Dark => DwmColor(0x3D, 0x3D, 0x42),
            NexusNativeVisualTheme.Rain => DwmColor(0x4E, 0x5A, 0x6A),
            _ => DwmColor(0xD8, 0xDD, 0xDA),
        };

        TrySetDwmAttribute(hwnd, DwmWindowAttribute.SystemBackdropType, DwmSystemBackdropType.MainWindow);
        TrySetDwmAttribute(hwnd, DwmWindowAttribute.WindowCornerPreference, DwmWindowCornerPreference.Round);
        TrySetDwmAttribute(hwnd, DwmWindowAttribute.UseImmersiveDarkMode, palette.IsDark ? 1 : 0);
        TrySetDwmAttribute(hwnd, DwmWindowAttribute.CaptionColor, DwmColor(captionColor.R, captionColor.G, captionColor.B));
        TrySetDwmAttribute(hwnd, DwmWindowAttribute.BorderColor, borderColor);
        TrySetDwmAttribute(hwnd, DwmWindowAttribute.TextColor, DwmColor(textColor.R, textColor.G, textColor.B));
    }

    private static int DwmColor(byte red, byte green, byte blue) =>
        red | (green << 8) | (blue << 16);

    private static void TrySetDwmAttribute(IntPtr hwnd, int attribute, int value)
    {
        _ = DwmSetWindowAttribute(hwnd, attribute, ref value, sizeof(int));
    }

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int dwAttribute, ref int pvAttribute, int cbAttribute);

    private static class DwmWindowAttribute
    {
        internal const int UseImmersiveDarkMode = 20;
        internal const int WindowCornerPreference = 33;
        internal const int BorderColor = 34;
        internal const int CaptionColor = 35;
        internal const int TextColor = 36;
        internal const int SystemBackdropType = 38;
    }

    private static class DwmWindowCornerPreference
    {
        internal const int Round = 2;
    }

    private static class DwmSystemBackdropType
    {
        internal const int MainWindow = 2;
    }
}
