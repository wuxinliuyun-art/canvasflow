registerNodeTypes({
  "tool-node": {
    async execute(node, run) {
      await runToolNode(node.id); return !run.stopped && node.toolStatus?.state === "done";
    },
    change: (node, role, ev) => changeToolNode(node, role, ev),
    title: node => (node.toolName || "拓展节点"), height: TOOL_NODE_HEIGHT, help: true,
    render: node => toolNodeBody(node),
    actions: {
      "tool-run": node => runToolNode(node.id),
      "tool-preview": (node, action, nodeEl, ev) => { if (ev.detail === 0) openVectorPreviewEditor(node.id); },
    },
  }
});

function extensionSettings() {
  let cfg = state.settings.extensions;
  if (!cfg || typeof cfg !== "object") cfg = state.settings.extensions = {};
  if (typeof cfg.serviceUrl !== "string" || !cfg.serviceUrl.trim()) cfg.serviceUrl = DEFAULT_EXTENSION_SERVICE_URL;
  if (!Array.isArray(cfg.order)) cfg.order = [];
  if (!Array.isArray(cfg.disabled)) cfg.disabled = [];
  return cfg;
}

const toolExtensionCache = { list: [], invalid: [], at: 0, online: false, baseDir: "" };

const BUILTIN_VECTORIZE_TOOL = Object.freeze({
  id: "image-vectorize",
  name: "图片矢量化",
  description: "多种描摹、全局与局部平滑；双击预览打开工作台，导出独立叠层 SVG。",
  output: "files",
  builtin: true,
  timeout: 1800,
  params: [
    { key: "tracePreset", label: "描摹模式", type: "select", options: ["标志 / 几何", "扁平插画", "黑白剪影", "线稿轮廓", "海报化", "高保真彩色"], default: "扁平插画" },
    { key: "upscaleMode", label: "预处理放大", type: "select", options: ["原图", "普通放大 2×", "AI 高清放大"], default: "原图" },
    { key: "maxColors", label: "颜色数上限", type: "slider", min: 2, max: 64, default: 12 },
    { key: "filterSpeckle", label: "去除小色块", type: "slider", min: 0, max: 16, default: 3 },
    { key: "layerDifference", label: "近色合并", type: "slider", min: 0, max: 128, default: 16 },
    { key: "fitOutline", label: "平滑曲线", type: "toggle", default: false },
    { key: "smoothStrength", label: "平滑强度", type: "slider", min: 1, max: 100, default: 50 },
    { key: "fitTolerance", label: "允许轮廓偏差 / 像素", type: "slider", min: 0.2, max: 8, default: 1.5 },
    { key: "preserveCorners", label: "保护尖角", type: "toggle", default: true },
    { key: "geometryFit", label: "几何模式拟合圆弧", type: "toggle", default: true },
    { key: "bwThreshold", label: "黑白阈值", type: "slider", min: 0, max: 255, default: 160 },
    { key: "textureSuppression", label: "黑白纹理抑制（0 保留细线）", type: "slider", min: 0, max: 4, default: 1 },
    { key: "invert", label: "黑白反相", type: "toggle", default: false },
    { key: "ignoreBackground", label: "忽略最外层背景", type: "toggle", default: false },
  ],
});
const BUILTIN_PPT_TOOL = Object.freeze({
  id: "image-to-pptx", name: "图片置入ppt", builtin: true, output: "files", timeout: 300,
  description: "把多张图片逐页置入 16:9 PPT，不需要 Python。", params: [],
});
const BUILTIN_MATTING_TOOL = Object.freeze({
  id: "auto-matting-u2net", name: "自动抠图", builtin: true, output: "images", timeout: 600,
  description: "内置 U²-Net WASM 抠图，本地离线运行，不需要 Python。",
  params: [{ key: "background", label: "背景处理", type: "select", options: ["透明", "白色", "黑色"], default: "透明" }],
});
const BUILTIN_TOOL_IDS = new Set([BUILTIN_VECTORIZE_TOOL.id, BUILTIN_PPT_TOOL.id, BUILTIN_MATTING_TOOL.id]);
function builtinToolMeta(id) {
  return id === BUILTIN_VECTORIZE_TOOL.id ? BUILTIN_VECTORIZE_TOOL
    : id === BUILTIN_PPT_TOOL.id ? BUILTIN_PPT_TOOL
    : id === BUILTIN_MATTING_TOOL.id ? BUILTIN_MATTING_TOOL : null;
}

async function fetchToolExtensions(refresh = false) {
  const cfg = extensionSettings();
  const base = cfg.serviceUrl.replace(/\/+$/, "");
  try {
    let data;
    if (desktop?.apiRequest) {
      // 桌面版：扩展服务内置在桌面端，无需外部服务
      const resp = await apiFetch(refresh ? "/api/extensions/refresh" : "/api/extensions", { method: refresh ? "POST" : "GET" });
      data = await resp.json();
    } else {
      const resp = await fetch(refresh ? `${base}/api/extensions/refresh` : `${base}/api/extensions`, {
        method: refresh ? "POST" : "GET",
      });
      data = await resp.json();
    }
    if (!data.ok) throw new Error(data.error || "服务响应异常");
    // 矢量化已内置为 WASM 工具；即使用户目录还留有旧脚本，也不再当作拓展展示。
    toolExtensionCache.list = (Array.isArray(data.extensions) ? data.extensions : [])
      .filter(ext => !BUILTIN_TOOL_IDS.has(ext?.id));
    toolExtensionCache.invalid = Array.isArray(data.invalid) ? data.invalid : [];
    toolExtensionCache.baseDir = String(data.baseDir || "");
    toolExtensionCache.online = true;
  } catch (error) {
    console.warn("[拓展] 扩展服务不可达", { serviceUrl: base, message: error.message });
    toolExtensionCache.online = false;
    if (!refresh) toolExtensionCache.list = [];
  } finally {
    toolExtensionCache.at = Date.now();
  }
  return toolExtensionCache.list;
}

function enabledToolExtensions() {
  const cfg = extensionSettings();
  const order = new Map(cfg.order.map((id, index) => [id, index]));
  return toolExtensionCache.list
    .filter(ext => ext && ext.id && !cfg.disabled.includes(ext.id))
    .sort((a, b) =>
      (order.has(a.id) ? order.get(a.id) : 9999) - (order.has(b.id) ? order.get(b.id) : 9999)
      || String(a.name || a.id).localeCompare(String(b.name || b.id), "zh"));
}

function toolNodeHeightFor(params, columns = 1) {
  // 描述 + 合并开关行 + 参数区（文本/下拉/滑块为"标签在上"的高行，开关为矮行）+ 状态行预留 + 执行按钮
  const list = params || [];
  const boxCount = list.filter(param => param.type !== "toggle").length;
  const toggleCount = list.length - boxCount;
  if (columns === 2) {
    const rows = Math.ceil(list.length / 2);
    return 144 + rows * (boxCount ? 54 : 30) + 30;
  }
  return 144 + boxCount * 54 + toggleCount * 30 + 30;
}

