function screenshotNodeMarkup(node) {
  normalizeAiNodeSettings(node);
  const entry = modelCatalogEntry(node._model) || catalogModels()[0];
  const models = imageModelOptions(node._model);
  const resolutions = selectOptions(entry.resolutions.map(v => [v, v.toUpperCase()]), node._resolution);
  const qualities = selectOptions(entry.qualities.filter(v => v !== "auto").map(v => [v, v]), node._quality);
  const sizes = selectOptions(entry.sizes.map(v => [v, v]), node._size);
  return `<div class="screenshot-node-summary">${escapeHtml(screenshotNodeSummary(node))}</div><div class="node-hover-controls"><div class="ai-node-settings"><label>模型<select data-role="screenshot-model">${models}</select></label><label>分辨率<select data-role="screenshot-resolution">${resolutions}</select></label><label class="${entry.quality ? "" : "hidden"}">画质<select data-role="screenshot-quality">${qualities}</select></label><label>比例<select data-role="screenshot-size">${sizes}</select></label><label>生成数量<select data-role="screenshot-count">${selectOptions([1, 2, 3, 4].map(n => [n, n]), node._count)}</select></label></div></div>`;
}

function changeScreenshotSetting(node, role, value) {
  if (role === "screenshot-model") {
    node._model = value;
    if (isImage25StandardModel(value)) node._resolution = "1k";
  } else if (role === "screenshot-resolution") node._resolution = value;
  else if (role === "screenshot-quality") node._quality = value;
  else if (role === "screenshot-size") node._size = value;
  else if (role === "screenshot-count") node._count = Math.max(1, Math.min(4, Number(value) || 1));
  else return;
  pushHistory();
  render();
}

function directScreenshotNodeInputs(nodeId) {
  const incoming = buildIncomingIndex();
  const visited = new Set([nodeId]);
  const textEntries = [], imageEntries = [], batchEntries = [];
  function visit(id) {
    if (visited.has(id)) return;
    visited.add(id);
    const node = findNode(id);
    if (!node || node.disabled) return;
    if (isLinkedUpscaleNode(node) || isAutoMattingTool(node)) {
      for (const output of linkedToolOutputs(node)) visit(output.id);
      return;
    }
    const order = { x: Number(node.x) || 0, created: Number(node.created) || 0 };
    if (node.type === "text") {
      const expandedText = String(expandTextNodeVariables(node) || "").trim();
      if (expandedText) textEntries.push({ text: expandedText, ...order });
    } else if (node.type === "variable") {
      const output = variableNodeOutput(node);
      if (output) textEntries.push({ text: output, ...order });
    } else if (node.type === "chat") {
      const chatOutput = chatNodeOutputText(node).trim();
      if (chatOutput) textEntries.push({ text: chatOutput, ...order });
    } else if (node.type === "image" && (node.image || node.imageAssetId)) {
      imageEntries.push({ image: node.image || "", assetId: node.imageAssetId || "", fileName: node.fileName || "参考图.png", mime: node.mime || "image/png", hasColorArrowNotes: !!node.hasColorArrowNotes, ...order });
    } else if (node.type === "group" || node.type === "folder") {
      const groupImages = node.images || (node.items || []).filter(item => item.type === "image").map(item => ({ image: item.image, assetId: item.imageAssetId, fileName: item.fileName, mime: item.mime }));
      groupImages.forEach((image, index) => {
        if (image?.image || image?.assetId) batchEntries.push({ image: image.image || "", assetId: image.assetId || "", fileName: image.fileName || "批量图片.png", mime: image.mime || "image/png", ...order, index });
      });
    }
    // 功能节点是对话语义边界:使用其自身结果,不继续把更早的工作流输入带入截图任务。
    if (node.type === "ai-image" || node.type === "angle-image" || node.type === "screenshot-input" || node.type === "chat" || node.type === "browser-image" || node.type === "local-sd") return;
    for (const edge of incoming.get(id) || []) visit(edge.from.node);
  }
  for (const edge of incoming.get(nodeId) || []) visit(edge.from.node);
  const byCanvasOrder = (a, b) => a.x - b.x || a.created - b.created || (a.index || 0) - (b.index || 0);
  textEntries.sort(byCanvasOrder);
  imageEntries.sort(byCanvasOrder);
  batchEntries.sort(byCanvasOrder);
  return {
    texts: textEntries.map(item => item.text),
    images: imageEntries.map(({ x, created, ...item }) => item),
    batchImages: batchEntries.map(({ x, created, index, ...item }) => item),
  };
}

