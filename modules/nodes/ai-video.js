registerNodeTypes({
  "ai-video": {
    async execute(node, run) {
      return !!(await runGroupedGeneration(node, run, enqueueVideoNode));
    },
    restore(node) { normalizeVideoNode(node); if (node.videoFile) node._legacyVideo = true; },
    fields: { "video-ratio": "_videoRatio" }, change: (node, role, ev) => changeVideoNode(node, role, ev),
    title: node => (node.seq ? `AI视频 #${node.seq}` : "AI视频"), height: VIDEO_NODE_HEIGHT,
    create: () => videoNodeDefaults(),
    render: node => videoNodeBody(node),
    actions: {
      "ai-video-generate": node => generateAiVideo(node.id),
      "video-redownload": node => redownloadVideoResult(node.id),
      "video-clear": node => {
        node.videoFile = node.generationPrompt = "";
        delete node._pendingVideoUrl;
        commitCanvasEdit();
      },
    },
  },
  "video-ref": {
    restore(node) { normalizeVideoRefNode(node); },
    title: "参考视频", height: VIDEO_REF_NODE_HEIGHT,
    create: () => ({ videoPath: "", videoUrl: "", videoUrlExpiresAt: 0, videoBytes: 0, _videoRefUploading: false }),
    render: node => videoRefNodeBody(node),
    actions: { "video-ref-choose": node => chooseVideoRefFile(node.id),
      "video-ref-trim": node => openVideoRefTrimDialog(node.id),
      "video-ref-upload": node => manualUploadVideoRef(node.id) },
  },
  "video-result": {
    restore(node) {
      node.videoFile = typeof node.videoFile === "string" ? node.videoFile : "";
      node.outputPath = typeof node.outputPath === "string" ? node.outputPath : "";
      node.fileName = typeof node.fileName === "string" && node.fileName ? node.fileName : (node.videoFile || "生成视频.mp4");
      node.generating = false;
    },
    title: "生成视频", height: VIDEO_RESULT_NODE_HEIGHT,
    create: () => ({ videoFile: "", outputPath: "" }),
    render: node => videoResultNodeBody(node),
    actions: {
      "video-result-folder": node => openGeneratedFileLocation(node),
      "video-result-clear": node => { deleteNodes([node.id]); toast("已移除结果卡片（视频文件仍保留在磁盘）"); },
    },
  }
});

function videoCatalog() {
  return window.CANVASFLOW_VIDEO_CATALOG || { defaultModel: "", models: [] };
}

function videoCatalogEntry(modelId) {
  const catalog = videoCatalog();
  return catalog.models.find(model => model.id === modelId) || null;
}

function videoSiteKeyReady(site) {
  return String((site === "agtoken" ? state.settings.agtokenApiKey : state.settings.apiKey) || "").trim().length > 0;
}

function activeVideoSite() {
  const { videoSite, videoDefaults } = state.settings;
  if (videoSite === "agtoken" || videoSite === "apimart") return videoSite;
  const ready = ["apimart", "agtoken"].filter(videoSiteKeyReady);
  if (ready.length === 1) return ready[0];
  return videoCatalogEntry(videoDefaults?._model)?.apiType || videoCatalogEntry(videoCatalog().defaultModel)?.apiType || "agtoken";
}

function orderedVideoModels() {
  const order = Array.isArray(state.settings.videoModelOrder) ? state.settings.videoModelOrder : [];
  const rank = m => order.includes(m.id) ? order.indexOf(m.id) : order.length;
  return videoCatalog().models.slice().sort((a, b) => rank(a) - rank(b));
}

function videoCatalogModels(current = "", shared = false) {
  const site = activeVideoSite();
  const available = orderedVideoModels().filter(m => shared || m.apiType === site);
  const visible = available.filter(m => m.id === current || !state.settings.hiddenVideoModels?.includes(m.id));
  return visible.length ? visible : available;
}

function videoModelDefaults(entry) {
  const height = value => parseFloat(value) * (/k$/i.test(value) ? 540 : 1);
  const lowest = entry?.resolutions.reduce((a, b) => height(a) <= height(b) ? a : b);
  return { ...entry?.defaults, _videoResolution: lowest };
}

function videoNodeDefaults(saved = state.settings.videoDefaults || {}) {
  if (saved._model && videoCatalogEntry(saved._model)?.apiType !== activeVideoSite()) saved = {};
  const visible = videoCatalogModels();
  const model = visible.find(m => m.id === saved._model) || visible.find(m => m.id === videoCatalog().defaultModel) || visible[0];
  const node = normalizeVideoNode({ type: "ai-video", _model: model?.id, _videoRatio: saved._videoRatio || "16:9",
    _videoResolution: saved._model === model?.id ? saved._videoResolution : undefined, _videoDuration: saved._videoDuration ?? 5, _videoAudio: saved._videoAudio !== false });
  const { _model, _videoRatio, _videoResolution, _videoDuration, _videoAudio } = node;
  return { _model, _videoRatio, _videoResolution, _videoDuration, _videoAudio, videoFile: "" };
}