function addToolNode(ext, x = 160, y = 120) {
  const params = Array.isArray(ext.params) ? ext.params : [];
  const node = addNode("tool-node", x, y, false, { height: toolNodeHeightFor(params, ext.columns) });
  node.toolMeta = {
    id: ext.id,
    name: ext.name || ext.id,
    description: ext.description || "",
    output: ext.output || "images",
    params,
    columns: ext.columns === 2 ? 2 : 1,
    timeout: ext.timeout || 600,
    builtin: ext.builtin === true,
  };
  node.toolName = node.toolMeta.name;
  node.toolValues = {};
  for (const param of node.toolMeta.params) node.toolValues[param.key] = param.default;
  node.toolStatus = null;
  commitCanvasEdit();
  return node;
}

function addBuiltinVectorizeNode(x = 160, y = 120, sourceIds = []) {
  const node = addToolNode(BUILTIN_VECTORIZE_TOOL, x, y);
  connectNodeSources(node, sourceIds, true);
  if (sourceIds.length) {
    state.selected = new Set([node.id]);
    commitCanvasEdit();
  }
  updateVectorPreview(node.id);
  return node;
}

function addBuiltinToolNode(meta, x = 160, y = 120, sourceIds = []) {
  const node = addToolNode(meta, x, y);
  connectNodeSources(node, sourceIds, true);
  if (sourceIds.length) { commitCanvasEdit(); }
  return node;
}

function toolMimeFromName(name) {
  const ext = String(name || "").split(".").pop().toLowerCase();
  return ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "webp" ? "image/webp" : "image/png";
}

function bytesToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

const vectorizePreparedImages = new Map();
const vectorExportControllers = new Map();
async function prepareVectorizeImage(dataUrl, onProgress, values = {}) {
  const mode = values.upscaleMode || "原图";
  const cacheKey = `${mode}|${dataUrl}`;
  if (vectorizePreparedImages.has(cacheKey)) return vectorizePreparedImages.get(cacheKey);
  const pending = (async () => {
    const image = await loadHtmlImage(dataUrl);
    const width = image.naturalWidth, height = image.naturalHeight;
    if (width * height > 16777216) throw new Error("图片超过 1600 万像素，请先缩小后再描摹。");
    if (mode === "原图" || (mode === "AI 高清放大" && Math.max(width, height) >= 2048)) return { data: dataUrl.slice(dataUrl.indexOf(",") + 1), width, height, originalWidth: width, originalHeight: height, mime: dataUrl.slice(5, dataUrl.indexOf(";")) };
    if (mode === "普通放大 2×") {
      if (width * height * 4 > 16777216) throw new Error("放大后超过 1600 万像素，请选择原图。");
      const canvas = document.createElement("canvas"); canvas.width = width * 2; canvas.height = height * 2;
      const context = canvas.getContext("2d"); context.imageSmoothingEnabled = true; context.imageSmoothingQuality = "high";
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const encoded = canvas.toDataURL("image/png");
      return { data: encoded.split(",")[1], width: canvas.width, height: canvas.height, originalWidth: width, originalHeight: height, mime: "image/png" };
    }
    onProgress?.("正在执行 Real-ESRGAN 高清放大；调节描摹参数不会重复放大…");
    const prepared = await prepareLightboxLineArtSource(image, width, height);
    if (prepared.width * prepared.height > 16777216) throw new Error("AI 放大后超过 1600 万像素，请选择原图或普通放大。");
    const canvas = document.createElement("canvas"); canvas.width = prepared.width; canvas.height = prepared.height;
    const context = canvas.getContext("2d"); context.drawImage(prepared.source, 0, 0, canvas.width, canvas.height);
    context.globalCompositeOperation = "destination-in"; context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const encoded = canvas.toDataURL("image/png");
    return { data: encoded.slice(encoded.indexOf(",") + 1), width: prepared.width, height: prepared.height, originalWidth: width, originalHeight: height, mime: "image/png" };
  })();
  vectorizePreparedImages.set(cacheKey, pending);
  while (vectorizePreparedImages.size > 3) vectorizePreparedImages.delete(vectorizePreparedImages.keys().next().value);
  try { return await pending; }
  catch (error) { if (vectorizePreparedImages.get(cacheKey) === pending) vectorizePreparedImages.delete(cacheKey); throw error; }
}

async function runBuiltinVectorize(payloadImages, values, onProgress, vectorRun = null) {
  const startedAt = performance.now();
  const files = [];
  const stamp = new Date().toISOString().slice(2, 16).replace(/[-:T]/g, "");
  for (let index = 0; index < payloadImages.length; index++) {
    if (vectorRun?.signal.aborted) throw new DOMException("已取消 SVG 导出", "AbortError");
    const prepared = await prepareVectorizeImage(`data:${toolMimeFromName(payloadImages[index].name)};base64,${payloadImages[index].data}`, onProgress, values);
    if (vectorRun?.signal.aborted) throw new DOMException("已取消 SVG 导出", "AbortError");
    onProgress?.(`正在矢量化 ${index + 1}/${payloadImages.length}…`);
    const result = await window.CanvasFlowVectorWorkbench.trace(prepared, values, vectorRun?.key || `vector-export-${startedAt}-${index}`, false);
    if (result.staleEdits) throw new Error("输入或描摹参数已改变，局部修整无法匹配；请在描摹工作台清除修整后重新选择。");
    const svg = result.svg;
    const bytes = new TextEncoder().encode(svg);
    files.push({ name: `${stamp}-${index + 1}.svg`, data: bytesToBase64(bytes) });
  }
  return { ok: true, images: [], files, duration: Math.round((performance.now() - startedAt) / 100) / 10 };
}

// ---------- 矢量化实时预览：独立线程、叠层对象与局部修整 ----------
// 连上图/改参数即防抖计算，完整对象仅保存在内存；节点只保存受大小限制的 SVG 缩略图，
// 不落盘、不生成结果图片节点——点「执行」才走 runToolNode 的全尺寸正式流程。
const VECTOR_PREVIEW_DEBOUNCE_MS = 400;
const VECTOR_PREVIEW_MAX_BYTES = 900000; // 超大 SVG 不进预览（防存档/localStorage 膨胀），与 runToolNode 的捕获上限一致
const vectorPreviewTimers = new Map();
const vectorTraceResults = new Map();
const vectorPreviewQuality = new Map();

function firstVectorizeRef(nodeId) {
  const collected = collectUpstreamForAI(nodeId, buildIncomingIndex());
  const refs = (collected.images || []).slice().sort((a, b) => (a._y ?? a.y ?? 0) - (b._y ?? b.y ?? 0) || (a._x ?? a.x ?? 0) - (b._x ?? b.x ?? 0));
  return refs[0] || null;
}

