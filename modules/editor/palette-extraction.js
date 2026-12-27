function paletteHsvHex([h, s, v]) {
  return "#" + [5, 3, 1].map(offset => {
    const k = (offset + h / 60) % 6;
    return Math.round(255 * v / 100 * (1 - s / 100 * Math.max(0, Math.min(k, 4 - k, 1))))
      .toString(16).padStart(2, "0");
  }).join("").toUpperCase();
}

function extractPaletteColors(pixels, mask, limit = 8) {
  const buckets = new Map();
  for (let i = 0; i < pixels.length; i += 4) {
    if (!pixels[i + 3] || mask[i + 3] > 0) continue;
    const [r, g, b] = [pixels[i], pixels[i + 1], pixels[i + 2]];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const bucket = buckets.get(key) || [0, 0, 0, 0];
    bucket[0] += r; bucket[1] += g; bucket[2] += b; bucket[3]++;
    buckets.set(key, bucket);
  }
  const samples = [...buckets.values()].map(([r, g, b, n]) => ({ rgb: [r / n, g / n, b / n], n })).sort((a, b) => b.n - a.n);
  if (!samples.length) return [];
  const distance = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  const centers = [samples[0].rgb];
  while (centers.length < limit) {
    let best = null, score = 0;
    for (const sample of samples) {
      const weighted = Math.min(...centers.map(center => distance(sample.rgb, center))) * Math.sqrt(sample.n);
      if (weighted > score) { best = sample; score = weighted; }
    }
    if (!best) break;
    centers.push(best.rgb);
  }
  let groups;
  for (let iteration = 0; iteration < 10; iteration++) {
    groups = centers.map(() => [0, 0, 0, 0]);
    for (const { rgb, n } of samples) {
      let nearest = 0;
      for (let i = 1; i < centers.length; i++) if (distance(rgb, centers[i]) < distance(rgb, centers[nearest])) nearest = i;
      const group = groups[nearest];
      rgb.forEach((value, channel) => { group[channel] += value * n; });
      group[3] += n;
    }
    groups.forEach(([r, g, b, n], i) => { if (n) centers[i] = [r / n, g / n, b / n]; });
  }
  const total = groups.reduce((sum, group) => sum + group[3], 0);
  return groups.filter(group => group[3]).sort((a, b) => b[3] - a[3]).map(([r, g, b, n]) => ({
    hex: "#" + [r, g, b].map(value => Math.round(value / n).toString(16).padStart(2, "0")).join("").toUpperCase(),
    share: n / total,
  }));
}

// 内置 U²-Net 抠图优先；其他自定义抠图拓展仍保留兼容。
async function runExtensionMatting(dataUrl, extensionId) {
  if (extensionId === BUILTIN_MATTING_TOOL.id) {
    const result = await runBuiltinMatting([{ name: "001.png", data: dataUrl.split(",")[1] }], { background: "透明" });
    if (!result.images?.[0]?.data) throw new Error("没有返回抠图结果");
    return `data:image/png;base64,${result.images[0].data}`;
  }
  const route = `/api/extensions/${encodeURIComponent(extensionId)}/run`;
  const init = {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      images: [{ name: "001.png", data: dataUrl.split(",")[1] }],
      params: { background: "透明" },
    }),
  };
  const response = desktop?.apiRequest
    ? await apiFetch(route, init)
    : await fetch(extensionSettings().serviceUrl.replace(/\/+$/, "") + route, init);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const result = await response.json();
  if (!result.ok || !result.images?.[0]?.data) throw new Error(result.error || "没有返回抠图结果");
  return `data:image/png;base64,${result.images[0].data}`;
}

