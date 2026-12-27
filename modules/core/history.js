function savePageHistory() {
  const page = currentPage();
  if (page) { page._history = state.history; page._future = state.future; }
}

function loadPageHistory() {
  const page = currentPage();
  if (page && Array.isArray(page._history) && page._history.length) {
    state.history = page._history;
    state.future = Array.isArray(page._future) ? page._future : [];
  } else {
    state.history = [cloneData()];
    state.future = [];
  }
}

function cloneData() {
  const settings = { ...state.settings, apiKey: "" };
  return JSON.parse(JSON.stringify({
    nodes: state.nodes,
    projectVariables: state.pages?.find(p=>p.id===state.activePageId)?.data?.projectVariables || [],
    portfolioBook: state.portfolioBook,
    bookPins: state.bookPins || {},
    edges: state.edges,
    annotations: state.annotations,
    canvasGroupFrames: state.canvasGroupFrames,
    canvasGroupNames: state.canvasGroupNames,
    canvasGroupCollapsed: state.canvasGroupCollapsed,
    settings,
    customLibrary: state.customLibrary,
    view: state.view,
    nextNode: state.nextNode,
    nextEdge: state.nextEdge,
  }));
}

function currentPage() {
  return pageById(state.activePageId);
}

function rootDataFromActiveGraph() {
  // 思维导图编组子画布已移除：当前画布即根画布
  return cloneData();
}

function saveCurrentPage() {
  const page = currentPage();
  if (page) page.data = rootDataFromActiveGraph();
}

function restoreData(data) {
  const runtimeApiKey = desktop ? (state.settings?.apiKey || "") : "";
  const runtimeAgtokenApiKey = desktop ? (state.settings?.agtokenApiKey || "") : "";
  // 自定义对话站点 key 桌面模式存 secrets（存档剥离），换项目/撤销时同样保运行时值
  const runtimeChatCustomKeys = desktop ? (state.settings?.chatCustomKeys || {}) : "";
  state.portfolioBook = data.portfolioBook;
  state.bookPins = { ...(data.bookPins || {}) };
  state.nodes = data.nodes || [];
  state.edges = data.edges || [];
  // 旧工程没有 canvasGroupFrames 字段：留空即可，外框会在渲染时按成员范围重新推导
  state.canvasGroupFrames = { ...(data.canvasGroupFrames || {}) };
  state.canvasGroupNames = { ...(data.canvasGroupNames || {}) };
  state.canvasGroupCollapsed = { ...(data.canvasGroupCollapsed || {}) };
  state.selectedCanvasGroupId = "";
  state.annotations = Array.isArray(data.annotations)
    ? data.annotations.filter(item => item && typeof item === "object" && item.id).map(item => ({ id: String(item.id), text: String(item.text || ""), x: Number(item.x) || 0, y: Number(item.y) || 0 }))
    : [];
  state.selectedAnnotationId = "";
  state.settings = { ...defaultSettings(), model: "gpt-image-2", resolution: "1k", quality: "medium", defaultRatio: "1:1", ...(data.settings || {}) };
  if (!state.settings._gridStepMigrated) {
    if (Number(state.settings.gridSize) === 20) state.settings.gridSize = 40;
    state.settings._gridStepMigrated = true;
  }
  // 本地 SD / 截图功能 右键入口改常闭（2026-11-27 用户要求）：旧存档沿袭旧默认的 true 一次性翻转；
  // 打过标记后用户在「右键菜单管理」或常规页重新勾选的 true 不再被改动
  if (!state.settings._menuDefaultClosedMigrated) {
    if (state.settings.showLocalSdNodeMenu === true) state.settings.showLocalSdNodeMenu = false;
    if (state.settings.showScreenshotNodeMenu === true) state.settings.showScreenshotNodeMenu = false;
    state.settings._menuDefaultClosedMigrated = true;
  }
  state.settings.gridSize = Math.min(200, Math.max(10, Math.round(Number(state.settings.gridSize) || 40)));
  if (!catalogModels().some(model => model.id === state.settings.defaultImageModel)) {
    console.warn("[默认绘图模型] 存档值在当前 API 类型下无效，已恢复默认", { value: state.settings.defaultImageModel, apiType: activeApiType() });
    // 按勾选视图校验：存档默认若是已隐藏/被取消勾选的模型（如官渠），回退到第一个可用模型
    state.settings.defaultImageModel = catalogModels()[0]?.id || activeCatalog().defaultModel;
  }
  const legacyAiSettings = { model: state.settings.model, resolution: state.settings.resolution, quality: state.settings.quality, size: state.settings.defaultRatio };
  delete state.settings.geminiAutomation;
  delete state.settings.model;
  delete state.settings.resolution;
  delete state.settings.quality;
  delete state.settings.defaultRatio;
  delete state.settings.showBoardExportMenu;
  delete state.settings.showPackageBoxNodeMenu;
  if (desktop) {
    state.settings.apiKey = runtimeApiKey;
    state.settings.agtokenApiKey = runtimeAgtokenApiKey;
    state.settings.chatCustomKeys = runtimeChatCustomKeys || {};
  }
  migrateLegacyMaterials(data);
  state.customLibrary = emptyLibrary();
  // 思维导图编组（mind-group 子画布）已下线：老画布里的存量编组节点连同其连线一并剔除
  const legacyGroupIds = new Set(state.nodes.filter(node => node.type === "mind-group").map(node => node.id));
  if (legacyGroupIds.size) {
    state.nodes = state.nodes.filter(node => !legacyGroupIds.has(node.id));
    state.edges = state.edges.filter(edge => !legacyGroupIds.has(edge.from.node) && !legacyGroupIds.has(edge.to.node));
    console.warn(`[旧编组] 思维导图编组功能已下线，已移除 ${legacyGroupIds.size} 个编组节点`);
  }
  walkNodes(state.nodes, node => {
    if (node.customRef) delete node.customRef;
    if (node.type === "package-box") {
      node.type = "image";
      node.image = node.generatedImage || node.image || "";
      node.imageAssetId = node.generatedAssetId || node.imageAssetId;
      delete node.generatedImage;
      delete node.generatedAssetId;
      for (const key of Object.keys(node)) if (key.startsWith("package")) delete node[key];
    }
    NODE_TYPES[node.type]?.restore?.(node, legacyAiSettings);
  });
  walkNodes(state.nodes, node => {
    if (node.type !== "ai-image" && node.type !== "ai-video" && node.type !== "angle-image") return;
    const hasLiveQueueTask = aiTaskQueue.items.some(task => task.nodeId === node.id && task.runId === node._queueRunId && !queueTaskIsSettled(task));
    if (!hasLiveQueueTask) {
      node.generating = false;
      node._aiProgress = null;
      delete node._queueRunId;
    }
  });
  state.view = { x: 120, y: 90, scale: 1, ...(data.view || {}) };
  state.nextNode = data.nextNode || inferNext("n", state.nodes.map(n => n.id));
  state.nextEdge = data.nextEdge || inferNext("e", state.edges.map(e => e.id));
  state.selected.clear();
  normalizeNodeSizes();
  render();
}

