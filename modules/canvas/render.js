function render() {
  applySettings();
  normalizeNodeSizes();
  applyView();
  renderPageTabs();
  renderNodes();
  renderEdges();
  renderAnnotations();
  renderMinimap();
}

let interactiveRenderFrame = 0;
const interactiveRenderFlags = { view: false, nodes: false, edges: false, minimap: false, selection: false };
function scheduleInteractiveRender(flags = {}) {
  for (const key of Object.keys(interactiveRenderFlags)) interactiveRenderFlags[key] ||= !!flags[key];
  if (interactiveRenderFrame) return;
  interactiveRenderFrame = window.requestAnimationFrame(() => {
    interactiveRenderFrame = 0;
    const pending = { ...interactiveRenderFlags };
    for (const key of Object.keys(interactiveRenderFlags)) interactiveRenderFlags[key] = false;
    if (pending.view) applyView();
    if (pending.nodes) { syncNodeGeometry(); syncTextNodeScrollEdges(); }
    if (pending.selection) syncSelectedNodeClasses();
    if (pending.edges) renderEdges();
    if (pending.minimap) renderMinimap();
  });
}

function syncNodeGeometry() {
  for (const node of state.nodes) {
    const element = els.nodes.querySelector(`.node[data-id="${CSS.escape(node.id)}"]`);
    if (!element) continue;
    element.style.left = `${node.x}px`;
    element.style.top = `${node.y}px`;
    element.style.width = `${node.w}px`;
    element.style.height = `${node.h}px`;
  }
  els.nodes.querySelectorAll(".node-group-frame").forEach(frame => {
    const members = canvasGroupMembers(frame.dataset.groupId);
    if (members.length < 2) return;
    const bounds = canvasGroupBounds(members);
    frame.style.left = `${bounds.x}px`;
    frame.style.top = `${bounds.y}px`;
    // 收纳窄条宽度仍与展开外框一致（按钮位置不跳动），只有高度交给 CSS
    frame.style.width = `${bounds.w}px`;
    if (!frame.classList.contains("is-collapsed")) {
      frame.style.height = `${bounds.h}px`;
    }
    frame.classList.toggle("is-blocked", !!drag?.blockedGroups?.has(frame.dataset.groupId));
  });
}

let viewPersistTimer = 0;
function scheduleViewPersistence() {
  saveCurrentPage();
  window.clearTimeout(viewPersistTimer);
  viewPersistTimer = window.setTimeout(() => {
    viewPersistTimer = 0;
    persistPages();
  }, 220);
}

function applyView() {
  els.world.style.setProperty("--node-selection-width", `${Math.max(2, 1.5 / state.view.scale)}px`);
  els.world.style.transform = `translate(${state.view.x}px, ${state.view.y}px) scale(${state.view.scale})`;
  syncAnnotationPositions();
  updateViewportGrid();
}

let pendingNodeRenderAfterTextEdit = false;
let pendingNodeRenderAfterSelect = false;

function activeNodeTextEditor() {
  const active = document.activeElement;
  // 文字节点与对话节点正文都是常驻 textarea:输入期间推迟全量渲染,避免重建打断输入/IME;编组就地重命名输入框同享此保护
  return active?.matches?.('.node textarea[data-role="text"], .node textarea[data-role="chat-text"], .node textarea[data-role="sd-prompt"], .node textarea[data-role="sd-negative"], .node-group-rename-input') && els.nodes.contains(active) ? active : null;
}

function activeNodeSelect() {
  const active = document.activeElement;
  return active?.matches?.(".node select") && els.nodes.contains(active) ? active : null;
}

function releaseNodeSelectLock(select) {
  select?.closest?.(".node")?.classList.remove("select-menu-open");
  window.queueMicrotask(() => {
    if (activeNodeSelect() || !pendingNodeRenderAfterSelect) return;
    pendingNodeRenderAfterSelect = false;
    renderNodes({ force: true });
    renderEdges();
    renderMinimap();
  });
}

