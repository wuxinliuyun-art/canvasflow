const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const packageInfo = require("./package.json");
const { handlePortfolioRequest } = require("./modules/portfolio-store.cjs");
const browserTransfer = require("./modules/browser-transfer-server");
const comfyuiServer = require("./modules/comfyui-server");

// Reserve each export atomically so repeated names and concurrent requests keep every result.
function writeExportFile(requestedPath, bytes) {
  const parsed = path.parse(requestedPath);
  const sequence = /^\.svg$/i.test(parsed.ext) && /^(\d{6}-\d{4})-([1-9]\d{0,8})$/.exec(parsed.name);
  for (let index = 0; ; index++) {
    const candidate = index === 0 ? requestedPath : path.join(parsed.dir, sequence
      ? `${sequence[1]}-${Number(sequence[2]) + index}${parsed.ext}`
      : `${parsed.name} (${index})${parsed.ext}`);
    let fd;
    try { fd = fs.openSync(candidate, "wx"); }
    catch (error) {
      if (error.code === "EEXIST") continue;
      throw error;
    }
    try { fs.writeFileSync(fd, bytes); }
    finally { fs.closeSync(fd); }
    return candidate;
  }
}

const root = __dirname;
let dataRoot = root;
// 界面内容根：桌面壳（mac 版 web-update.js）可指向热更新版本目录，默认随包目录
let contentRoot = root;
// 桌面宿主注入的分槽取 key 函数（apiType = "apimart" | "agtoken"，对齐 Windows DesktopApi 的 _getApiKey/_getAgtokenKey）；
// 浏览器/服务器模式恒为空——key 随请求体 _apiKey 携带，不依赖本函数
let secretProvider = () => "";
const APP_VERSION = packageInfo.version;
const RELEASES_API = "https://api.github.com/repos/wuxinliuyun-art/canvasflow/releases/latest";
const RELEASES_LATEST = "https://github.com/wuxinliuyun-art/canvasflow/releases/latest";
let releaseCache = null;
let releaseCacheAt = 0;
// PS 互传：面板把合并后的文档回传到 /api/ps/return-image 入队，
// 画布页面轮询 /api/ps/pending 领回并创建图片节点（桌面版走桥接直注入页面，不经此队列）。
const psReturnQueue = [];
const mime = {
  ".html": "text/html;charset=utf-8",
  ".css": "text/css;charset=utf-8",
  ".js": "text/javascript;charset=utf-8",
  ".mjs": "text/javascript;charset=utf-8",
  ".wasm": "application/wasm",
  ".onnx": "application/octet-stream",
  ".json": "application/json;charset=utf-8",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
};

const exportBrowseRoots = new Map();
function configuredExportRoot(folderPath) {
  return folderPath && folderPath !== "export"
    ? (path.isAbsolute(folderPath) ? path.normalize(folderPath) : path.resolve(dataRoot, folderPath))
    : path.join(dataRoot, "export");
}
function htmlEscape(value) {
  return String(value || "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

var configPath = path.join(dataRoot, "data", "config.json");
function configureRuntime(options = {}) {
  dataRoot = path.resolve(options.dataRoot || root);
  configPath = path.join(dataRoot, "data", "config.json");
  contentRoot = options.contentRoot ? path.resolve(options.contentRoot) : root;
  secretProvider = typeof options.getApiKey === "function" ? options.getApiKey : () => "";
  for (const folder of ["data", "download", "export"]) fs.mkdirSync(path.join(dataRoot, folder), { recursive: true });
  // 热更新重启会换内容根：按 pathname 缓存的旧条目必须整体作废，防止吐出上一根的文件
  staticCache = {};
}

function atomicWriteFile(filePath, content) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tempPath, content, "utf-8");
  try { fs.renameSync(tempPath, filePath); }
  catch (error) {
    try { if (fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch (_) {}
    fs.renameSync(tempPath, filePath);
  }
}

function readJsonFile(filePath, fallback = {}) {
  // 容忍 UTF-8 BOM：外部编辑器/脚本写出的 JSON 可能带 BOM，直接 parse 会失败
  try { return fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, "utf-8").replace(/^\uFEFF/, "")) : fallback; }
  catch (error) { console.warn(`[Data] cannot read ${filePath}: ${error.message}`); return fallback; }
}
function loadConfig() {
  try { return fs.existsSync(configPath) ? JSON.parse(fs.readFileSync(configPath, "utf-8")) : {}; } catch (e) { return {}; }
}
function saveConfig(config) {
  atomicWriteFile(configPath, JSON.stringify(config, null, 2));
}
function exportBrowseTarget(token, relativePath = "") {
  const session = exportBrowseRoots.get(token);
  if (!session || session.expires < Date.now()) { exportBrowseRoots.delete(token); return null; }
  const normalized = String(relativePath || "").replace(/\\/g, "/").split("/").filter(part => part && part !== ".");
  if (normalized.includes("..")) return null;
  const target = path.resolve(session.root, ...normalized);
  const rootPath = path.resolve(session.root);
  if (target !== rootPath && !target.startsWith(rootPath + path.sep)) return null;
  if (fs.existsSync(target)) {
    const realTarget = fs.realpathSync(target);
    if (realTarget !== rootPath && !realTarget.startsWith(rootPath + path.sep)) return null;
    return { session, target: realTarget, relative: normalized.join("/") };
  }
  return { session, target, relative: normalized.join("/") };
}

var staticCache = {};
// 内存缓存只服务文本类文件；图片等二进制按 utf-8 读入再回写会损坏字节流（U+FFFD 置换），
// 必须交给磁盘读取分支以 Buffer 返回。新增二进制随包资源时不要放宽这份白名单。
var TEXT_STATIC_EXTENSIONS = new Set([".html", ".htm", ".js", ".mjs", ".css", ".json", ".svg", ".txt", ".xml", ".map", ".webmanifest"]);
// 开发服务器必须服务磁盘最新内容：启动时快照进内存会让"改了代码刷新无效"
// （实例启动得越早，吐的文件越旧）。按 mtime 惰性加载：没变走内存，变了立即重读。
function readStaticFile(pathname) {
  try {
    if (!TEXT_STATIC_EXTENSIONS.has(path.extname(pathname).toLowerCase())) return null;
    var filePath = contentRoot + pathname;
    var mtime = fs.statSync(filePath).mtimeMs;
    var entry = staticCache[pathname];
    if (entry && entry.mtime === mtime) return entry.content;
    var content = fs.readFileSync(filePath, "utf-8");
    staticCache[pathname] = { mtime: mtime, content: content };
    return content;
  } catch (e) {
    return null;
  }
}

const API_BASE_URLS = [
  "https://api.apib.ai",
  "https://api.aiuxu.com",
  "https://api.aishuch.com",
  "https://api.apimart.ai",
];

// agtoken（https://agtoken.vip）：OpenAI 兼容、同步返回结果，单上游无镜像。
// 与 APIMart 的异步任务格式彼此独立，不做任何请求/响应格式转换。
const AGTOKEN_BASE_URL = "https://agtoken.vip";
const AGTOKEN_TIMEOUT_MS = 600000;
// AI 对话同步长请求：推理模型（gpt-6 系）可能超过 2 分钟，给 300 秒
const CHAT_TIMEOUT_MS = 300000;

// 浏览器生图任务队列(内存态):站点 id → 允许的页面 origin;任务/结果 10 分钟过期
const browserTasks = new Map();
const BROWSER_SITE_TTL_MS = 10 * 60 * 1000;
const BROWSER_SITE_ORIGINS = {
  gemini: ["https://gemini.google.com"],
  chatgpt: ["https://chatgpt.com", "https://chat.openai.com"],
};

function normalizeBrowserOrigin(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try {
    const parsed = new URL(raw.startsWith("http") ? raw : `https://${raw}`);
    return `${parsed.protocol}//${parsed.host}`.toLowerCase();
  } catch {
    return "";
  }
}

function browserSiteMatches(site, origin) {
  if (!origin) return false;
  const wanted = String(site || "").trim().toLowerCase();
  if (!wanted) return false;
  const allowed = BROWSER_SITE_ORIGINS[wanted];
  if (allowed) return allowed.some(item => item.toLowerCase() === origin);
  return normalizeBrowserOrigin(wanted) === origin;
}

