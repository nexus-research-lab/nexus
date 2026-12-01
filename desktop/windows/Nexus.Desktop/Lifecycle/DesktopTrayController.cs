using System.Drawing;
using System.Drawing.Drawing2D;
using Forms = System.Windows.Forms;
using Nexus.Desktop.Diagnostics;
using Nexus.Desktop.Localization;
using Nexus.Desktop.Theme;

namespace Nexus.Desktop.Lifecycle;

internal sealed class DesktopTrayController : IDisposable
{
    private readonly DesktopStartupTimeline startupTimeline;
    private readonly Action restoreWindow;
    private readonly Action reloadWindow;
    private readonly Action clearWebCache;
    private readonly Action checkForUpdates;
    private readonly Action exitApplication;
    private readonly Forms.ContextMenuStrip contextMenu;
    private readonly Forms.ToolStripMenuItem openItem;
    private readonly Forms.ToolStripMenuItem reloadItem;
    private readonly Forms.ToolStripMenuItem clearCacheItem;
    private readonly Forms.ToolStripMenuItem updateItem;
    private readonly Forms.ToolStripMenuItem exitItem;
    private readonly Forms.ToolStripLabel titleItem;
    private readonly TrayMenuRenderer menuRenderer;
    private readonly Icon icon;
    private readonly Forms.NotifyIcon notifyIcon;
    // 托盘气泡同一时刻只有一条，点击只执行最近一次通知的动作。
    private Action? balloonClicked;
    private bool disposed;

    public DesktopTrayController(
        DesktopStartupTimeline startupTimeline,
        Action restoreWindow,
        Action reloadWindow,
        Action clearWebCache,
        Action checkForUpdates,
        Action exitApplication)
    {
        this.startupTimeline = startupTimeline;
        this.restoreWindow = restoreWindow;
        this.reloadWindow = reloadWindow;
        this.clearWebCache = clearWebCache;
        this.checkForUpdates = checkForUpdates;
        this.exitApplication = exitApplication;

        menuRenderer = new TrayMenuRenderer();
        contextMenu = new Forms.ContextMenuStrip
        {
            Font = new Font("Segoe UI", 9F, FontStyle.Regular),
            Padding = new Forms.Padding(8, 8, 8, 8),
            Renderer = menuRenderer,
            ShowImageMargin = false,
        };

        titleItem = new("Nexus")
        {
            Font = new Font("Segoe UI", 10F, FontStyle.Bold),
            Padding = new Forms.Padding(8, 4, 8, 6),
        };
        openItem = MenuItem(DesktopStrings.TrayOpenNexus());
        openItem.Click += (_, _) => RestoreWindow();
        reloadItem = MenuItem(DesktopStrings.TrayReloadWindow());
        reloadItem.Click += (_, _) => ReloadWindow();
        clearCacheItem = MenuItem(DesktopStrings.TrayClearWebCache());
        clearCacheItem.Click += (_, _) => ClearWebCache();
        updateItem = MenuItem(DesktopStrings.CheckForUpdates());
        updateItem.Click += (_, _) => CheckForUpdates();
        exitItem = MenuItem(DesktopStrings.ExitNexus());
        exitItem.Click += (_, _) => ExitApplication();

        contextMenu.Items.Add(titleItem);
        contextMenu.Items.Add(new Forms.ToolStripSeparator());
        contextMenu.Items.Add(openItem);
        contextMenu.Items.Add(reloadItem);
        contextMenu.Items.Add(clearCacheItem);
        contextMenu.Items.Add(updateItem);
        contextMenu.Items.Add(new Forms.ToolStripSeparator());
        contextMenu.Items.Add(exitItem);
        ApplyTheme(NexusNativeTheme.Current);
        NexusNativeTheme.ThemeChanged += ApplyTheme;

        icon = LoadIcon();
        notifyIcon = new Forms.NotifyIcon
        {
            ContextMenuStrip = contextMenu,
            Icon = icon,
            Text = DesktopStrings.TrayRunningTooltip(),
            Visible = true,
        };
        notifyIcon.MouseClick += HandleMouseClick;
        notifyIcon.BalloonTipClicked += HandleBalloonTipClicked;
        notifyIcon.BalloonTipClosed += HandleBalloonTipClosed;
    }

    public void ApplyLocalization(DesktopLanguage language)
    {
        if (disposed)
        {
            return;
        }

        openItem.Text = DesktopStrings.TrayOpenNexus(language);
        reloadItem.Text = DesktopStrings.TrayReloadWindow(language);
        clearCacheItem.Text = DesktopStrings.TrayClearWebCache(language);
        updateItem.Text = DesktopStrings.CheckForUpdates(language);
        exitItem.Text = DesktopStrings.ExitNexus(language);
        notifyIcon.Text = DesktopStrings.TrayRunningTooltip(language);
    }

    /// <summary>以托盘气泡发出系统通知（Windows 10/11 显示为系统 toast）；点击时执行 onClick。</summary>
    public void ShowNotification(string title, string body, Action onClick)
    {
        if (disposed)
        {
            return;
        }
        balloonClicked = onClick;
        notifyIcon.ShowBalloonTip(5000, title, body, Forms.ToolTipIcon.None);
    }

    public void Dispose()
    {
        if (disposed)
        {
            return;
        }

        disposed = true;
        NexusNativeTheme.ThemeChanged -= ApplyTheme;
        notifyIcon.MouseClick -= HandleMouseClick;
        notifyIcon.BalloonTipClicked -= HandleBalloonTipClicked;
        notifyIcon.BalloonTipClosed -= HandleBalloonTipClosed;
        notifyIcon.Visible = false;
        notifyIcon.Dispose();
        contextMenu.Dispose();
        icon.Dispose();
    }

