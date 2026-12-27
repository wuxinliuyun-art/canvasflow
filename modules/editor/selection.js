let lightboxPenPoints = [];
let lightboxPenDrag = null;
let lightboxPenSelected = -1;
let lightboxSelection = null;
let lightboxPenOperation = "replace";
let lightboxPenClosed = false;
// 多条已闭合钢笔路径并存（各带自己的加减选关系与显示颜色），选区 = 按顺序折叠全部路径
let lightboxPenPaths = [];
let lightboxPenColor = ""; // 当前路径的显示颜色，画下第一个点时从色板轮换分配
let lightboxPenPathColorIndex = 0;
const LIGHTBOX_PEN_COLORS = ["#ff4fa3", "#31c8ff", "#ffb02e", "#7ede4f", "#b58cff", "#ff6b57"];

let lightboxSelectionOverlay, lightboxCropApply;

function captureLightboxSelection() {
  return { selection: lightboxSelection, points: structuredClone(lightboxPenPoints), selected: lightboxPenSelected, operation: lightboxPenOperation, closed: lightboxPenClosed, paths: structuredClone(lightboxPenPaths) };
}

function restoreLightboxSelection(value) {
  lightboxSelection = value?.selection || null;
  lightboxPenPoints = structuredClone(value?.points || []);
  lightboxPenSelected = value?.selected ?? -1;
  lightboxPenOperation = value?.operation || "replace";
  lightboxPenClosed = value?.closed || false;
  lightboxPenPaths = structuredClone(value?.paths || []);
  lightboxPenDrag = null;
  syncLightboxSelectionOverlay();
}

function rememberLightboxSelection(previous) {
  const undo = () => restoreLightboxSelection(previous);
  undo.selectionOnly = true;
  pushLightboxEditUndo(undo);
}

function syncLightboxSelectionOverlay() {
  const canvas = els.lightboxPaintCanvas, overlay = lightboxSelectionOverlay;
  if (overlay.selection !== lightboxSelection) {
    overlay.selection = lightboxSelection;
    canvas.dispatchEvent(new Event("canvasflow-selection-change"));
  }
  const visible = lightboxPainting && (lightboxSelection || lightboxPenPoints.length || lightboxPenPaths.length);
  overlay.classList.toggle("hidden", !visible);
  $("lightboxPenClose").disabled = lightboxPenClosed || lightboxPenPoints.length < 3;
  $("lightboxSelectionClear").disabled = !lightboxSelection && !lightboxPenPoints.length && !lightboxPenPaths.length;
  $("lightboxSelectionFill").disabled = !lightboxSelection?.hasPixels || !!document.querySelector?.(".region-hue-dialog");
  if (!visible) return;
  const rect = canvas.getBoundingClientRect();
  if (!rect.width) return;
  overlay.style.left = `${rect.left}px`; overlay.style.top = `${rect.top}px`;
  overlay.style.width = `${rect.width}px`; overlay.style.height = `${rect.height}px`;
  // 显示层只按屏幕分辨率绘制，原图路径和掩膜不降采样。
  const ratio = window.devicePixelRatio || 1;
  overlay.width = Math.max(1, Math.round(rect.width * ratio));
  overlay.height = Math.max(1, Math.round(rect.height * ratio));
  const ctx = overlay.getContext("2d");
  ctx.scale(overlay.width / canvas.width, overlay.height / canvas.height);
  const unit = canvas.width / rect.width;
  const tokens = getComputedStyle(canvas);
  // 只显示矢量钢笔路径，不叠加像素掩膜边界；笔刷模式也保留这条路径。
  // 归档路径各按自己的颜色显示（细线无锚点），当前路径用它的分配色并保留锚点手柄。
  ctx.fillStyle = tokens.getPropertyValue("--panel-solid").trim();
  ctx.lineWidth = 1.5 * unit;
  for (const path of lightboxPenPaths) {
    if (!path.points.length) continue;
    ctx.strokeStyle = path.color;
    ctx.stroke(new Path2D(penSelectionPathData(path.points, true)));
  }
  ctx.strokeStyle = lightboxPenColor || tokens.getPropertyValue("--primary").trim();
  ctx.stroke(new Path2D(penSelectionPathData(lightboxPenPoints, lightboxPenClosed)));
  if (lightboxPaintMode !== "pen") return;
  for (let i = 0; i < lightboxPenPoints.length; i++) {
    const p = lightboxPenPoints[i];
    for (const h of [p.in, p.out]) {
      if (Math.hypot(h.x - p.x, h.y - p.y) < unit) continue;
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(h.x, h.y); ctx.stroke();
      ctx.beginPath(); ctx.arc(h.x, h.y, 3 * unit, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    ctx.fillStyle = tokens.getPropertyValue(i === lightboxPenSelected ? "--primary" : "--panel-solid").trim();
    ctx.fillRect(p.x - 4 * unit, p.y - 4 * unit, 8 * unit, 8 * unit);
    ctx.strokeRect(p.x - 4 * unit, p.y - 4 * unit, 8 * unit, 8 * unit);
    ctx.fillStyle = tokens.getPropertyValue("--panel-solid").trim();
  }
}

function makeLightboxSelection(mask, width, height) {
  const clip = new Path2D();
  // 扫描连续像素段只生成实际裁切范围，不生成第二套可视边界。
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width;) {
      if (!mask[y * width + x]) { x++; continue; }
      const start = x;
      while (x < width && mask[y * width + x]) x++;
      clip.rect(start, y, x - start, 1);
    }
  }
  return { mask, clip, width, height, hasPixels: mask.some(Boolean) };
}

