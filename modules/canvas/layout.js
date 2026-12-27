function updateViewportGrid() {
  const size = Math.max(4, state.settings.gridSize * state.view.scale);
  const half = size / 2;
  const grid = document.getElementById("vpPatternGrid");
  const cross = document.getElementById("vpPatternCross");
  const dots = document.getElementById("vpPatternDots");
  if (!grid || !cross || !dots) return;
  // 十字模式：只保留十字所在的大格（4 格一格），十字落在大格交点；点状：每 2 格一个点
  const crossSpan = size * 4;
  const dotsSpan = size * 2;
  for (const [pattern, span] of [[grid, size], [cross, crossSpan], [dots, dotsSpan]]) {
    pattern.setAttribute("width", span);
    pattern.setAttribute("height", span);
  }
  grid.setAttribute("x", state.view.x);
  grid.setAttribute("y", state.view.y);
  cross.setAttribute("x", state.view.x - crossSpan / 2);
  cross.setAttribute("y", state.view.y - crossSpan / 2);
  dots.setAttribute("x", state.view.x - dotsSpan / 2);
  dots.setAttribute("y", state.view.y - dotsSpan / 2);
  const arm = Math.min(Math.max(size * .28, 4.5), 8);
  cross.querySelector(".vp-cross-mark").setAttribute("d", `M${(crossSpan / 2 - arm).toFixed(2)} ${(crossSpan / 2).toFixed(2)}H${(crossSpan / 2 + arm).toFixed(2)}M${(crossSpan / 2).toFixed(2)} ${(crossSpan / 2 - arm).toFixed(2)}V${(crossSpan / 2 + arm).toFixed(2)}`);
  cross.querySelector(".vp-cross-line").setAttribute("d", `M0 ${(crossSpan / 2).toFixed(2)}H${crossSpan.toFixed(2)}M${(crossSpan / 2).toFixed(2)} 0V${crossSpan.toFixed(2)}`);
  grid.querySelector(".vp-grid-line").setAttribute("d", `M0 0.5H${size.toFixed(2)}M0.5 0V${size.toFixed(2)}`);
  const dot = dots.querySelector("circle");
  dot.setAttribute("cx", dotsSpan / 2);
  dot.setAttribute("cy", dotsSpan / 2);
  dot.setAttribute("r", Math.min(Math.max(size * .05, .9), 2).toFixed(2));
}

function screenToWorld(clientX, clientY) {
  const r = els.viewport.getBoundingClientRect();
  return {
    x: (clientX - r.left - state.view.x) / state.view.scale,
    y: (clientY - r.top - state.view.y) / state.view.scale,
  };
}

function currentPasteAnchor() {
  const r = els.viewport.getBoundingClientRect();
  if (!r.width || !r.height) return lastPointerWorld;
  const sourceX = lastPointerClient?.x ?? (r.left + r.width / 2);
  const sourceY = lastPointerClient?.y ?? (r.top + r.height / 2);
  const clientX = Math.max(r.left + 20, Math.min(r.right - 40, sourceX + 16));
  const clientY = Math.max(r.top + 20, Math.min(r.bottom - 40, sourceY + 16));
  return screenToWorld(clientX, clientY);
}

function snap(v) {
  return state.settings.snap ? Math.round(v / state.settings.gridSize) * state.settings.gridSize : v;
}

// 自动对齐：把新节点贴齐附近节点的边/中心（屏幕距离容差，缩放越小容差越大）
function autoAlignPosition(x, y, w, h) {
  const tol = Math.max(4, 9 / state.view.scale);
  let bestX = null, bestXD = tol;
  let bestY = null, bestYD = tol;
  for (const other of state.nodes) {
    for (const guide of [other.x, other.x + other.w / 2, other.x + other.w]) {
      for (const mine of [x, x + w / 2, x + w]) {
        const d = Math.abs(guide - mine);
        if (d < bestXD) { bestXD = d; bestX = x + (guide - mine); }
      }
    }
    for (const guide of [other.y, other.y + other.h / 2, other.y + other.h]) {
      for (const mine of [y, y + h / 2, y + h]) {
        const d = Math.abs(guide - mine);
        if (d < bestYD) { bestYD = d; bestY = y + (guide - mine); }
      }
    }
  }
  return { x: snap(bestX ?? x), y: snap(bestY ?? y) };
}

