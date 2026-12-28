function syncCustomMaterialsList() {
  renderLibraryList("text", els.customTextsList);
  renderLibraryList("image", els.customMaterialsList);
  renderLibraryList("multi", els.multiNodeTemplatesList);
}
function normalizeMultiNodeTemplate(item) {
  const value = normalizeTemplate(item);
  value.nodes = Array.isArray(value.nodes) ? value.nodes : [];
  value.edges = Array.isArray(value.edges) ? value.edges : [];
  value.imageFiles = Array.isArray(value.imageFiles) ? value.imageFiles : [];
  return value;
}

function customMaterialImageUrl(fileName) {
  const path = `/download/images/${encodeURIComponent(fileName || "")}`;
  return desktop ? `https://canvasflow-data.local/${encodeURIComponent(fileName || "")}` : path;
}

function renderLibraryList(kind, container) {
  if (!container) return;
  const items = libraryItems(kind);
  container.innerHTML = items.map(item => `<div class="material-item" data-kind="${kind}" data-id="${escHtml(item.id)}">
    <button class="material-drag-handle" type="button" title="拖动排序" aria-label="拖动排序">⋮⋮</button>
    ${kind === "image" ? `<img class="material-thumb" src="${customMaterialImageUrl(item.fileName)}" alt="${escHtml(item.name)}" title="双击放大预览">` : ""}
    <span class="material-copy ${kind !== "image" ? "with-preview" : ""}"><span class="material-name" title="${escHtml(item.name)}">${escHtml(item.name)}</span>${kind === "text" ? `<span class="material-content-preview" title="${escHtml(item.content || "")}">${escHtml((item.content || "").replace(/\s+/g, " "))}</span>` : kind === "multi" ? `<span class="material-content-preview">${uiLanguage === "en" ? `${item.nodes.length} nodes · ${item.edges.length} connections` : `${item.nodes.length} 个节点 · ${item.edges.length} 条连线`}</span>` : ""}</span>
    <button class="material-rename-btn" title="编辑">✎</button>
    <button class="material-del-btn" title="删除素材">×</button>
  </div>`).join("");
  bindLibraryDragSort(kind, container);
}

// 自定义节点和关键词组件共用拖拽手柄、落点指示与排序保存。
function bindLibraryDragSort(kind, container) {
  const dropIndicator = document.createElement("div");
  dropIndicator.className = "material-drop-indicator hidden";
  container.appendChild(dropIndicator);
  let dropTargetId = "";
  let dropAfter = false;
  container.querySelectorAll(".material-item").forEach(row => {
    const kind = row.dataset.kind, id = row.dataset.id;
    const handle = row.querySelector(".material-drag-handle");
    handle.onpointerdown = () => { row.draggable = true; };
    handle.onpointerup = () => { if (!row.classList.contains("is-dragging")) row.draggable = false; };
    row.ondragstart = ev => {
      if (!row.draggable) { ev.preventDefault(); return; }
      row.classList.add("is-dragging");
      ev.dataTransfer.effectAllowed = "move";
      ev.dataTransfer.setData("text/plain", `${kind}:${id}`);
    };
    row.ondragend = () => {
      row.draggable = false;
      row.classList.remove("is-dragging");
      dropIndicator.classList.add("hidden");
      dropTargetId = "";
    };
    const thumb = row.querySelector(".material-thumb");
    if (thumb) thumb.ondblclick = ev => {
      ev.preventDefault();
      ev.stopPropagation();
      showLightbox(thumb.src);
    };
    const editButton = row.querySelector(".material-rename-btn");
    if (editButton) editButton.onclick = () => kind === "multi" ? renameMultiNodeTemplate(id) : editTemplate(kind, id);
    const deleteButton = row.querySelector(".material-del-btn");
    if (deleteButton) deleteButton.onclick = () => deleteTemplate(kind, id);
  });
  container.ondragover = ev => {
    const dragging = container.querySelector(".material-item.is-dragging");
    const target = ev.target.closest?.(".material-item");
    if (!dragging || !target || target === dragging || target.dataset.kind !== dragging.dataset.kind) return;
    ev.preventDefault();
    ev.dataTransfer.dropEffect = "move";
    dropAfter = ev.clientY > target.getBoundingClientRect().top + target.offsetHeight / 2;
    dropTargetId = target.dataset.id;
    dropIndicator.style.top = `${target.offsetTop + (dropAfter ? target.offsetHeight : 0) - 1}px`;
    dropIndicator.classList.remove("hidden");
  };
  container.ondrop = ev => {
    const dragging = container.querySelector(".material-item.is-dragging");
    if (!dragging || !dropTargetId) return;
    ev.preventDefault();
    dropIndicator.classList.add("hidden");
    const key = kind === "variable" ? "variableDefinitions" : kind === "text" ? "textTemplates" : kind === "image" ? "imageMaterials" : "multiNodeTemplates";
    const items = kind==="variable" && projectVariables().some(v=>v.id===dragging.dataset.id)?projectVariables():globalLibrary[key];
    const sourceIndex = items.findIndex(item => item.id === dragging.dataset.id);
    if (sourceIndex < 0) return;
    const [movedItem] = items.splice(sourceIndex, 1);
    const targetIndex = items.findIndex(item => item.id === dropTargetId);
    if (targetIndex < 0) { items.splice(sourceIndex, 0, movedItem); return; }
    items.splice(targetIndex + (dropAfter ? 1 : 0), 0, movedItem);
    persistLibraries();
    console.info(`[素材排序] ${kind}：${globalLibrary[key].map(item => item.name).join(" → ")}`);
    if (kind === "variable") { markDirty(); renderVariableDefinitions(); renderNodes(); }
    else renderLibraryList(kind, container);
  };
}

