using System.Text.Json;
using System.Text.Json.Serialization;
using System.IO;

namespace CanvasFlow.Desktop;

internal sealed class ScreenshotToolSettings
{
    public int Version { get; set; } = 1;
    public double? WindowLeft { get; set; }
    public double? WindowTop { get; set; }
    public bool IsTopmost { get; set; } = true;
    public SavedScreenRegion? Region { get; set; }
}

public sealed class SavedScreenRegion
{
    public string DeviceName { get; set; } = "";
    public int MonitorLeft { get; set; }
    public int MonitorTop { get; set; }
    public int MonitorWidth { get; set; }
    public int MonitorHeight { get; set; }
    public uint MonitorDpi { get; set; } = 96;
    public double LeftRatio { get; set; }
    public double TopRatio { get; set; }
    public double WidthRatio { get; set; }
    public double HeightRatio { get; set; }
}

public sealed record ScreenshotGenerationRequest(string RequestId, string ImageDataUrl);

public sealed record ScreenshotTaskUpdate(
    string RequestId,
    string TaskId,
    string Status,
    int Progress,
    string OutputPath,
    string Error);

internal static class ScreenshotSettingsStore
{
    private static readonly JsonSerializerOptions Options = new()
    {
        WriteIndented = true,
        PropertyNameCaseInsensitive = true,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
    };

    public static ScreenshotToolSettings Load(string path)
    {
        try
        {
            if (!File.Exists(path)) return new ScreenshotToolSettings();
            return JsonSerializer.Deserialize<ScreenshotToolSettings>(File.ReadAllText(path), Options) ?? new ScreenshotToolSettings();
        }
        catch
        {
            return new ScreenshotToolSettings();
        }
    }

    public static void Save(string path, ScreenshotToolSettings settings)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var temporary = path + $".{Environment.ProcessId}.{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}.tmp";
        File.WriteAllText(temporary, JsonSerializer.Serialize(settings, Options));
        File.Move(temporary, path, true);
    }
}
