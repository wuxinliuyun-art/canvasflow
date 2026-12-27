let editorPaletteId = "";
const paletteWidgets = new Map();

function paletteFor(node) {
  return globalLibrary.palettes.find(item => item.id === (node ? node.paletteId : editorPaletteId));
}

function paletteCardInk(hex) {
  const luminance = hex.slice(1).match(/../g).reduce((sum, part, channel) => {
    const value = parseInt(part, 16) / 255;
    const linear = value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    return sum + linear * [0.2126, 0.7152, 0.0722][channel];
  }, 0);
  return luminance >= 0.65 ? "dark" : "light";
}

function paletteHue(hex) {
  const [r, g, b] = hex.slice(1).match(/../g).map(part => parseInt(part, 16));
  const max = Math.max(r, g, b);
  const delta = max - Math.min(r, g, b);
  if (!delta) return 360;
  const sector = max === r ? (g - b) / delta : max === g ? 2 + (b - r) / delta : 4 + (r - g) / delta;
  return (sector * 60 + 360) % 360;
}

const paletteFamilies = {
  all: ["全部色系", 0, 360], red: ["红色系", -15, 15], warm: ["橙黄色系", 20, 55],
  green: ["绿色系", 80, 150], blue: ["青蓝色系", 180, 240], purple: ["紫色系", 260, 300],
  pink: ["粉色系", 310, 340], earth: ["棕色系", 15, 45], gray: ["黑白灰", 0, 360],
};
const paletteLevels = { all: "不限", low: "低", mid: "中", high: "高" };

function paletteWidget(owner) {
  if (!paletteWidgets.has(owner)) {
    const widget = { family: "all", saturation: "all", lightness: "all", layout: "strip", colors: [], selected: "" };
    paletteWidgets.set(owner, widget);
    generateWidgetPalette(widget);
  }
  return paletteWidgets.get(owner);
}

function generateWidgetPalette(widget) {
  const [, from, to] = paletteFamilies[widget.family];
  const hue = from + Math.random() * (to - from);
  const [sMin, sMax] = widget.family === "gray" ? [0, 0] :
    ({ low: [12, 38], mid: [40, 70], high: [70, 100] }[widget.saturation] ||
      ({ earth: [20, 50], pink: [40, 80] }[widget.family] || [24, 80]));
  const [lMin, lMax] = { low: [10, 35], mid: [40, 70], high: [70, 95] }[widget.lightness] || [10, 90];
  widget.colors = Array.from({ length: 6 }, (_, i) => {
    const h = (Math.min(to, Math.max(from, hue + (i - 2.5) * 5)) + 360) % 360;
    const s = (sMin + Math.random() * (sMax - sMin)) / 100;
    const l = (lMin + i * (lMax - lMin) / 5) / 100;
    const v = l + s * Math.min(l, 1 - l);
    return paletteHsvHex([h, v ? 200 * (1 - l / v) : 0, v * 100]);
  });
  widget.selected = widget.colors[0];
}

function widgetOptions(options, selected) {
  return Object.entries(options).map(([value, text]) =>
    `<option value="${value}" ${value === selected ? "selected" : ""}>${Array.isArray(text) ? text[0] : text}</option>`).join("");
}

function widgetResults(widget) {
  return widget.colors.map((hex, index) =>
    `<button type="button" data-palette-action="sample" draggable="false" data-color="${hex}" data-ink="${paletteCardInk(hex)}" style="--swatch-color:${hex};--palette-enter-delay:${index * 36}ms" aria-label="选择 ${hex}" aria-pressed="${hex === widget.selected}"><span>${String(index + 1).padStart(2, "0")}</span><span>${hex}</span></button>`).join("");
}

function widgetInspector(hex) {
  const rgb = hex.slice(1).match(/../g).map(part => parseInt(part, 16));
  const key = 1 - Math.max(...rgb) / 255;
  const cmyk = [...rgb.map(value => key === 1 ? 0 : (1 - value / 255 - key) / (1 - key)), key].map(value => Math.round(value * 100));
  const copyValue = (label, value) => `<button type="button" class="palette-inspector-copy" data-palette-action="copy-value" data-copy-value="${escapeHtml(value)}" title="点击复制${label}色值" aria-label="复制${label}色值 ${value}"><b>${value}</b></button>`;
  return `<span><span>RGB</span>${copyValue("RGB", rgb.join(","))}</span><span><span>CMYK</span>${copyValue("CMYK", cmyk.join(","))}</span>`;
}

