// agtoken 同步接口的返回结果暂存表：submitGeneration 返回伪任务号，pollTask 取走后即删
const agtokenSyncResults = new Map();
let agtokenSyncSeq = 0;

async function parseAgtokenImageResponse(resp) {
  const raw = await resp.text();
  let data;
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    if (resp.status === 524 || /error\s*code\s*:\s*524/i.test(raw)) {
      throw new Error("AGToken 生成超时（HTTP 524）：上游可能仍已生成，但画布未收到结果。请先到 AGToken 检查；若已生成，请下载图片后拖回画布，确认未生成再重试，避免重复扣费");
    }
    const detail = raw.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 240);
    throw new Error(`AGToken 返回了非 JSON 响应（HTTP ${resp.status || "未知"}）${detail ? `：${detail}` : ""}`);
  }
  const apiMessage = typeof data?.error === "string" ? data.error : data?.error?.message;
  if (!resp.ok || data?.error) {
    if (resp.status === 524) {
      throw new Error("AGToken 生成超时（HTTP 524）：上游可能仍已生成，但画布未收到结果。请先到 AGToken 检查；若已生成，请下载图片后拖回画布，确认未生成再重试，避免重复扣费");
    }
    throw new Error(apiMessage || `AGToken 生成失败（HTTP ${resp.status || "未知"}）`);
  }
  return data;
}

// 官渠兜底（2026-11-12）：gpt-image-2 的派生渠道（如 gpt-image-2-2k）被网关下线/停用时，
// 上游返回 "No available channel for model ... under group default (distributor)"。
// 此时自动改用官方直连的 gpt-image-2官渠 重试一次，并把节点/任务参数切到官渠（首次弹窗，其后 toast）。
// 另有固定路由（2026-11-13，agtokenSubmitModelId）：gpt-image-2 的 2K 档不再走派生渠道，直接按官渠提交，节点模型保持所选。
const AGTOKEN_CHANNEL_FALLBACK_MODEL = "gpt-image-2官渠";
const AGTOKEN_CHANNEL_ERROR_RE = /no available channel/i;
let agtokenFallbackNoticeShown = false;

function agtokenChannelFallbackModelId(errorMessage, modelId) {
  return modelId === "gpt-image-2" && AGTOKEN_CHANNEL_ERROR_RE.test(String(errorMessage || ""))
    ? AGTOKEN_CHANNEL_FALLBACK_MODEL
    : "";
}

// 2K 固定路由（2026-11-13）：网关把 gpt-image-2+2K 映射到派生渠道 gpt-image-2-2k，该渠道长期无可用渠道，
// 2K 请求直接改用官方直连的 gpt-image-2官渠 提交；1K 等其他档位与其他模型原样返回（渠道报错兜底仍由 fallback 负责）
function agtokenSubmitModelId(modelId, resolution) {
  return modelId === "gpt-image-2" && String(resolution || "").trim().toLowerCase() === "2k"
    ? AGTOKEN_CHANNEL_FALLBACK_MODEL
    : modelId;
}

function applyAgtokenChannelFallback(target, fromModel) {
  target._agtokenFallbackFrom = fromModel;
  target._model = AGTOKEN_CHANNEL_FALLBACK_MODEL;
  if (target.id) renderNodes(); // 真实节点：模型下拉立即显示官渠（任务参数快照没有 id，由 runQueuedAiTask 镜像）
}

function notifyAgtokenChannelFallback(fromModel) {
  const message = `${fromModel} 上游渠道暂时不可用（No available channel），已自动改用 ${AGTOKEN_CHANNEL_FALLBACK_MODEL}（官方直连满血版，约 ¥0.15/张，各分辨率同价）重试本次生成。如需换回，请在节点模型下拉重新选择 GPT Image 2。`;
  if (agtokenFallbackNoticeShown) {
    toast(message);
    return;
  }
  agtokenFallbackNoticeShown = true;
  void showCanvasDialog({ title: "已自动切换官渠模型", message, confirmText: "知道了" });
}