function screenshotNodeSummary(node) {
  const input = directScreenshotNodeInputs(node.id);
  return `${input.texts.length} 条文字 · ${input.images.length} 张参考图 · ${input.batchImages.length} 张批量图 · 单图生成 ${Math.max(1, Number(node._count) || 1)} 张`;
}

function notifyScreenshotTask(task, error = "") {
  if (task.source !== "screenshot" || !window.chrome?.webview) return;
  window.chrome.webview.postMessage({
    type: "screenshot:task-update",
    requestId: task.screenshotRequestId || "",
    taskId: task.id,
    status: task.status,
    progress: Number(task.progress) || 0,
    outputPath: task.outputPath || "",
    error: error || task.error || task.warning || "",
  });
}

async function applyScreenshotQueuedResult(task, dataUrl) {
  try {
    const saved = await saveGeneratedOutput(dataUrl, task, null);
    task.outputPath = saved.outputPath;
  } catch (error) {
    task.warning = `图片已经生成，但保存到输出文件夹失败：${error.message}`;
    throw error;
  }
}

async function enqueueScreenshotTasks(message) {
  const reject = reason => {
    notifyScreenshotRequestFailure(message, reason);
    toast(reason);
    return 0;
  };
  const sourceNode = state.nodes.find(node => node.type === "screenshot-input");
  if (!sourceNode || sourceNode.disabled) return reject("请先添加或启用截图功能节点。若右键菜单没有此项，请在“设置 → 外观 → 右键菜单管理”中勾选“添加截图功能节点”。");
  const input = directScreenshotNodeInputs(sourceNode.id);
  const prompt = input.texts.join("，").trim();
  if (!prompt) return reject("请给截图功能节点连接有内容的文字节点。");
  if (!activeApiKey()) return reject("请先在设置中填写并保存 API Key");
  const imageDataUrl = String(message.imageDataUrl || "");
  if (!imageDataUrl.startsWith("data:image/")) return reject("截图无效，请重新截图。");
  const pageId = state.activePageId;
  const settings = queuedGenerationSettings(sourceNode);
  const count = Math.max(1, Math.min(4, Number(settings._count) || 1));
  // 截图按张拆任务，每项只请求一张，保留模型专属参数。
  const generationSettings = { ...settings, _count: 1 };
  let regularImages = input.images;
  let batchImages = input.batchImages;
  const rawBatchCount = batchImages.length;
  const preparedRegular = await prepareScreenshotReferences(regularImages);
  const preparedBatch = await prepareScreenshotReferences(batchImages);
  regularImages = preparedRegular.valid;
  batchImages = preparedBatch.valid;
  const skippedImages = preparedRegular.failed + preparedBatch.failed;
  if (skippedImages && !rawBatchCount) toast(`有 ${skippedImages} 张参考图无法读取，已跳过；其余内容继续发送`);
  if (rawBatchCount && !batchImages.length) {
    notifyScreenshotRequestFailure(message, "批量图片均无法读取");
    return showAppAlert("连接的多任务或图片文件夹中没有可读取的图片，请检查本地原图是否仍然存在。");
  }
  const batches = batchImages.length ? batchImages : [null];
  const total = batches.length * count;
  if (batchImages.length) {
    window.chrome?.webview?.postMessage({ type: "screenshot:batch-dialog-open" });
    let confirmed = false;
    try { confirmed = await confirmScreenshotBatch({ imageDataUrl, batchImages, prompt, regularCount: regularImages.length, count, total, skippedImages }); }
    finally { window.chrome?.webview?.postMessage({ type: "screenshot:batch-dialog-close" }); }
    if (!confirmed) {
      notifyScreenshotRequestStatus(message, "cancelled", "已取消批量任务");
      return 0;
    }
  }
  if (pageId !== state.activePageId || findNode(sourceNode.id) !== sourceNode || sourceNode.disabled) {
    return reject("项目或截图节点已变化，请确认后重新发送。");
  }
  let order = 0;
  for (const batchImage of batches) for (let index = 0; index < count; index++) {
    aiTaskQueue.items.push({
      id: `q${aiTaskQueue.nextId++}`,
      nodeId: "",
      source: "screenshot",
      screenshotRequestId: String(message.requestId || ""),
      pageId: state.activePageId,
      projectName: currentPage()?.name || "项目",
      exportFolder: state.settings.exportFolderLabel || "export",
      label: total > 1 ? `截图工具 · ${order + 1}/${total}` : "截图工具",
      prompt,
      regularImages: [{ image: imageDataUrl, fileName: "screenshot.png", mime: "image/png" }, ...regularImages],
      groupImage: batchImage,
      groupIndex: -1,
      referenceName: batchImage?.fileName || "screenshot.png",
      thumbnail: imageDataUrl,
      generationSettings: { ...generationSettings },
      model: generationSettings._model,
      resolution: generationSettings._resolution,
      size: generationSettings._size,
      resultMode: "external-only",
      resultOrder: order,
      status: "waiting",
      progress: 0,
      created: Date.now() + order,
    });
    order++;
  }
  renderTaskQueue();
  pumpAiTaskQueue();
  toast(`截图任务已加入队列：${total} 个任务`);
  return total;
}

