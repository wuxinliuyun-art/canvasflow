const isLightboxBrushTool = mode => ["brush", "eraser"].includes(lightboxTools[mode]?.canvas);
let lightboxBrushRingPoint = null;
let lightboxPaintActions = [];
let lightboxPaintCurrentAction = null;
let lightboxPaintOverlay;
let lightboxBaseFlipX = false;
let lightboxBaseFlipY = false;
let lightboxPlacedImage = null;
let lightboxPlacedSelected = false;
let lightboxTransformDrag = null;
let lightboxEditUndoStack = [];
let lightboxEditRedoStack = [];
// 填色：独立于画笔动作的填充层列表，始终渲染在底图/置入图之上、画笔描边之下
let lightboxFillActions = [];
let lightboxEditBase = null;
let lightboxCropRect = null;
let lightboxCropDrag = null;

// 左侧工具面板垂直定位：在打开/窗口变化/内容高度变化（调色盘重渲染、换色工具条显隐）时重新执行；
// 高度放不下时先整体等比缩小调色盘（见 fitEditorPaletteScale），top 按缩小后的实际高度取中
function syncLightboxPaletteTop() {
  const palette = $("lightboxLeftTools");
  if (!palette || palette.classList.contains("hidden") || !palette.offsetHeight) return;
  if (window.innerWidth < 768) { // 移动端断点交给 CSS 固定定位
    fitEditorPaletteScale(); // 只负责清掉宽屏时残留的缩放
    palette.style.removeProperty("top");
    palette.style.removeProperty("max-height");
    return;
  }
  // 先把高度上限收到“距屏幕上下各留出余量”，再测量、再居中：
  // 内容再高也只会收进上限内部滚动，top 计算永远不会顶到下限，任何窗口尺寸都能真正居中
  palette.style.maxHeight = `${Math.max(240, window.innerHeight - 96)}px`;
  fitEditorPaletteScale();
  const top = Math.max(24, Math.round((window.innerHeight - palette.offsetHeight) / 2 - 24));
  palette.style.top = `${top}px`;
}

function fitEditorPaletteScale() {
  const panel = $("editorPalette");
  for (const property of ["transform", "height", "overflow", "transform-origin", "flex-shrink"]) panel.style.removeProperty(property);
}

let lightboxPickReturnMode = "idle";

function setLightboxPaintMode(mode) {
  clearLightboxCrop();
  lightboxPaintMode = Object.hasOwn(lightboxTools, mode) ? mode : "idle";
  const current = lightboxTools[lightboxPaintMode];
  const canvas = els.lightboxPaintCanvas;
  canvas.dispatchEvent(new Event("canvasflow-image-tool-change"));
  for (const [name, tool] of Object.entries(lightboxTools)) {
    if (!tool.button) continue;
    const active = tool === current || (name === "idle" && lightboxPaintMode === "transform");
    const button = $(tool.button);
    if (!tool.panel) button.classList.toggle("active", active);
    if (tool.pressed) button.setAttribute("aria-pressed", String(active));
  }
  for (const name of lightboxCanvasModes) canvas.classList.toggle(name + "-mode", current.canvas === name);
  lightboxCropApply.classList.toggle("hidden", lightboxPaintMode !== "crop");
  canvas.style.cursor = current.crosshair ? "crosshair" : "";
  if (current.size != null) {
    current.size = Math.max(current.min, Math.min(current.max, current.size));
    Object.assign(els.lightboxPaintSize, { min: current.min, max: current.max, value: current.size });
  }
  syncLightboxSelectionOverlay();
  const isColorBrush = lightboxPaintMode === "color-brush";
  const colorField = els.lightboxPaintColorField;
  const brushOptions = $("lightboxColorBrushOptions");
  brushOptions.classList.toggle("hidden", !isColorBrush);
  const colorParent = isColorBrush ? brushOptions : els.lightboxPaintOptions;
  if (colorField.parentElement !== colorParent) {
    if (colorParent === els.lightboxPaintOptions) colorParent.prepend(colorField);
    else colorParent.append(colorField);
  }
  if (els.lightboxPaintSizeField.parentElement !== colorParent) colorParent.append(els.lightboxPaintSizeField);
  els.lightboxPaintSizeField.classList.toggle("hidden", lightboxPaintMode === "pen");
  els.lightboxPaintOptions.classList.toggle("hidden", isColorBrush || (current.size == null && !current.color));
  colorField.classList.toggle("hidden", !current.color);
  els.lightboxPaintColor.disabled = !current.color;
  if (lightboxPaintMode !== "transform") els.lightboxPaintCanvas.classList.remove("is-rotate-target");
  if (!isLightboxBrushTool(lightboxPaintMode)) hideLightboxBrushRing();
  if (lightboxPainting) renderLightboxPaintComposite();
}