async function updateVectorPreview(nodeId) {
  const timer = vectorPreviewTimers.get(nodeId);
  if (timer) clearTimeout(timer);
  const requested = findNode(nodeId);
  if (!requested) return;
  // Invalidate immediately, including during debounce and image preparation.
  const seq = (requested._vectorPreviewSeq = (requested._vectorPreviewSeq || 0) + 1);
  requested._vectorPreviewBusy = true;
  requested._vectorPreviewValid = false;
  window.CanvasFlowVectorWorkbench.cancel(`vector-preview-${nodeId}`);
  refreshVectorPreviewEditor(nodeId);
  vectorPreviewTimers.set(nodeId, setTimeout(async () => {
    vectorPreviewTimers.delete(nodeId);
    const fresh = findNode(nodeId);
    if (!fresh || fresh.type !== "tool-node" || fresh.toolMeta?.id !== BUILTIN_VECTORIZE_TOOL.id) return;
    const ref = firstVectorizeRef(nodeId);
    const fast = vectorPreviewQuality.get(nodeId) === true;
    const values = JSON.parse(JSON.stringify(fresh.toolValues || {}));
    const signature = ref ? `${ref.assetId || ref.image || ref._nodeId || ""}|${ref.fileName || ""}|${JSON.stringify(values)}|${fast}` : "no-input";
    if (fresh._vectorPreviewSig === signature && vectorTraceResults.has(nodeId)) { fresh._vectorPreviewBusy = false; fresh._vectorPreviewValid = true; refreshVectorPreviewEditor(nodeId); return; }
    fresh._vectorPreviewSig = signature;
    if (!ref) { fresh.vectorPreview = ""; vectorTraceResults.delete(nodeId); fresh._vectorPreviewBusy = false; fresh._vectorPreviewMessage = "请先连接图片"; renderNodes(); refreshVectorPreviewEditor(nodeId); return; }
    fresh._vectorPreviewMessage = fast ? "正在计算快速预览…" : "正在计算最终精度预览…";
    refreshVectorPreviewEditor(nodeId);
    try {
      const url = await materializeReferenceImage(ref);
      if (!url) throw new Error("无法读取上游图片");
      const dataUrl = await fetchImageAsBase64(url);
      if (findNode(nodeId)?._vectorPreviewSeq !== seq) return;
      const prepared = await prepareVectorizeImage(dataUrl, message => {
        const current = findNode(nodeId);
        if (current?._vectorPreviewSeq === seq) { current._vectorPreviewMessage = message; refreshVectorPreviewEditor(nodeId); }
      }, values);
      const runningNode = findNode(nodeId);
      if (!runningNode || runningNode._vectorPreviewSeq !== seq) return;
      const result = await window.CanvasFlowVectorWorkbench.trace(prepared, values, `vector-preview-${nodeId}`, fast);
      const svg = result.svg;
      const data = `data:image/svg+xml;base64,${bytesToBase64(new TextEncoder().encode(svg))}`;
      const finalNode = findNode(nodeId);
      if (!finalNode || finalNode._vectorPreviewSeq !== seq) return;
      vectorTraceResults.set(nodeId, { ...result, source: dataUrl });
      // Only the open workbench needs full object documents; keep a small cache.
      while (vectorTraceResults.size > 3) vectorTraceResults.delete(vectorTraceResults.keys().next().value);
      finalNode._vectorPreviewBusy = false;
      finalNode._vectorPreviewValid = true;
      finalNode.vectorPreview = data.length <= VECTOR_PREVIEW_MAX_BYTES ? data : "";
      finalNode._vectorPreviewMessage = result.staleEdits ? "输入或描摹参数改变，旧局部修整已失效；请清除修整后重选。" : `${fast ? "快速预览" : "最终精度"}：${result.document.shapes.length} 个独立叠层对象。${result.document.warnings.join(" ")}${!finalNode.vectorPreview ? "节点缩略图过大，请双击在工作台查看。" : ""}`;
      renderNodes();
      refreshVectorPreviewEditor(nodeId);
    } catch (error) {
      const current = findNode(nodeId);
      if (current?._vectorPreviewSeq === seq) {
        current._vectorPreviewBusy = false;
        current._vectorPreviewMessage = `预览失败：${error.message}`;
        current._vectorPreviewSig = "";
        refreshVectorPreviewEditor(nodeId);
      }
      if (error.name !== "AbortError") console.warn("[矢量化预览] 更新失败", { nodeId, message: error.message });
    }
  }, VECTOR_PREVIEW_DEBOUNCE_MS));
}

let vectorPreviewEditor = null;
function refreshVectorPreviewEditor(nodeId) {
  if (vectorPreviewEditor?.nodeId === nodeId) vectorPreviewEditor.sync();
}

function openVectorPreviewEditor(nodeId) {
  const node = findNode(nodeId);
  if (node?.toolMeta?.id !== BUILTIN_VECTORIZE_TOOL.id) return;
  if (vectorPreviewEditor?.nodeId === nodeId) { vectorPreviewEditor.sync(); return; }
  vectorPreviewEditor?.dialog.close();
  const pageId = state.activePageId;
  const template = document.createElement("div");
  template.innerHTML = toolNodeBody(node, true);
  const controls = template.querySelector(".tool-node-params");
  const editor = window.CanvasFlowVectorWorkbench.open({
    controls,
    node: () => state.activePageId === pageId ? findNode(nodeId) : null,
    result: () => vectorTraceResults.get(nodeId),
    source: () => vectorTraceResults.get(nodeId)?.source || "",
    presets: presets => { const current = findNode(nodeId); if (current && !current.toolRunning && state.activePageId === pageId) { current.vectorTracePresets = presets; pushHistory(); } },
    change: (key, value) => {
      const current = findNode(nodeId);
      if (!current || current.toolRunning || state.activePageId !== pageId) return;
      current.toolValues ||= {};
      current.toolValues[key] = value;
      updateVectorPreview(nodeId);
    },
    edits: (edits, record = true) => {
      const current = findNode(nodeId);
      if (!current || current.toolRunning || state.activePageId !== pageId) return;
      current.toolValues ||= {};
      current.toolValues.vectorEdits = edits;
      if (record) pushHistory(); updateVectorPreview(nodeId);
    },
    quality: fast => { vectorPreviewQuality.set(nodeId, fast); const current = findNode(nodeId); if (current) current._vectorPreviewSig = ""; updateVectorPreview(nodeId); },
    retry: () => { const current = findNode(nodeId); if (current) current._vectorPreviewSig = ""; updateVectorPreview(nodeId); },
    cancel: () => {
      clearTimeout(vectorPreviewTimers.get(nodeId)); vectorPreviewTimers.delete(nodeId);
      window.CanvasFlowVectorWorkbench.cancel(`vector-preview-${nodeId}`);
      const exporting = vectorExportControllers.get(nodeId);
      if (exporting) { exporting.controller.abort(); window.CanvasFlowVectorWorkbench.cancel(exporting.key); }
      const current = findNode(nodeId);
      if (current) { current._vectorPreviewSeq = (current._vectorPreviewSeq || 0) + 1; current._vectorPreviewBusy = false; current._vectorPreviewSig = ""; current._vectorPreviewMessage = "已取消；点击刷新预览重新计算。"; }
      refreshVectorPreviewEditor(nodeId);
    },
    execute: async () => { await runToolNode(nodeId); },
    history: () => { pushHistory(); renderNodes(); },
    closed: () => { observer.disconnect(); if (vectorPreviewEditor?.nodeId === nodeId) vectorPreviewEditor = null; },
  });
  const observer = new MutationObserver(() => editor.sync());
  observer.observe(els.nodes, { childList: true });
  vectorPreviewEditor = { ...editor, nodeId };
  updateVectorPreview(nodeId);
}

