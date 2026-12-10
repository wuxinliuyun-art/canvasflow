using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Windows;
using System.Windows.Interop;
using Microsoft.Web.WebView2.Core;

namespace CanvasFlow.Desktop;

public partial class MainWindow : Window
{
    private const int DwmUseImmersiveDarkMode = 20;
    private const int DwmCaptionColor = 35;
    private const int DwmTextColor = 36;
    // COLORREF is stored as 0x00BBGGRR. Keep the native title bar distinct from the canvas.
    private const int DarkCaptionColor = 0x00151312;  // RGB #121315
    private const int LightCaptionColor = 0x00EEEBE9; // RGB #E9EBEE
    private const int LightTextColor = 0x00FFFFFF;
    private const int DarkTextColor = 0x00262220;
    private const string CanvasUrl = "https://canvasflow.local/index.html";
    private readonly CancellationTokenSource _shutdown = new();
    private DesktopApi? _desktopApi;
    private WebUpdateManager? _webUpdateManager;
    private DesktopBridge? _desktopBridge;
    private BrowserTaskBridge? _browserTaskBridge;
    private readonly Dictionary<string, TaskCompletionSource<string>> _portfolioDrawing = new();
    private PortfolioWindow? _portfolioWindow;
    private ScreenshotToolWindow? _screenshotToolWindow;
    private CoreWebView2Environment? _webViewEnvironment;
    private string? _root;
    private string? _contentRoot;
    private bool _shutdownComplete;
    private bool _saveRequestStarted;
    private bool _canvasReady;
    private bool _darkTheme = true;
    private TaskCompletionSource<(bool Ok, string Error)>? _pageSaveCompletion;
    private readonly object _logLock = new();
    private readonly object _assetLock = new();
    private readonly Dictionary<string, AssetRecord> _assets = new(StringComparer.OrdinalIgnoreCase);

    private sealed class AssetRecord
    {
        public string Id { get; set; } = "";
        public string FileName { get; set; } = "";
        public string Mime { get; set; } = "image/png";
        public string RelativePath { get; set; } = "";
        public string? ExportPath { get; set; }
        public long Size { get; set; }
    }

    private sealed record CommandResult(int ExitCode, string Output);

    private const string DesktopBridgeScript = """
      (() => {
        if (window.canvasflowDesktop || !window.chrome?.webview) return;
        let sequence = 0;
        const pending = new Map();
        const saveHandlers = [];
        const invoke = (type, payload = {}, timeoutMs = 15000) => new Promise((resolve, reject) => {
          const requestId = `wpf_${Date.now()}_${++sequence}`;
          const timer = setTimeout(() => {
            pending.delete(requestId);
            reject(new Error("CanvasFlow desktop request timed out"));
          }, timeoutMs);
          pending.set(requestId, { resolve, reject, timer });
          window.chrome.webview.postMessage({ type, requestId, ...payload });
        });
        window.chrome.webview.addEventListener("message", event => {
          const message = event.data || {};
          if (message.type === "desktop-rpc-result") {
            const request = pending.get(message.requestId);
            if (!request) return;
            clearTimeout(request.timer);
            pending.delete(message.requestId);
            if (message.ok === false) request.reject(new Error(message.error || "Desktop request failed"));
            else request.resolve(message.result || {});
          } else if (message.type === "desktop-save-request") {
            for (const callback of saveHandlers) callback(message);
          }
        });
        window.canvasflowDesktop = {
          isDesktop: true,
          getApiKey: () => invoke("desktop:get-api-key"),
          saveApiKey: (apiKey, apiType) => invoke("desktop:save-api-key", { apiKey: String(apiKey || ""), apiType: String(apiType || "apimart") }),
          storeImage: (dataUrl, fileName, mime, category = "originals", projectName = "") => invoke("desktop:store-image", { dataUrl, fileName, mime, category, projectName }, 60000),
          clearOriginalCache: ids => invoke("desktop:clear-original-cache", { ids }, 60000),
          readAsset: assetId => invoke("desktop:read-asset", { assetId }, 60000),
          openFileLocation: filePath => invoke("desktop:open-file-location", { filePath: String(filePath || "") }),
          openAssetLocation: assetId => invoke("desktop:open-asset-location", { assetId: String(assetId || "") }),
          chooseOutputFolder: currentPath => invoke("desktop:choose-output-folder", { currentPath: String(currentPath || "") }),
          chooseProjectFolder: currentPath => invoke("desktop:choose-output-folder", { currentPath: String(currentPath || ""), purpose: "project" }),
          chooseLibraryFile: currentPath => invoke("desktop:choose-library-file", { currentPath: String(currentPath || "") }, 60000),
          chooseImageFile: currentPath => invoke("desktop:choose-image-file", { currentPath: String(currentPath || "") }, 60000),
          openOutputFolder: folderPath => invoke("desktop:open-output-folder", { folderPath: String(folderPath || "") }),
          copyImage: (filePath, dataUrl = "") => invoke("desktop:copy-image", { filePath: String(filePath || ""), dataUrl: String(dataUrl || "") }, 60000),
          saveImageAs: (sourcePath, dataUrl = "", suggestedName = "") => invoke("desktop:save-image-as", { sourcePath: String(sourcePath || ""), dataUrl: String(dataUrl || ""), suggestedName: String(suggestedName || "") }, 300000),
          openPortfolioWindow: () => invoke("desktop:open-portfolio-window"),
          openScreenshotWindow: () => invoke("desktop:open-screenshot-window"),
          applyWebUpdate: () => invoke("desktop:apply-web-update", {}, 600000),
          webReady: () => window.chrome.webview.postMessage({ type: "desktop:web-ready" }),
          apiRequest: (path, options = {}) => invoke("desktop:api", {
            path: String(path || ""),
            method: String(options.method || "GET"),
            body: typeof options.body === "string" ? options.body : "",
            apiKey: String(options.apiKey || "")
          }, 600000),
          onSaveRequest: callback => { if (typeof callback === "function") saveHandlers.push(callback); },
          completeSave: result => window.chrome.webview.postMessage({ type: "desktop:save-complete", ...(result || {}) }),
          getPsPath: () => invoke("desktop:get-ps-path"),
          savePsPath: path => invoke("desktop:save-ps-path", { path: String(path || "") }),
          choosePsExe: () => invoke("desktop:choose-ps-exe", {}, 60000),
          chooseVideoFile: () => invoke("desktop:choose-video-file", {}, 60000),
          launchInPs: (filePath, fileName, assetId) => invoke("desktop:open-in-ps", { filePath: String(filePath || ""), fileName: String(fileName || ""), assetId: String(assetId || "") }, 60000),
          chooseComfyFolder: currentPath => invoke("desktop:choose-comfy-folder", { currentPath: String(currentPath || "") }, 60000),
          launchComfy: launchPath => invoke("desktop:launch-comfy", { launchPath: String(launchPath || "") }, 60000),
          getMcpStatus: () => invoke("desktop:mcp-status", {}, 30000),
          saveMcpSettings: apiSite => invoke("desktop:mcp-settings-save", { apiSite: String(apiSite || "apimart") }),
          installMcp: () => invoke("desktop:mcp-install", {}, 120000),
          uninstallMcp: () => invoke("desktop:mcp-uninstall", {}, 60000),
        };
      })();
      """;

    public MainWindow()
    {
        InitializeComponent();
        Loaded += MainWindow_Loaded;
        Closing += MainWindow_Closing;
        Closed += (_, _) => System.Windows.Application.Current.Shutdown();
    }

    protected override void OnSourceInitialized(EventArgs e)
    {
        base.OnSourceInitialized(e);
        ApplyTitleBarColors(true);
        ClampWindowToWorkArea();
    }

    // 固定默认尺寸 1440×900 在 1080p+125% 这类缩放屏上高于工作区（约 820 DIP），
    // WindowStartupLocation=CenterScreen 会算出负 Top，把标题栏连同关闭按钮顶出屏幕外
    // （2026-11-23 用户实测 2.8.1/Win11 24H2/125%：只能 Alt+F4）。启动时按工作区钳制尺寸，
    // 让 CenterScreen 用钳制后的尺寸计算；Loaded 后再兜底钳制一次位置。
    private void ClampWindowToWorkArea()
    {
        try
        {
            var work = SystemParameters.WorkArea; // DIPs，主显示器工作区
            if (work.Height <= 0 || work.Width <= 0) return;
            if (MinHeight > work.Height) MinHeight = work.Height;
            if (MinWidth > work.Width) MinWidth = work.Width;
            if (Height > work.Height) Height = work.Height;
            if (Width > work.Width) Width = work.Width;
        }
        catch
        {
            // 工作区读取失败按默认尺寸启动
        }
    }

    private void EnsureWindowOnScreen()
    {
        try
        {
            var work = SystemParameters.WorkArea;
            if (work.Height <= 0 || work.Width <= 0) return;
            if (ActualHeight > work.Height) { MinHeight = Math.Min(MinHeight, work.Height); Height = work.Height; }
            if (ActualWidth > work.Width) { MinWidth = Math.Min(MinWidth, work.Width); Width = work.Width; }
            if (Top < work.Top) Top = work.Top;
            if (Top + ActualHeight > work.Bottom) Top = Math.Max(work.Top, work.Bottom - ActualHeight);
            if (Left < work.Left) Left = work.Left;
            if (Left + ActualWidth > work.Right) Left = Math.Max(work.Left, work.Right - ActualWidth);
        }
        catch
        {
            // 位置钳制失败不影响启动
        }
    }

