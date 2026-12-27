using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using Microsoft.Win32;
using Brush = System.Windows.Media.Brush;
using Color = System.Windows.Media.Color;

namespace CanvasFlow.Desktop;

public partial class ScreenshotToolWindow : Window
{
    private readonly string _settingsPath;
    private readonly string _latestCapturePath;
    private readonly ScreenshotToolSettings _settings;
    private readonly List<string> _results = [];
    private readonly Window _outline;
    private ImagePreviewWindow? _viewer;
    private bool _shutdown, _capturing, _dark;

    public event Func<ScreenshotGenerationRequest, Task>? GenerationRequested;

    public ScreenshotToolWindow(string root)
    {
        InitializeComponent();
        _settingsPath = Path.Combine(root, "data", "screenshot-settings.json");
        _latestCapturePath = Path.Combine(root, "data", "screenshots", "latest.png");
        _settings = ScreenshotSettingsStore.Load(_settingsPath);
        TopmostToggle.IsChecked = Topmost = _settings.IsTopmost;
        if (_settings.WindowLeft is double x && _settings.WindowTop is double y &&
            double.IsFinite(x) && double.IsFinite(y)) { Left = x; Top = y; }

        _outline = new Window
        {
            WindowStyle = WindowStyle.None, ResizeMode = ResizeMode.NoResize,
            AllowsTransparency = true, Background = System.Windows.Media.Brushes.Transparent,
            ShowActivated = false, ShowInTaskbar = false, Topmost = true,
            IsHitTestVisible = false, Focusable = false, Width = 1, Height = 1,
            Content = new System.Windows.Controls.Border
            {
                BorderThickness = new Thickness(2), BorderBrush = (Brush)Resources["CaptureOutlineBrush"],
                SnapsToDevicePixels = true
            }
        };
        _outline.SourceInitialized += (_, _) =>
        {
            var handle = new WindowInteropHelper(_outline).Handle;
            const int exStyle = -20, transparent = 0x20, noActivate = 0x08000000, toolWindow = 0x80;
            SetWindowLong(handle, exStyle, GetWindowLong(handle, exStyle) | transparent | noActivate | toolWindow);
        };
        _outline.Closing += (_, e) => { if (!_shutdown) e.Cancel = true; };
        IsVisibleChanged += (_, _) => RefreshOutline();
        StateChanged += (_, _) => RefreshOutline();
        SourceInitialized += (_, _) => ApplyTheme(_dark);
        SystemEvents.DisplaySettingsChanged += DisplayChanged;
        Title = _settings.Region is null ? "截图工具 · 请先截图" : "截图工具";
    }

    private void DisplayChanged(object? sender, EventArgs e) => Dispatcher.InvokeAsync(RefreshOutline);

    private void RefreshOutline()
    {
        if (_shutdown) return;
        if (_capturing || !IsVisible || WindowState == WindowState.Minimized || _settings.Region is null)
        {
            if (_outline.IsVisible) _outline.Hide();
            return;
        }
        try
        {
            var area = ScreenCaptureService.RegionBounds(_settings.Region);
            if (!_outline.IsVisible) _outline.Show();
            // 物理像素定位，独立于工具条所在屏幕的 DPI，不抢焦点。
            if (!SetWindowPos(new WindowInteropHelper(_outline).Handle, new IntPtr(-1),
                area.Left, area.Top, area.Width, area.Height, 0x0010))
                throw new InvalidOperationException("无法显示区域边界，请重新截图。");
        }
        catch (Exception error)
        {
            _outline.Hide();
            Title = error.Message;
        }
    }

    public void ShowAndActivate()
    {
        if (_shutdown || _capturing) return;
        if (!IsVisible) Show();
        if (WindowState == WindowState.Minimized) WindowState = WindowState.Normal;
        var area = SystemParameters.WorkArea;
        if (!System.Windows.Forms.Screen.AllScreens.Any(screen =>
            screen.WorkingArea.IntersectsWith(new System.Drawing.Rectangle(
                (int)PointToScreen(new System.Windows.Point(0,0)).X, (int)PointToScreen(new System.Windows.Point(0,0)).Y, 48, 24))))
        {
            Left = area.Right - ActualWidth - 24;
            Top = area.Top + 60;
        }
        RefreshOutline();
        Activate();
    }

    public void ShutdownWindow()
    {
        _shutdown = true;
        SystemEvents.DisplaySettingsChanged -= DisplayChanged;
        SaveSettings();
        _outline.Close();
        Close();
    }

    public void SuspendForCanvasDialog() => Topmost = false;
    public void RestoreAfterCanvasDialog()
    {
        Topmost = _settings.IsTopmost;
        if (IsVisible && WindowState != WindowState.Minimized) Activate();
    }

