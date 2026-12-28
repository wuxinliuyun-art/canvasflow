registerNodeTypes({
  "ai-image": {
    async execute(node, run) {
      node.generatedImage = null; delete node.generatedAssetId; node.outputPath = "";
      const tasks = await runGroupedGeneration(node, run, id => enqueueAiNode(id, "node-preview"));
      if (!tasks) return false;
      const liveNodes = tasks.map(task => findNode(task.nodeId)).filter(Boolean);
      return liveNodes.every(item => item.generatedImage || state.nodes.some(result => result.type === "image" && result.aiSourceNodeId === item.id && tasks.some(task => task.nodeId === item.id && task.status === "done")));
    },
    restore(node, defaults) { normalizeAiNodeSettings(node, defaults); },
    change: (node, role, ev) => changeImageNode(node, role, ev),
    title: node => (node.seq ? `AI绘图 #${node.seq}` : "AI绘图"), height: AI_NODE_HEIGHT, legacyMin: AI_NODE_HEIGHT, minHeight: AI_NODE_HEIGHT,
    create: () => ({ _model: (state.settings.defaultImageModel || "gpt-image-2.5-flare"),
      _resolution: (state.settings.defaultResolution || "1k"), _size: (state.settings.defaultSize || "1:1"),
      _count: 1 }),
    render: node => aiImageBody(node) + aiNodeProgressMarkup(node),
    actions: { "clear-image": node => clearNodeImage(node), "ai-generate": node => generateAiImage(node.id), "ai-redownload": node => redownloadAiResults(node.id) },
  }
});

function normalizeAiNodeSettings(node, fallback = {}, apiType = node?._imageSite || activeApiType()) {
if (!node || (node.type !== "ai-image" && node.type !== "screenshot-input")) return node;
  if (node._imageSite && !state.settings.imageMultiSite) {
    delete node._imageSite;
    apiType = activeApiType();
  }
  if (node.type === "ai-image" && state.settings.imageMultiSite) node._imageSite = apiType;
  const catalog = activeCatalog(apiType);
  if (node._model && !modelCatalogEntry(node._model, apiType)) {
    const target = fallback.model && modelCatalogEntry(fallback.model, apiType) ? fallback.model : catalog.defaultModel;
    console.warn("[AI节点] 模型在当前 API 类型下不可用，已回退默认模型", { model: node._model, apiType: activeApiType(), fallback: target });
    node._model = target;
  }
  node._model = node._model || fallback.model || catalog.defaultModel;
  const entry = modelCatalogEntry(node._model, apiType) || catalog.models.find(model => !model.hidden) || catalog.models[0];
  const square = node.type === "ai-image" && node._outputPixels === 1600;
  if (square) {
    node._resolution = "2k";
    node._size = "1:1";
  } else if (!entry.resolutions.includes(node._resolution)) {
    if (node._resolution) console.warn("[AI节点] 分辨率在当前模型下不可用，已调整", { model: node._model, resolution: node._resolution });
    node._resolution = entry.resolutions.includes(fallback.resolution) ? fallback.resolution : entry.resolutions[0];
  }
  if (!square && !entry.sizes.includes(node._size)) {
    node._size = entry.sizes.includes(fallback.size) ? fallback.size : entry.sizes[0];
  }
  if (entry.banana3 && node.type === "ai-image" && !node._banana3?.media) {
    node._banana3 = { ...node._banana3, media: state.settings.defaultBananaMedia || "low" };
  }
  if (entry.quality) {
    let quality = node._quality || fallback.quality || (node.type === "screenshot-input" ? "low" : "medium");
    if (!entry.qualities.includes(quality)) {
      if (quality === "auto") quality = "medium";
      else if ((quality === "xhigh" || quality === "max") && entry.qualities.includes("high")) quality = "high";
      else quality = entry.qualities.includes("medium") ? "medium" : entry.qualities[0];
    }
    node._quality = quality;
  } else {
    node._quality = null;
  }
if (node.type === "screenshot-input" || node.type === "ai-image") node._count = Math.max(1, Math.min(4, Number(node._count) || 1));
return node;
}

