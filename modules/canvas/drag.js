const CONNECT_SNAP_RADIUS = 38;
const EDGE_DROP_DWELL_MS = 500;
const NODE_RELEASE_HOLD_MS = 500;

let drag = null;
let compositeHoverTargetId = "";
let compositeHoverReady = false;
let edgeDropTargetId = "";
let edgeDropArmed = false;
let edgeDwellTimer = 0;
let nodeReleaseTargetId = "";
let nodeReleaseBridged = false;
let nodeHoldTimer = 0;
let connectDraft = null;
let selectionDraft = null;
let spaceDown = false;
let altDown = false;
let cutStroke = null;
let lastPointerWorld = { x: 180, y: 140 };
let lastPointerClient = null;

function nodeImageReference(node) {
  if (!node) return null;
  if (node.type === "image" && (node.image || node.imageAssetId)) return { image: node.image || "", assetId: node.imageAssetId || "" };
  if ((node.type === "ai-image" || node.type === "angle-image") && (node.generatedImage || node.generatedAssetId)) return { image: node.generatedImage || "", assetId: node.generatedAssetId || "" };
  return null;
}

function imageNodeOverlapsOthers(node) {
  return state.nodes.some(other => {
    if (!other || other.id === node.id || !nodeImageReference(other)) return false;
    return Math.min(node.x + node.w, other.x + other.w) > Math.max(node.x, other.x)
      && Math.min(node.y + node.h, other.y + other.h) > Math.max(node.y, other.y);
  });
}

function clearCompositeHover() {
  const hadReadyState = compositeHoverReady;
  compositeHoverTargetId = "";
  compositeHoverReady = false;
  els.nodes.querySelectorAll(".composite-drop-ready").forEach(element => element.classList.remove("composite-drop-ready"));
  if (hadReadyState) scheduleInteractiveRender({ nodes: true });
}

function updateCompositeHover(dragState) {
  if (!dragState?.moved || dragState.original.length !== 1) return clearCompositeHover();
  const source = findNode(dragState.original[0].id);
  if (!source) return clearCompositeHover();
  // 文字节点重合=文案合并(独立开关);其余走图片叠放编辑(独立开关);
  // 图片节点拖到空 AI 绘图节点=放回内部预览(独立语义,不受叠放编辑开关影响)
  const textMergeMode = state.settings.textMergeOnOverlap !== false
    && source.type === "text" && String(source.text || "").trim().length > 0;
  const imageMode = state.settings.editOnOverlap !== false && Boolean(nodeImageReference(source));
  const aiInjectMode = source.type === "image" && Boolean(nodeImageReference(source));
  if (!textMergeMode && !imageMode && !aiInjectMode) return clearCompositeHover();
  let bestTarget = null;
  let bestRatio = 0;
  for (const target of state.nodes) {
    if (target.id === source.id || state.selected.has(target.id)) continue;
    if (textMergeMode ? (target.type !== "text") : (!nodeImageReference(target) && !aiPreviewInjectTarget(target))) continue;
    const overlapWidth = Math.max(0, Math.min(source.x + source.w, target.x + target.w) - Math.max(source.x, target.x));
    const overlapHeight = Math.max(0, Math.min(source.y + source.h, target.y + target.h) - Math.max(source.y, target.y));
    const ratio = overlapWidth * overlapHeight / Math.max(1, Math.min(source.w * source.h, target.w * target.h));
    if (ratio > bestRatio) { bestRatio = ratio; bestTarget = target; }
  }
  const targetId = bestRatio >= .2 ? bestTarget?.id || "" : "";
  if (targetId === compositeHoverTargetId) return;
  clearCompositeHover();
  if (!targetId) return;
  compositeHoverTargetId = targetId;
  compositeHoverReady = true;
  const targetElement = els.nodes.querySelector(`.node[data-id="${CSS.escape(targetId)}"]`);
  targetElement?.classList.add("composite-drop-ready");
  scheduleInteractiveRender({ nodes: true });
}