async function prepareScreenshotReferences(references) {
  const valid = [];
  let failed = 0;
  for (const reference of references) {
    try {
      const image = await materializeReferenceImage(reference);
      if (!String(image).startsWith("data:image/")) throw new Error("图片内容无效");
      valid.push({ ...reference, image, assetId: "" });
    } catch (error) {
      failed++;
      console.warn("[截图节点] 参考图读取失败，已跳过", { fileName: reference.fileName, message: error.message });
    }
  }
  return { valid, failed };
}

function notifyScreenshotRequestStatus(message, status, error) {
  if (!window.chrome?.webview) return;
  window.chrome.webview.postMessage({ type: "screenshot:task-update", requestId: message.requestId || "", taskId: "", status, progress: 0, outputPath: "", error });
}
function notifyScreenshotRequestFailure(message, error) { notifyScreenshotRequestStatus(message, "failed", error); }

function confirmScreenshotBatch({ imageDataUrl, batchImages, prompt, regularCount, count, total, skippedImages = 0 }) {
  const thumbs = [imageDataUrl, ...batchImages.map(image => image.image).filter(Boolean)].slice(0, 24).map((src, index) => `<figure><img src="${src}" alt=""><figcaption>${index === 0 ? "截图" : `批量图 ${index}`}</figcaption></figure>`).join("");
  const content = `<div class="screenshot-batch-summary"><div class="screenshot-batch-thumbs">${thumbs}</div><dl><div><dt>提示词</dt><dd>${escapeHtml(prompt.slice(0, 160))}</dd></div><div><dt>普通参考图</dt><dd>${regularCount} 张</dd></div><div><dt>批量图片</dt><dd>${batchImages.length} 张</dd></div>${skippedImages ? `<div><dt>无法读取</dt><dd>${skippedImages} 张，已跳过</dd></div>` : ""}<div><dt>单图生成</dt><dd>${count} 张</dd></div><div class="is-warning"><dt>最终任务</dt><dd>${total} 个，将消耗多次生成额度</dd></div></dl></div>`;
  return showCanvasDialog({ title: "确认批量截图任务", message: "每张批量图片都会与当前截图组合生成。", content, confirmText: `发送 ${total} 个任务`, cancelText: "取消" });
}