function imageModelOptions(selected, site) {
  if (site) {
    const choices = ["apimart", "agtoken"].flatMap(apiType => activeCatalog(apiType).models
      .filter(model => imageModelEnabled(apiType, model))
      .map(model => ({ ...model, apiType, id: apiType + ":" + model.id })));
    return groupedModelOptions(choices, site + ":" + selected);
  }
  return selectOptions(catalogModels().map(model => [model.id, model.label]), selected);
}

function imageModelPricingHtml(entry, node, apiType = activeApiType()) {
  if (apiType === "agtoken" && entry) {
    return `<div class="ai-model-pricing"><a href="https://agtoken.vip/pricing" target="_blank" rel="noopener noreferrer" title="在 AGToken 模型广场查看对应模型及渠道价格">AGToken · 查看模型广场价格 ↗</a></div>`;
  }
  if (apiType !== "apimart" || !entry?.pricingUrl) return "";
  const hint = entry.id === "gpt-image-2"
    ? "打开后向下查看 gpt-image-2-ext（gpt-image-2）价格表；页面上方为官方版价格。"
    : "查看 APIMart 对应模型价格，以页面当前渠道和规格为准。";
  return '<div class="ai-model-pricing">' + '<a href="' + escapeHtml(entry.pricingUrl) + '" target="_blank" rel="noopener noreferrer" title="' + escapeHtml(hint) + '">APIMart · 查看模型广场价格 ↗</a></div>';
}

function aiNodeControls(node) {
normalizeAiNodeSettings(node);
  const entry = modelCatalogEntry(node._model, node._imageSite) || catalogModels()[0];
  const isGpt = entry.quality;
  const resolutions = entry.resolutions.map(value => [value, value.toUpperCase()]);
  const square = node._outputPixels === 1600;
  const insertAt = entry.resolutions.findIndex(v => parseFloat(v) >= 2);
  resolutions.splice(insertAt < 0 ? resolutions.length : insertAt, 0, ["1.6k", "1.6K"]);
  const qualities = entry.qualities.map(value => [value, value]);
  const ratios = (square ? ["1:1"] : entry.sizes).map(value => [value, value]);
  return `<div class="ai-node-settings">
    <label class="ai-model-field"><span>模型</span><select data-role="ai-model">${imageModelOptions(node._model, node._imageSite)}</select></label>
    ${entry.id === "midjourney" ? `<label><span>版本</span><select data-role="ai-mj-version">${selectOptions(entry.versions.map(value => [value, value]), entry.versions.includes(node._mjVersion) ? node._mjVersion : entry.versions[0])}</select></label><label><span>速度</span><select data-role="ai-mj-speed">${selectOptions(entry.speeds.map(value => [value, value]), node._mjSpeed || "relax")}</select></label>` : ""}
    <label><span>分辨率</span><select data-role="ai-resolution" title="1.6K：按 2K 生成，自动缩放至 1600 × 1600（亚马逊详情页）">${selectOptions(resolutions, square ? "1.6k" : node._resolution)}</select></label>
    <label class="${isGpt ? "" : "hidden"}"><span>画质</span><select data-role="ai-quality">${selectOptions(qualities, node._quality || "medium")}</select></label>
    <label><span>比例</span><select data-role="ai-size"${square ? ' disabled title="1.6K 固定为 1:1"' : ""}>${selectOptions(ratios, node._size)}</select></label>
    <label><span>${entry.id === "midjourney" ? "任务次数" : "生成张数"}</span><select data-role="ai-count">${selectOptions([[1, "1"], [2, "2"], [3, "3"], [4, "4"]], node._count)}</select></label>
    ${entry.banana3 ? banana3Controls(node) : ""}
    ${imageModelPricingHtml(entry, node, node._imageSite)}
  </div>`;
}

function banana3MediaOptions() {
  return [["low", "低"], ["medium", "中"], ["high", "高"], ["ultra_high", "超高"]];
}

