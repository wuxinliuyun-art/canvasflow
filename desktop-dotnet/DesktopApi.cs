using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Collections.Concurrent;
using Microsoft.Win32;

namespace CanvasFlow.Desktop;

internal sealed record DesktopApiResponse(int Status, string Body, string ContentType = "application/json;charset=utf-8");

internal sealed class DesktopApi
{
    private PortfolioStore? _portfolioStore;
    internal PortfolioStore Portfolio => _portfolioStore ??= new PortfolioStore(_root, () => { var content = _getContentRoot(); return string.IsNullOrWhiteSpace(content) || !File.Exists(Path.Combine(content, "portfolio", "default-state.json")) ? _root : content; });
    private const int MaxBodyCharacters = 180 * 1024 * 1024;
    private const string AgtokenBaseUrl = "https://agtoken.vip";
    private static readonly string[] ApiBaseUrls = [
        "https://api.apib.ai", "https://api.aiuxu.com", "https://api.aishuch.com", "https://api.apimart.ai"
    ];
    private static readonly HashSet<string> TrustedImageHosts = new(StringComparer.OrdinalIgnoreCase)
    {
        "getapib.org"
    };
    private readonly string _root;
    private readonly Action<string, bool> _log;
    private readonly Func<string> _getApiKey;
    private readonly Func<string> _getAgtokenKey;
    // 自定义对话站点按槽名取 key（"chatcustom:<siteId>"，与 server.js secretProvider 槽名约定一致）
    private readonly Func<string, string> _getCustomKey;
    private readonly Func<string> _getContentRoot;
    private readonly Action _focusCanvas;
    private readonly Func<string, string, byte[], string>? _registerGeneratedExport;
    private readonly HttpClient _http;
    private readonly HttpClient _agtokenHttp;
    private readonly string _version;
    private readonly WebUpdateManager _webUpdateManager;
    private readonly ComfyUiApi _comfyUiApi;
    private JsonObject? _releaseCache;
    private DateTimeOffset _releaseCacheAt;

    public DesktopApi(string root, Action<string, bool> log, Func<string> getApiKey, WebUpdateManager webUpdateManager, Func<string>? getAgtokenKey = null, Func<string>? getContentRoot = null, Action? focusCanvas = null, Func<string, string>? getCustomKey = null, Func<string, string, byte[], string>? registerGeneratedExport = null)
    {
        _root = Path.GetFullPath(root);
        _log = log;
        _getApiKey = getApiKey;
        _getAgtokenKey = getAgtokenKey ?? (() => "");
        _getCustomKey = getCustomKey ?? (_ => "");
        // 界面热更新会把 cep-panel 面板源文件带进内容根，安装面板时必须优先取内容根里的版本
        _getContentRoot = getContentRoot ?? (() => "");
        _focusCanvas = focusCanvas ?? (() => { });
        _webUpdateManager = webUpdateManager;
        _comfyUiApi = new ComfyUiApi(_root);
        _registerGeneratedExport = registerGeneratedExport;
        _http = new HttpClient(new HttpClientHandler
        {
            AllowAutoRedirect = false,
            AutomaticDecompression = DecompressionMethods.All
        }) { Timeout = TimeSpan.FromSeconds(120) };
        // agtoken 为同步接口，官方建议超时上限 600 秒
        _agtokenHttp = new HttpClient(new SocketsHttpHandler
        {
            AllowAutoRedirect = false,
            ConnectTimeout = TimeSpan.FromSeconds(30),
            PooledConnectionLifetime = TimeSpan.FromMinutes(5),
            PooledConnectionIdleTimeout = TimeSpan.FromSeconds(30),
            AutomaticDecompression = DecompressionMethods.All
        }) { Timeout = TimeSpan.FromSeconds(600) };
        _version = ReadVersion();
        _http.DefaultRequestHeaders.UserAgent.ParseAdd($"CanvasFlow/{_version}");
    }

    public async Task<object> ApplyLatestWebUpdateAsync(CancellationToken cancellationToken)
    {
        if (_releaseCache is null || DateTimeOffset.UtcNow - _releaseCacheAt >= TimeSpan.FromMinutes(10))
            await CheckForUpdatesAsync(cancellationToken);
        var webAsset = _releaseCache?["webAsset"] as JsonObject ?? throw new InvalidOperationException("当前 Release 没有可用的界面热更新包，请下载完整安装包");
        var version = _releaseCache?["latestVersion"]?.GetValue<string>() ?? "";
        var url = webAsset["url"]?.GetValue<string>() ?? "";
        var digest = webAsset["digest"]?.GetValue<string>() ?? "";
        var result = await _webUpdateManager.DownloadAndApplyAsync(url, digest, version, cancellationToken);
        if (_releaseCache is not null)
        {
            _releaseCache["currentVersion"] = _webUpdateManager.ActiveVersion;
            _releaseCache["hasUpdate"] = false;
        }
        return result;
    }

    public Task<DesktopApiResponse> HandleAsync(string method, string pathAndQuery, string body, string apiKey, CancellationToken cancellationToken)
    {
        if (body.Length > MaxBodyCharacters) return Task.FromResult(Json(413, new { error = "请求内容超过128MB限制" }));
        var uri = new Uri("https://canvasflow.local" + (pathAndQuery.StartsWith('/') ? pathAndQuery : "/" + pathAndQuery));
        if (uri.AbsolutePath.StartsWith("/api/portfolio/", StringComparison.Ordinal)) return Task.Run(() => Portfolio.Handle(method.ToUpperInvariant(), uri.AbsolutePath["/api/portfolio".Length..], body), cancellationToken);
        if (IsNetworkRoute(uri.AbsolutePath)) return HandleNetworkAsync(method.ToUpperInvariant(), uri, body, apiKey, cancellationToken);
        return Task.Run(() => HandleLocal(method.ToUpperInvariant(), pathAndQuery, body), cancellationToken);
    }

    private static bool IsNetworkRoute(string path) => path is "/api/generate" or "/api/midjourney/generate" or "/api/models" or "/api/balance" or "/api/download-image" or "/api/update/check"
        or "/api/agtoken/generate" or "/api/agtoken/edits" or "/api/agtoken/models"
        or "/api/agtoken/video-generate" or "/api/agtoken/seedance-task" or "/api/apimart/video-generate" or "/api/apimart/video-upload" or "/api/download-video"
        or "/api/chat/completions" or "/api/chat-custom/models"
        or "/api/comfyui/config" or "/api/comfyui/test" or "/api/comfyui/workflows/import" or "/api/comfyui/workflows/update" or "/api/comfyui/workflows/delete" or "/api/comfyui/workflows/reorder" or "/api/comfyui/workflows/user-list" or "/api/comfyui/object-info" or "/api/comfyui/run" or "/api/comfyui/cancel"
        or "/api/browser-transfer" or "/api/browser-task/cancel" or "/api/browser-task/pending" or "/api/browser-task" or "/api/browser-task/next" or "/api/browser-task/result"
        || path.StartsWith("/api/task/", StringComparison.Ordinal)
        || path.StartsWith("/api/agtoken/video-task/", StringComparison.Ordinal)
        || path.StartsWith("/api/agtoken/seedance-task/", StringComparison.Ordinal)
        || path.StartsWith("/api/apimart/video-task/", StringComparison.Ordinal)
        || path.StartsWith("/api/browser-task/status/", StringComparison.Ordinal)
        || path.StartsWith("/api/comfyui/status/", StringComparison.Ordinal);
        

    // 浏览器生图任务队列(内存态):前端 push → 浏览器扩展内容脚本 claim/result,前端轮询 status。
    // 任务/结果 10 分钟过期,与 server.js 的同名端点行为逐项一致。
    private static readonly ConcurrentDictionary<string, JsonObject> BrowserTasks = new();
    private const int BrowserTaskTtlMinutes = 10;
    private static readonly object BrowserTaskClaimLock = new();

    private static string NormalizeBrowserOrigin(string value)
    {
        var raw = (value ?? "").Trim();
        if (raw.Length == 0) return "";
        if (!raw.StartsWith("http", StringComparison.OrdinalIgnoreCase)) raw = "https://" + raw;
        return Uri.TryCreate(raw, UriKind.Absolute, out var parsed) ? $"{parsed.Scheme}://{parsed.Host}" : "";
    }

    private static bool BrowserSiteMatches(string site, string origin)
    {
        if (string.IsNullOrWhiteSpace(origin)) return false;
        var wanted = (site ?? "").Trim().ToLowerInvariant();
        if (wanted.Length == 0) return false;
        var allowed = wanted switch
        {
            "gemini" => new[] { "https://gemini.google.com" },
            "chatgpt" => new[] { "https://chatgpt.com", "https://chat.openai.com" },
            _ => null,
        };
        if (allowed is not null) return allowed.Any(item => item == origin);
        return NormalizeBrowserOrigin(wanted) == origin;
    }

    private static void PurgeBrowserTasks()
    {
        var now = DateTimeOffset.UtcNow;
        foreach (var (id, task) in BrowserTasks)
        {
            var createdAt = task.TryGetPropertyValue("createdAt", out var createdNode) ? createdNode?.GetValue<long>() ?? 0 : 0;
            var claimedAt = task.TryGetPropertyValue("claimedAt", out var claimedNode) ? claimedNode?.GetValue<long>() ?? 0 : 0;
            long finishedAt = 0;
            if (task.TryGetPropertyValue("result", out var resultNode) && resultNode is JsonObject resultObject
                && resultObject.TryGetPropertyValue("finishedAt", out var finishedNode)) finishedAt = finishedNode?.GetValue<long>() ?? 0;
            var status = task.TryGetPropertyValue("status", out var statusNode) ? statusNode?.GetValue<string>() : null;
            var baseline = status switch
            {
                "pending" => createdAt,
                "running" => claimedAt > 0 ? claimedAt : createdAt,
                _ => finishedAt > 0 ? finishedAt : createdAt,
            };
            if (baseline > 0 && now.ToUnixTimeMilliseconds() - baseline > BrowserTaskTtlMinutes * 60_000L) BrowserTasks.TryRemove(id, out _);
        }
    }

