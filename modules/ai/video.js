// ---------- AI 视频任务链路（队列复用 aiTaskQueue，kind = "video"） ----------

function videoGenerationSettings(node) {
  normalizeVideoNode(node);
  return { type: "ai-video", _model: node._model, _videoRatio: node._videoRatio, _videoResolution: node._videoResolution, _videoDuration: node._videoDuration, _videoAudio: node._videoAudio };
}

function videoResultFileName(task) {
  return `${generationFileStem(task, "vid", 1)}.mp4`;
}

function enqueueVideoNode(nodeId) {
  const node = findNode(nodeId);
  if (!node || node.type !== "ai-video" || node.disabled) return 0;
  if (taskQueueForNode(nodeId).some(task => !queueTaskIsSettled(task))) {
    toast("该视频节点已有等待或运行中的任务");
    return 0;
  }
  const generationSettings = videoGenerationSettings(node);
  refreshAiVideoPrompt(nodeId);
  const upstream = collectUpstreamForAI(nodeId);
  const images = (upstream.orderedRefs || [])
    .slice()
    .sort((a, b) => (a._x || 0) - (b._x || 0))
    .slice(0, VIDEO_TASK_MAX_IMAGES);
  const prompt = upstream.texts.join("，");
  const entry = videoCatalogEntry(node._model);
  const inputError = videoFrameInputError(entry, prompt, images.length);
  if (inputError) { toast(inputError); return 0; }
  const allVideoRefs = collectVideoRefInputs(nodeId);
  const maxVideos = entry?.maxVideos || 0;
  // 目录未声明 maxVideos 的模型（agtoken Wan 系等）没有参考视频通道——先拒绝再截取，避免 slice(0,0) 短路成"全空"
  if (allVideoRefs.length && !maxVideos) {
    toast(`当前模型（${entry?.label || node._model}）不支持参考视频，请改用 Seedance 系模型（APIMart / AGToken 均可）`);
    return 0;
  }
  const videoRefs = allVideoRefs.slice(0, maxVideos);
  const overflowVideos = allVideoRefs.length - videoRefs.length;
  if (!prompt.trim() && !images.length && !videoRefs.length) {
    toast("视频节点需要连接文字、参考图或参考视频");
    return 0;
  }
  const page = currentPage();
  const runId = `run-${Date.now()}-${aiTaskQueue.nextId}`;
  node._queueRunId = runId;
  delete node._pendingVideoUrl;
  const task = {
    id: `q${aiTaskQueue.nextId++}`,
    kind: "video",
    nodeId: node.id,
    pageId: state.activePageId,
    runId,
    projectName: page?.name || "项目",
    exportFolder: state.settings.exportFolderLabel || "export",
    label: node.seq ? `AI 视频 #${node.seq}` : "AI 视频",
    prompt,
    regularImages: images.map(image => ({ ...image })),
    groupImage: null,
    orderedImages: images.map(image => ({ ...image })),
    referenceVideos: videoRefs.map(ref => ({ nodeId: ref.id, fileName: ref.fileName, videoPath: ref.videoPath, videoUrl: ref.videoUrl, videoUrlExpiresAt: ref.videoUrlExpiresAt, videoBytes: ref.videoBytes })),
    groupIndex: -1,
    referenceName: images[0]?.fileName || "生成视频",
    thumbnail: images[0]?.image || "",
    generationSettings,
    model: generationSettings._model,
    resolution: generationSettings._videoResolution,
    size: generationSettings._videoRatio,
    resultMode: "node-preview",
    resultOrder: 0,
    resultCount: 1,
    status: "waiting",
    progress: 0,
    created: Date.now(),
  };
  if (overflowVideos > 0) toast(`${overflowVideos} 个参考视频超出当前模型上限（${maxVideos} 个），已忽略多余部分`);
  aiTaskQueue.items.push(task);
  node.generating = true;
  node._aiProgress = null;
  refreshQueuedNodeProgress(nodeId);
  render();
  renderTaskQueue();
  pumpAiTaskQueue();
  toast("视频任务已加入队列");
  return 1;
}