function edgeInsertableNode(node) {
  // 放大/自动抠图等链式工具节点带输出端口，可把结果继续连给下游环节；生成视频是终端卡片
  return !!node && node.type !== "output" && node.type !== "screenshot-input" && node.type !== "video-result" && node.type !== "palette" && (node.type !== "tool-node" || isLinkedUpscaleNode(node) || isAutoMattingTool(node));
}

// 文字节点重合合并:两段文案按画布位置从左到右(同列按从上到下)拼接,并入被叠节点,删除拖动节点;
// 拖动节点的连线转到被叠节点,变量词选择同名冲突时保留被叠节点的选择
function mergeTextNodeTexts(target, source) {
  const ordered = [source, target].sort((a, b) => (a.x - b.x) || (a.y - b.y));
  target.text = ordered.map(node => String(node.text || "").trim()).filter(Boolean).join("\n");
  if (source.variableChoices) target.variableChoices = { ...source.variableChoices, ...(target.variableChoices || {}) };
  for (const edge of state.edges) {
    if (edge.from.node === source.id) edge.from.node = target.id;
    if (edge.to.node === source.id) edge.to.node = target.id;
  }
  state.edges = state.edges.filter(edge => !(edge.from.node === target.id && edge.to.node === target.id));
  state.nodes = state.nodes.filter(node => node.id !== source.id);
  state.selected.delete(source.id);
  state.selected.add(target.id);
  commitCanvasEdit();
  toast("已合并文案（Ctrl+Z 可撤销）");
  console.log("[文字节点合并]", { targetId: target.id, removedId: source.id });
}

// 空结果的 AI 绘图节点可作为"放回内部预览"的置入目标(生成中不收;已有结果时保持叠放编辑语义)
function aiPreviewInjectTarget(target) {
  return target?.type === "ai-image" && !target.generating && !nodeImageReference(target);
}

// 把图片写进 AI 绘图节点内部预览槽(generatedImage):外部化到素材仓库 generated 类;
// PNG 内嵌的上一轮提示词经 externalizeImageField 自动回填 generationPrompt,无元数据则保持为空
async function injectImageIntoAiPreview(target, payload) {
  target.generatedImage = payload.image;
  target.fileName = payload.fileName || target.fileName || "";
  target.mime = payload.mime || target.mime || "image/png";
  delete target.generatedAssetId;
  delete target.generationPrompt;
  delete target.outputPath;
  // 放入的图带参考图清单(上一轮 CanvasFlow.References)时点亮还原入口;换成了没有流程信息的图则同步熄灭
  if (workflowReferencesFromMeta(readGenerationMetadataFromPng(payload.image) || {}).length) target.hasWorkflowMeta = true;
  else delete target.hasWorkflowMeta;
  await externalizeImageField(target, "generatedImage", "generatedAssetId", target.fileName);
}

// 拖图片节点到空 AI 绘图节点松开 = 结果放回节点内部(演示截图用),外部独立图片节点删除、连线一并清理,Ctrl+Z 可整体撤销
async function injectImageIntoAiNode(target, source) {
  const reference = nodeImageReference(source);
  if (!target || target.type !== "ai-image" || target.generating || !reference) return;
  try {
    const image = await materializeReferenceImage(reference);
    if (!/^data:image/.test(String(image || ""))) throw new Error("原图无法读取");
    await injectImageIntoAiPreview(target, { image, fileName: source.fileName, mime: source.mime });
    state.nodes = state.nodes.filter(node => node.id !== source.id);
    state.edges = state.edges.filter(edge => edge.from.node !== source.id && edge.to.node !== source.id);
    state.selected.delete(source.id);
    state.selected.add(target.id);
    commitCanvasEdit();
    toast("已把图片放回 AI 节点内部（Ctrl+Z 可撤销）");
    console.log("[AI节点置入] 结果图已放回节点预览", { targetId: target.id, removedId: source.id });
  } catch (error) {
    console.error("[AI节点置入] 失败", error);
    toast(`放回 AI 节点失败：${error.message || "图片无法读取"}`);
    render();
  }
}