async function submitAgtokenGeneration(prompt, imageUrls, node) {
  const apiType = node._apiType || activeApiType();
  const endpoint = imageUrls.length ? "/api/agtoken/edits" : "/api/agtoken/generate";
  const materializedImages = imageUrls.length ? await Promise.all(imageUrls.map(materializeReferenceImage)) : [];
  const submitOnce = async modelId => {
    const modelEntry = modelCatalogEntry(modelId, apiType);
    const payload = {
      model: modelId,
      prompt: prompt || "generate an image",
      n: modelEntry?.quality && isImage25ExtModel(modelId) ? Math.max(1, Math.min(4, Number(node._count) || 1)) : 1,
      size: String(node._resolution || "1k").toLowerCase(),
      response_format: "url",
    };
    if (modelEntry?.userAdded && node._outputPixels !== 1600) delete payload.size;
    if (node._size && node._size !== "auto") payload.aspect_ratio = node._size;
    if (modelEntry?.quality && node._quality) payload.quality = node._quality;
    if (materializedImages.length) payload.images = materializedImages;
    const resp = await apiFetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CanvasFlow-Api-Key": activeApiKey(apiType) || "" },
      body: JSON.stringify(desktop ? payload : { ...payload, _apiKey: activeApiKey(apiType) }),
    });
    return parseAgtokenImageResponse(resp);
  };
  const originalModel = node._model;
  const routedModel = agtokenSubmitModelId(originalModel, node._resolution);
  if (routedModel !== originalModel) node._agtokenRoutedModel = routedModel;
  let data;
  try {
    data = await submitOnce(routedModel);
  } catch (error) {
    const fallbackModel = agtokenChannelFallbackModelId(error?.message, routedModel);
    if (!fallbackModel) throw error;
    applyAgtokenChannelFallback(node, originalModel);
    notifyAgtokenChannelFallback(originalModel);
    console.warn("[AGToken] 上游渠道不可用，自动切换官渠模型重试", { from: routedModel, to: fallbackModel, message: error?.message });
    data = await submitOnce(fallbackModel);
  }
  const urls = (Array.isArray(data.data) ? data.data : [])
    .map(item => {
      if (item?.url) return item.url;
      if (item?.b64_json) return item.b64_json.startsWith("data:") ? item.b64_json : `data:image/png;base64,${item.b64_json}`;
      return "";
    })
    .filter(Boolean);
  if (!urls.length) throw new Error("agtoken 生成完成但无图片结果");
  const token = `agtoken-sync-${++agtokenSyncSeq}`;
  agtokenSyncResults.set(token, urls);
  return token;
}

function agtokenVideoPayload({ settings, entry, prompt, duration, images, videoUrls, task }) {
  if (entry.wanInput) {
    return {
      model: settings._model,
      input: { prompt, ...(images.length ? { media: images.map(url => ({ type: "reference_image", url })) } : {}) },
      parameters: { resolution: settings._videoResolution.toUpperCase(), ratio: settings._videoRatio,
        duration, audio: true, watermark: false },
    };
  }
  if (videoUrls.length) {
    // agtoken Seedance 兼容接口（文档明确的参考视频通道）：多模态素材走 content[]，顶层平铺；
    // 图片按 reference_image、参考视频按 reference_video 入 content（URL 来自 apimart 上传通道，公网可抓）；
    // 模型名用 compatModel 全名（seedance2.5 目录 id 是别名，兼容接口只认官方全名）
    task.videoChannel = "agtoken-seedance";
    const content = [];
    if (prompt) content.push({ type: "text", text: prompt });
    for (const url of images) content.push({ type: "image_url", image_url: { url }, role: "reference_image" });
    for (const url of videoUrls) content.push({ type: "video_url", video_url: { url }, role: "reference_video" });
    return {
      model: entry.compatModel || settings._model,
      content,
      resolution: settings._videoResolution,
      ratio: settings._videoRatio || "16:9",
      duration,
      generate_audio: settings._videoAudio !== false,
      watermark: false,
    };
  }
  return {
    model: settings._model,
    prompt,
    images,
    duration,
    seconds: String(duration),
    metadata: {
      ratio: settings._videoRatio || "16:9",
      resolution: String(settings._videoResolution || "480p").toLowerCase(),
      generate_audio: settings._videoAudio !== false,
      watermark: false,
    },
  };
}