function renderNodes(options = {}) {
  if (!options.force && activeNodeTextEditor()) {
    pendingNodeRenderAfterTextEdit = true;
    return;
  }
  if (!options.force && activeNodeSelect()) {
    pendingNodeRenderAfterSelect = true;
    return;
  }
  pendingNodeRenderAfterTextEdit = false;
  pendingNodeRenderAfterSelect = false;
  els.nodes.innerHTML = "";
  // 外框先入 DOM，节点后入，保证节点始终盖在外框之上
  const canvasGroups = new Map();
  for (const node of state.nodes) {
    if (!node.canvasGroupId) continue;
    if (!canvasGroups.has(node.canvasGroupId)) canvasGroups.set(node.canvasGroupId, []);
    canvasGroups.get(node.canvasGroupId).push(node);
  }
  for (const [groupId, members] of canvasGroups) {
    if (members.length < 2) continue;
    const bounds = canvasGroupBounds(members);
    const frame = document.createElement("div");
    const selectedClass = members.every(node => state.selected.has(node.id)) ? " is-selected" : "";
    const blockedClass = drag?.blockedGroups?.has(groupId) ? " is-blocked" : "";
    const collapsed = canvasGroupIsCollapsed(groupId);
    frame.className = `node-group-frame${selectedClass}${blockedClass}${collapsed ? " is-collapsed" : ""}`;
    frame.dataset.groupId = groupId;
    // 收纳窄条高度交给 CSS（28px），宽度仍与展开外框一致——右上角收纳/运行按钮位置不跳动
    frame.style.left = `${bounds.x}px`;
    frame.style.top = `${bounds.y}px`;
    frame.style.width = `${bounds.w}px`;
    if (!collapsed) {
      frame.style.height = `${bounds.h}px`;
    }
    const groupRun = canvasGroupRuns.get(groupId);
    const groupName = String(state.canvasGroupNames?.[groupId] || "").trim();
    // 收纳时取成员中画布 x 最靠前的第一张图作小缩略图（与图片分支排序约定一致）
    const thumbSrc = collapsed
      ? [...members].sort((a, b) => (a.x - b.x) || (a.y - b.y)).map(node => node.image || node.generatedImage).find(Boolean)
      : "";
    const renameEditing = groupInlineRenameId === groupId;
    const numberedTitle = groupName.match(/^(\d{2})\s*·\s*(.+)$/);
    const pageNumber = numberedTitle ? Number(numberedTitle[1]) : 0;
    const groupTitle = renameEditing
      ? `<input type="text" class="node-group-rename-input" maxlength="40" placeholder="编组名称（留空清除）" aria-label="编组名称" value="${escapeHtml(groupInlineRenameDraft)}">`
      : `<span class="node-group-label">${numberedTitle ? `<span class="node-group-page" style="--group-page-color:var(--region-${Math.floor(Math.max(0,pageNumber-1)/3)%6+1})">${numberedTitle[1]}</span>${escapeHtml(numberedTitle[2])}` : escapeHtml(groupName || "编组")} · ${members.length} 个节点${groupRun ? " · 运行中" : ""}</span>`;
    frame.innerHTML = (thumbSrc ? `<img class="node-group-thumb" src="${thumbSrc}" alt="" draggable="false">` : "") +
      // 标题与 ✎ 同住一个定位容器：展开态整块绝对定位在左上角，收纳态转为窄条内的流式子项
      `<div class="node-group-title">${groupTitle}` +
      `<button type="button" class="node-group-rename" data-group-action="rename" aria-label="重命名编组" title="重命名编组">✎</button>` +
      `</div>` +
      // 两个按钮必须同住一个定位容器：各自绝对定位会在右上角完全重叠
      `<div class="node-group-actions">` +
      `<button type="button" class="node-group-run" data-group-action="ungroup" aria-label="取消编组" title="取消编组（保留节点与内容）">取消编组</button>` +
      `<button type="button" class="node-group-run" data-group-action="${collapsed ? "expand" : "collapse"}" aria-label="${collapsed ? "展开编组" : "收纳编组"}">${collapsed ? "展开" : "收纳"}</button>` +
      // 编组运行按钮是开发专用 UI：dev-flag.js 只在源码工作区存在，发布版 window.CANVASFLOW_DEV 为 undefined → 按钮隐藏（2026-11-14 用户要求）
      (window.CANVASFLOW_DEV ? `<button type="button" class="node-group-run" data-group-action="${groupRun ? "stop" : "run"}" aria-label="${groupRun ? "停止编组运行" : "运行整个编组"}">${groupRun ? "停止" : "运行"}</button>` : "") +
      `</div>`;
    els.nodes.appendChild(frame);
    if (renameEditing) {
      const input = frame.querySelector(".node-group-rename-input");
      if (input) {
        input.addEventListener("input", () => { groupInlineRenameDraft = input.value; });
        input.addEventListener("keydown", event => {
          // IME 组合中的 Enter 不确认（isComposing/229 双守卫，与 chat 发送同款）
          if (event.key === "Enter" && !event.isComposing && event.keyCode !== 229) { event.preventDefault(); commitCanvasGroupRename(input.value); }
          else if (event.key === "Escape") { groupInlineRenameId = ""; groupInlineRenameDraft = ""; renderNodes(); }
          event.stopPropagation();
        });
        // 焦点移向画布节点内部控件时不立即确认重建（避免吞点击，同 textarea 失焦冲刷的规避）；焦点去别处则就地确认
        input.addEventListener("focusout", event => {
          if (event.relatedTarget && els.nodes.contains(event.relatedTarget) && event.relatedTarget.closest(".node")) return;
          commitCanvasGroupRename(input.value);
        });
        input.focus();
        input.select();
      }
    }
  }
  for (const node of state.nodes) {
    const div = document.createElement("div");
    const progressClass = (node.type === "ai-image" || node.type === "angle-image") && node._aiProgress ? `ai-status-${node._aiProgress.status}` : "";
    const variableInvalid = node.type === "variable" && (normalizeVariableNode(node), node.variableRows.some(row => resolvedVariableRow(row).invalid));
    div.className = `node ${node.type} ${progressClass} ${variableInvalid ? "variable-invalid" : ""} ${node.disabled ? "disabled" : ""} ${state.selected.has(node.id) ? "selected" : ""} ${node.canvasGroupId && canvasGroupIsCollapsed(node.canvasGroupId) ? "is-group-collapsed" : ""} ${compositeHoverReady && compositeHoverTargetId === node.id ? "composite-drop-ready" : ""} ${nodeReleaseTargetId === node.id ? (nodeReleaseBridged ? "edge-release-armed edge-release-bridge" : "edge-release-armed") : ""}`;
    div.dataset.id = node.id;
    div.draggable = false;
    div.style.left = `${node.x}px`;
    div.style.top = `${node.y}px`;
    div.style.width = `${node.w}px`;
    div.style.height = `${node.h}px`;
    if (Number(node._portAnchorY) > 0) div.style.setProperty("--port-anchor-y", `${node._portAnchorY}px`);
    div.innerHTML = nodeTemplate(node);
    els.nodes.appendChild(div);
  }
  syncContentDrivenNodeHeights();
  syncTextNodeScrollEdges();
  els.nodes.querySelectorAll(".node.chat .chat-messages").forEach(list => { list.scrollTop = list.scrollHeight; });
  if (expandedChatNodeId) renderChatWorkspace();
}