function notifyVectorizeInputsChanged(nodeIds) {
  for (const nodeId of nodeIds) {
    const node = findNode(nodeId);
    if (node?.type === "tool-node" && node.toolMeta?.id === BUILTIN_VECTORIZE_TOOL.id) updateVectorPreview(nodeId);
  }
}

const builtinScriptPromises = new Map();
function loadBuiltinScript(src, globalName) {
  if (window[globalName]) return Promise.resolve(window[globalName]);
  if (!builtinScriptPromises.has(src)) builtinScriptPromises.set(src, new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.onload = () => window[globalName] ? resolve(window[globalName]) : reject(new Error(`${globalName} 加载失败`));
    script.onerror = () => reject(new Error(`内置资源加载失败：${src}`));
    document.head.appendChild(script);
  }));
  return builtinScriptPromises.get(src);
}

function payloadDataUrl(image) {
  const ext = String(image.name || "").split(".").pop().toLowerCase();
  const mime = ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "webp" ? "image/webp" : "image/png";
  return `data:${mime};base64,${image.data}`;
}

async function runBuiltinPpt(payloadImages, _values, onProgress) {
  const PptxGenJS = await loadBuiltinScript("./assets/vendor/pptxgenjs/pptxgen.bundle.js", "PptxGenJS");
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE";
  pptx.author = "CanvasFlow";
  pptx.subject = "图片置入ppt";
  for (let index = 0; index < payloadImages.length; index++) {
    onProgress?.(`正在置入第 ${index + 1}/${payloadImages.length} 页…`);
    const data = payloadDataUrl(payloadImages[index]);
    const image = await loadHtmlImage(data);
    const width = 7.5 * image.naturalWidth / image.naturalHeight;
    const slide = pptx.addSlide();
    slide.background = { color: "FFFFFF" };
    slide.addImage({ data, x: (13.333 - width) / 2, y: 0, w: width, h: 7.5 });
  }
  const result = await pptx.write({ outputType: "arraybuffer" });
  const bytes = new Uint8Array(result);
  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "");
  return { ok: true, images: [], files: [{ name: `图片置入ppt_${stamp}.pptx`, data: bytesToBase64(bytes) }], duration: 0 };
}

let builtinMattingSessionPromise = null;
async function loadBuiltinMattingSession() {
  const ort = await loadBuiltinScript("./assets/vendor/onnxruntime/ort.min.js", "ort");
  ort.env.wasm.wasmPaths = new URL("./assets/vendor/onnxruntime/", location.href).href; // 相对前缀会被 ort 按 ort.min.js 自身 URL 解析出双路径
  ort.env.wasm.numThreads = 1;
  if (!builtinMattingSessionPromise) builtinMattingSessionPromise = ort.InferenceSession.create("./assets/models/u2netp.onnx", { executionProviders: ["wasm"] });
  return { ort, session: await builtinMattingSessionPromise };
}

async function runBuiltinMatting(payloadImages, values, onProgress) {
  const { ort, session } = await loadBuiltinMattingSession();
  const results = [];
  for (let itemIndex = 0; itemIndex < payloadImages.length; itemIndex++) {
    onProgress?.(`正在抠图 ${itemIndex + 1}/${payloadImages.length}…`);
    await new Promise(resolve => requestAnimationFrame(resolve));
    const source = await loadHtmlImage(payloadDataUrl(payloadImages[itemIndex]));
    const sample = document.createElement("canvas"); sample.width = 320; sample.height = 320;
    const sampleContext = sample.getContext("2d", { willReadFrequently: true });
    sampleContext.drawImage(source, 0, 0, 320, 320);
    const rgba = sampleContext.getImageData(0, 0, 320, 320).data;
    const input = new Float32Array(3 * 320 * 320);
    const means = [0.485, 0.456, 0.406], stds = [0.229, 0.224, 0.225];
    for (let pixel = 0; pixel < 320 * 320; pixel++) for (let channel = 0; channel < 3; channel++) {
      input[channel * 320 * 320 + pixel] = (rgba[pixel * 4 + channel] / 255 - means[channel]) / stds[channel];
    }
    const feeds = { [session.inputNames[0]]: new ort.Tensor("float32", input, [1, 3, 320, 320]) };
    const output = (await session.run(feeds))[session.outputNames[0]].data;
    let min = Infinity, max = -Infinity;
    for (const value of output) { if (value < min) min = value; if (value > max) max = value; }
    const maskSmall = document.createElement("canvas"); maskSmall.width = 320; maskSmall.height = 320;
    const maskContext = maskSmall.getContext("2d"); const maskImage = maskContext.createImageData(320, 320);
    const range = Math.max(1e-6, max - min);
    for (let pixel = 0; pixel < 320 * 320; pixel++) {
      const alpha = Math.max(0, Math.min(255, Math.round((output[pixel] - min) / range * 255)));
      maskImage.data.set([255, 255, 255, alpha], pixel * 4);
    }
    maskContext.putImageData(maskImage, 0, 0);
    const canvas = document.createElement("canvas"); canvas.width = source.naturalWidth; canvas.height = source.naturalHeight;
    const context = canvas.getContext("2d");
    if (values.background === "白色" || values.background === "黑色") { context.fillStyle = values.background === "黑色" ? "#000" : "#fff"; context.fillRect(0, 0, canvas.width, canvas.height); }
    const layer = document.createElement("canvas"); layer.width = canvas.width; layer.height = canvas.height;
    const layerContext = layer.getContext("2d"); layerContext.drawImage(source, 0, 0); layerContext.globalCompositeOperation = "destination-in"; layerContext.drawImage(maskSmall, 0, 0, canvas.width, canvas.height);
    context.drawImage(layer, 0, 0);
    results.push({ name: `${String(itemIndex + 1).padStart(3, "0")}.png`, data: canvas.toDataURL("image/png").split(",")[1] });
  }
  return { ok: true, images: results, files: [], duration: 0 };
}

function isAutoMattingTool(node) {
  return node?.type === "tool-node" && String(node.toolMeta?.id || "").startsWith("auto-matting");
}

