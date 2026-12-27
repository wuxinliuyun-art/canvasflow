let lightboxImages = [];
let lightboxIdx = 0;
let lightboxSourceNodeId = "";
let lightboxPainting = false;
let lightboxAnnotationNodeId = ""; // 批注编辑模式：非空时灯箱显示批注操作面与右侧面板
let lightboxViewZoom = 1;
let lightboxViewOffset = { x: 0, y: 0 };
let lightboxViewDrag = null;
let lightboxPanSpaceDown = false;
let lightboxDrawing = false;
let lightboxPaintMode = "idle";

let lightboxSave;
async function editImage(src, onSave) {
  if (typeof onSave !== "function") throw new TypeError("请提供图片保存回调");
  showLightbox(src, "", onSave);
  await startLightboxPaint();
}

function showLightbox(src, sourceNodeId = "", save = null) {
  lightboxSave = save || (sourceNodeId ? createEditedImageNode : null);
  els.lightboxImg.classList.remove("hidden");
  lightboxImages = Array.isArray(src) ? src : [src];
  lightboxIdx = 0;
  lightboxSourceNodeId = sourceNodeId;
  updateLightboxImage();
  els.lightbox.classList.remove("hidden");
}

function updateLightboxImage() {
  if (lightboxImages.length === 0) return;
  els.lightboxImg.src = lightboxImages[lightboxIdx];
  var multi = lightboxImages.length > 1;
  els.lightboxPaintBtn.classList.toggle("hidden", multi || !lightboxSourceNodeId || lightboxPainting);
  els.lightboxPrev.classList.toggle("hidden", !multi);
  els.lightboxNext.classList.toggle("hidden", !multi);
  els.lightboxCounter.classList.toggle("hidden", !multi);
  els.lightboxDots.classList.toggle("hidden", !multi);
  if (multi) {
    els.lightboxCounter.textContent = (lightboxIdx + 1) + " / " + lightboxImages.length;
    var dotsHtml = "";
    for (var i = 0; i < lightboxImages.length; i++) {
      dotsHtml += '<button class="lightbox-dot' + (i === lightboxIdx ? ' active' : '') + '" data-idx="' + i + '"></button>';
    }
    els.lightboxDots.innerHTML = dotsHtml;
  }
}

function lightboxPrev() {
  if (lightboxImages.length <= 1) return;
  lightboxIdx = (lightboxIdx - 1 + lightboxImages.length) % lightboxImages.length;
  updateLightboxImage();
}

function lightboxNext() {
  if (lightboxImages.length <= 1) return;
  lightboxIdx = (lightboxIdx + 1) % lightboxImages.length;
  updateLightboxImage();
}

function lightboxEditorHasEdits() {
  return lightboxPainting && (lightboxEditUndoStack.some(action => !action.selectionOnly) || lightboxEditRedoStack.some(entry => !entry.undoAction.selectionOnly));
}

function hideLightbox() {
  // 中途退出不丢稿（2026-11-15 用户要求）：编辑过却没点“确认并生成节点”（取消/×/Esc）
  // 也按确认同款流程把当前编辑落成画布图片节点；没动过笔才直接关闭
  if (lightboxEditorHasEdits()) {
    saveLightboxEditsToNode("未点确认，已自动保存为图片节点");
    return;
  }
  cancelLightboxPaint();
  flushLightboxAnnotationDraft();
  exitLightboxAnnotation();
  els.lightbox.classList.add("hidden");
  els.lightboxImg.src = "";
  lightboxImages = [];
  lightboxIdx = 0;
  lightboxSourceNodeId = "";
  lightboxSave = null;
}

// “确认并生成节点”与中途退出自动保存共用的落图流程；toastText 区分入口文案

