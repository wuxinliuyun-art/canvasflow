#!/usr/bin/env node
'use strict';
/*
 * CanvasFlow MCP server —— 把 CanvasFlow 本地服务包装成 MCP 绘图工具。
 *
 * 传输：stdio，ndjson JSON-RPC 2.0（MCP stdio 规范），零依赖。
 * 连接目标（二选一，自动）：
 *   1) node 模式：CanvasFlow 目录 `node server.js`，探测 http://127.0.0.1:5173..5178
 *   2) 桌面模式：读 %APPDATA%\CanvasFlowBridge\bridge.json（随机端口 + X-CanvasFlow-Bridge token）
 * 环境变量：
 *   CANVASFLOW_URL        可选，如 http://127.0.0.1:5173，设置后跳过自动探测
 *   CANVASFLOW_BRIDGE_TOKEN 可选，桌面桥 token 手动指定（默认从 bridge.json 读）
 *   APIMART_API_KEY       APIMart 系模型密钥
 *   AGTOKEN_API_KEY       agtoken 系模型密钥
 *
 * key 放置规则（与 CanvasFlow 服务端一致）：
 *   /api/generate（APIMart）只认请求体 _apiKey；
 *   /api/task/:id、/api/models 等只认 X-CanvasFlow-Api-Key 头；
 *   /api/agtoken/* 头或 _apiKey 均可，这里统一用头。
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PROTOCOL_VERSION = '2024-11-05';
const SERVER_INFO = { name: 'canvasflow-mcp', version: '1.0.0' };
const MAX_CONCURRENT = 3;          // 与 CanvasFlow 前端队列行为对齐
const SUBMIT_STAGGER_MS = 500;     // 提交错峰，防上游瞬时并发拒绝
const GEN_TIMEOUT_MS = 620000;     // agtoken 同步最长 600s
const POLL_INTERVAL_MS = 3000;
const POLL_MAX_TIMES = 120;        // ≈6 分钟，与 CanvasFlow 前端一致

// 模型/比例/画质目录与前端共用一份（../model-catalog.js，对齐 CanvasFlow）
const MODEL_CATALOG = require(path.join(__dirname, '..', 'model-catalog.js'));
const ASPECT_RATIOS = Array.from(new Set([].concat(...Object.values(MODEL_CATALOG).flat().map((m) => m.ratios))));
const NODE_KEY_HINT = '当前连接的是 CanvasFlow node 服务模式，需要在设置里填写对应通道的 API Key；或改为运行 CanvasFlow 桌面版——桥接模式自动使用其已保存的密钥，无需填写';
const IMAGE_EXTS = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp' };

// ---------- HTTP 工具 ----------

function requestJson(baseUrl, method, urlPath, body, headers, timeoutMs) {
  headers = headers || {};
  timeoutMs = timeoutMs || 30000;
  return new Promise((resolve, reject) => {
    const url = new URL(urlPath, baseUrl);
    const isPost = method === 'POST';
    const payload = isPost && body != null ? JSON.stringify(body) : null;
    const req = http.request({
      hostname: url.hostname,
      port: url.port || 80,
      path: url.pathname + url.search,
      method,
      headers: Object.assign(
        { Host: url.host },
        payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {},
        headers
      )
    }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        let json = null;
        try { json = data ? JSON.parse(data) : null; } catch (e) { /* 非 JSON 原样带回 */ }
        resolve({ status: res.statusCode, json, text: data });
      });
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => req.destroy(new Error('请求超时：' + urlPath)));
    if (payload) req.write(payload);
    req.end();
  });
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function snippet(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n) + '…' : s; }

// ---------- 服务发现 ----------
// 两种连接：desktop=桌面版桥接（bridge.json，localhost 前缀 + token，免 key）；node=node server.js（需 key）
// 桌面桥优先：DesktopApi 不带 X-CanvasFlow-Api-Key 时自动回落到它保存的密钥，调用方无需知道 key。

let service = null;   // { kind, base, token }
let serviceAt = 0;

function withToken(svc, headers) {
  const out = Object.assign({}, headers || {});
  if (svc && svc.kind === 'desktop') {
    out['X-CanvasFlow-Bridge'] = svc.token;
    out['Host'] = 'localhost:' + new URL(svc.base).port;   // 桥接只注册了 http.sys 的 localhost 前缀，Host 不对会被 400
  } else if (svc && svc.token) {
    out['X-CanvasFlow-Bridge'] = svc.token;
  }
  return out;
}

