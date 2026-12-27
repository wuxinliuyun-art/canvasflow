const GLOBAL_LIBRARY_KEY = "canvasflow.globalLibrary.v1";

const DEFAULT_TEXT_TEMPLATES = [
  { id: "builtin_text_image_line_art_v1", name: "图片转线稿", content: "照片变成线稿，外轮廓稍微粗一点，白色背景，不要文字，不要颜色填充", revision: 1 },
  { id: "builtin_text_multi_view_v1", name: "多视角参考", content: "生成参考图的正前侧、左侧、右侧、顶侧，四个视角的视图", revision: 1 },
  { id: "builtin_text_cmf_transfer_v1", name: "cmf迁移", content: "将第二张图的材质迁移应用到一张图的产品上", revision: 1 },
  { id: "builtin_text_hd_restore_v1", name: "高清修复", content: "严格参考输入图片重新绘制，保持原有主体、结构、轮廓、比例、视角、构图、颜色和材质一致，不增加或删除元素。修复模糊、噪点、压缩痕迹和锯齿，重建清晰自然的边缘与细节，真实准确的材质表现，细腻柔和的光影，主体完整居中，背景简洁干净，专业高品质视觉效果，高清，高细节，8K。", revision: 1 },
];
// 已下线的内置文字模板（一次性清扫旧存档已注入条目）：照片转线稿与图片转线稿重复；
// 模特转线稿由案例演示面板提供更直观的演示（2026-11-27 用户要求）
const RETIRED_BUILTIN_TEXT_IDS = ["builtin_text_photo_line_art_v1", "builtin_text_model_line_art_v1"];
// 自带自定义组件（多节点模板）：随软件分发，启动注入全局关键词模板。
// BUILTIN_MULTI_NODE_SEED_VERSION 递增才会向已有用户补发新组件；
// 用户删除过的内置组件记录在 builtinMultiNodeRemovedIds，不随种子版本升级复活。
// imageFiles[].src 指向应用目录 builtin-templates/ 下的随包图片，注入时复制到数据目录。
const BUILTIN_MULTI_NODE_SEED_VERSION = 2;

function builtinMultiNodeTemplates() {
  return [
  {
    id: "builtin_multi_rerender_v1",
    name: "重新渲染",
    revision: 1,
    nodes: [
      { id: "n1", type: "text", x: -520, y: 740, w: 240, h: 172, text: "将第一张图仅作为风格和材质参考，将第二张图图完善细节生成效果图，精致的光影关系，不考虑原图背景而是根据第二张图类型生成合适电商背景" },
      { id: "n2", type: "image", x: -200, y: 740, w: 240, h: 196, fileName: "builtin-rerender-style.jpg", mime: "image/jpeg", templateImageId: "img_builtin_rerender_style", _previewAspect: 2.481133962264151 },
      { id: "n3", type: "image", x: 160, y: 680, w: 240, h: 476, fileName: "builtin-rerender-product.png", mime: "image/png", templateImageId: "img_builtin_rerender_product", _previewAspect: 0.5853658536585366 },
      { id: "n4", type: "ai-image", x: 560, y: 680, w: 240, h: 409, prompt: "将第一张图仅作为风格和材质参考，将第二张图图完善细节生成效果图，精致的光影关系，不考虑原图背景而是根据第二张图类型生成合适电商背景", _model: "gpt-image-2.5-flare", _resolution: "1k", _size: "1:1", _quality: "medium", _count: 1 },
    ],
    edges: [
      canvasEdge("n1", "n2", "", "e1"),
      canvasEdge("n2", "n3", "", "e2"),
      canvasEdge("n3", "n4", "", "e3"),
    ],
    imageFiles: [
      { id: "img_builtin_rerender_style", fileName: "builtin-rerender-style.jpg", mime: "image/jpeg", src: "builtin-templates/rerender-style.jpg" },
      { id: "img_builtin_rerender_product", fileName: "builtin-rerender-product.png", mime: "image/png", src: "builtin-templates/rerender-product.png" },
    ],
  },
  {
    id: "builtin_multi_marker_sketch_v1",
    name: "马克笔草图上色",
    revision: 1,
    nodes: [
      { id: "n1", type: "text", x: -520, y: 740, w: 240, h: 172, text: "将第二张图线稿图完善细节生成效果图，将第一张图仅作为风格和质感参考（不含颜色），适当优化线稿细节，允许细节处适当发散" },
      { id: "n2", type: "text", x: -200, y: 740, w: 240, h: 172, text: "头盔主体用黑色塑料，点缀白色塑料" },
      { id: "n3", type: "image", x: 120, y: 740, w: 240, h: 240, fileName: "builtin-marker-style.png", mime: "image/png", templateImageId: "img_builtin_marker_style", _previewAspect: 1 },
      { id: "n4", type: "image", x: 440, y: 680, w: 240, h: 384, fileName: "builtin-marker-lineart.png", mime: "image/png", templateImageId: "img_builtin_marker_lineart", _previewAspect: 0.625 },
      { id: "n5", type: "ai-image", x: 760, y: 680, w: 240, h: 409, prompt: "将第二张图线稿图完善细节生成效果图，将第一张图仅作为风格和质感参考（不含颜色），适当优化线稿细节，允许细节处适当发散，头盔主体用黑色塑料，点缀白色塑料", _model: "gpt-image-2.5-flare", _resolution: "1k", _size: "1:1", _quality: "medium", _count: 1 },
    ],
    edges: [
      canvasEdge("n1", "n2", "", "e1"),
      canvasEdge("n2", "n3", "", "e2"),
      canvasEdge("n3", "n4", "", "e3"),
      canvasEdge("n4", "n5", "", "e4"),
    ],
    imageFiles: [
      { id: "img_builtin_marker_style", fileName: "builtin-marker-style.png", mime: "image/png", src: "builtin-templates/builtin-marker-style.png" },
      { id: "img_builtin_marker_lineart", fileName: "builtin-marker-lineart.png", mime: "image/png", src: "builtin-templates/builtin-marker-lineart.png" },
    ],
  },
];
}

