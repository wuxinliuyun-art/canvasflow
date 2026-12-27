// ===== PR-5 图片批注编辑层：图片节点内编辑点位/矩形批注 =====
// 图钉与定位图共用同一套归一化坐标（0–1，相对图片显示区域）与 ① 序号（CanvasFlowImageAnnotations.number），
// 保证画布标记位置与最终定位图标记一致。编辑态是视图状态（不进撤销栈），数据增删改才 pushHistory。

function annotationModule() {
  return window.CanvasFlowImageAnnotations || null;
}

async function startImageAnnotationEditor(node) {
  if (!node || node.type !== "image" || (!node.image && !node.imageAssetId)) return;
  if (!annotationModule()) { toast("批注模块尚未加载，请刷新页面后重试"); return; }
  if (!node.image) { toast("该节点没有可显示的图片"); return; }
  let src = node.image;
  try {
    // 桌面素材迁移后节点里是缩略图，换回原图定位更准；读不到就用节点现显图
    const original = await materializeReferenceImage(nodeImageReference(node));
    if (original) src = original;
  } catch (error) { /* 忽略，用 node.image */ }
  lightboxAnnotationNodeId = node.id;
  lightboxImages = [src];
  lightboxIdx = 0;
  lightboxSourceNodeId = ""; // 批注模式不提供画笔入口
  updateLightboxImage();
  els.lightbox.classList.remove("hidden");
  els.lightbox.classList.add("is-annotating");
  els.lightboxAnnotationSurface.classList.remove("hidden");
  els.lightboxAnnotationPanel.classList.remove("hidden");
  renderLightboxAnnotation();
}

function exitLightboxAnnotation() {
  if (!lightboxAnnotationNodeId) return;
  lightboxAnnotationNodeId = "";
  els.lightbox.classList.remove("is-annotating");
  els.lightboxAnnotationSurface.classList.add("hidden");
  els.lightboxAnnotationSurface.innerHTML = "";
  els.lightboxAnnotationPanel.classList.add("hidden");
}

function lightboxAnnotationNode() {
  return lightboxAnnotationNodeId ? findNode(lightboxAnnotationNodeId) : null;
}

// 关闭灯箱前冲刷正在输入的批注内容（display:none 不一定触发 focusout）
function flushLightboxAnnotationDraft() {
  if (!lightboxAnnotationNodeId) return;
  const active = document.activeElement;
  if (active?.dataset?.role === "annotation-content" && els.lightboxAnnotationList.contains(active)) {
    saveAnnotationContent(lightboxAnnotationNode(), active.dataset.annotationId, active.value);
  }
}

// 操作面图钉：与发送定位图同一坐标语义（0–1 相对图片显示区）；点位 left/top 用 clamp
// 做边界内偏移（锚点数据不改动），矩形坐标已钳制在 0–1 且 border-box 天然不出界。
function lightboxAnnotationPinMarkup(item) {
  const pct = v => Math.round(v * 1000) / 10;
  const rect = item.type === "rectangle" ? `width:${pct(item.coordinates.width)}%;height:${pct(item.coordinates.height)}%;` : "";
  const left = item.type === "rectangle" ? `${pct(item.coordinates.x)}%` : `clamp(11px, ${pct(item.coordinates.x)}%, calc(100% - 11px))`;
  const top = item.type === "rectangle" ? `${pct(item.coordinates.y)}%` : `clamp(11px, ${pct(item.coordinates.y)}%, calc(100% - 11px))`;
  return `<div class="image-annotation-pin ${item.type}" data-role="annotation-pin" data-annotation-id="${escapeHtml(item.annotationId)}" style="left:${left};top:${top};${rect}">
    <span class="annotation-pin-number" aria-hidden="true">${annotationModule().number(item.index)}</span>
    <button type="button" class="annotation-pin-delete" data-role="annotation-delete" data-annotation-id="${escapeHtml(item.annotationId)}" aria-label="删除批注${item.index}">×</button>
  </div>`;
}

// 右侧面板行：序号 + 内容输入 + 删除。内容在面板填写（大图上只做定位），输入过程不重渲染。
function lightboxAnnotationRowMarkup(item) {
  return `<div class="lightbox-annotation-row" data-annotation-id="${escapeHtml(item.annotationId)}">
    <span class="annotation-pin-number" aria-hidden="true">${annotationModule().number(item.index)}</span>
    <textarea data-role="annotation-content" data-annotation-id="${escapeHtml(item.annotationId)}" rows="2" placeholder="批注内容（可留空）">${escapeHtml(item.content)}</textarea>
    <button type="button" class="annotation-pin-delete" data-role="annotation-delete" data-annotation-id="${escapeHtml(item.annotationId)}" aria-label="删除批注${item.index}">×</button>
  </div>`;
}