let autoSizePersistTimer = 0;
function syncContentDrivenNodeHeights() {
  let changed = false;
  els.nodes.querySelectorAll(".node").forEach(nodeElement => {
    const node = findNode(nodeElement.dataset.id);
    // 文字节点与对话节点高度固定:对话节点历史区内部滚动,不随内容撑高
    if (!node || node.type === "text" || node.type === "chat" || node.type === "palette") return;
    const head = nodeElement.querySelector(":scope > .node-head");
    const body = nodeElement.querySelector(":scope > .node-body");
    if (!body) return;
    const bodyStyle = getComputedStyle(body);
    const bodyPadding = (parseFloat(bodyStyle.paddingTop) || 0) + (parseFloat(bodyStyle.paddingBottom) || 0);
    const desiredHeight = Math.max(88, Math.ceil((head?.offsetHeight || 0) + body.scrollHeight + 2));
    if (node._portAnchorY !== undefined) {
      // 旧「隐藏节点名称」功能的端口锚点残留，随功能删除就地清理
      node._portAnchorY = undefined;
      nodeElement.style.removeProperty("--port-anchor-y");
      changed = true;
    }
    if (Math.abs((Number(node.h) || 0) - desiredHeight) < 2) return;
    node.h = desiredHeight;
    nodeElement.style.height = `${desiredHeight}px`;
    changed = true;
  });
  if (!changed) return;
  window.clearTimeout(autoSizePersistTimer);
  autoSizePersistTimer = window.setTimeout(() => {
    saveCurrentPage();
    persistPages();
  }, 120);
}