    private void ApplyTitleBarColors(bool dark)
    {
        var handle = new WindowInteropHelper(this).Handle;
        if (handle == IntPtr.Zero) return;
        var darkMode = dark ? 1 : 0;
        var captionColor = dark ? DarkCaptionColor : LightCaptionColor;
        var textColor = dark ? LightTextColor : DarkTextColor;
        DwmSetWindowAttribute(handle, DwmUseImmersiveDarkMode, ref darkMode, sizeof(int));
        DwmSetWindowAttribute(handle, DwmCaptionColor, ref captionColor, sizeof(int));
        DwmSetWindowAttribute(handle, DwmTextColor, ref textColor, sizeof(int));
    }

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr windowHandle, int attribute, ref int value, int valueSize);

    private void CanvasView_PreviewKeyDown(object sender, System.Windows.Input.KeyEventArgs e)
    {
        if (e.Key != System.Windows.Input.Key.V
            || (System.Windows.Input.Keyboard.Modifiers & System.Windows.Input.ModifierKeys.Control) == 0) return;
        if (!TryPostNativeClipboardContent()) return;
        e.Handled = true;
    }

    private bool TryPostNativeClipboardContent()
    {
        try
        {
            object? message = null;
            if (System.Windows.Clipboard.ContainsImage())
            {
                var pngBytes = ReadClipboardPngBytes();
                if (pngBytes is not null)
                {
                    message = new { type = "desktop:paste", kind = "image", dataUrl = $"data:image/png;base64,{Convert.ToBase64String(pngBytes)}", mime = "image/png" };
                }
            }
            else if (System.Windows.Clipboard.ContainsText())
            {
                var text = System.Windows.Clipboard.GetText();
                if (!string.IsNullOrEmpty(text)) message = new { type = "desktop:paste", kind = "text", text };
            }
            if (message is null || CanvasView.CoreWebView2 is null) return false;
            CanvasView.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(message));
            Log("[剪贴板] 已将 Windows 剪贴板内容交给画板。", false);
            return true;
        }
        catch (Exception error)
        {
            Log($"[剪贴板] 读取失败。可能原因：剪贴板正被其他程序占用。建议：重新复制后再粘贴。详细信息：{error.Message}", true);
            return false;
        }
    }

    private static byte[]? ReadClipboardPngBytes()
    {
        // Applications such as browsers usually expose a real PNG stream. Keep it unchanged when available.
        var dataObject = System.Windows.Clipboard.GetDataObject();
        if (dataObject?.GetDataPresent("PNG", false) == true)
        {
            var pngData = dataObject.GetData("PNG", false);
            if (pngData is MemoryStream memory)
            {
                memory.Position = 0;
                return memory.ToArray();
            }
            if (pngData is byte[] bytes && bytes.Length > 0) return bytes;
        }

        var bitmap = System.Windows.Clipboard.GetImage();
        if (bitmap is null) return null;
        // Snipaste commonly supplies DIB/DIBV5. WPF can interpret its alpha channel as fully transparent;
        // converting to BGR32 preserves the visible RGB pixels and deliberately removes that invalid alpha.
        var opaque = bitmap.Format == System.Windows.Media.PixelFormats.Bgr32
            ? bitmap
            : new System.Windows.Media.Imaging.FormatConvertedBitmap(bitmap, System.Windows.Media.PixelFormats.Bgr32, null, 0);
        var encoder = new System.Windows.Media.Imaging.PngBitmapEncoder();
        encoder.Frames.Add(System.Windows.Media.Imaging.BitmapFrame.Create(opaque));
        using var stream = new MemoryStream();
        encoder.Save(stream);
        return stream.ToArray();
    }

    private async void MainWindow_Loaded(object sender, RoutedEventArgs e)
    {
        EnsureWindowOnScreen();
        var startupTimer = Stopwatch.StartNew();
        try
        {
            var paths = FindApplicationPaths();
            _root = paths.DataRoot;
            foreach (var name in new[] { "data", "download", "export" }) Directory.CreateDirectory(Path.Combine(_root, name));
            Directory.CreateDirectory(Path.Combine(_root, "download", "images")); // canvasflow-data.local 虚拟主机映射的目标目录必须先存在，否则启动抛 0x80070003
            var hostVersion = typeof(MainWindow).Assembly.GetName().Version?.ToString(3) ?? "0.0.0";
            _webUpdateManager = new WebUpdateManager(_root, paths.ContentRoot, hostVersion, Log);
            _contentRoot = _webUpdateManager.ResolveContentRoot();
            // 旧界面包无作品集入口时使用完整宿主随包界面，不修改更新指针。
            if (!File.Exists(Path.Combine(_contentRoot, "portfolio", "index.html"))) _contentRoot = paths.ContentRoot;
            _desktopApi = new DesktopApi(_root, Log, () => ReadApiKey("apimart"), _webUpdateManager, () => ReadApiKey("agtoken"), () => _contentRoot ?? "", () => Dispatcher.BeginInvoke(() =>
            {
                if (WindowState == WindowState.Minimized) WindowState = WindowState.Normal;
                Show();
                Activate();
            }), slot => ReadApiKey(slot), RegisterGeneratedExport);
            // CEP 面板桥：画布开着时，Photoshop 面板经 localhost 桥复用画布的 API 与已保存的 key
            _desktopBridge = new DesktopBridge(_desktopApi, Log, (name, dataUrl) => PostPsReturnImage(name, dataUrl));
            try { _desktopBridge.Start(); }
            catch (Exception bridgeError)
            {
                Log($"[桥接] CEP 面板桥启动失败，面板将走直连模式。详细信息：{bridgeError.Message}", true);
                _desktopBridge = null;
            }
            _browserTaskBridge = new BrowserTaskBridge(_desktopApi, Log);
            try { _browserTaskBridge.Start(); }
            catch (Exception error) { Log($"[浏览器桥] 启动失败：{error.Message}", true); _browserTaskBridge.Dispose(); _browserTaskBridge = null; }
            var assetsTask = Task.Run(LoadAssets, _shutdown.Token);
            Log("[启动] 已找到项目目录。", false);
            await InitializeWebViewAsync(_shutdown.Token);
            Log($"[启动性能] WebView2 环境初始化完成：{startupTimer.ElapsedMilliseconds}ms", false);
            await assetsTask;
            Log($"[启动性能] 素材索引读取完成：{startupTimer.ElapsedMilliseconds}ms", false);
            NavigateCanvas();
        }
        catch (OperationCanceledException) when (_shutdown.IsCancellationRequested) { }
        catch (Exception ex) { ShowFailure(ex); }
    }

    private static (string DataRoot, string ContentRoot) FindApplicationPaths()
    {
        var candidates = new[]
        {
            AppContext.BaseDirectory,
            Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..")),
            Environment.CurrentDirectory
        };
        foreach (var candidate in candidates.Distinct(StringComparer.OrdinalIgnoreCase))
        {
            if (!File.Exists(Path.Combine(candidate, "index.html")) || !File.Exists(Path.Combine(candidate, "app.js")) || !File.Exists(Path.Combine(candidate, "styles.css"))) continue;
            var contentRoot = Path.GetFullPath(candidate);
            var dataRoot = string.Equals(Path.GetFileName(contentRoot.TrimEnd(Path.DirectorySeparatorChar)), "app", StringComparison.OrdinalIgnoreCase)
                ? Directory.GetParent(contentRoot)?.FullName ?? contentRoot
                : contentRoot;
            return (dataRoot, contentRoot);
        }
        throw new DirectoryNotFoundException("没有找到CanvasFlow界面文件。可能原因：程序文件不完整。建议办法：重新解压或安装完整版本。");
    }

    private async Task InitializeWebViewAsync(CancellationToken cancellationToken)
    {
        StatusText.Text = "正在加载画布…";
        try
        {
            _webViewEnvironment = await CoreWebView2Environment.CreateAsync(userDataFolder: Path.Combine(_root!, "data", "webview2"));
            await CanvasView.EnsureCoreWebView2Async(_webViewEnvironment);
            CanvasView.PreviewKeyDown += CanvasView_PreviewKeyDown;
            CanvasView.CoreWebView2.SetVirtualHostNameToFolderMapping("canvasflow.local", _contentRoot!, CoreWebView2HostResourceAccessKind.DenyCors);
            // index.html 永远不缓存：虚拟主机映射不带 Cache-Control，会被 WebView2 启发式缓存吞掉更新
            CanvasView.CoreWebView2.AddWebResourceRequestedFilter("https://canvasflow.local/index.html*", CoreWebView2WebResourceContext.Document);
            // 参考视频本地预览：按查询参数里的完整路径流式读文件（带 Range，支持拖动进度），重启后依然可用
            CanvasView.CoreWebView2.AddWebResourceRequestedFilter("https://canvasflow-refvideos.local/*", CoreWebView2WebResourceContext.Media);
            CanvasView.CoreWebView2.WebResourceRequested += (_, args) =>
            {
                if (args.Request.Uri.StartsWith("https://canvasflow-refvideos.local/", StringComparison.OrdinalIgnoreCase))
                {
                    try { args.Response = ServeRefVideo(args); }
                    catch (Exception refVideoError)
                    {
                        Log($"[视频引用] 本地预览读取失败：{refVideoError.Message}", false);
                        args.Response = _webViewEnvironment?.CreateWebResourceResponse(new MemoryStream(), 404, "Not Found", "Content-Type: text/plain");
                    }
                    return;
                }
                if (!args.Request.Uri.StartsWith(CanvasUrl, StringComparison.OrdinalIgnoreCase)) return;
                var indexPath = Path.Combine(_contentRoot ?? AppContext.BaseDirectory, "index.html");
                if (!File.Exists(indexPath)) return;
                var stream = File.Open(indexPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
                args.Response = _webViewEnvironment?.CreateWebResourceResponse(stream, 200, "OK", "Content-Type: text/html; charset=utf-8\nCache-Control: no-cache");
            };
            // canvasflow-videos.local 提供 AI 视频成片（download\videos）；映射目标必须先建目录，否则启动抛 0x80070003
            Directory.CreateDirectory(Path.Combine(_root!, "download", "videos"));
            CanvasView.CoreWebView2.SetVirtualHostNameToFolderMapping("canvasflow-data.local", Path.Combine(_root!, "download", "images"), CoreWebView2HostResourceAccessKind.Allow);
            CanvasView.CoreWebView2.SetVirtualHostNameToFolderMapping("canvasflow-videos.local", Path.Combine(_root!, "download", "videos"), CoreWebView2HostResourceAccessKind.Allow);
            CanvasView.CoreWebView2.Settings.IsPasswordAutosaveEnabled = false;
            CanvasView.CoreWebView2.Settings.IsGeneralAutofillEnabled = false;
            CanvasView.CoreWebView2.Settings.IsStatusBarEnabled = false;
            CanvasView.CoreWebView2.NewWindowRequested += (_, args) =>
            {
                args.Handled = true;
                OpenExternalUrl(args.Uri);
            };
            CanvasView.CoreWebView2.NavigationStarting += (_, args) =>
            {
                if (IsCanvasUrl(args.Uri)) return;
                args.Cancel = true;
                OpenExternalUrl(args.Uri);
            };
            await CanvasView.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(DesktopBridgeScript);
            CanvasView.CoreWebView2.WebMessageReceived += async (_, e) =>
            {
                try
                {
                    using var message = System.Text.Json.JsonDocument.Parse(e.WebMessageAsJson);
                    var root = message.RootElement;
                    if (!root.TryGetProperty("type", out var type)) return;
                    if (type.GetString() == "portfolio:generate-result") {
                        var id=root.GetProperty("requestId").GetString() ?? "";
                        if(_portfolioDrawing.Remove(id,out var pending)) {
                            if(root.TryGetProperty("error",out var error))pending.TrySetException(new IOException(error.GetString()));
                            else pending.TrySetResult(root.GetProperty("result").GetString() ?? "{}");
                        }
                        return;
                    }
                    if (type.GetString() == "theme-change" && root.TryGetProperty("theme", out var theme))
                    {
                        var dark = theme.GetString() == "dark";
                        _darkTheme = dark;
                        Dispatcher.Invoke(() =>
                        {
                            ApplyTitleBarColors(dark);
                            _screenshotToolWindow?.ApplyTheme(dark);
                            if (_portfolioWindow is not null) _ = _portfolioWindow.ApplyThemeAsync(dark);
                        });
                        Log($"[主题] 标题栏已切换为{(dark ? "深色" : "浅色")}模式。", false);
                    }
                    else if (type.GetString() == "pick-image-folder")
                    {
                        await PickImageFolderAsync();
                    }
                    else if (type.GetString() == "desktop:store-image")
                    {
                        try { PostRpcResult(root, await StoreImageAsync(root)); }
                        catch (Exception storeError) { PostRpcResult(root, error: storeError.Message); }
                    }
                    else if (type.GetString() == "desktop:read-asset")
                    {
                        try { PostRpcResult(root, await ReadAssetAsync(root)); }
                        catch (Exception readError) { PostRpcResult(root, error: readError.Message); }
                    }
                    else if (type.GetString() == "desktop:clear-original-cache")
                    {
                        try { PostRpcResult(root, await Task.Run(() => ClearOriginalCache(root))); }
                        catch (Exception cacheError) { PostRpcResult(root, error: cacheError.Message); }
                    }
                    else if (type.GetString() == "desktop:open-file-location")
                    {
                        try { PostRpcResult(root, OpenFileLocation(root)); }
                        catch (Exception openError) { PostRpcResult(root, error: openError.Message); }
                    }
                    else if (type.GetString() == "desktop:open-asset-location")
                    {
                        try { PostRpcResult(root, OpenAssetLocation(root)); }
                        catch (Exception openError) { PostRpcResult(root, error: openError.Message); }
                    }
                    else if (type.GetString() == "desktop:choose-output-folder")
                    {
                        try { PostRpcResult(root, ChooseOutputFolder(root)); }
                        catch (Exception chooseError) { PostRpcResult(root, error: chooseError.Message); }
                    }
                    else if (type.GetString() == "desktop:choose-library-file")
                    {
                        try { PostRpcResult(root, await ChooseLibraryFileAsync(root)); }
                        catch (Exception chooseError) { PostRpcResult(root, error: chooseError.Message); }
                    }
                    else if (type.GetString() == "desktop:choose-image-file")
                    {
                        try { PostRpcResult(root, await ChooseImageFileAsync(root)); }
                        catch (Exception chooseError) { PostRpcResult(root, error: chooseError.Message); }
                    }
                    else if (type.GetString() == "desktop:open-output-folder")
                    {
                        try { PostRpcResult(root, OpenOutputFolder(root)); }
                        catch (Exception openError) { PostRpcResult(root, error: openError.Message); }
                    }
                    else if (type.GetString() == "desktop:mcp-status")
                    {
                        try { PostRpcResult(root, await GetMcpStatusAsync()); }
                        catch (Exception statusError) { PostRpcResult(root, error: statusError.Message); }
                    }
                    else if (type.GetString() == "desktop:mcp-settings-save")
                    {
                        try { PostRpcResult(root, SaveMcpSettings(root)); }
                        catch (Exception settingsError) { PostRpcResult(root, error: settingsError.Message); }
                    }
                    else if (type.GetString() == "desktop:mcp-install")
                    {
                        try { PostRpcResult(root, await InstallMcpAsync()); }
                        catch (Exception installError) { PostRpcResult(root, error: installError.Message); }
                    }
                    else if (type.GetString() == "desktop:mcp-uninstall")
                    {
                        try { PostRpcResult(root, await UninstallMcpAsync()); }
                        catch (Exception uninstallError) { PostRpcResult(root, error: uninstallError.Message); }
                    }
                    else if (type.GetString() == "desktop:copy-image")
                    {
                        try { PostRpcResult(root, CopyImageToClipboard(root)); }
                        catch (Exception copyError) { PostRpcResult(root, error: copyError.Message); }
                    }
                    else if (type.GetString() == "desktop:save-image-as")
                    {
                        try { PostRpcResult(root, await SaveImageAsAsync(root)); }
                        catch (Exception saveAsError) { PostRpcResult(root, error: saveAsError.Message); }
                    }
                    else if (type.GetString() == "desktop:get-ps-path")
                    {
                        PostRpcResult(root, new { path = ReadPsPath() });
                    }
                    else if (type.GetString() == "desktop:save-ps-path")
                    {
                        var psPath = root.TryGetProperty("path", out var psElement) ? psElement.GetString() ?? "" : "";
                        try
                        {
                            Directory.CreateDirectory(Path.Combine(_root!, "data"));
                            File.WriteAllText(PsPathFilePath, psPath.Trim(), Encoding.UTF8);
                            Log($"[PS互传] 已保存 Photoshop 路径：{psPath.Trim()}", false);
                            PostRpcResult(root, new { saved = true });
                        }
                        catch (Exception psSaveError) { PostRpcResult(root, error: psSaveError.Message); }
                    }
                    else if (type.GetString() == "desktop:choose-ps-exe")
                    {
                        try { PostRpcResult(root, ChoosePsExe()); }
                        catch (Exception psChooseError) { PostRpcResult(root, error: psChooseError.Message); }
                    }
                    else if (type.GetString() == "desktop:choose-video-file")
                    {
                        // 视频引用节点选文件：只返回绝对路径与大小，不读内容不落盘（文件原地不动）
                        try { PostRpcResult(root, ChooseVideoFile()); }
                        catch (Exception videoChooseError) { PostRpcResult(root, error: videoChooseError.Message); }
                    }
                    else if (type.GetString() == "desktop:open-in-ps")
                    {
                        try { PostRpcResult(root, OpenInPhotoshop(root)); }
                        catch (Exception psOpenError) { PostRpcResult(root, error: psOpenError.Message); }
                    }
                    else if (type.GetString() == "desktop:choose-comfy-folder")
                    {
                        try { PostRpcResult(root, ChooseComfyFolder(root)); }
                        catch (Exception comfyChooseError) { PostRpcResult(root, error: comfyChooseError.Message); }
                    }
                    else if (type.GetString() == "desktop:launch-comfy")
                    {
                        try { PostRpcResult(root, LaunchComfy(root)); }
                        catch (Exception comfyLaunchError) { PostRpcResult(root, error: comfyLaunchError.Message); }
                    }
                    else if (type.GetString() == "desktop:open-portfolio-window")
                    {
                        try { OpenPortfolioTool(); PostRpcResult(root, new {opened=true}); }
                        catch(Exception error) { PostRpcResult(root, error:error.Message); }
                    }
                    else if (type.GetString() == "desktop:open-screenshot-window")
                    {
                        try
                        {
                            Dispatcher.Invoke(OpenScreenshotTool);
                            PostRpcResult(root, new { opened = true });
                        }
                        catch (Exception openError) { PostRpcResult(root, error: openError.Message); }
                    }
                    else if (type.GetString() == "desktop:apply-web-update")
                    {
                        try
                        {
                            if (_desktopApi is null || _webUpdateManager is null) throw new InvalidOperationException("更新服务尚未初始化");
                            var result = await _desktopApi.ApplyLatestWebUpdateAsync(_shutdown.Token);
                            _contentRoot = _webUpdateManager.CurrentContentRoot;
                            PostRpcResult(root, result);
                            _ = Dispatcher.InvokeAsync(async () =>
                            {
                                await Task.Delay(350);
                                if (CanvasView.CoreWebView2 is null) return;
                                CanvasView.CoreWebView2.SetVirtualHostNameToFolderMapping("canvasflow.local", _contentRoot, CoreWebView2HostResourceAccessKind.DenyCors);
                                CanvasView.CoreWebView2.Navigate(CanvasNavigationUrl());
                            });
                        }
                        catch (Exception updateError) { PostRpcResult(root, error: updateError.Message); }
                    }
                    else if (type.GetString() == "desktop:web-ready")
                    {
                        _webUpdateManager?.ConfirmActiveVersionReady();
                    }
                    else if (type.GetString() == "screenshot:task-update")
                    {
                        var update = new ScreenshotTaskUpdate(
                            root.TryGetProperty("requestId", out var requestValue) ? requestValue.GetString() ?? "" : "",
                            root.TryGetProperty("taskId", out var taskValue) ? taskValue.GetString() ?? "" : "",
                            root.TryGetProperty("status", out var statusValue) ? statusValue.GetString() ?? "" : "",
                            root.TryGetProperty("progress", out var progressValue) && progressValue.TryGetInt32(out var progress) ? progress : 0,
                            root.TryGetProperty("outputPath", out var outputValue) ? outputValue.GetString() ?? "" : "",
                            root.TryGetProperty("error", out var errorValue) ? errorValue.GetString() ?? "" : "");
                        _screenshotToolWindow?.HandleTaskUpdate(update);
                    }
                    else if (type.GetString() == "screenshot:node-catalog")
                    {
                        var options = new List<ScreenshotCanvasNodeOption>();
                        if (root.TryGetProperty("nodes", out var nodesValue) && nodesValue.ValueKind == JsonValueKind.Array)
                        {
                            foreach (var item in nodesValue.EnumerateArray()) options.Add(new ScreenshotCanvasNodeOption(
                                item.TryGetProperty("id", out var idValue) ? idValue.GetString() ?? "" : "",
                                item.TryGetProperty("name", out var nameValue) ? nameValue.GetString() ?? "截图功能节点" : "截图功能节点",
                                item.TryGetProperty("summary", out var summaryValue) ? summaryValue.GetString() ?? "" : ""));
                        }
                        _screenshotToolWindow?.UpdateCanvasNodes(options);
                    }
                    else if (type.GetString() == "screenshot:batch-dialog-open")
                    {
                        Dispatcher.Invoke(() =>
                        {
                            _screenshotToolWindow?.SuspendForCanvasDialog();
                            if (WindowState == WindowState.Minimized) WindowState = WindowState.Normal;
                            Activate();
                        });
                    }
                    else if (type.GetString() == "screenshot:batch-dialog-close")
                    {
                        Dispatcher.Invoke(() => _screenshotToolWindow?.RestoreAfterCanvasDialog());
                    }
                    else if (type.GetString() == "desktop:api")
                    {
                        try
                        {
                            if (_desktopApi is null) throw new InvalidOperationException("桌面接口尚未初始化");
                            var method = root.TryGetProperty("method", out var methodElement) ? methodElement.GetString() ?? "GET" : "GET";
                            var path = root.TryGetProperty("path", out var pathElement) ? pathElement.GetString() ?? "" : "";
                            var body = root.TryGetProperty("body", out var bodyElement) ? bodyElement.GetString() ?? "" : "";
                            var apiKey = root.TryGetProperty("apiKey", out var apiKeyElement) ? apiKeyElement.GetString() ?? "" : "";
                            var response = await _desktopApi.HandleAsync(method, path, body, apiKey, _shutdown.Token);
                            PostRpcResult(root, new { status = response.Status, body = response.Body, contentType = response.ContentType });
                        }
                        catch (Exception apiError) { PostRpcResult(root, error: apiError.Message); }
                    }
                    else if (type.GetString() == "desktop:get-api-key")
                    {
                        PostRpcResult(root, new { apiKey = ReadApiKey("apimart"), agtokenApiKey = ReadApiKey("agtoken"), chatCustomKeys = ReadChatCustomKeys() });
                    }
                    else if (type.GetString() == "desktop:save-api-key")
                    {
                        var apiKey = root.TryGetProperty("apiKey", out var keyElement) ? keyElement.GetString() ?? "" : "";
                        var apiType = root.TryGetProperty("apiType", out var typeElement) ? typeElement.GetString() ?? "apimart" : "apimart";
                        try
                        {
                            SaveApiKey(apiKey, apiType);
                            PostRpcResult(root, new { saved = true, persistent = true });
                        }
                        catch (Exception saveError)
                        {
                            PostRpcResult(root, error: saveError.Message);
                        }
                    }
                    else if (type.GetString() == "desktop:save-complete")
                    {
                        var ok = root.TryGetProperty("ok", out var okElement) && okElement.GetBoolean();
                        var error = root.TryGetProperty("error", out var errorElement) ? errorElement.GetString() ?? "" : "";
                        _pageSaveCompletion?.TrySetResult((ok, error));
                    }
                }
                catch (Exception messageError)
                {
                    Log($"[页面通信] 无法处理网页消息。可能原因：消息格式发生变化。建议办法：重新打开应用；详细信息：{messageError.Message}", true);
                }
            };
        }
        catch (Exception ex)
        {
            throw new InvalidOperationException($"WebView2初始化失败。可能原因：WebView2 Runtime缺失或data目录无权限。建议办法：安装WebView2 Runtime并确认目录可写。详细信息：{ex.Message}", ex);
        }
        cancellationToken.ThrowIfCancellationRequested();
    }

    private bool IsCanvasUrl(string value)
    {
        return Uri.TryCreate(value, UriKind.Absolute, out var candidate)
            && candidate.Scheme == Uri.UriSchemeHttps
            && candidate.Host.Equals("canvasflow.local", StringComparison.OrdinalIgnoreCase);
    }

    private void OpenExternalUrl(string value)
    {
        if (!Uri.TryCreate(value, UriKind.Absolute, out var uri) || (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps)) return;
        try
        {
            Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true });
        }
        catch (Exception error)
        {
            Log($"[外部链接] 无法打开默认浏览器。可能原因：系统未设置默认浏览器。建议办法：复制链接后手动打开。详细信息：{error.Message}", true);
        }
    }

    private void PostRpcResult(JsonElement request, object? result = null, string? error = null)
    {
        var requestId = request.TryGetProperty("requestId", out var idElement) ? idElement.GetString() ?? "" : "";
        var payload = JsonSerializer.Serialize(new
        {
            type = "desktop-rpc-result",
            requestId,
            ok = string.IsNullOrEmpty(error),
            result,
            error = error ?? ""
        });
        CanvasView.CoreWebView2.PostWebMessageAsJson(payload);
    }

    private string SecretsPath => Path.Combine(_root!, "data", "secrets.json");
    private string AssetsDirectory => Path.Combine(_root!, "data", "assets");
    private string AssetsIndexPath => Path.Combine(AssetsDirectory, "index.json");

    private void LoadAssets()
    {
        try
        {
            Directory.CreateDirectory(AssetsDirectory);
            if (!File.Exists(AssetsIndexPath)) return;
            var saved = JsonSerializer.Deserialize<Dictionary<string, AssetRecord>>(File.ReadAllText(AssetsIndexPath, Encoding.UTF8));
            if (saved is null) return;
            foreach (var item in saved)
            {
                var fullPath = ResolveAssetPath(item.Value);
                if (Regex.IsMatch(item.Key, "^[a-f0-9]{64}$", RegexOptions.IgnoreCase) && File.Exists(fullPath)) _assets[item.Key] = item.Value;
            }
        }
        catch (Exception error)
        {
            Log($"[素材仓库] 读取索引失败。可能原因：索引文件损坏。建议办法：从备份恢复data目录。详细信息：{error.Message}", true);
        }
    }

    private void SaveAssets()
    {
        lock (_assetLock)
        {
            Directory.CreateDirectory(AssetsDirectory);
            var content = JsonSerializer.Serialize(_assets, new JsonSerializerOptions { WriteIndented = true });
            var temporary = AssetsIndexPath + $".{Environment.ProcessId}.{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}.tmp";
            File.WriteAllText(temporary, content, Encoding.UTF8);
            File.Move(temporary, AssetsIndexPath, true);
        }
    }

    private object ClearOriginalCache(JsonElement request)
    {
        var referenced = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        CollectAssetReferences(request.GetProperty("ids"), referenced);
        var originals = Path.Combine(AssetsDirectory, "originals");
        var deleted = 0;
        var failed = 0;
        lock (_assetLock)
        {
            if (!Directory.Exists(originals)) return new { deleted, failed };
            foreach (var directory in new[] { Path.Combine(_root!, "data"), AssetsDirectory, originals })
                if ((File.GetAttributes(directory) & FileAttributes.ReparsePoint) != 0)
                    throw new IOException("缓存目录包含链接，无法安全清理");

            foreach (var name in new[] { "app-state.json", "custom-library.json" })
            {
                var path = Path.Combine(_root!, "data", name);
                if (!File.Exists(path)) continue;
                using var document = JsonDocument.Parse(File.ReadAllText(path, Encoding.UTF8), new JsonDocumentOptions { MaxDepth = 256 });
                CollectAssetReferences(document.RootElement, referenced);
            }

            var indexedPaths = _assets
                .Where(item => string.IsNullOrEmpty(item.Value.ExportPath))
                .ToLookup(item => ResolveAssetPath(item.Value), item => item.Key, StringComparer.OrdinalIgnoreCase);
            var cutoff = DateTime.UtcNow.AddDays(-7);
            foreach (var file in new DirectoryInfo(originals).GetFiles())
            {
                if (!Regex.IsMatch(file.Name, @"\A[a-f0-9]{64}\.(png|jpe?g|webp|gif)\z", RegexOptions.IgnoreCase)
                    || (file.Attributes & FileAttributes.ReparsePoint) != 0
                    || file.CreationTimeUtc >= cutoff || file.LastWriteTimeUtc >= cutoff
                    || referenced.Contains(Path.GetFileNameWithoutExtension(file.Name))) continue;
                var indexedIds = indexedPaths[file.FullName];
                if (indexedIds.Any(referenced.Contains)) continue;
                try { file.Delete(); }
                catch (Exception error) when (error is IOException or UnauthorizedAccessException)
                {
                    failed++;
                    Log($"[参考图缓存] 删除失败：{file.Name}。{error.Message}", true);
                    continue;
                }
                foreach (var id in indexedIds) _assets.Remove(id);
                deleted++;
            }
            if (deleted > 0) SaveAssets();
        }
        return new { deleted, failed };
    }

    private static void CollectAssetReferences(JsonElement value, HashSet<string> referenced)
    {
        switch (value.ValueKind)
        {
            case JsonValueKind.Object:
                foreach (var property in value.EnumerateObject()) CollectAssetReferences(property.Value, referenced);
                break;
            case JsonValueKind.Array:
                foreach (var item in value.EnumerateArray()) CollectAssetReferences(item, referenced);
                break;
            case JsonValueKind.String:
                var id = value.GetString()!;
                if (id.Length == 64 && id.All(Uri.IsHexDigit)) referenced.Add(id);
                break;
        }
    }

    // 内置网关保持两槽；自定义对话站点槽名（"chatcustom:<siteId>"）直接透传，与 server.js secretProvider 槽名一致
    private static string ApiKeySlot(string apiType)
    {
        if (!string.IsNullOrEmpty(apiType) && apiType.StartsWith("chatcustom:", StringComparison.OrdinalIgnoreCase)) return apiType;
        return string.Equals(apiType, "agtoken", StringComparison.OrdinalIgnoreCase) ? "agtoken" : "apimart";
    }

    private string ReadApiKey(string apiType)
    {
        var slot = ApiKeySlot(apiType);
        try
        {
            if (!File.Exists(SecretsPath)) return "";
            using var document = JsonDocument.Parse(File.ReadAllText(SecretsPath, Encoding.UTF8));
            var encrypted = "";
            if (document.RootElement.TryGetProperty("keys", out var keys) && keys.TryGetProperty(slot, out var slotElement))
                encrypted = slotElement.GetString() ?? "";
            // 兼容 v1 单 Key 格式：旧文件中的 apiKey 属于 apimart
            if (string.IsNullOrWhiteSpace(encrypted) && slot == "apimart" && document.RootElement.TryGetProperty("apiKey", out var keyElement))
                encrypted = keyElement.GetString() ?? "";
            if (string.IsNullOrWhiteSpace(encrypted)) return "";
            var protectedBytes = Convert.FromBase64String(encrypted);
            var bytes = ProtectedData.Unprotect(protectedBytes, Encoding.UTF8.GetBytes("CanvasFlow.ApiKey.v1"), DataProtectionScope.CurrentUser);
            return Encoding.UTF8.GetString(bytes);
        }
        catch (Exception error)
        {
            Log($"[安全存储] API Key读取失败。可能原因：密钥属于其他Windows用户或文件损坏。建议办法：重新输入API Key。详细信息：{error.Message}", true);
            return "";
        }
    }

    private void SaveApiKey(string value, string apiType)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(SecretsPath)!);
        var slot = ApiKeySlot(apiType);
        var newValue = (value ?? "").Trim();
        // 读现有全部槽（含自定义对话站点的 chatcustom:* 槽），保存一把 key 时不得抹掉其他槽；
        // 读到的是密文，原样保留，仅本次写入的槽重新加密
        var encryptedKeys = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        if (File.Exists(SecretsPath))
        {
            try
            {
                using var document = JsonDocument.Parse(File.ReadAllText(SecretsPath, Encoding.UTF8));
                if (document.RootElement.TryGetProperty("keys", out var existing))
                {
                    foreach (var entry in existing.EnumerateObject())
                        encryptedKeys[entry.Name] = entry.Value.GetString() ?? "";
                }
                // v1 兼容：旧文件根级 apiKey 属于 apimart，归一进 keys 后随写盘固化
                if (!encryptedKeys.ContainsKey("apimart") && document.RootElement.TryGetProperty("apiKey", out var legacyKey))
                    encryptedKeys["apimart"] = legacyKey.GetString() ?? "";
            }
            catch (Exception readError)
            {
                Log($"[安全存储] 旧密钥文件读取失败，将按空密钥重建。详细信息：{readError.Message}", true);
            }
        }
        if (newValue.Length == 0) encryptedKeys.Remove(slot);
        // 全空（所有槽均无密文且本次写入也为空）时删除文件
        var hasAnyKey = newValue.Length > 0 || encryptedKeys.Values.Any(v => v.Length > 0);
        if (!hasAnyKey)
        {
            if (File.Exists(SecretsPath)) File.Delete(SecretsPath);
            return;
        }
        var keyObject = new Dictionary<string, string>();
        foreach (var pair in encryptedKeys)
        {
            if (pair.Value.Length == 0 || string.Equals(pair.Key, slot, StringComparison.OrdinalIgnoreCase)) continue;
            keyObject[pair.Key] = pair.Value;
        }
        if (newValue.Length > 0)
        {
            var bytes = Encoding.UTF8.GetBytes(newValue);
            var protectedBytes = ProtectedData.Protect(bytes, Encoding.UTF8.GetBytes("CanvasFlow.ApiKey.v1"), DataProtectionScope.CurrentUser);
            keyObject[slot] = Convert.ToBase64String(protectedBytes);
        }
        var content = JsonSerializer.Serialize(new { version = 2, keys = keyObject }, new JsonSerializerOptions { WriteIndented = true });
        var temporary = SecretsPath + $".{Environment.ProcessId}.{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}.tmp";
        File.WriteAllText(temporary, content, Encoding.UTF8);
        File.Move(temporary, SecretsPath, true);
    }

    // 枚举 secrets 里全部自定义对话站点槽并解密，随 desktop:get-api-key 返回（键为去前缀后的 siteId），
    // 前端回填 state.settings.chatCustomKeys
    private Dictionary<string, string> ReadChatCustomKeys()
    {
        var result = new Dictionary<string, string>(StringComparer.Ordinal);
        try
        {
            if (!File.Exists(SecretsPath)) return result;
            using var document = JsonDocument.Parse(File.ReadAllText(SecretsPath, Encoding.UTF8));
            if (!document.RootElement.TryGetProperty("keys", out var keys)) return result;
            foreach (var entry in keys.EnumerateObject())
            {
                if (!entry.Name.StartsWith("chatcustom:", StringComparison.OrdinalIgnoreCase)) continue;
                var slotValue = ReadApiKey(entry.Name);
                if (slotValue.Length > 0) result[entry.Name.Substring("chatcustom:".Length)] = slotValue;
            }
        }
        catch { }
        return result;
    }

    private static string MimeFromExtension(string extension) => extension.ToLowerInvariant() switch
    {
        ".jpg" or ".jpeg" => "image/jpeg",
        ".png" => "image/png",
        ".webp" => "image/webp",
        ".gif" => "image/gif",
        _ => throw new InvalidDataException("文件不是支持的图片格式")
    };

    private static string ExtensionFromMime(string mime) => mime.ToLowerInvariant() switch
    {
        "image/jpeg" => ".jpg",
        "image/png" => ".png",
        "image/webp" => ".webp",
        "image/gif" => ".gif",
        _ => throw new InvalidDataException("图片格式不受支持")
    };

    private Task<AssetRecord> StoreImageAsync(JsonElement request)
    {
        var dataUrl = request.GetProperty("dataUrl").GetString() ?? "";
        var fileName = request.TryGetProperty("fileName", out var nameElement) ? Path.GetFileName(nameElement.GetString() ?? "image") : "image";
        var category = request.TryGetProperty("category", out var categoryElement) && categoryElement.GetString() == "generated" ? "generated" : "originals";
        var projectName = request.TryGetProperty("projectName", out var projectElement) ? projectElement.GetString() ?? "" : "";
        return Task.Run(() => StoreImageData(dataUrl, fileName, category, projectName), _shutdown.Token);
    }

    private AssetRecord StoreImageData(string dataUrl, string fileName, string category, string projectName)
    {
        var match = Regex.Match(dataUrl, "^data:(image/(?:jpeg|png|webp|gif));base64,(.+)$", RegexOptions.IgnoreCase | RegexOptions.Singleline);
        if (!match.Success) throw new InvalidDataException("图片数据格式无效");
        var mime = match.Groups[1].Value.ToLowerInvariant();
        var bytes = Convert.FromBase64String(match.Groups[2].Value);
        if (bytes.Length > 64 * 1024 * 1024) throw new InvalidDataException("单张图片超过64MB限制");
        return StoreAssetBytes(bytes, fileName, mime, true, category, projectName);
    }

    private AssetRecord StoreAssetFile(string sourcePath, bool saveIndex)
    {
        var bytes = File.ReadAllBytes(sourcePath);
        if (bytes.Length > 64 * 1024 * 1024) throw new InvalidDataException($"图片超过64MB限制：{Path.GetFileName(sourcePath)}");
        return StoreAssetBytes(bytes, Path.GetFileName(sourcePath), MimeFromExtension(Path.GetExtension(sourcePath)), saveIndex);
    }

    private AssetRecord StoreAssetBytes(byte[] bytes, string fileName, string mime, bool saveIndex, string category = "originals", string projectName = "")
    {
        var id = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
        AssetRecord record;
        lock (_assetLock)
        {
            if (_assets.TryGetValue(id, out var existing))
            {
                var existingPath = ResolveAssetPath(existing);
                if (File.Exists(existingPath))
                {
                    if (string.IsNullOrEmpty(existing.ExportPath)
                        && string.Equals(Path.GetDirectoryName(existingPath), Path.Combine(AssetsDirectory, "originals"), StringComparison.OrdinalIgnoreCase))
                        File.SetLastWriteTimeUtc(existingPath, DateTime.UtcNow);
                    return existing;
                }
                _assets.Remove(id);
            }
            string relativePath;
            if (category == "generated")
            {
                bytes = GeneratedAssetFile.WithSourceHash(bytes, id);
                var destination = GeneratedAssetFile.Write(Path.Combine(AssetsDirectory, "generated"), projectName, ExtensionFromMime(mime), bytes);
                relativePath = Path.GetRelativePath(AssetsDirectory, destination);
                fileName = Path.GetFileName(destination);
            }
            else
            {
                relativePath = Path.Combine("originals", id + ExtensionFromMime(mime));
                var destination = Path.Combine(AssetsDirectory, relativePath);
                Directory.CreateDirectory(Path.GetDirectoryName(destination)!);
                File.WriteAllBytes(destination, bytes);
            }
            record = new AssetRecord { Id = id, FileName = Path.GetFileName(fileName), Mime = mime, RelativePath = relativePath, Size = bytes.LongLength };
            _assets[id] = record;
        }
        if (saveIndex) SaveAssets();
        return record;
    }

    private string ResolveAssetPath(AssetRecord asset) =>
        string.IsNullOrEmpty(asset.ExportPath) ? SafeAssetPath(asset.RelativePath) : Path.GetFullPath(asset.ExportPath);

    private string RegisterGeneratedExport(string path, string dataUrl, byte[] bytes)
    {
        var mime = MimeFromExtension(Path.GetExtension(path));
        if (!dataUrl.StartsWith($"data:{mime};base64,", StringComparison.OrdinalIgnoreCase)) return "";
        var contentHash = Convert.ToHexString(SHA256.HashData(bytes));
        var id = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(path + "\n" + contentHash))).ToLowerInvariant();
        lock (_assetLock)
        {
            _assets[id] = new AssetRecord { Id = id, FileName = Path.GetFileName(path), Mime = mime, ExportPath = path, Size = bytes.LongLength };
        }
        SaveAssets();
        return id;
    }

    private async Task<object> ReadAssetAsync(JsonElement request)
    {
        var assetId = request.GetProperty("assetId").GetString() ?? "";
        AssetRecord asset;
        lock (_assetLock)
        {
            if (!_assets.TryGetValue(assetId, out asset!)) throw new FileNotFoundException("素材不存在，可能已被移动或删除");
        }
        var filePath = ResolveAssetPath(asset);
        var bytes = await File.ReadAllBytesAsync(filePath, _shutdown.Token);
        return new { dataUrl = $"data:{asset.Mime};base64,{Convert.ToBase64String(bytes)}", asset.FileName, asset.Mime };
    }

    private object OpenFileLocation(JsonElement request)
    {
        var requestedPath = request.TryGetProperty("filePath", out var pathElement) ? pathElement.GetString() ?? "" : "";
        if (string.IsNullOrWhiteSpace(requestedPath)) throw new ArgumentException("图片没有可用的本地文件路径");
        return OpenDirectoryOf(requestedPath, "生成图片");
    }

    private object OpenAssetLocation(JsonElement request)
    {
        var assetId = request.TryGetProperty("assetId", out var idElement) ? idElement.GetString() ?? "" : "";
        if (string.IsNullOrWhiteSpace(assetId)) throw new ArgumentException("图片没有可用的素材编号");
        AssetRecord asset;
        lock (_assetLock)
        {
            if (!_assets.TryGetValue(assetId, out asset!)) throw new FileNotFoundException("素材不存在，可能已被移动或删除");
        }
        return OpenDirectoryOf(ResolveAssetPath(asset), "图片素材");
    }

    private object OpenDirectoryOf(string filePath, string label)
    {
        var fullPath = Path.GetFullPath(filePath);
        if (!File.Exists(fullPath)) throw new FileNotFoundException($"{label}文件不存在，可能已被移动或删除", fullPath);
        var directory = Path.GetDirectoryName(fullPath);
        if (string.IsNullOrWhiteSpace(directory) || !Directory.Exists(directory)) throw new DirectoryNotFoundException($"{label}所在文件夹不存在");
        Process.Start(new ProcessStartInfo { FileName = directory, UseShellExecute = true });
        Log($"[{label}] 已请求打开所在文件夹：{directory}", false);
        return new { opened = true, path = fullPath, directory };
    }

    private object ChooseOutputFolder(JsonElement request)
    {
        var currentPath = request.TryGetProperty("currentPath", out var pathElement) ? pathElement.GetString() ?? "" : "";
        var purpose = request.TryGetProperty("purpose", out var purposeElement) ? purposeElement.GetString() ?? "" : "";
        var picker = new Microsoft.Win32.OpenFolderDialog
        {
            Title = purpose == "project" ? "选择项目文件保存位置" : "选择生成文件保存位置",
            Multiselect = false
        };
        if (!string.IsNullOrWhiteSpace(currentPath))
        {
            try
            {
                var fullCurrentPath = Path.GetFullPath(currentPath);
                if (Directory.Exists(fullCurrentPath)) picker.InitialDirectory = fullCurrentPath;
            }
            catch (Exception error) { Log($"[生成文件夹] 忽略无效的初始路径：{error.Message}", true); }
        }
        if (picker.ShowDialog(this) != true) return new { cancelled = true, path = currentPath };
        var selectedPath = Path.GetFullPath(picker.FolderName);
        Log($"[生成文件夹] 用户已选择：{selectedPath}", false);
        return new { cancelled = false, path = selectedPath };
    }

    private async Task<object> ChooseLibraryFileAsync(JsonElement request)
    {
        var currentPath = request.TryGetProperty("currentPath", out var pathElement) ? pathElement.GetString() ?? "" : "";
        var picker = new Microsoft.Win32.OpenFileDialog
        {
            Title = "导入素材",
            Filter = "CanvasFlow 文件 (*.cflow)|*.cflow|JSON 文件 (*.json)|*.json|CanvasFlow/JSON 文件|*.cflow;*.json",
            Multiselect = false,
            CheckFileExists = true
        };
        if (!string.IsNullOrWhiteSpace(currentPath))
        {
            try
            {
                var fullCurrentPath = Path.GetFullPath(currentPath);
                if (Directory.Exists(fullCurrentPath)) picker.InitialDirectory = fullCurrentPath;
            }
            catch (Exception error) { Log($"[素材导入] 忽略无效的初始路径：{error.Message}", true); }
        }
        if (picker.ShowDialog(this) != true) return new { cancelled = true };
        var selectedPath = Path.GetFullPath(picker.FileName);
        var info = new FileInfo(selectedPath);
        if (info.Length > 180L * 1024 * 1024) throw new InvalidDataException("素材文件超过180MB限制");
        var content = await File.ReadAllTextAsync(selectedPath, _shutdown.Token);
        Log($"[素材导入] 已选择：{selectedPath}", false);
        return new { cancelled = false, name = Path.GetFileName(selectedPath), content };
    }

    private async Task<object> ChooseImageFileAsync(JsonElement request)
    {
        var currentPath = request.TryGetProperty("currentPath", out var pathElement) ? pathElement.GetString() ?? "" : "";
        var picker = new Microsoft.Win32.OpenFileDialog
        {
            Title = "选择图片",
            Filter = "图片文件 (*.jpg;*.jpeg;*.png;*.gif;*.webp)|*.jpg;*.jpeg;*.png;*.gif;*.webp",
            Multiselect = false,
            CheckFileExists = true
        };
        if (!string.IsNullOrWhiteSpace(currentPath))
        {
            try
            {
                var fullCurrentPath = Path.GetFullPath(currentPath);
                if (Directory.Exists(fullCurrentPath)) picker.InitialDirectory = fullCurrentPath;
            }
            catch (Exception error) { Log($"[自定义图片] 忽略无效的初始路径：{error.Message}", true); }
        }
        if (picker.ShowDialog(this) != true) return new { cancelled = true };
        var selectedPath = Path.GetFullPath(picker.FileName);
        var info = new FileInfo(selectedPath);
        if (info.Length > 180L * 1024 * 1024) throw new InvalidDataException("图片文件超过180MB限制");
        var bytes = await File.ReadAllBytesAsync(selectedPath, _shutdown.Token);
        var mime = GetImageMime(selectedPath);
        Log($"[自定义图片] 已选择：{selectedPath}", false);
        return new { cancelled = false, name = info.Name, mime, size = info.Length, data = Convert.ToBase64String(bytes) };
    }

    private static string GetImageMime(string path)
    {
        var ext = Path.GetExtension(path).ToLowerInvariant();
        return ext switch
        {
            ".png" => "image/png",
            ".gif" => "image/gif",
            ".webp" => "image/webp",
            _ => "image/jpeg",
        };
    }

    private object OpenOutputFolder(JsonElement request)
    {
        var requestedPath = request.TryGetProperty("folderPath", out var pathElement) ? pathElement.GetString() ?? "" : "";
        if (string.IsNullOrWhiteSpace(requestedPath)) throw new ArgumentException("生成文件夹路径为空");
        var fullPath = Path.GetFullPath(requestedPath);
        Directory.CreateDirectory(fullPath);
        Process.Start(new ProcessStartInfo { FileName = fullPath, UseShellExecute = true });
        Log($"[生成文件夹] 已请求打开：{fullPath}", false);
        return new { opened = true, path = fullPath };
    }

    private string ResolveMcpDirectory()
    {
        var candidates = new[]
        {
            Path.Combine(_contentRoot ?? "", "mcp"),
            Path.Combine(_root ?? "", "app", "mcp"),
            Path.Combine(_root ?? "", "integrations", "canvasflow-mcp"),
            Path.Combine(_contentRoot ?? "", "integrations", "canvasflow-mcp"),
        };
        foreach (var candidate in candidates.Where(path => !string.IsNullOrWhiteSpace(path)).Distinct(StringComparer.OrdinalIgnoreCase))
        {
            if (File.Exists(Path.Combine(candidate, "CanvasFlow.Mcp.exe")) ||
                File.Exists(Path.Combine(candidate, "CanvasFlow.Mcp.csproj")) ||
                File.Exists(Path.Combine(candidate, "install-mcp.cmd"))) return Path.GetFullPath(candidate);
        }
        return Path.GetFullPath(candidates[0]);
    }

    private string ResolveBrowserExtensionDirectory()
    {
        var candidates = new[]
        {
            Path.Combine(_contentRoot ?? "", "browser-extension"),
            Path.Combine(_root ?? "", "app", "browser-extension"),
            Path.Combine(_root ?? "", "browser-extension"),
        };
        return Path.GetFullPath(candidates.FirstOrDefault(Directory.Exists) ?? candidates[0]);
    }

    private string McpSettingsPath => Path.Combine(_root!, "data", "mcp-settings.json");

    private string ReadMcpApiSite()
    {
        try
        {
            if (!File.Exists(McpSettingsPath)) return "apimart";
            using var document = JsonDocument.Parse(File.ReadAllText(McpSettingsPath, Encoding.UTF8));
            var value = document.RootElement.TryGetProperty("apiSite", out var site) ? site.GetString() : null;
            return value is "agtoken" ? "agtoken" : "apimart";
        }
        catch { return "apimart"; }
    }

    private object SaveMcpSettings(JsonElement request)
    {
        var apiSite = request.TryGetProperty("apiSite", out var value) ? value.GetString() : "apimart";
        if (apiSite is not ("apimart" or "agtoken")) throw new ArgumentException("MCP 绘图站点只支持 apimart 或 agtoken");
        Directory.CreateDirectory(Path.GetDirectoryName(McpSettingsPath)!);
        File.WriteAllText(McpSettingsPath, JsonSerializer.Serialize(new { apiSite }), new UTF8Encoding(false));
        return new { apiSite };
    }

    private static string? FindCommandOnPath(string command)
    {
        var pathValue = Environment.GetEnvironmentVariable("PATH") ?? "";
        var extensions = new[] { ".exe", ".cmd", ".bat", "" };
        foreach (var rawDirectory in pathValue.Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries))
        {
            var directory = rawDirectory.Trim().Trim('"');
            if (directory.Length == 0) continue;
            foreach (var extension in extensions)
            {
                try
                {
                    var candidate = Path.Combine(directory, command + extension);
                    if (File.Exists(candidate)) return Path.GetFullPath(candidate);
                }
                catch { }
            }
        }
        return null;
    }

    private static string QuoteForCmd(string value) => "\"" + value.Replace("\"", "\"\"") + "\"";

    private async Task<CommandResult> RunCommandAsync(string executable, params string[] arguments)
    {
        var info = new ProcessStartInfo
        {
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            CreateNoWindow = true,
        };
        var extension = Path.GetExtension(executable).ToLowerInvariant();
        if (extension is ".cmd" or ".bat")
        {
            info.FileName = Environment.GetEnvironmentVariable("ComSpec") ?? "cmd.exe";
            info.ArgumentList.Add("/d");
            info.ArgumentList.Add("/s");
            info.ArgumentList.Add("/c");
            info.ArgumentList.Add(QuoteForCmd(executable) + " " + string.Join(" ", arguments.Select(QuoteForCmd)));
        }
        else
        {
            info.FileName = executable;
            foreach (var argument in arguments) info.ArgumentList.Add(argument);
        }
        using var process = Process.Start(info) ?? throw new InvalidOperationException($"无法启动命令：{Path.GetFileName(executable)}");
        var standardOutput = process.StandardOutput.ReadToEndAsync();
        var standardError = process.StandardError.ReadToEndAsync();
        await process.WaitForExitAsync(_shutdown.Token);
        var output = string.Join(Environment.NewLine, new[] { await standardOutput, await standardError }.Where(value => !string.IsNullOrWhiteSpace(value))).Trim();
        return new CommandResult(process.ExitCode, output);
    }

    private async Task<object> GetMcpStatusAsync()
    {
        var directory = ResolveMcpDirectory();
        var executable = Path.Combine(directory, "CanvasFlow.Mcp.exe");
        var project = Path.Combine(directory, "CanvasFlow.Mcp.csproj");
        var installScript = Path.Combine(directory, "install-mcp.cmd");
        var codex = FindCommandOnPath("codex");
        var filesAvailable = File.Exists(executable) || File.Exists(project);
        var registered = false;
        var detail = "";
        if (codex is not null)
        {
            var result = await RunCommandAsync(codex, "mcp", "get", "canvasflow");
            registered = result.ExitCode == 0;
            detail = result.Output;
        }
        return new
        {
            desktopSupported = true,
            codexAvailable = codex is not null,
            filesAvailable,
            registered,
            directory,
            browserExtensionDirectory = ResolveBrowserExtensionDirectory(),
            apiSite = ReadMcpApiSite(),
            installScript,
            mode = File.Exists(executable) ? "exe" : File.Exists(project) ? "source" : "missing",
            detail,
        };
    }

    private async Task<object> InstallMcpAsync()
    {
        var codex = FindCommandOnPath("codex") ?? throw new FileNotFoundException("没有在 PATH 中找到 Codex CLI。请先安装或更新 Codex，再重试。");
        var directory = ResolveMcpDirectory();
        var executable = Path.Combine(directory, "CanvasFlow.Mcp.exe");
        var project = Path.Combine(directory, "CanvasFlow.Mcp.csproj");
        var existing = await RunCommandAsync(codex, "mcp", "get", "canvasflow");
        if (existing.ExitCode == 0)
        {
            var remove = await RunCommandAsync(codex, "mcp", "remove", "canvasflow");
            if (remove.ExitCode != 0) throw new InvalidOperationException("无法替换现有 CanvasFlow MCP：" + remove.Output);
        }

        CommandResult add;
        if (File.Exists(executable))
        {
            add = await RunCommandAsync(codex, "mcp", "add", "canvasflow", "--", executable);
        }
        else if (File.Exists(project))
        {
            var dotnet = FindCommandOnPath("dotnet") ?? throw new FileNotFoundException("源码模式需要 .NET SDK，但没有在 PATH 中找到 dotnet。");
            add = await RunCommandAsync(codex, "mcp", "add", "canvasflow", "--", dotnet, "run", "--project", project);
        }
        else
        {
            throw new FileNotFoundException("安装包中没有找到 CanvasFlow MCP 文件，请安装最新完整版本。", directory);
        }
        if (add.ExitCode != 0) throw new InvalidOperationException("CanvasFlow MCP 安装失败：" + add.Output);
        Log($"[CanvasFlow MCP] 已由用户在设置中安装：{directory}", false);
        return await GetMcpStatusAsync();
    }

    private async Task<object> UninstallMcpAsync()
    {
        var codex = FindCommandOnPath("codex") ?? throw new FileNotFoundException("没有在 PATH 中找到 Codex CLI。");
        var current = await RunCommandAsync(codex, "mcp", "get", "canvasflow");
        if (current.ExitCode == 0)
        {
            var remove = await RunCommandAsync(codex, "mcp", "remove", "canvasflow");
            if (remove.ExitCode != 0) throw new InvalidOperationException("CanvasFlow MCP 卸载失败：" + remove.Output);
            Log("[CanvasFlow MCP] 已由用户在设置中卸载。", false);
        }
        return await GetMcpStatusAsync();
    }

    // ---- Photoshop 互传：图片节点右键“在 PS 中编辑” + PS 面板回传注入画布 ----
    // PS 路径只存本机数据目录（data\ps-path.txt），不自动探测注册表；
    // 启动 PS 是用户点击右键菜单触发的 UseShellExecute 直启，与“打开所在文件夹”同级。

    private string PsPathFilePath => Path.Combine(_root!, "data", "ps-path.txt");

    private string ReadPsPath()
    {
        try { return File.Exists(PsPathFilePath) ? File.ReadAllText(PsPathFilePath, Encoding.UTF8).Trim() : ""; }
        catch { return ""; }
    }

    private object ChoosePsExe()
    {
        var picker = new Microsoft.Win32.OpenFileDialog
        {
            Title = "选择 Photoshop 主程序（photoshop.exe）",
            Filter = "可执行文件 (*.exe)|*.exe|所有文件 (*.*)|*.*",
            CheckFileExists = true,
        };
        if (picker.ShowDialog(this) != true) return new { path = "" };
        Directory.CreateDirectory(Path.Combine(_root!, "data"));
        File.WriteAllText(PsPathFilePath, picker.FileName, Encoding.UTF8);
        Log($"[PS互传] 已选择 Photoshop 路径：{picker.FileName}", false);
        return new { path = picker.FileName };
    }

    // 参考视频本地预览：https://canvasflow-refvideos.local/video?p=<URL 编码的完整路径>
    // 按路径直接流式读文件（不复制、不上传），带 Range 支持让 <video> 可拖动进度；重启后依然可用。
    private CoreWebView2WebResourceResponse? ServeRefVideo(CoreWebView2WebResourceRequestedEventArgs args)
    {
        var uri = new Uri(args.Request.Uri);
        var path = System.Net.WebUtility.UrlDecode(uri.Query.StartsWith("?p=") ? uri.Query[3..] : "");
        if (string.IsNullOrWhiteSpace(path)) throw new InvalidOperationException("缺少视频路径参数");
        if (!File.Exists(path)) throw new FileNotFoundException("视频文件不存在", path);
        var extension = Path.GetExtension(path).ToLowerInvariant();
        var mime = extension switch
        {
            ".mp4" => "video/mp4",
            ".mov" => "video/quicktime",
            ".webm" => "video/webm",
            _ => throw new InvalidOperationException($"不支持的预览格式：{extension}"),
        };
        var stream = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
        var total = stream.Length;
        // CoreWebView2HttpRequestHeaders 只提供遍历接口，Range 大小写不敏感地找
        var range = "";
        foreach (var header in args.Request.Headers)
        {
            if (!string.Equals(header.Key, "Range", StringComparison.OrdinalIgnoreCase)) continue;
            range = header.Value;
            break;
        }
        long start = 0, end = total - 1;
        var status = 200; var reason = "OK";
        var headers = $"Content-Type: {mime}\nAccept-Ranges: bytes\nAccess-Control-Allow-Origin: *";
        var match = Regex.Match(range ?? "", @"bytes=(\d*)-(\d*)");
        if (match.Success)
        {
            if (long.TryParse(match.Groups[1].Value, out var parsedStart)) start = parsedStart;
            if (long.TryParse(match.Groups[2].Value, out var parsedEnd) && match.Groups[2].Value.Any()) end = Math.Min(parsedEnd, total - 1);
            if (start > 0 || end < total - 1)
            {
                if (start >= total) throw new InvalidOperationException("Range 起点越界");
                status = 206; reason = "Partial Content";
                end = end < start ? total - 1 : end;
                headers += $"\nContent-Range: bytes {start}-{end}/{total}";
            }
        }
        var length = end - start + 1;
        if (start > 0) stream.Seek(start, SeekOrigin.Begin);
        headers += $"\nContent-Length: {length}";
        var limited = new StreamRangeView(stream, start, length);
        return _webViewEnvironment?.CreateWebResourceResponse(limited, status, reason, headers);
    }

    // 只把 [start, start+length) 交给 WebView2，流关闭时顺带释放底层文件句柄
    private sealed class StreamRangeView(Stream inner, long start, long length) : Stream
    {
        private long _remaining = length;
        private bool _disposed;

        public override bool CanRead => !_disposed && _remaining > 0;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => _remaining;
        public override long Position { get => length - _remaining; set => throw new NotSupportedException(); }

        public override int Read(byte[] buffer, int offset, int count)
        {
            if (_disposed || _remaining <= 0) return 0;
            if (count > _remaining) count = (int)_remaining;
            var read = inner.Read(buffer, offset, count);
            if (read > 0) _remaining -= read;
            return read;
        }

        public override void Flush() { }
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();

        protected override void Dispose(bool disposing)
        {
            if (_disposed) return;
            _disposed = true;
            if (disposing) inner.Dispose();
            base.Dispose(disposing);
        }
    }

    private object ChooseVideoFile()
    {
        // 视频引用节点专用：返回绝对路径，文件字节不经过此桥（上传由 /api/apimart/video-upload 按路径读盘）。
        // 本地预览由 ServeRefVideo 按路径流式提供，前端直接拼 canvasflow-refvideos.local 预览地址。
        var picker = new Microsoft.Win32.OpenFileDialog
        {
            Title = "选择参考视频（MP4 / MOV / WebM）",
            Filter = "视频文件 (*.mp4;*.mov;*.webm)|*.mp4;*.mov;*.webm|所有文件 (*.*)|*.*",
            CheckFileExists = true,
        };
        if (picker.ShowDialog(this) != true) return new { cancelled = true, path = "" };
        var info = new FileInfo(picker.FileName);
        Log($"[视频引用] 已选择视频：{picker.FileName}", false);
        return new { cancelled = false, path = picker.FileName, name = info.Name, bytes = info.Exists ? info.Length : 0L };
    }

    private object ChooseComfyFolder(JsonElement request)
    {
        var currentPath = request.TryGetProperty("currentPath", out var pathElement) ? pathElement.GetString() ?? "" : "";
        var picker = new Microsoft.Win32.OpenFolderDialog { Title = "选择 ComfyUI 安装目录", Multiselect = false };
        if (Directory.Exists(currentPath)) picker.InitialDirectory = Path.GetFullPath(currentPath);
        if (picker.ShowDialog(this) != true) return new { cancelled = true, path = currentPath, candidates = Array.Empty<string>() };
        var selected = Path.GetFullPath(picker.FolderName);
        var candidates = ScanComfyLaunchers(selected).ToArray();
        return new { cancelled = false, path = selected, candidates, launchPath = candidates.FirstOrDefault() ?? "" };
    }

    private static IEnumerable<string> ScanComfyLaunchers(string root)
    {
        var preferred = new[] { "绘世启动器.exe", "ComfyUI.exe", "run_nvidia_gpu.bat", "run_cpu.bat", "run.bat" };
        var found = new List<string>();
        var queue = new Queue<(string Path, int Depth)>(); queue.Enqueue((root, 0));
        while (queue.Count > 0 && found.Count < 80)
        {
            var current = queue.Dequeue();
            try
            {
                found.AddRange(Directory.EnumerateFiles(current.Path).Where(file => new[] { ".exe", ".bat", ".cmd" }.Contains(Path.GetExtension(file), StringComparer.OrdinalIgnoreCase)));
                if (current.Depth < 3) foreach (var directory in Directory.EnumerateDirectories(current.Path).Take(80)) queue.Enqueue((directory, current.Depth + 1));
            }
            catch { }
        }
        return found.OrderBy(file => { var index = Array.FindIndex(preferred, name => name.Equals(Path.GetFileName(file), StringComparison.OrdinalIgnoreCase)); return index < 0 ? preferred.Length : index; }).ThenBy(file => file.Length).ThenBy(file => file, StringComparer.OrdinalIgnoreCase);
    }

    private object LaunchComfy(JsonElement request)
    {
        var launchPath = request.TryGetProperty("launchPath", out var pathElement) ? pathElement.GetString() ?? "" : "";
        if (string.IsNullOrWhiteSpace(launchPath) || !File.Exists(launchPath)) throw new FileNotFoundException("ComfyUI 启动文件不存在，请重新选择安装目录");
        var extension = Path.GetExtension(launchPath).ToLowerInvariant();
        if (extension is not ".exe" and not ".bat" and not ".cmd") throw new InvalidDataException("只允许启动 .exe、.bat 或 .cmd 文件");
        Process.Start(new ProcessStartInfo { FileName = Path.GetFullPath(launchPath), WorkingDirectory = Path.GetDirectoryName(Path.GetFullPath(launchPath))!, UseShellExecute = true });
        Log($"[ComfyUI] 用户已请求启动：{launchPath}", false);
        return new { started = true, launchPath = Path.GetFullPath(launchPath) };
    }

    private object OpenInPhotoshop(JsonElement request)
    {
        var filePath = request.TryGetProperty("filePath", out var fileElement) ? fileElement.GetString() ?? "" : "";
        var fileName = request.TryGetProperty("fileName", out var nameElement) ? nameElement.GetString() ?? "" : "";
        var assetId = request.TryGetProperty("assetId", out var assetElement) ? assetElement.GetString() ?? "" : "";
        // 桌面版素材按内容寻址存放在 data\assets\{originals|generated}\{sha}.png，
        // 文件名与节点 fileName 无关，必须经素材索引解析真实路径。
        if (string.IsNullOrWhiteSpace(filePath) && !string.IsNullOrWhiteSpace(assetId))
        {
            lock (_assetLock)
            {
                if (_assets.TryGetValue(assetId, out var asset) && asset is not null)
                {
                    filePath = ResolveAssetPath(asset);
                    fileName = asset.FileName;
                }
            }
        }
        var resolved = string.IsNullOrWhiteSpace(filePath)
            ? Path.Combine(_root!, "download", "images", Path.GetFileName(string.IsNullOrWhiteSpace(fileName) ? "unnamed.png" : fileName))
            : filePath;
        if (string.IsNullOrWhiteSpace(resolved) || !File.Exists(resolved)) throw new FileNotFoundException($"找不到图片文件：{resolved}");
        var psPath = ReadPsPath();
        if (string.IsNullOrWhiteSpace(psPath) || !File.Exists(psPath))
            throw new InvalidOperationException("尚未选择 Photoshop 主程序：请到 设置 → 拓展 → Photoshop 互传 中浏览选择 photoshop.exe");
        Log($"[PS互传] 已请求在 Photoshop 中打开：{resolved}", false);
        Process.Start(new ProcessStartInfo
        {
            FileName = psPath,
            Arguments = $"\"{resolved}\"",
            UseShellExecute = true,
        });
        return new { launched = true, path = resolved };
    }

    private void PostPsReturnImage(string? name, string dataUrl)
    {
        Dispatcher.Invoke(() =>
        {
            try
            {
                if (CanvasView.CoreWebView2 is null || !_canvasReady) throw new InvalidOperationException("画布页面尚未就绪");
                CanvasView.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new
                {
                    type = "desktop:paste",
                    kind = "image",
                    dataUrl,
                    mime = "image/png",
                    name = string.IsNullOrWhiteSpace(name) ? $"ps_{DateTimeOffset.UtcNow:yyyyMMdd_HHmmss}.png" : name,
                }));
                Log($"[PS互传] 已把 Photoshop 回传的图片注入画布：{name}", false);
            }
            catch (Exception error)
            {
                Log($"[PS互传] 注入画布失败：{error.Message}", true);
            }
        });
    }

    private object CopyImageToClipboard(JsonElement request)
    {
        var requestedPath = request.TryGetProperty("filePath", out var pathElement) ? pathElement.GetString() ?? "" : "";
        var dataUrl = request.TryGetProperty("dataUrl", out var dataElement) ? dataElement.GetString() ?? "" : "";
        byte[] pngBytes;
        string fullPath = "";
        System.Windows.Media.Imaging.BitmapSource bitmap;
        if (dataUrl.StartsWith("data:image/png;base64,", StringComparison.OrdinalIgnoreCase))
        {
            pngBytes = Convert.FromBase64String(dataUrl[(dataUrl.IndexOf(',') + 1)..]);
            using var imageStream = new MemoryStream(pngBytes, writable: false);
            var decoder = System.Windows.Media.Imaging.BitmapDecoder.Create(imageStream,
                System.Windows.Media.Imaging.BitmapCreateOptions.PreservePixelFormat,
                System.Windows.Media.Imaging.BitmapCacheOption.OnLoad);
            bitmap = decoder.Frames[0];
            bitmap.Freeze();
        }
        else
        {
            if (string.IsNullOrWhiteSpace(requestedPath)) throw new ArgumentException("图片没有可用的本地文件路径");
            fullPath = Path.GetFullPath(requestedPath);
            if (!File.Exists(fullPath)) throw new FileNotFoundException("图片文件不存在，可能已被移动或删除", fullPath);
            bitmap = LoadClipboardBitmap(fullPath);
            var original = File.ReadAllBytes(fullPath);
            byte[] signature = [137, 80, 78, 71, 13, 10, 26, 10];
            if (original.Length >= 8 && original.AsSpan(0, 8).SequenceEqual(signature)) pngBytes = original;
            else
            {
                var encoder = new System.Windows.Media.Imaging.PngBitmapEncoder();
                encoder.Frames.Add(System.Windows.Media.Imaging.BitmapFrame.Create(bitmap));
                using var encoded = new MemoryStream();
                encoder.Save(encoded);
                pngBytes = encoded.ToArray();
            }
        }
        // SetImage alone discards PNG text chunks. Preserve exact bytes in a named PNG format.
        var clipboardData = new System.Windows.DataObject();
        clipboardData.SetData(System.Windows.DataFormats.Bitmap, bitmap);
        using var pngStream = new MemoryStream(pngBytes, writable: false);
        clipboardData.SetData("PNG", pngStream);
        System.Windows.Clipboard.SetDataObject(clipboardData, true);
        Log("[生成结果] 已复制图片与PNG生成信息到剪贴板。", false);
        return new { copied = true, path = fullPath };
    }

    private static System.Windows.Media.Imaging.BitmapSource LoadClipboardBitmap(string path)
    {
        using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        var decoder = System.Windows.Media.Imaging.BitmapDecoder.Create(
            stream,
            System.Windows.Media.Imaging.BitmapCreateOptions.PreservePixelFormat,
            System.Windows.Media.Imaging.BitmapCacheOption.OnLoad);
        var bitmap = decoder.Frames[0];
        bitmap.Freeze();
        return bitmap;
    }

    private async Task<object> SaveImageAsAsync(JsonElement request)
    {
        var sourcePath = request.TryGetProperty("sourcePath", out var sourceElement) ? sourceElement.GetString() ?? "" : "";
        var dataUrl = request.TryGetProperty("dataUrl", out var dataElement) ? dataElement.GetString() ?? "" : "";
        var suggestedName = (request.TryGetProperty("suggestedName", out var nameElement) ? nameElement.GetString() ?? "" : "").Trim();
        foreach (var invalidChar in Path.GetInvalidFileNameChars()) suggestedName = suggestedName.Replace(invalidChar, '_');

        // 优先按本地原始文件另存（保留原始格式与 PNG 关键词元数据）；文件不存在时回退前端物化的 dataUrl
        var useSourceFile = !string.IsNullOrWhiteSpace(sourcePath) && File.Exists(sourcePath);
        var ext = useSourceFile ? Path.GetExtension(sourcePath).ToLowerInvariant() : ExtensionFromDataUrl(dataUrl);
        if (string.IsNullOrEmpty(ext)) ext = ".png";
        if (string.IsNullOrEmpty(suggestedName)) suggestedName = "图片-" + DateTime.Now.ToString("yyyyMMdd-HHmmss") + ext;

        var picker = new Microsoft.Win32.SaveFileDialog
        {
            Title = "图片另存为",
            FileName = suggestedName,
            Filter = ImageSaveFilter(ext),
            DefaultExt = ext,
            AddExtension = true,
            OverwritePrompt = true,
        };
        if (useSourceFile)
        {
            try
            {
                var sourceDirectory = Path.GetDirectoryName(Path.GetFullPath(sourcePath));
                if (!string.IsNullOrWhiteSpace(sourceDirectory) && Directory.Exists(sourceDirectory)) picker.InitialDirectory = sourceDirectory;
            }
            catch (Exception error) { Log($"[图片另存为] 忽略无效的初始路径：{error.Message}", true); }
        }
        if (picker.ShowDialog(this) != true) return new { cancelled = true };
        var targetPath = Path.GetFullPath(picker.FileName);

        byte[] bytes;
        if (useSourceFile)
        {
            bytes = await File.ReadAllBytesAsync(sourcePath, _shutdown.Token);
        }
        else if (!string.IsNullOrWhiteSpace(dataUrl) && dataUrl.StartsWith("data:", StringComparison.OrdinalIgnoreCase) && dataUrl.Contains(','))
        {
            bytes = Convert.FromBase64String(dataUrl[(dataUrl.IndexOf(',') + 1)..]);
        }
        else
        {
            throw new FileNotFoundException("图片内容不可用：本地文件不存在，也没有可用的内嵌图片数据", sourcePath);
        }
        await File.WriteAllBytesAsync(targetPath, bytes, _shutdown.Token);
        Log($"[图片另存为] 已保存：{targetPath}", false);
        return new { cancelled = false, path = targetPath };
    }

    private static string ExtensionFromDataUrl(string dataUrl)
    {
        var mime = dataUrl.StartsWith("data:", StringComparison.OrdinalIgnoreCase) ? dataUrl[5..].Split(';')[0].Split(',')[0].Trim().ToLowerInvariant() : "";
        return mime switch
        {
            "image/png" => ".png",
            "image/jpeg" or "image/jpg" => ".jpg",
            "image/webp" => ".webp",
            "image/gif" => ".gif",
            _ => "",
        };
    }

    private static string ImageSaveFilter(string ext) => ext switch
    {
        ".png" => "PNG 图片 (*.png)|*.png|所有文件|*.*",
        ".jpg" or ".jpeg" => "JPEG 图片 (*.jpg;*.jpeg)|*.jpg;*.jpeg|所有文件|*.*",
        ".webp" => "WebP 图片 (*.webp)|*.webp|所有文件|*.*",
        ".gif" => "GIF 图片 (*.gif)|*.gif|所有文件|*.*",
        _ => "所有文件|*.*",
    };

    private string SafeAssetPath(string relativePath)
    {
        var root = Path.GetFullPath(AssetsDirectory).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        var candidate = Path.GetFullPath(Path.Combine(AssetsDirectory, relativePath));
        if (!candidate.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("素材索引包含无效路径");
        return candidate;
    }

    private async Task PickImageFolderAsync()
    {
        try
        {
            var picker = new Microsoft.Win32.OpenFolderDialog
            {
                Title = "选择图片文件夹",
                Multiselect = false
            };
            if (picker.ShowDialog(this) != true) return;
            if (_webViewEnvironment is null) throw new InvalidOperationException("WebView2 环境尚未准备完成");
            var directoryHandle = _webViewEnvironment.CreateWebFileSystemDirectoryHandle(
                picker.FolderName,
                CoreWebView2FileSystemHandlePermission.ReadOnly);
            var folderName = Path.GetFileName(picker.FolderName.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar));
            var selectedFolder = picker.FolderName;
            var importedAssets = await Task.Run(() =>
            {
                var assets = new List<object>();
                foreach (var sourcePath in Directory.EnumerateFiles(selectedFolder, "*", SearchOption.AllDirectories))
                {
                    _shutdown.Token.ThrowIfCancellationRequested();
                    try
                    {
                        var mime = MimeFromExtension(Path.GetExtension(sourcePath));
                        var asset = StoreAssetFile(sourcePath, false);
                        assets.Add(new
                        {
                            relativePath = Path.GetRelativePath(selectedFolder, sourcePath).Replace('\\', '/'),
                            assetId = asset.Id,
                            asset.FileName,
                            mime
                        });
                    }
                    catch (InvalidDataException) { }
                }
                SaveAssets();
                return assets;
            }, _shutdown.Token);
            var payload = JsonSerializer.Serialize(new { type = "image-folder-selected", folderName, assets = importedAssets });
            CanvasView.CoreWebView2.PostWebMessageAsJson(payload, new List<object> { directoryHandle });
        }
        catch (Exception error)
        {
            Log($"[文件夹上传] 无法打开或读取文件夹。可能原因：目录权限不足或选择器异常。建议办法：换一个普通图片目录后重试。详细信息：{error.Message}", true);
            var payload = System.Text.Json.JsonSerializer.Serialize(new { type = "image-folder-error", error = error.Message });
            CanvasView.CoreWebView2.PostWebMessageAsJson(payload);
        }
    }


    private string CanvasNavigationUrl()
    {
        // index.html 修改时间戳参与 URL：界面文件一更新，导航地址就变化，绕开 WebView2 启发式缓存
        var version = Uri.EscapeDataString(_webUpdateManager?.ActiveVersion ?? "");
        var indexPath = Path.Combine(_contentRoot ?? AppContext.BaseDirectory, "index.html");
        var stamp = File.Exists(indexPath) ? File.GetLastWriteTimeUtc(indexPath).Ticks : 0;
        return $"{CanvasUrl}?web={version}&t={stamp}";
    }

    private void NavigateCanvas()
    {
        var navigationTimer = Stopwatch.StartNew();
        CanvasView.CoreWebView2.DOMContentLoaded += (_, _) =>
        {
            if (StartupOverlay.Visibility != Visibility.Visible) return;
            StartupOverlay.Visibility = Visibility.Collapsed;
            Log($"[启动性能] 页面结构已就绪并提前显示画布：{navigationTimer.ElapsedMilliseconds}ms", false);
        };
        CanvasView.CoreWebView2.NavigationCompleted += (_, e) =>
        {
            if (e.IsSuccess)
            {
                _canvasReady = true;
                StartupOverlay.Visibility = Visibility.Collapsed;
                Log($"[启动性能] 页面导航完成：{navigationTimer.ElapsedMilliseconds}ms", false);
                Log($"[画布] 加载完成：{CanvasUrl}", false);
            }
            else
            {
                StatusText.Text = "画布加载失败";
                Log($"[错误] 画布加载失败：{e.WebErrorStatus}", true);
            }
        };
        CanvasView.Source = new Uri(CanvasNavigationUrl());
    }

    private async Task<string> PortfolioDrawingSettingsAsync()
    {
        var raw=await CanvasView.ExecuteScriptAsync("JSON.stringify(window.canvasflowPortfolio?.settings())");
        return JsonSerializer.Deserialize<string>(raw) ?? throw new IOException("请重新启动 CanvasFlow 以加载共享绘图设置");
    }
    private async Task<string> GeneratePortfolioAsync(string body)
    {
        var id=Guid.NewGuid().ToString("N");
        var pending=new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        _portfolioDrawing[id]=pending;
        try {
            CanvasView.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new{type="portfolio:generate",requestId=id,args=JsonSerializer.Deserialize<JsonElement>(body)}));
            return await pending.Task.WaitAsync(TimeSpan.FromMinutes(15));
        } finally {_portfolioDrawing.Remove(id);}
    }

    private void OpenPortfolioTool()
    {
        if (_root is null || _contentRoot is null || _desktopApi is null) throw new InvalidOperationException("CanvasFlow 尚未初始化");
        _portfolioWindow ??= new PortfolioWindow(_root, File.Exists(Path.Combine(_contentRoot, "portfolio", "index.html")) ? _contentRoot : _root, _desktopApi, _desktopApi.Portfolio, _darkTheme, () => { if(WindowState == WindowState.Minimized) WindowState=WindowState.Normal; Show(); Activate(); }, PortfolioDrawingSettingsAsync, GeneratePortfolioAsync);
        _portfolioWindow.ShowAndActivate();
    }

    private void OpenScreenshotTool()
    {
        if (_root is null) throw new InvalidOperationException("CanvasFlow 数据目录尚未准备完成，请稍后重试。");
        if (_screenshotToolWindow is null)
        {
            _screenshotToolWindow = new ScreenshotToolWindow(_root);
            _screenshotToolWindow.GenerationRequested += EnqueueScreenshotGenerationAsync;
            _screenshotToolWindow.PromptLibraryChanged += NotifyPromptLibraryChangedAsync;
            _screenshotToolWindow.ApplyTheme(_darkTheme);
        }
        _screenshotToolWindow.ShowAndActivate();
        if (_canvasReady && CanvasView.CoreWebView2 is not null)
            CanvasView.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "screenshot:request-node-catalog" }));
    }

    private Task NotifyPromptLibraryChangedAsync()
    {
        if (!_canvasReady || CanvasView.CoreWebView2 is null) return Task.CompletedTask;
        CanvasView.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new
        {
            type = "screenshot:prompt-library-changed"
        }));
        return Task.CompletedTask;
    }

    private Task EnqueueScreenshotGenerationAsync(ScreenshotGenerationRequest request)
    {
        if (!_canvasReady || CanvasView.CoreWebView2 is null)
            throw new InvalidOperationException("主画板尚未加载完成，请稍后重试。");
        CanvasView.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new
        {
            type = "screenshot:enqueue",
            requestId = request.RequestId,
            imageDataUrl = request.ImageDataUrl,
            prompt = request.Prompt,
            model = request.Model,
            resolution = request.Resolution,
            quality = request.Quality,
            ratio = request.Ratio,
            count = request.Count,
            thumbnailDataUrl = request.ThumbnailDataUrl
            ,useCanvasNodeInput = request.UseCanvasNodeInput
            ,canvasNodeId = request.CanvasNodeId
        }));
        return Task.CompletedTask;
    }

    private void ShowFailure(Exception ex)
    {
        StatusText.Text = "启动失败";
        Log($"[错误] {ex.Message}", true);
        System.Windows.MessageBox.Show(ex.Message, "CanvasFlow 启动失败", MessageBoxButton.OK, MessageBoxImage.Error);
    }

    private void Log(string message, bool error)
    {
        var line = $"[{DateTime.Now:yyyy-MM-dd HH:mm:ss}] {(error ? "[错误] " : "")}{message}";
        Debug.WriteLine(line);
        if (_root is null) return;
        lock (_logLock)
        {
            File.AppendAllText(Path.Combine(_root, "data", "desktop.log"), line + Environment.NewLine, Encoding.UTF8);
        }
    }

    private async void MainWindow_Closing(object? sender, System.ComponentModel.CancelEventArgs e)
    {
        if (_shutdownComplete) return;
        e.Cancel = true;
        if (_saveRequestStarted) return;
        _saveRequestStarted = true;

        if (_portfolioWindow is not null)
        {
            try {
                if(await _portfolioWindow.IsBusyAsync()) throw new IOException("作品集仍有绘图任务，请完成后再退出 CanvasFlow。");
                await _portfolioWindow.FlushAsync();
            } catch(Exception error) { _saveRequestStarted=false; System.Windows.MessageBox.Show(this,error.Message,"作品集保存",MessageBoxButton.OK,MessageBoxImage.Warning); return; }
        }
        var saveResult = await RequestPageSaveAsync();
        if (!saveResult.Ok)
        {
            _saveRequestStarted = false;
            Show();
            Activate();
            System.Windows.MessageBox.Show(
                $"项目没有成功保存，因此CanvasFlow没有退出。\n\n可能原因：数据目录无写入权限或页面暂时无响应。\n建议办法：确认磁盘和目录权限后再次关闭。\n\n详细信息：{saveResult.Error}",
                "CanvasFlow 保存失败",
                MessageBoxButton.OK,
                MessageBoxImage.Warning);
            return;
        }

        Hide();
        _screenshotToolWindow?.ShutdownWindow();
        _portfolioWindow?.Shutdown();
        _desktopBridge?.Dispose();
        _browserTaskBridge?.Dispose();
        _shutdown.Cancel();
        _shutdownComplete = true;
        Environment.Exit(0);
    }

    private async Task<(bool Ok, string Error)> RequestPageSaveAsync()
    {
        if (!_canvasReady || CanvasView.CoreWebView2 is null) return (true, "");
        _pageSaveCompletion = new TaskCompletionSource<(bool Ok, string Error)>(TaskCreationOptions.RunContinuationsAsynchronously);
        var requestId = $"close_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}";
        CanvasView.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new
        {
            type = "desktop-save-request",
            requestId,
            reason = "window-close"
        }));
        var completed = await Task.WhenAny(_pageSaveCompletion.Task, Task.Delay(TimeSpan.FromSeconds(15)));
        if (completed != _pageSaveCompletion.Task)
        {
            _pageSaveCompletion = null;
            return (false, "等待页面保存确认超过15秒");
        }
        var result = await _pageSaveCompletion.Task;
        _pageSaveCompletion = null;
        return result;
    }

}