function normalizeVideoNode(node) {
  if (!node || node.type !== "ai-video") return node;
  const catalog = videoCatalog();
  // 首次跨站用目标站默认参数，切回来恢复节点自己的选择。
  const previous = videoCatalogEntry(node._model);
  const site = activeVideoSite();
  if (!state.settings.videoMultiSite && previous && previous.apiType !== site) {
    const { _model, _videoRatio, _videoResolution, _videoDuration, _videoAudio } = node;
    node._videoBySite = { ...node._videoBySite, [previous.apiType]: { _model, _videoRatio, _videoResolution, _videoDuration, _videoAudio } };
    const { videoFile, ...params } = videoNodeDefaults(node._videoBySite[site]);
    Object.assign(node, params);
  }
  const visible = videoCatalogModels(node._model, state.settings.videoMultiSite);
  const entry = visible.find(model => model.id === node._model)
    || visible.find(model => model.id === state.settings.videoDefaults?._model)
    || visible.find(model => model.id === catalog.defaultModel)
    || visible[0]
    || catalog.models[0];
  if (node._model && node._model !== entry?.id && !videoCatalogEntry(node._model)) console.warn("[视频节点] 模型不可用，已回退默认模型", { model: node._model });
  node._model = entry?.id || catalog.defaultModel;
  if (entry) {
    if (!entry.resolutions.includes(node._videoResolution)) node._videoResolution = videoModelDefaults(entry)._videoResolution;
    if (entry.ratios.length && !entry.ratios.includes(node._videoRatio)) node._videoRatio = entry.ratios.includes("16:9") ? "16:9" : entry.ratios[0];
    const duration = Number(node._videoDuration);
    node._videoDuration = entry.durations.includes(duration) ? duration : entry.defaults?._videoDuration ?? entry.durations[0];
    // 分辨率档时长白名单（如 Hailuo 1080p 仅支持 6 秒）：非法组合自动钳回该档允许值
    const allowed = entry.durationLimitsByResolution?.[node._videoResolution];
    if (Array.isArray(allowed) && allowed.length && !allowed.includes(node._videoDuration)) {
      node._videoDuration = allowed.includes(entry.durations[0]) ? entry.durations[0] : allowed[0];
    }
    if (!entry.audio) node._videoAudio = false;
  }
  node._videoAudio = node._videoAudio !== false;
  node.videoFile = typeof node.videoFile === "string" ? node.videoFile : "";
  return node;
}

function videoFileUrl(fileName) {
  const encoded = encodeURIComponent(fileName || "");
  return desktop ? `https://canvasflow-videos.local/${encoded}` : `/download/videos/${encoded}`;
}

function videoUpstreamSummary(node) {
  const upstream = collectUpstreamForAI(node.id);
  const imageCount = (upstream.orderedRefs || []).length;
  const textCount = upstream.texts.filter(text => String(text || "").trim()).length;
  const entry = videoCatalogEntry(node._model);
  const maxImages = entry?.maxImages || VIDEO_TASK_MAX_IMAGES;
  const videoCount = collectVideoRefInputs(node.id).length;
  const maxVideos = entry?.maxVideos || 0;
  const parts = [`${textCount} 条文字`];
  if (entry?.imageMode === "start_end") {
    parts.push(["文生视频", "首帧", "首帧 + 尾帧"][imageCount] || "图片过多，请只保留首帧和尾帧");
  } else {
    parts.push(imageCount > maxImages ? `前 ${maxImages} 张参考图（共 ${imageCount} 张，超出部分不发送）` : `${imageCount} 张参考图`);
  }
  if (maxVideos > 0) parts.push(videoCount > maxVideos ? `前 ${maxVideos} 个参考视频（共 ${videoCount} 个，超出部分不发送）` : `${videoCount} 个参考视频`);
  return parts.join(" · ");
}

// 上游变化由事件驱动刷新(创建/连线/删除连线/入队),渲染时只读缓存,避免每次 render 递归收集
function refreshAiVideoPrompt(nodeId) {
  const node = findNode(nodeId);
  if (!node || node.type !== "ai-video") return;
  const upstream = collectUpstreamForAI(nodeId);
  node.prompt = upstream.texts.join("，");
  node._videoInputSummary = videoUpstreamSummary(node);
}

function videoCapabilitySummary(entry, resolution, durations) {
  if (!entry) return "";
  const first = entry.imageMode === "first_frame";
  const images = entry.maxImages || VIDEO_TASK_MAX_IMAGES;
  const seconds = durations.filter(n => n > 0).sort((a, b) => a - b);
  const range = seconds.length > 2 && seconds.at(-1) - seconds[0] === seconds.length - 1
    ? `${seconds[0]}–${seconds.at(-1)}` : seconds.join(" / ");
  const input = first ? "仅图生视频，需 1 张首帧图" : `文生 / 图生 · 最多 ${images} 张图`;
  const video = entry.maxVideos ? `参考视频 ≤${entry.maxVideos} 个` : "不支持参考视频";
  const time = [durations.includes(-1) && "智能", range && range + " 秒"].filter(Boolean).join(" / ");
  const audio = entry.audio ? "声音可开关" : entry.nativeAudio ? "自带音轨" : "无声音开关";
  const lines = [[input, video], [resolution.toUpperCase(), time, audio], [entry.tips]];
  const rows = lines.filter(parts => parts[0]).map(parts =>
    `<span>${parts.map(part => `<bdi>${escapeHtml(part)}</bdi>`).join(" · ")}</span>`);
  return `<div class="ai-model-pricing video-capabilities"><strong>模型能力</strong>${rows.join("")}</div>`;
}