async function editBatchMattingMasks(payloadImages) {
  const dialog = document.createElement("dialog");
  dialog.className = "palette-mask-dialog batch-matting-mask-dialog";
  dialog.setAttribute("aria-label", "批量抠图排除蒙版");
  dialog.innerHTML = `<h2>批量抠图 · 排除蒙版</h2>
    <p>用画笔涂抹需要从抠图结果中排除的区域。每张图片的蒙版独立保存。</p>
    <div class="batch-matting-mask-toolbar">
      <div class="batch-matting-mask-tools" role="group" aria-label="蒙版绘制工具">
        <button type="button" data-batch-mask-tool="brush" aria-pressed="true">画笔</button>
        <button type="button" data-batch-mask-tool="eraser" aria-pressed="false">橡皮擦</button>
      </div>
      <label>画笔大小 <input data-batch-mask-size type="range" min="8" max="160" value="48" title="快捷键：[ 缩小，] 放大" aria-label="排除蒙版画笔大小；左方括号缩小，右方括号放大"></label>
      <div class="batch-matting-zoom-tools" role="group" aria-label="图片缩放">
        <button type="button" data-batch-mask-zoom-reset>适应窗口</button>
        <span data-batch-mask-zoom-value>100% · 滚轮缩放</span>
      </div>
      <button type="button" data-batch-mask-clear>清空当前蒙版</button>
      <strong data-batch-mask-position></strong>
    </div>
    <div class="palette-mask-surface batch-matting-mask-surface"><canvas aria-label="当前原图"></canvas><canvas aria-label="排除蒙版绘制区"></canvas></div>
    <div class="batch-matting-mask-caption" data-batch-mask-caption></div>
    <div class="canvas-confirm-actions batch-matting-mask-actions">
      <button type="button" data-batch-mask-cancel>取消整批</button>
      <button type="button" data-batch-mask-prev>上一张</button>
      <button type="button" data-batch-mask-next>下一张</button>
      <button type="button" class="primary" data-batch-mask-confirm>开始抠图</button>
    </div>`;
  document.body.appendChild(dialog);
  const [base, paint] = dialog.querySelectorAll("canvas");
  const size = dialog.querySelector("[data-batch-mask-size]");
  const position = dialog.querySelector("[data-batch-mask-position]");
  const caption = dialog.querySelector("[data-batch-mask-caption]");
  const surface = dialog.querySelector(".batch-matting-mask-surface");
  const zoomValue = dialog.querySelector("[data-batch-mask-zoom-value]");
  const previousButton = dialog.querySelector("[data-batch-mask-prev]");
  const nextButton = dialog.querySelector("[data-batch-mask-next]");
  const brushRing = document.createElement("div");
  brushRing.className = "batch-matting-brush-ring hidden";
  brushRing.setAttribute("aria-hidden", "true");
  dialog.appendChild(brushRing);
  const masks = payloadImages.map(() => null);
  const zooms = payloadImages.map(() => 1);
  const fitScales = payloadImages.map(() => 1);
  let index = 0, drawing = false, previousPoint = null, settled = false, tool = "brush";

  function saveMask() {
    masks[index] = paint.width && paint.height ? paint.toDataURL("image/png") : null;
  }
  function applyZoom() {
    const scale = fitScales[index] * zooms[index];
    const width = Math.max(1, Math.round(base.width * scale));
    const height = Math.max(1, Math.round(base.height * scale));
    for (const canvas of [base, paint]) { canvas.style.width = `${width}px`; canvas.style.height = `${height}px`; }
    zoomValue.textContent = `${Math.round(zooms[index] * 100)}% · 滚轮缩放`;
  }
  async function showImage(nextIndex) {
    if (paint.width) saveMask();
    index = nextIndex;
    const image = await loadHtmlImage(payloadDataUrl(payloadImages[index]));
    const scale = Math.min(1, 1200 / Math.max(image.naturalWidth, image.naturalHeight));
    base.width = paint.width = Math.max(1, Math.round(image.naturalWidth * scale));
    base.height = paint.height = Math.max(1, Math.round(image.naturalHeight * scale));
    base.getContext("2d").drawImage(image, 0, 0, base.width, base.height);
    if (masks[index]) {
      const saved = await loadHtmlImage(masks[index]);
      paint.getContext("2d").drawImage(saved, 0, 0, paint.width, paint.height);
    }
    await new Promise(resolve => requestAnimationFrame(resolve));
    fitScales[index] = Math.min(1, Math.max(.05, (surface.clientWidth - 24) / base.width), Math.max(.05, (surface.clientHeight - 24) / base.height));
    applyZoom();
    surface.scrollTo({ left: 0, top: 0 });
    position.textContent = `${index + 1} / ${payloadImages.length}`;
    caption.textContent = payloadImages[index].name || `图片 ${index + 1}`;
    previousButton.disabled = index === 0;
    nextButton.disabled = index === payloadImages.length - 1;
  }
  function canvasPoint(event) {
    const rect = paint.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * paint.width / rect.width, y: (event.clientY - rect.top) * paint.height / rect.height };
  }
  function drawStroke(from, to) {
    const rect = paint.getBoundingClientRect();
    const scale = paint.width / Math.max(1, rect.width);
    drawLightboxPaintSegment(paint.getContext("2d"), {
      mode: tool, size: Number(size.value) * scale, alpha: 1,
      color: getComputedStyle(document.documentElement).getPropertyValue("--danger").trim()
    }, from, to);
  }
  function updateBrushRing(event) {
    const rect = paint.getBoundingClientRect();
    const displayedSize = Number(size.value) * rect.width / Math.max(1, paint.width);
    brushRing.classList.remove("hidden");
    brushRing.style.left = `${event.clientX}px`;
    brushRing.style.top = `${event.clientY}px`;
    brushRing.style.width = `${displayedSize}px`;
    brushRing.style.height = `${displayedSize}px`;
  }
  paint.addEventListener("pointerdown", event => {
    drawing = true; previousPoint = canvasPoint(event); paint.setPointerCapture(event.pointerId);
    drawStroke(previousPoint, previousPoint); updateBrushRing(event); event.preventDefault();
  });
  paint.addEventListener("pointermove", event => {
    updateBrushRing(event);
    if (!drawing) return;
    const point = canvasPoint(event); drawStroke(previousPoint, point); previousPoint = point;
  });
  paint.addEventListener("pointerup", () => { drawing = false; previousPoint = null; saveMask(); });
  paint.addEventListener("pointercancel", () => { drawing = false; previousPoint = null; });
  paint.addEventListener("pointerleave", () => { if (!drawing) brushRing.classList.add("hidden"); });
  for (const button of dialog.querySelectorAll("[data-batch-mask-tool]")) button.onclick = () => {
    tool = button.dataset.batchMaskTool;
    for (const item of dialog.querySelectorAll("[data-batch-mask-tool]")) item.setAttribute("aria-pressed", String(item === button));
  };
  surface.addEventListener("wheel", event => {
    event.preventDefault();
    const surfaceRect = surface.getBoundingClientRect();
    const oldZoom = zooms[index];
    const nextZoom = Math.max(.25, Math.min(3, oldZoom * (event.deltaY < 0 ? 1.15 : 1 / 1.15)));
    if (nextZoom === oldZoom) return;
    const focusX = surface.scrollLeft + event.clientX - surfaceRect.left;
    const focusY = surface.scrollTop + event.clientY - surfaceRect.top;
    zooms[index] = nextZoom;
    applyZoom();
    const ratio = nextZoom / oldZoom;
    surface.scrollLeft = focusX * ratio - (event.clientX - surfaceRect.left);
    surface.scrollTop = focusY * ratio - (event.clientY - surfaceRect.top);
  }, { passive: false });
  dialog.querySelector("[data-batch-mask-zoom-reset]").onclick = () => { zooms[index] = 1; applyZoom(); surface.scrollTo({ left: 0, top: 0 }); };
  dialog.addEventListener("keydown", event => adjustRangeByBracketKey(event, size));
  dialog.querySelector("[data-batch-mask-clear]").onclick = () => { paint.getContext("2d").clearRect(0, 0, paint.width, paint.height); masks[index] = null; };
  previousButton.onclick = () => showImage(index - 1);
  nextButton.onclick = () => showImage(index + 1);
  const result = new Promise(resolve => {
    const finish = value => { if (settled) return; settled = true; if (value) saveMask(); dialog.close(); resolve(value ? masks : null); };
    dialog.querySelector("[data-batch-mask-confirm]").onclick = () => finish(true);
    dialog.querySelector("[data-batch-mask-cancel]").onclick = () => finish(false);
    dialog.addEventListener("close", () => { if (!settled) { settled = true; resolve(null); } }, { once: true });
    dialog.addEventListener("cancel", event => { event.preventDefault(); finish(false); });
  });
  showTemporaryDialog(dialog, () => { brushRing.remove(); });
  await showImage(0);
  return result;
}