function banana3Controls(node) {
  const options = node._banana3 || {};
  const fields = [
    ["media", "参考图精度", "low", banana3MediaOptions()],
    ["background", "背景", "auto", [["auto", "自动"], ["transparent", "透明"], ["opaque", "不透明"]]],
    ["format", "输出格式", "auto", [["auto", "自动"], ["png", "PNG"], ["jpeg", "JPEG"]]],
  ];
  return fields.map(([key, label, fallback, values]) => `<label><span>${label}</span><select data-role="ai-banana3-${key}">${selectOptions(values, options[key] || fallback)}</select></label>`).join("");
}

// 仅普通生成：白名单取值，不把其他模型或特殊任务参数带入请求。
function banana3GenerationOptions(node, hasImages) {
  const options = node._banana3 || {};
  const pick = (key, values, fallback) => values.includes(options[key]) ? options[key] : fallback;
  const payload = {
    background: pick("background", ["auto", "transparent", "opaque"], "auto"),
  };
  if (hasImages) payload.media_resolution = pick("media", banana3MediaOptions().map(([value]) => value), "low");
  const format = pick("format", ["auto", "png", "jpeg"], "auto");
  if (payload.background === "transparent") payload.output_format = "png";
  else if (format !== "auto") payload.output_format = format;
  return payload;
}

function setAiNodeProgress(node, status, label, percent = null, error = "") {
  if (!node || node.type !== "ai-image") return;
  node._aiProgress = {
    status: ["waiting", "submitting", "generating", "downloading", "done", "failed", "cancelled"].includes(status) ? status : "generating",
    label: String(label || "生成中"),
    percent: Number.isFinite(Number(percent)) ? Math.max(0, Math.min(100, Number(percent))) : null,
    error: String(error || ""),
  };
  renderNodes();
}

function clearAiNodeProgressSoon(node, delay = 1800) {
  const expected = node?._aiProgress;
  window.setTimeout(() => {
    if (!node || node._aiProgress !== expected) return;
    node._aiProgress = null;
    renderNodes();
  }, delay);
}

function syncAiNodeTaskProgress(node, tasks) {
  if (!node || !tasks?.length) return;
  const total = tasks.length;
  const done = tasks.filter(t => t.status === "done").length;
  const failed = tasks.filter(t => t.status === "failed").length;
  const cancelled = tasks.filter(t => t.status === "cancelled").length;
  const active = tasks.filter(t => ["submitting", "generating", "downloading"].includes(t.status));
  const progressSum = tasks.reduce((sum, t) => sum + (t.status === "done" ? 100 : Number(t.progress) || 0), 0);
  const percent = Math.round(progressSum / total);
  if (done + failed + cancelled === total) {
    if (failed) setAiNodeProgress(node, "failed", `完成 ${done}/${total}，失败 ${failed}`, percent, tasks.find(t => t.error)?.error || "");
    else if (cancelled) setAiNodeProgress(node, "cancelled", `已取消，完成 ${done}/${total}`, percent);
    else { setAiNodeProgress(node, "done", `已完成 ${done}/${total}`, 100); clearAiNodeProgressSoon(node); }
    return;
  }
  const status = active.some(t => t.status === "downloading") ? "downloading" : active.some(t => t.status === "generating") ? "generating" : active.some(t => t.status === "submitting") ? "submitting" : "waiting";
  const label = status === "waiting" ? `等待中 · 已完成 ${done}/${total}` : `${status === "submitting" ? "正在提交" : status === "downloading" ? "正在下载" : "正在生成"} · 已完成 ${done}/${total}`;
  setAiNodeProgress(node, status, label, active.length || done ? percent : null);
}