function videoNodeControls(node) {
  normalizeVideoNode(node);
  const entry = videoCatalogEntry(node._model);
  // 模型能力紧随下拉框，计费说明留在参数区下方。
  const models = videoCatalogModels(node._model, state.settings.videoMultiSite).map(model => ({
    ...model, label: model.priceTag ? `${model.label} · ${model.priceTag}` : model.label,
  }));
  const modelOptions = state.settings.videoMultiSite ? groupedModelOptions(models, node._model)
    : selectOptions(models.map(m => [m.id, m.label]), node._model);
  const resolutions = (entry?.resolutions || []).map(value => [value, value === "4k" ? "4K" : value.toUpperCase()]);
  const ratios = (entry?.ratios || []).map(value => [value, value === "adaptive" ? "自适应" : value]);
  // 时长下拉按当前分辨率的白名单过滤（如 Hailuo 1080p 仅 6 秒）
  const durationAllowed = entry?.durationLimitsByResolution?.[node._videoResolution];
  const durationPool = Array.isArray(durationAllowed) && durationAllowed.length
    ? (entry?.durations || []).filter(value => durationAllowed.includes(value))
    : (entry?.durations || [5]);
  const durations = durationPool.map(value => [String(value), value === -1 ? "智能" : `${value} 秒`]);
  const siteName = entry?.apiType === "apimart" ? "APIMart" : "AGToken";
  return `<div class="ai-node-settings video-node-settings">
    <label class="ai-model-field"><span>模型</span><select data-role="video-model">${modelOptions}</select></label>
    ${videoCapabilitySummary(entry, node._videoResolution, durationPool)}
    <label><span>分辨率</span><select data-role="video-resolution">${selectOptions(resolutions, node._videoResolution)}</select></label>
    ${ratios.length ? `<label><span>${entry.imageMode === "start_end" ? "文生比例" : "比例"}</span><select data-role="video-ratio">${selectOptions(ratios, node._videoRatio)}</select></label>` : ""}
    <label><span>时长</span><select data-role="video-duration">${selectOptions(durations, String(node._videoDuration))}</select></label>
    ${entry?.audio ? `<label class="video-audio-field"><span>声音</span><input type="checkbox" data-role="video-audio" ${node._videoAudio ? "checked" : ""}></label>` : ""}
    ${entry?.note ? `<div class="ai-model-pricing"><span>${escapeHtml(entry.note)}</span></div>` : ""}
    ${entry?.pricingUrl ? `<div class="ai-model-pricing"><a href="${escapeHtml(entry.pricingUrl)}" target="_blank" rel="noopener noreferrer" title="在${siteName}查看对应模型及价格">${siteName} · 查看模型价格 ↗</a></div>` : ""}
  </div>`;
}

function videoNodeBody(node) {
  normalizeVideoNode(node);
  // 紧凑形态（2026-11-24 用户要求"不内置预览，生成结果直接放外面"）：结果生成为独立 video-result 卡片节点。
  // 旧存档兼容：带 videoFile 的旧节点标 _legacyVideo（存档加载时置入），仍显示内嵌小播放条，行为不变。
  const summary = `<div class="video-node-summary">${escapeHtml(node._videoInputSummary || "0 条文字 · 0 张参考图")}</div>`;
  const progress = node._aiProgress ? aiNodeProgressMarkup(node) : "";
  if (node._legacyVideo && node.videoFile) {
    return `${summary}<div class="video-preview video-preview-legacy"><video controls preload="metadata" src="${escapeHtml(videoFileUrl(node.videoFile))}" draggable="false"></video></div>
      <div class="node-hover-controls"><div class="ai-actions"><button data-role="ai-video-generate" class="ai-generate-btn">重新生成</button><button data-role="video-clear">清除</button></div>${videoNodeControls(node)}</div>${progress}`;
  }
  const status = node.generating
    ? `<div class="video-node-status"><span class="ai-spinner" aria-hidden="true"></span>视频生成中（约 2-10 分钟）…</div>`
    : node._pendingVideoUrl
      ? `<div class="video-node-status is-warning">视频已生成，下载失败 <button type="button" class="ai-redownload-btn" data-role="video-redownload" title="点击重新下载成片（结果链接约24小时内有效）">重新下载</button></div>`
      : `<div class="video-node-status is-muted">完成后生成独立视频卡片</div>`;
  const actionLabel = node.videoFile || node._pendingVideoUrl ? "重新生成" : "生成";
  return `${summary}${status}
    <div class="node-hover-controls"><div class="ai-actions"><button data-role="ai-video-generate" class="ai-generate-btn" ${node.generating ? "disabled" : ""}>${actionLabel}</button></div>${videoNodeControls(node)}</div>${progress}`;
}