function positionLightboxMirrorTools() {
  if (!lightboxPainting || els.lightboxMirrorTools.classList.contains("hidden")) return;
  requestAnimationFrame(() => {
    const tools = els.lightboxMirrorTools;
    const halfHeight = tools.offsetHeight / 2;
    tools.style.left = `${Math.max(8, window.innerWidth - tools.offsetWidth - 16)}px`;
    tools.style.top = `${Math.max(halfHeight + 8, Math.min(window.innerHeight - halfHeight - 72, window.innerHeight / 2))}px`;
  });
}

function syncLightboxBrushRing(clientX, clientY) {
  if (clientX != null) lightboxBrushRingPoint = { x: clientX, y: clientY };
  if (!lightboxPainting || !isLightboxBrushTool(lightboxPaintMode) || !lightboxBrushRingPoint) return hideLightboxBrushRing();
  const diameter = Math.max(2, Number(els.lightboxPaintSize.value));
  els.lightboxBrushRing.style.width = `${diameter}px`;
  els.lightboxBrushRing.style.height = `${diameter}px`;
  els.lightboxBrushRing.style.transform = `translate(${lightboxBrushRingPoint.x}px, ${lightboxBrushRingPoint.y}px) translate(-50%, -50%)`;
  els.lightboxBrushRing.classList.remove("hidden");
}

function hideLightboxBrushRing() {
  els.lightboxBrushRing.classList.add("hidden");
  lightboxBrushRingPoint = null;
}

function drawLightboxPaintSegment(context, action, from, to) {
  context.save();
  if (action.selection) context.clip(action.selection.clip);
  if (action.alpha !== undefined) context.globalAlpha = action.alpha;
  context.globalCompositeOperation = action.mode === "eraser" ? "destination-out" : "source-over";
  context.strokeStyle = (action.inkPattern) || action.color;
  context.lineWidth = action.size;
  context.lineCap = "round";
  context.lineJoin = "round";
  context.beginPath();
  context.moveTo(from.x, from.y);
  context.lineTo(to.x, to.y);
  context.stroke();
  context.restore();
}

function drawLightboxShape(context, action) {
  const start = action.points[0];
  const end = action.points[action.points.length - 1];
  if (!start || !end) return;
  context.save();
  if (action.selection) context.clip(action.selection.clip);
  context.globalCompositeOperation = "source-over";
  context.strokeStyle = action.color;
  context.fillStyle = action.color;
  context.lineWidth = action.size;
  context.lineCap = "round";
  context.lineJoin = "round";
  if (action.kind === "rect") {
    context.strokeRect(Math.min(start.x, end.x), Math.min(start.y, end.y), Math.abs(end.x - start.x), Math.abs(end.y - start.y));
  } else {
    const angle = Math.atan2(end.y - start.y, end.x - start.x);
    const head = Math.min(Math.hypot(end.x - start.x, end.y - start.y) * .55, Math.max(action.size * 3.2, action.size + 4));
    const shaftCover = Math.max(head * .8, Math.min(head, action.size * 1.2));
    context.beginPath();
    context.moveTo(start.x, start.y);
    context.lineTo(end.x - shaftCover * Math.cos(angle), end.y - shaftCover * Math.sin(angle));
    context.stroke();
    context.beginPath();
    context.moveTo(end.x, end.y);
    context.lineTo(end.x - head * Math.cos(angle - Math.PI / 7), end.y - head * Math.sin(angle - Math.PI / 7));
    context.lineTo(end.x - head * Math.cos(angle + Math.PI / 7), end.y - head * Math.sin(angle + Math.PI / 7));
    context.closePath();
    context.fill();
  }
  context.restore();
}