function escHtml(s) { return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"); }

function templateLocation(kind, id) {
  const key = kind === "text" ? "textTemplates" : kind === "image" ? "imageMaterials" : "multiNodeTemplates";
  const index = globalLibrary[key].findIndex(x => x.id === id);
  return index >= 0 ? { library: globalLibrary, key, index } : null;
}

function uniqueTemplateName(kind, desired, library, excludeId) {
  const key = kind === "variable" ? "variableDefinitions" : kind === "multi" ? "multiNodeTemplates" : kind === "text" ? "textTemplates" : "imageMaterials";
  const normalize = name => kind === "variable" ? name.toLocaleLowerCase() : name;
  const names = new Set();
  for (const item of library[key] || []) {
    if (excludeId === undefined || item.id !== excludeId) names.add(normalize(item.name));
  }
  let candidate = desired, suffix = 2;
  while (names.has(normalize(candidate))) candidate = `${desired} (${suffix++})`;
  return candidate;
}

function editTemplate(kind, id) {
  const loc = templateLocation(kind, id); if (!loc) return;
  const item = loc.library[loc.key][loc.index];
  if (kind === "text") {
    editingTextTemplate = { id };
    const textTab = els.settings.querySelector('.asset-type-btn[data-asset-tab="text"]');
    if (textTab && !textTab.classList.contains("active")) textTab.click();
    els.customTextName.value = item.name;
    els.customTextContent.value = item.content || "";
    els.customTextAddBtn.textContent = "保存修改";
    els.customTextEditor.classList.remove("hidden");
    els.customTextContent.focus();
    return;
  }
  editingImageTemplate = { id };
  const imageTab = els.settings.querySelector('.asset-type-btn[data-asset-tab="image"]');
  if (imageTab && !imageTab.classList.contains("active")) imageTab.click();
  els.customMaterialName.value = item.name;
  els.customMaterialFileInput.value = "";
  els.customMaterialFileHint.textContent = `当前图片：${item.fileName || "未知文件"}（可选择新图片替换）`;
  els.customMaterialEditorPreview.src = customMaterialImageUrl(item.fileName);
  els.customMaterialEditorPreview.classList.remove("hidden");
  els.customMaterialAddBtn.textContent = "保存修改";
  els.customImageEditor.classList.remove("hidden");
  els.customMaterialName.focus();
}

async function deleteTemplate(kind, id) {
  const loc = templateLocation(kind, id); if (!loc) return;
  const item = loc.library[loc.key][loc.index];
  loc.library[loc.key].splice(loc.index, 1);
  if (kind === "image" && item.fileName) try { await apiFetch("/api/custom-material", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fileName: item.fileName }) }); } catch (e) { console.error("[自定义图片] 删除文件失败", e); }
  if (kind === "multi") {
    if (DEFAULT_MULTI_NODE_TEMPLATES.some(template => template.id === id) && !(globalLibrary.builtinMultiNodeRemovedIds || []).includes(id)) {
      globalLibrary.builtinMultiNodeRemovedIds.push(id);
    }
    for (const image of item.imageFiles || []) {
      if (!image.fileName) continue;
      try { await apiFetch("/api/custom-material", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fileName: image.fileName }) }); }
      catch (e) { console.error("[自定义多个节点] 删除图片副本失败", { fileName: image.fileName, message: e.message }); }
    }
  }
  persistLibraries(); syncCustomMaterialsList(); toast("素材已删除");
}

