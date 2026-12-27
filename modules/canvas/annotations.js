function annotationId() {
  return `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

function findAnnotation(id) {
  return state.annotations.find(item => item.id === id) || null;
}

function buildAnnotationElement(ann) {
  const el = document.createElement("div");
  el.className = "canvas-annotation";
  el.dataset.id = ann.id;
  el.tabIndex = 0;
  el.textContent = ann.text;
  return el;
}

function renderAnnotations() {
  const layer = els.annotations;
  if (!layer) return; // 旧壳/旧 index.html 无标注层时静默降级
  // 编辑中的标注元素持有输入焦点，只同步位置不重建，避免打断输入
  if (layer.querySelector(".canvas-annotation.is-editing")) {
    syncAnnotationPositions();
    syncAnnotationSelectionClasses();
    return;
  }
  layer.replaceChildren(...state.annotations.map(buildAnnotationElement));
  syncAnnotationPositions();
  syncAnnotationSelectionClasses();
}

function syncAnnotationPositions() {
  if (!els.annotations) return;
  for (const el of els.annotations.querySelectorAll(".canvas-annotation")) {
    const ann = findAnnotation(el.dataset.id);
    if (!ann) continue;
    el.style.left = `${ann.x * state.view.scale + state.view.x}px`;
    el.style.top = `${ann.y * state.view.scale + state.view.y}px`;
  }
}

function syncAnnotationSelectionClasses() {
  if (!els.annotations) return;
  for (const el of els.annotations.querySelectorAll(".canvas-annotation")) {
    el.classList.toggle("is-selected", el.dataset.id === state.selectedAnnotationId);
  }
}

function selectAnnotation(id) {
  state.selectedAnnotationId = id;
  if (state.selected.size) {
    state.selected.clear();
    syncSelectedNodeClasses();
  }
  syncAnnotationSelectionClasses();
}

function createAnnotationAt(world) {
  const ann = { id: annotationId(), text: "", x: world.x, y: world.y };
  state.annotations.push(ann);
  selectAnnotation(ann.id);
  renderAnnotations();
  startAnnotationEdit(ann.id, true);
}

function startAnnotationEdit(id, selectAll = false) {
  const el = els.annotations.querySelector(`.canvas-annotation[data-id="${CSS.escape(id)}"]`);
  const ann = findAnnotation(id);
  if (!el || !ann) return;
  try { el.contentEditable = "plaintext-only"; } catch { el.contentEditable = "true"; }
  el.classList.add("is-editing");
  el.focus();
  const range = document.createRange();
  range.selectNodeContents(el);
  if (selectAll) {
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  } else {
    // 再次编辑：光标落到文字末尾。focus 默认停在段首，长文本下光标不明显，容易被误读成“没有出现输入框”
    range.collapse(false);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }
}

function commitAnnotationEdit(el) {
  if (!el.isContentEditable) return;
  const ann = findAnnotation(el.dataset.id);
  const cancelled = el.dataset.cancelEdit === "1";
  delete el.dataset.cancelEdit;
  el.contentEditable = "false";
  el.classList.remove("is-editing");
  if (cancelled || !ann) { renderAnnotations(); return; } // Escape 取消：保留原文
  const next = (el.innerText || "").replace(/\u00a0/g, " ").replace(/\s+$/, "").trim();
  if (!next) {
    // 清空文本 = 删除标注（新建即放弃不进历史；原本有文字的进历史）
    const hadText = !!ann.text;
    state.annotations = state.annotations.filter(item => item.id !== ann.id);
    if (state.selectedAnnotationId === ann.id) state.selectedAnnotationId = "";
    if (hadText) pushHistory();
    renderAnnotations();
    return;
  }
  if (next !== ann.text) {
    ann.text = next;
    pushHistory();
  }
  renderAnnotations();
}

function deleteSelectedAnnotation() {
  const id = state.selectedAnnotationId;
  if (!id || !findAnnotation(id)) return false;
  state.annotations = state.annotations.filter(item => item.id !== id);
  state.selectedAnnotationId = "";
  pushHistory();
  renderAnnotations();
  return true;
}

function bindCanvasAnnotations() {
  if (els.annotations) {
    els.annotations.addEventListener("mousedown", ev => {
      const el = ev.target.closest(".canvas-annotation");
      if (!el) return;
      if (el.isContentEditable) return; // 编辑中走原生文本选择
      if (ev.button !== 0) return; // 右键/中键交给画布（菜单、平移）
      ev.stopPropagation();
      hideMenu();
      els.projectMenu.classList.add("hidden");
      const id = el.dataset.id;
      els.viewport.focus({ preventScroll: true });
      const ann = findAnnotation(id);
      if (!ann) return;
      selectAnnotation(id);
      drag = { type: "annotation", id, sx: ev.clientX, sy: ev.clientY, ox: ann.x, oy: ann.y, moved: false };
    });

    els.annotations.addEventListener("dblclick", ev => {
      const el = ev.target.closest(".canvas-annotation");
      if (!el) return;
      ev.preventDefault();
      ev.stopPropagation();
      if (el.isContentEditable) return; // 已在编辑中：不吞原生双击选词
      startAnnotationEdit(el.dataset.id, false);
    });

    els.annotations.addEventListener("focusout", ev => {
      const el = ev.target.closest?.(".canvas-annotation");
      if (el?.isContentEditable) commitAnnotationEdit(el);
    });

    els.annotations.addEventListener("keydown", ev => {
      const el = ev.target.closest?.(".canvas-annotation");
      if (!el || !el.isContentEditable) return;
      ev.stopPropagation(); // 编辑期间屏蔽画布快捷键（Delete/Space/Ctrl+Z）
      if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing && ev.keyCode !== 229) {
        ev.preventDefault();
        el.blur();
      } else if (ev.key === "Escape") {
        el.dataset.cancelEdit = "1";
        el.blur();
      }
    });
  }
}