// 文字节点按换行拆分:每个非空行一个文字节点,首个留在原节点,其余在右侧排成一列
function splitTextNodeByLines(node) {
  const lines = String(node.text || "").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (lines.length < 2) {
    toast("文字没有多个非空行，无法拆分");
    return;
  }
  node.text = lines[0];
  lines.slice(1).forEach((line, index) => {
    const textNode = addNode("text", node.x + node.w + 40, node.y + index * (node.h + 24), false);
    textNode.text = line;
  });
  commitCanvasEdit();
  toast(`已按换行拆分为 ${lines.length} 个文字节点`);
}

function edgeHitPoints(a, b) {
  const g = edgeGeometry(a, b);
  if (g.type !== "polyline") return edgeSamplePoints(a, b);
  const points = [];
  for (let i = 0; i < g.points.length - 1; i++) {
    const p = g.points[i];
    const q = g.points[i + 1];
    const steps = Math.max(1, Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / 16));
    for (let s = 0; s < steps; s++) points.push({ x: p.x + (q.x - p.x) * s / steps, y: p.y + (q.y - p.y) * s / steps });
  }
  points.push(g.points[g.points.length - 1]);
  return points;
}

function setEdgeDropNodeHint(nodeId) {
  els.nodes.querySelectorAll(".node.edge-drop-armed").forEach(element => {
    if (element.dataset.id !== nodeId) element.classList.remove("edge-drop-armed");
  });
  if (!nodeId) return;
  els.nodes.querySelector(`.node[data-id="${CSS.escape(nodeId)}"]`)?.classList.add("edge-drop-armed");
}

function clearEdgeDropHover() {
  if (edgeDwellTimer) {
    window.clearTimeout(edgeDwellTimer);
    edgeDwellTimer = 0;
  }
  edgeDropArmed = false;
  setEdgeDropNodeHint("");
  if (!edgeDropTargetId) return;
  edgeDropTargetId = "";
  scheduleInteractiveRender({ edges: true });
}

function armEdgeDropTarget() {
  edgeDwellTimer = 0;
  edgeDropArmed = true;
  setEdgeDropNodeHint(drag?.original[0]?.id || "");
  scheduleInteractiveRender({ edges: true });
}

function updateEdgeDropHover(dragState) {
  if (!dragState?.moved || dragState.original.length !== 1 || compositeHoverReady) return clearEdgeDropHover();
  const source = findNode(dragState.original[0].id);
  if (!edgeInsertableNode(source)) return clearEdgeDropHover();
  const margin = 10;
  const centerX = source.x + source.w / 2;
  const centerY = source.y + source.h / 2;
  let bestEdgeId = "";
  let bestDistance = Infinity;
  for (const edge of state.edges) {
    if (edge.from.node === source.id || edge.to.node === source.id) continue;
    const a = findNode(edge.from.node);
    const b = findNode(edge.to.node);
    if (!a || !b) continue;
    for (const p of edgeHitPoints(a, b)) {
      if (p.x < source.x - margin || p.x > source.x + source.w + margin || p.y < source.y - margin || p.y > source.y + source.h + margin) continue;
      const distance = Math.hypot(p.x - centerX, p.y - centerY);
      if (distance < bestDistance) { bestDistance = distance; bestEdgeId = edge.id; }
    }
  }
  if (bestEdgeId !== edgeDropTargetId) {
    if (edgeDwellTimer) {
      window.clearTimeout(edgeDwellTimer);
      edgeDwellTimer = 0;
    }
    edgeDropTargetId = bestEdgeId;
    edgeDropArmed = false;
    setEdgeDropNodeHint("");
    if (bestEdgeId) edgeDwellTimer = window.setTimeout(armEdgeDropTarget, EDGE_DROP_DWELL_MS);
    scheduleInteractiveRender({ edges: true });
  } else if (bestEdgeId) {
  }
}