    private async Task<DesktopApiResponse> HandleNetworkAsync(string method, Uri requestUri, string body, string apiKey, CancellationToken cancellationToken)
    {
        try
        {
            var path = requestUri.AbsolutePath;
            if (path.StartsWith("/api/comfyui/", StringComparison.Ordinal)) return await _comfyUiApi.HandleAsync(method, requestUri, body, cancellationToken);
            if (method == "GET" && path == "/api/update/check") return await CheckForUpdatesAsync(cancellationToken);
            if (method == "POST" && path == "/api/download-image") return await DownloadImageAsync(body, cancellationToken);
            if (method == "POST" && path is "/api/generate" or "/api/midjourney/generate")
            {
                var payload = JsonNode.Parse(body)?.AsObject() ?? throw new InvalidDataException("生成参数为空");
                payload.Remove("_apiKey");
                return await ProxyApiAsync(HttpMethod.Post, path == "/api/midjourney/generate" ? "/v1/midjourney/generations" : "/v1/images/generations", payload.ToJsonString(), cancellationToken);
            }
            if (method == "GET" && path.StartsWith("/api/task/", StringComparison.Ordinal))
            {
                var taskId = Uri.UnescapeDataString(path["/api/task/".Length..]);
                if (!Regex.IsMatch(taskId, @"^[A-Za-z0-9._:-]{1,200}$")) throw new InvalidDataException("任务编号格式不正确");
                return await ProxyApiAsync(HttpMethod.Get, "/v1/tasks/" + Uri.EscapeDataString(taskId), null, cancellationToken);
            }
            if (method == "GET" && path == "/api/models") return await ProxyApiAsync(HttpMethod.Get, "/v1/models", null, cancellationToken, apiKey);
            if (method == "GET" && path == "/api/balance") return await ProxyApiAsync(HttpMethod.Get, "/v1/balance", null, cancellationToken, apiKey);
            if (method == "POST" && path is "/api/agtoken/generate" or "/api/agtoken/edits")
            {
                var payload = JsonNode.Parse(body)?.AsObject() ?? throw new InvalidDataException("生成参数为空");
                var payloadKey = payload.TryGetPropertyValue("_apiKey", out var keyNode) ? keyNode?.GetValue<string>() ?? "" : "";
                payload.Remove("_apiKey");
                var upstreamPath = path == "/api/agtoken/generate" ? "/v1/images/generations" : "/v1/images/edits";
                var upstreamKey = string.IsNullOrWhiteSpace(payloadKey) ? apiKey : payloadKey;
                // CEP 面板桥请求可能不带 key：回落到桌面端已保存的 agtoken key
                if (string.IsNullOrWhiteSpace(upstreamKey)) upstreamKey = _getAgtokenKey();
                return await ProxyAgtokenAsync(HttpMethod.Post, upstreamPath, payload.ToJsonString(), upstreamKey, cancellationToken);
            }
            if (method == "GET" && path == "/api/agtoken/models")
            {
                var fallbackKey = string.IsNullOrWhiteSpace(apiKey) ? _getAgtokenKey() : apiKey;
                return await ProxyAgtokenAsync(HttpMethod.Get, "/v1/models", null, fallbackKey, cancellationToken);
            }
            if (method == "POST" && path == "/api/agtoken/video-generate")
            {
                // AI 视频节点：统一视频接口提交，透传请求体不做字段转换
                var payload = JsonNode.Parse(body)?.AsObject() ?? throw new InvalidDataException("视频生成参数为空");
                var payloadKey = payload.TryGetPropertyValue("_apiKey", out var videoKeyNode) ? videoKeyNode?.GetValue<string>() ?? "" : "";
                payload.Remove("_apiKey");
                var upstreamKey = string.IsNullOrWhiteSpace(payloadKey) ? apiKey : payloadKey;
                if (string.IsNullOrWhiteSpace(upstreamKey)) upstreamKey = _getAgtokenKey();
                return await ProxyAgtokenAsync(HttpMethod.Post, "/v1/video/generations", payload.ToJsonString(), upstreamKey, cancellationToken);
            }
            if (method == "GET" && path.StartsWith("/api/agtoken/video-task/", StringComparison.Ordinal))
            {
                var videoTaskId = Uri.UnescapeDataString(path["/api/agtoken/video-task/".Length..]);
                if (!Regex.IsMatch(videoTaskId, @"^[A-Za-z0-9._:-]{1,200}$")) throw new InvalidDataException("任务编号格式不正确");
                var taskKey = string.IsNullOrWhiteSpace(apiKey) ? _getAgtokenKey() : apiKey;
                return await ProxyAgtokenAsync(HttpMethod.Get, "/v1/video/generations/" + Uri.EscapeDataString(videoTaskId), null, taskKey, cancellationToken);
            }
            if (method == "POST" && path == "/api/agtoken/seedance-task")
            {
                // AI 视频节点（agtoken Seedance 兼容接口，带参考视频的任务专用）：火山方舟同构，透传不做字段转换；
                // content[] 多模态素材由前端构造，模型名用 compatModel 全名
                var seedancePayload = JsonNode.Parse(body)?.AsObject() ?? throw new InvalidDataException("视频生成参数为空");
                var seedancePayloadKey = seedancePayload.TryGetPropertyValue("_apiKey", out var seedanceKeyNode) ? seedanceKeyNode?.GetValue<string>() ?? "" : "";
                seedancePayload.Remove("_apiKey");
                var seedanceUpstreamKey = string.IsNullOrWhiteSpace(seedancePayloadKey) ? apiKey : seedancePayloadKey;
                if (string.IsNullOrWhiteSpace(seedanceUpstreamKey)) seedanceUpstreamKey = _getAgtokenKey();
                return await ProxyAgtokenAsync(HttpMethod.Post, "/api/v3/contents/generations/tasks", seedancePayload.ToJsonString(), seedanceUpstreamKey, cancellationToken);
            }
            if (method == "GET" && path.StartsWith("/api/agtoken/seedance-task/", StringComparison.Ordinal))
            {
                // 兼容接口任务号形如 task_xxx（含下划线），校验正则比统一接口的多放行 _
                var seedanceTaskId = Uri.UnescapeDataString(path["/api/agtoken/seedance-task/".Length..]);
                if (!Regex.IsMatch(seedanceTaskId, @"^[A-Za-z0-9._:\-_]{1,200}$")) throw new InvalidDataException("任务编号格式不正确");
                var seedanceTaskKey = string.IsNullOrWhiteSpace(apiKey) ? _getAgtokenKey() : apiKey;
                return await ProxyAgtokenAsync(HttpMethod.Get, "/api/v3/contents/generations/tasks/" + Uri.EscapeDataString(seedanceTaskId), null, seedanceTaskKey, cancellationToken);
            }
            if (method == "POST" && path == "/api/apimart/video-generate")
            {
                // AI 视频节点（apimart）：统一视频接口提交，带镜像 failover，透传请求体不做字段转换
                var payload = JsonNode.Parse(body)?.AsObject() ?? throw new InvalidDataException("视频生成参数为空");
                var apimartPayloadKey = payload.TryGetPropertyValue("_apiKey", out var apimartKeyNode) ? apimartKeyNode?.GetValue<string>() ?? "" : "";
                payload.Remove("_apiKey");
                // ProxyApiAsync 内部对空 key 自动回落 _getApiKey()（apimart 槽）
                var apimartKey = string.IsNullOrWhiteSpace(apimartPayloadKey) ? apiKey : apimartPayloadKey;
                return await ProxyApiAsync(HttpMethod.Post, "/v1/videos/generations", payload.ToJsonString(), cancellationToken, apimartKey);
            }
            if (method == "GET" && path.StartsWith("/api/apimart/video-task/", StringComparison.Ordinal))
            {
                // 与绘图任务同一统一查询端点 /v1/tasks/{task_id}；任务号形如 task_01J9…（含下划线）
                var apimartTaskId = Uri.UnescapeDataString(path["/api/apimart/video-task/".Length..]);
                if (!Regex.IsMatch(apimartTaskId, @"^[A-Za-z0-9._:\-_]{1,200}$")) throw new InvalidDataException("任务编号格式不正确");
                return await ProxyApiAsync(HttpMethod.Get, "/v1/tasks/" + Uri.EscapeDataString(apimartTaskId), null, cancellationToken);
            }
            if (method == "POST" && path == "/api/apimart/video-upload")
            {
                // 视频引用上传：本地参考视频换 apimart 公网 URL（3 天档，免费额度内免费）。
                // 与 server.js 同名路由逐项对齐：body {filePath}（读盘，文件原地不动）或 {fileName, base64}
                //（浏览器拖拽拿不到路径，读内存上传）；文件字节不落盘、不进存档。单上游直连，无镜像。
                return await UploadVideoReferenceAsync(body, apiKey, cancellationToken);
            }
            if (method == "POST" && path == "/api/download-video") return await DownloadVideoAsync(body, cancellationToken);
            if (method == "POST" && path == "/api/chat/completions")
            {
                // AI 对话：按 apiType 分槽透传（apimart 走 /api/v1 前缀 + 镜像 failover，agtoken 走标准 /v1），
                // 两家请求格式互不转换；响应的 {code,data} 包装由前端解包
                var payload = JsonNode.Parse(body)?.AsObject() ?? throw new InvalidDataException("对话参数为空");
                var apiType = payload.TryGetPropertyValue("apiType", out var chatTypeNode) ? chatTypeNode?.GetValue<string>() ?? "" : "";
                payload.Remove("apiType");
                var payloadKey = payload.TryGetPropertyValue("_apiKey", out var chatKeyNode) ? chatKeyNode?.GetValue<string>() ?? "" : "";
                payload.Remove("_apiKey");
                // 对话是同步长请求（推理模型可达数分钟），统一走 600 秒客户端
                if (apiType == "agtoken")
                {
                    var upstreamKey = string.IsNullOrWhiteSpace(payloadKey) ? _getAgtokenKey() : payloadKey;
                    return await ProxyAgtokenAsync(HttpMethod.Post, "/v1/chat/completions", payload.ToJsonString(), upstreamKey, cancellationToken);
                }
                if (apiType == "custom")
                {
                    // 自定义 OpenAI 兼容站点：Base URL/站点号随 payload.__chatCustom 携带（转发前必须移除），
                    // key 优先 body _apiKey（前端两种模式都带），桌面 secrets 兜底走 "chatcustom:<siteId>" 槽
                    string customBaseUrl = "";
                    string customSiteId = "";
                    if (payload.TryGetPropertyValue("__chatCustom", out var customNode) && customNode is JsonObject customObj)
                    {
                        customBaseUrl = customObj.TryGetPropertyValue("baseUrl", out var baseUrlNode) ? baseUrlNode?.GetValue<string>() ?? "" : "";
                        customSiteId = customObj.TryGetPropertyValue("siteId", out var siteIdNode) ? siteIdNode?.GetValue<string>() ?? "" : "";
                    }
                    payload.Remove("__chatCustom");
                    var customKey = string.IsNullOrWhiteSpace(payloadKey) ? _getCustomKey("chatcustom:" + customSiteId) : payloadKey;
                    var target = NormalizeCustomChatBaseUrl(customBaseUrl);
                    return await ProxyCustomAsync(HttpMethod.Post, target + "/chat/completions", payload.ToJsonString(), customKey, cancellationToken);
                }
                return await ProxyApiAsync(HttpMethod.Post, "/api/v1/chat/completions", payload.ToJsonString(), cancellationToken, httpClient: _agtokenHttp);
            }
            if (method == "POST" && path == "/api/chat-custom/models")
            {
                // 自定义 OpenAI 兼容站点：拉取模型列表（GET {baseUrl}/models），供设置面板自动填充
                var payload = JsonNode.Parse(body)?.AsObject() ?? throw new InvalidDataException("参数为空");
                var baseUrl = NormalizeCustomChatBaseUrl(payload.TryGetPropertyValue("baseUrl", out var modelsBaseUrlNode) ? modelsBaseUrlNode?.GetValue<string>() : null);
                var siteId = payload.TryGetPropertyValue("siteId", out var modelsSiteIdNode) ? modelsSiteIdNode?.GetValue<string>() ?? "" : "";
                var payloadKey = payload.TryGetPropertyValue("_apiKey", out var modelsKeyNode) ? modelsKeyNode?.GetValue<string>() ?? "" : "";
                var upstreamKey = string.IsNullOrWhiteSpace(payloadKey) ? _getCustomKey("chatcustom:" + siteId) : payloadKey;
                return await ProxyCustomAsync(HttpMethod.Get, baseUrl + "/models", null, upstreamKey, cancellationToken);
            }
            if (path == "/api/browser-transfer" && method == "POST")
            {
                var result = BrowserImageTransfer.Handle(body);
                var payload = JsonNode.Parse(body)?.AsObject();
                if (payload?["action"]?.GetValue<string>() == "send" && payload["autoFocus"]?.GetValue<bool>() == true) _focusCanvas();
                return Json(200, result);
            }
            if (path == "/api/browser-task" && method == "POST")
            {
                var payload = JsonNode.Parse(body)?.AsObject() ?? throw new InvalidDataException("任务参数为空");
                var site = payload.TryGetPropertyValue("site", out var siteNode) ? siteNode?.GetValue<string>() ?? "" : "";
                if (string.IsNullOrWhiteSpace(site)) throw new InvalidDataException("缺少站点");
                var taskId = $"bt-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds():x}-{Random.Shared.NextInt64(0xfffff):x5}";
                var images = new JsonArray();
                if (payload.TryGetPropertyValue("images", out var imagesNode) && imagesNode is JsonArray imageArray)
                {
                    foreach (var item in imageArray)
                    {
                        var url = item?.GetValue<string>() ?? "";
                        if (url.StartsWith("data:image/", StringComparison.Ordinal)) images.Add(url);
                        if (images.Count >= 4) break;
                    }
                }
                BrowserTasks[taskId] = new JsonObject
                {
                    ["id"] = taskId,
                    ["kind"] = payload["kind"]?.GetValue<string>() == "text" ? "text" : "image",
                    ["site"] = site,
                    ["pageUrl"] = payload["pageUrl"]?.GetValue<string>() ?? "",
                    ["newConversation"] = payload["newConversation"]?.GetValue<bool>() == true,
                    ["prompt"] = payload.TryGetPropertyValue("prompt", out var promptNode) ? promptNode?.GetValue<string>() ?? "" : "",
                    ["images"] = images,
                    ["status"] = "pending",
                    ["createdAt"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                };
                PurgeBrowserTasks();
                return Json(200, new { taskId });
            }
            if (path == "/api/browser-task/pending" && method == "GET")
            {
                PurgeBrowserTasks();
                var tasks = BrowserTasks.Values.Where(task => task["status"]?.GetValue<string>() == "pending").OrderBy(task => task["createdAt"]?.GetValue<long>() ?? 0)
                    .Select(task => new { id = task["id"]?.GetValue<string>(), kind = task["kind"]?.GetValue<string>() ?? "image", site = task["site"]?.GetValue<string>(), pageUrl = task["pageUrl"]?.GetValue<string>() ?? "", newConversation = task["newConversation"]?.GetValue<bool>() == true }).ToArray();
                return Json(200, new { tasks });
            }
            if (path == "/api/browser-task/next" && method == "GET")
            {
                PurgeBrowserTasks();
                var origin = NormalizeBrowserOrigin(requestUri.Query.StartsWith("?origin=", StringComparison.Ordinal)
                    ? Uri.UnescapeDataString(requestUri.Query["?origin=".Length..])
                    : "");
                JsonObject? found = null;
                lock (BrowserTaskClaimLock)
                foreach (var task in BrowserTasks.Values.OrderBy(item => item["createdAt"]?.GetValue<long>() ?? 0))
                {
                    var status = task.TryGetPropertyValue("status", out var statusNode) ? statusNode?.GetValue<string>() : null;
                    var site = task.TryGetPropertyValue("site", out var siteNode) ? siteNode?.GetValue<string>() ?? "" : "";
                    if (BrowserTasks.Values.Any(item => item["status"]?.GetValue<string>() == "running")) break;
                    if (status != "pending") continue;
                    if (!BrowserSiteMatches(site, origin)) break;
                    lock (task) { if ((task["status"]?.GetValue<string>()) == "pending") { task["status"] = "running"; task["claimedAt"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(); found = task; } }
                    break;
                }
                if (found is null) return Json(200, new { task = (string?)null });
                return Json(200, new
                {
                    task = new
                    {
                        id = found["id"]?.GetValue<string>(),
                        kind = found["kind"]?.GetValue<string>() ?? "image",
                        site = found["site"]?.GetValue<string>(),
                        prompt = found["prompt"]?.GetValue<string>(),
                        images = found["images"]?.DeepClone(),
                    }
                });
            }
            if (path == "/api/browser-task/cancel" && method == "POST")
            {
                var id = JsonNode.Parse(body)?["taskId"]?.GetValue<string>() ?? "";
                if (BrowserTasks.TryGetValue(id, out var task)) lock (task) { if (task["status"]?.GetValue<string>() == "pending") task["status"] = "cancelled"; }
                return Json(200, new { ok = true });
            }
            if (path == "/api/browser-task/result" && method == "POST")
            {
                var payload = JsonNode.Parse(body)?.AsObject() ?? throw new InvalidDataException("结果参数为空");
                var taskId = payload.TryGetPropertyValue("taskId", out var idNode) ? idNode?.GetValue<string>() ?? "" : "";
                if (!BrowserTasks.TryGetValue(taskId, out var task)) throw new InvalidDataException("任务不存在或已过期");
                var ok = payload.TryGetPropertyValue("ok", out var okNode) && okNode?.GetValue<bool>() == true;
                lock (task)
                {
                    task["status"] = ok ? "completed" : "failed";
                    var result = new JsonObject { ["finishedAt"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() };
                    if (ok)
                    {
                        var images = new JsonArray();
                        if (payload.TryGetPropertyValue("images", out var resultImages) && resultImages is JsonArray resultArray)
                            foreach (var item in resultArray)
                            {
                                var url = item?.GetValue<string>() ?? "";
                                if (url.StartsWith("data:image/", StringComparison.Ordinal)) images.Add(url);
                            }
                        result["images"] = images;
                        result["text"] = payload.TryGetPropertyValue("text", out var textNode) ? textNode?.GetValue<string>() ?? "" : "";
                    }
                    else
                    {
                        result["error"] = payload.TryGetPropertyValue("error", out var errorNode) ? errorNode?.GetValue<string>() ?? "" : "浏览器生成失败";
                    }
                    task["result"] = result;
                }
                return Json(200, new { ok = true });
            }
            if (path.StartsWith("/api/browser-task/status/", StringComparison.Ordinal) && method == "GET")
            {
                PurgeBrowserTasks();
                var taskId = path["/api/browser-task/status/".Length..];
                if (!BrowserTasks.TryGetValue(taskId, out var task)) return Json(200, new { status = "expired" });
                var status = task["status"]?.GetValue<string>() ?? "pending";
                if (status is "completed" or "failed")
                {
                    var result = task["result"] as JsonObject;
                    var response = result?.DeepClone() as JsonObject ?? new JsonObject();
                    response["status"] = status;
                    return Json(200, response);
                }
                return Json(200, new { status });
            }
            return Json(405, new { error = "请求方法不受支持" });
        }
        catch (Exception error)
        {
            _log($"[联网接口] 请求失败：{method} {requestUri.AbsolutePath}。详细信息：{DescribeException(error)}", true);
            return Json(502, new { error = new { code = 502, message = "联网请求失败: " + DescribeException(error) } });
        }
    }

    // SSL/代理类失败的真实原因通常在内层异常（如握手被重置、超时），只记外层 Message 会得到无用的 "see inner exception"
    private static string DescribeException(Exception error)
    {
        var messages = new List<string>();
        for (var current = (Exception?)error; current is not null; current = current.InnerException)
        {
            var message = current.Message?.Trim() ?? "";
            if (message.Length > 0 && (messages.Count == 0 || !string.Equals(messages[^1], message, StringComparison.Ordinal)))
                messages.Add(message);
        }
        return messages.Count > 0 ? string.Join(" ← ", messages) : error.GetType().Name;
    }

    private async Task<DesktopApiResponse> ProxyApiAsync(HttpMethod method, string apiPath, string? body, CancellationToken cancellationToken, string apiKey = "", HttpClient? httpClient = null)
    {
        Exception? lastError = null;
        DesktopApiResponse? lastRetryableResponse = null;
        foreach (var baseUrl in ApiBaseUrls)
        {
            try
            {
                using var request = new HttpRequestMessage(method, baseUrl + apiPath);
                request.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", string.IsNullOrWhiteSpace(apiKey) ? _getApiKey() : apiKey.Trim());
                if (body is not null) request.Content = new StringContent(body, Encoding.UTF8, "application/json");
                using var response = await (httpClient ?? _http).SendAsync(request, HttpCompletionOption.ResponseContentRead, cancellationToken);
                var responseBody = await response.Content.ReadAsStringAsync(cancellationToken);
                var result = new DesktopApiResponse((int)response.StatusCode, responseBody, response.Content.Headers.ContentType?.ToString() ?? "application/json");
                if (result.Status is 500 or 502 or 503 or 504)
                {
                    lastRetryableResponse = result;
                    _log($"[AI代理] {baseUrl}{apiPath} -> {result.Status}，尝试备用地址", true);
                    continue;
                }
                _log($"[AI代理] {baseUrl}{apiPath} -> {result.Status}", false);
                return result;
            }
            catch (Exception error) when (error is HttpRequestException or TaskCanceledException)
            {
                lastError = error;
                _log($"[AI代理] {baseUrl}{apiPath} 连接失败，尝试备用地址：{error.Message}", true);
            }
        }
        if (lastRetryableResponse is not null) return lastRetryableResponse;
        throw lastError ?? new HttpRequestException("所有API地址均不可达");
    }

    // agtoken 与 APIMart 请求格式彼此独立：单上游、不回退 APIMart Key、600 秒超时
    private async Task<DesktopApiResponse> ProxyAgtokenAsync(HttpMethod method, string apiPath, string? body, string apiKey, CancellationToken cancellationToken)
    {
        for (var attempt = 0; ; attempt++)
        {
            try
            {
                using var request = new HttpRequestMessage(method, AgtokenBaseUrl + apiPath);
                request.Version = HttpVersion.Version11;
                request.VersionPolicy = HttpVersionPolicy.RequestVersionExact;
                request.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", apiKey.Trim());
                if (body is not null) request.Content = new StringContent(body, Encoding.UTF8, "application/json");
                using var response = await _agtokenHttp.SendAsync(request, HttpCompletionOption.ResponseContentRead, cancellationToken);
                var responseBody = await response.Content.ReadAsStringAsync(cancellationToken);
                _log($"[AGToken代理] {apiPath} -> {(int)response.StatusCode}", false);
                return new DesktopApiResponse((int)response.StatusCode, responseBody, response.Content.Headers.ContentType?.ToString() ?? "application/json");
            }
            catch (HttpRequestException error) when (attempt == 0 && !cancellationToken.IsCancellationRequested && AgtokenTransport.CanRetry(error))
            {
                _log($"[AGToken代理] {apiPath} TLS 握手中断，尚未发送业务请求，1 秒后重试一次。类别={error.HttpRequestError}", false);
                await Task.Delay(1000, cancellationToken);
            }
            catch (Exception error) when (error is HttpRequestException or TaskCanceledException)
            {
                if (cancellationToken.IsCancellationRequested) throw;
                _log($"[AGToken代理] {apiPath} 失败，类别={(error is HttpRequestException httpError ? httpError.HttpRequestError.ToString() : "Timeout")}，尝试次数={attempt + 1}", true);
                throw new HttpRequestException(AgtokenTransport.FailureMessage(error), error);
            }
        }
    }

    // 自定义站点 Base URL 规整：去空白与尾部斜杠，校验 http/https（与 server.js normalizeCustomChatBaseUrl 语义一致）
    private static string NormalizeCustomChatBaseUrl(string? raw)
    {
        var baseUrl = (raw ?? "").Trim().TrimEnd('/');
        if (baseUrl.Length == 0
            || !Uri.TryCreate(baseUrl, UriKind.Absolute, out var uri)
            || (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps))
            throw new InvalidDataException("自定义接口地址无效：需以 http:// 或 https:// 开头，并填到 /v1 一级");
        return baseUrl;
    }

    // 自定义 OpenAI 兼容站点直连：不走镜像列表，按用户配置的 Base URL 原样发。
    // 固定 HTTP/1.1 的理由同 ProxyAgtokenAsync（部分网关/代理在 HTTP/2 长响应结束前关闭流）；复用 600 秒客户端。
    private async Task<DesktopApiResponse> ProxyCustomAsync(HttpMethod method, string targetUrl, string? body, string apiKey, CancellationToken cancellationToken)
    {
        try
        {
            using var request = new HttpRequestMessage(method, targetUrl);
            request.Version = HttpVersion.Version11;
            request.VersionPolicy = HttpVersionPolicy.RequestVersionExact;
            if (!string.IsNullOrWhiteSpace(apiKey)) request.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", apiKey.Trim());
            if (body is not null) request.Content = new StringContent(body, Encoding.UTF8, "application/json");
            using var response = await _agtokenHttp.SendAsync(request, HttpCompletionOption.ResponseContentRead, cancellationToken);
            var responseBody = await response.Content.ReadAsStringAsync(cancellationToken);
            _log($"[自定义对话] {targetUrl} -> {(int)response.StatusCode}", false);
            return new DesktopApiResponse((int)response.StatusCode, responseBody, response.Content.Headers.ContentType?.ToString() ?? "application/json");
        }
        catch (Exception error) when (error is HttpRequestException or TaskCanceledException)
        {
            throw new HttpRequestException("自定义接口连接失败", error);
        }
    }

    private async Task<DesktopApiResponse> DownloadImageAsync(string body, CancellationToken cancellationToken)
    {
        using var document = JsonDocument.Parse(body);
        var value = document.RootElement.GetProperty("imageUrl").GetString() ?? "";
        var current = new Uri(value, UriKind.Absolute);
        for (var redirect = 0; redirect <= 5; redirect++)
        {
            await ValidatePublicHttpsUriAsync(current, cancellationToken);
            using var request = new HttpRequestMessage(HttpMethod.Get, current);
            using var response = await _http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
            if ((int)response.StatusCode is >= 300 and < 400 && response.Headers.Location is not null)
            {
                current = response.Headers.Location.IsAbsoluteUri ? response.Headers.Location : new Uri(current, response.Headers.Location);
                continue;
            }
            response.EnsureSuccessStatusCode();
            var contentType = response.Content.Headers.ContentType?.MediaType ?? "image/png";
            if (!contentType.StartsWith("image/", StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("远程地址返回的不是图片");
            var bytes = await response.Content.ReadAsByteArrayAsync(cancellationToken);
            if (bytes.Length > 64 * 1024 * 1024) throw new InvalidDataException("远程图片超过64MB限制");
            return Json(200, new { base64 = $"data:{contentType};base64,{Convert.ToBase64String(bytes)}" });
        }
        throw new HttpRequestException("图片下载重定向次数过多");
    }

    // 视频引用上传：本地参考视频换 apimart 公网 URL（3 天档）。与 server.js /api/apimart/video-upload
    // 逐项对齐：filePath 读盘 / base64 解码（浏览器拖拽），50MB 上限、扩展名白名单、剥 _apiKey、
    // 文件字节不落盘不进存档；响应归一为 {url, expiresAt, bytes, fileName}，失败 {error:"<字符串>"}。
    private async Task<DesktopApiResponse> UploadVideoReferenceAsync(string body, string apiKey, CancellationToken cancellationToken)
    {
        var payload = JsonNode.Parse(body)?.AsObject() ?? throw new InvalidDataException("上传参数为空");
        var uploadPayloadKey = payload.TryGetPropertyValue("_apiKey", out var uploadKeyNode) ? uploadKeyNode?.GetValue<string>() ?? "" : "";
        payload.Remove("_apiKey");
        var uploadApiKey = string.IsNullOrWhiteSpace(uploadPayloadKey) ? apiKey : uploadPayloadKey;
        if (string.IsNullOrWhiteSpace(uploadApiKey)) uploadApiKey = _getApiKey();

        var fileName = payload.TryGetPropertyValue("fileName", out var uploadNameNode) ? uploadNameNode?.GetValue<string>() ?? "" : "";
        fileName = Regex.Replace(fileName, @"[\\/]", "_").Trim();
        if (fileName.Length > 120 || fileName.Length == 0) fileName = "reference.mp4";
        byte[] fileBytes;
        var sourcePath = payload.TryGetPropertyValue("filePath", out var uploadPathNode) ? uploadPathNode?.GetValue<string>() ?? "" : "";
        if (!string.IsNullOrWhiteSpace(sourcePath))
        {
            if (!Regex.IsMatch(sourcePath, @"\.(mp4|mov|webm)$", RegexOptions.IgnoreCase)) throw new InvalidDataException("参考视频仅支持 MP4 / MOV / WebM 文件");
            if (!File.Exists(sourcePath)) throw new InvalidDataException("找不到视频文件：" + sourcePath + "（文件可能已被移动或删除）");
            var info = new FileInfo(sourcePath);
            if (info.Length > 50L * 1024 * 1024) throw new InvalidDataException($"视频文件超过上传上限 50MB（当前 {info.Length / 1024.0 / 1024.0:F1}MB）");
            if (payload["fileName"] is null) fileName = info.Name;
            fileBytes = await File.ReadAllBytesAsync(sourcePath, cancellationToken);
        }
        else if (payload.TryGetPropertyValue("base64", out var uploadB64Node) && !string.IsNullOrWhiteSpace(uploadB64Node?.GetValue<string>()))
        {
            var clean = uploadB64Node!.GetValue<string>()!;
            var prefix = clean.IndexOf(";base64,", StringComparison.Ordinal);
            if (clean.StartsWith("data:", StringComparison.Ordinal) && prefix >= 0) clean = clean[(prefix + ";base64,".Length)..];
            try { fileBytes = Convert.FromBase64String(clean); }
            catch (FormatException) { throw new InvalidDataException("视频内容不是有效的 base64 数据，请重新选择文件"); }
            if (fileBytes.Length == 0) throw new InvalidDataException("视频内容为空，请重新选择文件");
            if (fileBytes.Length > 50L * 1024 * 1024) throw new InvalidDataException($"视频文件超过上传上限 50MB（当前 {fileBytes.Length / 1024.0 / 1024.0:F1}MB）");
        }
        else
        {
            throw new InvalidDataException("缺少视频来源（filePath 或 base64）");
        }

        var mime = fileName.EndsWith(".mov", StringComparison.OrdinalIgnoreCase) ? "video/quicktime"
            : fileName.EndsWith(".webm", StringComparison.OrdinalIgnoreCase) ? "video/webm" : "video/mp4";
        var boundary = "----canvasflow" + Guid.NewGuid().ToString("N")[..16];
        using var multipart = new MultipartFormDataContent(boundary);
        var fileContent = new ByteArrayContent(fileBytes);
        fileContent.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue(mime);
        // 与 server.js 同款：multipart 文件名走百分号编码，避免非 ASCII 文件名直接进 Content-Disposition
        multipart.Add(fileContent, "file", Uri.EscapeDataString(fileName));
        using var request = new HttpRequestMessage(HttpMethod.Post, "https://api.apimart.ai/v1/uploads/videos?retention_days=3");
        request.Version = HttpVersion.Version11;
        request.VersionPolicy = HttpVersionPolicy.RequestVersionExact;
        request.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", uploadApiKey.Trim());
        request.Content = multipart;
        _log($"[视频引用] 上传 {fileName}（{fileBytes.Length / 1024.0 / 1024.0:F1} MB）到 apimart", false);
        using var response = await _agtokenHttp.SendAsync(request, HttpCompletionOption.ResponseContentRead, cancellationToken);
        var responseBody = await response.Content.ReadAsStringAsync(cancellationToken);
        JsonObject? upstream = null;
        try { upstream = JsonNode.Parse(responseBody)?.AsObject(); } catch { /* 非 JSON 响应按原状态报错 */ }

        string? ReadJsonString(JsonNode? node)
        {
            if (node is null || node.GetValueKind() != JsonValueKind.String) return null;
            return node.GetValue<string>();
        }
        var upstreamUrl = ReadJsonString(upstream?["url"]) ?? "";
        if ((int)response.StatusCode is < 200 or >= 300 || string.IsNullOrWhiteSpace(upstreamUrl))
        {
            var message = (upstream?["error"] is JsonObject errObj ? ReadJsonString(errObj["message"]) : ReadJsonString(upstream?["error"]))
                ?? ReadJsonString(upstream?["message"]);
            if (string.IsNullOrWhiteSpace(message)) message = $"视频上传失败（HTTP {(int)response.StatusCode}）";
            _log($"[视频引用] 上传失败 HTTP {(int)response.StatusCode}: {message}", true);
            var mappedStatus = (int)response.StatusCode is 401 or 402 or 413 ? (int)response.StatusCode : 502;
            return Json(mappedStatus, new { error = message });
        }
        var expiresAt = 0L;
        if (upstream?["expires_at"] is JsonValue expiresVal && expiresVal.GetValueKind() == JsonValueKind.Number)
        {
            try { expiresAt = expiresVal.GetValue<long>() * 1000L; } catch { expiresAt = 0L; }
        }
        _log($"[视频引用] 上传成功 {fileName}（有效期至 {expiresAt}）", false);
        return Json(200, new { url = upstreamUrl, expiresAt, bytes = fileBytes.Length, fileName });
    }

    // 视频成片落盘：把上游临时视频链接下载到 {数据根}\download\videos，节点只保存文件名；
    // 播放经 canvasflow-videos.local 虚拟主机（MainWindow 启动时已映射并预建目录）
    private async Task<DesktopApiResponse> DownloadVideoAsync(string body, CancellationToken cancellationToken)
    {
        using var document = JsonDocument.Parse(body);
        var videoUrl = document.RootElement.GetProperty("url").GetString() ?? "";
        var requestedName = document.RootElement.TryGetProperty("fileName", out var nameElement) ? nameElement.GetString() ?? "" : "";
        var current = new Uri(videoUrl, UriKind.Absolute);
        for (var redirect = 0; redirect <= 5; redirect++)
        {
            await ValidatePublicHttpsUriAsync(current, cancellationToken);
            using var request = new HttpRequestMessage(HttpMethod.Get, current);
            using var response = await _agtokenHttp.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
            if ((int)response.StatusCode is >= 300 and < 400 && response.Headers.Location is not null)
            {
                current = response.Headers.Location.IsAbsoluteUri ? response.Headers.Location : new Uri(current, response.Headers.Location);
                continue;
            }
            response.EnsureSuccessStatusCode();
            var contentType = response.Content.Headers.ContentType?.MediaType ?? "video/mp4";
            if (!contentType.StartsWith("video/", StringComparison.OrdinalIgnoreCase) && !contentType.Contains("octet-stream")) throw new InvalidDataException("远程地址返回的不是视频");
            var bytes = await response.Content.ReadAsByteArrayAsync(cancellationToken);
            if (bytes.Length > 1024L * 1024 * 1024) throw new InvalidDataException("视频文件超过1GB限制");
            var videosDir = Path.Combine(_root, "download", "videos");
            Directory.CreateDirectory(videosDir);
            var safeName = Regex.Replace(requestedName, @"[\\/:*?""<>|\r\n]", "_").TrimEnd('.').Trim();
            if (safeName.Length > 120 || safeName.Length == 0) safeName = $"video-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}";
            var extension = Path.GetExtension(safeName);
            if (!extension.Equals(".mp4", StringComparison.OrdinalIgnoreCase)
                && !extension.Equals(".webm", StringComparison.OrdinalIgnoreCase)
                && !extension.Equals(".mov", StringComparison.OrdinalIgnoreCase)) safeName += ".mp4";
            var fileName = safeName;
            for (var index = 1; File.Exists(Path.Combine(videosDir, fileName)); index++)
            {
                fileName = $"{Path.GetFileNameWithoutExtension(safeName)} ({index}){Path.GetExtension(safeName)}";
            }
            await File.WriteAllBytesAsync(Path.Combine(videosDir, fileName), bytes, cancellationToken);
            _log($"[视频] 已保存 {fileName}（{bytes.Length / 1024 / 1024.0:F1} MB）", false);
            return Json(200, new { fileName, bytes = bytes.Length });
        }
        throw new HttpRequestException("视频下载重定向次数过多");
    }

    private static async Task ValidatePublicHttpsUriAsync(Uri uri, CancellationToken cancellationToken)
    {
        if (uri.Scheme != Uri.UriSchemeHttps || uri.IsDefaultPort is false && uri.Port != 443) throw new InvalidDataException("只允许下载HTTPS图片");
        if (TrustedImageHosts.Contains(uri.DnsSafeHost)) return;
        var addresses = await Dns.GetHostAddressesAsync(uri.DnsSafeHost, cancellationToken);
        if (addresses.Length == 0 || addresses.Any(IsPrivateAddress)) throw new InvalidDataException("图片地址指向本机或内网，已拒绝访问");
    }

    private static bool IsPrivateAddress(IPAddress address)
    {
        if (IPAddress.IsLoopback(address)) return true;
        if (address.AddressFamily == AddressFamily.InterNetwork)
        {
            var bytes = address.GetAddressBytes();
            return bytes[0] == 10 || bytes[0] == 127 || bytes[0] == 0 ||
                   bytes[0] == 169 && bytes[1] == 254 ||
                   bytes[0] == 172 && bytes[1] is >= 16 and <= 31 ||
                   bytes[0] == 192 && bytes[1] == 168;
        }
        if (address.AddressFamily == AddressFamily.InterNetworkV6)
            return address.IsIPv6LinkLocal || address.IsIPv6SiteLocal || address.Equals(IPAddress.IPv6Loopback) || (address.GetAddressBytes()[0] & 0xFE) == 0xFC;
        return true;
    }

    private async Task<DesktopApiResponse> CheckForUpdatesAsync(CancellationToken cancellationToken)
    {
        if (_releaseCache is not null && DateTimeOffset.UtcNow - _releaseCacheAt < TimeSpan.FromMinutes(10)) return Json(200, _releaseCache);
        try
        {
        using var request = new HttpRequestMessage(HttpMethod.Get, "https://api.github.com/repos/wuxinliuyun-art/canvasflow/releases/latest");
        request.Headers.Accept.ParseAdd("application/vnd.github+json");
        request.Headers.TryAddWithoutValidation("X-GitHub-Api-Version", "2022-11-28");
        using var response = await _http.SendAsync(request, cancellationToken);
        if (!response.IsSuccessStatusCode) throw new HttpRequestException($"GitHub返回HTTP {(int)response.StatusCode}");
        var release = JsonNode.Parse(await response.Content.ReadAsStringAsync(cancellationToken))?.AsObject() ?? throw new InvalidDataException("GitHub Release响应为空");
        var setupAssets = (release["assets"] as JsonArray)?.OfType<JsonObject>().Where(asset => string.Equals(asset["name"]?.GetValue<string>(), "CanvasFlow-Setup.exe", StringComparison.OrdinalIgnoreCase)).ToList() ?? [];
        if (setupAssets.Count != 1) throw new InvalidDataException($"最新Release应包含且只包含一个CanvasFlow-Setup.exe，当前检测到{setupAssets.Count}个");
        var asset = setupAssets[0];
        var webAssets = (release["assets"] as JsonArray)?.OfType<JsonObject>().Where(item => string.Equals(item["name"]?.GetValue<string>(), "CanvasFlow-Web.zip", StringComparison.OrdinalIgnoreCase)).ToList() ?? [];
        if (webAssets.Count > 1) throw new InvalidDataException($"最新Release最多包含一个CanvasFlow-Web.zip，当前检测到{webAssets.Count}个");
        var webAsset = webAssets.FirstOrDefault();
        var latestVersion = (release["tag_name"]?.GetValue<string>() ?? release["name"]?.GetValue<string>() ?? "").TrimStart('v', 'V');
        var displayedVersion = string.IsNullOrWhiteSpace(_webUpdateManager.ActiveVersion) ? _version : _webUpdateManager.ActiveVersion;
        _releaseCache = new JsonObject
        {
            ["currentVersion"] = displayedVersion,
            ["latestVersion"] = latestVersion,
            ["releaseName"] = release["name"]?.GetValue<string>() ?? release["tag_name"]?.GetValue<string>() ?? latestVersion,
            ["notes"] = release["body"]?.GetValue<string>() ?? "",
            ["pageUrl"] = release["html_url"]?.GetValue<string>() ?? "https://github.com/wuxinliuyun-art/canvasflow/releases/latest",
            ["hasUpdate"] = IsNewerVersion(latestVersion, displayedVersion),
            ["canAutoInstall"] = !string.IsNullOrWhiteSpace(asset["digest"]?.GetValue<string>()),
            ["canHotUpdate"] = webAsset is not null && !string.IsNullOrWhiteSpace(webAsset["digest"]?.GetValue<string>()),
            ["asset"] = new JsonObject
            {
                ["name"] = asset["name"]?.GetValue<string>() ?? "CanvasFlow-Setup.exe",
                ["size"] = asset["size"]?.GetValue<long>() ?? 0,
                ["url"] = asset["browser_download_url"]?.GetValue<string>() ?? "",
                ["digest"] = asset["digest"]?.GetValue<string>() ?? ""
            },
            ["webAsset"] = webAsset is null ? null : new JsonObject
            {
                ["name"] = webAsset["name"]?.GetValue<string>() ?? "CanvasFlow-Web.zip",
                ["size"] = webAsset["size"]?.GetValue<long>() ?? 0,
                ["url"] = webAsset["browser_download_url"]?.GetValue<string>() ?? "",
                ["digest"] = webAsset["digest"]?.GetValue<string>() ?? ""
            }
        };
        _releaseCacheAt = DateTimeOffset.UtcNow;
        return Json(200, _releaseCache);
        }
        catch (Exception apiError)
        {
            _log($"[更新检查] GitHub API不可用，改用公开Release地址：{apiError.Message}", true);
            using var request = new HttpRequestMessage(HttpMethod.Get, "https://github.com/wuxinliuyun-art/canvasflow/releases/latest");
            using var response = await _http.SendAsync(request, cancellationToken);
            var location = response.Headers.Location;
            if (location is null) throw;
            var absolute = location.IsAbsoluteUri ? location : new Uri(request.RequestUri!, location);
            var match = Regex.Match(absolute.AbsolutePath, @"/releases/tag/([^/?#]+)", RegexOptions.IgnoreCase);
            if (!match.Success) throw;
            var tag = Uri.UnescapeDataString(match.Groups[1].Value);
            var latestVersion = tag.TrimStart('v', 'V');
            _releaseCache = new JsonObject
            {
                ["currentVersion"] = _version,
                ["latestVersion"] = latestVersion,
                ["releaseName"] = tag,
                ["notes"] = "",
                ["pageUrl"] = absolute.ToString(),
                ["hasUpdate"] = IsNewerVersion(latestVersion, _version),
                ["canAutoInstall"] = false,
                ["canHotUpdate"] = false,
                ["webAsset"] = null,
                ["asset"] = new JsonObject
                {
                    ["name"] = "CanvasFlow-Setup.exe",
                    ["size"] = 0,
                    ["url"] = $"https://github.com/wuxinliuyun-art/canvasflow/releases/download/{Uri.EscapeDataString(tag)}/CanvasFlow-Setup.exe",
                    ["digest"] = ""
                }
            };
            _releaseCacheAt = DateTimeOffset.UtcNow;
            return Json(200, _releaseCache);
        }
    }

    private string ReadVersion()
    {
        try
        {
            var candidates = new[] { Path.Combine(_root, "package.json"), Path.Combine(_root, "app", "package.json") };
            var path = candidates.FirstOrDefault(File.Exists) ?? throw new FileNotFoundException("package.json not found");
            using var document = JsonDocument.Parse(File.ReadAllText(path, Encoding.UTF8));
            return document.RootElement.GetProperty("version").GetString() ?? "0.0.0";
        }
        catch { return typeof(DesktopApi).Assembly.GetName().Version?.ToString(3) ?? "0.0.0"; }
    }

    private static bool IsNewerVersion(string candidate, string current)
    {
        static int[] Parts(string value) => value.TrimStart('v', 'V').Split('.', '-', StringSplitOptions.RemoveEmptyEntries).Take(3).Select(part => int.TryParse(part, out var number) ? number : 0).Concat([0, 0, 0]).Take(3).ToArray();
        var next = Parts(candidate);
        var now = Parts(current);
        for (var index = 0; index < 3; index++) if (next[index] != now[index]) return next[index] > now[index];
        return false;
    }

    private DesktopApiResponse HandleLocal(string method, string pathAndQuery, string body)
    {
        try
        {
            var uri = new Uri("https://canvasflow.local" + (pathAndQuery.StartsWith('/') ? pathAndQuery : "/" + pathAndQuery));
            var path = uri.AbsolutePath;
            if (method == "GET" && path == "/api/runtime-paths")
                return Json(200, new { dataRoot = _root, exportFolder = Path.Combine(_root, "export"), projectsFolder = Path.Combine(_root, "projects") });
            if (path == "/api/app-state") return HandleAppState(method, body);
            if (method == "GET" && path == "/api/canvas-groups") return ListCanvasGroups();
            if (path == "/api/custom-library") return HandleCustomLibrary(method, body);
            if (method == "POST" && path == "/api/auto-backup") return SaveAutoBackup(body);
            if (method == "POST" && path == "/api/save-json") return SaveJson(body);
            if (method == "POST" && path == "/api/save-project") return SaveProject(body);
            if (method == "POST" && path == "/api/save-images") return SaveImages(body);
            if (path == "/api/custom-material") return HandleCustomMaterial(method, body);
            if (method == "POST" && path == "/api/save-export-files") return SaveExportFiles(body);
            if (method == "GET" && path == "/api/extensions") return ListExtensions();
            if (method == "POST" && path == "/api/extensions/refresh") return ListExtensions();
            if (method == "POST" && path.StartsWith("/api/extensions/", StringComparison.Ordinal) && path.EndsWith("/run", StringComparison.Ordinal)) return RunExtension(path, body);
            if (method == "GET" && path == "/api/ps/status") return Json(200, new { app = "CanvasFlow" });
            if (method == "GET" && path == "/api/cep/status") return CepPanelStatus();
            if (method == "POST" && path == "/api/cep/install") return InstallCepPanel();
            if (method == "POST" && path == "/api/cep/uninstall") return UninstallCepPanel();
            if (method == "GET" && path == "/api/ps/pending") return Json(200, new { data = Array.Empty<object>() }); // CEP 面板探测口（桌面版回传走桥接回调，队列恒为空）
            return Json(404, new { error = "桌面接口不存在" });
        }
        catch (JsonException error) { return Json(400, new { error = $"JSON格式不正确：{error.Message}" }); }
        catch (Exception error)
        {
            _log($"[桌面接口] 请求失败：{method} {pathAndQuery}。详细信息：{error.Message}", true);
            return Json(500, new { error = error.Message });
        }
    }

    private DesktopApiResponse HandleAppState(string method, string body)
    {
        var filePath = Path.Combine(_root, "data", "app-state.json");
        if (method == "GET")
        {
            var state = File.Exists(filePath) ? JsonNode.Parse(File.ReadAllText(filePath, Encoding.UTF8)) : null;
            return Json(200, new JsonObject { ["state"] = state });
        }
        if (method != "POST") return MethodNotAllowed();
        var stateNode = JsonNode.Parse(body)?.AsObject() ?? throw new InvalidDataException("项目状态为空");
        if (stateNode["pages"] is not JsonArray pages) throw new InvalidDataException("项目状态格式无效");
        foreach (var page in pages.OfType<JsonObject>())
            if (page["data"]?["settings"] is JsonObject settings)
            {
                settings["apiKey"] = "";
                settings["agtokenApiKey"] = "";
            }
        AtomicWrite(filePath, stateNode.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));
        return Json(200, new { success = true });
    }

    // 画布编组列表（MCP 伴生服务用）：从 app-state.json 读当前页的编组分组、canvasGroupNames
    // 名称与成员摘要，供 AI 把用户提到的编组名对应到具体节点；只读，不改动画布
    private DesktopApiResponse ListCanvasGroups()
    {
        var filePath = Path.Combine(_root, "data", "app-state.json");
        var state = File.Exists(filePath) ? JsonNode.Parse(File.ReadAllText(filePath, Encoding.UTF8)) as JsonObject : null;
        var pages = state?["pages"] as JsonArray ?? [];
        var activeId = JsonText(state?["activePageId"]);
        JsonObject? page = null;
        foreach (var item in pages.OfType<JsonObject>())
        {
            if (activeId.Length > 0 && JsonText(item["id"]) == activeId) { page = item; break; }
            page ??= item;
        }
        var data = page?["data"] as JsonObject;
        var nodes = data?["nodes"] as JsonArray ?? [];
        var names = data?["canvasGroupNames"] as JsonObject;
        var frames = data?["canvasGroupFrames"] as JsonObject;
        var members = new Dictionary<string, JsonArray>(StringComparer.Ordinal);
        var order = new List<string>();
        foreach (var item in nodes.OfType<JsonObject>())
        {
            var groupId = JsonText(item["canvasGroupId"]);
            if (groupId.Length == 0) continue;
            if (!members.TryGetValue(groupId, out var list)) { list = []; members[groupId] = list; order.Add(groupId); }
            var image = JsonText(item["generatedImage"]);
            list.Add(new JsonObject
            {
                ["id"] = JsonText(item["id"]),
                ["type"] = JsonText(item["type"]),
                ["text"] = JsonPreview(item, "text", "prompt"),
                ["image"] = image.StartsWith("data:", StringComparison.Ordinal) ? "[内嵌图片]" : PreviewText(image, 120),
            });
        }
        var groups = new JsonArray();
        foreach (var groupId in order)
        {
            if (members[groupId].Count < 2) continue;
            groups.Add(new JsonObject
            {
                ["id"] = groupId,
                ["name"] = JsonText(names?[groupId]),
                ["member_count"] = members[groupId].Count,
                ["bounds"] = frames?[groupId]?.DeepClone() ?? new JsonObject(),
                ["members"] = members[groupId].DeepClone(),
            });
        }
        return Json(200, new { success = true, page_id = JsonText(page?["id"]), page_name = JsonText(page?["name"]), group_count = groups.Count, groups });
    }

    private static string JsonText(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<string>(out var text) ? text : "";

    private static string JsonPreview(JsonObject item, params string[] keys)
    {
        foreach (var key in keys)
        {
            var text = JsonText(item[key]);
            if (text.Length > 0) return PreviewText(text, 80);
        }
        return "";
    }

    private static string PreviewText(string text, int max)
    {
        text = text.Trim();
        return text.Length <= max ? text : text[..max] + "…";
    }

    private DesktopApiResponse HandleCustomLibrary(string method, string body)
    {
        var filePath = Path.Combine(_root, "data", "custom-library.json");
        if (method == "GET")
        {
            var content = File.Exists(filePath) ? File.ReadAllText(filePath, Encoding.UTF8) : "{\"textTemplates\":[],\"imageMaterials\":[],\"multiNodeTemplates\":[],\"variableDefinitions\":[],\"builtinDefaultsInitialized\":false}";
            JsonNode.Parse(content);
            return new DesktopApiResponse(200, content);
        }
        if (method != "POST") return MethodNotAllowed();
        var library = JsonNode.Parse(body)?.AsObject() ?? throw new InvalidDataException("关键词模板内容为空");
        if (library["textTemplates"] is not JsonArray texts || library["imageMaterials"] is not JsonArray images)
            throw new InvalidDataException("关键词模板格式不正确");
        var variables = library["variableDefinitions"] as JsonArray ?? [];
        library["variableDefinitions"] = variables;
        var multiNodes = library["multiNodeTemplates"] as JsonArray ?? [];
        library["multiNodeTemplates"] = multiNodes;
        AtomicWrite(filePath, library.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));
        _log($"[关键词模板] 已保存：文字={texts.Count}，图片={images.Count}，多节点={multiNodes.Count}，变量={variables.Count}", false);
        return Json(200, new { success = true });
    }

    private DesktopApiResponse SaveAutoBackup(string body)
    {
        using var document = JsonDocument.Parse(body);
        var root = document.RootElement;
        var name = SafeJsonFileName(root.GetProperty("name").GetString(), 100);
        var content = root.GetProperty("content").GetString() ?? "";
        if (string.IsNullOrWhiteSpace(content)) throw new InvalidDataException("自动备份内容为空");
        JsonDocument.Parse(content).Dispose();
        var filePath = Path.Combine(_root, "download", "自动备份", name);
        AtomicWrite(filePath, content);
        _log($"[自动备份] 已写入：{filePath}，字节={Encoding.UTF8.GetByteCount(content)}", false);
        return Json(200, new { success = true, path = filePath });
    }

    private DesktopApiResponse SaveJson(string body)
    {
        using var document = JsonDocument.Parse(body);
        var name = SafeJsonFileName(document.RootElement.GetProperty("name").GetString(), 160);
        var content = document.RootElement.GetProperty("content").GetString() ?? "";
        JsonDocument.Parse(content).Dispose();
        var filePath = Path.Combine(_root, "download", name);
        AtomicWrite(filePath, content);
        return Json(200, new { success = true, path = filePath });
    }

    private DesktopApiResponse SaveProject(string body)
    {
        using var document = JsonDocument.Parse(body);
        var root = document.RootElement;
        var name = SafeLeafName(root.GetProperty("name").GetString());
        if (!name.EndsWith(".cflow", StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("项目文件必须使用 .cflow 后缀");
        var content = root.GetProperty("content").GetString() ?? "";
        using var contentDocument = JsonDocument.Parse(content);
        var type = contentDocument.RootElement.TryGetProperty("type", out var typeElement) ? typeElement.GetString() : "";
        if (type is not ("project" or "library")) throw new InvalidDataException("CanvasFlow 文件类型不正确");
        var requestedFolder = root.TryGetProperty("folderPath", out var folderElement) ? folderElement.GetString() ?? "" : "";
        var folder = string.IsNullOrWhiteSpace(requestedFolder) ? Path.Combine(_root, "projects") : Path.GetFullPath(requestedFolder);
        Directory.CreateDirectory(folder);
        var filePath = Path.Combine(folder, name);
        AtomicWrite(filePath, content);
        _log($"[项目保存] 类型={type}，路径={filePath}，字节={Encoding.UTF8.GetByteCount(content)}", false);
        return Json(200, new { success = true, path = filePath, type });
    }

    private DesktopApiResponse SaveImages(string body)
    {
        using var document = JsonDocument.Parse(body);
        var results = new List<object>();
        foreach (var file in document.RootElement.GetProperty("files").EnumerateArray())
        {
            var name = SafeLeafName(file.GetProperty("name").GetString());
            WriteBase64File(Path.Combine(_root, "download", "images", name), file.GetProperty("data").GetString() ?? "");
            results.Add(new { name, saved = true });
        }
        return Json(200, new { success = true, files = results });
    }

    private DesktopApiResponse HandleCustomMaterial(string method, string body)
    {
        using var document = JsonDocument.Parse(body);
        if (method == "POST")
        {
            var originalName = SafeLeafName(document.RootElement.GetProperty("name").GetString());
            var safeName = Regex.Replace(originalName, @"[^a-zA-Z0-9_\-\u4e00-\u9fa5\.]", "_");
            var fileName = $"custom_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}_{safeName}";
            WriteBase64File(Path.Combine(_root, "download", "images", fileName), document.RootElement.GetProperty("data").GetString() ?? "");
            return Json(200, new { success = true, fileName });
        }
        if (method == "DELETE")
        {
            var fileName = SafeLeafName(document.RootElement.GetProperty("fileName").GetString());
            var filePath = Path.Combine(_root, "download", "images", fileName);
            if (File.Exists(filePath)) File.Delete(filePath);
            return Json(200, new { success = true });
        }
        return MethodNotAllowed();
    }

    private DesktopApiResponse SaveExportFiles(string body)
    {
        using var document = JsonDocument.Parse(body);
        var request = document.RootElement;
        var baseFolder = request.TryGetProperty("baseFolder", out var baseElement) ? baseElement.GetString() ?? "" : "";
        var configuredRoot = string.IsNullOrWhiteSpace(baseFolder) || baseFolder == "export"
            ? Path.Combine(_root, "export")
            : (Path.IsPathFullyQualified(baseFolder) ? Path.GetFullPath(baseFolder) : Path.GetFullPath(Path.Combine(_root, baseFolder)));
        var folderName = SafeLeafName(request.GetProperty("folderName").GetString());
        var exportDirectory = Path.Combine(configuredRoot, folderName);
        Directory.CreateDirectory(exportDirectory);
        var exportPrefix = Path.GetFullPath(exportDirectory).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        var savedFiles = new List<string>();
        var assetIds = new List<string>();
        var linkGenerated = folderName == "ai_generated" && request.TryGetProperty("linkGenerated", out var link) && link.ValueKind == JsonValueKind.True;
        foreach (var file in request.GetProperty("files").EnumerateArray())
        {
            var relative = SafeRelativePath(file.GetProperty("name").GetString());
            var target = Path.GetFullPath(Path.Combine(exportDirectory, relative));
            if (!target.StartsWith(exportPrefix, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("导出文件超出目标目录");
            var value = file.GetProperty("data").GetString() ?? "";
            var separator = value.IndexOf(',');
            var bytes = Convert.FromBase64String(separator >= 0 ? value[(separator + 1)..] : value);
            var savedPath = ExportFileStore.Write(target, bytes);
            savedFiles.Add(savedPath);
            var assetId = "";
            if (linkGenerated && _registerGeneratedExport is not null)
            {
                try { assetId = _registerGeneratedExport(savedPath, value, bytes); }
                catch (Exception error) { _log($"[生成图片] 导出索引写入失败：{error.Message}", true); }
            }
            assetIds.Add(assetId);
        }
        return Json(200, new { success = true, path = exportDirectory, files = savedFiles, assetIds });
    }

    private static void WriteBase64File(string filePath, string value)
    {
        var separator = value.IndexOf(',');
        var base64 = separator >= 0 ? value[(separator + 1)..] : value;
        var bytes = Convert.FromBase64String(base64);
        Directory.CreateDirectory(Path.GetDirectoryName(filePath)!);
        File.WriteAllBytes(filePath, bytes);
    }

    private static string SafeJsonFileName(string? value, int maxLength)
    {
        var name = SafeLeafName(value);
        if (name.Length > maxLength || !name.EndsWith(".json", StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("JSON文件名格式不正确");
        return name;
    }

    private static string SafeLeafName(string? value)
    {
        var name = value ?? "";
        if (string.IsNullOrWhiteSpace(name) || name != Path.GetFileName(name) || name.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0)
            throw new InvalidDataException("文件名格式不正确");
        return name;
    }

    private static string SafeRelativePath(string? value)
    {
        var parts = (value ?? "").Replace('\\', '/').Split('/', StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length == 0 || parts.Any(part => part is "." or ".." || part.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0))
            throw new InvalidDataException("导出文件路径不安全");
        return Path.Combine(parts);
    }

    private static void AtomicWrite(string filePath, string content)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(filePath)!);
        var temporary = filePath + $".{Environment.ProcessId}.{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}.tmp";
        File.WriteAllText(temporary, content, Encoding.UTF8);
        File.Move(temporary, filePath, true);
    }

    // ---- 拓展（内置扩展服务）----
    // 源码版从仓库内加载预设，安装版从安装根目录加载已部署的拓展。
    // 桌面端直接承担原 扩展服务.bat 的扫描与执行职责，页面经 apiFetch 调用，无需手动启动服务；
    // 调用约定遵循《拓展脚本规范》：清空 input/ 写入图片 → 以拓展目录为工作目录运行入口脚本 → 收集 output/。

    private IEnumerable<string> ExtensionFolders()
    {
        yield return Path.Combine(_root, "拓展");
        yield return Path.Combine(_root, "extensions-presets");
        yield return Path.Combine(_root, "app", "拓展");
        yield return Path.Combine(_root, "app", "extensions-presets");
    }

    private static IEnumerable<string> ExtensionDirectories(IEnumerable<string> folders) =>
        folders.Where(Directory.Exists).SelectMany(folder =>
            Directory.EnumerateDirectories(folder).OrderBy(value => value, StringComparer.OrdinalIgnoreCase));

    private DesktopApiResponse ListExtensions()
    {
        var extensions = new JsonArray();
        var invalid = new JsonArray();
        var folders = ExtensionFolders().Where(Directory.Exists).ToArray();
        var seenIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var dir in ExtensionDirectories(folders))
        {
            try
            {
                var manifest = ReadExtensionManifest(dir);
                if (seenIds.Add(manifest["id"]!.ToString())) extensions.Add(manifest);
            }
            catch (Exception error)
            {
                invalid.Add(new JsonObject { ["id"] = Path.GetFileName(dir), ["name"] = Path.GetFileName(dir), ["error"] = error.Message });
            }
        }
        return Json(200, new { ok = true, extensions, invalid, baseDir = folders.FirstOrDefault() ?? "" });
    }

    private JsonObject ReadExtensionManifest(string directory)
    {
        var manifestPath = Path.Combine(directory, "扩展.json");
        if (!File.Exists(manifestPath)) throw new InvalidDataException("缺少 扩展.json");
        var manifest = JsonNode.Parse(File.ReadAllText(manifestPath, Encoding.UTF8))?.AsObject() ?? throw new InvalidDataException("扩展.json 为空");
        var id = manifest["id"]?.ToString() ?? throw new InvalidDataException("缺少 id");
        if (string.IsNullOrWhiteSpace(id)) throw new InvalidDataException("id 为空");
        var entry = SafeLeafName(manifest["entry"]?.ToString() ?? throw new InvalidDataException("缺少 entry"));
        if (!File.Exists(Path.Combine(directory, entry))) throw new InvalidDataException($"缺少入口文件 {entry}");
        return new JsonObject
        {
            ["id"] = id,
            ["name"] = manifest["name"]?.ToString() ?? id,
            ["description"] = manifest["description"]?.ToString() ?? "",
            ["entry"] = entry,
            ["input"] = manifest["input"]?.ToString() ?? "images",
            ["output"] = manifest["output"]?.ToString() ?? "images",
            ["params"] = (manifest["params"] as JsonArray ?? new JsonArray()).DeepClone(),
            ["columns"] = manifest["columns"] is JsonNode columnsNode && columnsNode.GetValue<int>() == 2 ? 2 : 1,
            ["timeout"] = manifest["timeout"] is JsonNode timeoutNode && timeoutNode.GetValue<int>() > 0 ? timeoutNode.GetValue<int>() : 600,
        };
    }

    private string? FindExtensionDirectory(string id)
    {
        foreach (var dir in ExtensionDirectories(ExtensionFolders()))
        {
            try
            {
                if (string.Equals(ReadExtensionManifest(dir)["id"]?.ToString(), id, StringComparison.OrdinalIgnoreCase)) return dir;
            }
            catch { }
        }
        return null;
    }

    private DesktopApiResponse RunExtension(string path, string body)
    {
        // 路由形如 /api/extensions/{id}/run
        var id = Uri.UnescapeDataString(path.Split('/')[3]);
        var directory = FindExtensionDirectory(id) ?? throw new InvalidDataException($"找不到拓展 {id}，请刷新拓展列表");
        var manifest = ReadExtensionManifest(directory);
        var entry = manifest["entry"]!.ToString();
        var outputMode = manifest["output"]!.ToString();
        var timeoutSeconds = manifest["timeout"]!.GetValue<int>();
        var request = JsonNode.Parse(body)?.AsObject() ?? throw new InvalidDataException("请求内容为空");
        var inputImages = request["images"] as JsonArray ?? throw new InvalidDataException("请求缺少 images");

        var inputDirectory = Path.Combine(directory, "input");
        Directory.CreateDirectory(inputDirectory);
        foreach (var stale in Directory.EnumerateFiles(inputDirectory)) File.Delete(stale);
        foreach (var image in inputImages.OfType<JsonObject>())
        {
            var name = SafeLeafName(image["name"]?.ToString());
            var data = image["data"]?.ToString() ?? throw new InvalidDataException($"图片 {name} 缺少数据");
            File.WriteAllBytes(Path.Combine(inputDirectory, name), Convert.FromBase64String(data));
        }
        AtomicWrite(Path.Combine(directory, "params.json"), (request["params"] as JsonObject ?? new JsonObject()).ToJsonString());

        var outputDirectory = Path.Combine(directory, "output");
        if (Directory.Exists(outputDirectory))
        {
            foreach (var file in Directory.EnumerateFiles(outputDirectory)) File.Delete(file);
            foreach (var folder in Directory.EnumerateDirectories(outputDirectory)) Directory.Delete(folder, true);
        }
        var stopwatch = Stopwatch.StartNew();
        var bundledPython = Path.Combine(directory, "runtime", "python.exe");
        var (pythonFile, pythonPrefix) = id == "auto-matting-u2net" && File.Exists(bundledPython)
            ? (bundledPython, "")
            : ResolvePython();
        var startInfo = new ProcessStartInfo
        {
            FileName = pythonFile,
            Arguments = $"{pythonPrefix}\"{entry}\"",
            WorkingDirectory = directory,
            UseShellExecute = false,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            CreateNoWindow = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8,
        };
        _log($"[拓展] 运行 {id}（{inputImages.Count} 张输入）", false);
        using var process = Process.Start(startInfo) ?? throw new InvalidOperationException("无法启动 Python 进程");
        var stdoutTask = process.StandardOutput.ReadToEndAsync();
        var stderrTask = process.StandardError.ReadToEndAsync();
        if (!process.WaitForExit(timeoutSeconds * 1000))
        {
            try { process.Kill(entireProcessTree: true); } catch { }
            throw new TimeoutException($"拓展执行超过 {timeoutSeconds} 秒，已终止");
        }
        if (process.ExitCode != 0)
        {
            var detail = TailText(stderrTask.GetAwaiter().GetResult(), 500);
            throw new InvalidOperationException($"拓展脚本失败（退出码 {process.ExitCode}）：{detail}");
        }
        var images = new JsonArray();
        var files = new JsonArray();
        if (Directory.Exists(outputDirectory))
        {
            foreach (var file in Directory.EnumerateFiles(outputDirectory, "*", SearchOption.AllDirectories).OrderBy(value => value, StringComparer.OrdinalIgnoreCase))
            {
                var payload = new JsonObject
                {
                    ["name"] = Path.GetRelativePath(outputDirectory, file).Replace('\\', '/'),
                    ["data"] = Convert.ToBase64String(File.ReadAllBytes(file)),
                };
                if (string.Equals(outputMode, "images", StringComparison.OrdinalIgnoreCase)) images.Add(payload); else files.Add(payload);
            }
        }
        _log($"[拓展] {id} 完成：{images.Count + files.Count} 个输出，用时 {stopwatch.Elapsed.TotalSeconds:0.0} 秒", false);
        return Json(200, new { ok = true, images, files, duration = Math.Round(stopwatch.Elapsed.TotalSeconds, 1) });
    }

    private static (string FileName, string ArgumentsPrefix) ResolvePython()
    {
        foreach (var candidate in new[] { ("python", ""), ("python3", ""), ("py", "-3 ") })
        {
            try
            {
                using var probe = Process.Start(new ProcessStartInfo
                {
                    FileName = candidate.Item1,
                    Arguments = "--version",
                    UseShellExecute = false,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                    CreateNoWindow = true,
                });
                if (probe is null) continue;
                probe.StandardOutput.ReadToEnd();
                if (!probe.WaitForExit(10000)) { try { probe.Kill(); } catch { } continue; }
                if (probe.ExitCode == 0) return candidate;
            }
            catch { }
        }
        throw new InvalidOperationException("没有找到 Python，请安装 Python 3 并加入 PATH 后重试");
    }

    private static string TailText(string? value, int maxLength)
    {
        var text = (value ?? "").Trim();
        if (text.Length <= maxLength) return text;
        return "…" + text[^maxLength..];
    }

    // ---- Photoshop CEP 面板（demo）----
    // 面板源文件随包分发：源码版 {数据根}\cep-panel\CanvasFlowPanel，安装版 csproj 复制到 {安装目录}\app\cep-panel。
    // 安装 = 拷贝到 %APPDATA%\Adobe\CEP\extensions\CanvasFlowPanel + HKCU 写 CSXS PlayerDebugMode（未签名面板必需）。
    // 只在用户点击安装按钮时执行：不自动补装、不写 HKLM、不调用脚本进程、不删除用户的其他扩展。

    private string ResolveCepPanelSourceFolder()
    {
        var candidates = new List<string>();
        var contentRoot = _getContentRoot();
        if (!string.IsNullOrWhiteSpace(contentRoot)) candidates.Add(Path.Combine(contentRoot, "cep-panel", "CanvasFlowPanel"));
        candidates.Add(Path.Combine(_root, "cep-panel", "CanvasFlowPanel"));
        candidates.Add(Path.Combine(_root, "app", "cep-panel", "CanvasFlowPanel"));
        return candidates.FirstOrDefault(Directory.Exists) ?? candidates[^1];
    }

    private static string CepPanelInstallFolder =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Adobe", "CEP", "extensions", "CanvasFlowPanel");

    private const string CepVersionMarker = "installed-version.txt";

    private static string? ReadCepManifestVersion(string folder)
    {
        var manifestPath = Path.Combine(folder, "CSXS", "manifest.xml");
        if (!File.Exists(manifestPath)) return null;
        var match = Regex.Match(File.ReadAllText(manifestPath, Encoding.UTF8), "ExtensionBundleVersion=\"([^\"]+)\"");
        return match.Success ? match.Groups[1].Value : null;
    }

    private DesktopApiResponse CepPanelStatus()
    {
        var sourceFolder = ResolveCepPanelSourceFolder();
        var sourceVersion = ReadCepManifestVersion(sourceFolder);
        var installedVersion = "";
        var markerPath = Path.Combine(CepPanelInstallFolder, CepVersionMarker);
        if (File.Exists(markerPath)) installedVersion = File.ReadAllText(markerPath, Encoding.UTF8).Trim();
        if (string.IsNullOrWhiteSpace(installedVersion))
            installedVersion = ReadCepManifestVersion(CepPanelInstallFolder) ?? "";
        var installed = Directory.Exists(CepPanelInstallFolder) && !string.IsNullOrWhiteSpace(installedVersion);
        return Json(200, new
        {
            sourceExists = sourceVersion is not null,
            sourceVersion = sourceVersion ?? "",
            sourceFolder,
            installed,
            installedVersion,
            needsUpdate = installed && sourceVersion is not null && installedVersion != sourceVersion,
            installFolder = CepPanelInstallFolder,
        });
    }

    private DesktopApiResponse InstallCepPanel()
    {
        var sourceFolder = ResolveCepPanelSourceFolder();
        var sourceVersion = ReadCepManifestVersion(sourceFolder)
            ?? throw new InvalidDataException($"找不到面板源文件 {sourceFolder}\\CSXS\\manifest.xml（安装版需携带 cep-panel 目录，源码版请检查仓库）");
        if (Directory.Exists(CepPanelInstallFolder)) Directory.Delete(CepPanelInstallFolder, true);
        CopyDirectory(sourceFolder, CepPanelInstallFolder);
        File.WriteAllText(Path.Combine(CepPanelInstallFolder, CepVersionMarker), sourceVersion, Encoding.UTF8);
        EnableCepDebugMode();
        _log($"[CEP面板] 已安装 v{sourceVersion} 到 {CepPanelInstallFolder}，并开启 CSXS PlayerDebugMode", false);
        return Json(200, new { ok = true, version = sourceVersion, installFolder = CepPanelInstallFolder });
    }

    private DesktopApiResponse UninstallCepPanel()
    {
        if (Directory.Exists(CepPanelInstallFolder)) Directory.Delete(CepPanelInstallFolder, true);
        // PlayerDebugMode 不回收：用户可能有其他未签名扩展依赖它
        _log("[CEP面板] 已移除安装目录（保留 CEP 调试模式开关）", false);
        return Json(200, new { ok = true });
    }

    private static void CopyDirectory(string source, string target)
    {
        var prefix = Path.GetFullPath(target).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        foreach (var file in Directory.EnumerateFiles(source, "*", SearchOption.AllDirectories))
        {
            var destination = Path.GetFullPath(Path.Combine(target, Path.GetRelativePath(source, file)));
            if (!destination.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("面板文件路径越界");
            Directory.CreateDirectory(Path.GetDirectoryName(destination)!);
            File.Copy(file, destination, true);
        }
    }

    private static void EnableCepDebugMode()
    {
        // PS 2021~2025 分别依赖 CSXS.9~CSXS.12，全部写 1；只设值不删键
        foreach (var version in new[] { "9", "10", "11", "12" })
        {
            using var key = Registry.CurrentUser.CreateSubKey($"Software\\Adobe\\CSXS.{version}");
            key.SetValue("PlayerDebugMode", "1", RegistryValueKind.String);
        }
    }

    private static DesktopApiResponse Json(int status, object value) =>
        new(status, JsonSerializer.Serialize(value));

    private static DesktopApiResponse MethodNotAllowed() => Json(405, new { error = "请求方法不受支持" });
}