async function saveLightboxEditsToNode(toastText) {
  if (!lightboxPainting) return;
  try {
    if (lightboxCropRect && !lightboxCropApply.disabled) applyLightboxCrop();
    clearLightboxCrop();
lightboxPlacedSelected = false;
    renderLightboxPaintComposite();
    const image = els.lightboxPaintCanvas.toDataURL("image/png");
    await lightboxSave(image, lightboxSourceNodeId);
    // 清空编辑痕迹再关灯箱：hideLightbox 的自动保存分支据此不会二次落图
    lightboxEditUndoStack = [];
    lightboxEditRedoStack = [];
    hideLightbox();
    toast(toastText);
  } catch (error) {
    // 落图失败（如图片写出失败）：灯箱留在原地、编辑痕迹保留，用户可直接重试
    toast(`保存图片节点失败：${error.message || "无法写出图片"}`);
  }
}

function resetLightboxPaintSession() {
  lightboxPaintActions = [];
  lightboxPaintCurrentAction = null;
  lightboxBaseFlipX = false;
  lightboxBaseFlipY = false;
  lightboxPlacedImage = null;
  lightboxPlacedSelected = false;
  lightboxTransformDrag = null;
  lightboxEditUndoStack = [];
  lightboxEditRedoStack = [];
  restoreLightboxSelection(null);
  resetLightboxFillState();
}

async function startLightboxPaint() {
  if (!lightboxSave) return;
  const sourceUrl = lightboxImages[lightboxIdx];
  if (!sourceUrl) return;
  const sourceImage = await decodeHtmlImage(sourceUrl);
  if (!sourceImage.naturalWidth || sourceUrl !== lightboxImages[lightboxIdx]) return;
  paletteWidget("editor").generatorOpen = false;
  lightboxViewZoom = 1;
  lightboxViewOffset = { x: 0, y: 0 };
  lightboxEditBase = null;
  clearLightboxCrop();
  const canvas = els.lightboxPaintCanvas;
  canvas.width = sourceImage.naturalWidth;
  canvas.height = sourceImage.naturalHeight;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(sourceImage, 0, 0, canvas.width, canvas.height);
  lightboxPaintOverlay.width = canvas.width;
  lightboxPaintOverlay.height = canvas.height;
  resetLightboxPaintSession();
  setLightboxPaintMode("idle");
  updateLightboxPaintUndo();
  lightboxPainting = true;
  renderEditorPalette();
  els.lightbox.classList.add("is-editing");
  els.lightboxImg.classList.add("hidden");
  canvas.classList.remove("hidden");
  updateLightboxPaintDisplaySize();
  syncLightboxPaletteTop();
  els.lightboxPaintToolbar.classList.remove("hidden");
  els.lightboxMirrorTools.classList.remove("hidden");
  positionLightboxMirrorTools();
  els.lightboxPaintBtn.classList.add("hidden");
}

function detectLightboxDefaultFillMode(imageData) {
  const data = imageData?.data || [];
  const pixels = Math.floor(data.length / 4);
  if (!pixels) return "sketch";
  const stride = Math.max(1, Math.floor(pixels / 20000));
  let sampled = 0, white = 0, chromatic = 0, neutral = 0;
  for (let index = 0; index < pixels; index += stride) {
    const offset = index * 4;
    if (data[offset + 3] < 32) continue;
    const r = data[offset], g = data[offset + 1], b = data[offset + 2];
    const high = Math.max(r, g, b), low = Math.min(r, g, b);
    const spread = high - low;
    sampled++;
    if (low >= 232) white++;
    if (spread >= 28 && spread / Math.max(1, high) >= .14) chromatic++;
    if (spread <= 18) neutral++;
  }
  if (!sampled) return "sketch";
  const whiteRatio = white / sampled;
  const chromaticRatio = chromatic / sampled;
  const neutralRatio = neutral / sampled;
  return (whiteRatio >= .55 && chromaticRatio <= .2) || (whiteRatio >= .35 && chromaticRatio <= .08 && neutralRatio >= .78)
    ? "sketch" : "material";
}