async function probeService(c) {
  try {
    const r = await requestJson(c.base, 'GET', '/api/runtime-paths', null, withToken(c, {}), 4000);
    if (r.status === 200) return { kind: c.kind, base: c.base, token: c.token };
  } catch (e) { /* 探测失败继续 */ }
  return null;
}

async function resolveService(force) {
  if (!force && service && Date.now() - serviceAt < 60000) return service;
  const candidates = [];
  if (process.env.CANVASFLOW_URL) {
    const token = process.env.CANVASFLOW_BRIDGE_TOKEN || '';
    candidates.push({ kind: token ? 'desktop' : 'node', base: process.env.CANVASFLOW_URL, token });
  } else {
    try {
      const bridgeFile = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'CanvasFlowBridge', 'bridge.json');
      if (fs.existsSync(bridgeFile)) {
        const b = JSON.parse(fs.readFileSync(bridgeFile, 'utf8'));
        if (b && b.port && b.source === 'desktop' && b.token) {
          candidates.push({ kind: 'desktop', base: 'http://127.0.0.1:' + b.port, token: b.token });
        }
      }
    } catch (e) { /* bridge.json 读不到就跳过 */ }
    for (let p = 5173; p <= 5178; p++) candidates.push({ kind: 'node', base: 'http://127.0.0.1:' + p, token: '' });
  }
  for (const c of candidates) {
    const ok = await probeService(c);
    if (ok) { service = ok; serviceAt = Date.now(); return service; }
  }
  throw new Error('找不到 CanvasFlow：请运行 CanvasFlow 桌面版（推荐，无需填密钥），或在 CanvasFlow 目录执行 node server.js，或设置环境变量 CANVASFLOW_URL');
}

// ---------- 参考图 ----------

function toDataUrl(p) {
  const ext = path.extname(p).toLowerCase();
  const mime = IMAGE_EXTS[ext] || 'image/png';
  return 'data:' + mime + ';base64,' + fs.readFileSync(p).toString('base64');
}

// ---------- 生成：agtoken（同步）/ apimart（任务轮询） ----------

async function downloadImages(svc, urls) {
  const out = [];
  for (const u of urls) {
    if (!u) continue;
    if (u.startsWith('data:')) { out.push(u); continue; }
    const r = await requestJson(svc.base, 'POST', '/api/download-image', { imageUrl: u }, withToken(svc, {}), 120000);
    if (r.status === 200 && r.json && r.json.base64) out.push(r.json.base64);
    else out.push(u); // 下载失败时把 URL 带回，由调用方决定
  }
  return out;
}

async function generateAgtoken(svc, a) {
  const refs = (a.reference_image_paths || []).map(toDataUrl);
  const model = a.model || 'gpt-image-2.5-flare';
  const body = {
    model,
    prompt: a.prompt,
    n: Math.max(1, a.n || 1),
    size: a.resolution || '1k',           // agtoken：size=分辨率档，比例单独放 aspect_ratio
    aspect_ratio: a.aspect_ratio || '3:4',
    response_format: 'url'
  };
  if (a.quality && model.indexOf('gpt-image') === 0) body.quality = a.quality;
  const endpoint = refs.length ? '/api/agtoken/edits' : '/api/agtoken/generate';
  if (refs.length) body.images = refs;
  const headers = {};
  if (svc.kind === 'node') {
    if (!process.env.AGTOKEN_API_KEY) throw new Error(NODE_KEY_HINT);
    headers['X-CanvasFlow-Api-Key'] = process.env.AGTOKEN_API_KEY;
  }
  // 桌面桥：不带 key，DesktopApi 自动使用其已保存的 agtoken 密钥
  const r = await requestJson(svc.base, 'POST', endpoint, body, withToken(svc, headers), GEN_TIMEOUT_MS);
  if (r.status !== 200 || !r.json) {
    throw new Error('agtoken 生成失败 HTTP ' + r.status + ' ' + snippet(r.text, 300));
  }
  const items = r.json.data || [];
  const urls = [];
  for (const it of items) {
    if (it && it.b64_json) urls.push('data:image/png;base64,' + it.b64_json);
    else if (it && it.url) urls.push(it.url);
  }
  if (!urls.length) throw new Error('agtoken 响应中没有图片：' + snippet(r.text, 300));
  return downloadImages(svc, urls);
}

