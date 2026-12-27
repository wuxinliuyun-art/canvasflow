const lightboxTools = {
  idle: { button: "lightboxPaintPointer", select: () => setLightboxPaintMode(lightboxPlacedImage ? "transform" : "idle") },
  transform: { begin: beginLightboxTransform, canvas: "transform" },
  brush: { button: "lightboxPaintBrush", canvas: "brush", color: true, size: 36, min: 4, max: 120 },
  "color-brush": { fill: true, prepare: prepareLightboxInk, button: "lightboxColorBrush", canvas: "brush", color: true, size: 36, min: 4, max: 160, pressed: true, panel: true },
  eraser: { fill: true, button: "lightboxPaintEraser", canvas: "eraser", size: 36, min: 4, max: 120, pressed: true },
  arrow: { shape: true, button: "lightboxPaintArrow", canvas: "arrow", color: true, size: 4, min: 1, max: 16 },
  rect: { shape: true, button: "lightboxPaintRect", canvas: "rect", color: true, size: 4, min: 1, max: 16 },
  pen: { begin: beginLightboxPen, button: "lightboxPenTool", color: true, pressed: true, crosshair: true },
  crop: { begin: beginLightboxCrop, button: "lightboxCropBtn", crosshair: true, select() {
    setLightboxPaintMode("crop");
    toast("拖框选择保留区域，再点击应用裁剪");
  } },
  "pick-color": { begin: pickLightboxColor, button: "lightboxColorPicker", pressed: true, panel: true, crosshair: true, select() {
    if (lightboxPaintMode === "pick-color") return setLightboxPaintMode(lightboxPickReturnMode);
    lightboxPickReturnMode = lightboxPaintMode;
    setLightboxPaintMode("pick-color");
  } }
};
const lightboxCanvasModes = new Set(Object.values(lightboxTools).map(tool => tool.canvas).filter(Boolean));

// 画笔/笔刷大小滑块的 [ / ]（含全角【 】）快捷键唯一实现：所有画布编辑器（灯箱、取色蒙版、
// 局部重绘蒙版）共用。stepOverride 用于灯箱画笔的 ±4 档；值变化经 input 事件广播，
// 由各编辑器既有的 input 监听完成记忆与笔刷圆环/蒙版预览同步。
function adjustRangeByBracketKey(event, input, stepOverride) {
  const direction = event.code === "BracketLeft" || event.key === "[" || event.key === "【" ? -1
    : event.code === "BracketRight" || event.key === "]" || event.key === "】" ? 1 : 0;
  const target = event.target;
  const isTextEditing = target && target !== input && (target.matches?.("textarea, select, input:not([type=range]):not([type=color])") || target.isContentEditable);
  if (!direction || isTextEditing || event.ctrlKey || event.altKey || event.metaKey || event.isComposing || !input || input.disabled) return false;
  const min = Number(input.min);
  const max = Number(input.max);
  const step = Number(stepOverride) || Number(input.step) || 1;
  const next = Math.max(Number.isFinite(min) ? min : -Infinity, Math.min(Number.isFinite(max) ? max : Infinity, Number(input.value) + direction * step));
  if (next !== Number(input.value)) {
    input.value = String(next);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }
  event.preventDefault();
  return true;
}