let pendingLibraryImport = null;
let editingTextTemplate = null;
let editingVariableDefinitionId = "";
let editingImageTemplate = null;
let pendingCustomImage = null;
let librarySaveQueue = Promise.resolve();

function emptyLibrary() { return { palettes: [], textTemplates: [], imageMaterials: [], multiNodeTemplates: [], variableDefinitions: [], builtinDefaultsInitialized: true, builtinMultiNodeSeedVersion: BUILTIN_MULTI_NODE_SEED_VERSION, builtinMultiNodeRemovedIds: [] }; }
function normalizeLibrary(lib) {
  const source = lib || {};
  return {
    palettes: Array.isArray(source.palettes) ? source.palettes.filter(item => item?.id && Array.isArray(item.colors)).map(item => ({
      id: String(item.id), name: String(item.name || "未命名调色盘"),
      colors: item.colors.filter(color => /^#[0-9a-f]{6}$/i.test(color?.hex)).map(color => ({
        hex: color.hex.toUpperCase(), share: Number.isFinite(color.share) ? color.share : null,
      })),
    })) : [],
    textTemplates: Array.isArray(source.textTemplates) ? source.textTemplates.filter(item => item?.id !== "builtin_text_local_to_panorama_v1").map(normalizeTemplate) : [],
    imageMaterials: Array.isArray(source.imageMaterials) ? source.imageMaterials.map(normalizeTemplate) : [],
    multiNodeTemplates: Array.isArray(source.multiNodeTemplates) ? source.multiNodeTemplates.map(normalizeMultiNodeTemplate) : [],
    variableDefinitions: Array.isArray(source.variableDefinitions) ? source.variableDefinitions.map(normalizeVariableDefinition) : [],
    // A missing marker means this is an existing pre-marker library. Never append defaults to it.
    builtinDefaultsInitialized: source.builtinDefaultsInitialized !== false,
    builtinMultiNodeSeedVersion: Math.max(0, Number(source.builtinMultiNodeSeedVersion) || 0),
    builtinMultiNodeRemovedIds: Array.isArray(source.builtinMultiNodeRemovedIds) ? source.builtinMultiNodeRemovedIds.map(String) : [],
  };
}
function normalizeVariableDefinition(item) {
  const value = { ...(item || {}) };
  value.id = value.id || uid("var");
  value.name = String(value.name || "未命名变量").trim();
  value.options = Array.isArray(value.options) ? value.options.map(option => ({
    id: option?.id || uid("opt"),
    label: String(option?.label ?? option ?? "").trim(),
  })).filter(option => option.label) : [];
  value.revision = Math.max(1, Number(value.revision) || 1);
  return value;
}
function normalizeTemplate(item, idx) {
  const value = { ...(item || {}) };
  value.id = value.id || `tpl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  value.name = String(value.name || "未命名").trim();
  delete value.color;
  value.revision = Math.max(1, Number(value.revision) || 1);
  return value;
}
function loadGlobalLibrary() {
  try {
    const stored = localStorage.getItem(GLOBAL_LIBRARY_KEY);
    return stored === null
      ? { palettes: [], textTemplates: [], imageMaterials: [], multiNodeTemplates: [], variableDefinitions: [], builtinDefaultsInitialized: false, builtinMultiNodeSeedVersion: 0, builtinMultiNodeRemovedIds: [] }
      : normalizeLibrary(JSON.parse(stored));
  }
  catch (e) { console.error("[加载] 全局关键词模板读取失败", e); return emptyLibrary(); }
}
async function loadGlobalLibraryFromDisk() {
  const browserLibrary = normalizeLibrary(globalLibrary);
  try {
    const resp = await apiFetch("/api/custom-library");
    if (!resp.ok) throw new Error("HTTP " + resp.status);
    globalLibrary = normalizeLibrary(await resp.json());
    const migrated = mergeLibraryTemplates(browserLibrary);
    for (const item of browserLibrary.variableDefinitions) {
      if (!globalLibrary.variableDefinitions.some(existing => existing.id === item.id)) globalLibrary.variableDefinitions.push(item);
    }
    const shouldInitializeDefaults = globalLibrary.builtinDefaultsInitialized === false
      && browserLibrary.builtinDefaultsInitialized === false
      && !globalLibrary.textTemplates.length
      && !globalLibrary.imageMaterials.length
      && !globalLibrary.multiNodeTemplates.length;
    if (shouldInitializeDefaults) {
      globalLibrary.textTemplates = DEFAULT_TEXT_TEMPLATES.map(item => normalizeTemplate({ ...item }));
      console.log(`[初始化] 已创建 ${globalLibrary.textTemplates.length} 个默认文字素材`);
    }
    // Persist immediately after the first decision, including an intentionally empty library.
    globalLibrary.builtinDefaultsInitialized = true;
    await seedBuiltinMultiNodeTemplates();
    // 已下线内置文字模板的一次性清扫（RETIRED_BUILTIN_TEXT_IDS），标记后不重复执行
    if (!globalLibrary.builtinRetiredTextSwept) {
      const beforeCount = globalLibrary.textTemplates.length;
      globalLibrary.textTemplates = globalLibrary.textTemplates.filter(item => !RETIRED_BUILTIN_TEXT_IDS.includes(item.id));
      if (globalLibrary.textTemplates.length !== beforeCount) console.log("[内置组件] 已移除下线的内置文字模板", RETIRED_BUILTIN_TEXT_IDS.filter(id => !globalLibrary.textTemplates.some(item => item.id === id)));
      globalLibrary.builtinRetiredTextSwept = true;
    }
    console.log(`[加载] 本地关键词模板：文字=${globalLibrary.textTemplates.length}，图片=${globalLibrary.imageMaterials.length}，多节点=${globalLibrary.multiNodeTemplates.length}，变量=${globalLibrary.variableDefinitions.length}`);
    if (migrated) console.log(`[迁移] 已从浏览器存储合并 ${migrated} 个素材到本地文件`);
    saveGlobalLibrary();
  } catch (e) {
    console.error("[加载] 本地关键词模板文件读取失败，继续使用浏览器备份", e);
    toast("本地关键词模板读取失败：将暂时使用浏览器备份，请检查程序目录写入权限");
  }
}
async function seedBuiltinMultiNodeTemplates() {
  const seedVersion = Math.max(0, Number(globalLibrary.builtinMultiNodeSeedVersion) || 0);
  if (seedVersion >= BUILTIN_MULTI_NODE_SEED_VERSION) return;
  const removedIds = new Set(globalLibrary.builtinMultiNodeRemovedIds || []);
  const pending = DEFAULT_MULTI_NODE_TEMPLATES.filter(template =>
    !globalLibrary.multiNodeTemplates.some(existing => existing.id === template.id) && !removedIds.has(template.id));
  if (pending.length) {
    for (const builtin of pending) {
      const copy = JSON.parse(JSON.stringify(builtin));
      const createdFiles = [];
      try {
        for (const image of copy.imageFiles) {
          const resp = await fetch(image.src, { cache: "no-store" });
          if (!resp.ok) throw new Error(`读取 ${image.src} 失败：HTTP ${resp.status}`);
          const saved = await postMaterial(image.fileName, stripDataUrl(await fileToDataUrl(await resp.blob())));
          const result = await saved.json().catch(() => ({}));
          if (!saved.ok || !result.success || !result.fileName) throw new Error(result.error || `HTTP ${saved.status}`);
          image.fileName = result.fileName;
          delete image.src;
          createdFiles.push(result.fileName);
        }
        globalLibrary.multiNodeTemplates.push(normalizeMultiNodeTemplate(copy));
        console.log(`[内置组件] 已注入自带自定义组件「${copy.name}」`);
      } catch (error) {
        for (const fileName of createdFiles) {
          try { await apiFetch("/api/custom-material", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fileName }) }); } catch (_) {}
        }
        console.error("[内置组件] 注入失败，将在下次启动重试", builtin.id, error);
        return;
      }
    }
  }
  globalLibrary.builtinMultiNodeSeedVersion = BUILTIN_MULTI_NODE_SEED_VERSION;
  saveGlobalLibrary();
}
function saveGlobalLibrary() {
  try { localStorage.setItem(GLOBAL_LIBRARY_KEY, JSON.stringify(globalLibrary)); }
  catch (e) { console.error("[保存] 全局关键词模板写入失败", e); toast("全局素材保存失败，可能是浏览器存储空间不足"); }
  const snapshot = JSON.stringify(globalLibrary);
  librarySaveQueue = librarySaveQueue.catch(() => {}).then(async () => {
    const resp = await apiFetch("/api/custom-library", { method: "POST", headers: { "Content-Type": "application/json" }, body: snapshot });
    if (!resp.ok) throw new Error((await resp.json().catch(() => ({}))).error || `HTTP ${resp.status}`);
  }).catch(e => { console.error("[保存] 本地关键词模板文件写入失败", e); toast("素材未能保存到本地：请检查程序目录写入权限后重试"); });
}
function mergeLibraryTemplates(library) {
  let migrated = 0;
  for (const [key, kind] of [["textTemplates", "text"], ["imageMaterials", "image"], ["multiNodeTemplates", "multi"]]) {
    const target = globalLibrary[key];
    const ids = new Set(target.map(item => item.id));
    for (const item of library[key]) {
      if (ids.has(item.id)) continue;
      item.name = uniqueTemplateName(kind, item.name, globalLibrary);
      ids.add(item.id);
      target.push(item);
      migrated++;
    }
  }
  return migrated;
}

function migrateLegacyMaterials(data) {
  const projectLibrary = normalizeLibrary(data?.customLibrary);
  const oldImages = Array.isArray(data?.settings?.customMaterials) ? data.settings.customMaterials : [];
  if (oldImages.length) projectLibrary.imageMaterials.push(...oldImages.map((m, i) => normalizeTemplate(m, i)));
  const migrated = mergeLibraryTemplates(projectLibrary);
  if (migrated) { saveGlobalLibrary(); console.log(`[迁移] 已将 ${migrated} 个项目素材合并到全局关键词模板`); }
}
function libraryItems(kind) {
  const key = kind === "text" ? "textTemplates" : kind === "image" ? "imageMaterials" : "multiNodeTemplates";
  return globalLibrary[key] || [];
}
function persistLibraries() {
  saveGlobalLibrary();
}

async function importLibraryFile(name, content) {
  try {
    const parsed = JSON.parse(content);
    const data = parsed?.type === "library" ? { globalLibrary: parsed.library } : parsed;
    const pages = Array.isArray(data.pages) ? data.pages : [{ id: "json", name: name.replace(/\.(?:cflow|json)$/i, ""), data }];
    const sources = pages.map(page => ({ id: page.id, name: page.name || "未命名项目", library: normalizeLibrary(page.data?.customLibrary || page.customLibrary) }));
    const importedGlobalLibrary = normalizeLibrary(data.globalLibrary);
    if (importedGlobalLibrary.textTemplates.length || importedGlobalLibrary.imageMaterials.length || importedGlobalLibrary.multiNodeTemplates.length || importedGlobalLibrary.variableDefinitions.length) sources.unshift({ id: "global", name: "关键词模板", library: importedGlobalLibrary });
    if (!sources.some(source => source.library.textTemplates.length || source.library.imageMaterials.length || source.library.multiNodeTemplates.length || source.library.variableDefinitions.length)) return toast("该文件中没有可导入的图文、多个节点或变量");
    openLibraryImport(sources);
  } catch (e) { console.error("[导入] 素材 JSON 解析失败", e); toast("导入失败：JSON 格式不正确"); }
}

function bindLibraryImport() {
  els.exportLibraryJsonBtn.onclick = async () => {
    try {
      const library = JSON.parse(JSON.stringify(globalLibrary));
      const payload = { canvasflowVersion: 1, type: "library", savedAt: new Date().toISOString(), library };
      const failures = await embedLibraryImages({ globalLibrary: payload.library });
      if (failures.length) throw new Error(`${failures.length} 个图片素材无法读取`);
      const saved = await writeCflowFile("CanvasFlow关键词模板.cflow", payload);
      toast(`关键词模板已导出：${saved.path || "CanvasFlow关键词模板.cflow"}`);
    } catch (error) {
      console.error("[关键词模板] 导出失败", error);
      toast(`导出失败：${error.message || "无法写入文件"}`);
    }
  };
  els.importLibraryJsonBtn.onclick = async () => {
    if (!desktop?.chooseLibraryFile) return els.importLibraryJsonInput.click();
    try {
      const result = await desktop.chooseLibraryFile(state.settings.projectFolderLabel || runtimeProjectFolder);
      if (!result?.cancelled && result?.name && typeof result.content === "string") await importLibraryFile(result.name, result.content);
    } catch (error) {
      console.error("[导入] 无法读取素材文件", error);
      toast(`导入失败：${error.message || "无法读取文件"}`);
    }
  };
  els.importLibraryJsonInput.onchange = async () => {
    const file = els.importLibraryJsonInput.files?.[0]; if (!file) return;
    try { await importLibraryFile(file.name, await file.text()); }
    finally { els.importLibraryJsonInput.value = ""; }
  };
  bindDismissibleDialog(els.libraryImportDialog, closeLibraryImport, [els.libraryImportCloseBtn, els.libraryImportCancelBtn], { escape: false });
  els.libraryImportSource.onchange = renderLibraryImportItems;
  els.libraryImportConfirmBtn.onclick = confirmLibraryImport;
}

async function restoreLibrariesFromJson(data) {
  const pages = Array.isArray(data.pages) ? data.pages : [];
  const importedGlobal = normalizeLibrary(data.globalLibrary);
  for (const page of pages) {
    const library = normalizeLibrary(page.data?.customLibrary);
    for (const item of library.imageMaterials) {
      if (!item.data) continue;
      try {
        await restoreMaterialFile(item, "custom.png");
      } catch (e) { console.error("[加载] 项目自定义图片恢复失败", item.name, e); }
    }
    for (const template of library.multiNodeTemplates) {
      for (const image of template.imageFiles || []) {
        if (!image.data) continue;
        try {
          await restoreMaterialFile(image, "template.png");
        } catch (e) { console.error("[加载] 项目多节点模板图片恢复失败", template.name, e); }
      }
    }
    importedGlobal.textTemplates.push(...library.textTemplates);
    importedGlobal.imageMaterials.push(...library.imageMaterials);
    importedGlobal.multiNodeTemplates.push(...library.multiNodeTemplates);
    importedGlobal.variableDefinitions.push(...library.variableDefinitions);
    if (page.data) {
      page.data.customLibrary = emptyLibrary();
      walkNodes(page.data.nodes || [], node => { if (node.customRef) delete node.customRef; });
    }
  }
  for (const item of importedGlobal.textTemplates) {
    const existing = globalLibrary.textTemplates.find(x => x.id === item.id);
    if (existing) continue;
    item.name = uniqueTemplateName("text", item.name, globalLibrary); globalLibrary.textTemplates.push(item);
  }
  for (const item of importedGlobal.imageMaterials) {
    try {
      const existing = globalLibrary.imageMaterials.find(x => x.id === item.id);
      if (existing) continue;
      await restoreMaterialFile(item, "custom.png");
      item.name = uniqueTemplateName("image", item.name, globalLibrary); globalLibrary.imageMaterials.push(item);
    } catch (e) { console.error("[加载] 全局自定义图片恢复失败", item.name, e); }
  }
  for (const template of importedGlobal.multiNodeTemplates) {
    try {
      if (globalLibrary.multiNodeTemplates.some(existing => existing.id === template.id)) continue;
      for (const image of template.imageFiles || []) {
        if (!image.data) continue;
        await restoreMaterialFile(image, "template.png");
      }
      template.name = uniqueTemplateName("multi", template.name, globalLibrary);
      globalLibrary.multiNodeTemplates.push(normalizeMultiNodeTemplate(template));
    } catch (e) { console.error("[加载] 全局多节点模板恢复失败", template.name, e); }
  }
  for (const item of importedGlobal.variableDefinitions) {
    if (globalLibrary.variableDefinitions.some(existing => existing.id === item.id)) continue;
    const copy = normalizeVariableDefinition(item);
    copy.name = uniqueTemplateName("variable", copy.name, globalLibrary);
    globalLibrary.variableDefinitions.push(copy);
  }
  saveGlobalLibrary();
}