async function generateAiVideo(nodeId) {
  const node = findNode(nodeId);
  if (!node || node.type !== "ai-video") return;
  normalizeVideoNode(node);
  const apiType = videoCatalogEntry(node._model)?.apiType || "agtoken";
  if (!activeApiKey(apiType)) {
    toast(apiType === "apimart" ? "请先在设置中填写并保存 APIMart API Key" : "请先在设置中填写并保存 AGToken API Key");
    return;
  }
  enqueueVideoNode(nodeId);
}

// 各家统一视频接口请求体（格式互不转换）：
// agtoken（New API /v1/video/generations）：
//   prompt = 文字；images[] = 参考图（dataURL 或公网 URL，插件转成 Ark 的 image_url content 部分）；
//   duration/seconds = 时长（-1 智能时长）；metadata.{ratio,resolution,generate_audio,watermark} 合并入 Ark 请求体。
//   duration 与 seconds 同时携带：不同网关版本读取的字段名不同，两个名字指向同一时长不冲突。
// agtoken Seedance 兼容接口（/api/v3/contents/generations/tasks，带参考视频时才用）：
//   多模态素材走 content[]（text / image_url+reference_image / video_url+reference_video），分辨率比例时长等顶层平铺；
//   模型名用 compatModel 全名（seedance2.5 目录 id 是别名）；提交与轮询走同前缀路径，task.videoChannel 标记通道供轮询分流。
// apimart（/v1/videos/generations，参数顶层平铺）：
//   duration = 时长整数；resolution/aspect_ratio 字面值按目录透传（各家大小写不同，勿统一转换）；
//   图片按 imageMode 分流：reference = image_urls[] 多模态参考；first_frame = first_frame_image 首帧图（必须有图）。
function videoFrameInputError(entry, prompt, count) {
  if (entry?.imageMode !== "start_end") return "";
  if (!prompt.trim()) return "可灵 4.5 需要提示词，请连接文字节点";
  if (count > entry.maxImages) return "可灵 4.5 最多使用两张图，请只保留首帧和尾帧";
  return "";
}

