using System.Drawing;
using System.Drawing.Imaging;
using System.Windows.Forms;
using System.IO;
using System.Runtime.InteropServices;

namespace CanvasFlow.Desktop;

internal static class ScreenCaptureService
{
    public static Screen CurrentScreen() => Screen.FromPoint(Cursor.Position);

    public static Screen? ResolveScreen(SavedScreenRegion region)
    {
        var screen = Screen.AllScreens.FirstOrDefault(item => item.DeviceName.Equals(region.DeviceName, StringComparison.OrdinalIgnoreCase));
        if (screen is null) return null;
        var bounds = screen.Bounds;
        return bounds.Left == region.MonitorLeft && bounds.Top == region.MonitorTop
            && bounds.Width == region.MonitorWidth && bounds.Height == region.MonitorHeight
            && (region.MonitorDpi == 0 || region.MonitorDpi == GetScreenDpi(screen))
            ? screen : null;
    }

    public static uint GetScreenDpi(Screen screen)
    {
        var point = new NativePoint(screen.Bounds.Left + screen.Bounds.Width / 2, screen.Bounds.Top + screen.Bounds.Height / 2);
        var monitor = MonitorFromPoint(point, 2);
        return monitor != IntPtr.Zero && GetDpiForMonitor(monitor, 0, out var dpiX, out _) == 0 ? dpiX : 96;
    }

    public static Bitmap CaptureScreen(Screen screen)
    {
        var bounds = screen.Bounds;
        var bitmap = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format32bppPArgb);
        using var graphics = Graphics.FromImage(bitmap);
        graphics.CopyFromScreen(bounds.Left, bounds.Top, 0, 0, bounds.Size, CopyPixelOperation.SourceCopy);
        return bitmap;
    }

    // 预览和截图共用物理像素坐标，含副屏负坐标及缩放校验。
    public static Rectangle RegionBounds(SavedScreenRegion region)
    {
        var screen = ResolveScreen(region) ?? throw new InvalidOperationException("屏幕或缩放已改变，请点击“截图”重新框选。");
        var bounds = screen.Bounds;
        var x = Math.Clamp((int)Math.Round(region.LeftRatio * bounds.Width), 0, bounds.Width - 1);
        var y = Math.Clamp((int)Math.Round(region.TopRatio * bounds.Height), 0, bounds.Height - 1);
        var width = Math.Clamp((int)Math.Round(region.WidthRatio * bounds.Width), 1, bounds.Width - x);
        var height = Math.Clamp((int)Math.Round(region.HeightRatio * bounds.Height), 1, bounds.Height - y);
        if (width < 24 || height < 24) throw new InvalidOperationException("区域过小，请点击“截图”重新框选。");
        return new Rectangle(bounds.Left + x, bounds.Top + y, width, height);
    }

    public static Bitmap CaptureRegion(SavedScreenRegion region)
    {
        var area = RegionBounds(region);
        var bitmap = new Bitmap(area.Width, area.Height, PixelFormat.Format32bppPArgb);
        try
        {
            using var graphics = Graphics.FromImage(bitmap);
            graphics.CopyFromScreen(area.Location, Point.Empty, area.Size, CopyPixelOperation.SourceCopy);
            return bitmap;
        }
        catch { bitmap.Dispose(); throw; }
    }

    public static void SavePng(Bitmap bitmap, string path)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var temporary = path + $".{Environment.ProcessId}.tmp";
        bitmap.Save(temporary, ImageFormat.Png);
        File.Move(temporary, path, true);
    }

    public static string ToDataUrl(string path) => "data:image/png;base64," + Convert.ToBase64String(File.ReadAllBytes(path));

    [StructLayout(LayoutKind.Sequential)]
    private readonly record struct NativePoint(int X, int Y);

    [DllImport("user32.dll")]
    private static extern IntPtr MonitorFromPoint(NativePoint point, uint flags);

    [DllImport("shcore.dll")]
    private static extern int GetDpiForMonitor(IntPtr monitor, int dpiType, out uint dpiX, out uint dpiY);
}