// ---------- 视频引用节点（video-ref）：本地视频文件引用，不复制文件进项目数据 ----------

function normalizeVideoRefNode(node) {
  if (!node || node.type !== "video-ref") return node;
  node.videoPath = typeof node.videoPath === "string" ? node.videoPath : "";
  node.videoUrl = typeof node.videoUrl === "string" ? node.videoUrl : "";
  node.videoUrlExpiresAt = Number(node.videoUrlExpiresAt) || 0;
  node.videoBytes = Number(node.videoBytes) || 0;
  node.fileName = typeof node.fileName === "string" ? node.fileName : "";
  node._videoRefUploading = node._videoRefUploading === true;
  return node;
}

function videoRefExtensionOk(fileName) {
  return /\.(mp4|mov|webm)$/i.test(String(fileName || ""));
}

function videoRefExpired(node) {
  // 留 10 分钟余量：发送耗时可能较长，临界 URL 直接重传更稳妥
  return !node.videoUrl || !node.videoUrlExpiresAt || Date.now() + VIDEO_REF_EXPIRY_MARGIN_MS >= node.videoUrlExpiresAt;
}

function formatVideoRefBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
  if (value >= 1024) return `${Math.round(value / 1024)} KB`;
  return `${value} B`;
}

// 确保引用可用：url 未过期直接用；否则有 path 走服务端读盘上传（桌面/服务器模式都能读本地路径）。
// 既无 url 又无 path（浏览器拖入后 URL 过期）只能提示重新选择文件。
async function ensureVideoRefUrl(node) {
  normalizeVideoRefNode(node);
  if (!videoRefExpired(node)) return node.videoUrl;
  if (!node.videoPath && !node._pendingVideoBase64) {
    throw new Error(`视频「${node.fileName || "未命名"}」的上传链接已过期，请在节点上重新选择文件`);
  }
  const url = await uploadVideoRef(node);
  return url;
}

// 视频引用内容变化后，下游 AI 视频节点的输入摘要需要联动刷新
function refreshDownstreamVideoPrompts(nodeId) {
  for (const edge of state.edges) {
    if (edge.from.node !== nodeId) continue;
    if (findNode(edge.to.node)?.type === "ai-video") refreshAiVideoPrompt(edge.to.node);
  }
}

// 上传一条引用到 apimart 换公网 URL（3 天档）：有 path 走服务端读盘，否则用暂存的 base64。
// 文件字节只在上传瞬间经过内存，不写入存档、不复制到数据目录。
async function uploadVideoRef(node) {
  normalizeVideoRefNode(node);
  if (!videoRefExtensionOk(node.fileName)) throw new Error("参考视频仅支持 MP4 / MOV / WebM 文件");
  if (node.videoBytes > VIDEO_REF_MAX_BYTES) throw new Error(`视频文件超过 apimart 上传上限（${formatVideoRefBytes(node.videoBytes)} > 50MB）`);
  const durationError = videoRefDurationBlockError(node);
  if (durationError) throw new Error(durationError); // 时长越界不烧上传额度，本地直接拒绝
  node._videoRefUploading = true;
  renderNodes();
  try {
    const body = {};
    if (node.videoPath) body.filePath = node.videoPath;
    else if (node._pendingVideoBase64) body.base64 = node._pendingVideoBase64;
    else throw new Error("没有可上传的视频源（既无本地路径也无暂存内容），请重新选择文件");
    body.fileName = node.fileName || "reference.mp4";
    const resp = await apiFetch("/api/apimart/video-upload", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.url) {
      const reason = data.error || `上传失败（HTTP ${resp.status}）`;
      if (resp.status === 401 || resp.status === 402) {
        throw new Error(`${reason}。参考视频需经 APIMart 上传通道换取公网链接（需 APIMart API Key 且账户余额 >0），AGToken Seedance 模型的参考视频也走此通道`);
      }
      throw new Error(reason);
    }
    node.videoUrl = data.url;
    node.videoUrlExpiresAt = Number(data.expiresAt) || 0;
    node.videoBytes = Number(data.bytes) || node.videoBytes;
    return node.videoUrl;
  } finally {
    node._videoRefUploading = false;
    markDirty();
    renderNodes();
  }
}