async function generateApimart(svc, a) {
  const refs = (a.reference_image_paths || []).map(toDataUrl);
  const model = a.model || 'gpt-image-2.5-flare';
  const body = {
    prompt: a.prompt,
    n: Math.max(1, a.n || 1),
    size: a.aspect_ratio || '3:4',        // APIMart：size=比例，分辨率放 resolution
    resolution: a.resolution || '1k'
  };
  // flare/sunburst → gpt-image-2.5-ext + version，仅 APIMart 分支（与 CanvasFlow 行为一致）
  if (model === 'gpt-image-2.5-flare' || model === 'gpt-image-2.5-sunburst') {
    body.model = 'gpt-image-2.5-ext';
    body.version = model === 'gpt-image-2.5-flare' ? 'flare' : 'sunburst';
  } else {
    body.model = model;
  }
  if (a.quality && model === 'gpt-image-2') body.quality = a.quality;
  if (refs.length) body.image_urls = refs;
  if (svc.kind === 'node') {
    if (!process.env.APIMART_API_KEY) throw new Error(NODE_KEY_HINT);
    body._apiKey = process.env.APIMART_API_KEY; // node 服务的该路由只认体字段
  }

  const r = await requestJson(svc.base, 'POST', '/api/generate', body, withToken(svc, {}), 60000);
  if (r.status !== 200 || !r.json) {
    throw new Error('APIMart 提交失败 HTTP ' + r.status + ' ' + snippet(r.text, 300));
  }
  const up = r.json.data;
  const taskId = (up && up.id) || (Array.isArray(up) && up[0] && up[0].task_id);
  if (!taskId) throw new Error('APIMart 响应中没有任务 id：' + snippet(r.text, 300));

  const headers = {};
  if (svc.kind === 'node') headers['X-CanvasFlow-Api-Key'] = process.env.APIMART_API_KEY;
  for (let i = 0; i < POLL_MAX_TIMES; i++) {
    await sleep(i === 0 ? 1500 : POLL_INTERVAL_MS);
    const pr = await requestJson(svc.base, 'GET', '/api/task/' + encodeURIComponent(taskId), null, withToken(svc, headers), 30000);
    if (pr.status === 429 || (pr.status >= 500 && pr.status < 600)) continue; // 与 CanvasFlow 前端一致：限流/5xx 继续轮询
    if (pr.status !== 200 || !pr.json || !pr.json.data) continue;
    const st = pr.json.data;
    if (st.status === 'completed') {
      const images = (st.result && st.result.images) || [];
      const urls = images.map((im) => (Array.isArray(im.url) ? im.url[0] : im.url)).filter(Boolean);
      if (!urls.length) throw new Error('任务完成但没有图片 URL');
      return downloadImages(svc, urls);
    }
    if (st.status === 'failed' || st.status === 'error' || st.status === 'cancelled') {
      throw new Error('APIMart 任务失败：' + snippet(JSON.stringify(st), 300));
    }
  }
  throw new Error('APIMart 任务轮询超时（约 6 分钟）');
}

// ---------- 并发节流 ----------

let activeCount = 0;
let lastStartAt = 0;

async function throttled(fn) {
  while (activeCount >= MAX_CONCURRENT) await sleep(100);
  const wait = Math.max(0, lastStartAt + SUBMIT_STAGGER_MS - Date.now());
  if (wait) await sleep(wait);
  lastStartAt = Date.now();
  activeCount++;
  try { return await fn(); } finally { activeCount--; }
}

// ---------- 工具实现 ----------

async function toolListModels() {
  let svc = null;
  try { svc = await resolveService(true); } catch (e) { /* 服务不在线也返回静态清单 */ }
  return {
    serviceReachable: !!svc,
    service: svc ? svc.base : null,
    mode: svc ? svc.kind : null,                 // desktop=桌面桥（免 key）/ node=node 服务（需 key）
    needsApiKey: svc ? svc.kind === 'node' : null,
    hasKeys: { agtoken: !!process.env.AGTOKEN_API_KEY, apimart: !!process.env.APIMART_API_KEY },
    models: MODEL_CATALOG,
    aspect_ratios: ASPECT_RATIOS,
    note: 'generate 时 apiType 决定通道；quality 仅部分模型支持；桌面桥模式自动使用 CanvasFlow 已保存的密钥'
  };
}

async function toolGenerateImage(a) {
  if (!a || !a.prompt) throw new Error('缺少 prompt');
  const svc = await resolveService();
  const apiType = a.apiType || 'agtoken';
  const dataUrls = apiType === 'apimart'
    ? await generateApimart(svc, a)
    : await generateAgtoken(svc, a);
  return dataUrls;
}