function postMaterial(name, data) {
  return apiFetch("/api/custom-material", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, data }),
  });
}

async function saveMaterialFile(name, data, failure) {
  const result = await (await postMaterial(name, data)).json();
  if (!result.success) throw new Error(result.error || failure);
  return result.fileName;
}

async function restoreMaterialFile(item, fallback) {
  if (item.data) item.fileName = await saveMaterialFile(item.fileName || fallback, stripDataUrl(item.data), "恢复失败");
  delete item.data;
}

async function addCustomMaterial(source) {
  var name = (els.customMaterialName.value || "").trim();
  if (source?.name) name = source.name;
  if (!name) { toast("请输入素材名称"); return; }
  var file = source?.file || els.customMaterialFileInput.files?.[0];
  var base64 = source?.data || "";
  if (pendingCustomImage) {
    base64 = pendingCustomImage.data || "";
    file = null;
  }
  const editingLoc = !source && editingImageTemplate ? templateLocation("image", editingImageTemplate.id) : null;
  if (editingImageTemplate && !source && !editingLoc) { closeImageTemplateEditor(); toast("保存失败：原图片素材不存在"); return false; }
  if (!file && !base64 && !editingLoc) { toast("请选择图片文件"); return; }
  if (editingLoc && !file && !base64) {
    const item = editingLoc.library[editingLoc.key][editingLoc.index];
    item.name = name;
    item.revision = (item.revision || 1) + 1;
    persistLibraries(); syncCustomMaterialsList(); closeImageTemplateEditor(); toast("图片素材已更新");
    return true;
  }
  const target = globalLibrary;
  if (!editingLoc) name = uniqueTemplateName("image", name, target);
  const srcName = source?.fileName || file?.name || pendingCustomImage?.name || "custom.png";
  const srcMime = source?.mime || file?.type || pendingCustomImage?.mime || "image/png";
  console.log(`[自定义图片] ${editingLoc ? "替换" : "添加"}: 名称=${name}, 原始文件=${srcName}, size=${file?.size || pendingCustomImage?.size || "base64"}`);
  if (!base64) base64 = await fileToBase64(file);
  try {
    const result = await (await postMaterial(srcName, stripDataUrl(base64))).json();
    if (!result.success) { toast("保存失败: " + (result.error || "")); return; }
    console.log("[自定义素材] 服务端保存成功: fileName=" + result.fileName);
    if (editingLoc) {
      const item = editingLoc.library[editingLoc.key][editingLoc.index];
      const oldFileName = item.fileName;
      item.name = name;
      item.fileName = result.fileName;
      item.mime = srcMime;
      item.revision = (item.revision || 1) + 1;
      if (oldFileName && oldFileName !== result.fileName) {
        try {
          await apiFetch("/api/custom-material", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fileName: oldFileName }) });
        } catch (cleanupError) { console.error("[自定义图片] 旧图片清理失败", cleanupError); }
      }
    } else {
      target.imageMaterials.push(normalizeTemplate({ name, fileName: result.fileName, mime: srcMime, revision: 1 }));
    }
    closeImageTemplateEditor();
    persistLibraries();
    syncCustomMaterialsList();
    toast(editingLoc ? "图片素材已更新" : "素材已添加");
    return true;
  } catch (e) {
    console.error("[自定义素材] 保存失败:", e);
    toast("保存失败: " + e.message);
    return false;
  }
}

