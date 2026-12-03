// INPUT: 主 WebView2 宿主控件、CoreWebView2 与桌面桥接发起的 browser.* 窗格命令（含 Agent 的 evaluate/screenshot/click/key/insert_text/cdp 原语）。
// OUTPUT: 使用独立 userDataFolder 的隔离 WebView2CompositionControl 子窗格集合、导航状态回传与 CDP 脚本/截图/真实输入结果。
// POS: Windows 工作台内置原生浏览器窗格管理器；仅允许 http/https，子窗格不共享主窗口 cookie 或桌面桥接脚本，只注入只读控制台缓冲。

using System.IO;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Windows.Media.Imaging;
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
        // 最近一次可见布局尺寸；窗格离屏时按它布局，保证 Agent 读到的 DOM 有真实尺寸。
        public System.Windows.Size? LayoutSize { get; set; }
        // Agent 隔离世界的执行上下文；每次文档导航后失效。
        public int? AgentContextId { get; set; }
    }

    // 与 macOS BrowserPaneManager.consoleCaptureScript 同形：页面世界只读缓冲，不建立回传通道。
    private const string ConsoleCaptureScript = """
        (() => {
          const key = Symbol.for("nexus.agent.console");
          if (globalThis[key]) return;
          const buffer = [];
          Object.defineProperty(globalThis, key, { value: buffer });
          const format = (value) => {
            if (typeof value === "string") return value;
            if (value instanceof Error) return value.stack || value.message;
            try { return JSON.stringify(value); } catch { return String(value); }
          };
          const push = (level, args) => {
            buffer.push({ level, text: args.map(format).join(" "), timestamp: Date.now() });
            if (buffer.length > 500) buffer.splice(0, buffer.length - 500);
          };
          for (const level of ["log", "info", "warn", "error", "debug"]) {
            const original = console[level];
            console[level] = function (...args) {
              try { push(level, args); } catch {}
              return original.apply(this, args);
            };
          }
          addEventListener("error", (event) => push("error", [event.message || "error"]));
          addEventListener("unhandledrejection", (event) => push("error", ["Unhandled rejection:", event.reason]));
        })();
        """;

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

        // 幂等：Agent 中继与工作台视图都可能先创建同一窗格，已在该地址时不重载。
        // 后到的零矩形（Agent 中继）不得覆盖视图已同步的真实矩形。
        if (panes.TryGetValue(paneId, out PaneEntry? existing))
        {
            if (bounds.Width >= 1 && bounds.Height >= 1)
            {
                existing.Bounds = bounds;
                ApplyBounds(existing);
            }
            CoreWebView2? existingCore = existing.Control.CoreWebView2;
            if (existingCore is not null && !string.Equals(existingCore.Source, targetUri.AbsoluteUri, StringComparison.Ordinal))
            {
                existingCore.Navigate(targetUri.AbsoluteUri);
            }
            if (existingCore is not null)
            {
                EmitState(existing);
            }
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
        await core.AddScriptToExecuteOnDocumentCreatedAsync(ConsoleCaptureScript);

        core.NavigationStarting += (_, args) =>
        {
            if (ValidateBrowserUri(args.Uri) is null
                && !string.Equals(args.Uri, "about:blank", StringComparison.OrdinalIgnoreCase))
            {
                args.Cancel = true;
                return;
            }
            entry.IsLoading = true;
            entry.AgentContextId = null;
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

    /// <summary>在页面世界或 Agent 隔离世界执行异步函数体；脚本约定返回 JSON 字符串，原样作为 value 回传。</summary>
    public async Task<object> EvaluateAsync(string paneId, string script, string world)
    {
        CoreWebView2 core = RequireCore(paneId, out PaneEntry entry);
        JsonObject parameters = new()
        {
            ["expression"] = $"(async () => {{\n{script}\n}})()",
            ["awaitPromise"] = true,
            ["returnByValue"] = true,
        };
        if (!string.Equals(world, "page", StringComparison.Ordinal))
        {
            parameters["contextId"] = await EnsureAgentContextAsync(core, entry);
        }

        JsonNode? response;
        try
        {
            response = await CallCdpAsync(core, "Runtime.evaluate", parameters);
        }
        catch (Exception) when (parameters.ContainsKey("contextId"))
        {
            // 上下文在两次调用之间随文档销毁：重建一次再试。
            entry.AgentContextId = null;
            parameters["contextId"] = await EnsureAgentContextAsync(core, entry);
            response = await CallCdpAsync(core, "Runtime.evaluate", parameters);
        }

        if (response?["exceptionDetails"] is JsonNode details)
        {
            string message = details["exception"]?["description"]?.GetValue<string>()
                ?? details["text"]?.GetValue<string>()
                ?? "unknown error";
            throw new InvalidOperationException($"页面脚本执行失败：{message}");
        }
        JsonNode? value = response?["result"]?["value"];
        if (value is not JsonValue text || !text.TryGetValue(out string? encoded))
        {
            throw new InvalidOperationException("页面脚本必须返回 JSON 字符串。");
        }
        return new Dictionary<string, object?> { ["value"] = encoded };
    }

    /// <summary>截取窗格当前视口；CDP 截图不依赖窗格是否在屏幕上可见。</summary>
    public async Task<object> ScreenshotAsync(string paneId, string format, double? quality)
    {
        CoreWebView2 core = RequireCore(paneId, out _);
        bool jpeg = string.Equals(format, "jpeg", StringComparison.Ordinal);
        JsonObject parameters = new() { ["format"] = jpeg ? "jpeg" : "png" };
        if (jpeg)
        {
            parameters["quality"] = (int)Math.Clamp(quality ?? 80, 10, 100);
        }
        JsonNode? response = await CallCdpAsync(core, "Page.captureScreenshot", parameters);
        string data = response?["data"]?.GetValue<string>()
            ?? throw new InvalidOperationException("内置浏览器截图失败；窗格可能尚未完成首次渲染。");
        using MemoryStream stream = new(Convert.FromBase64String(data));
        BitmapFrame frame = BitmapFrame.Create(stream, BitmapCreateOptions.DelayCreation, BitmapCacheOption.None);
        return new Dictionary<string, object?>
        {
            ["data"] = data,
            ["mime_type"] = jpeg ? "image/jpeg" : "image/png",
            ["width"] = frame.PixelWidth,
            ["height"] = frame.PixelHeight,
        };
    }

    /// <summary>在视口 CSS 坐标发送一次左键单击；CDP 输入事件对页面是 isTrusted，且不依赖窗格是否可见。</summary>
    public async Task<object> ClickAsync(string paneId, double x, double y)
    {
        CoreWebView2 core = RequireCore(paneId, out _);
        await CallCdpAsync(core, "Input.dispatchMouseEvent", new JsonObject { ["type"] = "mouseMoved", ["x"] = x, ["y"] = y });
        foreach (string type in new[] { "mousePressed", "mouseReleased" })
        {
            await CallCdpAsync(core, "Input.dispatchMouseEvent", new JsonObject
            {
                ["type"] = type,
                ["x"] = x,
                ["y"] = y,
                ["button"] = "left",
                ["buttons"] = type == "mousePressed" ? 1 : 0,
                ["clickCount"] = 1,
            });
        }
        return new Dictionary<string, object?> { ["clicked"] = true };
    }

    /// <summary>发送一次按键；按键字段由服务端解析，mod 在 Windows 即 Ctrl。</summary>
    public async Task<object> KeyAsync(string paneId, JsonNode? key)
    {
        CoreWebView2 core = RequireCore(paneId, out _);
        if (key is not JsonObject spec)
        {
            throw new InvalidOperationException("key 需要按键规格。");
        }
        int modifiers = KeyModifiers(spec["modifiers"] as JsonArray);
        string text = spec["text"]?.GetValue<string>() ?? string.Empty;
        JsonObject KeyEvent(string type)
        {
            JsonObject item = new()
            {
                ["type"] = type,
                ["modifiers"] = modifiers,
                ["key"] = spec["key"]?.GetValue<string>() ?? string.Empty,
                ["code"] = spec["code"]?.GetValue<string>() ?? string.Empty,
                ["windowsVirtualKeyCode"] = spec["key_code"]?.GetValue<int>() ?? 0,
            };
            if (type == "keyDown" && text.Length > 0)
            {
                item["text"] = text;
            }
            return item;
        }
        // 没有文本的按键（方向键、组合键）用 rawKeyDown，避免浏览器再合成一次字符输入。
        await CallCdpAsync(core, "Input.dispatchKeyEvent", KeyEvent(text.Length > 0 ? "keyDown" : "rawKeyDown"));
        await CallCdpAsync(core, "Input.dispatchKeyEvent", KeyEvent("keyUp"));
        return new Dictionary<string, object?> { ["sent"] = true };
    }

    /// <summary>CDP 修饰键位掩码：Alt=1, Ctrl=2, Meta=4, Shift=8。</summary>
    internal static int KeyModifiers(JsonArray? names)
    {
        int mask = 0;
        foreach (JsonNode? name in names ?? new JsonArray())
        {
            mask |= name?.GetValue<string>() switch
            {
                "alt" => 1,
                "ctrl" or "mod" => 2,
                "meta" => 4,
                "shift" => 8,
                _ => 0,
            };
        }
        return mask;
    }

    public async Task<object> InsertTextAsync(string paneId, string text)
    {
        CoreWebView2 core = RequireCore(paneId, out _);
        await CallCdpAsync(core, "Input.insertText", new JsonObject { ["text"] = text });
        return new Dictionary<string, object?> { ["inserted"] = true };
    }

    /// <summary>直接调用 DevTools 协议，结果原样放在 result。</summary>
    public async Task<object> CdpAsync(string paneId, string method, JsonNode? parameters)
    {
        CoreWebView2 core = RequireCore(paneId, out _);
        if (string.IsNullOrWhiteSpace(method))
        {
            throw new InvalidOperationException("cdp 需要 method。");
        }
        JsonObject body = parameters as JsonObject ?? new JsonObject();
        JsonNode? response = await CallCdpAsync(core, method, (JsonObject)body.DeepClone());
        return new Dictionary<string, object?> { ["result"] = response };
    }

    private CoreWebView2 RequireCore(string paneId, out PaneEntry entry)
    {
        if (!panes.TryGetValue(paneId, out PaneEntry? found) || found.Control.CoreWebView2 is not CoreWebView2 core)
        {
            throw new InvalidOperationException("找不到对应的内置浏览器窗格。");
        }
        entry = found;
        return core;
    }

    private static async Task<int> EnsureAgentContextAsync(CoreWebView2 core, PaneEntry entry)
    {
        if (entry.AgentContextId is int cached)
        {
            return cached;
        }
        JsonNode? tree = await CallCdpAsync(core, "Page.getFrameTree", new JsonObject());
        string frameId = tree?["frameTree"]?["frame"]?["id"]?.GetValue<string>()
            ?? throw new InvalidOperationException("内置浏览器页面尚未就绪。");
        JsonNode? world = await CallCdpAsync(core, "Page.createIsolatedWorld", new JsonObject
        {
            ["frameId"] = frameId,
            ["worldName"] = "nexus-agent",
        });
        int contextId = world?["executionContextId"]?.GetValue<int>()
            ?? throw new InvalidOperationException("内置浏览器隔离脚本环境创建失败。");
        entry.AgentContextId = contextId;
        return contextId;
    }

    private static async Task<JsonNode?> CallCdpAsync(CoreWebView2 core, string method, JsonObject parameters)
    {
        string raw = await core.CallDevToolsProtocolMethodAsync(method, parameters.ToJsonString());
        return JsonNode.Parse(raw);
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
            // 隐藏或 0x0 矩形时绝不把 Width/Height 置 0：
            // WebView2CompositionControl 在 Hidden + 0x0 下会触发 Direct3D11CaptureFramePool.Recreate(0, 0) 崩溃。
            // 有可用尺寸时离屏保留布局（Hidden 仍参与排版），Agent 才能读到真实的元素矩形；否则 Collapsed。
            System.Windows.Size layout = entry.LayoutSize ?? new System.Windows.Size(hostWidth, hostHeight);
            if (layout.Width >= 1 && layout.Height >= 1)
            {
                Canvas.SetLeft(entry.Control, 0);
                Canvas.SetTop(entry.Control, 0);
                entry.Control.Width = layout.Width;
                entry.Control.Height = layout.Height;
                entry.Control.Visibility = Visibility.Hidden;
            }
            else
            {
                entry.Control.Visibility = Visibility.Collapsed;
            }
            return;
        }

        entry.LayoutSize = new System.Windows.Size(clampedWidth, clampedHeight);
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
