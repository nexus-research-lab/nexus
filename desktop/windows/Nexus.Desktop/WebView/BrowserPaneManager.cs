// INPUT: 主 WebView2 宿主控件、CoreWebView2 与桌面桥接发起的 browser.* 窗格命令。
// OUTPUT: 使用独立 userDataFolder 的隔离 WebView2CompositionControl 子窗格集合与导航状态回传。
// POS: Windows 工作台内置原生浏览器窗格管理器；仅允许 http/https，子窗格不共享主窗口 cookie 或桌面桥接脚本。

using System.IO;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;
using Nexus.Desktop.Runtime;
using Nexus.Desktop.Sidecar;

namespace Nexus.Desktop.WebView;

internal sealed class BrowserPaneManager : IDisposable
{
    internal readonly record struct BrowserPaneBounds(double X, double Y, double Width, double Height);

    private sealed class PaneEntry
    {
        public required string PaneID { get; init; }
        public required WebView2CompositionControl Control { get; init; }
        public BrowserPaneBounds Bounds { get; set; }
        public bool HasRenderableArea { get; set; }
        public bool IsVisible { get; set; }
        public bool IsLoading { get; set; }
    }

    private readonly WebView2CompositionControl hostControl;
    private readonly CoreWebView2 hostCore;
    private readonly Dictionary<string, PaneEntry> panes = new(StringComparer.Ordinal);
    private Canvas? overlayCanvas;
    private CoreWebView2Environment? isolatedEnvironment;
    private bool disposed;

    public BrowserPaneManager(WebView2CompositionControl hostControl, CoreWebView2 hostCore)
    {
        this.hostControl = hostControl;
        this.hostCore = hostCore;
    }

    internal static Uri? ValidateBrowserUri(string? rawUrl)
    {
        if (string.IsNullOrWhiteSpace(rawUrl))
        {
            return null;
        }
        if (!Uri.TryCreate(rawUrl.Trim(), UriKind.Absolute, out Uri? uri))
        {
            return null;
        }
        if (!string.Equals(uri.Scheme, Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase)
            && !string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }
        if (string.IsNullOrWhiteSpace(uri.Host))
        {
            return null;
        }
        return uri;
    }

    public async Task CreatePaneAsync(string paneId, string rawUrl, BrowserPaneBounds bounds)
    {
        ObjectDisposedException.ThrowIf(disposed, this);
        if (string.IsNullOrWhiteSpace(paneId))
        {
            throw new ArgumentException("浏览器窗格标识无效。");
        }
        Uri targetUri = ValidateBrowserUri(rawUrl)
            ?? throw new ArgumentException("仅支持 http 或 https 链接。");

        if (panes.TryGetValue(paneId, out PaneEntry? existing))
        {
            existing.Bounds = bounds;
            ApplyBounds(existing);
            existing.Control.CoreWebView2?.Navigate(targetUri.AbsoluteUri);
            return;
        }

        Canvas overlay = EnsureOverlayCanvas();
        CoreWebView2Environment environment = await EnsureIsolatedEnvironmentAsync();
        if (disposed)
        {
            return;
        }

        WebView2CompositionControl child = new()
        {
            DefaultBackgroundColor = System.Drawing.Color.White,
            Width = 1,
            Height = 1,
            Visibility = Visibility.Collapsed,
        };
        overlay.Children.Add(child);

        PaneEntry entry = new()
        {
            PaneID = paneId,
            Control = child,
            Bounds = bounds,
            IsVisible = bounds.Width >= 1 && bounds.Height >= 1,
            IsLoading = true,
        };
        panes[paneId] = entry;
        ApplyBounds(entry);

        try
        {
            await child.EnsureCoreWebView2Async(environment);
        }
        catch
        {
            DestroyPane(paneId);
            throw;
        }

        if (disposed || !panes.ContainsKey(paneId))
        {
            child.Dispose();
            return;
        }

        CoreWebView2 core = child.CoreWebView2;
        core.Settings.AreDevToolsEnabled = true;
        core.Settings.IsStatusBarEnabled = false;
        core.Settings.AreDefaultContextMenusEnabled = true;
        core.Settings.IsWebMessageEnabled = false;

        core.NavigationStarting += (_, args) =>
        {
            if (ValidateBrowserUri(args.Uri) is null
                && !string.Equals(args.Uri, "about:blank", StringComparison.OrdinalIgnoreCase))
            {
                args.Cancel = true;
                return;
            }
            entry.IsLoading = true;
            EmitState(entry);
        };
        core.NavigationCompleted += (_, args) =>
        {
            entry.IsLoading = false;
            string? error = args.IsSuccess
                ? null
                : args.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled
                    ? null
                    : $"Navigation failed ({args.WebErrorStatus})";
            EmitState(entry, error);
        };
        core.SourceChanged += (_, _) => EmitState(entry);
        core.DocumentTitleChanged += (_, _) => EmitState(entry);
        core.HistoryChanged += (_, _) => EmitState(entry);
        core.NewWindowRequested += (_, args) =>
        {
            args.Handled = true;
            if (ValidateBrowserUri(args.Uri) is Uri safeUri)
            {
                core.Navigate(safeUri.AbsoluteUri);
            }
        };

        core.Navigate(targetUri.AbsoluteUri);
        EmitState(entry);
    }