async function applyBatchMattingMasks(images, masks) {
  if (!masks?.some(Boolean)) return images;
  const output = [];
  for (let index = 0; index < images.length; index++) {
    const image = images[index];
    if (!masks[index]) { output.push(image); continue; }
    const source = await loadHtmlImage(`data:${toolMimeFromName(image.name)};base64,${image.data}`);
    const mask = await loadHtmlImage(masks[index]);
    const canvas = document.createElement("canvas"); canvas.width = source.naturalWidth; canvas.height = source.naturalHeight;
    const context = canvas.getContext("2d");
    context.drawImage(source, 0, 0);
    context.globalCompositeOperation = "destination-out";
    context.drawImage(mask, 0, 0, canvas.width, canvas.height);
    output.push({ ...image, name: image.name || `${String(index + 1).padStart(3, "0")}.png`, data: canvas.toDataURL("image/png").split(",")[1] });
  }
  return output;
}

function toolNodeBody(node, detailedVector = false) {
  const builtin = builtinToolMeta(node.toolMeta?.id);
  if (builtin) {
    node.toolMeta = { ...node.toolMeta, ...builtin, params: builtin.params };
    node.toolName = builtin.name;
  }
  const meta = node.toolMeta;
  if (!meta) return `<div class="tool-node-desc">拓展信息缺失，请删除后从右键菜单重新添加。</div>`;
  const params = meta.params || [];
  const whitePoint = node.toolValues?.whitePoint ?? params.find(param => param.key === "whitePoint")?.default;
  const controls = params.filter(param =>
    !(meta.id === "image-vectorize" && param.key === "preset")
      && (meta.id !== "image-vectorize" || detailedVector || ["tracePreset", "upscaleMode", "maxColors", "fitOutline"].includes(param.key))
      && (!isLinkedUpscaleNode(node) || param.key !== "strength" || whitePoint)
  ).map(param => {
    const value = node.toolValues?.[param.key] ?? param.default;
    const label = `<span class="tool-param-label">${escapeHtml(param.label || param.key)}</span>`;
    const attrs = `data-role="tool-param" data-key="${escapeHtml(param.key)}"`;
    if (param.type === "toggle") {
      // 开关：参数名称在前，选项在后
      return `<label class="tool-param">${label}<label class="tool-param-toggle"><input type="checkbox" ${attrs} data-param-type="toggle" ${value ? "checked" : ""}></label></label>`;
    }
    if (param.type === "select") {
      const options = (param.options || []).map(option => `<option value="${escapeHtml(option)}" ${option === value ? "selected" : ""}>${escapeHtml(option)}</option>`).join("");
      return `<label class="tool-param stacked">${label}<select ${attrs} data-param-type="select">${options}</select></label>`;
    }
    if (param.type === "text") {
      return `<label class="tool-param stacked">${label}<input type="text" ${attrs} data-param-type="text" value="${escapeHtml(String(value ?? ""))}"></label>`;
    }
    const bounds = `${param.min != null ? ` min="${param.min}"` : ""}${param.max != null ? ` max="${param.max}"` : ""}`;
    return `<label class="tool-param stacked">${label}<input type="number" ${attrs} data-param-type="slider" value="${Number(value) || 0}"${bounds}${meta.id === "image-vectorize" && param.key === "fitTolerance" ? ' step="0.1"' : ""}></label>`;
  }).join("");
  const status = node.toolStatus
    ? `<div class="tool-node-status tool-status-${node.toolStatus.state}">${escapeHtml(node.toolStatus.message || "")}</div>`
    : "";
  // 矢量化预览：执行后捕获的首张 SVG，点击进灯箱；高度由 syncContentDrivenNodeHeights 随内容自适应
  const preview = meta.id === "image-vectorize"
    ? `<button type="button" class="tool-node-preview" data-role="tool-preview" title="双击打开矢量化预览与参数" aria-label="双击打开矢量化预览与参数">${node.vectorPreview ? `<img src="${node.vectorPreview}" alt="矢量化预览" draggable="false">` : `<span>${escapeHtml(node._vectorPreviewMessage || "连接图片后预览，双击可打开参数窗口")}</span>`}</button>`
    : "";
  return `<div class="tool-node-desc">${escapeHtml(meta.description)}</div>${preview}<div class="tool-node-params${meta.columns === 2 ? " cols-2" : ""}">${controls}</div>${status}<button class="tool-run-btn" data-role="tool-run" type="button" ${node.toolRunning ? "disabled" : ""}>${node.toolRunning ? "运行中…" : "执行"}</button>`;
}