function purgeBrowserTasks() {
  const now = Date.now();
  for (const [id, task] of browserTasks) {
    const expiredAt = task.status === "pending" ? task.createdAt + BROWSER_SITE_TTL_MS
      : task.status === "running" ? (task.claimedAt || task.createdAt) + BROWSER_SITE_TTL_MS
        : (task.result ? (task.result.finishedAt || 0) + BROWSER_SITE_TTL_MS : task.createdAt + BROWSER_SITE_TTL_MS);
    if (now >= expiredAt) browserTasks.delete(id);
  }
}

// --- 自动清理旧进程（解决启动闪退 / 端口占用） ---
function readBody(req, maxBytes = 128 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let rejected = false;
    req.on("data", chunk => {
      if (rejected) return;
      total += chunk.length;
      if (total > maxBytes) {
        rejected = true;
        chunks.length = 0;
        reject(new Error(`请求内容超过限制（最大 ${Math.round(maxBytes / 1024 / 1024)}MB）`));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => { if (!rejected) resolve(Buffer.concat(chunks)); });
    req.on("error", reject);
  });
}

function githubRequest(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) { reject(new Error("下载重定向次数过多")); return; }
    const request = https.get(url, {
      headers: {
        "User-Agent": `CanvasFlow/${APP_VERSION}`,
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      timeout: 20000,
    }, response => {
      if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
        response.resume();
        githubRequest(new URL(response.headers.location, url).toString(), redirects + 1).then(resolve, reject);
        return;
      }
      resolve(response);
    });
    request.on("timeout", () => request.destroy(new Error("连接 GitHub 超时")));
    request.on("error", reject);
  });
}

async function githubJson(url) {
  const response = await githubRequest(url);
  const chunks = [];
  for await (const chunk of response) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString("utf-8");
  if (response.statusCode < 200 || response.statusCode >= 300) throw new Error(`GitHub 返回 HTTP ${response.statusCode}`);
  return JSON.parse(text);
}

function versionParts(value) {
  return String(value || "").replace(/^v/i, "").split(/[.-]/).slice(0, 3).map(part => Number.parseInt(part, 10) || 0);
}

function isNewerVersion(candidate, current) {
  const next = versionParts(candidate);
  const now = versionParts(current);
  for (let i = 0; i < 3; i++) {
    if (next[i] !== now[i]) return next[i] > now[i];
  }
  return false;
}

async function latestReleaseInfo() {
  if (releaseCache && Date.now() - releaseCacheAt < 10 * 60 * 1000) return releaseCache;
  let info;
  try {
    const release = await githubJson(RELEASES_API);
    const setupAssets = (release.assets || []).filter(asset => /^CanvasFlow-Setup\.exe$/i.test(asset.name));
    if (setupAssets.length !== 1) throw new Error(`最新 Release 应包含且只包含一个 CanvasFlow-Setup.exe，当前检测到 ${setupAssets.length} 个`);
    const asset = setupAssets[0];
    info = {
      latestVersion: String(release.tag_name || release.name || "").replace(/^v/i, ""),
      releaseName: release.name || release.tag_name,
      notes: release.body || "",
      pageUrl: release.html_url,
      asset: { name: asset.name, size: asset.size, url: asset.browser_download_url, digest: asset.digest || "" },
    };
  } catch (apiError) {
    console.warn("[Update] GitHub API unavailable, using public release page", { message: apiError.message });
    const response = await new Promise((resolve, reject) => {
      const request = https.get(RELEASES_LATEST, { headers: { "User-Agent": `CanvasFlow/${APP_VERSION}` }, timeout: 20000 }, resolve);
      request.on("timeout", () => request.destroy(new Error("连接 GitHub 超时")));
      request.on("error", reject);
    });
    const location = response.headers.location || "";
    response.resume();
    const match = location.match(/\/releases\/tag\/([^/?#]+)/i);
    if (!match) throw apiError;
    const tag = decodeURIComponent(match[1]);
    info = {
      latestVersion: tag.replace(/^v/i, ""), releaseName: tag, notes: "", pageUrl: new URL(location, RELEASES_LATEST).toString(),
      asset: { name: "CanvasFlow-Setup.exe", size: 0, digest: "", url: `https://github.com/wuxinliuyun-art/canvasflow/releases/download/${encodeURIComponent(tag)}/CanvasFlow-Setup.exe` },
    };
  }
  releaseCache = {
    currentVersion: APP_VERSION,
    ...info,
    hasUpdate: isNewerVersion(info.latestVersion, APP_VERSION),
    canAutoInstall: !!(info.asset && info.asset.digest),
  };
  releaseCacheAt = Date.now();
  return releaseCache;
}

async function proxyRequest(method, targetUrl, headers, body, timeoutMs = 120000) {
  const agtoken = new URL(targetUrl).origin === AGTOKEN_BASE_URL;
  for (let attempt = 0; ; attempt++) {
    try {
      return await proxyRequestOnce(method, targetUrl, headers, body, timeoutMs);
    } catch (error) {
      if (!agtoken) throw error;
      if (attempt === 0 && error.beforeTlsHandshake && ["ECONNRESET", "EPIPE"].includes(error.code)) {
        console.warn("[AGToken] TLS 握手中断，尚未发送业务请求，1 秒后重试一次");
        await new Promise(resolve => setTimeout(resolve, 1000));
        continue;
      }
      const hint = error.beforeTlsHandshake
        ? "HTTPS 安全连接建立失败：请检查代理、VPN、安全软件、系统时间及 DNS，或换手机热点对比。"
        : "连接中断或超时：任务结果未知，请先到站点任务记录确认是否已生成，再决定重试，避免重复扣费。";
      throw new Error(`agtoken ${hint}（${error.code || "NETWORK_ERROR"}）`, { cause: error });
    }
  }
}

function proxyRequestOnce(method, targetUrl, headers, body, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    let socketAssigned = false;
    let tlsEstablished = false;
    const parsed = new URL(targetUrl);
    const options = {
      method,
      hostname: parsed.hostname,
      path: parsed.pathname + parsed.search,
      port: 443,
      headers: {
        "Content-Type": "application/json",
        ...headers,
      },
    };

    const proxyReq = https.request(options, proxyRes => {
      const chunks = [];
      proxyRes.on("data", chunk => chunks.push(chunk));
      proxyRes.on("error", reject);
      proxyRes.on("aborted", () => reject(Object.assign(new Error("响应接收中断"), { code: "ECONNRESET" })));
      proxyRes.on("end", () => {
        const data = Buffer.concat(chunks);
        resolve({ status: proxyRes.statusCode, headers: proxyRes.headers, body: data });
      });
    });

    proxyReq.on("socket", socket => {
      socketAssigned = true;
      // Reused sockets have completed their handshake before this request.
      tlsEstablished = !socket.connecting && socket.encrypted && !!socket.getProtocol?.();
      if (!tlsEstablished) socket.once("secureConnect", () => { tlsEstablished = true; });
    });
    proxyReq.on("error", error => {
      error.beforeTlsHandshake = socketAssigned && !tlsEstablished && !proxyReq.reusedSocket;
      reject(error);
    });
    proxyReq.setTimeout(timeoutMs, () => {
      const error = Object.assign(new Error("timeout"), { code: "ETIMEDOUT" });
      proxyReq.destroy(error);
      reject(error);
    });

    if (body) proxyReq.write(body);
    proxyReq.end();
  });
}

async function tryProxyRequest(method, pathStr, headers, body, timeoutMs = 120000) {
  let lastError = null;
  let lastRetryableResult = null;
  for (const baseUrl of API_BASE_URLS) {
    try {
      const result = await proxyRequest(method, baseUrl + pathStr, headers, body, timeoutMs);
      console.log(`[Proxy] ${baseUrl}${pathStr} -> ${result.status}`);
      if ([500, 502, 503, 504].includes(result.status)) {
        lastRetryableResult = result;
        console.log(`[Proxy] ${baseUrl}${pathStr} returned ${result.status}, trying next...`);
        continue;
      }
      return result;
    } catch (err) {
      lastError = err;
      console.log(`[Proxy] ${baseUrl}${pathStr} failed: ${err.message}, trying next...`);
    }
  }
  if (lastRetryableResult) return lastRetryableResult;
  throw lastError || new Error("所有 API 地址均不可达");
}

// 自定义 OpenAI 兼容站点的通用透传：proxyRequest 硬编码 https:443，无法访问
// 本地推理服务（如 Ollama 的 http://127.0.0.1:11434），此函数按协议分流并支持任意端口。
function proxyRequestAny(method, targetUrl, headers, body, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    let parsed;
    try { parsed = new URL(targetUrl); }
    catch (error) { reject(new Error("无效的接口地址: " + targetUrl)); return; }
    const isHttps = parsed.protocol === "https:";
    if (!isHttps && parsed.protocol !== "http:") {
      reject(new Error("接口地址仅支持 http/https 协议"));
      return;
    }
    const options = {
      method,
      hostname: parsed.hostname,
      path: parsed.pathname + parsed.search,
      port: parsed.port || (isHttps ? 443 : 80),
      headers: {
        "Content-Type": "application/json",
        ...headers,
      },
    };
    const proxyReq = (isHttps ? https : http).request(options, proxyRes => {
      const chunks = [];
      proxyRes.on("data", chunk => chunks.push(chunk));
      proxyRes.on("end", () => {
        resolve({ status: proxyRes.statusCode, headers: proxyRes.headers, body: Buffer.concat(chunks) });
      });
    });
    proxyReq.on("error", reject);
    proxyReq.setTimeout(timeoutMs, () => { proxyReq.destroy(); reject(new Error("timeout")); });
    if (body) proxyReq.write(body);
    proxyReq.end();
  });
}

