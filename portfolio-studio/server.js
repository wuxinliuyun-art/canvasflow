'use strict';
/*
 * Portfolio Studio 本地服务
 * —— 静态资源（no-store / no-cache，仿 CanvasFlow 缓存策略）+ 作品集数据/参考图/生成图 API + MCP 接线。
 * 零依赖，仅 Node 内置模块。启动：node server.js，默认 http://127.0.0.1:5273（占用自动 +1）。
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { McpClient } = require('./mcp/mcp-client');

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const PAGES_DIR = path.join(DATA_DIR, 'pages');
const PRODUCTS_DIR = path.join(DATA_DIR, 'products');
const BACKUPS_DIR = path.join(DATA_DIR, 'backups');
const EXPORT_DIR = path.join(ROOT, 'export');
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const REF_DIR = path.join(ROOT, '参考图库');   // 参考图库固定在项目目录下，启动时自动建好编号子文件夹
for (const d of [DATA_DIR, PAGES_DIR, PRODUCTS_DIR, BACKUPS_DIR, EXPORT_DIR]) fs.mkdirSync(d, { recursive: true });

const embedded = process.argv.includes('--canvasflow');
const PORT_BASE = embedded ? 5273 : Number(process.env.PORT || 5273);
const BODY_LIMIT = 128 * 1024 * 1024;
const BACKUP_KEEP = 10;

// ---------- 状态 ----------

function defaultState() {
  return {
    version: 1,
    settings: {
      aspectRatio: '3:4',        // 画面比例，直接取模型支持的比例档（所选模型决定可选范围）
      styleKeywords: '',
      personal: {
        portfolioName: '工业设计作品集',
        author: '',
        year: String(new Date().getFullYear()),
        intro: '',
        skills: '',
        experience: '',
        contact: ''
      },
      canvasflowUrl: '',
      apimartApiKey: '',         // 本地单机工具，key 明文存 data/state.json
      agtokenApiKey: '',
      apiType: 'agtoken',
      model: 'gpt-image-2.5-flare',
      resolution: '1k',
      quality: 'medium',
      binding: 'none',
      concurrency: 3
    },
    refLibrary: { rootPath: REF_DIR, sections: {}, folders: {}, styleRefPath: '' },
    structure: { cover: true, intro: true, toc: false, backcover: true },
    fixedCopy: {},             // 固定页手改文案：{ cover: {title, content, manual} ... }
    products: [],
    pageResults: {},
    productImages: {}
  };
}

// 旧状态文件兼容 + 参考图库路径缺省 + 设置字段迁移
function normalizeState(st) {
  if (!st.settings || typeof st.settings !== 'object') st.settings = defaultState().settings;
  const s = st.settings;
  if (!s.aspectRatio) {
    // 旧版页面设置 → 比例档
    const legacy = s.pageSize || 'A4';
    s.aspectRatio = legacy === '16:9' ? '16:9' : (legacy === 'custom'
      ? ((Number(s.customWidthMm) || 210) >= (Number(s.customHeightMm) || 297) ? '4:3' : '3:4')
      : (s.orientation === 'landscape' ? '4:3' : '3:4'));
  }
  delete s.pageSize; delete s.customWidthMm; delete s.customHeightMm; delete s.orientation; delete s.spread;
  if (!st.refLibrary || typeof st.refLibrary !== 'object') st.refLibrary = {};
  if (!st.refLibrary.rootPath) st.refLibrary.rootPath = REF_DIR;
  if (!st.refLibrary.sections) st.refLibrary.sections = {};
  if (!st.refLibrary.folders) st.refLibrary.folders = {};
  if (st.refLibrary.styleRefPath == null) st.refLibrary.styleRefPath = '';
  return st;
}

let currentState = normalizeState((() => {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch (e) { return defaultState(); }
})());

function persistState(next) {
  next = normalizeState(next);
  try {
    if (fs.existsSync(STATE_FILE)) {
      fs.copyFileSync(STATE_FILE, path.join(BACKUPS_DIR, 'state-' + Date.now() + '.json'));
      const backups = fs.readdirSync(BACKUPS_DIR).filter((f) => f.startsWith('state-')).sort();
      while (backups.length > BACKUP_KEEP) fs.unlinkSync(path.join(BACKUPS_DIR, backups.shift()));
    }
  } catch (e) { /* 备份失败不阻塞保存 */ }
  fs.writeFileSync(STATE_FILE, JSON.stringify(next, null, 2));
  currentState = next;
}

// ---------- 参考图扫描 ----------