async function runToolNode(nodeId) {
  const node = findNode(nodeId);
  if (!node || node.type !== "tool-node" || node.toolRunning) return;
  if (!node.toolMeta) { toast("拓展信息缺失，请删除后重新添加"); return; }
  if (BUILTIN_TOOL_IDS.has(node.toolMeta.id)) node.toolMeta.builtin = true;
  node.toolRunning = true;
  const vectorRun = node.toolMeta.id === BUILTIN_VECTORIZE_TOOL.id ? { controller: new AbortController(), key: `vector-export-${nodeId}` } : null;
  if (vectorRun) vectorExportControllers.set(nodeId, vectorRun);
  node.toolStatus = { state: "running", message: "收集输入图片…" };
  renderNodes();
  try {
    const collected = collectUpstreamForAI(nodeId, buildIncomingIndex());
    let refs;
    if (node.toolMeta.id === "image-to-pptx" || isAutoMattingTool(node)) {
      const seen = new Set();
      refs = [];
      for (const branch of [...collected.branches.map(item => item.images), ...(collected.groupImages.length ? [collected.groupImages] : [])]) {
        for (const ref of branch) {
          // 组节点多张图共用同一节点 id，去重键优先用素材/内容标识
          const key = ref.assetId || ref.image || ref._nodeId;
          if (key && seen.has(key)) continue;
          if (key) seen.add(key);
          refs.push(ref);
        }
      }
    } else {
      refs = collected.images;
    }
    if (!refs.length) throw new Error("没有输入图片：请先连接图片节点");
    // 输入顺序：按来源节点画布纵坐标从上到下（同高按 x 从左到右），pptx 等拓展的页序随之可预期
    refs.sort((a, b) => (a._y ?? a.y ?? 0) - (b._y ?? b.y ?? 0) || (a._x ?? a.x ?? 0) - (b._x ?? b.x ?? 0));
    const payloadImages = [];
    for (let index = 0; index < refs.length; index++) {
      const ref = refs[index];
      node.toolStatus = { state: "running", message: `读取图片 ${index + 1}/${refs.length}…` };
      renderNodes();
      const url = await materializeReferenceImage(ref);
      if (!url) throw new Error(`无法读取图片：${ref.fileName || "未命名图片"}`);
      const dataUrl = await fetchImageAsBase64(url);
      const comma = dataUrl.indexOf(",");
      const extFromName = String(ref.fileName || "").split(".").pop().toLowerCase();
      const ext = ["jpg", "jpeg", "png", "webp"].includes(extFromName)
        ? extFromName
        : ref.mime === "image/jpeg" ? "jpg" : ref.mime === "image/webp" ? "webp" : "png";
      // 工具脚本按文件名排序读取 input/，用三位序号命名让页序严格等于画布自上而下的节点顺序
      payloadImages.push({ name: `${String(index + 1).padStart(3, "0")}.${ext}`, data: comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl });
    }
    let batchMattingMasks = null;
    if (isAutoMattingTool(node) && collected.groupImages.length && await askBatchMattingMask(payloadImages.length)) {
      batchMattingMasks = await editBatchMattingMasks(payloadImages);
      if (!batchMattingMasks) {
        node.toolStatus = { state: "cancelled", message: "已取消批量抠图" };
        return;
      }
    }
    let data;
    if (BUILTIN_TOOL_IDS.has(node.toolMeta.id)) {
      node.toolStatus = { state: "running", message: "正在加载内置矢量化引擎…" };
      renderNodes();
      const runner = node.toolMeta.id === BUILTIN_VECTORIZE_TOOL.id ? runBuiltinVectorize
        : node.toolMeta.id === BUILTIN_PPT_TOOL.id ? runBuiltinPpt : runBuiltinMatting;
      if (vectorRun?.controller.signal.aborted) throw new DOMException("已取消 SVG 导出", "AbortError");
      data = await runner(payloadImages, node.toolValues || {}, message => {
        node.toolStatus = { state: "running", message };
        renderNodes();
      }, vectorRun ? { key: vectorRun.key, signal: vectorRun.controller.signal } : null);
    } else {
      const cfg = extensionSettings();
      const base = cfg.serviceUrl.replace(/\/+$/, "");
      node.toolStatus = { state: "running", message: "拓展运行中…（可能需要数分钟）" };
      renderNodes();
      const runUrl = `/api/extensions/${encodeURIComponent(node.toolMeta.id)}/run`;
      const runInit = {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ images: payloadImages, params: node.toolValues || {} }),
      };
      const resp = desktop?.apiRequest ? await apiFetch(runUrl, runInit) : await fetch(`${base}${runUrl}`, runInit);
      data = await resp.json().catch(() => ({ ok: false, error: "服务响应不是合法 JSON" }));
      if (!resp.ok || !data.ok) throw new Error(data.error || `服务返回状态 ${resp.status}`);
    }
    if (isAutoMattingTool(node) && batchMattingMasks) data.images = await applyBatchMattingMasks(data.images || [], batchMattingMasks);
    if (canvasGroupNodeRunIsStopped(node)) { node.toolStatus = { state: "cancelled", message: "编组运行已停止，结果已丢弃" }; return; }

    const outputNodeIds = [];
    let seq = 0;
    for (const image of data.images || []) {
      seq++;
      const mime = toolMimeFromName(image.name);
      const imgNode = addNode("image", node.x + NODE_WIDTH + 40, node.y + (seq - 1) * IMAGE_NODE_VERTICAL_STEP, false);
      imgNode.image = `data:${mime};base64,${image.data}`;
      imgNode.fileName = image.name || `tool_${seq}.png`;
      imgNode.mime = mime;
      imgNode.toolSourceNodeId = node.id;
      outputNodeIds.push(imgNode.id);
      await externalizeImageField(imgNode, "image", "imageAssetId", imgNode.fileName);
    }
    let savedPaths = [];
    if (node.toolMeta.id === "image-vectorize") {
      data.files?.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    }
    if ((data.files || []).length) {
      // 直接走服务器落盘到 export/拓展输出/，不走 saveFiles（其 zipExport 默认分支会把文件打包成 zip 下载到浏览器下载目录，用户找不到）
      const baseFolder = state.settings.exportFolderLabel || "export";
      const outputFolderName = node.toolMeta.id === BUILTIN_VECTORIZE_TOOL.id ? "矢量化输出"
        : node.toolMeta.id === BUILTIN_PPT_TOOL.id ? "图片置入ppt输出" : "拓展输出";
      const resp2 = await apiFetch("/api/save-export-files", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          folderName: outputFolderName,
          baseFolder,
          files: (data.files || []).map(file => ({ name: file.name, data: file.data })),
        }),
      });
      const result2 = await resp2.json();
      if (result2.error) throw new Error(result2.error);
      savedPaths = (result2.files || []).map(p => String(p));
      if (!savedPaths.length) {
        const baseDir = baseFolder === "export" ? (runtimeExportFolder || "export") : baseFolder;
        savedPaths = (data.files || []).map(file => `${baseDir}/${outputFolderName}/${file.name}`);
      }
    }
    if (node.toolMeta.id === "image-vectorize") {
      let previewCaptured = false;
      for (const [index, file] of (data.files || []).entries()) {
        if (!/\.svg$/i.test(file.name)) continue;
        // 节点内预览只取首张 SVG；超过 ~900KB 的结果不进预览（避免存档/localStorage 膨胀），结果图片节点不受影响
        if (!previewCaptured && file.data.length <= 900000) {
          node.vectorPreview = `data:image/svg+xml;base64,${file.data}`;
          previewCaptured = true;
        }
        const preview = addNode("image", node.x + NODE_WIDTH + 40, node.y + seq * IMAGE_NODE_VERTICAL_STEP, false);
        preview.mime = "image/svg+xml";
        preview.image = `data:${preview.mime};base64,${file.data}`;
        preview.fileName = String(savedPaths[index] || file.name).split(/[\\/]/).pop();
        preview.outputPath = String(savedPaths[index] || ""); // 结果节点带落盘路径：右键「打开生成图片所在文件夹」按它生效
        preview.toolSourceNodeId = node.id;
        seq++;
      }
    }
    // 放大/自动抠图等链式工具节点回写结果节点清单：输出端口与下游收集都按它取结果
    if (isLinkedUpscaleNode(node) || isAutoMattingTool(node)) node.toolOutputNodeIds = outputNodeIds;
    node.toolOutputFiles = savedPaths;
    node.toolStatus = {
      state: "done",
      message: (data.files || []).length
        ? `完成（${data.duration ?? "?"} 秒）：${savedPaths.join("，")}`
        : `完成（${data.duration ?? "?"} 秒）`,
    };
    commitCanvasEdit();
    const parts = [];
    if ((data.images || []).length) parts.push(`${data.images.length} 张图片`);
    if ((data.files || []).length) parts.push(`${data.files.length} 个文件`);
    toast(`${node.toolMeta.builtin ? "内置工具" : "拓展"}「${node.toolMeta.name}」完成：${parts.join("、") || "无输出"}`);
    if (savedPaths.length) toast(`文件已保存：${savedPaths.join("，")}`);
  } catch (error) {
    node.toolStatus = { state: error.name === "AbortError" ? "cancelled" : "failed", message: error.message || String(error) };
    render();
    toast(error.name === "AbortError" ? error.message : `${node.toolMeta.builtin ? "内置工具" : "拓展"}执行失败: ` + (error.message || error));
  } finally {
    if (vectorRun) vectorExportControllers.delete(nodeId);
    node.toolRunning = false;
    renderNodes();
  }
}