function bindImageEditor() {
  lightboxPaintOverlay = document.createElement("canvas");
  createSelectionOverlay();
  lightboxCropApply = $("lightboxCropApply");
  lightboxFillLayer = document.createElement("canvas");
  bindPenSelection();
  bindLineArt();
  lightboxCropApply.onclick = applyLightboxCrop;
  bindEditorNavigation();
  els.lightboxPaintCanvas.addEventListener("pointerdown", ev => {
    if (!lightboxPainting || ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    const tool = lightboxTools[lightboxPaintMode];
    if (tool.begin) return tool.begin(ev, paintCanvasPoint(ev));
    if (tool.size != null) beginLightboxStroke(ev, paintCanvasPoint(ev), tool);
  });

  els.lightboxPaintCanvas.addEventListener("pointermove", ev => {
    if (lightboxViewDrag) return;
    if (lightboxPenDrag) return moveLightboxPen(ev);
    if (lightboxCropDrag) return updateLightboxCrop(paintCanvasPoint(ev));
    if (lightboxTransformDrag) return updateLightboxPlacedTransform(paintCanvasPoint(ev));
    if (lightboxPaintMode === "transform") {
      const hit = lightboxPlacedHit(paintCanvasPoint(ev));
      els.lightboxPaintCanvas.classList.toggle("is-rotate-target", hit?.type === "rotate");
      return;
    }
    if (!lightboxDrawing) return;
    const p = paintCanvasPoint(ev);
    if (!lightboxPaintCurrentAction) return;
    if (isLightboxShapeAction(lightboxPaintCurrentAction)) {
      lightboxPaintCurrentAction.points[1] = p;
      rebuildLightboxPaintOverlay();
      return;
    }
    const previous = lightboxPaintCurrentAction.points[lightboxPaintCurrentAction.points.length - 1];
    const layer = ["eraser", "color-brush"].includes(lightboxPaintCurrentAction.mode) ? getLightboxFillLayer() : lightboxPaintOverlay;
    lightboxPaintCurrentAction.points.push(p);
    drawLightboxPaintSegment(layer.getContext("2d"), lightboxPaintCurrentAction, previous, p);
    renderLightboxPaintComposite();
  });
  els.lightboxPaintCanvas.addEventListener("pointermove", ev => syncLightboxBrushRing(ev.clientX, ev.clientY));
  els.lightboxPaintCanvas.addEventListener("pointerleave", () => {
    if (!lightboxTransformDrag) els.lightboxPaintCanvas.classList.remove("is-rotate-target");
    hideLightboxBrushRing();
  });
  els.lightboxPaintCanvas.addEventListener("pointerup", finishLightboxPointerAction);
  els.lightboxPaintCanvas.addEventListener("pointercancel", finishLightboxPointerAction);
  els.lightboxPaintCanvas.addEventListener("dragstart", ev => ev.preventDefault());
  els.lightboxPaintCanvas.addEventListener("lostpointercapture", finishLightboxPointerAction);
  for (const [mode, tool] of Object.entries(lightboxTools)) {
    if (tool.button) $(tool.button).onclick = tool.select || (() => setLightboxPaintMode(mode));
  }
  els.lightboxPaintBtn.onclick = () => startLightboxPaint().catch(error => toast(`原图加载失败：${error.message || "无法读取图片"}`));
  els.lightboxMattingBtn.onclick = () => {
    const node = findNode(lightboxSourceNodeId);
    if (!node) return toast("原图片节点已被删除");
    hideLightbox();
    openImageRegionMatting(node);
  };

  els.lightboxPaintUndo.onclick = undoLightboxPaint;
  $("lightboxImageReset").onclick = resetLightboxImageView;
  els.lightboxPaintSize.addEventListener("input", () => {
    const tool = lightboxTools[lightboxPaintMode];
    if (tool?.size != null) tool.size = Number(els.lightboxPaintSize.value);
    syncLightboxBrushRing();
  });
  els.lightboxInsertBtn.onclick = () => {
    const candidates = state.nodes.filter(node => node.id !== lightboxSourceNodeId && nodeImageReference(node));
    if (!candidates.length) return toast("画布中没有其他可置入的图片节点");
    els.lightboxCanvasPickerList.innerHTML = "";
    candidates.forEach(node => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "lightbox-canvas-picker-item";
      const label = compositeNodeLabel(node);
      button.title = label;
      button.setAttribute("aria-label", `置入 ${label}`);
      button.disabled = true;
      const thumbnail = document.createElement("img");
      thumbnail.alt = label;
      thumbnail.draggable = false;
      const caption = document.createElement("span");
      caption.textContent = label;
      button.append(thumbnail, caption);
      let sourceUrl = "";
      button.onclick = async () => {
        if (!sourceUrl) return;
        els.lightboxCanvasPicker.classList.add("hidden");
        try {
          await placeImageInLightbox(sourceUrl);
        } catch (error) {
          console.error("[图片编辑] 从画布置入失败", { nodeId: node.id, message: error.message });
          toast(`置入图片失败：节点原图可能已丢失或目录无权限；请检查 data 素材目录。${error.message || ""}`);
        }
      };
      els.lightboxCanvasPickerList.appendChild(button);
      materializeReferenceImage(nodeImageReference(node)).then(source => {
        if (!source) throw new Error("无法读取节点原图");
        thumbnail.src = source;
        sourceUrl = source;
        button.disabled = false;
      }).catch(error => {
        button.classList.add("is-unavailable");
        caption.textContent = "图片不可用";
        console.warn("[图片编辑] 置入缩略图加载失败", { nodeId: node.id, message: error.message });
      });
    });
    els.lightboxCanvasPicker.classList.remove("hidden");
  };
  els.lightboxCanvasPickerClose.onclick = () => els.lightboxCanvasPicker.classList.add("hidden");
  els.lightboxFlipHorizontal.onclick = () => flipLightboxSelection("x");
  els.lightboxFlipVertical.onclick = () => flipLightboxSelection("y");
  els.lightboxPaintCancel.onclick = hideLightbox;
  els.lightboxPaintConfirm.onclick = () => saveLightboxEditsToNode("已生成局部修改图片节点");

  els.lightboxClose.onclick = hideLightbox;
  els.lightboxPrev.onclick = lightboxPrev;
  els.lightboxNext.onclick = lightboxNext;
  els.lightbox.querySelector(".lightbox-bg").onclick = () => { if (!lightboxPainting) hideLightbox(); };
  els.lightbox.addEventListener("wheel", ev => {
    if (ev.target.closest(".editor-quick-palette")) return;
    if (lightboxPainting) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      if (!ev.target.closest("#lightboxPaintCanvas, .lightbox-bg") || lightboxDrawing || lightboxPenDrag || lightboxTransformDrag || lightboxCropDrag || lightboxViewDrag) return;
      const rect = els.lightboxPaintCanvas.getBoundingClientRect();
      const nextZoom = Math.max(.25, Math.min(16, lightboxViewZoom * Math.exp(-ev.deltaY * (ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? window.innerHeight : 1) * .0015)));
      const ratio = nextZoom / lightboxViewZoom;
      lightboxViewOffset.x += (ev.clientX - (rect.left + rect.width / 2)) * (1 - ratio);
      lightboxViewOffset.y += (ev.clientY - (rect.top + rect.height / 2)) * (1 - ratio);
      lightboxViewZoom = nextZoom;
      updateLightboxPaintDisplaySize();
      syncLightboxBrushRing(ev.clientX, ev.clientY);
      return;
    }
    if (lightboxImages.length <= 1) return;
    ev.preventDefault();
    if (ev.deltaY < 0) lightboxPrev(); else lightboxNext();
  }, { passive: false, capture: true });
  els.lightboxDots.addEventListener("click", ev => {
    var dot = ev.target.closest(".lightbox-dot");
    if (!dot) return;
    var idx = parseInt(dot.getAttribute("data-idx"), 10);
    if (idx >= 0 && idx < lightboxImages.length) {
      lightboxIdx = idx;
      updateLightboxImage();
    }
  });
  document.addEventListener("keydown", ev => {
    if (els.lightbox.classList.contains("hidden")) return;
    if (ev.key === "Escape") {
      ev.preventDefault();
      hideLightbox();
    }
    if (ev.key === "ArrowLeft") { ev.preventDefault(); lightboxPrev(); }
    if (ev.key === "ArrowRight") { ev.preventDefault(); lightboxNext(); }
  });
  window.addEventListener("resize", updateLightboxPaintDisplaySize);
  window.addEventListener("resize", syncLightboxPaletteTop);
  // 换色工具条高度变化（上色模式/容差等调节行显隐）会挤占调色盘可用高度，跟着重新等比适配
  new ResizeObserver(syncLightboxPaletteTop).observe(document.getElementById("lightboxPaletteTools"));
}

