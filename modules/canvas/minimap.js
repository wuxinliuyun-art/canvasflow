function renderMinimap() {
  const ctx = els.minimap.getContext("2d");
  const width = els.minimap.width;
  const height = els.minimap.height;
  const styles = getComputedStyle(els.app);
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = styles.getPropertyValue("--minimap-bg").trim();
  ctx.fillRect(0, 0, width, height);
  const bounds = contentBounds();
  const scale = Math.min((width - 10) / bounds.w, (height - 10) / bounds.h);
  const ox = 5 - bounds.x * scale;
  const oy = 5 - bounds.y * scale;
  ctx.lineWidth = 1;
  ctx.strokeStyle = styles.getPropertyValue("--minimap-line").trim();
  for (const e of state.edges) {
    const a = findNode(e.from.node), b = findNode(e.to.node);
    if (!a || !b) continue;
    if ((a.canvasGroupId && canvasGroupIsCollapsed(a.canvasGroupId)) || (b.canvasGroupId && canvasGroupIsCollapsed(b.canvasGroupId))) continue;
    const p1 = portPoint(a, "out"), p2 = portPoint(b, "in");
    const mid = (p1.x + p2.x) / 2;
    ctx.beginPath();
    ctx.moveTo(p1.x * scale + ox, p1.y * scale + oy);
    ctx.lineTo(mid * scale + ox, p1.y * scale + oy);
    ctx.lineTo(mid * scale + ox, p2.y * scale + oy);
    ctx.lineTo(p2.x * scale + ox, p2.y * scale + oy);
    ctx.stroke();
  }
  for (const n of state.nodes) {
    if (n.canvasGroupId && canvasGroupIsCollapsed(n.canvasGroupId)) continue;
    const x = n.x * scale + ox;
    const y = n.y * scale + oy;
    const w = Math.max(3, n.w * scale);
    const h = Math.max(3, n.h * scale);
    ctx.fillStyle = styles.getPropertyValue(n.disabled ? "--minimap-node-disabled" : "--minimap-node").trim();
    ctx.strokeStyle = styles.getPropertyValue("--minimap-node-outline").trim();
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x + .5, y + .5, Math.max(1, w - 1), Math.max(1, h - 1));
  }
  const viewport = els.viewport.getBoundingClientRect();
  const visibleX = -state.view.x / state.view.scale;
  const visibleY = -state.view.y / state.view.scale;
  const visibleWidth = viewport.width / state.view.scale;
  const visibleHeight = viewport.height / state.view.scale;
  const frameX = visibleX * scale + ox;
  const frameY = visibleY * scale + oy;
  const frameWidth = Math.max(4, visibleWidth * scale);
  const frameHeight = Math.max(4, visibleHeight * scale);
  ctx.fillStyle = styles.getPropertyValue("--minimap-viewport-fill").trim();
  ctx.strokeStyle = styles.getPropertyValue("--minimap-viewport-outline").trim();
  ctx.lineWidth = 1.5;
  ctx.fillRect(frameX, frameY, frameWidth, frameHeight);
  ctx.strokeRect(frameX + .75, frameY + .75, Math.max(1, frameWidth - 1.5), Math.max(1, frameHeight - 1.5));
}

function navigateFromMinimap(event) {
  const rect = els.minimap.getBoundingClientRect();
  const canvasX = (event.clientX - rect.left) * els.minimap.width / Math.max(1, rect.width);
  const canvasY = (event.clientY - rect.top) * els.minimap.height / Math.max(1, rect.height);
  const bounds = contentBounds();
  const mapScale = Math.min((els.minimap.width - 10) / bounds.w, (els.minimap.height - 10) / bounds.h);
  const mapOffsetX = 5 - bounds.x * mapScale;
  const mapOffsetY = 5 - bounds.y * mapScale;
  const worldX = (canvasX - mapOffsetX) / mapScale;
  const worldY = (canvasY - mapOffsetY) / mapScale;
  const viewport = els.viewport.getBoundingClientRect();
  state.view.x = viewport.width / 2 - worldX * state.view.scale;
  state.view.y = viewport.height / 2 - worldY * state.view.scale;
  applyView();
  renderMinimap();
}

let minimapNavigationPointer = null;

function finishMinimapNavigation(event) {
  if (minimapNavigationPointer !== event.pointerId) return;
  minimapNavigationPointer = null;
  els.minimap.classList.remove("is-navigating");
  if (els.minimap.hasPointerCapture(event.pointerId)) els.minimap.releasePointerCapture(event.pointerId);
  scheduleViewPersistence();
}