// 从拖拽的 File 建立引用：能拿原路径（mac Electron）只存路径，否则读内容暂存 base64 并立即上传
async function adoptVideoRefFile(node, file) {
  normalizeVideoRefNode(node);
  const localPath = typeof file.path === "string" && file.path ? file.path : "";
  node.fileName = file.name || `reference.${videoRefExtensionOk(file.name) ? "mp4" : "bin"}`;
  node.videoBytes = Number(file.size) || 0;
  if (!videoRefExtensionOk(node.fileName)) throw new Error("参考视频仅支持 MP4 / MOV / WebM 文件");
  if (node.videoBytes > VIDEO_REF_MAX_BYTES) throw new Error(`视频文件超过上传上限 50MB（当前 ${formatVideoRefBytes(node.videoBytes)}），请先压缩`);
  // 拖入的字节在内存里：先读时长元数据，越界直接拒绝（上游 Seedance 要求约 2–15 秒）
  const objectUrl = URL.createObjectURL(file);
  try {
    const meta = await readVideoMetadata(objectUrl);
    node.videoDuration = Number(meta?.duration) || 0;
    node.videoWidth = Number(meta?.width) || 0;
    node.videoHeight = Number(meta?.height) || 0;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
  const durationError = videoRefDurationBlockError(node);
  if (durationError) throw new Error(durationError);
  node.videoUrl = "";
  node.videoUrlExpiresAt = 0;
  if (localPath) {
    node.videoPath = localPath;
    // 有路径不急于上传：发送时按路径读盘上传，文件保持原地不动
    delete node._pendingVideoBase64;
    refreshDownstreamVideoPrompts(node.id);
    return;
  }
  node.videoPath = "";
  const dataUrl = await fileToDataUrl(file);
  // dataURL 剥掉前缀只留纯 base64（服务端按 base64 解码）
  node._pendingVideoBase64 = String(dataUrl || "").replace(/^data:[^;,]*;base64,/, "");
  try {
    await uploadVideoRef(node);
    refreshDownstreamVideoPrompts(node.id);
  } finally {
    // 上传成功/失败都不保留字节暂存：成功后 URL 有效，失败时重新拖拽即可
    delete node._pendingVideoBase64;
  }
}

function videoRefStatusBadge(node) {
  normalizeVideoRefNode(node);
  if (node._videoRefUploading) return `<span class="video-ref-badge is-uploading">上传中…</span>`;
  if (node._videoRefTrimming) return `<span class="video-ref-badge is-uploading">裁剪中…</span>`;
  const durationIssue = videoRefDurationIssue(node);
  if (durationIssue) return `<span class="video-ref-badge is-error">${durationIssue}</span>`;
  if (node.videoUrl && !videoRefExpired(node)) {
    const days = Math.max(1, Math.ceil((node.videoUrlExpiresAt - Date.now()) / 86400000));
    return `<span class="video-ref-badge is-ready">已上传 · 约 ${days} 天内有效</span>`;
  }
  if (node.videoPath) return `<span class="video-ref-badge is-path">引用原路径 · 发送时上传</span>`;
  return `<span class="video-ref-badge is-empty">未选择视频</span>`;
}

// 本地预览：桌面壳按查询参数里的完整路径流式读文件（带 Range 支持拖进度），重启后依然可用。
// 仅 Windows 桌面 WebView2 提供该服务；浏览器/服务器/mac 桌面返回空串走占位文案（拖入即上传的链路不受影响）。
function refVideoPreviewSrc(node) {
  if (!node?.videoPath) return "";
  if (!desktop?.apiRequest || !/Windows NT/.test(navigator.userAgent)) return "";
  return `https://canvasflow-refvideos.local/video?p=${encodeURIComponent(node.videoPath)}`;
}

const VIDEO_REF_DURATION_MIN = 1.8; // 上游 Seedance 参考视频时长边界（apimart 文档：1.8s < 时长 < 15.2s）
const VIDEO_REF_DURATION_MAX = 15.2;

function readVideoMetadata(src) {
  return new Promise(resolve => {
    if (!src) return resolve(null);
    const video = document.createElement("video");
    video.preload = "metadata"; video.muted = true;
    const timer = setTimeout(() => resolve(null), 6000);
    video.onloadedmetadata = () => { clearTimeout(timer); resolve({ duration: video.duration, width: video.videoWidth, height: video.videoHeight }); };
    video.onerror = () => { clearTimeout(timer); resolve(null); };
    video.src = src;
  });
}

// 时长越界文案；时长未知（读不到元数据）返回空串，交给上游校验透传原话
function videoRefDurationIssue(node) {
  const duration = Number(node?.videoDuration) || 0;
  if (!duration) return "";
  if (duration < VIDEO_REF_DURATION_MIN || duration > VIDEO_REF_DURATION_MAX) {
    return `时长 ${duration.toFixed(1)} 秒超出上游限制（约 2–15 秒）`;
  }
  return "";
}

function videoRefDurationBlockError(node) {
  const issue = videoRefDurationIssue(node);
  return issue ? `参考视频「${node?.fileName || "未命名"}」${issue}，请先剪辑后再使用` : "";
}

function formatVideoRefSeconds(seconds) {
  const value = Number(seconds) || 0;
  return `${value.toFixed(1).replace(/\.0$/, "")} 秒`;
}

// 本地裁剪：hidden video 从起点播放指定时长，captureStream + MediaRecorder 实时录制为 webm 片段。
// 原文件不动；片段临时进内存 → base64 上传换公网链接（静音录制，参考视频以画面为准）。
async function trimVideoRefToClip(src, startSec, durationSec, { onProgress, signal } = {}) {
  if (!src) throw new Error("没有可裁剪的视频源");
  if (typeof MediaRecorder === "undefined" || !HTMLMediaElement.prototype.captureStream) {
    throw new Error("当前环境不支持视频裁剪（缺少 MediaRecorder）");
  }
  const video = document.createElement("video");
  video.src = src;
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  await new Promise((resolve, reject) => {
    video.onloadedmetadata = () => resolve();
    video.onerror = () => reject(new Error("无法读取视频（格式或路径不可用）"));
  });
  if (signal?.aborted) throw new Error("aborted");
  const total = Number(video.duration) || 0;
  const start = Math.max(0, Math.min(startSec, Math.max(0, total - 0.2)));
  await new Promise(resolve => { video.onseeked = resolve; video.currentTime = start; });
  const stream = video.captureStream();
  const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9") ? "video/webm;codecs=vp9"
    : MediaRecorder.isTypeSupported("video/webm;codecs=vp8") ? "video/webm;codecs=vp8" : "video/webm";
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 6_000_000 });
  const chunks = [];
  recorder.ondataavailable = event => { if (event.data?.size) chunks.push(event.data); };
  const stopped = new Promise(resolve => { recorder.onstop = resolve; });
  recorder.start(250);
  try {
    await video.play();
  } catch { /* 播放被拦截时录制继续（画面可能静止），不因此中断 */ }
  const startedAt = performance.now();
  try {
    while (true) {
      if (signal?.aborted) throw new Error("aborted");
      const elapsed = (performance.now() - startedAt) / 1000;
      onProgress?.(Math.min(99, Math.round(elapsed / durationSec * 100)));
      if (elapsed >= durationSec || video.ended) break;
      await new Promise(resolve => setTimeout(resolve, 150));
    }
  } finally {
    video.pause();
    recorder.stop();
    await stopped;
    stream.getTracks().forEach(track => track.stop());
  }
  const blob = new Blob(chunks, { type: "video/webm" });
  if (!blob.size) throw new Error("裁剪结果为空，请重试");
  return { blob, mimeType };
}