async function uploadVideoImage(dataUrl, key) {
  const match = /^data:image\/(png|jpeg|webp|gif);base64,/i.exec(dataUrl);
  if (!match) throw new Error("参考图需要 HTTPS 链接或 PNG、JPEG、WebP、GIF 图片");
  const blob = await (await fetch(dataUrl)).blob();
  if (blob.size > 30 * 1024 * 1024) throw new Error("参考图超过 APIMart 的 30MB 上传上限");
  const form = new FormData();
  form.append("file", blob, "reference." + match[1]);
  const response = await fetch("https://api.apimart.ai/v1/uploads/images?retention_days=3", {
    method: "POST", headers: { Authorization: "Bearer " + key }, body: form,
    redirect: "error", signal: AbortSignal.timeout(120000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !/^https:\/\//i.test(result.url || "")) {
    throw new Error("APIMart 参考图上传失败：" + (result.error?.message || result.message || "未获取 HTTPS 地址，请检查上传额度和密钥"));
  }
  return result.url;
}

async function submitVideoGeneration(task) {
  const settings = task.generationSettings || {};
  const entry = videoCatalogEntry(settings._model);
  if (!entry) throw new Error("视频模型不可用，请重新选择模型");
  const inputError = videoFrameInputError(entry, String(task.prompt || ""), task.orderedImages?.length || 0);
  if (inputError) throw new Error(inputError);
  const apiType = entry.apiType;
  const images = [];
  const maxImages = entry?.maxImages || VIDEO_TASK_MAX_IMAGES;
  for (const ref of (task.orderedImages || []).slice(0, maxImages)) {
    const dataUrl = await materializeReferenceImage(ref);
    if (!dataUrl) throw new Error("参考图读取失败，请重新选择图片");
    images.push(dataUrl);
  }
  const prompt = String(task.prompt || "").trim();
  const maxVideos = entry?.maxVideos || 0;
  const rawVideoRefs = task.referenceVideos || [];
  if (rawVideoRefs.length && !maxVideos) throw new Error("当前模型不支持参考视频，请改用 Seedance 系模型（APIMart / AGToken 均可）");
  // 参考视频：发送前确保每条引用都有未过期的公网 URL（过期且有路径时按路径重新上传）
  if (!prompt && (apiType === "agtoken" || /^MiniMax-|^seedance-2\.5$/.test(entry.id))) {
    throw new Error("该视频模型需要提示词，请连接文字节点");
  }
  const seedance = apiType === "apimart" && entry.id.startsWith("seedance-");
  const needsLinks = seedance || (apiType === "agtoken" && !entry.wanInput) || entry.id.startsWith("MiniMax-H3") || entry.imageMode === "start_end";
  const needsUpload = url => seedance ? !/^(?:https?|asset):\/\//i.test(url) : !/^https:\/\//i.test(url);
  const localImages = needsLinks ? images.filter(needsUpload) : [];
  if (localImages.length) {
    const key = activeApiKey("apimart");
    if (!key) throw new Error("本地参考图需要 HTTPS 地址，请配置 APIMart 密钥用于图片上传");
    const target = apiType === "agtoken" ? "AGToken" : "APIMart";
    if (!window.confirm("将本次任务的 " + localImages.length + " 张参考图上传到 APIMart，生成公网链接供 " + target + " 使用。链接持有者可访问，保存 3 天，超过免费额度可能收费。是否继续？")) {
      throw new Error("已取消上传，未提交视频任务");
    }
    for (const [i, url] of images.entries()) {
      if (needsUpload(url)) images[i] = await uploadVideoImage(url, key);
    }
  }
  const videoUrls = [];
  for (const ref of rawVideoRefs.slice(0, maxVideos)) {
    const liveNode = findNode(ref.nodeId);
    const live = liveNode && liveNode.type === "video-ref" ? liveNode : ref;
    videoUrls.push(await ensureVideoRefUrl(live));
  }
  if (!prompt && !images.length && !videoUrls.length) throw new Error("视频任务需要提示词、参考图或参考视频");
  const duration = Number(settings._videoDuration) || 5;
  const payload = aiProvider(apiType).video({ settings, entry, prompt, duration, images, videoUrls, task });
  const route = apiType === "apimart" ? "/api/apimart/video-generate"
    : task.videoChannel === "agtoken-seedance" ? "/api/agtoken/seedance-task"
    : "/api/agtoken/video-generate";
  const resp = await apiFetch(route, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CanvasFlow-Api-Key": activeApiKey(apiType) || "" },
    body: JSON.stringify(desktop ? payload : { ...payload, _apiKey: activeApiKey(apiType) }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || data.error) {
    const message = data.error?.message || data.message || `视频任务提交失败（HTTP ${resp.status}）`;
    throw new Error(resp.status === 404 ? "当前宿主不支持视频接口，请更新并重启服务或桌面程序" : message);
  }
  // agtoken：{data:{task_id}}；apimart：{code,data:[{status:"submitted",task_id}]}（data 是数组）
  const taskId = data.task_id || data.data?.task_id || data.data?.[0]?.task_id || data.output?.task_id || data.id || data.data?.id || data.data?.[0]?.id || "";
  if (!taskId) throw new Error("视频任务未返回任务编号");
  return taskId;
}

// 统一视频接口的查询响应在不同网关版本形状不同：新版 {code,data:{status,url}}，
// 旧版插件直接返回 {id,status,url}，原生透传则是火山 Ark 的 {status,content:{video_url}}——
// 这里对全部形状做宽容解析，避免绑死某一种。
function extractVideoTaskInfo(data) {
  const pick = (...values) => values.find(value => value !== undefined && value !== null && value !== "") || "";
  const asObject = value => (value && typeof value === "object" && !Array.isArray(value) ? value : {});
  const root = asObject(data);
  const inner = asObject(root.data);
  const innerData = asObject(inner.data);
  // 各层 content 合并取并集(内层优先),避免空对象短路导致外层 content 取不到
  const content = { ...asObject(root.content), ...asObject(innerData.content), ...asObject(inner.content) };
  const errorNode = root.error || inner.error;
  const errorMessage = typeof errorNode === "string" ? errorNode : errorNode?.message || "";
  const failReason = pick(root.fail_reason, inner.fail_reason, errorMessage);
  const output = inner.output || root.output || {};
  const statusRaw = String(pick(root.status, inner.status, root.task_status, inner.task_status, output.task_status, "")).toLowerCase();
  const status = /succeed|success|complet/.test(statusRaw) ? "succeeded"
    : /fail|error|cancel|expired/.test(statusRaw) ? "failed"
      : /progress|running|process|generat/.test(statusRaw) ? "running"
        : statusRaw ? "queued" : "";
  // APIMart 的 result.videos[].url 可能是链接数组。
  const resultUrls = [inner, root, innerData].flatMap(layer => {
    const videos = layer.result?.videos;
    return Array.isArray(videos) ? videos.map(video => video?.url) : [];
  });
  const url = [...resultUrls, root.url, inner.url, root.result_url, inner.result_url,
    content.video_url, root.video_url, inner.video_url, output.video_url]
    .flat().find(value => typeof value === "string" && value.trim())?.trim() || "";
  const progressRaw = Number(String(pick(root.progress, inner.progress, 0)).replace("%", ""));
  const progress = Number.isFinite(progressRaw) && progressRaw > 0 ? Math.min(99, progressRaw) : null;
  return { status, url, progress, error: failReason };
}

async function pollVideoTask(taskId, onProgress = null, channel = "agtoken") {
  const startedAt = Date.now();
  let lastError = null;
  // 通道决定查询路径与 key 槽：apimart / agtoken 统一接口 / agtoken Seedance 兼容接口（提交与查询同前缀）
  const route = channel === "apimart" ? "/api/apimart/video-task/"
    : channel === "agtoken-seedance" ? "/api/agtoken/seedance-task/"
    : "/api/agtoken/video-task/";
  const keySlot = channel === "apimart" ? "apimart" : "agtoken";
  for (let attempt = 0; attempt < VIDEO_TASK_MAX_ATTEMPTS; attempt++) {
    if (attempt > 0) await new Promise(resolve => setTimeout(resolve, VIDEO_TASK_POLL_MS));
    const { data, retry } = await queryGenerationTask(route, taskId, () => activeApiKey(keySlot), attempt, "视频任务", "视频任务查询失败");
    if (retry) { lastError = retry; continue; }
    lastError = null;
    if (data?.error && !data.status && !data.data) throw new Error(data.error.message || "视频任务查询失败");
    const info = extractVideoTaskInfo(data);
    if (info.error && info.status === "failed") throw new Error(info.error);
    if (info.status === "succeeded") {
      if (!info.url) throw new Error(`视频生成完成但未返回成片链接，请先查询上游任务 ${taskId}，避免重复计费`);
      if (onProgress) onProgress(100);
      return info.url;
    }
    if (info.status === "failed") throw new Error(info.error || "视频生成失败");
    // 上游不给进度时按耗时估个平滑刻度（Seedance 2.0 通常 2-10 分钟）
    const elapsedMinutes = (Date.now() - startedAt) / 60000;
    const estimate = Math.min(92, 4 + elapsedMinutes * 12);
    if (onProgress) onProgress(info.progress ?? estimate);
  }
  throw new Error(`视频查询超时（约 ${Math.round(VIDEO_TASK_MAX_ATTEMPTS * VIDEO_TASK_POLL_MS / 60000)} 分钟），请先查询上游任务 ${taskId}，避免重复计费`);
}

async function downloadVideoFile(url, task) {
  let lastError = "";
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const resp = await apiFetch("/api/download-video", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, fileName: videoResultFileName(task) }),
      });
      const data = await resp.json();
      if (data.error) throw new Error(typeof data.error === "string" ? data.error : data.error.message || "视频下载失败");
      if (!data.fileName) throw new Error("视频下载响应缺少文件名");
      return data;
    } catch (error) {
      lastError = error.message || String(error);
      console.warn(`[视频任务] 成片下载失败（第 ${attempt}/3 次）`, { url, message: lastError });
      if (attempt < 3) await new Promise(resolve => setTimeout(resolve, 2000));
    }
  }
  throw new Error(`视频下载失败：${lastError}`);
}