const SECTION_ALIASES = {
  market: ['市场调研', '市场', '竞品'],
  user: ['用户调研', '用户'],
  mood: ['意向图', '意向', 'moodboard', 'mood', '情绪板'],
  sketch: ['草图', '手绘', 'sketch'],
  render: ['整体效果', '效果图', '渲染', 'render'],
  detail: ['细节图', '细节', 'detail'],
  cmf: ['配色图', '配色', 'cmf', '材质'],
  scene: ['场景图', '场景', 'scene'],
  style: ['风格参考', '风格', 'style'],
  // 固定页样式参考（可选）
  cover: ['封面', 'cover'],
  intro: ['自我介绍', '个人介绍', '关于我', 'intro'],
  toc: ['目录', 'toc'],
  backcover: ['封底', 'backcover']
};

const IMAGE_FILE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp']);

function matchSection(dirName) {
  // 去掉排序用的数字前缀（"04 市场调研" → "市场调研"），再按别名匹配
  const n = dirName.trim().replace(/^\d+[\s._-]*/, '').toLowerCase();
  for (const [type, aliases] of Object.entries(SECTION_ALIASES)) {
    if (aliases.some((a) => a.toLowerCase() === n)) return type;
  }
  return null;
}

// 参考图库子文件夹：编号前缀保证资源管理器里按作品集顺序排列
const REF_FOLDERS = [
  ['style', '00 风格参考'], ['cover', '01 封面'], ['intro', '02 自我介绍'], ['toc', '03 目录'],
  ['market', '04 市场调研'], ['user', '05 用户调研'], ['mood', '06 意向图'], ['sketch', '07 草图'],
  ['render', '08 整体效果'], ['detail', '09 细节图'], ['cmf', '10 配色图'], ['scene', '11 场景图'],
  ['backcover', '12 封底']
];
const REF_README = [
  '参考图库使用说明',
  '',
  '把参考图片（png / jpg / webp）放进对应编号文件夹即可，切到「参考图库」页会自动读取，也可点「刷新」。',
  '  00 风格参考        全局风格参考图（必选一张，作为每页第 1 张参考图；缺省取第一张，可在页面上 ★ 更换）',
  '  01 封面 … 12 封底   各页的版式样式参考（可选）；每个文件夹里启用的第一张作为该页的样式参考图',
  '',
  '文件夹名前的编号只用于排序；图片可随时增删，文件夹名请勿修改。',
  ''
].join('\r\n');

// 只补缺失的板块文件夹（用户若已有未编号的同名文件夹则沿用，不重复创建）
function ensureRefLibrary() {
  fs.mkdirSync(REF_DIR, { recursive: true });
  const present = new Set();
  for (const ent of fs.readdirSync(REF_DIR, { withFileTypes: true })) {
    if (ent.isDirectory()) { const t = matchSection(ent.name); if (t) present.add(t); }
  }
  for (const [type, name] of REF_FOLDERS) {
    if (!present.has(type)) fs.mkdirSync(path.join(REF_DIR, name), { recursive: true });
  }
  const readme = path.join(REF_DIR, '说明.txt');
  if (!fs.existsSync(readme)) fs.writeFileSync(readme, '\uFEFF' + REF_README);
}

function listImages(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return []; }
  const out = [];
  for (const ent of entries) {
    if (!ent.isFile() || ent.name.startsWith('.')) continue;
    const ext = path.extname(ent.name).toLowerCase();
    if (!IMAGE_FILE_EXTS.has(ext)) continue;
    out.push({ path: path.join(dir, ent.name), name: ent.name });
  }
  out.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  return out;
}

function scanRefs(rootPath) {
  const resolved = path.resolve(rootPath);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw new Error('目录不存在或不是文件夹：' + rootPath);
  }
  const sections = {};
  const folders = {};   // 已匹配到板块的子文件夹路径（含空文件夹，供界面提示"把图放到哪"）
  const unclassified = [];
  let entries;
  try { entries = fs.readdirSync(resolved, { withFileTypes: true }); } catch (e) { entries = []; }
  for (const ent of entries) {
    if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
    const type = matchSection(ent.name);
    const dir = path.join(resolved, ent.name);
    const images = listImages(dir);
    if (type) {
      folders[type] = dir;
      if (images.length) sections[type] = images;
    } else if (images.length) {
      unclassified.push({ folder: ent.name, images });
    }
  }
  // 根目录散落图片归入未归类
  const loose = listImages(resolved);
  if (loose.length) unclassified.push({ folder: '(根目录)', images: loose });
  return { rootPath: resolved, sections, folders, unclassified };
}