function armNodeRelease() {
  nodeHoldTimer = 0;
  if (!drag || drag.type !== "nodes" || drag.moved || drag.original.length !== 1) return;
  const nodeId = drag.original[0].id;
  const ins = state.edges.filter(e => e.to.node === nodeId);
  const outs = state.edges.filter(e => e.from.node === nodeId);
  if (!ins.length && !outs.length) return;
  nodeReleaseTargetId = nodeId;
  nodeReleaseBridged = ins.length > 0 && outs.length > 0;
  const element = els.nodes.querySelector(`.node[data-id="${CSS.escape(nodeId)}"]`);
  element?.classList.add("edge-release-armed");
  element?.classList.toggle("edge-release-bridge", nodeReleaseBridged);
  scheduleInteractiveRender({ edges: true });
}

function clearNodeRelease() {
  if (nodeHoldTimer) {
    window.clearTimeout(nodeHoldTimer);
    nodeHoldTimer = 0;
  }
  if (!nodeReleaseTargetId) return;
  nodeReleaseTargetId = "";
  nodeReleaseBridged = false;
  els.nodes.querySelectorAll(".node.edge-release-armed").forEach(element => {
    element.classList.remove("edge-release-armed");
    element.classList.remove("edge-release-bridge");
  });
  scheduleInteractiveRender({ edges: true });
}

function findNearbyInputNode(clientX, clientY) {
  const directPort = document.elementFromPoint(clientX, clientY)?.closest?.(".port.in");
  if (directPort) {
    const nodeEl = directPort.closest(".node");
    return nodeEl ? findNode(nodeEl.dataset.id) : null;
  }
  let best = null;
  let bestDistance = Infinity;
  for (const port of els.nodes.querySelectorAll(".port.in")) {
    const rect = port.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const distance = Math.hypot(clientX - cx, clientY - cy);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = port;
    }
  }
  if (!best || bestDistance > CONNECT_SNAP_RADIUS) return null;
  const nodeEl = best.closest(".node");
  return nodeEl ? findNode(nodeEl.dataset.id) : null;
}