// 自动对齐：连线时按串联/并联规则排布目标节点
// 串联(源节点唯一的输出)：目标排在源节点正右侧,行中心对齐
// 并联(源节点多路输出)：所有输出目标纵向一列、等间距,整列与源节点垂直居中
function autoAlignEdgeTarget(fromNode, toNode) {
  if (!fromNode || !toNode) return;
  const COL_GAP = 80, ROW_GAP = 40;
  const targets = [...new Set(state.edges.filter(e => e.from.node === fromNode.id).map(e => e.to.node))]
    .map(findNode).filter(Boolean);
  if (!targets.includes(toNode)) targets.push(toNode);
  if (targets.length <= 1) {
    toNode.x = snap(fromNode.x + fromNode.w + COL_GAP);
    // 吸附"源中心"而不是最终 y:奇数高度节点才不会偏移半格
    toNode.y = snap(fromNode.y + fromNode.h / 2) - toNode.h / 2;
    return;
  }
  const colX = snap(fromNode.x + fromNode.w + COL_GAP);
  targets.forEach(node => { node.x = colX; });
  // 按中心 y 排序,保持既有分支的上下相对位置,新节点落在哪就插在哪
  targets.sort((a, b) => (a.y + a.h / 2) - (b.y + b.h / 2));
  const totalH = targets.reduce((sum, n) => sum + n.h, 0) + ROW_GAP * (targets.length - 1);
  // 纵向坐标不做网格吸附:吸附会破坏等间距和整列居中(见 AGENTS.md 整理节点教训)
  let cursor = fromNode.y + fromNode.h / 2 - totalH / 2;
  targets.forEach(node => {
    node.y = cursor;
    cursor += node.h + ROW_GAP;
  });
}

const NODE_PLACEMENT_GAP = 24;

function placementOverlaps(x, y, w, h, ignoredIds = new Set(), pendingNodes = []) {
  const candidate = { x: x - NODE_PLACEMENT_GAP, y: y - NODE_PLACEMENT_GAP, w: w + NODE_PLACEMENT_GAP * 2, h: h + NODE_PLACEMENT_GAP * 2 };
  return [...state.nodes, ...pendingNodes].some(node => {
    if (!node || ignoredIds.has(node.id)) return false;
    return intersects(candidate, {
      x: Number(node.x) || 0,
      y: Number(node.y) || 0,
      w: Number(node.w) || NODE_WIDTH,
      h: Number(node.h) || nodeHeightForType(node.type),
    });
  });
}

function findFreeNodePosition(x, y, w = NODE_WIDTH, h = NODE_HEIGHT, options = {}) {
  const ignoredIds = options.ignoredIds || new Set();
  const pendingNodes = options.pendingNodes || [];
  const base = { x: snap(x), y: snap(y) };
  if (!placementOverlaps(base.x, base.y, w, h, ignoredIds, pendingNodes)) return base;

  const stepX = w + NODE_PLACEMENT_GAP * 2;
  const stepY = h + NODE_PLACEMENT_GAP * 2;
  for (let ring = 1; ring <= 40; ring++) {
    const candidates = [];
    for (let gy = -ring; gy <= ring; gy++) {
      for (let gx = -ring; gx <= ring; gx++) {
        if (Math.max(Math.abs(gx), Math.abs(gy)) !== ring) continue;
        candidates.push({
          x: snap(base.x + gx * stepX),
          y: snap(base.y + gy * stepY),
          distance: Math.hypot(gx * stepX, gy * stepY),
          directionRank: gx >= 0 && gy >= 0 ? 0 : gx >= 0 ? 1 : gy >= 0 ? 2 : 3,
        });
      }
    }
    candidates.sort((a, b) => a.distance - b.distance || a.directionRank - b.directionRank || a.y - b.y || a.x - b.x);
    const free = candidates.find(candidate => !placementOverlaps(candidate.x, candidate.y, w, h, ignoredIds, pendingNodes));
    if (free) {
      console.log("[节点放置] 目标位置被占用，已自动错开放置", { requested: base, placed: { x: free.x, y: free.y }, width: w, height: h });
      return { x: free.x, y: free.y };
    }
  }
  const fallback = { x: snap(base.x + stepX * 41), y: snap(base.y + stepY * 41) };
  console.warn("[节点放置] 未在常规范围找到空位，已使用远端备用位置", { requested: base, fallback, width: w, height: h });
  return fallback;
}