function aiNodeProgressMarkup(node) {
  const progress = node._aiProgress;
  if (!progress) return "";
  const hasPercent = progress.percent !== null;
  const title = progress.error || progress.label;
  const progressValue = hasPercent ? ` aria-valuenow="${Math.round(progress.percent)}"` : "";
  return `<div class="ai-node-progress ai-progress-${progress.status}" role="progressbar" aria-label="${escapeHtml(title)}" aria-valuemin="0" aria-valuemax="100"${progressValue} title="${escapeHtml(title)}">
    <div class="ai-node-progress-track"><span class="${hasPercent ? "" : "indeterminate"}" style="${hasPercent ? `width:${progress.percent}%` : ""}"></span></div>
  </div>`;
}

function aiPendingDownloadButton(node) {
  const count = node._pendingResults?.items?.length || 0;
  if (!count || node.generating || node._redownloadBusy) return "";
  const label = count > 1 ? `重新下载结果（${count} 张未下载）` : "重新下载结果";
  return `<button type="button" class="ai-redownload-btn" data-role="ai-redownload" title="有 ${count} 张已生成结果下载失败，点击重新下载（结果链接约24小时内有效）">${label}</button>`;
}

function aiImageBody(node) {
  const controls = aiNodeControls(node);
  if (node.generating) {
    return `<div class="ai-preview is-empty"><div class="ai-generating"><div class="ai-spinner"></div>生成中...</div></div>
      <div class="node-hover-controls">${controls}</div>`;
  }
  const redownloadButton = aiPendingDownloadButton(node);
  if (node.generatedImage) {
    return `<div class="image-preview" title="双击放大预览"${imageAspectStyle(node)}><img src="${node.generatedImage}" alt="" draggable="false"></div>
      ${redownloadButton ? `<div class="ai-pending-download">${redownloadButton}</div>` : ""}
      <div class="node-hover-controls">
        <div class="ai-actions">
          <button data-role="ai-generate" class="ai-generate-btn">重新生成</button>
          <button data-role="clear-image">清除</button>
        </div>${controls}
      </div>`;
  }
  const preview = redownloadButton
    ? `<div class="ai-preview is-empty ai-pending-download"><span>结果已生成，下载失败</span>${redownloadButton}</div>`
    : '<div class="ai-preview is-empty">等待生成结果</div>';
  return `${preview}
    <div class="node-hover-controls">
      <div class="ai-actions">
        <button data-role="ai-generate" class="ai-generate-btn">生成</button>
      </div>
      ${controls}
    </div>`;
}

function refreshAiPrompt(nodeId) {
  const node = findNode(nodeId);
  if (!node || node.type !== "ai-image") return;
  const incoming = buildIncomingIndex();
  const { texts, images } = collectUpstreamForAI(nodeId, incoming);
  node.prompt = texts.join("，");
  render();
}

function addAiImageNode(x, y, sourceIds) {
  // reveal 延迟到 refreshAiPrompt 的 render() 让 syncContentDrivenNodeHeights 定型节点高度之后：
  // addNode 时节点还是初始高度，渲染后内容自适应会撑高（如 300→433），提前 reveal 会按旧几何平移。
  const node = addNode("ai-image", x, y, false);
  normalizeAiNodeSettings(node);
  connectNodeSources(node, sourceIds);
  state.selected = new Set([node.id]);
  refreshAiPrompt(node.id);
  revealCreatedNode(node);
  commitCanvasEdit();
  toast("已创建 AI 绘图节点");
  return node;
}

function imageLinks() {
  const links = new Map();
  for (const node of state.nodes) {
    if (node.type === "ai-image" && node.imageLinkId) links.set(node.imageLinkId, node);
  }
  return links;
}

function imageLinkActions() {
  if (state.selected.size < 2) return [];
  const nodes = selectedNodes().filter(node => node.type === "ai-image");
  const linked = nodes.filter(node => node.imageLinkId);
  const groups = new Set(linked.map(node => node.imageLinkId));
  const actions = [];
  if (nodes.length >= 2) actions.push(["统一 AI 生图参数", () => {
    const reuse = groups.size === 1;
    if (reuse && linked.length === nodes.length) return;
    const source = reuse ? linked[0] : nodes.sort((a,b) => a.y - b.y || a.x - b.x)[0];
    let id = source.imageLinkId;
    let color = source.imageLinkColor;
    if (!reuse) {
      const used = new Set([...imageLinks().values()].map(node => node.imageLinkColor));
      color = 0;
      while (used.has(color)) color++;
      id = uid("image-link");
    }
    for (const node of nodes) {
      node.imageLinkId = id;
      node.imageLinkColor = color;
    }
    syncImageLink(source);
    commitCanvasEdit();
  }]);
  if (linked.length) actions.push(["解除 AI 生图参数关联", () => {
    for (const node of linked) {
      delete node.imageLinkId;
      delete node.imageLinkColor;
    }
    commitCanvasEdit();
  }]);
  return actions;
}