// 裁剪对话框：播放器上选起点、输入时长（2–15 秒），确认后本地录制并上传换链接。
// 返回 true 表示节点已更新为裁剪片段。
async function openVideoRefTrimDialog(nodeId) {
  const node = findNode(nodeId);
  if (!node || node.type !== "video-ref" || node._videoRefTrimming) return false;
  const previewSrc = (node.videoUrl && !videoRefExpired(node)) ? node.videoUrl : refVideoPreviewSrc(node);
  if (!previewSrc) { toast("没有可裁剪的视频：先选择本地文件或上传"); return false; }
  const originalDuration = Number(node.videoDuration) || 0;
  const abort = { aborted: false };
  const dialog = document.createElement("dialog");
  dialog.className = "video-trim-dialog";
  dialog.setAttribute("aria-label", "裁剪参考视频片段");
  dialog.innerHTML = `
    <h2>裁剪参考视频片段</h2>
    <p class="video-trim-sub">在播放器里拖到想要的位置，点「设为起点」，再指定片段时长（2–15 秒）。裁剪在本机完成，原文件不会被改动。</p>
    <div class="video-trim-player"><video src="${escapeHtml(previewSrc)}" controls preload="metadata" playsinline></video></div>
    <div class="video-trim-row">
      <span>起点 <strong data-trim-start>0.0 秒</strong></span>
      <button type="button" data-trim-set>设为起点</button>
      <label>片段时长 <input data-trim-duration type="number" min="2" max="15" step="0.5" value="5"> 秒</label>
      <span data-trim-hint class="video-trim-hint"></span>
    </div>
    <div class="video-trim-progress"><div class="video-trim-progress-fill" data-trim-fill></div></div>
    <div class="video-trim-actions">
      <button type="button" data-trim-cancel>取消</button>
      <button type="button" class="video-card-primary" data-trim-confirm>开始裁剪</button>
    </div>`;
  showTemporaryDialog(dialog);
  const video = dialog.querySelector("video");
  const startLabel = dialog.querySelector("[data-trim-start]");
  const durationInput = dialog.querySelector("[data-trim-duration]");
  const hint = dialog.querySelector("[data-trim-hint]");
  const fill = dialog.querySelector("[data-trim-fill]");
  let startSec = 0;
  const syncHint = () => {
    const duration = Number(durationInput.value) || 0;
    if (duration < 2 || duration > 15) { hint.textContent = "时长需在 2–15 秒"; return; }
    hint.textContent = `将裁出 ${startSec.toFixed(1)}s – ${(startSec + duration).toFixed(1)}s`;
  };
  video.addEventListener("timeupdate", () => { if (!video.paused) { startLabel.textContent = `${video.currentTime.toFixed(1)} 秒`; } });
  dialog.querySelector("[data-trim-set]").onclick = () => {
    startSec = Math.max(0, video.currentTime);
    startLabel.textContent = `${startSec.toFixed(1)} 秒`;
    syncHint();
  };
  durationInput.oninput = syncHint;
  syncHint();
  const close = () => dialog.close();
  dialog.querySelector("[data-trim-cancel]").onclick = () => { abort.aborted = true; close(); };
  dialog.oncancel = () => { abort.aborted = true; };
  const confirmButton = dialog.querySelector("[data-trim-confirm]");
  confirmButton.onclick = async () => {
    const duration = Number(durationInput.value) || 0;
    if (duration < 2 || duration > 15) { toast("片段时长需在 2–15 秒"); return; }
    if (originalDuration && startSec + duration > originalDuration + 0.3) { toast("起点加时长超出了视频总长，请调整起点或时长"); return; }
    confirmButton.disabled = true;
    durationInput.disabled = true;
    node._videoRefTrimming = true;
    renderNodes();
    try {
      fill.style.width = "4%";
      const { blob } = await trimVideoRefToClip(previewSrc, startSec, duration, {
        signal: abort,
        onProgress: percent => { fill.style.width = `${Math.max(4, percent)}%`; },
      });
      const baseName = String(node.fileName || "reference").replace(/\.[^.]+$/, "") || "reference";
      const dataUrl = await fileToDataUrl(blob).catch(() => { throw new Error("片段读取失败"); });
      node.fileName = `${baseName}_裁剪${Math.round(duration)}s.webm`;
      node.videoBytes = blob.size;
      node.videoPath = "";
      node._videoRefTrimmedFrom = originalDuration || 0;
      node.videoDuration = duration;
      node._pendingVideoBase64 = String(dataUrl).replace(/^data:[^;,]*;base64,/, "");
      try {
        await uploadVideoRef(node);
        toast(`已裁剪 ${formatVideoRefSeconds(duration)} 并上传为参考链接`);
      } finally {
        delete node._pendingVideoBase64;
      }
    } catch (error) {
      if (error?.message !== "aborted") {
        console.error("[视频引用] 裁剪失败", error);
        toast(`裁剪失败：${error.message || "录制出错"}`);
      }
      return; // 失败/取消：节点保持原引用，对话框已由取消分支关闭；确认失败时手动关
    } finally {
      node._videoRefTrimming = false;
      renderNodes();
    }
    close();
    commitCanvasEdit();
  };
  return true;
}