async function redownloadVideoResult(nodeId) {
  const node = findNode(nodeId);
  if (!node || node.type !== "ai-video" || node._videoRedownloadBusy) return;
  const url = node._pendingVideoUrl;
  if (!url) return;
  node._videoRedownloadBusy = true;
  node._aiProgress = { status: "downloading", label: "正在重新下载视频", percent: 20, error: "" };
  renderNodes();
  try {
    const saved = await downloadVideoFile(url, { id: node.id, projectName: currentPage()?.name || "项目" });
    delete node._pendingVideoUrl;
    node.videoFile = saved.fileName;
    spawnVideoResultNode(saved, node, { nodeId: node.id, prompt: node.generationPrompt || "" });
    node._aiProgress = { status: "done", label: "下载完成", percent: 100, error: "" };
    clearAiNodeProgressSoon(node);
    commitCanvasEdit();
    toast("视频已重新下载");
  } catch (error) {
    node._aiProgress = { status: "failed", label: "下载失败", percent: null, error: error.message };
    renderNodes();
    toast("视频下载失败：" + error.message);
  } finally {
    delete node._videoRedownloadBusy;
  }
}

// 生成完成 → 外置独立视频卡片节点（2026-11-24 用户要求"结果直接放外面"，与参考视频节点同款视觉）。
// 离页任务把结果节点写回所属项目页数据（同队列落图语义）；节点本体只留 videoFile 存档字段。
function spawnVideoResultNode(saved, sourceNode, task) {
  const fileName = String(saved.fileName || "生成视频.mp4");
  const landedPage = taskTargetPage(task);
  const offPage = landedPage && landedPage.id !== state.activePageId;
  const width = VIDEO_RESULT_NODE_WIDTH, height = VIDEO_RESULT_NODE_HEIGHT;
  const base = findFreeNodePosition((sourceNode?.x || 0) + (Number(sourceNode?.w) || NODE_WIDTH) + 40, sourceNode?.y || 0, width, height, offPage ? {} : { pendingNodes: [] });
  const resultNode = {
    id: `vr${Date.now()}${Math.random().toString(36).slice(2, 6)}`,
    type: "video-result",
    x: base.x, y: base.y, w: width, h: height,
    disabled: false, created: Date.now(),
    fileName,
    videoFile: fileName,
    outputPath: typeof saved.path === "string" ? saved.path : "",
    generationPrompt: task?.prompt || "",
  };
  if (offPage) {
    landedPage.data.nodes.push(resultNode);
  } else {
    state.nodes.push(resultNode);
  }
  return resultNode;
}