function imageLinkControl(node) {
  const colors = ["🔵","🟢","🟠","🟣","🔴","🟡","🟤","⚪"];
  const options = [...imageLinks()].map(([id, member]) => {
    const index = member.imageLinkColor;
    const cycle = Math.floor(index / colors.length);
    return [escapeHtml(id), colors[index % colors.length] + " 共用参数" + (cycle ? " " + (cycle + 1) : "")];
  });
  options.push(["", "解除关联"]);
  return `<select class="image-link-control" data-role="image-link" aria-label="共用参数" title="切换或解除参数关联">${selectOptions(options, node.imageLinkId)}</select>`;
}

function syncImageLink(source) {
  if (!source.imageLinkId) return;
  normalizeAiNodeSettings(source);
  const keys = ["_imageSite","_model","_resolution","_size","_count","_quality","_outputPixels","_mjVersion","_mjSpeed","_banana3"];
  for (const target of state.nodes) {
    if (target === source || target.type !== "ai-image" || target.imageLinkId !== source.imageLinkId) continue;
    for (const key of keys) {
      if (source[key] === undefined) delete target[key];
      else target[key] = key === "_banana3" ? { ...source[key] } : source[key];
    }
  }
}

function changeImageNode(node, role, ev) {
  if (role === "image-link") {
    const source = imageLinks().get(ev.target.value);
    if (source) {
      node.imageLinkId = source.imageLinkId;
      node.imageLinkColor = source.imageLinkColor;
      syncImageLink(source);
    } else {
      delete node.imageLinkId;
      delete node.imageLinkColor;
    }
    return commitCanvasEdit();
  }
  const save = (refresh = false) => {
    if (node.imageLinkId) syncImageLink(node);
    pushHistory();
    if (refresh || node.imageLinkId) render();
  };
  const fields = { "ai-size": "_size", "ai-quality": "_quality",
    "ai-mj-version": "_mjVersion", "ai-mj-speed": "_mjSpeed" };
  if (Object.hasOwn(fields, role)) {
    node[fields[role]] = ev.target.value;
    return save();
  }
  if (role === "ai-resolution") {
    const square = ev.target.value === "1.6k";
    const refresh = square || node._outputPixels === 1600;
    if (square) Object.assign(node, { _resolution: "2k", _size: "1:1", _outputPixels: 1600 });
    else { node._resolution = ev.target.value; delete node._outputPixels; normalizeAiNodeSettings(node); }
    save(refresh);
    return;
  }
  if (role.startsWith("ai-banana3-")) {
    const key = role.slice("ai-banana3-".length);
    if (["media", "background", "format"].includes(key)) {
      node._banana3 = { ...node._banana3, [key]: ev.target.value };
      save();
    }
    return;
  }
  if (role === "ai-model") {
    const choice = state.settings.imageMultiSite && /^(apimart|agtoken):(.+)$/.exec(ev.target.value);
    if (choice) node._imageSite = choice[1];
    else delete node._imageSite;
    node._model = choice ? choice[2] : ev.target.value;
    if (isImage25StandardModel(node._model) && !node._outputPixels) node._resolution = "1k";
    node._quality = modelSupportsQuality(node._model, node._imageSite) ? node._quality || "medium" : null;
    save(true);
  } else if (role === "ai-count") {
    node._count = Math.max(1, Math.min(4, Number(ev.target.value) || 1)); save();
  }
}