    public void Navigate(string paneId, string rawUrl)
    {
        Uri targetUri = ValidateBrowserUri(rawUrl)
            ?? throw new ArgumentException("仅支持 http 或 https 链接。");
        if (!panes.TryGetValue(paneId, out PaneEntry? entry))
        {
            throw new InvalidOperationException("找不到对应的内置浏览器窗格。");
        }
        entry.Control.CoreWebView2?.Navigate(targetUri.AbsoluteUri);
    }

    public void SetBounds(string paneId, BrowserPaneBounds bounds)
    {
        if (!panes.TryGetValue(paneId, out PaneEntry? entry))
        {
            return;
        }
        entry.Bounds = bounds;
        ApplyBounds(entry);
    }

    public void SetVisible(string paneId, bool visible)
    {
        if (!panes.TryGetValue(paneId, out PaneEntry? entry))
        {
            return;
        }
        entry.IsVisible = visible;
        UpdateControlVisibility(entry);
    }

    public void GoBack(string paneId)
    {
        if (panes.TryGetValue(paneId, out PaneEntry? entry) && entry.Control.CoreWebView2?.CanGoBack == true)
        {
            entry.Control.CoreWebView2.GoBack();
        }
    }

    public void GoForward(string paneId)
    {
        if (panes.TryGetValue(paneId, out PaneEntry? entry) && entry.Control.CoreWebView2?.CanGoForward == true)
        {
            entry.Control.CoreWebView2.GoForward();
        }
    }

    public void Reload(string paneId)
    {
        if (panes.TryGetValue(paneId, out PaneEntry? entry))
        {
            entry.Control.CoreWebView2?.Reload();
        }
    }

    public void Stop(string paneId)
    {
        if (panes.TryGetValue(paneId, out PaneEntry? entry))
        {
            entry.Control.CoreWebView2?.Stop();
        }
    }

    public async Task ClearDataAsync(string paneId)
    {
        if (!panes.TryGetValue(paneId, out PaneEntry? entry) || entry.Control.CoreWebView2 is null)
        {
            return;
        }
        await entry.Control.CoreWebView2.Profile.ClearBrowsingDataAsync(
            CoreWebView2BrowsingDataKinds.AllProfile);
    }

    public void DestroyPane(string paneId)
    {
        if (!panes.Remove(paneId, out PaneEntry? entry))
        {
            return;
        }
        TeardownEntry(entry);
    }

    public void Dispose()
    {
        if (disposed)
        {
            return;
        }
        disposed = true;
        List<PaneEntry> entries = [.. panes.Values];
        panes.Clear();
        foreach (PaneEntry entry in entries)
        {
            TeardownEntry(entry);
        }
        if (overlayCanvas is not null)
        {
            if (overlayCanvas.Parent is System.Windows.Controls.Panel parent)
            {
                parent.Children.Remove(overlayCanvas);
            }
            overlayCanvas = null;
        }
    }