/* 读取状态前清理悬空历史：图片文件已被删除/移动的记录剔除并提示，避免界面残留打不开的"幽灵结果" */
function pruneMissingImages(st) {
  let lost = 0;
  const check = (pr) => {
    if (!pr || !Array.isArray(pr.history) || !pr.history.length) return;
    const before = pr.history.length;
    pr.history = pr.history.filter((h) => {
      try { return !!h.imagePath && fs.existsSync(h.imagePath); } catch (e) { return false; }
    });
    lost += before - pr.history.length;
    if (!pr.history.length) {
      if (pr.status === 'done' || pr.status === 'queued' || pr.status === 'running') pr.status = 'idle';
      pr.currentIndex = 0;
    } else if (pr.currentIndex >= pr.history.length) {
      pr.currentIndex = pr.history.length - 1;
    }
  };
  for (const pr of Object.values(st.pageResults || {})) check(pr);
  for (const pi of Object.values(st.productImages || {})) {
    check(pi);
    if ((!pi.history || !pi.history.length) && (pi.status === 'confirmed' || pi.status === 'pending')) pi.status = 'none';
  }
  if (lost) console.log('[portfolio-studio] 已清理 ' + lost + ' 条历史记录：其图片文件在 data 目录中已不存在（文件被删除或移动不影响机制本身，重新生成即可恢复）');
}