function renderLightboxAnnotation() {
  const mod = annotationModule();
  const node = lightboxAnnotationNode();
  if (!mod || !node) return;
  const items = mod.readNodeAnnotations(node);
  els.lightboxAnnotationSurface.innerHTML = items.map(lightboxAnnotationPinMarkup).join("");
  els.lightboxAnnotationList.innerHTML = items.length
    ? items.map(lightboxAnnotationRowMarkup).join("")
    : `<p class="annotation-empty">暂无批注：点击图片添加点位，拖拽框选区域</p>`;
  positionLightboxAnnotationSurface();
}

// 操作面对齐灯箱大图：.lightbox-img 元素框即图片实际显示区（max-width/height 保比例，元素内无留白）。
function positionLightboxAnnotationSurface() {
  if (!lightboxAnnotationNodeId) return;
  const img = els.lightboxImg;
  if (!img.naturalWidth) return; // 图片尚未加载完成，load 事件会再次定位
  const host = els.lightbox.getBoundingClientRect();
  const rect = img.getBoundingClientRect();
  const surface = els.lightboxAnnotationSurface;
  surface.style.left = `${Math.round(rect.left - host.left)}px`;
  surface.style.top = `${Math.round(rect.top - host.top)}px`;
  surface.style.width = `${Math.round(rect.width)}px`;
  surface.style.height = `${Math.round(rect.height)}px`;
}

function annotationSurfacePoint(surface, clientX, clientY) {
  const rect = surface.getBoundingClientRect();
  if (!rect.width || !rect.height) return { x: 0, y: 0 };
  return { x: (clientX - rect.left) / rect.width, y: (clientY - rect.top) / rect.height };
}

function addNodeAnnotation(node, partial) {
  const mod = annotationModule();
  if (!mod || !node) return null;
  const list = mod.readNodeAnnotations(node);
  // 新增批注一律分配全新 ID：normalize 的 legacy 回退 ID 按下标生成，删除重排后可能与既有 ID 撞车
  list.push({ annotationId: mod.makeAnnotationId(), ...partial });
  const written = mod.writeNodeAnnotations(node, list);
  return written.at(-1) || null;
}

// 保存批注内容：变更才入栈；不重渲染（输入框自身已是最新值，图钉不展示内容）
function saveAnnotationContent(node, annotationId, content) {
  const mod = annotationModule();
  if (!mod || !node || !annotationId) return false;
  const list = mod.readNodeAnnotations(node);
  const item = list.find(i => i.annotationId === annotationId);
  if (!item) return false;
  const next = String(content ?? "");
  if (item.content === next) return false;
  item.content = next;
  mod.writeNodeAnnotations(node, list);
  pushHistory();
  return true;
}

function deleteNodeAnnotation(node, annotationId) {
  const mod = annotationModule();
  if (!mod || !node || !annotationId) return;
  mod.writeNodeAnnotations(node, mod.readNodeAnnotations(node).filter(i => i.annotationId !== annotationId));
  pushHistory();
  renderLightboxAnnotation();
}

// —— 灯箱批注事件：操作面上点击=加点、拖拽=框选；按下不冒泡为画布/节点拖动 ——
let annotationDraft = null;

function annotationDraftRectEl(surface) {
  let el = surface.querySelector(".annotation-rect-draft");
  if (!el) {
    el = document.createElement("div");
    el.className = "annotation-rect-draft";
    surface.appendChild(el);
  }
  return el;
}

function updateAnnotationDraftRect(surface, start, end) {
  const el = annotationDraftRectEl(surface);
  el.style.left = `${Math.min(start.x, end.x) * 100}%`;
  el.style.top = `${Math.min(start.y, end.y) * 100}%`;
  el.style.width = `${Math.abs(end.x - start.x) * 100}%`;
  el.style.height = `${Math.abs(end.y - start.y) * 100}%`;
}

function clearAnnotationDraftRect(surface) {
  surface.querySelector(".annotation-rect-draft")?.remove();
}