function isLightboxShapeAction(action) {
  return action.kind === "arrow" || action.kind === "rect";
}

// 所有填色共用的一个颜色层：后填的颜色覆盖先填的（不互相叠色），整层再按模式合成到底图上

let lightboxFillLayer;

let lightboxFillLayerDirty = true;

function markLightboxFillLayerDirty() {
  lightboxFillLayerDirty = true;
}

function getLightboxFillLayer() {
  const canvas = els.lightboxPaintCanvas;
  if (lightboxFillLayer.width !== canvas.width || lightboxFillLayer.height !== canvas.height) {
    lightboxFillLayer.width = canvas.width;
    lightboxFillLayer.height = canvas.height;
    lightboxFillLayerDirty = true;
  }
  if (!lightboxFillLayerDirty) return lightboxFillLayer;
  const context = lightboxFillLayer.getContext("2d");
  context.clearRect(0, 0, lightboxFillLayer.width, lightboxFillLayer.height);
  for (const fill of lightboxFillActions) {
    if (fill.mode === "eraser" || fill.mode === "color-brush") {
      const first = fill.points[0];
      if (fill.points.length === 1) drawLightboxPaintSegment(context, fill, first, { x: first.x + .01, y: first.y + .01 });
      for (let index = 1; index < fill.points.length; index++) {
        drawLightboxPaintSegment(context, fill, fill.points[index - 1], fill.points[index]);
      }
      continue;
    }
    const layer = fill.inkLayer || fill.layer;
    if (layer) context.drawImage(layer, 0, 0);
  }
  lightboxFillLayerDirty = false;
  return lightboxFillLayer;
}

function drawLightboxBaseLayers(context) {
  const canvas = els.lightboxPaintCanvas;
  context.save();
  context.translate(lightboxBaseFlipX ? canvas.width : 0, lightboxBaseFlipY ? canvas.height : 0);
  context.scale(lightboxBaseFlipX ? -1 : 1, lightboxBaseFlipY ? -1 : 1);
  context.drawImage(lightboxEditBase || els.lightboxImg, 0, 0, canvas.width, canvas.height);
  context.restore();
  if (lightboxPlacedImage?.element) {
    const placed = lightboxPlacedImage;
    context.save();
    context.translate(placed.x + placed.w / 2, placed.y + placed.h / 2);
    context.rotate((Number(placed.rotation) || 0) * Math.PI / 180);
    context.scale(placed.flipX ? -1 : 1, placed.flipY ? -1 : 1);
    context.drawImage(placed.element, -placed.w / 2, -placed.h / 2, placed.w, placed.h);
    context.restore();
  }
}

// 草图可以用手绘线条划分区域，材质选区只看底图和置入图。
function lightboxFillSourceImageData(includeSketchLines = false) {
  const canvas = els.lightboxPaintCanvas;
  const offscreen = document.createElement("canvas");
  offscreen.width = canvas.width;
  offscreen.height = canvas.height;
  const context = offscreen.getContext("2d");
  drawLightboxBaseLayers(context);
  if (includeSketchLines) context.drawImage(lightboxPaintOverlay, 0, 0);
  return context.getImageData(0, 0, offscreen.width, offscreen.height);
}
function renderLightboxPaintComposite() {
  const canvas = els.lightboxPaintCanvas;
  const context = canvas.getContext("2d");
  context.clearRect(0, 0, canvas.width, canvas.height);
  drawLightboxBaseLayers(context);
  if (lightboxFillActions.length) {
    context.drawImage(getLightboxFillLayer(), 0, 0);
  }
  context.drawImage(lightboxPaintOverlay, 0, 0);
  if (lightboxPaintMode === "transform" && lightboxPlacedSelected && lightboxPlacedImage) drawLightboxPlacedSelection(context);
}