// 自定义站点的 Base URL 规整：去空白与尾部斜杠，校验 http/https 协议（Base URL 填到 /v1 一级）。
function normalizeCustomChatBaseUrl(raw) {
  const baseUrl = String(raw || "").trim().replace(/\/+$/, "");
  if (!baseUrl || !/^https?:\/\//i.test(baseUrl)) throw new Error("自定义接口地址无效：需以 http:// 或 https:// 开头，并填到 /v1 一级");
  return baseUrl;
}

// 下载上游视频成片（火山 CDN 链接约 24 小时有效），整段读入后交调用方写盘
function downloadVideoToBuffer(videoUrl, timeoutMs = 600000) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(videoUrl);
    if (parsed.protocol !== "https:") { reject(new Error("视频链接必须是 https")); return; }
    const options = { method: "GET", hostname: parsed.hostname, path: parsed.pathname + parsed.search, port: 443, headers: { Accept: "*/*" } };
    const videoReq = https.request(options, videoRes => {
      if (videoRes.statusCode !== 200) {
        videoRes.resume();
        reject(new Error(`视频源返回 HTTP ${videoRes.statusCode}`));
        return;
      }
      const chunks = [];
      let total = 0;
      videoRes.on("data", chunk => {
        total += chunk.length;
        if (total > 1024 * 1024 * 1024) { videoReq.destroy(); reject(new Error("视频文件超过 1GB，拒绝保存")); return; }
        chunks.push(chunk);
      });
      videoRes.on("end", () => resolve(Buffer.concat(chunks)));
      videoRes.on("error", reject);
    });
    videoReq.on("error", reject);
    videoReq.setTimeout(timeoutMs, () => { videoReq.destroy(); reject(new Error("视频下载超时")); });
    videoReq.end();
  });
}