// Reveal only explicitly created nodes; generated results retain their existing placement/view.
function nodeViewportRevealOffset(node, view, rect, padding = 24) {
  function axis(start, size, available) {
    const end = start + size;
    if (size > available - padding * 2) return padding - start;
    if (start < padding) return padding - start;
    if (end > available - padding) return available - padding - end;
    return 0;
  }
  return {
    x: axis(view.x + node.x * view.scale, node.w * view.scale, rect.width),
    y: axis(view.y + node.y * view.scale, node.h * view.scale, rect.height),
  };
}

function revealCreatedNode(node) {
  const rect = els.viewport.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  // Keep the newly revealed node clear of floating tools and the minimap.
  const header = document.querySelector(".topbar")?.getBoundingClientRect();
  const bottomRects = [...document.querySelectorAll(".composer-dock, .minimap-panel")]
    .map(el => el.getBoundingClientRect()).filter(r => r.width && r.height);
  const top = Math.max(0, (header?.bottom || rect.top) - rect.top);
  const bottom = Math.min(rect.height, ...bottomRects.map(r => r.top - rect.top));
  const safeRect = { width: rect.width, height: Math.max(1, bottom - top) };
  const offset = nodeViewportRevealOffset(node, { ...state.view, y: state.view.y - top }, safeRect);
  if (!offset.x && !offset.y) return;
  state.view.x += offset.x;
  state.view.y += offset.y;
  scheduleViewPersistence();
}

function contentBounds() {
  // 收纳编组的成员不计入内容范围，避免小地图/适配视图为隐藏节点留白
  const visible = state.nodes.filter(n => !(n.canvasGroupId && canvasGroupIsCollapsed(n.canvasGroupId)));
  if (!visible.length) return { x: 0, y: 0, w: 1000, h: 700 };
  const xs = visible.map(n => n.x);
  const ys = visible.map(n => n.y);
  const xe = visible.map(n => n.x + n.w);
  const ye = visible.map(n => n.y + n.h);
  const x = Math.min(...xs) - 100, y = Math.min(...ys) - 100;
  return { x, y, w: Math.max(...xe) - x + 100, h: Math.max(...ye) - y + 100 };
}

function visibleWorldCenter() {
  const r = els.viewport.getBoundingClientRect();
  return {
    x: (r.width / 2 - state.view.x) / state.view.scale,
    y: (r.height / 2 - state.view.y) / state.view.scale,
  };
}

// ===== 画布文字标注（双击空白创建；屏幕像素渲染，缩放不改变字号） =====