async function openPaletteExtraction(node, onPick) {
  const collected = collectUpstreamForAI(node.id);
  const ref = collected.images[0] || collected.groupImages[0];
  if (!ref) { toast("请先连接一张参考图"); return; }
  const source = await materializeReferenceImage(ref);
  if (!source) throw new Error("参考图无法读取");
  const image = await decodeHtmlImage(source);
  if (findNode(node.id) !== node || document.querySelector(".palette-mask-dialog")) return;
  // 内置模型始终可用，不再依赖拓展服务或 Python。
  const mattingId = BUILTIN_MATTING_TOOL.id;
  const dialog = document.createElement("dialog");
  dialog.className = "palette-mask-dialog";
  dialog.setAttribute("aria-label", "参考图取色");
  dialog.innerHTML = `<h2>参考图取色</h2>
    ${mattingId ? '<div class="quick-palette-row"><label class="lightbox-check"><input type="checkbox" data-mask="matting" checked>自动抠图去背景</label><span class="palette-mask-matting-hint">只提取主体颜色，首次运行需加载模型</span></div>' : ""}
    <div class="quick-palette-row">
      <label>画笔 <select data-mask-tool aria-label="蒙版工具"><option value="exclude">排除背景</option><option value="restore">恢复取色</option></select></label>
      <label>大小 <input data-mask-size type="range" min="8" max="96" value="32" title="快捷键：[ 缩小，] 放大" aria-label="蒙版画笔大小；左方括号缩小，右方括号放大"></label>
      <button data-mask="clear">清空蒙版</button></div>
    <div class="palette-mask-surface"><canvas aria-label="参考图"></canvas><canvas aria-label="取色蒙版"></canvas></div>
    <p role="status">点击「提取颜色」取色，再点击色块划线排除不需要的颜色。</p><div class="palette-mask-result"></div>
    <div class="palette-mask-actions hidden"><button data-mask="add" hidden>加入当前方案</button><button data-mask="replace" hidden>替换当前方案</button><button data-mask="save" hidden>保存为新方案</button></div>
    <div class="quick-palette-row palette-dialog-heading"><input class="palette-name-input" data-mask="name" list="palette-mask-names" value="${escapeHtml(paletteFor(node)?.name || "")}" placeholder="选择或输入方案名称" aria-label="选择调色盘方案，输入名称可重命名或新建" autocomplete="off"><datalist id="palette-mask-names">${globalLibrary.palettes.map(item =>
      `<option value="${escapeHtml(item.name)}">`).join("")}</datalist>
    <button type="button" class="palette-widget-icon" data-mask="copy" aria-label="复制当前方案 HEX" title="复制当前方案 HEX" disabled><svg viewBox="0 0 16 16" aria-hidden="true"><rect x="5" y="5" width="8" height="8" rx="1" fill="none" stroke="currentColor"/><path d="M3 10V4a1 1 0 0 1 1-1h6" fill="none" stroke="currentColor"/></svg></button>
    <button type="button" class="palette-widget-icon" data-mask="delete" aria-label="删除当前方案" title="删除当前方案" disabled><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M6 4.5V3h4v1.5M4.5 4.5l.7 8h5.6l.7-8M7 7v3m2-3v3" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
    <button data-mask="sample">提取颜色</button><button data-mask="close">关闭</button></div>`;
  const [base, mask] = dialog.querySelectorAll("canvas");
  const sourceContext = base.getContext("2d", { willReadFrequently: true });
  const maskContext = mask.getContext("2d", { willReadFrequently: true });
  function drawPaletteImage(img) {
    const imgScale = Math.min(1, 512 / Math.max(img.naturalWidth, img.naturalHeight));
    base.width = mask.width = Math.max(1, Math.round(img.naturalWidth * imgScale));
    base.height = mask.height = Math.max(1, Math.round(img.naturalHeight * imgScale));
    sourceContext.drawImage(img, 0, 0, base.width, base.height);
    return sourceContext.getImageData(0, 0, base.width, base.height).data;
  }
  let pixels = drawPaletteImage(image);
  if (onPick) {
    dialog.querySelector("h2").textContent = "参考图吸管";
    for (const row of dialog.querySelectorAll(".quick-palette-row")) row.remove();
    dialog.querySelector("[role=status]").textContent = "点击参考图上的颜色，按 Esc 退出。";
    mask.addEventListener("click", event => {
      const rect = mask.getBoundingClientRect();
      const x = Math.min(base.width - 1, Math.max(0, Math.floor((event.clientX - rect.left) * base.width / rect.width)));
      const y = Math.min(base.height - 1, Math.max(0, Math.floor((event.clientY - rect.top) * base.height / rect.height)));
      const offset = (y * base.width + x) * 4;
      if (!pixels[offset + 3]) return;
      const hex = "#" + [...pixels.slice(offset, offset + 3)].map(value => value.toString(16).padStart(2, "0")).join("").toUpperCase();
      dialog.close();
      onPick(hex);
    });
    showTemporaryDialog(dialog);
    return;
  }
  let colors = [], excluded = new Set();
  const status = dialog.querySelector("[role=status]");
  const result = dialog.querySelector(".palette-mask-result");
  const sample = dialog.querySelector('[data-mask="sample"]');
  const save = dialog.querySelector('[data-mask="save"]');
  const replace = dialog.querySelector('[data-mask="replace"]');
  const nameInput = dialog.querySelector('[data-mask="name"]');
  const copyHex = dialog.querySelector('[data-mask="copy"]');
  const removePaletteBtn = dialog.querySelector('[data-mask="delete"]');
  const actionsRow = dialog.querySelector(".palette-mask-actions");
  const add = dialog.querySelector('[data-mask="add"]');
  const mattingToggle = dialog.querySelector('[data-mask="matting"]');
  const hint = mattingToggle
    ? "点击「提取颜色」取色；涂抹图片可排除区域，点击色块划线可排除颜色。"
    : "点击「提取颜色」取色，再点击色块划线排除不需要的颜色。";
  let cutoutImage = null, mattingBusy = false, mattingStarted = false, showingCutout = false, previous = null, pointer = null;
  // 名称框状态：精确匹配方案 = 选中（可加入/替换，复制/删除可用）；未匹配 = 新方案名（保存为新方案）
  let committedPalette = paletteFor(node) || null;
  function matchedPalette() {
    return findPaletteByName(nameInput.value);
  }
  function syncDialogDatalist() {
    dialog.querySelector("#palette-mask-names").innerHTML = globalLibrary.palettes.map(item => `<option value="${escapeHtml(item.name)}">`).join("");
  }
  function syncActionButtons(keptCount = colors.filter(color => !excluded.has(color.hex)).length) {
    const matched = matchedPalette();
    sample.disabled = mattingBusy;
    copyHex.disabled = mattingBusy || !matched;
    removePaletteBtn.disabled = mattingBusy || !matched;
    const showActions = keptCount > 0 && !mattingBusy;
    add.hidden = !showActions || !matched;
    replace.hidden = !showActions || !matched;
    save.hidden = !showActions || Boolean(matched);
    actionsRow.classList.toggle("hidden", !showActions);
  }
  function invalidate(text = hint) {
    colors = [];
    excluded.clear();
    maskContext.clearRect(0, 0, mask.width, mask.height);
    result.replaceChildren();
    syncActionButtons(0);
    status.textContent = text;
  }
  function renderMaskResult() {
    const kept = colors.filter(color => !excluded.has(color.hex));
    status.textContent = !colors.length ? "没有可取色像素，请换一张参考图。"
      : kept.length ? `提取到 ${colors.length} 个颜色，点击色块划线排除不需要的（保留 ${kept.length} 个）`
      : "全部颜色已划线排除，点击色块可恢复。";
    result.innerHTML = colors.map(color => {
      const off = excluded.has(color.hex);
      return `<button type="button" class="quick-palette-chip palette-mask-chip${off ? " is-excluded" : ""}" data-hex="${color.hex}" aria-pressed="${String(!off)}" title="${off ? "点击恢复该颜色" : "点击划线排除该颜色"}"><span style="--swatch-color:${color.hex}"></span>${color.hex} · ${(color.share * 100).toFixed(1)}%</button>`;
    }).join("");
    syncActionButtons(kept.length);
  }
  nameInput.addEventListener("input", () => syncActionButtons());
  nameInput.addEventListener("change", () => {
    const name = nameInput.value.trim();
    const matched = findPaletteByName(name);
    if (matched) {
      committedPalette = matched;
    } else if (name && committedPalette) {
      committedPalette.name = name; // 对已选方案改文字 = 输入即重命名
      refreshPalettes();
      syncDialogDatalist();
    } else {
      committedPalette = null;
    }
    nameInput.value = committedPalette ? committedPalette.name : name;
    syncActionButtons();
  });
  function redrawBase(img) {
    pixels = drawPaletteImage(img);
    showingCutout = Boolean(cutoutImage) && img === cutoutImage;
    invalidate();
  }
  // 涂抹排除蒙版（手动微调）：默认排除画笔涂抹处，可切换为恢复取色
  function paintMask(event) {
    const rect = mask.getBoundingClientRect();
    const point = [(event.clientX - rect.left) * mask.width / rect.width, (event.clientY - rect.top) * mask.height / rect.height];
    const from = previous || point;
    maskContext.globalCompositeOperation = dialog.querySelector("[data-mask-tool]").value === "restore" ? "destination-out" : "source-over";
    maskContext.lineCap = "round";
    maskContext.lineWidth = Number(dialog.querySelector("[data-mask-size]").value);
    maskContext.strokeStyle = maskContext.fillStyle = getComputedStyle(dialog).getPropertyValue("--danger").trim();
    maskContext.beginPath();
    if (previous) {
      maskContext.moveTo(...from); maskContext.lineTo(...point); maskContext.stroke();
    } else {
      maskContext.arc(...point, maskContext.lineWidth / 2, 0, 2 * Math.PI); maskContext.fill();
    }
    previous = point;
  }
  mask.addEventListener("pointerdown", event => {
    if (event.button !== 0 || pointer !== null) return;
    invalidate("蒙版已更新，可以重新提取颜色。");
    pointer = event.pointerId;
    mask.setPointerCapture(pointer);
    paintMask(event);
  });
  mask.addEventListener("pointermove", event => { if (event.pointerId === pointer) paintMask(event); });
  mask.addEventListener("lostpointercapture", () => { pointer = previous = null; });
  dialog.addEventListener("keydown", event => adjustRangeByBracketKey(event, dialog.querySelector("[data-mask-size]")));
  // 自动抠图：拓展可用时默认执行，把产品抠出来只提取主体颜色；不需要可取消勾选
  async function runMatting() {
    if (mattingStarted || !mattingId) return;
    mattingStarted = true;
    mattingBusy = true;
    status.textContent = "正在调用抠图拓展去除背景（首次运行需加载模型）…";
    syncActionButtons(colors.filter(color => !excluded.has(color.hex)).length);
    try {
      const cutout = await decodeHtmlImage(await runExtensionMatting(source, mattingId));
      cutoutImage = cutout;
    } catch (error) {
      console.warn("[取色] 自动抠图失败", error);
      toast(`自动抠图失败：${error.message}，已改用原图提取`);
      mattingToggle.checked = false;
    } finally {
      mattingBusy = false;
      if (cutoutImage && mattingToggle.checked) redrawBase(cutoutImage);
      else {
        status.textContent = hint;
        syncActionButtons(colors.filter(color => !excluded.has(color.hex)).length);
      }
    }
  }
  mattingToggle?.addEventListener("change", () => {
    const wantCutout = mattingToggle.checked;
    if (wantCutout === showingCutout) return;
    if (wantCutout && !cutoutImage) { runMatting(); return; }
    redrawBase(wantCutout ? cutoutImage : image);
  });
  status.textContent = hint;
  if (mattingToggle?.checked) runMatting();
  dialog.addEventListener("click", event => {
    const chip = event.target.closest(".palette-mask-chip");
    if (chip) {
      const hex = chip.dataset.hex;
      if (excluded.has(hex)) excluded.delete(hex); else excluded.add(hex);
      renderMaskResult();
      return;
    }
    const action = event.target.closest("[data-mask]")?.dataset.mask;
    if (action === "close") dialog.close();
    if (action === "clear") invalidate();
    if (action === "sample") {
      colors = extractPaletteColors(pixels, maskContext.getImageData(0, 0, mask.width, mask.height).data);
      excluded.clear();
      renderMaskResult();
    }
    const kept = colors.filter(color => !excluded.has(color.hex));
    const target = matchedPalette();
    if (action === "copy" && target) {
      navigator.clipboard.writeText(target.colors.map(color => color.hex).join(", ")).then(() => toast("已复制方案 HEX"), () => toast("复制失败"));
      return;
    }
    if (action === "delete" && target && window.confirm(`删除全局调色盘「${target.name}」？`)) {
      globalLibrary.palettes = globalLibrary.palettes.filter(item => item !== target);
      if (paletteFor(node)?.id === target.id) choosePalette(node, "");
      committedPalette = null;
      nameInput.value = "";
      syncDialogDatalist();
      refreshPalettes();
      syncActionButtons(kept.length);
      return;
    }
    if (action === "add" && kept.length && target && findNode(node.id) === node) {
      const existing = new Set(target.colors.map(color => color.hex));
      const fresh = kept.filter(color => !existing.has(color.hex));
      if (!fresh.length) { toast("当前方案已包含这些颜色"); return; }
      target.colors.push(...fresh);
      editorPaletteId = target.id;
      choosePalette(node, target.id);
      refreshPalettes();
      dialog.close();
      return;
    }
    if (action === "save" && kept.length && !target && findNode(node.id) === node) {
      const name = nameInput.value.trim() || "参考图调色盘";
      const id = uid("palette");
      globalLibrary.palettes.push({ id, name, colors: kept });
      editorPaletteId = id;
      choosePalette(node, id);
      refreshPalettes();
      dialog.close();
      return;
    }
    if (action === "replace" && kept.length && target && findNode(node.id) === node) {
      target.colors = kept;
      editorPaletteId = target.id;
      choosePalette(node, target.id);
      refreshPalettes();
      dialog.close();
    }
  });
  showTemporaryDialog(dialog);
  // 锁定打开时的宽度：提取结果只让面板变高，不变宽
  dialog.style.width = `${dialog.getBoundingClientRect().width}px`;
}
