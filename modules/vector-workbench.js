(function () {
  "use strict";
  const core = window.CanvasFlowVectorCore;
  const jobs = new Map(), cache = new Map();
  let sequence = 0;
  function cancel(key) {
    const job = jobs.get(key);
    if (!job) return;
    job.worker.terminate(); jobs.delete(key);
    job.reject(new DOMException("已取消描摹", "AbortError"));
  }
  function job(key, payload, transfer = []) {
    cancel(key);
    return new Promise((resolve, reject) => {
      const worker = new Worker("modules/vector-trace-worker.js?v=20261202-vector11");
      const id = ++sequence;
      jobs.set(key, { worker, reject });
      const finish = () => { worker.terminate(); if (jobs.get(key)?.worker === worker) jobs.delete(key); };
      worker.onmessage = ({ data }) => { if (data.id !== id) return; finish(); data.error ? reject(new Error(data.error)) : resolve(data); };
      worker.onerror = event => { finish(); reject(new Error(event.message || "描摹线程启动失败，请刷新界面后重试。")); };
      worker.postMessage({ ...payload, id }, transfer);
    });
  }
  async function trace(prepared, values, key, fast = false) {
    const { vectorEdits: savedEdits, fillHiddenRegions = true, ...baseValues } = values;
    const vectorEdits = Array.isArray(savedEdits) ? savedEdits : [];
    const signature = JSON.stringify(baseValues) + `|${fast}|${prepared.originalWidth}|${prepared.originalHeight}|${prepared.mime}|${prepared.data}`;
    let base = cache.get(signature);
    if (!base) {
      const binary = atob(prepared.data), encoded = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) encoded[i] = binary.charCodeAt(i);
      const result = await job(key, { type: "trace", encoded: encoded.buffer, mime: prepared.mime, originalWidth: prepared.originalWidth, originalHeight: prepared.originalHeight, values: baseValues, fast }, [encoded.buffer]);
      base = result.base; cache.set(signature, base);
      while (cache.size > 2) cache.delete(cache.keys().next().value);
    }
    const result = await job(key, { type: "edit", document: { ...base, fillHiddenRegions }, edits: vectorEdits });
    return { ...result, base, fast, staleEdits: vectorEdits.length > 0 && vectorEdits.some(edit => edit.signature !== base.signature) };
  }
  function revealLayerInList(id, shapes, getShown, appendPage, findRow, panel) {
    const index = shapes.findIndex(shape => shape.id === id);
    if (index < 0) return;
    while (getShown() <= index) {
      const before = getShown(); appendPage();
      if (getShown() <= before) return;
    }
    const row = findRow(id);
    if (!row) return;
    const rect = row.getBoundingClientRect(), viewport = panel.getBoundingClientRect();
    // Scroll only the layer panel; scrollIntoView could move the entire dialog.
    if (rect.top < viewport.top || rect.bottom > viewport.top + panel.clientHeight) {
      panel.scrollTop += rect.top - viewport.top - (panel.clientHeight - rect.height) / 2;
    }
  }
  function groupVisibility(group, shapeMap, signature, visible) {
    const members = group.ids.map(id => shapeMap.get(id)).filter(Boolean);
    const count = members.filter(shape => !shape.hidden).length;
    return {
      checked: members.length > 0 && count === members.length,
      indeterminate: count > 0 && count < members.length,
      count, total: members.length,
      edits: visible == null ? [] : members.filter(shape => !!shape.hidden === visible).map(shape => ({ type: "hidden", id: shape.id, signature, hidden: !visible })),
    };
  }
  function filterLayerGroups(document, groups, mode = "all", query = "") {
    const shapes = new Map(document.shapes.map((shape, index) => [shape.id, { shape, number: index + 1 }]));
    const search = query.trim().toLowerCase().replace(/\s+/g, " ");
    const groupNumber = search.match(/^组\s*(\d+)$/), objectNumber = search.match(/^对象\s*(\d+)$/);
    return groups.map((group, index) => ({ ...group, number: index + 1, listedIds: group.ids.filter(id => {
      const entry = shapes.get(id); if (!entry) return false;
      if (mode === "hidden" && !entry.shape.hidden) return false;
      if (mode === "visible" && entry.shape.hidden) return false;
      if (groupNumber) return index + 1 === Number(groupNumber[1]);
      if (objectNumber) return entry.number === Number(objectNumber[1]);
      return !search || `${entry.number} ${entry.shape.fill} 对象${entry.number} 对象 ${entry.number} 组${index + 1} 组 ${index + 1}`.toLowerCase().includes(search);
    }) })).filter(group => group.listedIds.length);
  }
  function previewImagePoint(clientX, clientY, rect, clamp = false) {
    if (!(rect.width > 0 && rect.height > 0)) return null;
    let x = (clientX - rect.left) / rect.width, y = (clientY - rect.top) / rect.height;
    if (!clamp && (x < 0 || y < 0 || x > 1 || y > 1)) return null;
    return { x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)) };
  }
  function previewWheelScale(current, delta, mode = 0, pageHeight = 800) {
    const pixels = Number.isFinite(delta) ? delta * (mode === 1 ? 16 : mode === 2 ? pageHeight : 1) : 0;
    return Math.max(.02, Math.min(32, current * Math.exp(-Math.max(-1200, Math.min(1200, pixels)) * .002)));
  }
  function sampledPixelHex(pixel) {
    if (!pixel || pixel.length < 4 || pixel[3] === 0) return null;
    return "#" + Array.from(pixel).slice(0, 3).map(value => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0")).join("");
  }
  function vectorPreviewFill(document, hitTest) {
    const shapes = core.renderableShapes(document);
    for (let i = shapes.length - 1; i >= 0; i--) if (hitTest(shapes[i])) return shapes[i].fill;
    return null;
  }
  const SVG = "http://www.w3.org/2000/svg";
  function open(config) {
    const dialog = document.createElement("dialog");
    dialog.className = "vector-workbench";
    dialog.setAttribute("aria-labelledby", "vectorWorkbenchTitle");
    dialog.innerHTML = `<header><div><h2 id="vectorWorkbenchTitle">图像描摹</h2><p>独立对象叠层 · 可编辑 SVG</p></div><button type="button" data-action="close" aria-label="关闭图像描摹工作台">关闭</button></header>
      <div class="vector-workbench-body"><aside class="vector-workbench-params" aria-label="描摹参数"><section class="vector-workbench-saved"><label>个人预设<select data-saved><option value="">选择已保存参数</option></select></label><label>预设名称<input type="text" data-preset-name maxlength="32" placeholder="例如：铜钱标志"></label><div><button type="button" data-action="save-preset">保存参数</button><button type="button" data-action="delete-preset">删除预设</button></div></section></aside>
      <section class="vector-workbench-view"><nav aria-label="预览工具"><label>视图<select data-view><option value="result">描摹结果</option><option value="compare">左右对照</option><option value="original">原图</option><option value="outline">轮廓</option></select></label><label>精度<select data-quality><option value="final">最终精度</option><option value="fast">快速预览</option></select></label><button type="button" data-action="zoom-out" aria-label="缩小预览">−</button><output data-zoom>适合画面</output><button type="button" data-action="zoom-in" aria-label="放大预览">＋</button><button type="button" data-action="fit">适合画面</button><button type="button" data-action="actual">100%</button></nav>
      <div class="vector-workbench-stage"><figure class="vector-workbench-original"><div class="vector-workbench-viewport"><div class="vector-workbench-surface"><img alt="描摹原图" draggable="false"></div></div><figcaption>原图</figcaption></figure><figure class="vector-workbench-result"><div class="vector-workbench-viewport"><div class="vector-workbench-surface"><div class="vector-workbench-art" tabindex="0" aria-label="描摹结果：点击选择对象，局部框选模式下拖动选择轮廓区域"></div></div></div><figcaption data-caption>最终精度 · 点击对象可局部平滑</figcaption></figure></div>
      <div class="vector-workbench-local"><label>选择方式<select data-select><option value="path">选择完整路径</option><option value="region">框选局部轮廓</option></select></label><label>重绘强度<input type="range" data-local-strength min="0" max="100" value="75"><output data-local-output>75%</output></label><label><input type="checkbox" data-local-corners>局部保留尖角</label><button type="button" data-action="smooth">重绘选中轮廓</button><button type="button" data-action="clear-selection">取消选择</button><button type="button" data-action="undo">撤销</button><button type="button" data-action="redo">重做</button><button type="button" data-action="reset-edits">清除修整</button><small data-local-help>默认大幅简化锚点，以少量贝塞尔曲线重绘；共用内边界仍保护，可随时撤销。</small><small data-selection>未选择对象；Shift 可多选</small></div></section>
      <aside class="vector-workbench-layers"><h3>对象分组 <span data-count></span></h3><p>近似颜色且位置靠近的对象排在同组，距离远的分开；只整理列表，不合并对象或改变叠层顺序。</p><label class="vector-workbench-fill-hidden"><input type="checkbox" data-fill-hidden checked>取消色块后邻色补齐</label><div class="vector-workbench-layer-filters"><label>显示状态<select data-layer-filter><option value="all">全部对象</option><option value="visible">已显示</option><option value="hidden">已隐藏</option></select></label><label>查找对象<input type="search" data-layer-search placeholder="对象编号 / 组号 / 色号"></label><button type="button" data-action="clear-layer-filter">清空筛选</button></div><div data-layers></div><div class="vector-workbench-layer-actions"><label>选中颜色<input type="color" data-fill value="#000000"></label><button type="button" data-action="eyedropper" aria-pressed="false">吸管取色</button><button type="button" data-action="up">上移一层</button><button type="button" data-action="down">下移一层</button></div></aside></div>
      <footer><span role="status" aria-live="polite" aria-atomic="true"></span><button type="button" data-action="cancel">取消计算</button><button type="button" data-action="retry">重新描摹</button><button type="button" class="primary" data-action="export">导出 SVG</button></footer>`;
    const modeHelp = document.createElement("p");
    modeHelp.setAttribute("role", "note");
    dialog.querySelector(".vector-workbench-params").append(modeHelp, config.controls);
    const art = dialog.querySelector(".vector-workbench-art"), stage = dialog.querySelector(".vector-workbench-stage");
    const status = dialog.querySelector('[role="status"]'), layerList = dialog.querySelector("[data-layers]");
    let selected = new Set(), region = null, drawing = null, lastResult = null, source = "", zoom = 1, explicitZoom = false, redo = [], revision = "", disposed = false, localSession = null, savedSignature = "";
    let picking = false, pickTargets = [], pickSignature = "", sourceCanvas = null, sourceCanvasKey = "", viewportObserver = null;
    const pickPaths = new Map(), hitContext = document.createElement("canvas").getContext("2d");
    const currentResult = () => config.result();
    const currentEdits = () => config.node()?.toolValues?.vectorEdits || [];
    let revealLayer = () => {};
    let listedLayerIds = new Set();
    function revealSelectedLayer(id) {
      if (!listedLayerIds.has(id)) { dialog.querySelector("[data-layer-filter]").value = "all"; dialog.querySelector("[data-layer-search]").value = ""; renderLayerList(currentResult()); }
      revealLayer(id);
    }
    function updateSelection() {
      const result = currentResult();
      for (const path of art.querySelectorAll("path[data-shape]")) path.classList.toggle("is-selected", selected.has(path.dataset.shape));
      for (const row of layerList.querySelectorAll("[data-layer]")) { row.classList.toggle("is-selected", selected.has(row.dataset.layer)); row.setAttribute("aria-pressed", String(selected.has(row.dataset.layer))); }
      dialog.querySelector("[data-selection]").textContent = selected.size ? `已选 ${selected.size} 个对象${region ? " · 框内完整曲线段" : " · 完整路径"}` : "未选择对象；Shift 可多选";
      const shape = result?.document.shapes.find(s => selected.has(s.id));
      if (shape) dialog.querySelector("[data-fill]").value = shape.fill;
      for (const action of ["smooth", "up", "down"]) dialog.querySelector(`[data-action="${action}"]`).disabled = !selected.size || !!result?.fast || !!config.node()?.toolRunning || !!config.node()?._vectorPreviewBusy;
      dialog.querySelector("[data-fill]").disabled = !selected.size || !!result?.fast || !!config.node()?._vectorPreviewBusy || !!config.node()?.toolRunning;
      dialog.querySelector('[data-action="eyedropper"]').disabled = dialog.querySelector("[data-fill]").disabled;
      if (picking && dialog.querySelector('[data-action="eyedropper"]').disabled) setPicking(false);
    }
    function commit(edits) {
      if (!edits.length || config.node()?.toolRunning || config.node()?._vectorPreviewBusy || currentResult()?.fast) return;
      localSession = null; redo = []; const group = ++sequence; config.edits([...currentEdits(), ...edits.map(edit => ({ ...edit, group }))]);
    }
    function editsFor(type, extra) {
      const result = currentResult(); if (!result) return [];
      return [...selected].map(id => ({ type, id, signature: result.base.signature, ...extra }));
    }
    function select(id, additive, locate = false) {
      if (picking) setPicking(false);
      localSession = null; if (!additive) selected.clear();
      if (additive && selected.has(id)) selected.delete(id); else selected.add(id);
      region = null; renderRegion(); updateSelection();
      if (locate && selected.size) { revealSelectedLayer(selected.has(id) ? id : [...selected].at(-1)); updateSelection(); }
    }
    function renderRegion() {
      art.querySelector("rect[data-region]")?.remove();
      if (!region) return;
      const result = currentResult(); if (!result) return;
      const rect = document.createElementNS(SVG, "rect"); rect.dataset.region = "true";
      for (const [key, value] of Object.entries({ x: region.x * result.document.width, y: region.y * result.document.height, width: region.width * result.document.width, height: region.height * result.document.height })) rect.setAttribute(key, value);
      art.querySelector("svg")?.append(rect);
    }
    function previewViews() {
      return [...stage.querySelectorAll(".vector-workbench-viewport")].filter(viewport => viewport.clientWidth && viewport.clientHeight).map(viewport => ({ viewport, element: viewport.querySelector(".vector-workbench-art, img") }));
    }
    function previewSize() {
      const doc = currentResult()?.document;
      return doc ? { width: doc.outputWidth || doc.width, height: doc.outputHeight || doc.height } : null;
    }
    function setZoom() {
      const size = previewSize(); if (!size) return;
      for (const { viewport, element } of previewViews()) {
        const scale = explicitZoom ? zoom : Math.min(viewport.clientWidth / size.width, viewport.clientHeight / size.height);
        element.style.width = `${Math.max(1, size.width * scale)}px`; element.style.height = `${Math.max(1, size.height * scale)}px`;
      }
      dialog.querySelector("[data-zoom]").textContent = explicitZoom ? `${Math.round(zoom * 100)}%` : "适合画面";
    }
    function zoomAround(scale, pointer = null) {
      const views = previewViews().map(view => {
        const frame = view.viewport.getBoundingClientRect();
        const x = pointer?.viewport === view.viewport ? pointer.x : frame.left + view.viewport.clientWidth / 2;
        const y = pointer?.viewport === view.viewport ? pointer.y : frame.top + view.viewport.clientHeight / 2;
        return { ...view, x, y, point: previewImagePoint(x, y, view.element.getBoundingClientRect(), true) };
      });
      explicitZoom = true; zoom = Math.max(.02, Math.min(32, scale)); setZoom();
      for (const view of views) {
        if (!view.point) continue;
        const rect = view.element.getBoundingClientRect();
        view.viewport.scrollLeft += rect.left + view.point.x * rect.width - view.x;
        view.viewport.scrollTop += rect.top + view.point.y * rect.height - view.y;
      }
    }
    function setPicking(active) {
      picking = active; stage.classList.toggle("is-color-picking", active);
      const button = dialog.querySelector('[data-action="eyedropper"]');
      button.setAttribute("aria-pressed", String(active)); button.textContent = active ? "取消取色" : "吸管取色";
      if (!active) { pickTargets = []; pickSignature = ""; }
    }
    function renderLayerList(result, locate = false) {
      if (!result) return;
      // Paginate large documents; all objects remain selectable in the artwork.
      const allGroups = result.document.layerGroups || core.groupLayerObjects(result.document);
      const layerGroups = filterLayerGroups(result.document, allGroups, dialog.querySelector("[data-layer-filter]").value, dialog.querySelector("[data-layer-search]").value);
      const shapeMap = new Map(result.document.shapes.map(shape => [shape.id, shape]));
      const shapes = layerGroups.flatMap(group => group.listedIds.map(id => shapeMap.get(id))).filter(Boolean);
      const groupStarts = new Map(layerGroups.map(group => [group.listedIds[0], group]));
      const pageSize = 160; let shown = 0;
      listedLayerIds = new Set(shapes.map(shape => shape.id));
      layerList.replaceChildren();
      if (!shapes.length) { const empty = document.createElement("p"); empty.textContent = "没有符合筛选条件的对象，可清空筛选或切换显示状态。"; layerList.append(empty); }
      function appendPage() {
        layerList.querySelector("[data-more]")?.remove();
        for (const shape of shapes.slice(shown, shown + pageSize)) {
          const group = groupStarts.get(shape.id);
          if (group) {
            const title = document.createElement("h4"); title.className = "vector-workbench-group-title";
            const label = document.createElement("label"), text = document.createElement("span"), toggle = document.createElement("input");
            const state = groupVisibility(group, shapeMap, result.base.signature);
            text.textContent = `组 ${group.number} · ${group.color} · ${state.count}/${state.total} 个显示${group.listedIds.length < state.total ? ` · 筛出 ${group.listedIds.length}` : ""}`;
            toggle.type = "checkbox"; toggle.checked = state.checked; toggle.indeterminate = state.indeterminate;
            toggle.disabled = result.fast || !!config.node()?.toolRunning || !!config.node()?._vectorPreviewBusy;
            toggle.setAttribute("aria-label", `显示整组 ${group.number}，取消勾选隐藏本组全部对象，包含筛选未列出的成员`);
            toggle.addEventListener("change", () => commit(groupVisibility(group, shapeMap, result.base.signature, toggle.checked).edits));
            label.append(text, toggle); title.append(label);
            layerList.append(title);
          }
          const row = document.createElement("div"); row.className = "vector-workbench-layer";
          const button = document.createElement("button"); button.type = "button"; button.dataset.layer = shape.id; button.setAttribute("aria-pressed", String(selected.has(shape.id)));
          const swatch = document.createElement("span"); swatch.className = "vector-workbench-swatch"; swatch.style.backgroundColor = shape.fill;
          const label = document.createElement("span"); label.textContent = `对象 ${result.document.shapes.indexOf(shape) + 1} · ${shape.fill}`;
          button.append(swatch, label); button.addEventListener("click", event => select(shape.id, event.shiftKey || event.ctrlKey || event.metaKey));
          const visibility = document.createElement("input"); visibility.type = "checkbox"; visibility.checked = !shape.hidden; visibility.setAttribute("aria-label", `显示对象 ${shape.id}`);
          visibility.disabled = result.fast || !!config.node()?.toolRunning || !!config.node()?._vectorPreviewBusy;
          visibility.addEventListener("change", () => commit([{ type: "hidden", id: shape.id, signature: result.base.signature, hidden: !visibility.checked }]));
          row.append(button, visibility); layerList.append(row);
        }
        shown += pageSize;
        if (shown < shapes.length) { const more = document.createElement("button"); more.type = "button"; more.dataset.more = "true"; more.textContent = `显示更多（余 ${shapes.length - shown}）`; more.onclick = appendPage; layerList.append(more); }
      }
      appendPage();
      revealLayer = id => revealLayerInList(id, shapes, () => shown, appendPage,
        target => [...layerList.querySelectorAll("[data-layer]")].find(row => row.dataset.layer === target),
        dialog.querySelector(".vector-workbench-layers"));
      if (locate && selected.size) revealLayer([...selected].at(-1));
      dialog.querySelector("[data-count]").textContent = `${shapes.length}/${result.document.shapes.length}`;
      const hidden = result.document.shapes.filter(shape => shape.hidden).length;
      dialog.querySelector('[data-layer-filter] option[value="hidden"]').textContent = `已隐藏 (${hidden})`;
      dialog.querySelector('[data-layer-filter] option[value="visible"]').textContent = `已显示 (${result.document.shapes.length - hidden})`;
    }
    function render() {
      const result = currentResult(); if (!result || lastResult === result) return;
      if (revision && revision !== result.base.signature) { selected.clear(); region = null; redo = []; localSession = null; }
      revision = result.base.signature; lastResult = result;
      const svg = document.createElementNS(SVG, "svg");
      svg.setAttribute("viewBox", `0 0 ${result.document.width} ${result.document.height}`);
      svg.setAttribute("aria-label", "可编辑叠层矢量预览");
      for (const shape of core.renderableShapes(result.document)) {
        const path = document.createElementNS(SVG, "path"); path.setAttribute("d", shape.d); path.setAttribute("fill", shape.fill);
        if (shape.repair) path.setAttribute("pointer-events", "none"); else path.dataset.shape = shape.id;
        svg.append(path);
      }
      pickPaths.clear(); art.replaceChildren(svg); renderRegion();
      renderLayerList(result, true);
      dialog.querySelector("[data-caption]").textContent = `${result.fast ? "快速预览；局部修整请切换最终精度，导出将重算" : "最终精度，导出使用相同结果"} · ${result.document.width} × ${result.document.height}`;
      if (result.document.redrawSummary) { const counts = result.document.redrawSummary; dialog.querySelector("[data-caption]").textContent += ` · 重绘锚点 ${counts.before} → ${counts.after}`; }
      updateSelection(); setZoom();
    }
    function sync() {
      if (disposed) return;
      const node = config.node(); if (!node) { dialog.close(); return; }
      const busy = !!node.toolRunning || !!node._vectorPreviewBusy;
      const strategy = core.options(node.toolValues || {}).preset;
      modeHelp.textContent = strategy.line ? "按暗线提取轮廓，照片背景纹理也可能进入结果。降低黑白阈值、提高纹理抑制可减少杂纹；只要主体时需先去背景。" : strategy.binary ? "按明暗阈值生成黑白色块，不会自动识别主体。照片中的阴影与纹理也会参与描摹；只要主体时需先去背景。" : "各色块以独立对象叠放，导出后可分别修改。";
      const saved = Array.isArray(node.vectorTracePresets) ? node.vectorTracePresets : [];
      if (JSON.stringify(saved) !== savedSignature) {
        savedSignature = JSON.stringify(saved);
        const select = dialog.querySelector("[data-saved]"), previous = select.value;
        select.replaceChildren();
        for (const [value, name] of [["", "选择已保存参数"], ...saved.map((preset, i) => [String(i), preset.name])]) {
          const option = document.createElement("option"); option.value = value; option.textContent = name; select.append(option);
        }
        select.value = previous;
      }
      dialog.querySelector("[data-saved]").disabled = !!node.toolRunning;
      dialog.querySelector('[data-action="save-preset"]').disabled = !!node.toolRunning;
      dialog.querySelector('[data-action="delete-preset"]').disabled = !!node.toolRunning || dialog.querySelector("[data-saved]").value === "";
      for (const input of config.controls.querySelectorAll('[data-role="tool-param"]')) {
        input.disabled = !!node.toolRunning || (strategy.binary && ["maxColors", "layerDifference"].includes(input.dataset.key)) || (!strategy.binary && ["bwThreshold", "textureSuppression", "invert"].includes(input.dataset.key));
        if (document.activeElement === input) continue;
        const value = node.toolValues?.[input.dataset.key] ?? node.toolMeta.params.find(p => p.key === input.dataset.key)?.default;
        if (input.type === "checkbox") input.checked = !!value; else input.value = value ?? "";
      }
      status.textContent = node.toolRunning ? node.toolStatus?.message || "正在导出…" : node._vectorPreviewMessage || "选择预设，调节参数查看结果。";
      if (currentResult()?.document.fillRepairs?.length) status.textContent += ` 已按接壤颜色补齐 ${currentResult().document.fillRepairs.length} 个取消色块。`;
      dialog.querySelector("[data-fill-hidden]").checked = node.toolValues?.fillHiddenRegions !== false;
      dialog.querySelector("[data-fill-hidden]").disabled = !!node.toolRunning;
      if (currentResult()?.staleEdits) status.textContent += " 分割结果已改变，原局部修整未套用；可清除修整后重新选择。";
      dialog.querySelector('[data-action="export"]').disabled = busy || !node._vectorPreviewValid || !currentResult() || !!currentResult().staleEdits;
      dialog.querySelector('[data-action="cancel"]').disabled = !node._vectorPreviewBusy && !node.toolRunning;
      dialog.querySelector('[data-action="undo"]').disabled = busy || !currentEdits().length;
      dialog.querySelector('[data-action="redo"]').disabled = busy || !redo.length;
      dialog.querySelector('[data-action="reset-edits"]').disabled = busy || !currentEdits().length;
      dialog.querySelector('[data-quality]').disabled = !!node.toolRunning;
      for (const input of layerList.querySelectorAll('input[type="checkbox"]')) input.disabled = busy || !!currentResult()?.fast;
      render(); updateSelection();
      const nextSource = config.source();
      if (nextSource && source !== nextSource) { sourceCanvas = null; sourceCanvasKey = ""; source = nextSource; dialog.querySelector(".vector-workbench-original img").src = source; }
    }
    function refreshLayerFilter() {
      renderLayerList(currentResult()); updateSelection(); dialog.querySelector(".vector-workbench-layers").scrollTop = 0;
    }
    dialog.querySelector("[data-layer-filter]").addEventListener("change", refreshLayerFilter);
    dialog.querySelector("[data-fill-hidden]").addEventListener("change", event => { config.change("fillHiddenRegions", event.target.checked); config.history(); });
    dialog.querySelector("[data-layer-search]").addEventListener("input", event => { if (!event.isComposing) refreshLayerFilter(); });
    dialog.querySelector("[data-layer-search]").addEventListener("compositionend", refreshLayerFilter);
    function pointerPoint(event) {
      const svg = art.querySelector("svg"), matrix = svg?.getScreenCTM();
      if (!matrix) return null;
      const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
      const result = currentResult();
      return { x: Math.max(0, Math.min(1, p.x / result.document.width)), y: Math.max(0, Math.min(1, p.y / result.document.height)) };
    }
    function colorAtPreview(event) {
      const viewport = event.target.closest(".vector-workbench-viewport"); if (!viewport) return null;
      const element = viewport.querySelector(".vector-workbench-art, img"), point = previewImagePoint(event.clientX, event.clientY, element.getBoundingClientRect());
      if (!point) return null;
      if (element.tagName === "IMG") {
        if (!element.complete || !element.naturalWidth) throw new Error("原图还在加载，请稍后点击取色。");
        const key = element.currentSrc || element.src;
        if (!sourceCanvas || sourceCanvasKey !== key) {
          sourceCanvas = document.createElement("canvas"); sourceCanvas.width = element.naturalWidth; sourceCanvas.height = element.naturalHeight;
          sourceCanvas.getContext("2d", { willReadFrequently: true }).drawImage(element, 0, 0); sourceCanvasKey = key;
        }
        const x = Math.min(sourceCanvas.width - 1, Math.floor(point.x * sourceCanvas.width)), y = Math.min(sourceCanvas.height - 1, Math.floor(point.y * sourceCanvas.height));
        return sampledPixelHex(sourceCanvas.getContext("2d").getImageData(x, y, 1, 1).data);
      }
      const doc = currentResult()?.document; if (!doc) return null;
      // Sample actual painted paths, including repair fills. Selection strokes,
      // the checkerboard and outline-view colors must never contaminate a pick.
      return vectorPreviewFill(doc, shape => {
        let path = pickPaths.get(shape.id);
        if (!path) { path = new Path2D(shape.d); pickPaths.set(shape.id, path); }
        return hitContext.isPointInPath(path, point.x * doc.width, point.y * doc.height);
      });
    }
    stage.addEventListener("pointerdown", event => { if (picking) event.stopImmediatePropagation(); }, true);
    stage.addEventListener("click", event => {
      if (!picking) return;
      event.preventDefault(); event.stopImmediatePropagation();
      try {
        if (pickSignature !== currentResult()?.base.signature) { setPicking(false); return; }
        const fill = colorAtPreview(event);
        if (!fill) { status.textContent = "这里没有可读取的颜色，请点击原图或矢量色块。"; return; }
        const targets = [...pickTargets], signature = pickSignature;
        setPicking(false); commit(targets.map(id => ({ type: "fill", id, signature, fill })));
        status.textContent = `已取色 ${fill}，应用到 ${targets.length} 个选中对象；可撤销。`;
      } catch (error) { status.textContent = `取色失败：${error.message}`; }
    }, true);
    for (const viewport of stage.querySelectorAll(".vector-workbench-viewport")) viewport.addEventListener("wheel", event => {
      if (!event.deltaY || !previewSize()) return;
      event.preventDefault(); event.stopPropagation();
      const element = viewport.querySelector(".vector-workbench-art, img");
      const current = element.getBoundingClientRect().width / previewSize().width;
      zoomAround(previewWheelScale(current, event.deltaY, event.deltaMode, viewport.clientHeight), { viewport, x: event.clientX, y: event.clientY });
    }, { passive: false });
    art.addEventListener("click", event => {
      if (dialog.querySelector("[data-select]").value !== "path") return;
      const path = event.target.closest("[data-shape]"); if (path) select(path.dataset.shape, event.shiftKey || event.ctrlKey || event.metaKey, true);
    });
    art.addEventListener("pointerdown", event => {
      if (dialog.querySelector("[data-select]").value !== "region" || event.button !== 0) return;
      const point = pointerPoint(event); if (!point) return;
      drawing = point; region = null; art.setPointerCapture(event.pointerId); event.preventDefault();
    });
    art.addEventListener("pointermove", event => {
      if (!drawing) return; const p = pointerPoint(event); if (!p) return;
      region = { x: Math.min(p.x, drawing.x), y: Math.min(p.y, drawing.y), width: Math.abs(p.x - drawing.x), height: Math.abs(p.y - drawing.y) }; renderRegion();
    });
    art.addEventListener("pointerup", () => {
      if (!drawing) return; drawing = null;
      if (region && region.width * region.height > .00001) {
        const doc = currentResult().document;
        selected = new Set(doc.shapes.filter(s => !s.hidden && s.bounds.x <= (region.x + region.width) * doc.width && s.bounds.x + s.bounds.width >= region.x * doc.width && s.bounds.y <= (region.y + region.height) * doc.height && s.bounds.y + s.bounds.height >= region.y * doc.height).map(s => s.id));
      }
      updateSelection();
      if (selected.size) { revealSelectedLayer([...selected][0]); updateSelection(); }
    });
    art.addEventListener("pointercancel", () => { drawing = null; });
    dialog.querySelector("[data-view]").addEventListener("change", event => { stage.dataset.view = event.target.value; setZoom(); });
    dialog.querySelector("[data-quality]").addEventListener("change", event => { selected.clear(); region = null; config.quality(event.target.value === "fast"); });
    dialog.querySelector("[data-saved]").addEventListener("change", event => {
      if (event.target.value === "") { sync(); return; }
      const preset = config.node()?.vectorTracePresets?.[Number(event.target.value)];
      if (!preset) return;
      localSession = null;
      for (const param of config.node().toolMeta.params) if (Object.hasOwn(preset.values, param.key)) config.change(param.key, preset.values[param.key]);
      dialog.querySelector("[data-preset-name]").value = preset.name; config.history(); sync();
    });
    function applyLocal(record = true) {
      const node = config.node(), result = currentResult();
      if (!selected.size || !result || result.fast || node.toolRunning) return;
      const selectionKey = [...selected].join("|") + JSON.stringify(region);
      if (!localSession || localSession.key !== selectionKey) localSession = { key: selectionKey, base: [...currentEdits()], group: ++sequence };
      const edits = editsFor("smooth", { strength: Number(dialog.querySelector("[data-local-strength]").value), tolerance: core.localSmoothingSettings(dialog.querySelector("[data-local-strength]").value, result.document, true).tolerance, localStrengthVersion: 3, corners: dialog.querySelector("[data-local-corners]").checked, geometry: false, region, group: localSession.group });
      redo = []; config.edits([...localSession.base, ...edits], record);
    }
    dialog.querySelector("[data-local-strength]").addEventListener("input", event => { dialog.querySelector("[data-local-output]").textContent = `${event.target.value}%`; const settings = core.localSmoothingSettings(event.target.value, {}, true); dialog.querySelector("[data-local-help]").textContent = settings.strength === 0 ? "0% 保持应用此次平滑前的轮廓。" : `允许最大轮廓偏差约 ${settings.logicalTolerance.toFixed(1)} 像素；强度越高，使用越少的贝塞尔曲线近似轮廓。`; applyLocal(false); });
    dialog.querySelector("[data-local-strength]").addEventListener("change", () => config.history());
    dialog.querySelector("[data-local-corners]").addEventListener("change", () => applyLocal());
    dialog.querySelector("[data-fill]").addEventListener("change", event => commit(editsFor("fill", { fill: event.target.value })));
    config.controls.addEventListener("input", event => {
      const input = event.target.closest('[data-role="tool-param"]'); if (!input || config.node()?.toolRunning) return;
      const value = input.type === "checkbox" ? input.checked : input.value;
      localSession = null;
      config.change(input.dataset.key, value);
      if (input.dataset.key === "tracePreset") {
        const preset = core.options({ tracePreset: value }).preset;
        if (preset) for (const [key, val] of Object.entries({ maxColors: preset.colors, filterSpeckle: preset.speckle, layerDifference: preset.merge, geometryFit: !!preset.geometry })) config.change(key, val);
      }
    });
    config.controls.addEventListener("change", () => config.history());
    dialog.addEventListener("click", async event => {
      const action = event.target.closest("[data-action]")?.dataset.action; if (!action) return;
      if (action === "close") dialog.close();
      if (action === "clear-layer-filter") { dialog.querySelector("[data-layer-filter]").value = "all"; dialog.querySelector("[data-layer-search]").value = ""; refreshLayerFilter(); }
      if (action === "retry") config.retry();
      if (action === "cancel") config.cancel();
      if (action === "export") { await config.execute(); sync(); }
      if (action === "eyedropper") {
        if (picking) setPicking(false);
        else if (selected.size && currentResult()) {
          pickTargets = [...selected]; pickSignature = currentResult().base.signature; setPicking(true);
          status.textContent = "吸管已开启：点击原图或矢量色块，将颜色应用到当前选中对象；Esc 取消。";
        }
      }
      if (action === "save-preset") {
        const input = dialog.querySelector("[data-preset-name]"), name = input.value.trim();
        if (!name) { status.textContent = "请先填写预设名称。"; input.focus(); return; }
        const node = config.node(), values = {};
        for (const param of node.toolMeta.params) values[param.key] = node.toolValues?.[param.key] ?? param.default;
        const saved = [...(Array.isArray(node.vectorTracePresets) ? node.vectorTracePresets : [])].filter(preset => preset.name !== name);
        saved.unshift({ name, values }); config.presets(saved.slice(0, 12)); sync();
      }
      if (action === "delete-preset") {
        const value = dialog.querySelector("[data-saved]").value;
        if (value !== "") config.presets((config.node()?.vectorTracePresets || []).filter((_, i) => i !== Number(value)));
        sync();
      }
      if (action === "clear-selection") { selected.clear(); region = null; renderRegion(); updateSelection(); }
      if (action === "smooth") {
        applyLocal();
      }
      if (action === "up" || action === "down") commit(editsFor("move", { delta: action === "up" ? 1 : -1 }));
      if (action === "reset-edits") { localSession = null; redo = []; config.edits([]); }
      if (action === "undo") {
        localSession = null; const list = [...currentEdits()];
        if (list.length) { const group = list[list.length - 1].group, batch = [list.pop()]; while (group != null && list.length && list[list.length - 1].group === group) batch.unshift(list.pop()); redo.push(batch); config.edits(list); }
      }
      if (action === "redo" && redo.length) { localSession = null; config.edits([...currentEdits(), ...redo.pop()]); }
      if (["fit", "actual", "zoom-in", "zoom-out"].includes(action)) {
        const size = previewSize(), view = previewViews()[0]; if (!size || !view) return;
        if (action === "fit") { explicitZoom = false; zoom = 1; setZoom(); for (const { viewport } of previewViews()) { viewport.scrollLeft = 0; viewport.scrollTop = 0; } }
        else zoomAround(action === "actual" ? 1 : view.element.getBoundingClientRect().width / size.width * (action === "zoom-in" ? 1.25 : .8));
      }
    });
    dialog.addEventListener("keydown", event => {
      event.stopPropagation();
      if (event.key === "Escape" && picking) { event.preventDefault(); setPicking(false); status.textContent = "已取消取色。"; return; }
      if ((event.ctrlKey || event.metaKey) && !event.target.matches("input,textarea,select")) {
        const action = event.key.toLowerCase() === "y" || (event.key.toLowerCase() === "z" && event.shiftKey) ? "redo" : event.key.toLowerCase() === "z" ? "undo" : null;
        if (action) { event.preventDefault(); dialog.querySelector(`[data-action="${action}"]`).click(); }
      }
    });
    dialog.addEventListener("cancel", event => { if (picking) { event.preventDefault(); setPicking(false); } });
    dialog.addEventListener("close", () => { disposed = true; viewportObserver?.disconnect(); sourceCanvas = null; pickPaths.clear(); config.closed(); dialog.remove(); }, { once: true });
    stage.dataset.view = "result";
    document.body.append(dialog); dialog.showModal(); sync();
    if (typeof ResizeObserver !== "undefined") { viewportObserver = new ResizeObserver(() => { if (!disposed) setZoom(); }); for (const viewport of stage.querySelectorAll(".vector-workbench-viewport")) viewportObserver.observe(viewport); }
    return { dialog, sync };
  }
  window.CanvasFlowVectorWorkbench = { trace, cancel, open };
})();