function closeLightboxPenPath() {
  if (lightboxPenClosed || lightboxPenPoints.length < 3 || lightboxPenDrag) return;
  const previous = captureLightboxSelection();
  lightboxPenClosed = true;
  updateLightboxPenMask();
  rememberLightboxSelection(previous);
  syncLightboxSelectionOverlay();
}

function rasterizeLightboxPenMask(points, width, height) {
  const raster = document.createElement("canvas");
  raster.width = width; raster.height = height;
  const ctx = raster.getContext("2d");
  ctx.fill(new Path2D(penSelectionPathData(points, true)));
  const pixels = ctx.getImageData(0, 0, width, height).data;
  const incoming = new Uint8Array(width * height);
  for (let i = 0; i < incoming.length; i++) incoming[i] = pixels[i * 4 + 3] >= 128 ? 1 : 0;
  return incoming;
}

function updateLightboxPenMask() {
  // 多路径折叠：每条归档路径按自己记录的加减选关系依次合成，当前闭合路径最后入列。
  // 闭合只更新“之后落笔的约束范围”，不改动任何已画像素（笔画各自带着落笔时的选区快照）。
  const canvas = els.lightboxPaintCanvas;
  const entries = lightboxPenPaths.map(path => ({ points: path.points, operation: path.operation }));
  if (lightboxPenClosed && lightboxPenPoints.length) entries.push({ points: lightboxPenPoints, operation: lightboxPenOperation });
  if (!entries.length) { lightboxSelection = null; return; }
  let mask = null;
  for (const entry of entries) {
    mask = combinePenSelectionMasks(mask, rasterizeLightboxPenMask(entry.points, canvas.width, canvas.height), entry.operation);
  }
  lightboxSelection = makeLightboxSelection(mask, canvas.width, canvas.height);
}

function beginLightboxPen(event, point) {
  if (lightboxPenDrag) return;
  const previous = captureLightboxSelection();
  const radius = 8 * point.scale;
  const near = p => Math.hypot(p.x - point.x, p.y - point.y) <= radius;
  // 首点闭合；按 Ctrl/Cmd 拖首点可移动它，避免闭合与编辑冲突。
  if (!lightboxPenClosed && lightboxPenPoints.length >= 3 && near(lightboxPenPoints[0]) && !event.ctrlKey && !event.metaKey) {
    closeLightboxPenPath(); return;
  }
  let index = lightboxPenPoints.findIndex(near), part = "anchor", fresh = false;
  if (index < 0) {
    for (let i = lightboxPenPoints.length - 1; i >= 0; i--) {
      for (const handle of ["in", "out"]) {
        if (near(lightboxPenPoints[i][handle])) { index = i; part = handle; break; }
      }
      if (index >= 0) break;
    }
  }
  if (index < 0) {
    if (lightboxPenClosed) {
      // 上一条闭合路径归档为多路径之一（保留各自的加减选关系与显示颜色），当前路径让位给新路径
      lightboxPenPaths.push({ points: structuredClone(lightboxPenPoints), operation: lightboxPenOperation, color: lightboxPenColor });
      lightboxPenPoints = []; lightboxPenClosed = false;
      updateLightboxPenMask();
    }
    if (!lightboxPenPoints.length) {
      lightboxPenColor = LIGHTBOX_PEN_COLORS[lightboxPenPathColorIndex++ % LIGHTBOX_PEN_COLORS.length];
      lightboxPenOperation = event.altKey ? "subtract" : event.shiftKey ? "add" : $("lightboxSelectionOperation").value;
    }
    index = lightboxPenPoints.length; fresh = true; part = "out";
    lightboxPenPoints.push({ x: point.x, y: point.y, in: { x: point.x, y: point.y }, out: { x: point.x, y: point.y } });
  }
  const handleFromAnchor = !fresh && part === "anchor" && event.altKey;
  if (handleFromAnchor) part = "out";
  lightboxPenSelected = index;
  lightboxPenDrag = { index, part, fresh, handleFromAnchor, start: point, previous, pointerId: event.pointerId };
  els.lightboxPaintCanvas.setPointerCapture(event.pointerId);
  syncLightboxSelectionOverlay();
}