function normalizedRect(a, b) {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

function intersects(a, b) {
  return a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;
}

function canvasBoxSelection(start, end) {
  const rect = normalizedRect(start, end);
  return new Set(state.nodes.filter(node => intersects(rect, canvasGroupNodeRect(node))
    && !(node.canvasGroupId && canvasGroupIsCollapsed(node.canvasGroupId))).map(node => node.id));
}

function updateSelectionBox() {
  const r = normalizedRect(selectionDraft.start, selectionDraft.end);
  els.selectionBox.classList.remove("hidden");
  Object.assign(els.selectionBox.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
}

function bindViewportGestures() {
  els.viewport.addEventListener("wheel", ev => {
    if (ev.target.closest(".palette-widget")) return;
    ev.preventDefault();
    clearNodeRelease();
    const before = screenToWorld(ev.clientX, ev.clientY);
    const factor = ev.deltaY < 0 ? 1.08 : .92;
    state.view.scale = Math.max(CANVAS_MIN_SCALE, Math.min(CANVAS_MAX_SCALE, state.view.scale * factor));
    const r = els.viewport.getBoundingClientRect();
    state.view.x = ev.clientX - r.left - before.x * state.view.scale;
    state.view.y = ev.clientY - r.top - before.y * state.view.scale;
    scheduleViewPersistence();
    scheduleInteractiveRender({ view: true, minimap: true });
  }, { passive: false });

  els.viewport.addEventListener("mousedown", ev => {
    if (ev.target.closest(".node-group-rename-input, .node-group-rename")) return;
    hideMenu();
    els.projectMenu.classList.add("hidden");
    if (ev.target.closest(".minimap-panel")) return;
    lastPointerWorld = screenToWorld(ev.clientX, ev.clientY);
    // 标注编辑中的点击/拖拽属于原生文本操作（定位光标、选字）：
    // plaintext-only 不匹配下方 [contenteditable='true'] 守卫，放行会走到空白画布分支——
    // els.viewport.focus() 抢焦点触发 focusout 立即提交编辑，还会启动框选把选字变成拉框
    if (ev.target.closest(".canvas-annotation.is-editing")) return;
    if (state.selectedAnnotationId) {
      state.selectedAnnotationId = "";
      syncAnnotationSelectionClasses();
    }
    if (altDown && ev.button === 0 && !ev.target.closest(".minimap-panel") && !ev.target.closest("textarea,button,input,select,video,[contenteditable='true'],[data-role='text-inline-edit']")) {
      ev.preventDefault();
      cutStroke = { points: [screenToWorld(ev.clientX, ev.clientY)] };
      return;
    }
    if (ev.target.closest(".edge-hit")) return; // 点击连线不做任何操作，交给 dblclick / contextmenu
    const port = ev.target.closest(".port");
    const nodeEl = ev.target.closest(".node");
    const interactive = ev.target.closest("textarea,button,input,select,video,summary,[contenteditable='true'],[data-role='text-inline-edit']");
    if (!interactive) els.viewport.focus();
    if (port && port.dataset.port === "out") {
      const node = findNode(nodeEl.dataset.id);
      connectDraft = { from: node.id, start: portPoint(node, "out"), end: screenToWorld(ev.clientX, ev.clientY) };
      renderEdges();
      return;
    }
    if (nodeEl && ev.target.closest(".resize-handle")) {
      const id = nodeEl.dataset.id;
      const node = findNode(id);
      if (!node) return;
      selectCanvasNode(id, ev.shiftKey);
      drag = { type: "resize", nodeId: id, sx: ev.clientX, sy: ev.clientY, sw: node.w, sh: node.h };
      syncSelectedNodeClasses();
      return;
    }
    if (nodeEl && interactive) {
      const id = nodeEl.dataset.id;
      selectCanvasNode(id, ev.shiftKey);
      return;
    }
    if (nodeEl && ev.button === 0) {
      const id = nodeEl.dataset.id;
      selectCanvasNode(id, ev.shiftKey);
      const start = screenToWorld(ev.clientX, ev.clientY);
      const nodes = selectedNodes();
      drag = { type: "nodes", start, moved: false, original: nodes.map(n => ({ id: n.id, x: n.x, y: n.y })), groupFrames: canvasDragGroupFrames(nodes) };
      // Keep the preview element alive so a real mouse double-click can reach it.
      // Rebuilding the node here would discard the first click's DOM target.
      clearNodeRelease();
      nodeHoldTimer = window.setTimeout(armNodeRelease, NODE_RELEASE_HOLD_MS);
      syncSelectedNodeClasses();
      return;
    }
    if (spaceDown || ev.button === 1) {
      drag = { type: "pan", sx: ev.clientX, sy: ev.clientY, vx: state.view.x, vy: state.view.y };
      return;
    }
    const groupFrame = ev.target.closest(".node-group-frame");
    if (groupFrame && ev.button === 0) {
      const groupAction = ev.target.closest("[data-group-action]");
      if (groupAction) {
        ev.preventDefault(); ev.stopPropagation();
        const action = groupAction.dataset.groupAction;
        if (action === "stop") stopCanvasGroup(groupFrame.dataset.groupId);
        else if (action === "collapse") toggleCanvasGroupCollapse(groupFrame.dataset.groupId, true);
        else if (action === "expand") toggleCanvasGroupCollapse(groupFrame.dataset.groupId, false);
        else if (action === "ungroup") {
          // 头部按钮点击走不到组选择的 pointerdown 分支,先补选中再取消编组
          state.selected = new Set(canvasGroupMembers(groupFrame.dataset.groupId).map(node => node.id));
          ungroupCanvasSelection();
        }
        else runCanvasGroup(groupFrame.dataset.groupId);
        return;
      }
      const nodes = selectCanvasFrameForDrag(groupFrame.dataset.groupId);
      if (nodes.length < 2) return;
      ev.preventDefault();
      drag = { type: "canvas-group", start: screenToWorld(ev.clientX, ev.clientY), moved: false, original: nodes.map(node => ({ id: node.id, x: node.x, y: node.y })), groupFrames: canvasDragGroupFrames(nodes) };
      selectionDraft = null;
      els.selectionBox.classList.add("hidden");
      clearNodeRelease();
      clearCompositeHover();
      clearEdgeDropHover();
      syncSelectedNodeClasses();
      return;
    }
    if (ev.button === 0) {
      const p = screenToWorld(ev.clientX, ev.clientY);
      state.selected.clear();
      state.selectedCanvasGroupId = "";
      selectionDraft = { start: p, end: p };
      updateSelectionBox();
      syncSelectedNodeClasses();
    }
  });

  window.addEventListener("mousemove", ev => {
    lastPointerClient = { x: ev.clientX, y: ev.clientY };
    if (ev.target.closest?.("#viewport")) lastPointerWorld = screenToWorld(ev.clientX, ev.clientY);
    if (cutStroke) {
      const p = screenToWorld(ev.clientX, ev.clientY);
      const pts = cutStroke.points;
      const last = pts[pts.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) > 4 / state.view.scale) {
        pts.push(p);
        renderCutStroke();
      }
      return;
    }
    if (connectDraft) {
      connectDraft.end = screenToWorld(ev.clientX, ev.clientY);
      scheduleInteractiveRender({ edges: true });
    }
    if (drag?.type === "resize") {
      const node = findNode(drag.nodeId);
      if (node) {
        const scale = state.view.scale;
        const minWidth = NODE_TYPES[node.type]?.minWidth ?? 180;
        const width = Math.max(minWidth, drag.sw + (ev.clientX - drag.sx) / scale);
        const minHeight = NODE_TYPES[node.type]?.minHeight ?? 120;
        const height = Math.max(minHeight, drag.sh + (ev.clientY - drag.sy) / scale);
        drag.blockedGroups = new Set();
        const movingIds = new Set([node.id]);
        // 编组成员放大同样会撑开外框，因此扩张要受组外节点限制；缩小不受限，可随时回缩
        const widthDelta = width - node.w;
        node.w += widthDelta > 0 ? constrainCanvasGroupDelta([node], "x", widthDelta, movingIds, drag.blockedGroups) : widthDelta;
        const heightDelta = height - node.h;
        node.h += heightDelta > 0 ? constrainCanvasGroupDelta([node], "y", heightDelta, movingIds, drag.blockedGroups) : heightDelta;
        const el = document.querySelector(`.node[data-id="${node.id}"]`);
        if (el) {
          el.style.width = `${node.w}px`;
          el.style.height = `${node.h}px`;
        }
        if (node.canvasGroupId) canvasGroupBounds(canvasGroupMembers(node.canvasGroupId));
        scheduleInteractiveRender({ nodes: true, edges: true, minimap: true });
      }
    } else if (drag?.type === "nodes" || drag?.type === "canvas-group") {
      const p = screenToWorld(ev.clientX, ev.clientY);
      const dx = p.x - drag.start.x, dy = p.y - drag.start.y;
      if (!drag.moved && Math.hypot(dx, dy) < 3 / state.view.scale) return;
      drag.moved = true;
      clearNodeRelease();
      moveCanvasDragNodes(drag, p);
      if (drag.type === "nodes") {
        updateCompositeHover(drag);
        updateEdgeDropHover(drag);
      }
      scheduleInteractiveRender({ nodes: true, edges: true, minimap: true });
    } else if (drag?.type === "pan") {
      state.view.x = drag.vx + ev.clientX - drag.sx;
      state.view.y = drag.vy + ev.clientY - drag.sy;
      scheduleInteractiveRender({ view: true, minimap: true });
    } else if (drag?.type === "annotation") {
      const dx = ev.clientX - drag.sx, dy = ev.clientY - drag.sy;
      if (!drag.moved && Math.hypot(dx, dy) < 3) return;
      drag.moved = true;
      const ann = findAnnotation(drag.id);
      if (!ann) return;
      ann.x = drag.ox + dx / state.view.scale;
      ann.y = drag.oy + dy / state.view.scale;
      syncAnnotationPositions();
    }
    if (selectionDraft) {
      selectionDraft.end = screenToWorld(ev.clientX, ev.clientY);
      updateSelectionBox();
      state.selected = canvasBoxSelection(selectionDraft.start, selectionDraft.end);
      scheduleInteractiveRender({ selection: true });
    }
  });

  window.addEventListener("mouseup", ev => {
    if (cutStroke) {
      const stroke = cutStroke;
      cutStroke = null;
      renderCutStroke();
      applyCutStroke(stroke.points);
      return;
    }
    if (connectDraft) {
      const targetNode = findNearbyInputNode(ev.clientX, ev.clientY);
      if (targetNode) addEdge(connectDraft.from, targetNode.id);
      connectDraft = null;
      renderEdges();
    }
    if (drag?.type === "resize") { render(); pushHistory(); }
    if (drag?.type === "canvas-group" && drag.moved) pushHistory();
    let compositeRequest = null;
    if (drag?.type === "nodes" && compositeHoverReady && compositeHoverTargetId && drag.original.length === 1) {
      const source = findNode(drag.original[0].id);
      const target = findNode(compositeHoverTargetId);
      if (source && target) {
        source.x = drag.original[0].x;
        source.y = drag.original[0].y;
        // 文字节点重合=合并文案;图片拖到空 AI 绘图节点=放回内部预览;图片照旧打开叠放编辑
        compositeRequest = {
          source,
          target,
          textMerge: source.type === "text" && target.type === "text",
          aiInject: source.type === "image" && aiPreviewInjectTarget(target),
        };
        render();
      }
    } else if (drag?.type === "nodes") {
      if (nodeReleaseTargetId) {
        const nodeId = nodeReleaseTargetId;
        const removed = state.edges.filter(e => e.from.node === nodeId || e.to.node === nodeId);
        const ins = removed.filter(e => e.to.node === nodeId);
        const outs = removed.filter(e => e.from.node === nodeId);
        clearNodeRelease();
        if (removed.length) {
          // 隔离语义与 Alt 划线切线一致:被切断的 入边×出边 链路重新桥接,跳过自环与重复
          state.edges = state.edges.filter(e => !removed.includes(e));
          const bridged = bridgeCutEdges(ins, outs);
          commitCanvasEdit();
          console.log("[长按隔离] 节点已从连线中隔离", { nodeId, removed: removed.length, bridged });
          toast(bridged ? `已隔离节点，前后连线已接通（断开 ${removed.length} 条）` : `已解除该节点的 ${removed.length} 条连线`);
        }
      } else {
        const dropEdgeId = edgeDropArmed ? edgeDropTargetId : "";
        const draggedNodeId = drag.original[0]?.id;
        clearEdgeDropHover();
        if (!(dropEdgeId && draggedNodeId && insertNodeIntoEdge(dropEdgeId, draggedNodeId))) pushHistory();
      }
    }
    if (drag?.type === "pan") {
      saveCurrentPage();
      persistPages();
    }
    if (drag?.type === "annotation" && drag.moved) {
      if (findAnnotation(drag.id)) pushHistory();
    }
    if (drag?.blockedGroups?.size) scheduleInteractiveRender({ nodes: true });
    clearCompositeHover();
    clearEdgeDropHover();
    clearNodeRelease();
    drag = null;
    if (compositeRequest) {
      if (compositeRequest.textMerge) {
        mergeTextNodeTexts(compositeRequest.target, compositeRequest.source);
      } else if (compositeRequest.aiInject) {
        void injectImageIntoAiNode(compositeRequest.target, compositeRequest.source);
      } else {
        console.log("[节点叠放合成] 已触发编辑", { baseNodeId: compositeRequest.target.id, placedNodeId: compositeRequest.source.id });
        void openNodeCompositeEditor(compositeRequest.target, compositeRequest.source);
      }
    }
    if (selectionDraft) {
      const end = screenToWorld(ev.clientX, ev.clientY);
      if (end.x !== selectionDraft.end.x || end.y !== selectionDraft.end.y) {
        state.selected = canvasBoxSelection(selectionDraft.start, end);
        scheduleInteractiveRender({ selection: true });
      }
      selectionDraft = null;
      els.selectionBox.classList.add("hidden");
    }
  });
}