function bindEditorNavigation() {
  window.addEventListener("keydown", event => {
    if (!lightboxPainting || event.code !== "Space" || event.isComposing || event.target.closest?.("dialog,textarea,input:not([type='range']):not([type='checkbox']),select,[contenteditable='true']")) return;
    event.preventDefault(); event.stopImmediatePropagation();
    lightboxPanSpaceDown = true;
    els.lightbox.classList.add("is-view-pan");
    hideLightboxBrushRing();
    els.lightboxPaintCanvas.dispatchEvent(new Event("canvasflow-image-view-change"));
  }, true);
  window.addEventListener("keyup", event => {
    if (event.code !== "Space") return;
    lightboxPanSpaceDown = false;
    els.lightbox.classList.remove("is-view-pan");
    els.lightboxPaintCanvas.dispatchEvent(new Event("canvasflow-image-view-change"));
  }, true);
  window.addEventListener("blur", () => {
    lightboxPanSpaceDown = false; lightboxViewDrag = null;
    els.lightbox.classList.remove("is-view-pan", "is-view-pan-active");
  });

  els.lightbox.addEventListener("pointerdown", event => {
    if (!lightboxPainting || !(event.button === 1 || event.button === 0 && lightboxPanSpaceDown)) return;
    if (event.target !== els.lightbox && !event.target.closest("#lightboxPaintCanvas,.lightbox-bg")) return;
    if (lightboxDrawing || lightboxPenDrag || lightboxTransformDrag || lightboxCropDrag) return;
    event.preventDefault(); event.stopImmediatePropagation();
    lightboxViewDrag = { ...lightboxViewOffset, startX: event.clientX, startY: event.clientY, pointerId: event.pointerId };
    els.lightbox.setPointerCapture(event.pointerId);
    els.lightbox.classList.add("is-view-pan-active");
    els.lightboxPaintCanvas.dispatchEvent(new Event("canvasflow-image-view-change"));
  }, true);
  els.lightbox.addEventListener("pointermove", event => {
    if (!lightboxViewDrag || event.pointerId !== lightboxViewDrag.pointerId) return;
    event.preventDefault(); event.stopImmediatePropagation();
    lightboxViewOffset = { x: lightboxViewDrag.x + event.clientX - lightboxViewDrag.startX, y: lightboxViewDrag.y + event.clientY - lightboxViewDrag.startY };
    updateLightboxPaintDisplaySize();
  }, true);
  for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) els.lightbox.addEventListener(name, finishLightboxViewPan, true);
}