function syncSelectedNodeClasses() {
  els.nodes.querySelectorAll(".node").forEach(nodeEl => {
    nodeEl.classList.toggle("selected", state.selected.has(nodeEl.dataset.id));
  });
  els.nodes.querySelectorAll(".node-group-frame").forEach(frame => {
    const members = canvasGroupMembers(frame.dataset.groupId);
    frame.classList.toggle("is-selected", members.length > 0 && members.every(node => state.selected.has(node.id)));
  });
}

// 在正文中原位显示变量选择；点击普通文字切回原文编辑，失焦恢复正文控件。
// select 宽度按选中项真实文字宽度计算（canvas 以 select 同款字体测量，预留 40px 内边距+余量），避免中文选值被省略号截断。
let variableChoiceMeasureCtx = null;
function variableChoiceSelectWidth(label) {
  const text = String(label || "选值");
  if (!variableChoiceMeasureCtx) variableChoiceMeasureCtx = document.createElement("canvas").getContext("2d");
  variableChoiceMeasureCtx.font = `12px "HarmonyOS Sans SC", "HarmonyOS Sans", "鸿蒙黑体", "PingFang SC", "Microsoft YaHei", sans-serif`;
  return Math.max(64, Math.ceil((variableChoiceMeasureCtx.measureText(text).width + 44) / 4) * 4);
}

function nodeTemplate(node) {
  const num = node.type === "output" ? outputNumber(node.id) : 0;
  const definition = Object.hasOwn(NODE_TYPES, node.type) ? NODE_TYPES[node.type] : null;
  const label = definition?.title;
  const title = typeof label === "function" ? label(node) : label ?? `输出节点 ${num}`;
  const inPort = `<span class="port in" data-port="in" title="输入端口"></span>`;
  const outPort = !edgeInsertableNode(node) ? "" : `<span class="port out" data-port="out" title="输出端口"></span>`;
  let body = definition ? definition.render(node) : `<div class="output-label">图片${num}</div>`;
  if ((node.type === "text" || node.type === "image") && /^https?:\/\//i.test(String(node.sourceUrl || ""))) {
    body += `<button type="button" class="node-source-link" data-role="open-source-page" title="返回发送此内容的网页" aria-label="返回原网页"><span>返回原网页</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 5h5v5M19 5l-8 8M18 13v5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg></button>`;
  }
  const hasHelp = definition?.help;
  const helpButton = hasHelp ? `<button type="button" class="node-help-button" data-role="node-help" title="查看节点功能说明" aria-label="查看${escapeHtml(title)}功能说明">?</button>` : "";
  const review = node.type==="image" && node.aiSourceNodeId && findNode(node.aiSourceNodeId)?.bookRow
    ? '<button type="button" data-role="book-review">审核</button>' : "";
  const head = node.type === "variable"
    ? `<div class="node-head variable-node-head"><span class="variable-node-title">变量节点</span></div>`
    : `<div class="node-head"><span class="node-head-title">${node.bookLabel ? escapeHtml(node.bookLabel) : title}</span><span class="node-head-actions">${node._assetIssue ? `<span class="node-asset-flag" title="${escapeHtml(node._assetIssue)}">!</span>` : ""}${node.type === "ai-image" && node.imageLinkId ? imageLinkControl(node) : ""}${review}${helpButton}</span></div>`;
  return `${inPort}${outPort}${head}<div class="node-body">${body}</div>${node.type === "palette" ? '<span class="resize-handle" title="拖拽缩放调色盘"></span>' : ""}`;
}