function bindMinimap() {
  els.minimap.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    minimapNavigationPointer = event.pointerId;
    els.minimap.setPointerCapture(event.pointerId);
    els.minimap.classList.add("is-navigating");
    navigateFromMinimap(event);
  });
  els.minimap.addEventListener("pointermove", event => {
    if (minimapNavigationPointer !== event.pointerId) return;
    event.preventDefault();
    navigateFromMinimap(event);
  });
  els.minimap.addEventListener("pointerup", finishMinimapNavigation);
  els.minimap.addEventListener("pointercancel", finishMinimapNavigation);
  bindMinimapSelection();
}
// ===== 小地图增强：点击选中命中节点 + Enter/Space 键盘导航 =====
// 增量叠加，不改动上方上游导航实现：按下即导航的手感保持不变；
// 阈值只用于“松开时是否选中”，不影响导航时机。组节点与普通节点同样可命中。
function minimapProjection(bounds, width, height) {
  const scale = Math.min((width - 10) / bounds.w, (height - 10) / bounds.h);
  return { scale, ox: 5 - bounds.x * scale, oy: 5 - bounds.y * scale };
}

// 小地图画布坐标命中检测：逆序取最上层节点，含 4px 容差
function minimapNodeAtPoint(nodes, point, projection) {
  const { scale, ox, oy } = projection;
  return [...nodes].reverse().find(node => {
    const x = node.x * scale + ox, y = node.y * scale + oy;
    const w = Math.max(3, node.w * scale), h = Math.max(3, node.h * scale);
    return point.x >= x - 4 && point.x <= x + w + 4 && point.y >= y - 4 && point.y <= y + h + 4;
  }) || null;
}

// 事件坐标 → 小地图画布坐标（画布属性尺寸 150×96 与 CSS 显示尺寸解耦）
function minimapEventPoint(clientX, clientY) {
  const rect = els.minimap.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  return {
    point: { x: (clientX - rect.left) * els.minimap.width / rect.width, y: (clientY - rect.top) * els.minimap.height / rect.height },
    projection: minimapProjection(contentBounds(), els.minimap.width, els.minimap.height),
  };
}

// 指针按下时记录命中候选；位移 ≥4px（CSS 像素）视为拖拽，松开不再选中
let minimapSelectCandidate = null;

function bindMinimapSelection() {
  els.minimap.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    // 上游 pointerdown 的 preventDefault 会取消“点击聚焦”这一浏览器默认动作，
    // 导致键盘导航永远拿不到焦点；这里补一次编程式聚焦（不影响上游手感，
    // 鼠标路径不触发 :focus-visible 焦点环，Tab 键盘聚焦仍显示焦点环）。
    els.minimap.focus({ preventScroll: true });
    const eventPoint = minimapEventPoint(event.clientX, event.clientY);
    minimapSelectCandidate = eventPoint ? { pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY, point: eventPoint.point, projection: eventPoint.projection, moved: false } : null;
  });
  els.minimap.addEventListener("pointermove", event => {
    if (!minimapSelectCandidate || minimapSelectCandidate.pointerId !== event.pointerId) return;
    if (Math.hypot(event.clientX - minimapSelectCandidate.clientX, event.clientY - minimapSelectCandidate.clientY) >= 4) minimapSelectCandidate.moved = true;
  });
  els.minimap.addEventListener("pointerup", event => {
    const candidate = minimapSelectCandidate;
    minimapSelectCandidate = null;
    if (!candidate || candidate.pointerId !== event.pointerId || candidate.moved) return;
    const hit = minimapNodeAtPoint(state.nodes, candidate.point, candidate.projection);
    if (!hit) return; // 空白点击：保持上游“仅导航”语义，不动选区
    state.selected = new Set([hit.id]);
    syncSelectedNodeClasses();
  });
  els.minimap.addEventListener("keydown", event => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    const selected = state.nodes.find(node => state.selected.has(node.id));
    const bounds = contentBounds();
    const target = selected
      ? { x: selected.x + selected.w / 2, y: selected.y + selected.h / 2 }
      : { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 };
    const viewRect = els.viewport.getBoundingClientRect();
    state.view.x = viewRect.width / 2 - target.x * state.view.scale;
    state.view.y = viewRect.height / 2 - target.y * state.view.scale;
    applyView();
    renderMinimap();
    scheduleViewPersistence();
  });
}