    private void ApplyTheme(NexusNativeThemePalette palette)
    {
        if (disposed)
        {
            return;
        }

        System.Windows.Media.Color overlay = palette.OverlayBrush.Color;
        Color background = Color.FromArgb(255, overlay.R, overlay.G, overlay.B);
        Color textStrong = BlendOver(palette.TextStrongBrush.Color, overlay);
        Color textDefault = BlendOver(palette.TextDefaultBrush.Color, overlay);
        Color border = BlendOver(palette.OverlayBorderBrush.Color, overlay);
        Color hover = BlendOver(palette.InteractiveHoverBrush.Color, overlay);
        Color separator = BlendOver(palette.DividerSubtleBrush.Color, overlay);

        contextMenu.BackColor = background;
        titleItem.ForeColor = textStrong;
        foreach (Forms.ToolStripItem item in contextMenu.Items)
        {
            if (item is Forms.ToolStripMenuItem menuItem)
            {
                menuItem.ForeColor = textDefault;
            }
        }
        menuRenderer.UpdateColors(border, hover, separator);
        contextMenu.Invalidate();
    }

    private static Color BlendOver(System.Windows.Media.Color foreground, System.Windows.Media.Color background)
    {
        double alpha = foreground.A / 255.0;
        byte r = (byte)Math.Round((foreground.R * alpha) + (background.R * (1 - alpha)));
        byte g = (byte)Math.Round((foreground.G * alpha) + (background.G * (1 - alpha)));
        byte b = (byte)Math.Round((foreground.B * alpha) + (background.B * (1 - alpha)));
        return Color.FromArgb(255, r, g, b);
    }

    private static Forms.ToolStripMenuItem MenuItem(string text) => new(text)
    {
        AutoSize = true,
        Margin = new Forms.Padding(2, 1, 2, 1),
        Padding = new Forms.Padding(10, 7, 34, 7),
    };

    private static Icon LoadIcon()
    {
        string processPath = Environment.ProcessPath ?? string.Empty;
        try
        {
            if (!string.IsNullOrWhiteSpace(processPath) && System.IO.File.Exists(processPath))
            {
                Icon? appIcon = Icon.ExtractAssociatedIcon(processPath);
                if (appIcon is not null)
                {
                    return appIcon;
                }
            }
        }
        catch
        {
        }

        return (Icon)SystemIcons.Application.Clone();
    }

    private void HandleMouseClick(object? sender, Forms.MouseEventArgs e)
    {
        if (e.Button == Forms.MouseButtons.Left)
        {
            RestoreWindow();
        }
    }

    private void HandleBalloonTipClicked(object? sender, EventArgs e)
    {
        Action? onClick = balloonClicked;
        balloonClicked = null;
        onClick?.Invoke();
    }

    private void HandleBalloonTipClosed(object? sender, EventArgs e)
    {
        balloonClicked = null;
    }

    private void RestoreWindow()
    {
        startupTimeline.Mark("tray.restore_requested");
        restoreWindow();
    }

    private void CheckForUpdates()
    {
        startupTimeline.Mark("tray.update_check_clicked");
        checkForUpdates();
    }

    private void ReloadWindow()
    {
        startupTimeline.Mark("tray.reload_requested");
        reloadWindow();
    }

    private void ClearWebCache()
    {
        startupTimeline.Mark("tray.clear_web_cache_requested");
        clearWebCache();
    }

    private void ExitApplication()
    {
        startupTimeline.Mark("tray.exit_requested");
        exitApplication();
    }

    private sealed class TrayMenuRenderer : Forms.ToolStripProfessionalRenderer
    {
        private Color borderColor = Color.FromArgb(222, 226, 236);
        private Color hoverColor = Color.FromArgb(235, 239, 255);
        private Color separatorColor = Color.FromArgb(229, 232, 240);

        public void UpdateColors(Color border, Color hover, Color separator)
        {
            borderColor = border;
            hoverColor = hover;
            separatorColor = separator;
        }

        protected override void OnRenderToolStripBorder(Forms.ToolStripRenderEventArgs e)
        {
            using Pen pen = new(borderColor);
            Rectangle bounds = new(0, 0, e.ToolStrip.Width - 1, e.ToolStrip.Height - 1);
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            using GraphicsPath path = RoundedRectangle(bounds, 10);
            e.Graphics.DrawPath(pen, path);
        }

        protected override void OnRenderMenuItemBackground(Forms.ToolStripItemRenderEventArgs e)
        {
            if (!e.Item.Selected || !e.Item.Enabled)
            {
                return;
            }

            Rectangle bounds = new(4, 1, e.Item.Width - 8, e.Item.Height - 2);
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            using SolidBrush brush = new(hoverColor);
            using GraphicsPath path = RoundedRectangle(bounds, 8);
            e.Graphics.FillPath(brush, path);
        }

        protected override void OnRenderSeparator(Forms.ToolStripSeparatorRenderEventArgs e)
        {
            using Pen pen = new(separatorColor);
            int y = e.Item.Height / 2;
            e.Graphics.DrawLine(pen, 8, y, e.Item.Width - 8, y);
        }

        private static GraphicsPath RoundedRectangle(Rectangle bounds, int radius)
        {
            int diameter = radius * 2;
            GraphicsPath path = new();
            path.AddArc(bounds.Left, bounds.Top, diameter, diameter, 180, 90);
            path.AddArc(bounds.Right - diameter, bounds.Top, diameter, diameter, 270, 90);
            path.AddArc(bounds.Right - diameter, bounds.Bottom - diameter, diameter, diameter, 0, 90);
            path.AddArc(bounds.Left, bounds.Bottom - diameter, diameter, diameter, 90, 90);
            path.CloseFigure();
            return path;
        }
    }
}