function cancelLightboxPaint() {
  els.lightboxPaintCanvas.style.transform = "";
  els.lightboxPaintCanvas.style.left = "";
  els.lightboxPaintCanvas.style.maxWidth = "";
  els.lightboxPaintCanvas.style.maxHeight = "";
  lightboxEditBase = null;
  clearLightboxCrop();
  clearCompositeHover();
  lightboxPainting = false;
  lightboxPanSpaceDown = false; lightboxViewDrag = null;
  els.lightbox.classList.remove("is-view-pan", "is-view-pan-active");
  $("lightboxLeftTools").classList.add("hidden");
  lightboxDrawing = false;
  hideLightboxBrushRing();
  resetLightboxPaintSession();
  lightboxPaintOverlay.width = 0;
  lightboxPaintOverlay.height = 0;
  els.lightboxPaintCanvas.classList.add("hidden");
  els.lightboxPaintCanvas.classList.remove("is-rotate-target");
  els.lightboxPaintCanvas.style.width = "";
  els.lightboxPaintCanvas.style.height = "";
  els.lightboxPaintToolbar.classList.add("hidden");
  els.lightboxMirrorTools.classList.add("hidden");
  els.lightboxCanvasPicker.classList.add("hidden");
  els.lightboxImg.classList.remove("hidden");
  els.lightbox.classList.remove("is-editing");
  const editable = lightboxImages.length === 1 && !!lightboxSourceNodeId;
  els.lightboxPaintBtn.classList.toggle("hidden", !editable);
}

function paintCanvasPoint(ev) {
  const canvas = els.lightboxPaintCanvas;
  const rect = canvas.getBoundingClientRect();
  return { x: (ev.clientX - rect.left) * canvas.width / rect.width, y: (ev.clientY - rect.top) * canvas.height / rect.height, scale: canvas.width / rect.width };
}

function updateLightboxPaintDisplaySize() {
  const canvas = els.lightboxPaintCanvas;
  if (!lightboxPainting || !canvas.width || !canvas.height) return;
  const palette = $("lightboxLeftTools");
  const wide = window.innerWidth >= 768;
  const paletteExpanded = wide && !palette.querySelector(".quick-palette-body").classList.contains("hidden");
  const paletteWidth = paletteExpanded ? palette.offsetWidth : 0;
  const leftSpace = paletteWidth ? 16 + paletteWidth + 24 : 16;
  const rightSpace = Math.max(80, els.lightboxMirrorTools.offsetWidth) + 40;
  const maxWidth = Math.max(1, Math.min(window.innerWidth * .9, window.innerWidth - leftSpace - rightSpace));
  const maxHeight = Math.max(1, window.innerHeight * .82);
  // 默认最多按原图 1:1 像素显示，避免小图被自动放大后产生插值模糊。
  const displayScale = Math.min(1, maxWidth / canvas.width, maxHeight / canvas.height);
  canvas.style.width = `${Math.max(1, Math.round(canvas.width * displayScale))}px`;
  canvas.style.height = `${Math.max(1, Math.round(canvas.height * displayScale))}px`;
  palette.style.setProperty("--editor-palette-left", "16px");
  canvas.style.maxWidth = "none";
  canvas.style.maxHeight = "none";
  const layoutOffsetX = Math.round((leftSpace - rightSpace) / 2);
  canvas.style.left = `${layoutOffsetX}px`;
  const hasViewTransform = lightboxViewZoom !== 1 || lightboxViewOffset.x !== 0 || lightboxViewOffset.y !== 0;
  canvas.style.transform = hasViewTransform
    ? `translate(${Math.round(lightboxViewOffset.x)}px, ${Math.round(lightboxViewOffset.y)}px) scale(${lightboxViewZoom})`
    : "";
  positionLightboxMirrorTools();
  canvas.dispatchEvent(new Event("canvasflow-image-view-change"));
}

function resetLightboxImageView() {
  lightboxViewZoom = 1;
  lightboxViewOffset = { x: 0, y: 0 };
  lightboxViewDrag = null;
  els.lightbox.classList.remove("is-view-pan-active");
  updateLightboxPaintDisplaySize();
}

function finishLightboxViewPan(event) {
  if (!lightboxViewDrag || event.pointerId !== lightboxViewDrag.pointerId) return;
  event.stopImmediatePropagation();
  lightboxViewDrag = null;
  els.lightbox.classList.remove("is-view-pan-active");
  if (els.lightbox.hasPointerCapture(event.pointerId)) els.lightbox.releasePointerCapture(event.pointerId);
}