    private Canvas EnsureOverlayCanvas()
    {
        if (overlayCanvas is not null)
        {
            return overlayCanvas;
        }
        if (hostControl.Parent is not System.Windows.Controls.Panel parent)
        {
            throw new InvalidOperationException("桌面主窗口容器尚未就绪。");
        }
        Canvas overlay = new()
        {
            Background = null,
            ClipToBounds = true,
        };
        System.Windows.Controls.Panel.SetZIndex(overlay, 10);
        parent.Children.Add(overlay);
        overlayCanvas = overlay;
        return overlay;
    }

    private async Task<CoreWebView2Environment> EnsureIsolatedEnvironmentAsync()
    {
        if (isolatedEnvironment is not null)
        {
            return isolatedEnvironment;
        }
        // 使用独立于 WebView2/main 的用户数据目录，防止外部页面访问主窗口的 nexus_desktop_token 会话凭据。
        string isolatedFolder = Path.Combine(DesktopPaths.CacheDirectory, "WebView2", "workbench-browser");
        Directory.CreateDirectory(isolatedFolder);
        isolatedEnvironment = await CoreWebView2Environment.CreateAsync(null, isolatedFolder);
        return isolatedEnvironment;
    }

    private void ApplyBounds(PaneEntry entry)
    {
        double hostWidth = Math.Max(0, hostControl.ActualWidth);
        double hostHeight = Math.Max(0, hostControl.ActualHeight);
        double clampedX = Math.Clamp(entry.Bounds.X, 0, hostWidth);
        double clampedY = Math.Clamp(entry.Bounds.Y, 0, hostHeight);
        double clampedWidth = Math.Max(0, Math.Min(entry.Bounds.Width, hostWidth - clampedX));
        double clampedHeight = Math.Max(0, Math.Min(entry.Bounds.Height, hostHeight - clampedY));
        bool hasArea = clampedWidth >= 1 && clampedHeight >= 1;
        entry.HasRenderableArea = hasArea;

        if (!hasArea)
        {
            // 隐藏或 0x0 矩形时绝不把 Width/Height 置 0 且必须使用 Collapsed：
            // WebView2CompositionControl 在 Hidden + 0x0 下会触发 Direct3D11CaptureFramePool.Recreate(0, 0) 崩溃。
            entry.Control.Visibility = Visibility.Collapsed;
            return;
        }

        Canvas.SetLeft(entry.Control, clampedX);
        Canvas.SetTop(entry.Control, clampedY);
        entry.Control.Width = clampedWidth;
        entry.Control.Height = clampedHeight;
        UpdateControlVisibility(entry);
    }

    private static void UpdateControlVisibility(PaneEntry entry)
    {
        entry.Control.Visibility = entry.IsVisible && entry.HasRenderableArea
            ? Visibility.Visible
            : Visibility.Collapsed;
    }

    private void TeardownEntry(PaneEntry entry)
    {
        overlayCanvas?.Children.Remove(entry.Control);
        try
        {
            entry.Control.CoreWebView2?.Stop();
        }
        catch (InvalidOperationException)
        {
        }
        entry.Control.Dispose();
    }

    private void EmitState(PaneEntry entry, string? errorMessage = null)
    {
        if (disposed)
        {
            return;
        }
        CoreWebView2? core = entry.Control.CoreWebView2;
        Dictionary<string, object?> detail = new()
        {
            ["pane_id"] = entry.PaneID,
            ["url"] = core?.Source ?? string.Empty,
            ["title"] = core?.DocumentTitle ?? string.Empty,
            ["can_go_back"] = core?.CanGoBack ?? false,
            ["can_go_forward"] = core?.CanGoForward ?? false,
            ["is_loading"] = entry.IsLoading,
        };
        if (!string.IsNullOrWhiteSpace(errorMessage))
        {
            detail["error"] = errorMessage;
        }
        string detailJson = JsonSerializer.Serialize(detail);
        _ = hostCore.ExecuteScriptAsync(
            $"window.dispatchEvent(new CustomEvent('nexus:desktop-browser-state', {{ detail: {detailJson} }}));");
    }
}
