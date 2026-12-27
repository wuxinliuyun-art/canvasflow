function aiProvider(site) {
  if (typeof site !== "string") return { models: "/api/chat-custom/models" };
  return site === "agtoken"
    ? { models: "/api/agtoken/models", image: submitAgtokenGeneration, video: agtokenVideoPayload }
    : { models: "/api/models", image: submitApimartGeneration, video: apimartVideoPayload };
}

function authorizeChat(payload, entry) {
  if (entry.apiType === "custom") {
    const customSite = chatCustomSiteById(entry.siteId);
    payload.__chatCustom = { baseUrl: String(customSite?.baseUrl || "").trim(), siteId: entry.siteId };
    payload._apiKey = chatCustomSiteKey(entry.siteId);
  } else if (!desktop) payload._apiKey = activeApiKey(entry.apiType);
}

function postChatCompletion(payload, signal) {
  return apiFetch("/api/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
}

async function readChatCompletion(resp, entry, optimize = false) {
  const data = await resp.json().catch(() => ({}));
  const apiError = typeof data.error === "string" ? data.error : data.error?.message;
  if (resp.status === 404 && (optimize || !data.error || apiError === "桌面接口不存在")) {
    if (desktop) throw new Error(optimize
      ? "当前桌面程序没有对话接口：请保存画布并关闭窗口，再重新构建启动桌面版"
      : "当前桌面程序没有对话接口：请保存画布并关闭窗口，再运行「启动CanvasFlow-NET.bat」重新构建启动");
    throw new Error(optimize
      ? "本机服务没有对话接口：请重启「启动CanvasFlow服务.bat」后再试"
      : "本机服务没有对话接口：请重启「启动CanvasFlow服务.bat」，再用新标签页打开画布");
  }
  if (!resp.ok || data.error) {
    const site = entry.apiType === "agtoken" ? "AGToken" : entry.apiType === "custom" ? "自定义接口" : "APIMart";
    const failure = optimize ? "优化请求失败" : `${site} 对话请求失败`;
    throw new Error(apiError || `${failure}（HTTP ${resp.status}）`);
  }
  // APIMart 可在 data 内包装标准 OpenAI 响应。
  const inner = Array.isArray(data?.data?.choices) ? data.data : data;
  const text = chatContentToText(inner?.choices?.[0]?.message?.content);
  if (!text) throw new Error(optimize ? "模型没有返回优化后的提示词" : "上游未返回文字内容");
  return text;
}

async function submitGeneration(prompt, imageUrls, node) {
  if (!prompt && !imageUrls.length) throw new Error("需要提示词或参考图");
  const apiType = node._apiType || activeApiType();
  normalizeAiNodeSettings(node, {}, apiType);
  return aiProvider(apiType).image(prompt, imageUrls, node, apiType);
}

async function queryGenerationTask(route, taskId, getKey, attempt, label, failure) {
  const log = `[${label}] ${taskId} 第 ${attempt + 1} 次`;
  try {
    const resp = await apiFetch(`${route}${encodeURIComponent(taskId)}`, {
      headers: { "X-CanvasFlow-Api-Key": getKey() || "" },
    });
    if ([429, 500, 502, 503, 504].includes(resp.status)) {
      console.warn(`${log}遇到临时状态 ${resp.status}，将继续重试`);
      return { retry: new Error(`查询服务暂时不可用（${resp.status}）`) };
    }
    if (!resp.ok) {
      const error = new Error(`${failure}（HTTP ${resp.status}）`);
      error.retryable = false;
      throw error;
    }
    return { data: await resp.json() };
  } catch (error) {
    console.warn(`${log}查询失败：${error.message || error}`);
    if (error.retryable === false) throw error;
    return { retry: error };
  }
}

async function pollTask(taskId, onProgress = null, returnAllImages = false, maxAttempts = 120) {
  if (typeof taskId === "string" && taskId.startsWith("agtoken-sync-")) {
    const urls = agtokenSyncResults.get(taskId);
    agtokenSyncResults.delete(taskId);
    if (!urls) throw new Error("同步生成结果已失效，请重新生成");
    if (onProgress) onProgress(100, "completed");
    if (!urls.length) throw new Error("任务完成但无图片结果");
    return returnAllImages ? urls : urls[0];
  }
  // 3 秒一轮、120 次 ≈ 6 分钟总超时（沿用原 1s×360 的超时预算，仅降低查询频率）
  let lastErr = null;
  for (let i = 0; i < maxAttempts; i++) {
    if (i > 0) await new Promise(r => setTimeout(r, 3000));
    const { data, retry } = await queryGenerationTask("/api/task/", taskId, () => state.settings.apiKey, i, "任务查询", "查询失败");
    if (retry) { lastErr = retry; continue; }
    lastErr = null;
    if (data.error) throw new Error(data.error.message || "查询失败");
    if (data.data) {
      if (data.data.status === "completed") {
        if (onProgress) onProgress(100, "completed");
        const images = data.data.result?.images;
        if (images && images.length) {
          const urls = images.flatMap(image => Array.isArray(image?.url) ? image.url : [image?.url]).filter(Boolean);
          if (urls.length) return returnAllImages ? urls : urls[0];
        }
        throw new Error("任务完成但无图片结果");
      }
      if (data.data.status === "failed") {
        throw new Error(data.data.error?.message || "生成失败");
      }
      const pct = data.data.progress || 0;
      if (onProgress) onProgress(pct || null, data.data.status || "processing");
      setProgress(15 + pct * 0.75, `AI生成中 ${pct}%`);
    }
  }
  throw new Error(lastErr ? `网络超时，任务 ${taskId} 已提交，可稍后重试` : "任务超时，请稍后重试");
}

async function requestSiteModelList(site) {
  const custom = typeof site !== "string";
  const route = aiProvider(site).models;
  const key = custom ? chatCustomSiteKey(site.id) : activeApiKey(site).trim();
  const resp = await apiFetch(route, custom ? {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ baseUrl: String(site.baseUrl || "").trim(), siteId: site.id, _apiKey: key }),
  } : { headers: key ? { "X-CanvasFlow-Api-Key": key } : {} });
  const data = await resp.json().catch(() => ({}));
  const error = typeof data?.error === "string" ? data.error : data?.error?.message;
  if (!resp.ok || error) throw new Error(error || ("HTTP " + resp.status));
  const list = [data, data?.data, data?.data?.data, data?.models, data?.data?.models].find(Array.isArray);
  if (!list?.length) throw new Error("上游未返回模型列表");
  return list.map(item => {
    if (typeof item === "string") return { id: item };
    return custom && item?.id ? { id: String(item.id) } : item;
  }).filter(item => typeof item?.id === "string" && item.id.trim());
}