async function runQueuedVideoTask(task) {
  // 落位前按 id 重新解析节点：任务运行期间切页/撤销会把节点对象整体换掉（同图片任务铁律）
  let node = findNode(task.nodeId) || nodeFromPageData(taskTargetPage(task), task.nodeId);
  if (!node) throw new Error("对应的 AI 视频节点已被删除");
  const videoUrl = await runQueuedGeneration(task, async task => {
    task.taskId = await submitVideoGeneration(task);
  }, progress => {
    const videoApiType = videoCatalogEntry(task.generationSettings?._model)?.apiType || "agtoken";
    return pollVideoTask(task.taskId, progress, task.videoChannel || videoApiType);
  });
  const liveNode = findNode(task.nodeId);
  node = liveNode || nodeFromPageData(taskTargetPage(task), task.nodeId) || node;
  if (!liveNode && node) {
    node.generating = false;
    node._aiProgress = null;
  }
  let saved;
  try {
    saved = await downloadVideoFile(videoUrl, task);
  } catch (downloadError) {
    // 上游已计费：把成片链接暂存到节点，保留“重新下载视频”入口（链接约24小时内有效）
    if (node) node._pendingVideoUrl = videoUrl;
    console.error("[视频任务] 成片下载失败，已在节点保留重新下载入口", { taskId: task.id, nodeId: node?.id || "", url: videoUrl, message: downloadError.message });
    throw downloadError;
  }
  delete node._pendingVideoUrl;
  node.videoFile = saved.fileName;
  node.generationPrompt = task.prompt || "";
  spawnVideoResultNode(saved, node, task);
  const landedPage = taskTargetPage(task);
  if (landedPage && landedPage.id !== state.activePageId) {
    markDirty();
    toast(`视频已落回项目「${landedPage.name || "未命名"}」`);
  } else {
    commitCanvasEdit();
  }
  updateQueuedTask(task, "done", 100);
}
