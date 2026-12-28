async function submitApimartGeneration(prompt, imageUrls, node, apiType) {
  const extVersion = image25ExtVersion(node._model);
  const payload = {
    model: extVersion ? "gpt-image-2.5-ext" : node._model,
    prompt: prompt || "generate an image",
    n: extVersion ? Math.max(1, Math.min(4, Number(node._count) || 1)) : 1,
    size: node._size,
    resolution: extVersion ? String(node._resolution || "1k").toUpperCase() : node._resolution,
  };
  // 未适配的站点模型不猜测尺寸、分辨率，交给站点使用默认值。
  if (node._resolution === "auto") {
    delete payload.size;
    delete payload.resolution;
  }
  if (extVersion) payload.version = extVersion;
  const banana3Ext = node._model === "gemini-nano-banana-3-ext";
  if (node._model === "gemini-nano-banana-3" || banana3Ext) {
    if (banana3Ext) {
      payload.aspect_ratio = payload.size;
      delete payload.size;
      payload.resolution = String(node._resolution || "1k").toUpperCase();
    }
    if (imageUrls.length > 14) throw new Error("Nano Banana 3 最多支持 14 张参考图");
    Object.assign(payload, banana3GenerationOptions(node, imageUrls.length > 0));
  }
  // quality 透传：官方/标准模型 + ext 版 flare/sunburst（目录声明 quality 的模型；同上游五档同价）
  if (node._model === "gpt-image-2-official" || isImage25StandardModel(node._model) || (extVersion && modelSupportsQuality(node._model, apiType))) {
    payload.quality = node._quality || "medium";
  }
  if (imageUrls.length) payload.image_urls = await Promise.all(imageUrls.map(materializeReferenceImage));

  if (node._model === "midjourney") {
    const entry = modelCatalogEntry(node._model, apiType);
    payload.version = entry.versions.includes(node._mjVersion) ? node._mjVersion : entry.versions[0];
    payload.speed = entry.speeds.includes(node._mjSpeed) ? node._mjSpeed : "relax";
    delete payload.model;
    delete payload.n;
    if (node._outputPixels !== 1600) delete payload.resolution;
  }

  // Node is still a temporary local backend during the first .NET migration stage.
  // Keep the key out of URLs and persisted project data; the backend receives it only in this request body.
  if (!desktop) payload._apiKey = state.settings.apiKey;

  const resp = await apiFetch(node._model === "midjourney" ? "/api/midjourney/generate" : "/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await resp.json();
  if (!resp.ok || data.error) throw new Error(data.error?.message || (resp.status === 404 ? "当前宿主不支持此模型，请更新并重启服务或桌面程序" : `提交失败（HTTP ${resp.status}）`));
  const taskId = data.data?.id || data.data?.[0]?.task_id;
  if (!taskId) throw new Error("未获取到任务ID");
  return taskId;
}

function apimartVideoPayload({ settings, entry, prompt, duration, images, videoUrls }) {
  const payload = { model: settings._model, prompt, duration };
  if (entry.imageMode === "first_frame") {
    if (!images.length) throw new Error("该模型为图生视频，需要至少一张参考图作为首帧");
    if (videoUrls.length) throw new Error("该模型不支持参考视频（参考视频与首尾帧互斥），请去掉参考视频节点或换用 Seedance 2.0 系");
    payload.first_frame_image = images[0];
  } else if (images.length) {
    payload.image_urls = images;
  }
  if (videoUrls.length) {
    // 顶层 video_urls[]（apimart seedance-2.0 系）：公网 URL，与首尾帧 image_with_roles 互斥
    payload.video_urls = videoUrls;
  }
  if (entry.resolutions?.length) payload.resolution = settings._videoResolution;
  if (entry.imageMode === "start_end") {
    if (!images.length) payload.aspect_ratio = settings._videoRatio;
  } else if (entry.ratios?.length && entry.imageMode !== "first_frame") {
    payload[entry.id.startsWith("MiniMax-H3") ? "aspect_ratio" : "size"] = settings._videoRatio;
  }
  // 仅 seedance 系有声音开关（generate_audio）；H3 系/wan3.0 自带音轨，不发字段用上游默认
  if (entry.audio) payload.generate_audio = settings._videoAudio !== false;
  return payload;
}