function tidyNodes() {
  const scope = state.selected.size ? selectedNodes() : state.nodes;
  if (!scope.length) return toast("没有需要整理的节点");
  const scopeSet = new Set(scope.map(n => n.id));
  const edges = state.edges.filter(e => scopeSet.has(e.from.node) && scopeSet.has(e.to.node));
  // 局部整理时保持选区原中心不动；全量整理时把结果放到当前视口中央，避免内容跑到一侧。
  // 选区中心必须在布局改位前记录，否则拿到的已是新位置。
  const isPartial = state.selected.size > 0 && scope.length !== state.nodes.length;
  let targetCenter;
  if (isPartial) {
    const xs = scope.map(n => n.x), ys = scope.map(n => n.y);
    const xe = scope.map(n => n.x + n.w), ye = scope.map(n => n.y + n.h);
    targetCenter = { x: (Math.min(...xs) + Math.max(...xe)) / 2, y: (Math.min(...ys) + Math.max(...ye)) / 2 };
  } else {
    targetCenter = visibleWorldCenter();
  }

  const depths = new Map();
  const visit = (nodeId, stack = new Set()) => {
    if (depths.has(nodeId)) return depths.get(nodeId);
    if (stack.has(nodeId)) return 0;
    stack.add(nodeId);
    const incoming = edges.filter(e => e.to.node === nodeId);
    const depth = incoming.length ? Math.max(...incoming.map(e => visit(e.from.node, stack) + 1)) : 0;
    stack.delete(nodeId);
    depths.set(nodeId, depth);
    return depth;
  };
  scope.forEach(n => visit(n.id));
  const neighbors = new Map(scope.map(node => [node.id, new Set()]));
  edges.forEach(edge => {
    neighbors.get(edge.from.node)?.add(edge.to.node);
    neighbors.get(edge.to.node)?.add(edge.from.node);
  });
  const components = [];
  const seen = new Set();
  scope
    .slice()
    .sort((a, b) => a.created - b.created)
    .forEach(start => {
      if (seen.has(start.id)) return;
      const component = [];
      const queue = [start.id];
      seen.add(start.id);
      while (queue.length) {
        const id = queue.shift();
        const node = findNode(id);
        if (node) component.push(node);
        for (const nextId of neighbors.get(id) || []) {
          if (seen.has(nextId)) continue;
          seen.add(nextId);
          queue.push(nextId);
        }
      }
      components.push(component);
    });

  // 行式布局：同一条链上的节点排在同一行，行距由该行最高的节点决定，列宽由该层最宽的节点决定。
  const successors = new Map(scope.map(node => [node.id, []]));
  edges.forEach(edge => successors.get(edge.from.node)?.push(edge.to.node));
  const columnWidths = new Map();
  scope.forEach(node => {
    const depth = depths.get(node.id) || 0;
    columnWidths.set(depth, Math.max(columnWidths.get(depth) || 0, node.w));
  });
  const columnX = new Map();
  let nextColumnX = 0;
  [...columnWidths.keys()].sort((a, b) => a - b).forEach(depth => {
    columnX.set(depth, nextColumnX);
    nextColumnX += columnWidths.get(depth) + 80;
  });
  const sourceIds = new Set(scope.map(n => n.id));
  edges.forEach(e => sourceIds.delete(e.to.node));

  let nextGroupY = 0;
  components.forEach(component => {
    const rows = [];
    const rowOf = new Map();
    const newRow = () => { rows.push([]); return rows.length - 1; };
    const walk = (nodeId, row) => {
      if (rowOf.has(nodeId)) return;
      rowOf.set(nodeId, row);
      rows[row].push(nodeId);
      const next = (successors.get(nodeId) || [])
        .slice()
        .sort((a, b) => (findNode(a)?.created || 0) - (findNode(b)?.created || 0));
      next.forEach((id, index) => {
        if (rowOf.has(id)) return;
        walk(id, index === 0 ? row : newRow());
      });
    };
    component
      .slice()
      .sort((a, b) => a.created - b.created)
      .forEach(node => {
        if (sourceIds.has(node.id)) walk(node.id, newRow());
      });
    component.forEach(node => {
      if (!rowOf.has(node.id)) walk(node.id, newRow());
    });

    const rowHeights = rows.map(ids => Math.max(...ids.map(id => findNode(id)?.h || 0)));
    const rowYs = [];
    let rowCursor = 0;
    rows.forEach((ids, row) => { rowYs[row] = rowCursor; rowCursor += rowHeights[row] + 40; });
    rows.forEach((ids, row) => ids.forEach(id => {
      const node = findNode(id);
      node.x = snap(columnX.get(depths.get(id) || 0));
      // 吸附行中心而不是逐节点吸附，保证同一条链的节点中心严格对齐
      node.y = snap(nextGroupY + rowYs[row] + rowHeights[row] / 2) - node.h / 2;
    }));
    nextGroupY = nextGroupY + rowCursor - 40 + 80;
  });

  const bx = Math.min(...scope.map(n => n.x)), by = Math.min(...scope.map(n => n.y));
  const bx2 = Math.max(...scope.map(n => n.x + n.w)), by2 = Math.max(...scope.map(n => n.y + n.h));
  // 偏移量吸附网格即可；节点坐标不能二次吸附，否则奇数高度节点会被挪偏、破坏行中心对齐
  const dx = snap(targetCenter.x - (bx + bx2) / 2);
  const dy = snap(targetCenter.y - (by + by2) / 2);
  scope.forEach(n => { n.x += dx; n.y += dy; });

  commitCanvasEdit();
  toast(isPartial ? `已整理选中的 ${scope.length} 个节点` : "已整理节点");
}