function bindImageAnnotations() {
  els.lightboxAnnotationSurface.addEventListener("pointerdown", ev => {
    if (!lightboxAnnotationNodeId || ev.target.closest("[data-role='annotation-pin']")) return;
    ev.preventDefault();
    ev.stopPropagation();
    ev.currentTarget.setPointerCapture?.(ev.pointerId);
    const node = lightboxAnnotationNode();
    if (!node) return;
    annotationDraft = { node, surface: els.lightboxAnnotationSurface, startX: ev.clientX, startY: ev.clientY, startPoint: annotationSurfacePoint(els.lightboxAnnotationSurface, ev.clientX, ev.clientY), moved: false };
  });

  els.lightboxAnnotationSurface.addEventListener("pointermove", ev => {
    if (!annotationDraft) return;
    if (!annotationDraft.moved && Math.hypot(ev.clientX - annotationDraft.startX, ev.clientY - annotationDraft.startY) >= 6) annotationDraft.moved = true;
    if (annotationDraft.moved) {
      updateAnnotationDraftRect(annotationDraft.surface, annotationDraft.startPoint, annotationSurfacePoint(annotationDraft.surface, ev.clientX, ev.clientY));
    }
  });

  els.lightboxAnnotationSurface.addEventListener("pointerup", ev => {
    const draft = annotationDraft;
    annotationDraft = null;
    if (!draft) return;
    clearAnnotationDraftRect(draft.surface);
    const end = annotationSurfacePoint(draft.surface, ev.clientX, ev.clientY);
    const created = draft.moved
      ? addNodeAnnotation(draft.node, { type: "rectangle", coordinates: annotationModule().rectangleFromPoints(draft.startPoint, end), content: "" })
      : addNodeAnnotation(draft.node, { type: "point", coordinates: draft.startPoint, content: "" });
    if (created) {
      pushHistory();
      renderLightboxAnnotation();
      window.queueMicrotask(() => {
        const row = els.lightboxAnnotationList.querySelector(`[data-annotation-id="${CSS.escape(created.annotationId)}"]`);
        row?.scrollIntoView({ block: "nearest" });
        row?.querySelector("textarea")?.focus();
      });
    }
  });

  // 大图上点图钉 → 跳到右侧面板对应行；图钉上的 × 直接删除
  els.lightboxAnnotationSurface.addEventListener("click", ev => {
    const deleteBtn = ev.target.closest("[data-role='annotation-delete']");
    const pin = ev.target.closest("[data-role='annotation-pin']");
    if (!lightboxAnnotationNodeId || !pin) return;
    if (deleteBtn) {
      deleteNodeAnnotation(lightboxAnnotationNode(), deleteBtn.dataset.annotationId);
      return;
    }
    const row = els.lightboxAnnotationList.querySelector(`[data-annotation-id="${CSS.escape(pin.dataset.annotationId)}"]`);
    row?.scrollIntoView({ block: "nearest" });
    row?.querySelector("textarea")?.focus();
  });

  // 右侧面板：删除行；Enter 保存内容；失焦静默提交（输入过程不重渲染，保护 IME 与焦点）
  els.lightboxAnnotationList.addEventListener("click", ev => {
    const deleteBtn = ev.target.closest("[data-role='annotation-delete']");
    if (!deleteBtn || !lightboxAnnotationNodeId) return;
    deleteNodeAnnotation(lightboxAnnotationNode(), deleteBtn.dataset.annotationId);
  });

  els.lightboxAnnotationList.addEventListener("keydown", ev => {
    if (ev.target.dataset?.role !== "annotation-content") return;
    if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing && ev.keyCode !== 229) {
      ev.preventDefault();
      saveAnnotationContent(lightboxAnnotationNode(), ev.target.dataset.annotationId, ev.target.value);
    }
  });

  els.lightboxAnnotationList.addEventListener("focusout", ev => {
    if (ev.target.dataset?.role !== "annotation-content") return;
    saveAnnotationContent(lightboxAnnotationNode(), ev.target.dataset.annotationId, ev.target.value);
  });

  els.lightboxAnnotationDone.addEventListener("click", () => hideLightbox());

  // 图片加载完成 / 窗口尺寸变化时重对齐操作面
  els.lightboxImg.addEventListener("load", () => positionLightboxAnnotationSurface());
  window.addEventListener("resize", () => positionLightboxAnnotationSurface());
}