function bindPenSelection() {
  $("lightboxPenClose").onclick = closeLightboxPenPath;
  $("lightboxSelectionOperation").onchange = event => {
    if (lightboxPenClosed || !lightboxPenPoints.length) return;
    const previous = captureLightboxSelection();
    lightboxPenOperation = event.target.value;
    rememberLightboxSelection(previous); syncLightboxSelectionOverlay();
  };
  $("lightboxSelectionClear").onclick = () => {
    if (lightboxPenDrag) return;
    const previous = captureLightboxSelection();
    restoreLightboxSelection(null); rememberLightboxSelection(previous);
  };
  $("lightboxSelectionFill").onclick = () => {
    if (!lightboxSelection?.hasPixels || document.querySelector(".region-hue-dialog")) return;
    const source = lightboxFillSourceImageData(true);
    const color = els.lightboxPaintColor.value;
    const action = { kind: "fill", color, ...buildLightboxFillLayer(lightboxSelection.mask, source, color), mask: lightboxSelection.mask };
    lightboxFillActions.push(action);
    pushLightboxEditUndo(() => { lightboxFillActions.splice(lightboxFillActions.indexOf(action), 1); markLightboxFillLayerDirty(); });
    markLightboxFillLayerDirty(); renderLightboxPaintComposite();
  };
  els.lightboxPaintCanvas.addEventListener("canvasflow-image-view-change", syncLightboxSelectionOverlay);
  document.addEventListener("keydown", event => {
    if (!lightboxPainting || lightboxPaintMode !== "pen" || event.target.closest?.("input,textarea,select,[contenteditable='true']")) return;
    if (!["Escape", "Enter", "Delete", "Backspace"].includes(event.key)) return;
    event.preventDefault(); event.stopImmediatePropagation();
    if (lightboxPenDrag) return;
    if (event.key === "Enter") return closeLightboxPenPath();
    const previous = captureLightboxSelection();
    if (event.key === "Escape") {
      if (!lightboxPenPoints.length) return setLightboxPaintMode("idle");
      if (lightboxPenClosed) return setLightboxPaintMode("idle");
      lightboxPenPoints = [];
    }
    else if (lightboxPenSelected >= 0) lightboxPenPoints.splice(lightboxPenSelected, 1);
    else return;
    lightboxPenSelected = lightboxPenPoints.length - 1;
    if (lightboxPenClosed) {
      // 锚点删到不足 3 个时放弃当前路径：从折叠里剔除它（只剩归档路径时选区=归档折叠，否则无选区）
      if (lightboxPenPoints.length < 3) { lightboxPenClosed = false; updateLightboxPenMask(); }
      else updateLightboxPenMask();
    }
    rememberLightboxSelection(previous); syncLightboxSelectionOverlay();
  }, true);
}

function createSelectionOverlay() {
  lightboxSelectionOverlay = document.createElement("canvas");
  lightboxSelectionOverlay.className = "lightbox-selection-overlay hidden";
  lightboxSelectionOverlay.setAttribute("aria-hidden", "true");
  els.lightbox.appendChild(lightboxSelectionOverlay);
}