function addCustomText(source) {
  let name = (source?.name || els.customTextName?.value || "").trim();
  const content = String(source?.content || els.customTextContent?.value || "").trim();
  if (!name) { toast("请输入模板名称"); return false; }
  if (!content) { toast("请输入完整文字内容"); return false; }
  if (!source && editingTextTemplate) {
    const loc = templateLocation("text", editingTextTemplate.id);
    if (!loc) { closeTextTemplateEditor(); toast("保存失败：原文字模板不存在"); return false; }
    const item = loc.library[loc.key][loc.index];
    item.name = name; item.content = content;
    persistLibraries(); syncCustomMaterialsList(); closeTextTemplateEditor(); toast("文字模板已更新");
    return true;
  }
  const target = globalLibrary;
  name = uniqueTemplateName("text", name, target);
  target.textTemplates.push(normalizeTemplate({ name, content, revision: 1 }));
  if (els.customTextName) els.customTextName.value = "";
  if (els.customTextContent) els.customTextContent.value = "";
  if (els.customTextEditor) els.customTextEditor.classList.add("hidden");
  persistLibraries(); syncCustomMaterialsList(); toast("文字模板已添加");
  return true;
}

function closeTextTemplateEditor() {
  editingTextTemplate = null;
  els.customTextName.value = "";
  els.customTextContent.value = "";
  els.customTextAddBtn.textContent = "添加文字模板";
  els.customTextEditor.classList.add("hidden");
}

function closeImageTemplateEditor() {
  editingImageTemplate = null;
  pendingCustomImage = null;
  els.customMaterialName.value = "";
  els.customMaterialFileInput.value = "";
  els.customMaterialFileHint.textContent = "";
  els.customMaterialEditorPreview.src = "";
  els.customMaterialEditorPreview.classList.add("hidden");
  els.customMaterialAddBtn.textContent = "添加图片素材";
  els.customImageEditor.classList.add("hidden");
}

function openLibraryImport(sources) {
  pendingLibraryImport = sources;
  els.libraryImportSource.innerHTML = sources.map((source, i) => `<option value="${i}">${escHtml(source.name)}</option>`).join("");
  renderLibraryImportItems();
  els.libraryImportDialog.classList.remove("hidden");
}

function closeLibraryImport() { els.libraryImportDialog.classList.add("hidden"); pendingLibraryImport = null; }

function renderLibraryImportItems() {
  const source = pendingLibraryImport?.[Number(els.libraryImportSource.value) || 0];
  if (!source) { els.libraryImportItems.innerHTML = ""; return; }
  const rows = [];
  for (const item of source.library.textTemplates || []) rows.push({ kind: "text", item });
  for (const item of source.library.imageMaterials || []) rows.push({ kind: "image", item });
  for (const item of source.library.multiNodeTemplates || []) rows.push({ kind: "multi", item });
  for (const item of source.library.variableDefinitions || []) rows.push({ kind: "variable", item });
  els.libraryImportItems.innerHTML = rows.length ? rows.map(row => `<label class="library-import-item">
    <input type="checkbox" class="library-import-check" data-kind="${row.kind}" data-id="${escHtml(row.item.id)}" checked>
    <span>${row.kind === "text" ? "文字" : row.kind === "image" ? "图片" : row.kind === "multi" ? "多个节点" : "变量"}：${escHtml(row.item.name)}</span>
  </label>`).join("") : '<div class="setting-desc">没有可导入的图文、多个节点或变量</div>';
}

