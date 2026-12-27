using System.IO;
using System.Windows;
using System.Windows.Input;
using System.Windows.Media.Imaging;
using WpfPoint = System.Windows.Point;
using WpfMouseEventArgs = System.Windows.Input.MouseEventArgs;
using WpfKeyEventArgs = System.Windows.Input.KeyEventArgs;

namespace CanvasFlow.Desktop;

public partial class ImagePreviewWindow : Window
{
    private WpfPoint _dragStart;
    private WpfPoint _translateStart;
    private bool _dragging;

    private readonly string[]? _history;
    private int _index;

    public ImagePreviewWindow(string path, bool dark, string[]? history = null)
    {
        InitializeComponent();
        Background = Brush(dark ? "#111214" : "#ECEDEF");
        Viewport.Background = Brush(dark ? "#0B0C0E" : "#F7F7F8");
        PreviewImage.Source = LoadBitmap(path);
        Title = $"图片预览 · {Path.GetFileName(path)}";
        if (history is not { Length: > 0 }) return;
        _history = history;
        _index = history.Length - 1;
        Title = $"截图结果 {_index + 1}/{history.Length} · ← → 切换";
        var copy = new System.Windows.Controls.MenuItem { Header = "复制图片" };
        copy.Click += (_, _) =>
        {
            try { System.Windows.Clipboard.SetImage((BitmapSource)PreviewImage.Source); }
            catch { Title = "复制失败，请稍后重试"; }
        };
        Viewport.ContextMenu = new System.Windows.Controls.ContextMenu { Items = { copy } };
    }

    private void Viewport_MouseWheel(object sender, MouseWheelEventArgs e)
    {
        var next = Math.Clamp(ImageScale.ScaleX * (e.Delta > 0 ? 1.16 : 1 / 1.16), 0.25, 8);
        ImageScale.ScaleX = ImageScale.ScaleY = next;
        if (next <= 1) { ImageTranslate.X = 0; ImageTranslate.Y = 0; }
    }

    private void Viewport_MouseLeftButtonDown(object sender, MouseButtonEventArgs e)
    {
        if (e.ClickCount == 2) { ResetView(); return; }
        _dragging = true;
        _dragStart = e.GetPosition(this);
        _translateStart = new WpfPoint(ImageTranslate.X, ImageTranslate.Y);
        Viewport.CaptureMouse();
        Cursor = System.Windows.Input.Cursors.Hand;
    }

    private void Viewport_MouseMove(object sender, WpfMouseEventArgs e)
    {
        if (!_dragging || e.LeftButton != MouseButtonState.Pressed) return;
        var point = e.GetPosition(this);
        ImageTranslate.X = _translateStart.X + point.X - _dragStart.X;
        ImageTranslate.Y = _translateStart.Y + point.Y - _dragStart.Y;
    }

    private void Viewport_MouseLeftButtonUp(object sender, MouseButtonEventArgs e)
    {
        _dragging = false;
        Viewport.ReleaseMouseCapture();
        Cursor = System.Windows.Input.Cursors.Arrow;
    }

    private void Window_KeyDown(object sender, WpfKeyEventArgs e)
    {
        if (e.Key == Key.Escape) Close();
        if (_history is null || e.Key is not (Key.Left or Key.Right)) return;
        _index = (_index + (e.Key == Key.Right ? 1 : -1) + _history.Length) % _history.Length;
        try
        {
            PreviewImage.Source = LoadBitmap(_history[_index]);
            Title = $"截图结果 {_index + 1}/{_history.Length} · ← → 切换";
            ResetView();
        }
        catch { Title = "图片无法读取，请切换其他结果"; }
    }

    private void ResetView()
    {
        ImageScale.ScaleX = ImageScale.ScaleY = 1;
        ImageTranslate.X = ImageTranslate.Y = 0;
    }

    private static BitmapImage LoadBitmap(string path)
    {
        using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        var image = new BitmapImage();
        image.BeginInit();
        image.CacheOption = BitmapCacheOption.OnLoad;
        image.StreamSource = stream;
        image.EndInit();
        image.Freeze();
        return image;
    }

    private static System.Windows.Media.Brush Brush(string value) => new System.Windows.Media.SolidColorBrush((System.Windows.Media.Color)System.Windows.Media.ColorConverter.ConvertFromString(value));
}