function drawLightboxPlacedSelection(context) {
  const placed = lightboxPlacedImage;
  const handle = Math.max(8, els.lightboxPaintCanvas.width / Math.max(300, els.lightboxPaintCanvas.getBoundingClientRect().width) * 6);
  const rotation = Number(placed.rotation) || 0;
  const rotationOffset = handle * 5;
  context.save();
  context.translate(placed.x + placed.w / 2, placed.y + placed.h / 2);
  context.rotate(rotation * Math.PI / 180);
  context.strokeStyle = "#ffffff";
  context.lineWidth = Math.max(2, handle / 3);
  context.setLineDash([handle, handle * .7]);
  context.strokeRect(-placed.w / 2, -placed.h / 2, placed.w, placed.h);
  context.setLineDash([]);
  context.fillStyle = "#ffffff";
  [[-placed.w / 2, -placed.h / 2], [placed.w / 2, -placed.h / 2], [-placed.w / 2, placed.h / 2], [placed.w / 2, placed.h / 2]].forEach(([x, y]) => context.fillRect(x - handle, y - handle, handle * 2, handle * 2));
  context.beginPath();
  context.moveTo(0, -placed.h / 2);
  context.lineTo(0, -placed.h / 2 - rotationOffset);
  context.stroke();
  context.beginPath();
  context.arc(0, -placed.h / 2 - rotationOffset, handle * 1.35, 0, Math.PI * 2);
  context.fill();
  context.restore();

  const radians = rotation * Math.PI / 180;
  const labelX = placed.x + placed.w / 2 + Math.sin(radians) * (placed.h / 2 + rotationOffset + handle * 3);
  const labelY = placed.y + placed.h / 2 - Math.cos(radians) * (placed.h / 2 + rotationOffset + handle * 3);
  context.save();
  context.font = `700 ${Math.max(12, handle * 1.8)}px sans-serif`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.lineWidth = Math.max(3, handle / 2);
  context.strokeStyle = "rgba(0,0,0,.72)";
  context.fillStyle = "#ffffff";
  const angleLabel = `${Math.round(rotation)}°`;
  context.strokeText(angleLabel, labelX, labelY);
  context.fillText(angleLabel, labelX, labelY);
  context.restore();
}

function rebuildLightboxPaintOverlay() {
  const context = lightboxPaintOverlay.getContext("2d");
  context.clearRect(0, 0, lightboxPaintOverlay.width, lightboxPaintOverlay.height);
  lightboxPaintActions.forEach(action => {
    if (isLightboxShapeAction(action)) return drawLightboxShape(context, action);
    if (!action.points.length) return;
    if (action.points.length === 1) drawLightboxPaintSegment(context, action, action.points[0], { x: action.points[0].x + .01, y: action.points[0].y + .01 });
    for (let index = 1; index < action.points.length; index++) drawLightboxPaintSegment(context, action, action.points[index - 1], action.points[index]);
  });
  renderLightboxPaintComposite();
}

function cloneLightboxPlacedImage(placed = lightboxPlacedImage) {
  return placed ? { ...placed } : null;
}

function syncLightboxPlacedControls() {
  const hasPlacedImage = !!lightboxPlacedImage;
  if (!hasPlacedImage && lightboxPaintMode === "transform") setLightboxPaintMode("idle");
}

function lightboxPlacedHit(point) {
  const placed = lightboxPlacedImage;
  if (!placed) return null;
  const handle = Math.max(8, point.scale * 6);
  const threshold = Math.max(handle * 1.6, Math.min(placed.w, placed.h) * .045);
  const rotationOffset = handle * 5;
  const rotation = (Number(placed.rotation) || 0) * Math.PI / 180;
  const centerX = placed.x + placed.w / 2;
  const centerY = placed.y + placed.h / 2;
  const dx = point.x - centerX;
  const dy = point.y - centerY;
  const local = {
    x: dx * Math.cos(rotation) + dy * Math.sin(rotation),
    y: -dx * Math.sin(rotation) + dy * Math.cos(rotation),
  };
  const rotationHandle = { x: 0, y: -placed.h / 2 - rotationOffset };
  if (Math.hypot(local.x - rotationHandle.x, local.y - rotationHandle.y) <= threshold) return { type: "rotate" };
  const corners = [
    ["nw", -placed.w / 2, -placed.h / 2], ["ne", placed.w / 2, -placed.h / 2],
    ["sw", -placed.w / 2, placed.h / 2], ["se", placed.w / 2, placed.h / 2],
  ];
  const corner = corners.find(([, x, y]) => Math.hypot(local.x - x, local.y - y) <= threshold);
  if (corner) return { type: "resize", corner: corner[0] };
  if (Math.abs(local.x) <= placed.w / 2 && Math.abs(local.y) <= placed.h / 2) return { type: "move" };
  return null;
}