async function confirmLibraryImport() {
  const source = pendingLibraryImport?.[Number(els.libraryImportSource.value) || 0]; if (!source) return;
  const selected = Array.from(els.libraryImportItems.querySelectorAll(".library-import-check:checked"));
  if (!selected.length) return toast("请至少勾选一个素材");
  els.libraryImportConfirmBtn.disabled = true;
  let textCount = 0, imageCount = 0, multiCount = 0, variableCount = 0, failed = 0;
  for (const checkbox of selected) {
    const kind = checkbox.dataset.kind;
    const key = kind === "text" ? "textTemplates" : kind === "image" ? "imageMaterials" : kind === "multi" ? "multiNodeTemplates" : "variableDefinitions";
    const item = source.library[key].find(x => x.id === checkbox.dataset.id); if (!item) continue;
    try {
      if (kind === "text") { if (addCustomText({ ...item })) textCount++; else failed++; }
      else if (kind === "multi") {
        const copy = normalizeMultiNodeTemplate(JSON.parse(JSON.stringify(item)));
        if (globalLibrary.multiNodeTemplates.some(existing => existing.id === copy.id)) copy.id = `tpl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        for (const image of copy.imageFiles) {
          const data = image.data || (image.fileName ? await readMaterialImage(image.fileName, "模板图片不存在：" + image.fileName) : "");
          image.fileName = await saveMaterialFile(image.fileName || "template.png", stripDataUrl(data), "模板图片恢复失败");
          delete image.data;
        }
        copy.name = uniqueTemplateName("multi", copy.name, globalLibrary);
        globalLibrary.multiNodeTemplates.push(copy); multiCount++;
      } else if (kind === "variable") {
        const copy = normalizeVariableDefinition(JSON.parse(JSON.stringify(item)));
        if (globalLibrary.variableDefinitions.some(existing => existing.id === copy.id)) copy.id = uid("var");
        copy.name = uniqueTemplateName("variable", copy.name, globalLibrary);
        globalLibrary.variableDefinitions.push(copy); variableCount++;
      } else {
        const data = item.data || (item.fileName ? await readMaterialImage(item.fileName, "图片文件不存在") : "");
        if (await addCustomMaterial({ ...item, data })) imageCount++; else failed++;
      }
    } catch (e) { failed++; console.error("[导入] 素材导入失败", item.name, e); }
  }
  if (variableCount) { persistLibraries(); renderVariableDefinitions(); }
  els.libraryImportConfirmBtn.disabled = false; closeLibraryImport();
  if (multiCount) { persistLibraries(); syncCustomMaterialsList(); }
  console.log(`[导入] 文字=${textCount}, 图片=${imageCount}, 多节点=${multiCount}, 变量=${variableCount}, 失败=${failed}`);
  toast(`导入完成：文字 ${textCount}，图片 ${imageCount}，多个节点 ${multiCount}，变量 ${variableCount}${failed ? `，失败 ${failed}` : ""}`);
}

async function createNodeFromTemplate(kind, template, x, y) {
  const node = addNode(kind === "text" ? "text" : "image", x, y, false);
  if (kind === "text") node.text = template.content || "";
  else {
    try {
      node.image = await readMaterialImage(template.fileName); node.fileName = template.fileName; node.mime = template.mime || "image/png";
      await externalizeImageField(node, "image", "imageAssetId", node.fileName);
    } catch (e) { state.nodes = state.nodes.filter(x => x.id !== node.id); console.error("[自定义图片] 创建失败", e); return toast("创建失败：素材图片无法读取"); }
  }
  commitCanvasEdit(); toast(kind === "text" ? "已创建自定义文字节点" : "已创建自定义图片节点");
}

async function saveNodeAsTemplate(node) {
  const kind = node.type === "text" ? "text" : "image";
  const content = kind === "text" ? String(node.text || "").trim() : await resolveNodeImageDataUrl(node);
  if (!content) return toast(kind === "text" ? "无法收藏：文字节点内容为空" : "无法收藏：图片节点没有图片");
  const suggested = kind === "text" ? content.split(/\r?\n/)[0].slice(0, 30) : (node.fileName || "自定义图片");
  const name = prompt(translateUiString("自定义素材名称"), suggested); if (name === null || !name.trim()) return;
  const target = globalLibrary;
  const finalName = uniqueTemplateName(kind, name.trim(), target);
  if (kind === "text") {
    const template = normalizeTemplate({ name: finalName, content, revision: 1 });
    target.textTemplates.push(template);
  } else {
    const raw = stripDataUrl(content);
    const originalName = node.fileName || "custom.png";
    try {
      const fileName = await saveMaterialFile(originalName, raw, "保存失败");
      const template = normalizeTemplate({ name: finalName, fileName, mime: node.mime || "image/png", revision: 1 });
      target.imageMaterials.push(template);
    } catch (e) { console.error("[自定义图片] 节点收藏失败", e); return toast("收藏失败：" + e.message); }
  }
  persistLibraries(); syncCustomMaterialsList(); toast("已保存到关键词模板");
}

async function storeMultiTemplateImage(dataUrl, originalName, mime, imageFiles) {
  if (!dataUrl) throw new Error(`图片内容为空：${originalName || "未命名图片"}`);
  const resp = await postMaterial(originalName || "template.png", stripDataUrl(dataUrl));
  const result = await resp.json().catch(() => ({}));
  if (!resp.ok || !result.success || !result.fileName) throw new Error(result.error || `图片副本保存失败：HTTP ${resp.status}`);
  const image = { id: `img_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`, fileName: result.fileName, mime: mime || "image/png" };
  imageFiles.push(image);
  return image.id;
}

async function saveSelectionAsMultiNodeTemplate() {
  const selectedIds = new Set([...state.selected].filter(id => !!findNode(id)));
  if (selectedIds.size < 2) return toast("至少选中 2 个节点才能保存为自定义组件");
  const name = prompt(translateUiString("自定义组件名称"), `多节点模板 ${globalLibrary.multiNodeTemplates.length + 1}`);
  if (name === null || !name.trim()) return;
  const nodes = state.nodes.filter(node => selectedIds.has(node.id)).map(node => JSON.parse(JSON.stringify(node)));
  const edges = state.edges.filter(edge => selectedIds.has(edge.from.node) && selectedIds.has(edge.to.node)).map(edge => JSON.parse(JSON.stringify(edge)));
  const imageFiles = [];
  try {
    await captureMultiTemplateImages(nodes, imageFiles);
    const template = normalizeMultiNodeTemplate({ name: uniqueTemplateName("multi", name.trim(), globalLibrary), nodes, edges, imageFiles, revision: 1 });
    globalLibrary.multiNodeTemplates.push(template);
    persistLibraries(); syncCustomMaterialsList();
    console.info("[自定义多个节点] 已保存", { id: template.id, nodes: nodes.length, edges: edges.length, images: imageFiles.length });
    toast(`已保存 ${nodes.length} 个节点和 ${edges.length} 条内部连线`);
  } catch (error) {
    for (const image of imageFiles) {
      try { await apiFetch("/api/custom-material", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fileName: image.fileName }) }); } catch (_) {}
    }
    console.error("[自定义多个节点] 保存失败", error);
    toast(`保存失败：${error.message || "节点图片无法读取"}；请检查图片文件和程序目录权限后重试`);
  }
}

async function createNodesFromMultiTemplate(template, x, y) {
  if (!template?.nodes?.length) return toast("创建失败：该多节点模板没有节点；请删除后重新保存");
  const data = { nodes: JSON.parse(JSON.stringify(template.nodes)), edges: JSON.parse(JSON.stringify(template.edges || [])) };
  try {
    await hydrateMultiTemplateImages(data.nodes, template.imageFiles || []);
    if (pasteNodes(data, { x, y }) === false) return;
    console.info("[自定义多个节点] 已插入", { id: template.id, nodes: data.nodes.length, edges: data.edges.length });
  } catch (error) {
    console.error("[自定义多个节点] 插入失败", error);
    toast(`创建失败：${error.message || "模板图片无法读取"}；请检查素材文件是否存在后重试`);
  }
}

function renameMultiNodeTemplate(id) {
  const loc = templateLocation("multi", id); if (!loc) return;
  const item = loc.library[loc.key][loc.index];
  const name = prompt(translateUiString("自定义组件名称"), item.name || "多节点模板");
  if (name === null || !name.trim()) return;
  const desired = name.trim();
  item.name = uniqueTemplateName("multi", desired, loc.library, id);
  item.revision = (item.revision || 1) + 1;
  persistLibraries(); syncCustomMaterialsList();
  toast("多节点模板已重命名");
}

function bindTemplateTabs() {
  var assetTabBtns = els.settings.querySelectorAll(".asset-type-btn");
  for (var at = 0; at < assetTabBtns.length; at++) {
    assetTabBtns[at].onclick = function() {
      var name = this.getAttribute("data-asset-tab");
      assetTabBtns.forEach(btn => btn.classList.toggle("active", btn === this));
      els.settings.querySelectorAll(".asset-pane").forEach(pane => pane.classList.toggle("hidden", pane.getAttribute("data-asset-pane") !== name));
    };
  }
  els.newCustomTextBtn.onclick = () => {
    if (editingTextTemplate) closeTextTemplateEditor();
    els.customTextEditor.classList.toggle("hidden");
    els.customImageEditor.classList.add("hidden");
    if (!els.customTextEditor.classList.contains("hidden")) els.customTextName.focus();
  };
  els.newCustomImageBtn.onclick = () => {
    if (editingImageTemplate) closeImageTemplateEditor();
    els.customImageEditor.classList.toggle("hidden");
    els.customTextEditor.classList.add("hidden");
    if (!els.customImageEditor.classList.contains("hidden")) els.customMaterialName.focus();
  };
  els.customTextCancelBtn.onclick = closeTextTemplateEditor;
  els.customImageCancelBtn.onclick = closeImageTemplateEditor;
}

function bindTemplateEditor() {
  els.customMaterialFileBtn.onclick = async () => {
    if (desktop?.chooseImageFile) {
      try {
        const exportPath = state.settings.exportFolderLabel || runtimeExportFolder;
        const result = await desktop.chooseImageFile(exportPath);
        if (result?.cancelled || !result?.data) return;
        pendingCustomImage = result;
        if (els.customMaterialFileHint) {
          els.customMaterialFileHint.textContent = result.name || "";
        }
        if (els.customMaterialEditorPreview) {
          els.customMaterialEditorPreview.src = `data:${result.mime || "image/png"};base64,${result.data}`;
          els.customMaterialEditorPreview.classList.remove("hidden");
        }
      } catch (error) {
        console.error("[自定义图片] 选择图片失败", error);
        toast(`选择图片失败：${error.message || "无法选择图片"}`);
      }
      return;
    }
    els.customMaterialFileInput.click();
  };

  els.customMaterialFileInput.onchange = async function() {
    var file = els.customMaterialFileInput.files?.[0];
    if (els.customMaterialFileHint) {
      els.customMaterialFileHint.textContent = file ? file.name : "";
    }
    if (file && els.customMaterialEditorPreview) {
      try {
        els.customMaterialEditorPreview.src = await fileToDataUrl(file);
        els.customMaterialEditorPreview.classList.remove("hidden");
      } catch (error) {
        console.error("[自定义图片] 预览失败", error);
        toast("图片预览失败：文件可能损坏，请重新选择");
      }
    }
  };

  els.customMaterialAddBtn.onclick = () => addCustomMaterial();
  els.customTextAddBtn.onclick = () => addCustomText();
}