let _extensionRenderToken = 0;

async function renderExtensionsPage(refresh = false) {
  const token = ++_extensionRenderToken;
  const cfg = extensionSettings();
  els.extensionServiceUrl.value = cfg.serviceUrl;
  els.extensionServiceStatus.title = "检测中…";
  els.extensionServiceStatus.dataset.state = "checking";
  els.extensionServiceStatus.textContent = "检查中";
  els.extensionList.innerHTML = `<div class="extension-empty">检测中…</div>`;
  refreshCepPanelStatus();
  const list = await fetchToolExtensions(refresh);
  if (token !== _extensionRenderToken) return;
  if (!toolExtensionCache.online) {
    els.extensionServiceStatus.title = desktop?.apiRequest
      ? "桌面端拓展服务异常：请重启 CanvasFlow 后重试"
      : "扩展服务未启动：请到拓展文件夹双击 扩展服务.bat";
    els.extensionServiceStatus.dataset.state = "unavailable";
    els.extensionServiceStatus.textContent = "不可用";
    els.extensionList.innerHTML = `<div class="extension-empty">未检测到扩展服务</div>`;
    return;
  }
  const invalidCount = (toolExtensionCache.invalid || []).length;
  els.extensionServiceStatus.title = `扩展服务在线：${list.length} 个拓展${invalidCount ? `，${invalidCount} 个无效拓展` : ""}`;
  els.extensionServiceStatus.dataset.state = "ready";
  els.extensionServiceStatus.textContent = "服务可用";
  renderExtensionList(list);
}

function orderIndexOf(order, id) {
  const index = order.indexOf(id);
  return index === -1 ? 9999 : index;
}

function renderExtensionList(list) {
  const cfg = extensionSettings();
  const ordered = [...list].sort((a, b) =>
    orderIndexOf(cfg.order, a.id) - orderIndexOf(cfg.order, b.id)
    || String(a.name || a.id).localeCompare(String(b.name || b.id), "zh"));
  if (!ordered.length) {
    els.extensionList.innerHTML = `<div class="extension-empty">拓展文件夹中没有可用拓展</div>`;
    return;
  }
  els.extensionList.innerHTML = ordered.map(ext => {
    const enabled = !cfg.disabled.includes(ext.id);
    return `<div class="extension-item" data-ext-id="${escapeHtml(ext.id)}"${enabled ? "" : " data-disabled=\"1\""}>
      <span class="extension-drag-handle" title="拖动排序"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="5" r="1.7"/><circle cx="15" cy="5" r="1.7"/><circle cx="9" cy="12" r="1.7"/><circle cx="15" cy="12" r="1.7"/><circle cx="9" cy="19" r="1.7"/><circle cx="15" cy="19" r="1.7"/></svg></span>
      <div class="extension-item-info" title="${escapeHtml(ext.description || "")}"><div class="extension-item-text"><strong>${escapeHtml(ext.name || ext.id)}</strong>${ext.version ? `<span class="extension-item-ver">v${escapeHtml(ext.version)}</span>` : ""}<span class="extension-item-desc">${escapeHtml(ext.description || "")}</span></div></div>
      <span class="extension-toggle"><input type="checkbox" data-ext-toggle="${escapeHtml(ext.id)}" ${enabled ? "checked" : ""} title="启用后出现在画布右键“拓展”菜单"><span>启用</span></span>
    </div>`;
  }).join("");

  let dragId = null;
  els.extensionList.querySelectorAll(".extension-item").forEach(row => {
    const id = row.dataset.extId;
    const handle = row.querySelector(".extension-drag-handle");
    handle.addEventListener("pointerdown", () => { row.draggable = true; });
    handle.addEventListener("pointerup", () => { row.draggable = false; });
    row.addEventListener("dragstart", ev => {
      dragId = id;
      row.classList.add("dragging");
      ev.dataTransfer.effectAllowed = "move";
    });
    row.addEventListener("dragend", () => {
      dragId = null;
      row.classList.remove("dragging");
      row.draggable = false;
      const newOrder = [...els.extensionList.querySelectorAll(".extension-item")].map(item => item.dataset.extId);
      const current = extensionSettings();
      if (newOrder.join("|") !== current.order.join("|")) {
        current.order = newOrder;
        pushHistory();
      }
    });
    row.addEventListener("dragover", ev => {
      if (!dragId || id === dragId) return;
      ev.preventDefault();
      const rect = row.getBoundingClientRect();
      const before = ev.clientY < rect.top + rect.height / 2;
      const dragging = els.extensionList.querySelector(".extension-item.dragging");
      if (dragging && dragging !== row) {
        els.extensionList.insertBefore(dragging, before ? row : row.nextSibling);
      }
    });
    row.querySelector("input[data-ext-toggle]").addEventListener("change", ev => {
      const current = extensionSettings();
      current.disabled = current.disabled.filter(value => value !== id);
      if (!ev.target.checked) current.disabled.push(id);
      row.toggleAttribute("data-disabled", !ev.target.checked);
      pushHistory();
    });
  });
  els.extensionList.addEventListener("dragover", ev => ev.preventDefault());
}

function isLinkedUpscaleNode(node) {
  return node?.type === "tool-node" && ["upscale-white-point", "realesrgan-upscale"].includes(node.toolMeta?.id);
}

function linkedToolOutputs(node) {
  return (node.toolOutputNodeIds || []).map(findNode).filter(output =>
    output?.type === "image" && !output.disabled && output.toolSourceNodeId === node.id
      && (output.image || output.imageAssetId));
}

function changeToolNode(node, role, ev) {
  if (role !== "tool-param") return;
  node.toolValues = node.toolValues || {};
  node.toolValues[ev.target.dataset.key] = ev.target.dataset.paramType === "toggle" ? ev.target.checked : ev.target.value;
  if (node.toolMeta?.id === BUILTIN_VECTORIZE_TOOL.id && ev.target.dataset.key === "tracePreset") {
    const preset = window.CanvasFlowVectorCore.options({ tracePreset: ev.target.value }).preset;
    Object.assign(node.toolValues, { maxColors: preset.colors, filterSpeckle: preset.speckle, layerDifference: preset.merge, geometryFit: !!preset.geometry });
  }
  pushHistory();
  // 矢量化实时预览：参数变化防抖重算（不依赖点「执行」）
  if (node.toolMeta?.id === BUILTIN_VECTORIZE_TOOL.id) updateVectorPreview(node.id);
  if (isLinkedUpscaleNode(node) && ev.target.dataset.key === "whitePoint") renderNodes();
}