function updateLightboxPlacedTransform(point) {
  if (!lightboxTransformDrag || !lightboxPlacedImage) return;
  const initial = lightboxTransformDrag.initial;
  if (lightboxTransformDrag.type === "move") {
    lightboxPlacedImage.x = initial.x + point.x - lightboxTransformDrag.start.x;
    lightboxPlacedImage.y = initial.y + point.y - lightboxTransformDrag.start.y;
  } else if (lightboxTransformDrag.type === "rotate") {
    const centerX = initial.x + initial.w / 2;
    const centerY = initial.y + initial.h / 2;
    const startAngle = Math.atan2(lightboxTransformDrag.start.y - centerY, lightboxTransformDrag.start.x - centerX);
    const currentAngle = Math.atan2(point.y - centerY, point.x - centerX);
    let rotation = (Number(initial.rotation) || 0) + (currentAngle - startAngle) * 180 / Math.PI;
    rotation = ((rotation + 180) % 360 + 360) % 360 - 180;
    lightboxPlacedImage.rotation = rotation;
  } else {
    const corner = lightboxTransformDrag.corner;
    const rotation = (Number(initial.rotation) || 0) * Math.PI / 180;
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    const centerX = initial.x + initial.w / 2;
    const centerY = initial.y + initial.h / 2;
    const sx = corner.includes("e") ? 1 : -1;
    const sy = corner.includes("s") ? 1 : -1;
    const oppositeLocalX = -sx * initial.w / 2;
    const oppositeLocalY = -sy * initial.h / 2;
    const anchorX = centerX + oppositeLocalX * cos - oppositeLocalY * sin;
    const anchorY = centerY + oppositeLocalX * sin + oppositeLocalY * cos;
    const pointerDx = point.x - anchorX;
    const pointerDy = point.y - anchorY;
    const localDx = pointerDx * cos + pointerDy * sin;
    const localDy = -pointerDx * sin + pointerDy * cos;
    const aspect = initial.w / initial.h;
    let width = Math.max(24, Math.abs(localDx));
    let height = width / aspect;
    if (Math.abs(localDy) * aspect > width) {
      height = Math.max(24, Math.abs(localDy));
      width = height * aspect;
    }
    lightboxPlacedImage.w = width;
    lightboxPlacedImage.h = height;
    const newCenterOffsetX = sx * width / 2;
    const newCenterOffsetY = sy * height / 2;
    const newCenterX = anchorX + newCenterOffsetX * cos - newCenterOffsetY * sin;
    const newCenterY = anchorY + newCenterOffsetX * sin + newCenterOffsetY * cos;
    lightboxPlacedImage.x = newCenterX - width / 2;
    lightboxPlacedImage.y = newCenterY - height / 2;
  }
  renderLightboxPaintComposite();
}

function pickLightboxColor(ev, p) {
  const canvas = els.lightboxPaintCanvas;
  if (p.x < 0 || p.y < 0 || p.x >= canvas.width || p.y >= canvas.height) return;
  try {
    const [r, g, b, alpha] = canvas.getContext("2d").getImageData(Math.floor(p.x), Math.floor(p.y), 1, 1).data;
    if (!alpha) return;
    const hex = "#" + [r, g, b].map(value => value.toString(16).padStart(2, "0")).join("");
    els.lightboxPaintColor.value = hex;
    // 取色只换之后下笔的颜色，不重涂已画好的填色
    // 取色后留在吸管模式（不自动切回画笔），再点一次吸管按钮或点其他工具才退出；
    // 同步到调色盘面板：未收藏时「已选颜色」出现虚线＋，点它才入库
    const editorWidget = paletteWidget("editor");
    editorWidget.selected = hex;
    collectPickedEditorColor(hex);
    toast(`已取色 ${hex.toUpperCase()}`);
  } catch {
    toast("无法读取当前位置的颜色");
  }
}

function beginLightboxCrop(ev, p) {
  lightboxCropDrag = { x: Math.max(0, Math.min(els.lightboxPaintCanvas.width, p.x)), y: Math.max(0, Math.min(els.lightboxPaintCanvas.height, p.y)) };
  els.lightboxPaintCanvas.setPointerCapture(ev.pointerId);
  updateLightboxCrop(p);
}

