function updateLightboxPaintUndo() {
  els.lightboxPaintUndo.disabled = lightboxEditUndoStack.length === 0;
}

function captureLightboxEditState() {
  return { selectionState: captureLightboxSelection(), base: lightboxEditBase, width: els.lightboxPaintCanvas.width, height: els.lightboxPaintCanvas.height, actions: lightboxPaintActions.slice(), fills: lightboxFillActions.slice(), placed: cloneLightboxPlacedImage(), selected: lightboxPlacedSelected, flipX: lightboxBaseFlipX, flipY: lightboxBaseFlipY };
}

function restoreLightboxEditState(snapshot) {
  restoreLightboxSelection(snapshot.selectionState);
  lightboxEditBase = snapshot.base;
  els.lightboxPaintCanvas.width = lightboxPaintOverlay.width = snapshot.width;
  els.lightboxPaintCanvas.height = lightboxPaintOverlay.height = snapshot.height;
  lightboxPaintActions = snapshot.actions.slice(); lightboxFillActions = snapshot.fills.slice();
  lightboxPlacedImage = cloneLightboxPlacedImage(snapshot.placed); lightboxPlacedSelected = snapshot.selected;
  lightboxBaseFlipX = snapshot.flipX; lightboxBaseFlipY = snapshot.flipY;
  markLightboxFillLayerDirty();
  syncLightboxPlacedControls(); rebuildLightboxPaintOverlay(); updateLightboxPaintDisplaySize();
}

function beginLightboxHistoryStep(stack) {
  if (!lightboxPainting || lightboxDrawing || lightboxPenDrag || !stack.length) return false;
  clearLightboxCrop();
  lightboxPaintCurrentAction = null;
  return true;
}

function undoLightboxPaint() {
  if (!beginLightboxHistoryStep(lightboxEditUndoStack)) return;
  const snapshot = captureLightboxEditState();
  const undoAction = lightboxEditUndoStack.pop();
  undoAction();
  lightboxEditRedoStack.push({ undoAction, snapshot });
  syncLightboxPlacedControls();
  rebuildLightboxPaintOverlay();
  updateLightboxPaintUndo();
  updateLightboxPaintDisplaySize();
}

function redoLightboxPaint() {
  if (!beginLightboxHistoryStep(lightboxEditRedoStack)) return;
  const entry = lightboxEditRedoStack.pop();
  restoreLightboxEditState(entry.snapshot);
  lightboxEditUndoStack.push(entry.undoAction);
  updateLightboxPaintUndo();
}

function pushLightboxEditUndo(undoAction) {
  lightboxEditRedoStack = [];
  lightboxEditUndoStack.push(undoAction);
  if (lightboxEditUndoStack.length > 50) lightboxEditUndoStack.shift();
  updateLightboxPaintUndo();
}