function moveLightboxPen(event) {
  const drag = lightboxPenDrag;
  if (!drag || drag.pointerId !== event.pointerId) return;
  const p = paintCanvasPoint(event);
  if (drag.fresh && Math.hypot(p.x - drag.start.x, p.y - drag.start.y) < 3 * p.scale) return;
  movePenSelectionPoint(lightboxPenPoints[drag.index], p, drag.part, event.altKey && !drag.fresh && !drag.handleFromAnchor);
  syncLightboxSelectionOverlay();
}

function finishLightboxPen(event) {
  const drag = lightboxPenDrag;
  if (!drag || drag.pointerId !== event.pointerId) return false;
  if (event.type === "pointerup") moveLightboxPen(event);
  lightboxPenDrag = null;
  if (event.type === "pointercancel") restoreLightboxSelection(drag.previous);
  else if (JSON.stringify(drag.previous.points) !== JSON.stringify(lightboxPenPoints)) {
    if (lightboxPenClosed) updateLightboxPenMask();
    rememberLightboxSelection(drag.previous);
  }
  syncLightboxSelectionOverlay();
  return true;
}

function clearLightboxCrop() {
  lightboxCropRect = null;
  lightboxCropDrag = null;
  lightboxCropApply.disabled = true;
}

function updateLightboxCrop(point) {
  const canvas = els.lightboxPaintCanvas;
  const end = { x: Math.max(0, Math.min(canvas.width, point.x)), y: Math.max(0, Math.min(canvas.height, point.y)) };
  const start = lightboxCropDrag;
  const x = Math.floor(Math.min(start.x, end.x));
  const y = Math.floor(Math.min(start.y, end.y));
  lightboxCropRect = { x, y, w: Math.ceil(Math.max(start.x, end.x)) - x, h: Math.ceil(Math.max(start.y, end.y)) - y };
  lightboxCropApply.disabled = lightboxCropRect.w < 2 || lightboxCropRect.h < 2;
  renderLightboxPaintComposite();
}

function applyLightboxCrop() {
  if (!lightboxPainting || lightboxCropApply.disabled || !lightboxCropRect) return;
  const canvas = els.lightboxPaintCanvas;
  const rect = { ...lightboxCropRect };
  const previous = { selectionState: captureLightboxSelection(), base: lightboxEditBase, width: canvas.width, height: canvas.height, actions: lightboxPaintActions, fills: lightboxFillActions, placed: cloneLightboxPlacedImage(), selected: lightboxPlacedSelected, flipX: lightboxBaseFlipX, flipY: lightboxBaseFlipY };
  clearLightboxCrop();
  lightboxPlacedSelected = false;
  renderLightboxPaintComposite();
  const cropped = document.createElement("canvas");
  cropped.width = rect.w;
  cropped.height = rect.h;
  cropped.getContext("2d").drawImage(canvas, rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w, rect.h);
  restoreLightboxSelection(null);
  lightboxEditBase = cropped;
  canvas.width = rect.w;
  canvas.height = rect.h;
  lightboxPaintOverlay.width = rect.w;
  lightboxPaintOverlay.height = rect.h;
  lightboxPaintActions = [];
  lightboxFillActions = [];
  markLightboxFillLayerDirty();
  lightboxPlacedImage = null;
  lightboxBaseFlipX = false;
  lightboxBaseFlipY = false;
  pushLightboxEditUndo(() => {
    clearLightboxCrop();
    restoreLightboxSelection(previous.selectionState);
    lightboxEditBase = previous.base;
    canvas.width = previous.width;
    canvas.height = previous.height;
    lightboxPaintOverlay.width = previous.width;
    lightboxPaintOverlay.height = previous.height;
    lightboxPaintActions = previous.actions;
    lightboxFillActions = previous.fills;
    markLightboxFillLayerDirty();
    lightboxPlacedImage = previous.placed;
    lightboxPlacedSelected = previous.selected;
    lightboxBaseFlipX = previous.flipX;
    lightboxBaseFlipY = previous.flipY;
    updateLightboxPaintDisplaySize();
  });
  updateLightboxPaintDisplaySize();
  setLightboxPaintMode("crop");
  rebuildLightboxPaintOverlay();
}

function flipLightboxSelection(axis) {
  if (lightboxPlacedSelected && lightboxPlacedImage) {
    const placed = lightboxPlacedImage;
    if (axis === "x") placed.flipX = !placed.flipX;
    else placed.flipY = !placed.flipY;
    pushLightboxEditUndo(() => {
      if (!lightboxPlacedImage) return;
      if (axis === "x") lightboxPlacedImage.flipX = !lightboxPlacedImage.flipX;
      else lightboxPlacedImage.flipY = !lightboxPlacedImage.flipY;
    });
  } else {
    if (axis === "x") lightboxBaseFlipX = !lightboxBaseFlipX;
    else lightboxBaseFlipY = !lightboxBaseFlipY;
    pushLightboxEditUndo(() => {
      if (axis === "x") lightboxBaseFlipX = !lightboxBaseFlipX;
      else lightboxBaseFlipY = !lightboxBaseFlipY;
    });
  }
  renderLightboxPaintComposite();
}