function beginLightboxTransform(ev, p) {
  const hit = lightboxPlacedHit(p);
  els.lightboxPaintCanvas.classList.toggle("is-rotate-target", hit?.type === "rotate");
  lightboxPlacedSelected = !!hit;
  if (!hit) return renderLightboxPaintComposite();
  lightboxTransformDrag = { ...hit, start: p, initial: cloneLightboxPlacedImage() };
  els.lightboxPaintCanvas.setPointerCapture(ev.pointerId);
  return renderLightboxPaintComposite();
}

function prepareLightboxInk(action) {
  const source = lightboxFillSourceImageData(true);
  const tint = document.createElement("canvas");
  tint.width = source.width;
  tint.height = source.height;
  const context = tint.getContext("2d");
  const pixels = context.createImageData(source.width, source.height);
  const color = parseHexColor(action.color);
  for (let offset = 0; offset < pixels.data.length; offset += 4) {
    writeSketchFillPixel(pixels.data, source.data, offset, color, true);
    pixels.data[offset + 3] = 255;
  }
  context.putImageData(pixels, 0, 0);
  action.inkPattern = getLightboxFillLayer().getContext("2d").createPattern(tint, "no-repeat");
}

function beginLightboxStroke(ev, p, tool) {
  lightboxDrawing = true;
  els.lightboxPaintCanvas.setPointerCapture(ev.pointerId);
  const action = lightboxPaintCurrentAction = { selection: lightboxSelection, mode: lightboxPaintMode,
    color: els.lightboxPaintColor.value, size: Number(els.lightboxPaintSize.value) * p.scale, points: [p] };
  if (tool.shape) {
    action.kind = action.mode;
    action.points.push({ ...p });
    lightboxPaintActions.push(action);
    rebuildLightboxPaintOverlay();
    updateLightboxPaintUndo();
    return;
  }
  if (tool.fill) {
    try { tool.prepare?.(action); }
    catch (error) {
      lightboxPaintCurrentAction = null;
      lightboxDrawing = false;
      toast(`上色笔刷无法读取图片：${error.message}`);
      return;
    }
    lightboxFillActions.push(action);
    markLightboxFillLayerDirty();
  } else {
    lightboxPaintActions.push(action);
    drawLightboxPaintSegment(lightboxPaintOverlay.getContext("2d"), action, p, { x: p.x + .01, y: p.y + .01 });
  }
  renderLightboxPaintComposite();
  updateLightboxPaintUndo();
}

function finishLightboxPointerAction(ev) {
  if (finishLightboxPen(ev)) return;
  if (lightboxViewDrag) return;
  if (lightboxCropDrag) {
    if (ev.type === "pointercancel") clearLightboxCrop();
    else { updateLightboxCrop(paintCanvasPoint(ev)); lightboxCropDrag = null; }
    renderLightboxPaintComposite();
    return;
  }
  if (lightboxTransformDrag) {
    const previous = lightboxTransformDrag.initial;
    lightboxTransformDrag = null;
    pushLightboxEditUndo(() => { lightboxPlacedImage = cloneLightboxPlacedImage(previous); lightboxPlacedSelected = true; });
  } else if (lightboxDrawing && lightboxPaintCurrentAction) {
    const action = lightboxPaintCurrentAction;
    if (isLightboxShapeAction(action) && action.points.length >= 2 && Math.hypot(action.points[1].x - action.points[0].x, action.points[1].y - action.points[0].y) <= action.size) {
      const index = lightboxPaintActions.lastIndexOf(action);
      if (index >= 0) lightboxPaintActions.splice(index, 1);
      lightboxDrawing = false;
      lightboxPaintCurrentAction = null;
      rebuildLightboxPaintOverlay();
      return;
    }
    pushLightboxEditUndo(() => {
      const actions = ["eraser", "color-brush"].includes(action.mode) ? lightboxFillActions : lightboxPaintActions;
      const index = actions.lastIndexOf(action);
      if (index >= 0) actions.splice(index, 1);
      if (actions === lightboxFillActions) markLightboxFillLayerDirty();
    });
  }
  lightboxDrawing = false;
}