// ---------- MCP 协议 ----------

const TOOL_DEFS = [
  {
    name: 'canvasflow_list_models',
    description: '列出 CanvasFlow 可用的绘图模型（apimart / agtoken 两套通道）、支持的比例与画质档，并探测本地服务是否在线。',
    inputSchema: { type: 'object', properties: {}, required: [] }
  },
  {
    name: 'canvasflow_generate_image',
    description: '通过 CanvasFlow 生成图片。reference_image_paths 按顺序作为第1、2、3张参考图（本地文件绝对路径）。',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: '绘图提示词' },
        model: { type: 'string', description: '模型 id，默认 gpt-image-2.5-flare，可用 canvasflow_list_models 查询' },
        apiType: { type: 'string', enum: ['agtoken', 'apimart'], description: 'API 通道，默认 agtoken（同步直连）' },
        aspect_ratio: { type: 'string', description: '画面比例，如 3:4、16:9，默认 3:4' },
        resolution: { type: 'string', enum: ['1k', '2k', '4k'], description: '分辨率档，默认 1k' },
        quality: { type: 'string', enum: ['low', 'medium', 'high'], description: '画质档，仅 gpt-image 系模型支持' },
        n: { type: 'integer', description: '生成张数，默认 1' },
        reference_image_paths: { type: 'array', items: { type: 'string' }, description: '参考图本地路径数组（png/jpg/webp）' }
      },
      required: ['prompt']
    }
  }
];

async function dispatchTool(name, args) {
  if (name === 'canvasflow_list_models') {
    const info = await toolListModels();
    return { content: [{ type: 'text', text: JSON.stringify(info, null, 2) }] };
  }
  if (name === 'canvasflow_generate_image') {
    const dataUrls = await throttled(() => toolGenerateImage(args));
    const content = [{ type: 'text', text: '生成成功：共 ' + dataUrls.length + ' 张图。' }];
    for (const du of dataUrls) {
      const m = /^data:([^;]+);base64,([\s\S]*)$/.exec(du);
      if (m) content.push({ type: 'image', data: m[2], mimeType: m[1] });
      else content.push({ type: 'text', text: '图片 URL（下载失败，未能转为图片）：' + du });
    }
    return { content };
  }
  throw new Error('未知工具：' + name);
}

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

async function handleMessage(msg) {
  if (!msg || msg.jsonrpc !== '2.0') return;
  const isRequest = msg.id != null && (msg.method != null);
  const isResponse = msg.id != null && msg.method == null;
  if (isResponse) return; // server 不向客户端发请求，忽略
  if (!msg.method) return;
  if (msg.method === 'initialize') {
    send({
      jsonrpc: '2.0', id: msg.id,
      result: {
        protocolVersion: (msg.params && msg.params.protocolVersion) || PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO
      }
    });
    return;
  }
  if (msg.method === 'notifications/initialized' || msg.method === 'notifications/cancelled') return;
  if (msg.method === 'ping') { send({ jsonrpc: '2.0', id: msg.id, result: {} }); return; }
  if (msg.method === 'tools/list') { send({ jsonrpc: '2.0', id: msg.id, result: { tools: TOOL_DEFS } }); return; }
  if (msg.method === 'tools/call') {
    const params = msg.params || {};
    try {
      const result = await dispatchTool(params.name, params.arguments);
      send({ jsonrpc: '2.0', id: msg.id, result });
    } catch (e) {
      send({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: '生成失败：' + e.message }], isError: true } });
    }
    return;
  }
  if (msg.method === 'resources/list') { send({ jsonrpc: '2.0', id: msg.id, result: { resources: [] } }); return; }
  if (msg.method === 'prompts/list') { send({ jsonrpc: '2.0', id: msg.id, result: { prompts: [] } }); return; }
  if (isRequest) send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'method not found: ' + msg.method } });
}

let stdinBuf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  stdinBuf += chunk;
  let idx;
  while ((idx = stdinBuf.indexOf('\n')) >= 0) {
    const line = stdinBuf.slice(0, idx).trim();
    stdinBuf = stdinBuf.slice(idx + 1);
    if (!line) continue;
    let msg = null;
    try { msg = JSON.parse(line); } catch (e) { continue; }
    handleMessage(msg).catch((e) => {
      process.stderr.write('handleMessage 异常：' + (e && e.stack || e) + '\n');
    });
  }
});
process.stdin.on('end', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));