// ---------- HTTP 基础 ----------

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > BODY_LIMIT) { reject(new Error('请求体超过 128MB 上限')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf'
};
const TEXT_CACHEABLE = new Set(['.js', '.css', '.json', '.svg']);
const textCache = new Map(); // file -> { mtimeMs, buf }

function serveFile(res, filePath, cacheControl) {
  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME[ext] || 'application/octet-stream';
  let buf;
  if (TEXT_CACHEABLE.has(ext)) {
    let mtimeMs = 0;
    try { mtimeMs = fs.statSync(filePath).mtimeMs; } catch (e) { return notFound(res); }
    const cached = textCache.get(filePath);
    if (cached && cached.mtimeMs === mtimeMs) buf = cached.buf;
    else { buf = fs.readFileSync(filePath); textCache.set(filePath, { mtimeMs, buf }); }
  } else {
    try { buf = fs.readFileSync(filePath); } catch (e) { return notFound(res); }
  }
  res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': cacheControl || 'no-cache' });
  res.end(buf);
}

function notFound(res) {
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end('404 Not Found');
}

// ---------- MCP 接线 ----------

let mcp = null;
let mcpSig = '';

function mcpEnvSignature() {
  const s = currentState.settings;
  return [s.canvasflowUrl || '', s.apimartApiKey || '', s.agtokenApiKey || ''].join('|');
}

function getMcp() {
  const sig = mcpEnvSignature();
  if (mcp && sig === mcpSig) return mcp;
  if (mcp) mcp.stop();
  const s = currentState.settings;
  const env = {};
  if (s.canvasflowUrl) env.CANVASFLOW_URL = s.canvasflowUrl;
  if (s.apimartApiKey) env.APIMART_API_KEY = s.apimartApiKey;
  if (s.agtokenApiKey) env.AGTOKEN_API_KEY = s.agtokenApiKey;
  mcp = new McpClient({
    serverPath: path.join(ROOT, 'mcp', 'canvasflow-mcp.js'),
    env,
    log: (t) => console.log(t)
  });
  mcpSig = sig;
  return mcp;
}

async function withMcp(fn) {
  const c = getMcp();
  if (!c._inited) {
    await c.initialize();
    c._inited = true;
  }
  return fn(c);
}

async function handleGenerate(body) {
  const s = currentState.settings;
  const res = await withMcp((c) => c.callTool('canvasflow_generate_image', {
    prompt: body.prompt,
    model: body.model || s.model,
    apiType: body.apiType || s.apiType,
    aspect_ratio: body.aspect_ratio || '3:4',
    resolution: body.resolution || s.resolution,
    quality: body.quality || s.quality,
    n: Math.max(1, body.n || 1),
    reference_image_paths: body.reference_image_paths || []
  }, 620000));
  const content = (res && res.content) || [];
  const images = content.filter((c) => c.type === 'image').map((c) => 'data:' + c.mimeType + ';base64,' + c.data);
  const text = content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  if (res && res.isError) throw new Error(text || '生成失败');
  return { images, text };
}

// ---------- API 路由 ----------

function withinDir(resolved, dir) {
  return resolved === dir || resolved.startsWith(dir + path.sep);
}

async function handleApi(req, res, url) {
  const route = url.pathname;

  if (route === '/api/state' && req.method === 'GET') {
    pruneMissingImages(currentState);
    return sendJson(res, 200, currentState);
  }
  if (route === '/api/state' && req.method === 'POST') {
    const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
    if (!body || typeof body !== 'object' || !body.settings) return sendJson(res, 400, { error: '状态数据不完整' });
    persistState(body);
    return sendJson(res, 200, { ok: true });
  }
  if (route === '/api/scan-refs' && req.method === 'POST') {
    const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
    try {
      return sendJson(res, 200, scanRefs(String(body.rootPath || '').trim() || REF_DIR));
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }
  if (route === '/api/ref-image' && req.method === 'GET') {
    const rootResolved = currentState.refLibrary.rootPath ? path.resolve(currentState.refLibrary.rootPath) : null;
    if (!rootResolved) return notFound(res);
    const target = path.resolve(decodeURIComponent(url.searchParams.get('path') || ''));
    if (!withinDir(target, rootResolved)) return notFound(res);
    return serveFile(res, target, 'no-cache');
  }
  if (route === '/api/data-image' && req.method === 'GET') {
    const target = path.resolve(decodeURIComponent(url.searchParams.get('path') || ''));
    if (!withinDir(target, DATA_DIR)) return notFound(res);
    return serveFile(res, target, 'no-cache');
  }
  if (route === '/api/save-image' && req.method === 'POST') {
    const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
    const m = /^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/.exec(String(body.dataUrl || ''));
    if (!m) return sendJson(res, 400, { error: 'dataUrl 格式不正确' });
    const ext = m[1] === 'image/jpeg' ? '.jpg' : m[1] === 'image/webp' ? '.webp' : '.png';
    const id = String(body.id || 'image').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    const dir = body.kind === 'product' ? PRODUCTS_DIR : PAGES_DIR;
    const file = path.join(dir, id + ext);
    fs.writeFileSync(file, Buffer.from(m[2], 'base64'));
    return sendJson(res, 200, { path: file });
  }
  if (route === '/api/generate' && req.method === 'POST') {
    try {
      const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
      const result = await handleGenerate(body);
      return sendJson(res, 200, result);
    } catch (e) {
      return sendJson(res, 502, { error: e.message });
    }
  }
  if (route === '/api/canvasflow-status' && req.method === 'POST') {
    try {
      const r = await withMcp((c) => c.callTool('canvasflow_list_models', {}, 20000));
      const info = JSON.parse(r.content[0].text);
      return sendJson(res, 200, {
        serviceReachable: info.serviceReachable,
        service: info.service,
        mode: info.mode,
        needsApiKey: info.needsApiKey,
        models: info.models
      });
    } catch (e) {
      return sendJson(res, 200, { serviceReachable: false, service: null, mode: null, needsApiKey: null, error: e.message });
    }
  }
  if (route === '/api/delete-image' && req.method === 'POST') {
    const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
    const target = path.resolve(String(body.path || ''));
    if (!withinDir(target, DATA_DIR)) return sendJson(res, 400, { error: '路径不在数据目录内' });
    try { fs.unlinkSync(target); } catch (e) { /* 已不存在也算成功 */ }
    return sendJson(res, 200, { ok: true });
  }
  if (route === '/api/save-export' && req.method === 'POST') {
    const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
    const name = String(body.name || 'export.pdf').replace(/[\\/:*?"<>|]/g, '_');
    const file = path.join(EXPORT_DIR, name);
    fs.writeFileSync(file, Buffer.from(String(body.base64 || ''), 'base64'));
    return sendJson(res, 200, { path: file });
  }
  return sendJson(res, 404, { error: 'unknown api' });
}

// ---------- 静态服务 ----------

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  const target = path.resolve(path.join(ROOT, rel));
  const assets = new Set(['/index.html', '/app.js', '/styles.css', '/model-catalog.js',
    '/prompt-templates.js', '/research-templates.js']);
  if (!assets.has(rel)) return notFound(res);
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) return notFound(res);
  const isIndex = path.basename(target).toLowerCase() === 'index.html';
  return serveFile(res, target, isIndex ? 'no-store' : 'no-cache');
}

// ---------- 启动 ----------

function startServer(port, remaining) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    try {
      if (req.headers.host !== '127.0.0.1:' + port && req.headers.host !== 'localhost:' + port) {
        return sendJson(res, 403, { error: 'Invalid host' });
      }
      if (url.pathname.startsWith('/api/')) {
        const origin = req.headers.origin;
        if (req.headers['sec-fetch-site'] === 'cross-site' ||
            (origin && origin !== 'http://' + req.headers.host)) {
          return sendJson(res, 403, { error: 'Invalid origin' });
        }
        return await handleApi(req, res, url);
      }
      return serveStatic(req, res, url);
    } catch (e) {
      console.error('[portfolio-studio] 请求处理异常：', e);
      try { sendJson(res, 500, { error: e.message }); } catch (e2) { /* 连接已断 */ }
    }
  });
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE' && remaining > 0) {
      console.log('端口 ' + port + ' 被占用，改用 ' + (port + 1));
      startServer(port + 1, remaining - 1);
    } else {
      console.error('服务启动失败：', err.message);
      process.exit(1);
    }
  });
  server.listen(port, '127.0.0.1', () => {
    console.log('Portfolio Studio 已启动：http://127.0.0.1:' + port);
    console.log('数据目录：' + DATA_DIR);
  });
}

if (require.main === module) {
  ensureRefLibrary();
  startServer(PORT_BASE, embedded ? 0 : 20);
}