// 视频卡片公共片段（参考视频 / 生成视频同款视觉）：大预览区 + 图标信息行 + 按钮行
const VIDEO_CARD_FILM_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16v16H4zM4 9h16M4 15h16M9 4v16M15 4v16" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>`;
const VIDEO_CARD_PLAY_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg>`;

function videoCardPreviewMarkup({ videoSrc, emptyText, posterBusy }) {
  if (videoSrc) {
    return `<div class="video-card-preview"><video src="${escapeHtml(videoSrc)}" controls preload="metadata" playsinline draggable="false"></video></div>`;
  }
  if (posterBusy) {
    return `<div class="video-card-preview is-empty"><span class="video-card-icon">${VIDEO_CARD_FILM_SVG}</span><span class="video-card-empty-text">上传中，获取公网链接…</span></div>`;
  }
  return `<div class="video-card-preview is-empty"><span class="video-card-icon">${VIDEO_CARD_FILM_SVG}</span><span class="video-card-empty-text">${escapeHtml(emptyText)}</span></div>`;
}

function videoCardInfoMarkup({ name, title, meta, badge }) {
  return `<div class="video-card-info">
    <span class="video-card-chip" aria-hidden="true">${VIDEO_CARD_PLAY_SVG}</span>
    <span class="video-card-text">
      <strong class="video-card-name" title="${escapeHtml(title || name)}">${escapeHtml(name)}</strong>
      <span class="video-card-meta">${escapeHtml(meta || "")}${badge || ""}</span>
    </span>
  </div>`;
}

function videoRefNodeBody(node) {
  normalizeVideoRefNode(node);
  const name = node.fileName || "尚未选择视频";
  const playable = node.videoUrl && !videoRefExpired(node);
  const previewSrc = playable ? node.videoUrl : refVideoPreviewSrc(node);
  const badge = videoRefStatusBadge(node);
  const metaParts = [
    node.videoBytes ? formatVideoRefBytes(node.videoBytes) : "",
    node.videoDuration ? formatVideoRefSeconds(node.videoDuration) : "",
  ].filter(Boolean);
  return `<div class="video-card-body">
    ${videoCardPreviewMarkup({ videoSrc: previewSrc, emptyText: node.videoPath ? "本地文件已就绪，发送时自动上传" : "拖入视频文件，或点下方选择视频", posterBusy: node._videoRefUploading })}
    ${videoCardInfoMarkup({ name, title: node.videoPath || name, meta: metaParts.join(" · "), badge })}
    <div class="video-card-actions">
      <button type="button" class="video-card-primary" data-role="video-ref-choose" title="选择本地视频文件（MP4/MOV/WebM，≤50MB）">${node.videoPath || node.videoUrl ? "更换视频" : "选择视频"}</button>
      ${previewSrc ? `<button type="button" class="video-card-subtle" data-role="video-ref-trim" title="从这段视频里裁出 2–15 秒作为参考片段（本地完成，不改动原文件）">裁剪片段</button>` : ""}
    </div>
    <div class="video-card-hint">发送时经 APIMart 通道上传换取公网链接（3 天内有效），文件不会被复制</div>
  </div>`;
}

function videoResultNodeBody(node) {
  node.videoFile = typeof node.videoFile === "string" ? node.videoFile : "";
  const name = node.fileName || node.videoFile || "生成视频";
  const src = node.videoFile ? videoFileUrl(node.videoFile) : "";
  return `<div class="video-card-body">
    ${videoCardPreviewMarkup({ videoSrc: src, emptyText: "视频文件缺失" })}
    ${videoCardInfoMarkup({ name, title: node.outputPath || name, meta: "AI 视频生成结果" })}
    <div class="video-card-actions">
      <button type="button" class="video-card-subtle" data-role="video-result-folder" title="打开视频所在文件夹">打开文件夹</button>
      <button type="button" class="video-card-subtle" data-role="video-result-clear" title="从画布移除该结果卡片（不影响已下载的视频文件）">移除</button>
    </div>
  </div>`;
}

// 选择文件入口：桌面版走壳的 chooseVideoFile 对话框（拿到绝对路径，文件原地不动），
// 浏览器/WebView2 拿不到路径，读内容立即上传换 URL（字节只在内存）。
async function chooseVideoRefFile(nodeId) {
  const node = findNode(nodeId);
  if (!node || node.type !== "video-ref") return;
  if (desktop?.chooseVideoFile) {
    let result;
    try {
      result = await desktop.chooseVideoFile();
    } catch (error) {
      toast(`选择视频失败：${error.message || "系统文件选择器发生错误"}`);
      return;
    }
    if (!result || result.cancelled || !result.path) return;
    if (!videoRefExtensionOk(result.name || result.path)) return toast("参考视频仅支持 MP4 / MOV / WebM 文件");
    node.fileName = result.name || result.path.split(/[\\/]/).pop() || "reference.mp4";
    node.videoPath = result.path;
    node.videoBytes = Number(result.bytes) || 0;
    node.videoUrl = "";
    node.videoUrlExpiresAt = 0;
    delete node._pendingVideoBase64;
    if (node.videoBytes > VIDEO_REF_MAX_BYTES) toast(`注意：文件 ${formatVideoRefBytes(node.videoBytes)} 超过上传上限 50MB，生成前需先压缩`);
    // 读时长元数据做前置校验（读不到则交由上游校验）；本地预览由 refVideoPreviewSrc 按路径直接派生
    readVideoMetadata(refVideoPreviewSrc(node)).then(meta => {
      if (!meta || !findNode(node.id)) return;
      node.videoDuration = Number(meta.duration) || 0;
      node.videoWidth = Number(meta.width) || 0;
      node.videoHeight = Number(meta.height) || 0;
      const issue = videoRefDurationIssue(node);
      if (issue) toast(`注意：${issue}，生成时会被拒绝，请先剪辑`);
      renderNodes();
    });
    refreshDownstreamVideoPrompts(node.id);
    commitCanvasEdit();
    return;
  }
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".mp4,.mov,.webm,video/mp4,video/quicktime,video/webm";
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      await adoptVideoRefFile(node, file);
      commitCanvasEdit();
      toast(node.videoUrl ? "视频已上传为参考链接（约 3 天内有效）" : "已引用本地视频");
    } catch (error) {
      console.error("[视频引用] 文件读取/上传失败", error);
      toast(`参考视频失败：${error.message || "文件无法读取"}`);
      render();
    }
  };
  input.click();
}

async function manualUploadVideoRef(nodeId) {
  const node = findNode(nodeId);
  if (!node || node.type !== "video-ref" || node._videoRefUploading) return;
  const durationError = videoRefDurationBlockError(node);
  if (durationError) { toast(durationError); return; }
  try {
    await uploadVideoRef(node);
    commitCanvasEdit();
    toast("参考视频已上传（约 3 天内有效，免费额度内免费）");
  } catch (error) {
    console.error("[视频引用] 上传失败", error);
    toast(`上传失败：${error.message || "请稍后重试"}`);
    render();
  }
}

function addAiVideoNode(x, y, sourceIds) {
  const node = addNode("ai-video", x, y, false, { width: VIDEO_NODE_WIDTH });
  normalizeVideoNode(node);
  connectNodeSources(node, sourceIds?.slice(0, VIDEO_TASK_MAX_IMAGES + 4));
  state.selected = new Set([node.id]);
  refreshAiVideoPrompt(node.id);
  commitCanvasEdit();
  toast("已创建 AI 视频节点");
  return node;
}

function addVideoRefNode(x, y, sourceId = null) {
  const node = addNode("video-ref", x, y, false, { width: VIDEO_REF_NODE_WIDTH });
  normalizeVideoRefNode(node);
  connectNodeSources(node, sourceId ? [sourceId] : []);
  state.selected = new Set([node.id]);
  commitCanvasEdit();
  return node;
}

function changeVideoNode(node, role, ev) {
  if (role === "video-model" || role === "video-resolution") {
    if (role === "video-model" && node._model !== ev.target.value) Object.assign(node, videoModelDefaults(videoCatalogEntry(ev.target.value)));
    node[role === "video-model" ? "_model" : "_videoResolution"] = ev.target.value;
    normalizeVideoNode(node);
    if (role === "video-model") refreshAiVideoPrompt(node.id);
    commitCanvasEdit();
  } else if (role === "video-duration") {
    node._videoDuration = Number(ev.target.value) || 5;
    normalizeVideoNode(node);
    pushHistory();
  } else if (role === "video-audio") {
    node._videoAudio = ev.target.checked;
    pushHistory();
  }
}