function updatePaletteWidget(root, widget) {
  root.dataset.layout = widget.layout;
  const results = root.querySelector(".palette-widget-results");
  results.dataset.layout = widget.layout;
  results.innerHTML = widgetResults(widget);
  root.querySelector(".palette-widget-inspector").innerHTML = widgetInspector(widget.selected);
  for (const button of root.querySelectorAll('[data-palette-action="layout"]')) {
    button.setAttribute("aria-pressed", String(button.dataset.layout === widget.layout));
  }
  if (root.dataset.paletteOwner === "editor") syncLightboxPaletteTop(); // 结果区布局切换会改变面板高度
}

function paletteMarkup(node) {
  const palette = paletteFor(node);
  const owner = node?.id || "editor";
  const widget = paletteWidget(owner);
  return `<div class="quick-palette palette-widget" data-palette-owner="${escapeHtml(owner)}" data-layout="${widget.layout}">
    <header class="palette-widget-header">
      ${node ? "" : '<strong class="palette-widget-title">调色盘</strong>'}
      <div class="palette-widget-layouts" role="group" aria-label="配色展示方式">${[
        ["stack", "纵条", "M3 3h10v4H3z M3 9h10v4H3z"],
        ["strip", "横条", "M3 3h4v10H3z M9 3h4v10H9z"],
        ["cards", "卡片", "M3 3h4v4H3z M9 9h4v4H9z M3 9h4v4H3z M9 9h4v4H9z"],
      ].map(([key, label, path]) => `<button type="button" data-palette-action="layout" data-layout="${key}" aria-label="${label}" title="${label}" aria-pressed="${key === widget.layout}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="${path}" fill="none" stroke="currentColor"/></svg></button>`).join("")}</div>
      <button type="button" class="palette-help-button" data-palette-action="help" title="调色盘使用教程" aria-label="调色盘使用教程" aria-haspopup="dialog" aria-controls="paletteHelpDialog">?</button>
    </header>
    <div class="quick-palette-heading"><div class="palette-scheme-combo"><input type="text" class="palette-scheme-name" value="${escapeHtml(palette?.name || "")}" placeholder="选择配色方案" aria-label="配色方案名称，可直接改名" ${palette ? "" : "readonly"} title="${palette ? "点击可直接改名" : "点右侧箭头选择配色方案"}"><button type="button" class="palette-scheme-arrow" data-palette-action="scheme-menu" aria-label="选择配色方案" aria-haspopup="listbox" title="选择配色方案"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"/></svg></button><div class="palette-scheme-menu hidden" role="listbox" aria-label="配色方案列表">${globalLibrary.palettes.map(item =>
      `<button type="button" class="palette-scheme-item" data-palette-action="scheme-pick" data-id="${escapeHtml(item.id)}" aria-selected="${palette && item.id === palette.id}">${escapeHtml(item.name)}</button>`).join("")}</div></div>
      <button type="button" data-palette-action="new" title="新建配色方案" aria-label="新建配色方案">＋新建</button>
      <button type="button" class="palette-widget-icon" data-palette-action="copy" aria-label="复制全套 HEX" title="复制全套 HEX"><svg viewBox="0 0 16 16" aria-hidden="true"><rect x="5" y="5" width="8" height="8" rx="1" fill="none" stroke="currentColor"/><path d="M3 10V4a1 1 0 0 1 1-1h6" fill="none" stroke="currentColor"/></svg></button>
      <button type="button" class="palette-widget-icon" data-palette-action="delete" aria-label="删除当前方案" title="删除当前方案" ${palette ? "" : "disabled"}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M6 4.5V3h4v1.5M4.5 4.5l.7 8h5.6l.7-8M7 7v3m2-3v3" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
      ${node ? '<button data-palette-action="extract">提取颜色</button>' : ""}</div>
    <section class="palette-widget-saved"><div class="palette-widget-head"><strong>已选颜色 <span>${palette?.colors.length || 0}</span></strong><span class="palette-widget-custom"><button type="button" data-palette-action="custom">＋ 自定义</button><input type="color" data-palette-custom aria-label="自定义颜色" tabindex="-1"></span><button type="button" data-palette-action="clear-colors" ${palette?.colors.length ? "" : "disabled"}>清空</button></div>
    <div class="quick-palette-colors">${(palette?.colors || []).map((color, index) => ({ color, index, hue: paletteHue(color.hex) })).sort((a, b) => a.hue - b.hue).map(({ color, index }) => `<div class="quick-palette-chip">
      <button type="button" data-palette-action="pick" data-color="${color.hex}" data-ink="${paletteCardInk(color.hex)}" style="--swatch-color:${color.hex}" draggable="${!node}" title="${color.hex}${color.share == null ? "" : ` / ${(color.share * 100).toFixed(1)}%`}" aria-label="使用 ${color.hex}" aria-pressed="${color.hex === widget.selected}"><span class="quick-palette-code">${color.hex}</span></button>
      <button type="button" data-palette-action="remove" data-index="${index}" aria-label="删除颜色 ${color.hex}">×</button></div>`).join("")}${widget.selected && !palette?.colors.some(color => color.hex === widget.selected) ? '<button type="button" class="quick-palette-add-current" data-palette-action="add-current" title="把当前取色加入方案" aria-label="把当前取色加入配色方案">＋</button>' : ""}</div>
    ${palette?.colors.length ? "" : '<p>点击生成的色块收藏颜色</p>'}</section>
    ${node ? "" : `<details class="palette-editor-generator" ${widget.generatorOpen ? "open" : ""}><summary>配色生成与颜色详情</summary><div class="palette-editor-generator-body">`}
    <section class="palette-widget-filters"><label>色系<select data-palette-filter="family">${widgetOptions(paletteFamilies, widget.family)}</select></label>
      <div><label>饱和度<select data-palette-filter="saturation">${widgetOptions(paletteLevels, widget.saturation)}</select></label>
      <label>明度<select data-palette-filter="lightness">${widgetOptions(paletteLevels, widget.lightness)}</select></label></div>
      <button type="button" data-palette-action="generate">按条件生成配色条</button></section>
    <div class="palette-widget-results" data-layout="${widget.layout}">${widgetResults(widget)}</div>
    <section class="palette-widget-details"><div class="palette-widget-head"><strong>颜色详情</strong></div><div class="palette-widget-inspector" aria-live="polite">${widgetInspector(widget.selected)}</div></section>
    ${node ? "" : "</div></details>"}
  </div>`;
}

function renderEditorPalette() {
  const panel = document.getElementById("editorPalette");
  if (!lightboxPainting) return;
  $("lightboxLeftTools").classList.remove("hidden");
  // 打开编辑时默认选中一个调色盘：优先跟画布调色盘节点当前方案（两侧同步），
  // 没有节点方案再取第一个有颜色的，最后退而取第一个，免手动选择
  if (!paletteFor(null) && globalLibrary.palettes.length) {
    const nodePaletteId = state.nodes.find(item => item.type === "palette" && item.paletteId)?.paletteId || "";
    const withColors = globalLibrary.palettes.find(item => item.colors.length);
    editorPaletteId = nodePaletteId || (withColors || globalLibrary.palettes[0]).id;
  }
  panel.querySelector(".quick-palette-body").innerHTML = paletteMarkup();
  syncLightboxPaletteTop(); // 内容高度可能变化（收藏颜色行数、结果区布局），重新等比适配
}

function refreshPalettes() {
  saveGlobalLibrary();
  renderNodes();
  renderEditorPalette();
}

function choosePalette(node, id, select) {
  if (node) {
    node.paletteId = id;
    editorPaletteId = id; // 同步：节点选中的方案即灯箱编辑器调色盘所用的方案
    pushHistory();
    if (select) {
      const widget = select.closest(".palette-widget");
      widget.outerHTML = paletteMarkup(node);
    } else {
      renderNodes();
    }
    renderEditorPalette();
  } else {
    editorPaletteId = id;
    // 同步：编辑器里换方案，画布上的调色盘节点跟着换
    let changed = false;
    for (const item of state.nodes) {
      if (item.type === "palette" && item.paletteId !== id) { item.paletteId = id; changed = true; }
    }
    if (changed) pushHistory();
    renderNodes();
    renderEditorPalette();
  }
}

function findPaletteByName(name) {
  const key = String(name || "").trim().toLowerCase();
  return key ? globalLibrary.palettes.find(item => item.name.trim().toLowerCase() === key) || null : null;
}

function collectPickedEditorColor(value) {
  const hex = String(value).toUpperCase();
  if (!/^#[0-9A-F]{6}$/.test(hex)) return;
  const widget = paletteWidget("editor");
  widget.selected = hex;
  if (paletteFor(null)?.colors.some(color => color.hex.toUpperCase() === hex)) { renderEditorPalette(); return; }
  saveWidgetColor(null, widget, hex);
}

function saveWidgetColor(node, widget, hex) {
  let palette = paletteFor(node);
  if (palette?.colors.some(color => color.hex === hex)) return false;
  if (!palette) {
    palette = { id: uid("palette"), name: (widget.pendingName || "").trim() || "我的配色", colors: [] };
    widget.pendingName = "";
    globalLibrary.palettes.push(palette);
    choosePalette(node, palette.id);
  }
  widget.selected = hex;
  palette.colors.push({ hex, share: null });
  refreshPalettes();
  return true;
}

function bindPaletteToggle() {
  document.addEventListener("toggle", event => {
    if (!event.target.matches?.("#editorPalette .palette-editor-generator")) return;
    paletteWidget("editor").generatorOpen = event.target.open;
    syncLightboxPaletteTop();
  }, true);
}

function bindPaletteEvents() {
  document.addEventListener("change", event => {
    const root = event.target.closest(".palette-widget");
    if (!root) return;
    const owner = root.dataset.paletteOwner;
    const node = owner === "editor" ? null : findNode(owner);
    const widget = paletteWidget(owner);
    const palette = paletteFor(node); // 本监听器此前缺这个定义，切方案/改名一进来就 ReferenceError 静默失败
    if (event.target.matches("[data-palette-filter]")) {
      widget[event.target.dataset.paletteFilter] = event.target.value;
      return;
    }
    if (event.target.matches("[data-palette-custom]")) {
      saveWidgetColor(node, widget, event.target.value.toUpperCase());
      return;
    }
    if (event.target.matches(".palette-scheme-name")) {
      // 方案名称框：点击即编辑（无方案时只读占位），回车/失焦提交改名；重名/空名回退旧值
      const input = event.target;
      if (!palette) { input.value = ""; return; }
      const name = input.value.trim().slice(0, 40);
      if (!name || name === palette.name) { input.value = palette.name; return; }
      if (findPaletteByName(name)) { toast(`已存在同名方案「${name}」，请换一个名称`); input.value = palette.name; return; }
      palette.name = name;
      refreshPalettes();
      return;
    }
  });

  // 名称框回车立即提交：datalist 候选弹层/浏览器差异下 Enter 不一定触发 change，
  // 统一 preventDefault 后 blur，由 blur 稳定走上面的 change 提交（值没变过则不会重复提交）
  document.addEventListener("keydown", event => {
    const input = event.target.closest?.(".palette-name-input, .palette-scheme-name");
    if (!input || event.key !== "Enter" || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    input.blur();
  });

  // 方案菜单：点击 combo 之外任意处关闭全部已展开菜单；Esc 同样关闭
  document.addEventListener("click", event => {
    if (event.target.closest(".palette-scheme-combo")) return;
    for (const menu of document.querySelectorAll(".palette-scheme-menu:not(.hidden)")) menu.classList.add("hidden");
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    for (const menu of document.querySelectorAll(".palette-scheme-menu:not(.hidden)")) menu.classList.add("hidden");
  });

  document.addEventListener("click", event => {
    const button = event.target.closest("button[data-palette-action]");
    if (!button) return;
    const root = button.closest(".quick-palette");
    const node = root.dataset.paletteOwner === "editor" ? null : findNode(root.dataset.paletteOwner);
    const palette = paletteFor(node);
    const widget = paletteWidget(root.dataset.paletteOwner);
    switch (button.dataset.paletteAction) {
      case "help": {
        const dialog = $("paletteHelpDialog");
        if (!dialog.open) dialog.showModal();
        return;
      }
      case "new": {
        let name = "配色方案";
        for (let n = 2; findPaletteByName(name); n++) name = `配色方案 ${n}`;
        const created = { id: uid("palette"), name, colors: [] };
        globalLibrary.palettes.push(created);
        widget.pendingName = "";
        choosePalette(node, created.id, button);
        saveGlobalLibrary();
        return;
      }
      case "generate":
        generateWidgetPalette(widget);
        updatePaletteWidget(root, widget);
        return;
      case "layout":
        widget.layout = button.dataset.layout;
        updatePaletteWidget(root, widget);
        return;
      case "custom":
        {
          const picker = root.querySelector("[data-palette-custom]");
          picker.value = widget.selected;
          if (picker.showPicker) picker.showPicker();
          else picker.click();
        }
        return;
      case "scheme-menu": {
        // 方案菜单开关：点箭头才展开；同时关掉其他调色盘实例上已展开的菜单
        const combo = button.closest(".palette-scheme-combo");
        const menu = combo?.querySelector(".palette-scheme-menu");
        if (!menu) return;
        const opening = menu.classList.contains("hidden");
        for (const other of document.querySelectorAll(".palette-scheme-menu:not(.hidden)")) other.classList.add("hidden");
        if (opening) menu.classList.remove("hidden");
        return;
      }
      case "scheme-pick": {
        // 菜单项：选择方案（含解绑空值）；choosePalette 会局部重渲染 widget，菜单随旧 DOM 一起移除
        const id = button.dataset.id || "";
        if ((palette?.id || "") !== id) choosePalette(node, id, button);
        return;
      }
      case "add-current": {
        // 虚线＋：把当前取色（吸管/色板选中）显式加入方案；已在方案里时不渲染该按钮
        const hex = widget.selected;
        if (!hex || palette?.colors.some(color => color.hex === hex)) return;
        saveWidgetColor(node, widget, hex);
        return;
      }
      case "clear-colors":
        if (!palette || !window.confirm("清空当前方案的颜色？")) return;
        palette.colors = [];
        break;
      case "copy":
        navigator.clipboard.writeText(widget.colors.join(", ")).then(() => toast("已复制全套 HEX"), () => toast("复制失败"));
        return;
      case "copy-value":
        copyTextValue(button.dataset.copyValue).then(ok => toast(ok ? `已复制 ${button.dataset.copyValue}` : "复制失败"));
        return;
      case "sample":
      case "pick": {
        const hex = button.dataset.color;
        widget.selected = hex;
        // 选色只更新当前工具的色值（画笔/上色共用），不强制切换工具（2026-11-12 用户要求）；
        // 改色不重涂已画好的填色，只影响之后的下笔（2026-11-15 用户要求）；
        // 材质面板打开时调色盘保留在左侧，派发 input 让面板里的上色颜色跟着换
        if (!node && lightboxPainting) {
          els.lightboxPaintColor.value = hex;
          els.lightboxPaintColor.dispatchEvent(new Event("input"));
        }
        if (button.dataset.paletteAction !== "sample" || !saveWidgetColor(node, widget, hex)) {
          for (const item of root.querySelectorAll("[data-color][aria-pressed]")) item.setAttribute("aria-pressed", String(item.dataset.color === hex));
          root.querySelector(".palette-widget-inspector").innerHTML = widgetInspector(hex);
        }
        return;
      }
      case "delete":
        if (!palette || !window.confirm(`删除全局调色盘「${palette.name}」？`)) return;
        globalLibrary.palettes = globalLibrary.palettes.filter(item => item !== palette);
        // 清掉所有还指向该方案的引用，避免节点/编辑器悬空
        for (const item of state.nodes) {
          if (item.type === "palette" && item.paletteId === palette.id) item.paletteId = "";
        }
        if (editorPaletteId === palette.id) editorPaletteId = "";
        choosePalette(node, "");
        break;
      case "remove":
        if (!palette) return;
        palette.colors.splice(Number(button.dataset.index), 1);
        break;
      case "extract":
        if (node) openPaletteExtraction(node).catch(error => toast(`取色失败：${error.message}`));
        return;
      default: return;
    }
    refreshPalettes();
  });

  document.addEventListener("contextmenu", event => {
    const button = event.target.closest('.palette-widget button[data-color]');
    if (!button || !/^#[0-9a-f]{6}$/i.test(button.dataset.color)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    copyTextValue(button.dataset.color).then(ok => toast(ok ? `已复制 ${button.dataset.color}` : "复制失败"));
  }, true);
}