    public void ApplyTheme(bool dark)
    {
        _dark = dark;
        void Set(string key, string color) => Resources[key] = new SolidColorBrush((Color)System.Windows.Media.ColorConverter.ConvertFromString(color));
        Set("WindowBackgroundBrush", dark ? "#1B1C1E" : "#F4F5F6");
        Set("ControlBackgroundBrush", dark ? "#17181A" : "#FFFFFF");
        Set("BorderBrush", dark ? "#34363A" : "#E0E2E5");
        Set("PrimaryButtonBrush", dark ? "#E1E2E5" : "#27292D");
        Set("PrimaryButtonTextBrush", dark ? "#17181A" : "#FFFFFF");
        Set("PrimaryTextBrush", dark ? "#F0F1F3" : "#202226");
        var handle = new WindowInteropHelper(this).Handle;
        int mode = dark ? 1 : 0;
        if (handle != IntPtr.Zero) DwmSetWindowAttribute(handle, 20, ref mode, sizeof(int));
    }

    private void TopmostToggle_Click(object sender, RoutedEventArgs e)
    {
        _settings.IsTopmost = Topmost = TopmostToggle.IsChecked == true;
        SaveSettings();
    }

    private async void CaptureButton_Click(object sender, RoutedEventArgs e) => await CaptureAsync(true);

    private async Task<string?> CaptureAsync(bool select)
    {
        if (_capturing || _shutdown) return null;
        _capturing = true;
        _viewer?.Close();
        Hide();
        try
        {
            // 等待桌面合成器移除工具条和边框后再取像。
            await Task.Delay(160);
            if (_shutdown) return null;
            var region = _settings.Region;
            if (select || region is null)
            {
                var screen = ScreenCaptureService.CurrentScreen();
                using var frozen = ScreenCaptureService.CaptureScreen(screen);
                var selector = new RegionSelectionWindow(screen, frozen);
                if (selector.ShowDialog() != true || selector.SelectedRegion is not { } selected) return null;
                region = selected;
                await Task.Delay(120);
                if (_shutdown) return null;
            }
            var data = await Task.Run(() =>
            {
                using var image = ScreenCaptureService.CaptureRegion(region);
                ScreenCaptureService.SavePng(image, _latestCapturePath);
                return select ? null : ScreenCaptureService.ToDataUrl(_latestCapturePath);
            });
            if (_shutdown) return null;
            _settings.Region = region;
            Title = select ? "截图工具 · 已设置区域" : "截图工具 · 正在发送";
            SaveSettings();
            return data;
        }
        catch (Exception error) { ShowError("截图失败：" + error.Message); return null; }
        finally
        {
            _capturing = false;
            if (!_shutdown) ShowAndActivate();
        }
    }

    private async void SendButton_Click(object sender, RoutedEventArgs e)
    {
        var send = GenerationRequested;
        if (send is null) { ShowError("画布尚未就绪"); return; }
        var data = await CaptureAsync(false);
        if (data is null || _shutdown) return;
        try { await send(new ScreenshotGenerationRequest($"capture-{Guid.NewGuid():N}", data)); }
        catch (Exception error) { ShowError("发送失败：" + error.Message); }
    }

    public void HandleTaskUpdate(ScreenshotTaskUpdate update)
    {
        if (_shutdown) return;
        if (update.Status == "done" && File.Exists(update.OutputPath))
        {
            _results.Add(update.OutputPath);
            Title = "截图工具 · 已完成";
            ResultButton.ToolTip = $"已有 {_results.Count} 张结果，按左右键切换，右键复制";
        }
        else if (update.Status == "failed" || update.Status == "done")
            ShowError(string.IsNullOrWhiteSpace(update.Error) ? "结果未保存，请检查任务队列" : update.Error);
        else if (update.Status == "cancelled") Title = "截图工具 · 已取消";
        else Title = $"截图工具 · 处理中 {Math.Clamp(update.Progress, 0, 100)}%";
    }

    private void ShowError(string message)
    {
        Title = "截图工具 · " + message;
        SendButton.ToolTip = message;
    }

    private void ResultButton_Click(object sender, RoutedEventArgs e)
    {
        _results.RemoveAll(path => !File.Exists(path));
        if (_results.Count == 0) { Title = "截图工具 · 暂无结果"; return; }
        try
        {
            _viewer?.Close();
            _viewer = new ImagePreviewWindow(_results[^1], _dark, _results.ToArray()) { Owner = this };
            _viewer.Closed += (_, _) => _viewer = null;
            _viewer.Show();
        }
        catch (Exception error) { ShowError("无法查看结果：" + error.Message); }
    }

    private void Window_Closing(object? sender, CancelEventArgs e)
    {
        if (_shutdown) return;
        e.Cancel = true;
        SaveSettings();
        _viewer?.Close();
        Hide();
    }

    private void SaveSettings()
    {
        if (WindowState == WindowState.Normal && double.IsFinite(Left) && double.IsFinite(Top))
        {
            _settings.WindowLeft = Left;
            _settings.WindowTop = Top;
        }
        try { ScreenshotSettingsStore.Save(_settingsPath, _settings); }
        catch (Exception error) { ShowError("区域保存失败：" + error.Message); }
    }

    [DllImport("user32.dll")] private static extern int GetWindowLong(IntPtr hwnd, int index);
    [DllImport("user32.dll")] private static extern int SetWindowLong(IntPtr hwnd, int index, int value);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int width, int height, int flags);
    [DllImport("dwmapi.dll")] private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);
}