function autoAddAiNodes() {
  const isSource = node => node.type !== "output" && node.type !== "ai-image" && !node.disabled;
  const selected = state.nodes.filter(node => state.selected.has(node.id) && isSource(node));
  const sources = (selected.length ? selected : state.nodes.filter(isSource))
    .sort((a, b) => a.x - b.x || a.y - b.y || a.created - b.created);
  if (!sources.length) return toast("没有需要连接的节点");

  const sourceIds = new Set(sources.map(node => node.id));
  const replacedEdges = state.edges.filter(edge => sourceIds.has(edge.from.node) && sourceIds.has(edge.to.node));
  replaceInternalChain(sources, sourceIds);

  const terminal = sources[sources.length - 1];
  const aiNode = addNode("ai-image", snap(terminal.x + 330), snap(terminal.y), false);
  normalizeAiNodeSettings(aiNode);
  state.edges.push(canvasEdge(terminal.id, aiNode.id, ""));
  state.selected = new Set([aiNode.id]);
  refreshAiPrompt(aiNode.id);
  commitCanvasEdit();
  console.log("[一键连接] 已按画布位置创建单链", {
    sourceIds: sources.map(node => node.id),
    aiNodeId: aiNode.id,
    replacedEdges: replacedEdges.length,
  });
  toast(`已依次连接 ${sources.length} 个节点并添加 1 个 AI 绘图节点`);
}

function connectSelectionInSequence() {
  const selectedSources = state.nodes
    .filter(n => state.selected.has(n.id) && (!n.disabled && (n.type === "text" || n.type === "variable" || n.type === "image" || n.type === "ai-image")));
  const byCanvasOrder = (a, b) => a.x - b.x || a.y - b.y || a.created - b.created;
  const sources = selectedSources.sort(byCanvasOrder);
  if (sources.length < 2) return toast("请至少选择 2 个文字、变量、图片或 AI 绘图节点");

  const selectedIds = new Set(sources.map(n => n.id));
  const desiredPairs = new Set();
  for (let i = 0; i < sources.length - 1; i++) {
    desiredPairs.add(`${sources[i].id}>${sources[i + 1].id}`);
  }

  const internalEdges = state.edges.filter(e => selectedIds.has(e.from.node) && selectedIds.has(e.to.node));
  const currentPairs = new Set(internalEdges.map(e => `${e.from.node}>${e.to.node}`));
  const alreadyConnected = internalEdges.length === desiredPairs.size
    && currentPairs.size === desiredPairs.size
    && [...desiredPairs].every(pair => currentPairs.has(pair));
  if (alreadyConnected) return toast("所选节点已经依次连接");

  replaceInternalChain(sources, selectedIds);
  commitCanvasEdit();
  console.log("[依次连接] 已按画布顺序重建单链", { sourceIds: sources.map(n => n.id), replacedEdges: internalEdges.length, addedEdges: sources.length - 1 });
  toast(`已依次连接 ${sources.length} 个节点`);
}