async function requestHandler(req, res) {
  const host = String(req.headers.host || "");
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(host)) {
    res.writeHead(403, { "Content-Type": "text/plain;charset=utf-8" });
    res.end("Forbidden host");
    return;
  }
  const origin = String(req.headers.origin || "");
  if (origin) {
    try {
      const parsedOrigin = new URL(origin);
      if (!/^(127\.0\.0\.1|localhost)$/i.test(parsedOrigin.hostname) || parsedOrigin.host !== host) throw new Error("cross origin");
    } catch {
      res.writeHead(403, { "Content-Type": "text/plain;charset=utf-8" });
      res.end("Cross-origin request denied");
      return;
    }
  }
  const parsedUrl = new URL(req.url, "http://localhost");
  let pathname;
  try {
    pathname = decodeURIComponent(parsedUrl.pathname);
  } catch (e) {
    // 畸形百分号编码的请求不能让整个进程崩溃，返回 400 即可
    res.writeHead(400, { "Content-Type": "text/plain;charset=utf-8" });
    res.end("Bad request: malformed URL encoding");
    return;
  }
  if (pathname.startsWith("/api/portfolio/")) return handlePortfolioRequest(req, res, dataRoot, contentRoot);
  const requestApiKey = (apiType = "apimart") => String(req.headers["x-canvasflow-api-key"] || parsedUrl.searchParams.get("apiKey") || secretProvider(apiType) || "");

  if (await comfyuiServer.handle(req, res, { pathname, dataRoot })) return;

  if (pathname === "/api/runtime-paths" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "application/json;charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ dataRoot, exportFolder: path.join(dataRoot, "export") }));
    return;
  }

  if (pathname === "/api/app-state" && req.method === "GET") {
    const state = readJsonFile(path.join(dataRoot, "data", "app-state.json"), null);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ state }));
    return;
  }

  if (pathname === "/api/app-state" && req.method === "POST") {
    try {
      const body = JSON.parse((await readBody(req)).toString("utf-8") || "{}");
      if (!body || !Array.isArray(body.pages)) throw new Error("项目状态格式无效");
      for (const page of body.pages) if (page && page.data && page.data.settings) {
        page.data.settings.apiKey = "";
        page.data.settings.agtokenApiKey = "";
        delete page.data.settings.chatCustomKeys;
      }
      atomicWriteFile(path.join(dataRoot, "data", "app-state.json"), JSON.stringify(body, null, 2));
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: true }));
    } catch (error) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: error.message }));
    }
    return;
  }

  // screenshot settings API removed

  if (pathname === "/api/config" && req.method === "GET") {
    try {
      var config = loadConfig();
      res.writeHead(200, { "Content-Type": "application/json;charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify(config));
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json;charset=utf-8" });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  if (pathname === "/api/config" && req.method === "POST") {
    try {
      var body = JSON.parse((await readBody(req)).toString("utf-8"));
      var config = loadConfig();
      if (typeof body.autoOpenBrowser === "boolean") config.autoOpenBrowser = body.autoOpenBrowser;
      saveConfig(config);
      res.writeHead(200, { "Content-Type": "application/json;charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ success: true }));
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json;charset=utf-8" });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  if (pathname === "/api/update/check" && req.method === "GET") {
    try {
      const info = await latestReleaseInfo();
      res.writeHead(200, { "Content-Type": "application/json;charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify(info));
    } catch (err) {
      console.error("[Update] check failed", { message: err.message });
      res.writeHead(502, { "Content-Type": "application/json;charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ error: `无法检查更新：${err.message}` }));
    }
    return;
  }

  if (pathname === "/api/export-browser" && req.method === "POST") {
    try {
      const body = JSON.parse((await readBody(req)).toString("utf-8"));
      const exportRoot = configuredExportRoot(String(body.folderPath || "export"));
      if (!fs.existsSync(exportRoot)) fs.mkdirSync(exportRoot, { recursive: true });
      const realRoot = fs.realpathSync(exportRoot);
      const token = crypto.randomBytes(18).toString("hex");
      const now = Date.now();
      for (const [key, value] of exportBrowseRoots) if (value.expires < now) exportBrowseRoots.delete(key);
      exportBrowseRoots.set(token, { root: realRoot, label: exportRoot, expires: now + 15 * 60 * 1000 });
      console.log(`[Export] authorized: ${realRoot}`);
      res.writeHead(200, { "Content-Type": "application/json;charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ success: true, url: `/export-browser?token=${token}` }));
    } catch (err) {
      console.error("[Export] create token failed", err);
      res.writeHead(500, { "Content-Type": "application/json;charset=utf-8" });
      res.end(JSON.stringify({ error: `无法查看导出目录：${err.message}` }));
    }
    return;
  }

  if (pathname === "/export-browser" && req.method === "GET") {
    const token = parsedUrl.searchParams.get("token") || "";
    const info = exportBrowseTarget(token, parsedUrl.searchParams.get("path") || "");
    if (!info || !fs.existsSync(info.target) || !fs.statSync(info.target).isDirectory()) {
      res.writeHead(403, { "Content-Type": "text/html;charset=utf-8", "Cache-Control": "no-store" });
      res.end("<!doctype html><meta charset='utf-8'><title>无法查看</title><p>访问已过期或目录不存在，请返回 CanvasFlow 重新打开。</p>");
      return;
    }
    const entries = fs.readdirSync(info.target, { withFileTypes: true }).sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name, "zh-CN"));
    const parent = info.relative.split("/").slice(0, -1).join("/");
    const rows = entries.map(entry => {
      const relative = [info.relative, entry.name].filter(Boolean).join("/");
      const query = `token=${encodeURIComponent(token)}&path=${encodeURIComponent(relative)}`;
      if (entry.isDirectory()) return `<a class="item folder" href="/export-browser?${query}"><span class="icon">📁</span><span>${htmlEscape(entry.name)}</span></a>`;
      const ext = path.extname(entry.name).toLowerCase();
      const isImage = [".png", ".jpg", ".jpeg", ".webp", ".gif"].includes(ext);
      const preview = isImage ? `<img src="/api/export-browser-file?${query}" alt="">` : `<span class="icon">📄</span>`;
      return `<a class="item file" href="/api/export-browser-file?${query}" target="_blank" rel="noopener">${preview}<span>${htmlEscape(entry.name)}</span></a>`;
    }).join("");
    const upLink = info.relative ? `<a class="up" href="/export-browser?token=${encodeURIComponent(token)}&path=${encodeURIComponent(parent)}">← 返回上级</a>` : "";
    const page = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>CanvasFlow 导出文件</title><style>body{margin:0;padding:28px;font:14px system-ui,-apple-system,"Segoe UI",sans-serif;background:#f5f7fb;color:#172033}main{max-width:1100px;margin:auto}header{display:flex;align-items:flex-end;justify-content:space-between;gap:20px;margin-bottom:20px}h1{margin:0 0 5px;font-size:24px}p{margin:0;color:#667085;word-break:break-all}.up{color:#3467eb;text-decoration:none}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:12px}.item{min-height:112px;padding:14px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;border:1px solid #e3e7ef;border-radius:14px;background:#fff;color:#172033;text-decoration:none;box-shadow:0 5px 18px rgba(30,45,70,.05);overflow:hidden}.item:hover{border-color:#7aa2ff;transform:translateY(-1px)}.item img{width:100%;height:92px;object-fit:contain;border-radius:8px;background:#f4f5f7}.item span:last-child{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.icon{font-size:38px}.empty{padding:50px;text-align:center;color:#98a2b3;background:#fff;border-radius:14px}@media(max-width:600px){body{padding:16px}header{align-items:flex-start;flex-direction:column}.grid{grid-template-columns:repeat(2,minmax(0,1fr))}}</style></head><body><main><header><div><h1>CanvasFlow 导出文件</h1><p>${htmlEscape(info.session.label)}${info.relative ? ` / ${htmlEscape(info.relative)}` : ""}</p></div>${upLink}</header>${rows ? `<div class="grid">${rows}</div>` : '<div class="empty">此文件夹暂无内容</div>'}</main></body></html>`;
    res.writeHead(200, { "Content-Type": "text/html;charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    res.end(page);
    return;
  }

  if (pathname === "/api/export-browser-file" && req.method === "GET") {
    const info = exportBrowseTarget(parsedUrl.searchParams.get("token") || "", parsedUrl.searchParams.get("path") || "");
    if (!info || !fs.existsSync(info.target) || !fs.statSync(info.target).isFile()) { res.writeHead(404); res.end("Not found"); return; }
    const ext = path.extname(info.target).toLowerCase();
    res.writeHead(200, { "Content-Type": mime[ext] || "application/octet-stream", "Content-Length": fs.statSync(info.target).size, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    fs.createReadStream(info.target).pipe(res);
    return;
  }

  if (pathname === "/api/custom-library" && req.method === "GET") {
    try {
      const libraryPath = path.join(dataRoot, "data", "custom-library.json");
      const content = (fs.existsSync(libraryPath) ? fs.readFileSync(libraryPath, "utf-8") : '{"textTemplates":[],"imageMaterials":[],"multiNodeTemplates":[],"variableDefinitions":[],"builtinDefaultsInitialized":false}').replace(/^\uFEFF/, "");
      JSON.parse(content);
      res.writeHead(200, { "Content-Type": "application/json;charset=utf-8", "Cache-Control": "no-store" });
      res.end(content);
    } catch (err) {
      console.error("[Library] read failed", err);
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  if (pathname === "/api/custom-library" && req.method === "POST") {
    try {
      const body = await readBody(req);
      const library = JSON.parse(body.toString("utf-8"));
      if (!Array.isArray(library.textTemplates) || !Array.isArray(library.imageMaterials)) throw new Error("素材库格式不正确");
      if (!Array.isArray(library.variableDefinitions)) library.variableDefinitions = [];
      if (!Array.isArray(library.multiNodeTemplates)) library.multiNodeTemplates = [];
      const dataDir = path.join(dataRoot, "data");
      if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
      const libraryPath = path.join(dataDir, "custom-library.json");
      const tempPath = libraryPath + ".tmp";
      fs.writeFileSync(tempPath, JSON.stringify(library, null, 2), "utf-8");
      fs.copyFileSync(tempPath, libraryPath);
      fs.unlinkSync(tempPath);
      console.log(`[Library] saved: texts=${library.textTemplates.length} images=${library.imageMaterials.length} multiNodes=${library.multiNodeTemplates.length} variables=${library.variableDefinitions.length}`);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: true }));
    } catch (err) {
      console.error("[Library] write failed", err);
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  // API proxy routes
  if (pathname === "/api/save-json" && req.method === "POST") {
    try {
      const body = await readBody(req);
      const { name, content } = JSON.parse(body.toString());
      const fileName = path.basename(String(name || ""));
      if (!fileName || !fileName.toLowerCase().endsWith(".json") || fileName !== String(name || "")) throw new Error("JSON文件名不安全");
      const downloadDir = path.join(dataRoot, "download");
      if (!fs.existsSync(downloadDir)) fs.mkdirSync(downloadDir, { recursive: true });
      const filePath = path.join(downloadDir, fileName);
      fs.writeFileSync(filePath, content, "utf-8");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: true, path: filePath }));
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  if (pathname === "/api/auto-backup" && req.method === "POST") {
    try {
      const body = JSON.parse((await readBody(req)).toString("utf-8"));
      const name = path.basename(String(body.name || ""));
      const content = String(body.content || "");
      if (!name || name.length > 100 || !name.toLowerCase().endsWith(".json") || /[<>:"/\\|?*\x00-\x1f]/.test(name)) {
        throw new Error("自动备份文件名格式不正确");
      }
      if (!content) throw new Error("自动备份内容为空");
      JSON.parse(content);
      const backupDir = path.join(dataRoot, "download", "自动备份");
      if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
      const filePath = path.join(backupDir, name);
      const tempPath = path.join(backupDir, `.${name}.${process.pid}.${Date.now()}.tmp`);
      fs.writeFileSync(tempPath, content, "utf-8");
      try {
        fs.copyFileSync(tempPath, filePath);
      } finally {
        if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
      }
      console.info("[AutoBackup] written", { file: filePath, bytes: Buffer.byteLength(content, "utf-8") });
      res.writeHead(200, { "Content-Type": "application/json;charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ success: true, path: filePath }));
    } catch (err) {
      console.error("[AutoBackup] write failed", { message: err.message });
      res.writeHead(400, { "Content-Type": "application/json;charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ error: `自动备份失败：${err.message}` }));
    }
    return;
  }

  if (pathname === "/api/save-export-files" && req.method === "POST") {
    try {
      const body = await readBody(req);
      const { folderName, baseFolder, files } = JSON.parse(body.toString());
      const configuredRoot = baseFolder && baseFolder !== "export" ? (path.isAbsolute(baseFolder) ? path.normalize(baseFolder) : path.resolve(dataRoot, baseFolder)) : path.join(dataRoot, "export");
      const exportDir = path.join(configuredRoot, path.basename(folderName));
      if (!fs.existsSync(exportDir)) fs.mkdirSync(exportDir, { recursive: true });
      const savedFiles = [];
      for (const file of files) {
        const parts = String(file.name || "").replace(/\\/g, "/").split("/").filter(part => part && part !== ".");
        if (!parts.length || parts.includes("..")) throw new Error("导出文件路径不安全");
        const filePath = path.resolve(exportDir, ...parts);
        const exportPrefix = path.resolve(exportDir) + path.sep;
        if (!filePath.startsWith(exportPrefix)) throw new Error("导出文件超出目标目录");
        const parentDir = path.dirname(filePath);
        if (!fs.existsSync(parentDir)) fs.mkdirSync(parentDir, { recursive: true });
        const buf = Buffer.from(file.data.split(",")[1] || file.data, "base64");
        savedFiles.push(writeExportFile(filePath, buf));
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: true, path: exportDir, files: savedFiles }));
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  if (pathname === "/api/download-image" && req.method === "POST") {
    try {
      const body = await readBody(req);
      const { imageUrl } = JSON.parse(body.toString());
      const result = await proxyRequest("GET", imageUrl, {});
      const contentType = result.headers?.["content-type"] || "image/png";
      const base64 = "data:" + contentType + ";base64," + result.body.toString("base64");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ base64 }));
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  if (["/api/generate", "/api/midjourney/generate"].includes(pathname) && req.method === "POST") {
    try {
      const body = await readBody(req);
      const payload = JSON.parse(body.toString());
      // 与其余代理路由同优先级：body._apiKey > 请求头 > 宿主注入的 apimart 槽 key
      // （桌面模式前端三样都不带，落到宿主 key，语义对齐 Windows DesktopApi）
      const apiKey = payload._apiKey || requestApiKey("apimart") || "";
      delete payload._apiKey;

      const { status, body: resBody } = await tryProxyRequest(
        "POST",
        pathname === "/api/midjourney/generate" ? "/v1/midjourney/generations" : "/v1/images/generations",
        { Authorization: `Bearer ${apiKey}` },
        JSON.stringify(payload)
      );

      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(resBody);
    } catch (err) {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: 502, message: "代理请求失败: " + err.message } }));
    }
    return;
  }

  // UXP connection probes must not consume the pending-image queue.
  if (pathname === "/api/ps/status" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ app: "CanvasFlow", version: APP_VERSION }));
    return;
  }

  if (pathname === "/api/ps/return-image" && req.method === "POST") {
    try {
      const body = await readBody(req, 128 * 1024 * 1024);
      const payload = JSON.parse(body.toString());
      const data = String(payload.data || "");
      if (!data.startsWith("data:image/")) throw new Error("回传内容不是图片");
      psReturnQueue.push({ name: String(payload.name || ""), data, at: Date.now() });
      if (psReturnQueue.length > 20) psReturnQueue.shift();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: 400, message: err.message } }));
    }
    return;
  }

  if (pathname === "/api/ps/pending" && req.method === "GET") {
    const items = psReturnQueue.splice(0, psReturnQueue.length);
    res.writeHead(200, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" });
    res.end(JSON.stringify({ data: items }));
    return;
  }
  // agtoken 透传路由（与 APIMart 路由并列，请求格式互不干涉）
  if (pathname === "/api/agtoken/generate" && req.method === "POST") {
    try {
      const body = await readBody(req);
      const payload = JSON.parse(body.toString());
      const apiKey = payload._apiKey || requestApiKey("agtoken") || "";
      delete payload._apiKey;
      const { status, body: resBody } = await proxyRequest(
        "POST",
        AGTOKEN_BASE_URL + "/v1/images/generations",
        { Authorization: `Bearer ${apiKey}` },
        JSON.stringify(payload),
        AGTOKEN_TIMEOUT_MS
      );
      console.log(`[AGToken] /v1/images/generations -> ${status}`);
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(resBody);
    } catch (err) {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: 502, message: "agtoken 请求失败: " + err.message } }));
    }
    return;
  }

  if (pathname === "/api/agtoken/edits" && req.method === "POST") {
    try {
      const body = await readBody(req);
      const payload = JSON.parse(body.toString());
      const apiKey = payload._apiKey || requestApiKey("agtoken") || "";
      delete payload._apiKey;
      const { status, body: resBody } = await proxyRequest(
        "POST",
        AGTOKEN_BASE_URL + "/v1/images/edits",
        { Authorization: `Bearer ${apiKey}` },
        JSON.stringify(payload),
        AGTOKEN_TIMEOUT_MS
      );
      console.log(`[AGToken] /v1/images/edits -> ${status}`);
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(resBody);
    } catch (err) {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: 502, message: "agtoken 请求失败: " + err.message } }));
    }
    return;
  }

  if (pathname === "/api/agtoken/models" && req.method === "GET") {
    try {
      const apiKey = requestApiKey("agtoken");
      const { status, body: resBody } = await proxyRequest(
        "GET",
        AGTOKEN_BASE_URL + "/v1/models",
        { Authorization: `Bearer ${apiKey}` },
        null,
        30000
      );
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(resBody);
    } catch (err) {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: 502, message: "agtoken 请求失败: " + err.message } }));
    }
    return;
  }

  // agtoken 统一视频接口透传（豆包 Seedance 等异步视频模型）：提交任务 + 按任务号轮询，
  // 请求格式与上游 /v1/video/generations 保持一致，不做任何字段转换。
  if (pathname === "/api/agtoken/video-generate" && req.method === "POST") {
    try {
      const body = await readBody(req, 128 * 1024 * 1024);
      const payload = JSON.parse(body.toString());
      const apiKey = payload._apiKey || requestApiKey("agtoken") || "";
      delete payload._apiKey;
      const { status, body: resBody } = await proxyRequest(
        "POST",
        AGTOKEN_BASE_URL + "/v1/video/generations",
        { Authorization: `Bearer ${apiKey}` },
        JSON.stringify(payload),
        300000
      );
      console.log(`[AGToken] /v1/video/generations -> ${status}`);
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(resBody);
    } catch (err) {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: 502, message: "agtoken 视频任务提交失败: " + err.message } }));
    }
    return;
  }

  if (pathname.startsWith("/api/agtoken/video-task/") && req.method === "GET") {
    try {
      const taskId = decodeURIComponent(pathname.slice("/api/agtoken/video-task/".length));
      if (!/^[A-Za-z0-9._:-]{1,200}$/.test(taskId)) throw new Error("任务编号格式不正确");
      const apiKey = requestApiKey("agtoken") || "";
      const { status, body: resBody } = await proxyRequest(
        "GET",
        AGTOKEN_BASE_URL + "/v1/video/generations/" + encodeURIComponent(taskId),
        { Authorization: `Bearer ${apiKey}` },
        null,
        60000
      );
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(resBody);
    } catch (err) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: 400, message: "视频任务查询失败: " + err.message } }));
    }
    return;
  }

  // agtoken Seedance 兼容接口透传（火山方舟同构，带参考视频的任务专用，前端按 task.videoChannel 分流）：
  // 提交 POST /api/v3/contents/generations/tasks + 查询 GET 同前缀/{task_id}（提交与查询必须同一接口族）。
  // 请求格式不做任何字段转换，content[] 多模态素材由前端构造。
  if (pathname === "/api/agtoken/seedance-task" && req.method === "POST") {
    try {
      const body = await readBody(req, 128 * 1024 * 1024);
      const payload = JSON.parse(body.toString());
      const apiKey = payload._apiKey || requestApiKey("agtoken") || "";
      delete payload._apiKey;
      const { status, body: resBody } = await proxyRequest(
        "POST",
        AGTOKEN_BASE_URL + "/api/v3/contents/generations/tasks",
        { Authorization: `Bearer ${apiKey}` },
        JSON.stringify(payload),
        300000
      );
      console.log(`[AGToken] /api/v3/contents/generations/tasks -> ${status}`);
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(resBody);
    } catch (err) {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: 502, message: "Seedance 兼容接口任务提交失败: " + err.message } }));
    }
    return;
  }

  if (pathname.startsWith("/api/agtoken/seedance-task/") && req.method === "GET") {
    try {
      const taskId = decodeURIComponent(pathname.slice("/api/agtoken/seedance-task/".length));
      // 兼容接口任务号形如 task_xxx（含下划线），正则比统一接口的多放行 _
      if (!/^[A-Za-z0-9._:\-_]{1,200}$/.test(taskId)) throw new Error("任务编号格式不正确");
      const apiKey = requestApiKey("agtoken") || "";
      const { status, body: resBody } = await proxyRequest(
        "GET",
        AGTOKEN_BASE_URL + "/api/v3/contents/generations/tasks/" + encodeURIComponent(taskId),
        { Authorization: `Bearer ${apiKey}` },
        null,
        60000
      );
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(resBody);
    } catch (err) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: 400, message: "视频任务查询失败: " + err.message } }));
    }
    return;
  }

  // apimart 统一视频接口透传（MiniMax H3/H3-Max/Hailuo-2.3 等异步视频模型）：
  // 提交 POST /v1/videos/generations（带镜像 failover，与绘图提交同款）+ 查询 GET /v1/tasks/{task_id}
  // （与绘图任务同一查询端点）。请求体不做字段转换，模型间参数差异由前端按视频目录构造。
  // 任务号形如 task_01J9…（含下划线），校验正则比 /api/task/ 多放行 _。
  if (pathname === "/api/apimart/video-generate" && req.method === "POST") {
    try {
      const body = await readBody(req, 128 * 1024 * 1024);
      const payload = JSON.parse(body.toString());
      const apiKey = payload._apiKey || requestApiKey("apimart") || "";
      delete payload._apiKey;
      const { status, body: resBody } = await tryProxyRequest(
        "POST",
        "/v1/videos/generations",
        { Authorization: `Bearer ${apiKey}` },
        JSON.stringify(payload),
        300000
      );
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(resBody);
    } catch (err) {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: 502, message: "apimart 视频任务提交失败: " + err.message } }));
    }
    return;
  }

  if (pathname.startsWith("/api/apimart/video-task/") && req.method === "GET") {
    try {
      const taskId = decodeURIComponent(pathname.slice("/api/apimart/video-task/".length));
      if (!/^[A-Za-z0-9._:\-_]{1,200}$/.test(taskId)) throw new Error("任务编号格式不正确");
      const apiKey = requestApiKey("apimart") || "";
      const { status, body: resBody } = await tryProxyRequest(
        "GET",
        "/v1/tasks/" + encodeURIComponent(taskId),
        { Authorization: `Bearer ${apiKey}` },
        null,
        60000
      );
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(resBody);
    } catch (err) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: 400, message: "视频任务查询失败: " + err.message } }));
    }
    return;
  }

  // 视频引用上传：把本地参考视频换成 apimart 公网 URL（3 天档，免费额度内免费）。
  // body 两种来源：{filePath}（桌面/服务器按路径读盘，文件原地不动）或 {fileName, base64}
  // （浏览器拖拽拿不到路径，读内存上传）。文件字节不落盘、不进存档。
  if (pathname === "/api/apimart/video-upload" && req.method === "POST") {
    try {
      const body = await readBody(req, 96 * 1024 * 1024);
      const payload = JSON.parse(body.toString());
      const apiKey = payload._apiKey || requestApiKey("apimart") || "";
      delete payload._apiKey;
      let fileBuffer = null;
      let fileName = String(payload.fileName || "reference.mp4").replace(/[\\/]/g, "_").slice(0, 120) || "reference.mp4";
      if (payload.filePath) {
        const filePath = String(payload.filePath);
        if (!/\.(mp4|mov|webm)$/i.test(filePath)) throw new Error("参考视频仅支持 MP4 / MOV / WebM 文件");
        if (!fs.existsSync(filePath)) throw new Error("找不到视频文件：" + filePath + "（文件可能已被移动或删除）");
        const stat = fs.statSync(filePath);
        if (!stat.isFile()) throw new Error("目标路径不是文件：" + filePath);
        if (stat.size > 50 * 1024 * 1024) throw new Error(`视频文件超过上传上限 50MB（当前 ${(stat.size / 1024 / 1024).toFixed(1)}MB）`);
        fileBuffer = fs.readFileSync(filePath);
        fileName = payload.fileName || filePath.split(/[\\/]/).pop() || fileName;
      } else if (payload.base64) {
        const clean = String(payload.base64).replace(/^data:[^;,]*;base64,/, "");
        fileBuffer = Buffer.from(clean, "base64");
        if (!fileBuffer.length) throw new Error("视频内容为空，请重新选择文件");
        if (fileBuffer.length > 50 * 1024 * 1024) throw new Error(`视频文件超过上传上限 50MB（当前 ${(fileBuffer.length / 1024 / 1024).toFixed(1)}MB）`);
      } else {
        throw new Error("缺少视频来源（filePath 或 base64）");
      }
      const mime = /\.mov$/i.test(fileName) ? "video/quicktime" : /\.webm$/i.test(fileName) ? "video/webm" : "video/mp4";
      const boundary = "----canvasflow" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
      const multipart = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${encodeURIComponent(fileName)}"\r\nContent-Type: ${mime}\r\n\r\n`),
        fileBuffer,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
      // 上传接口直连主域名（无镜像通道），multipart 体不走 tryProxyRequest 的 JSON 包装
      const { status, body: resBody } = await proxyRequest(
        "POST",
        "https://api.apimart.ai/v1/uploads/videos?retention_days=3",
        { Authorization: `Bearer ${apiKey}`, "Content-Type": `multipart/form-data; boundary=${boundary}` },
        multipart,
        300000
      );
      let upstream = {};
      try { upstream = JSON.parse(resBody.toString()); } catch (_) { /* 非 JSON 响应按原样报错 */ }
      if (status < 200 || status >= 300 || !upstream.url) {
        const message = upstream.error?.message || upstream.message || `视频上传失败（HTTP ${status}）`;
        console.log(`[VideoUpload] apimart 上传失败 HTTP ${status}: ${message}`);
        res.writeHead(status === 401 || status === 402 || status === 413 ? status : 502, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: message }));
        return;
      }
      console.log(`[VideoUpload] apimart 上传成功 ${fileName} ${upstream.bytes || fileBuffer.length}B 有效期至 ${upstream.expires_at || "?"}`);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ url: upstream.url, expiresAt: Number(upstream.expires_at) * 1000 || 0, bytes: Number(upstream.bytes) || fileBuffer.length, fileName }));
    } catch (err) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: err.message || "视频上传失败" }));
    }
    return;
  }

  // 视频结果落盘：把上游返回的临时视频链接（约 24 小时有效）下载到 download/videos，
  // 节点只保存文件名，播放地址由前端按运行模式拼装（浏览器 /download/videos/…，桌面 canvasflow-videos.local）。
  if (pathname === "/api/download-video" && req.method === "POST") {
    try {
      const body = await readBody(req, 1024 * 1024);
      const { url: videoUrl, fileName: requestedName } = JSON.parse(body.toString());
      if (!/^https:\/\//i.test(String(videoUrl || ""))) throw new Error("视频链接不是有效的 https 地址");
      const videosDir = path.join(dataRoot, "download", "videos");
      fs.mkdirSync(videosDir, { recursive: true });
      const safeName = String(requestedName || "").replace(/[\\/:*?"<>|]/g, "_").slice(0, 120) || `video-${Date.now()}.mp4`;
      let fileName = safeName;
      for (let index = 1; index < 1000; index++) {
        try {
          fs.accessSync(path.join(videosDir, fileName));
          const parsed = path.parse(safeName);
          fileName = `${parsed.name} (${index})${parsed.ext || ".mp4"}`;
        } catch (_) { break; }
      }
      const bytes = await downloadVideoToBuffer(videoUrl);
      fs.writeFileSync(path.join(videosDir, fileName), bytes);
      console.log(`[Video] 已保存 ${fileName}（${(bytes.length / 1024 / 1024).toFixed(1)} MB）`);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ fileName, bytes: bytes.length }));
    } catch (err) {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: 502, message: "视频下载失败: " + err.message } }));
    }
    return;
  }

  // AI 对话（chat completions）：按 apiType 分槽透传到两个网关 + 自定义站点，请求格式互不转换。
  // apimart 走 OpenAI 兼容 /api/v1 前缀（响应为 {code,data} 包装，由前端解包）；
  // agtoken 走标准 /v1；custom 走用户自配的 OpenAI 兼容 Base URL（payload.__chatCustom 携带，
  // 桌面宿主对 custom 槽的 key 经 "chatcustom:<siteId>" 槽名透传给 secretProvider）。
  // 对话是同步长请求（推理模型可达数分钟），超时给足 300 秒。
  if (pathname === "/api/chat/completions" && req.method === "POST") {
    try {
      const body = await readBody(req);
      const payload = JSON.parse(body.toString());
      const apiType = payload.apiType === "agtoken" || payload.apiType === "custom" ? payload.apiType : "apimart";
      delete payload.apiType;
      const customChat = apiType === "custom" ? (payload.__chatCustom || {}) : null;
      if (customChat) delete payload.__chatCustom;
      const secretSlot = apiType === "custom" ? `chatcustom:${customChat.siteId || ""}` : apiType;
      const apiKey = payload._apiKey || requestApiKey(secretSlot) || "";
      delete payload._apiKey;
      payload.stream = payload.stream === true;
      const headers = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
      let result;
      if (apiType === "agtoken") {
        result = await proxyRequest("POST", AGTOKEN_BASE_URL + "/v1/chat/completions", headers, JSON.stringify(payload), CHAT_TIMEOUT_MS);
        console.log(`[AGToken] /v1/chat/completions -> ${result.status}`);
      } else if (apiType === "custom") {
        const baseUrl = normalizeCustomChatBaseUrl(customChat.baseUrl);
        // 防御性：model 若仍带 "custom:<siteId>:" 完整前缀则剥掉（正常链路前端已剥成真实模型名）
        if (typeof payload.model === "string") {
          const stripped = payload.model.replace(/^custom:[^:]+:/, "");
          if (stripped && stripped !== payload.model) payload.model = stripped;
        }
        result = await proxyRequestAny("POST", baseUrl + "/chat/completions", headers, JSON.stringify(payload), CHAT_TIMEOUT_MS);
        console.log(`[ChatCustom] ${baseUrl}/chat/completions -> ${result.status}`);
      } else {
        result = await tryProxyRequest("POST", "/api/v1/chat/completions", headers, JSON.stringify(payload), CHAT_TIMEOUT_MS);
      }
      res.writeHead(result.status, { "Content-Type": "application/json" });
      res.end(result.body);
    } catch (err) {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: 502, message: "对话请求失败: " + err.message } }));
    }
    return;
  }

  // 自定义 OpenAI 兼容站点：拉取模型列表（GET {baseUrl}/models），供设置面板"获取模型列表"自动填充。
  if (pathname === "/api/chat-custom/models" && req.method === "POST") {
    try {
      const payload = JSON.parse((await readBody(req)).toString("utf-8") || "{}");
      const baseUrl = normalizeCustomChatBaseUrl(payload.baseUrl);
      const apiKey = String(payload._apiKey || requestApiKey(`chatcustom:${payload.siteId || ""}`) || "");
      const headers = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
      const result = await proxyRequestAny("GET", baseUrl + "/models", headers, null, 20000);
      console.log(`[ChatCustom] ${baseUrl}/models -> ${result.status}`);
      res.writeHead(result.status, { "Content-Type": "application/json" });
      res.end(result.body);
    } catch (err) {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: 502, message: "获取模型列表失败: " + err.message } }));
    }
    return;
  }

  // 浏览器生图:CanvasFlow 前端 push 任务 → 浏览器扩展内容脚本 claim 并在站点页面模拟人工操作 → result 回传。
  // 队列仅存内存;任务 10 分钟未取/未完自动过期,结果取走后保留 10 分钟供前端轮询。
  if (pathname === "/api/browser-transfer" && req.method === "POST") {
    try {
      const result = browserTransfer(JSON.parse((await readBody(req)).toString()));
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(result));
    } catch (error) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: error.message }));
    }
    return;
  }

  if (pathname === "/api/browser-task" && req.method === "POST") {
    try {
      const body = await readBody(req);
      const payload = JSON.parse(body.toString());
      const site = String(payload.site || "").trim();
      if (!site) throw new Error("缺少站点");
      const task = {
        id: `bt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        kind: payload.kind === "text" ? "text" : "image",
        site,
        pageUrl: String(payload.pageUrl || ""),
        newConversation: payload.newConversation === true,
        prompt: String(payload.prompt || ""),
        images: Array.isArray(payload.images) ? payload.images.filter(url => typeof url === "string" && url.startsWith("data:image/")).slice(0, 8) : [],
        nodeId: String(payload.nodeId || ""),
        status: "pending",
        createdAt: Date.now(),
        claimedAt: 0,
        claimOrigin: "",
        result: null,
      };
      browserTasks.set(task.id, task);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ taskId: task.id }));
    } catch (err) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: 400, message: err.message } }));
    }
    return;
  }

  // Metadata only: background can open the target page without claiming the task.
  if (pathname === "/api/browser-task/pending" && req.method === "GET") {
    purgeBrowserTasks();
    const tasks = [...browserTasks.values()].filter(task => task.status === "pending")
      .map(task => ({ id: task.id, kind: task.kind || "image", site: task.site, pageUrl: task.pageUrl || "", newConversation: task.newConversation }));
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ tasks }));
    return;
  }

  // 扩展内容脚本领取任务:按来源 origin 匹配(内置站点 id 会映射到允许的 origin 列表)
  if (pathname === "/api/browser-task/next" && req.method === "GET") {
    try {
      purgeBrowserTasks();
      const origin = normalizeBrowserOrigin(parsedUrl.searchParams.get("origin") || "");
      let found = null;
      for (const task of browserTasks.values()) {
        if ([...browserTasks.values()].some(item => item.status === "running")) break;
        if (task.status !== "pending") continue;
        if (!browserSiteMatches(task.site, origin)) break;
        task.status = "running";
        task.claimedAt = Date.now();
        task.claimOrigin = origin;
        found = { id: task.id, kind: task.kind || "image", site: task.site, prompt: task.prompt, images: task.images };
        break;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ task: found }));
    } catch (err) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: 400, message: err.message } }));
    }
    return;
  }

  if (pathname === "/api/browser-task/cancel" && req.method === "POST") {
    try { const payload = JSON.parse((await readBody(req)).toString()); const task = browserTasks.get(String(payload.taskId || "")); if (task?.status === "pending") task.status = "cancelled"; res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true })); }
    catch { res.writeHead(400); res.end("{}"); }
    return;
  }

  if (pathname === "/api/browser-task/result" && req.method === "POST") {
    try {
      const body = await readBody(req);
      const payload = JSON.parse(body.toString());
      const task = browserTasks.get(String(payload.taskId || ""));
      if (!task) throw new Error("任务不存在或已过期");
      if (payload.ok) {
        task.status = "completed";
        task.result = {
          images: Array.isArray(payload.images) ? payload.images.filter(url => typeof url === "string" && url.startsWith("data:image/")) : [],
          text: String(payload.text || ""),
          finishedAt: Date.now(),
        };
      } else {
        task.status = "failed";
        task.result = { error: String(payload.error || "浏览器生成失败"), finishedAt: Date.now() };
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: 400, message: err.message } }));
    }
    return;
  }

  if (pathname.startsWith("/api/browser-task/status/") && req.method === "GET") {
    purgeBrowserTasks();
    const task = browserTasks.get(pathname.slice("/api/browser-task/status/".length));
    res.writeHead(200, { "Content-Type": "application/json" });
    if (!task) {
      res.end(JSON.stringify({ status: "expired" }));
    } else {
      res.end(JSON.stringify({ status: task.status, ...(task.result || {}) }));
    }
    return;
  }

  if (pathname === "/api/verify" && req.method === "GET") {
    try {
      const apiKey = requestApiKey();
      const { status } = await tryProxyRequest(
        "GET",
        "/v1/tasks/verify_test_nonexistent",
        { Authorization: `Bearer ${apiKey}` }
      );
      if (status === 401 || status === 403) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ valid: false, message: "API Key 无效" }));
      } else {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ valid: true, message: "API Key 有效" }));
      }
    } catch (err) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ valid: false, message: "验证失败: " + err.message }));
    }
    return;
  }

  if (pathname.startsWith("/api/task/") && req.method === "GET") {
    try {
      const taskId = pathname.replace("/api/task/", "");
      const apiKey = requestApiKey();

      const { status, body: resBody } = await tryProxyRequest(
        "GET",
        `/v1/tasks/${taskId}`,
        { Authorization: `Bearer ${apiKey}` }
      );

      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(resBody);
    } catch (err) {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: 502, message: "代理请求失败: " + err.message } }));
    }
    return;
  }

  if (pathname === "/api/models" && req.method === "GET") {
    res.setHeader("Access-Control-Allow-Origin", "*"); // CF_PANEL_PROBE
    try {
      const apiKey = requestApiKey();
      const { status, body: resBody } = await tryProxyRequest(
        "GET",
        "/v1/models",
        { Authorization: `Bearer ${apiKey}` }
      );
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(resBody);
    } catch (err) {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: 502, message: "代理请求失败: " + err.message } }));
    }
    return;
  }

  if (pathname === "/api/balance" && req.method === "GET") {
    try {
      const apiKey = requestApiKey();
      const { status, body: resBody } = await tryProxyRequest(
        "GET",
        "/v1/balance",
        { Authorization: `Bearer ${apiKey}` }
      );
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(resBody);
    } catch (err) {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: 502, message: "代理请求失败: " + err.message } }));
    }
    return;
  }

  if (pathname === "/api/save-images" && req.method === "POST") {
    try {
      const body = await readBody(req);
      const { files } = JSON.parse(body.toString());
      const imagesDir = path.join(dataRoot, "download", "images");
      if (!fs.existsSync(imagesDir)) fs.mkdirSync(imagesDir, { recursive: true });
      const results = [];
      for (const file of files) {
        const filePath = path.join(imagesDir, path.basename(file.name));
        const buf = Buffer.from(file.data, "base64");
        fs.writeFileSync(filePath, buf);
        results.push({ name: file.name, saved: true });
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: true, files: results }));
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  if (pathname === "/api/custom-material" && req.method === "POST") {
    try {
      const body = await readBody(req);
      const { name, data } = JSON.parse(body.toString());
      const imagesDir = path.join(dataRoot, "download", "images");
      if (!fs.existsSync(imagesDir)) fs.mkdirSync(imagesDir, { recursive: true });
      const ext = (name.match(/\.(\w+)$/) || [])[1] || "png";
      const safeName = name.replace(/[^a-zA-Z0-9_\-\u4e00-\u9fa5\.]/g, "_");
      const fileName = `custom_${Date.now()}_${safeName}`;
      const filePath = path.join(imagesDir, fileName);
      const buf = Buffer.from(data, "base64");
      fs.writeFileSync(filePath, buf);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: true, fileName }));
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  if (pathname === "/api/custom-material" && req.method === "DELETE") {
    try {
      const body = await readBody(req);
      const { fileName } = JSON.parse(body.toString());
      const filePath = path.join(dataRoot, "download", "images", fileName);
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: true }));
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  // Static file serving (优先内存缓存)
  if (pathname === "/") pathname = "/index.html";
  console.log(`[Static] root=${root}, pathname=${pathname}`);
  var staticContent = readStaticFile(pathname);
  if (staticContent !== null) {
    var ext = path.extname(pathname);
    res.writeHead(200, { "Content-Type": mime[ext] || "application/octet-stream", "Cache-Control": pathname === "/index.html" ? "no-store" : "no-cache" });
    res.end(staticContent);
    return;
  }
  // 回退到磁盘读取（download/images 等非缓存文件）
  var relPath = pathname.replace(/^\//, "");
  var file = path.join(contentRoot, relPath);
  if (file !== contentRoot && !file.startsWith(contentRoot + path.sep)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  console.log(`[Static] try root: ${file}`);
  fs.readFile(file, (err, data) => {
    if (err) {
      console.log(`[Static] root miss, trying dataRoot`);
      // 如果在 root 下没找到，尝试 dataRoot（自定义素材等文件保存在 exe 所在目录）
      var altFile = path.join(dataRoot, relPath);
      if (altFile !== dataRoot && altFile !== file && altFile.startsWith(dataRoot + path.sep)) {
        fs.readFile(altFile, (err2, data2) => {
          if (err2) {
            console.log(`[Static] dataRoot read error: ${err2.code} ${err2.message}, altFile=${altFile}`);
            res.writeHead(404);
            res.end("Not found");
            return;
          }
      console.log(`[Static] dataRoot hit: ${altFile}`);
      const ext2 = path.extname(altFile);
      res.writeHead(200, { "Content-Type": mime[ext2] || "application/octet-stream", "Cache-Control": "no-cache" });
      res.end(data2);
        });
        return;
      }
      console.log(`[Static] dataRoot prefix failed, altFile=${altFile}, dataRoot=${dataRoot}`);
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    console.log(`[Static] root hit: ${file}`);
    const ext = path.extname(file);
    res.writeHead(200, { "Content-Type": mime[ext] || "application/octet-stream", "Cache-Control": "no-cache" });
    res.end(data);
  });
}

// CEP 面板发现文件：面板读取 %APPDATA%\CanvasFlowBridge\bridge.json 定位本服务；
// 桌面版写同一文件（各写各的端口，后启动者生效，面板会探测确认）。
function writeBridgeDiscovery(port) {
  try {
    const os = require("os");
    const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
    const folder = path.join(appData, "CanvasFlowBridge");
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "bridge.json"), JSON.stringify({ port, pid: process.pid, source: "server" }));
  } catch (error) {
    console.warn(`[Start] 写入面板发现文件失败：${error.message}`);
  }
}
function startCanvasFlowServer(options = {}) {
  configureRuntime(options);
  const server = http.createServer(requestHandler);
  const requestedPort = Number(options.port || process.env.PORT || 5173);
  return new Promise((resolve, reject) => {
    const tryListen = (candidate, attempts = 0) => {
      const onError = error => {
        server.removeListener("listening", onListening);
        if (error.code === "EADDRINUSE" && attempts < 19) {
          console.warn(`[Start] port ${candidate} in use, switching to ${candidate + 1}`);
          setTimeout(() => tryListen(candidate + 1, attempts + 1), 100);
          return;
        }
        reject(error);
      };
      const onListening = () => {
        server.removeListener("error", onError);
        const address = server.address();
        const activePort = address && typeof address === "object" ? address.port : candidate;
        const url = `http://127.0.0.1:${activePort}/`;
        writeBridgeDiscovery(activePort);
        console.log(`[Start] CanvasFlow server: ${url}`);
        resolve({ server, port: activePort, url, dataRoot, close: () => new Promise(done => server.close(done)) });
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(candidate, "127.0.0.1");
    };
    tryListen(requestedPort);
  });
}

module.exports = { startCanvasFlowServer, latestReleaseInfo, APP_VERSION };

if (require.main === module) {
  startCanvasFlowServer({ dataRoot: root }).then(instance => {
    console.log(`CanvasFlow source mode: ${instance.url}`);
    process.on("SIGINT", () => instance.close().then(() => process.exit(0)));
  }).catch(error => {
    console.error("Server start failed:", error.message);
    process.exitCode = 1;
  });
}