function inferNext(prefix, ids) {
  const max = ids.reduce((m, id) => Math.max(m, Number(String(id).replace(prefix, "")) || 0), 0);
  return max + 1;
}

function markDirty(saveDesktop = false) {
  state.dirty = true;
  saveCurrentPage();
  if (desktop) scheduleDesktopAssetMigration();
  if (!desktop || saveDesktop === true) persistPages();
  renderPageTabs();
}

function resetGraphNavigation() {
}

function pushHistory() {
  state.history.push(cloneData());
  if (state.history.length > 20) state.history.shift();
  state.future = [];
  updateUndoRedo();
  markDirty();
}

function undo() {
  if (state._deletedPage) {
    const { page, index } = state._deletedPage;
    state.pages.splice(index, 0, page);
    state._deletedPage = null;
    state.activePageId = page.id;
    restoreData(page.data);
    loadPageHistory();
    persistPages();
    updateUndoRedo();
    render();
    toast("已撤回删除");
    return;
  }
  if (state.history.length < 2) return;
  state.future.push(state.history.pop());
  restoreData(state.history[state.history.length - 1]);
  saveCurrentPage();
  persistPages();
  updateUndoRedo();
  toast("已撤销");
}

function redo() {
  const next = state.future.pop();
  if (!next) return;
  state.history.push(next);
  restoreData(next);
  saveCurrentPage();
  persistPages();
  updateUndoRedo();
  toast("已重做");
}

function updateUndoRedo() {
  const undoBtn = $("undoBtn");
  const redoBtn = $("redoBtn");
  if (undoBtn) undoBtn.disabled = state.history.length < 2;
  if (redoBtn) redoBtn.disabled = state.future.length === 0;
}

// 仅用于需要同时记录历史和全图重绘的操作，连续输入仍单独 markDirty。
function commitCanvasEdit() {
  pushHistory();
  render();
}

function resetHistory() {
  state.history = [cloneData()];
  state.future = [];
  updateUndoRedo();
}
