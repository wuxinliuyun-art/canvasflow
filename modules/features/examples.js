const examplePreviewNotice = "为减少案例文件体积，不支持双击查看大图。";

function examplePreviewKey(image) {
  return image ? image.length + ":" + image.slice(-64) : "";
}

function isExamplePreview(node, field) {
  return !!node?.examplePreviews?.[field] && node.examplePreviews[field] === examplePreviewKey(node[field]);
}

// 旧画布没有标记。仅在原素材读取失败时，比对随包缩略图的内容摘要。
async function matchesLegacyExample(image) {
  if (!image?.startsWith("data:image/") || !window.crypto?.subtle) return false;
  try {
    const bytes = await (await fetch(image)).arrayBuffer();
    const hash = new Uint8Array(await window.crypto.subtle.digest("SHA-256", bytes));
    const path = "assets/examples/thumbnails/" + Array.from(hash, b => b.toString(16).padStart(2, "0")).join("") + ".";
    return window.CANVASFLOW_EXAMPLES?.some(example => example.nodes.some(node =>
      node.image?.startsWith(path) || node.generatedImage?.startsWith(path)));
  } catch { return false; }
}

function exampleViewportAnchor() {
  const rect = els.viewport.getBoundingClientRect();
  if (!rect.width || !rect.height) return currentPasteAnchor();
  const clientX = Math.max(rect.left + 20, Math.min(rect.right - 40, rect.left + rect.width / 2));
  const clientY = Math.max(rect.top + 20, Math.min(rect.bottom - 40, rect.top + rect.height / 2));
  return screenToWorld(clientX, clientY);
}

async function addCanvasExample(example) {
  if (!example?.nodes?.length) { toast("该案例没有节点，无法插入"); return; }
  const data = {
    nodes: JSON.parse(JSON.stringify(example.nodes)),
    edges: JSON.parse(JSON.stringify(example.edges || [])),
    canvasGroupFrames: JSON.parse(JSON.stringify(example.groupFrames || {})),
    canvasGroupNames: JSON.parse(JSON.stringify(example.groupNames || {})),
  };
  const pageId = state.activePageId;
  const files = new Map();
  async function loadAsset(file) {
    const response = await fetch(file);
    if (!response.ok) throw new Error(file);
    const blob = await response.blob();
    if (!blob.size || !blob.type.startsWith("image/")) throw new Error(file);
    return fileToDataUrl(blob);
  }
  try {
    await Promise.all(data.nodes.map(async node => {
      for (const [field, asset] of [["image", "imageAssetId"], ["generatedImage", "generatedAssetId"]]) {
        const file = node[field];
        if (!file?.startsWith("assets/examples/thumbnails/")) continue;
        if (!files.has(file)) files.set(file, loadAsset(file));
        node[field] = await files.get(file);
        delete node[asset];
        (node.examplePreviews ??= {})[field] = examplePreviewKey(node[field]);
      }
    }));
  } catch (error) {
    console.warn("[案例图片]", error);
    toast("案例图片加载失败，请检查案例文件是否完整");
    return;
  }
  if (state.activePageId !== pageId) return;
  if (pasteNodes(data, exampleViewportAnchor()) === false) return;
  toast(`已添加案例「${example.title || ""}」`);
  // 案例面板全屏显示时画布被完全盖住，插入后收起面板让用户直接看到结果
  setExamplesPanelOpen(false);
}

// 卡片无截图封面时的几何示意图：按画布数据重绘节点块与连线（同 renderMinimap 的几何画法）
function drawExamplePreview(canvas, example) {
  const context = canvas.getContext("2d");
  const width = Number(canvas.dataset.previewWidth) || canvas.width;
  const height = Number(canvas.dataset.previewHeight) || canvas.height;
  canvas.width = width * 2;
  canvas.height = height * 2;
  context.setTransform(2, 0, 0, 2, 0, 0);
  const styles = getComputedStyle(document.body);
  const panelColor = styles.getPropertyValue("--panel-2").trim() || "transparent";
  const lineColor = styles.getPropertyValue("--line").trim() || "transparent";
  const textColor = styles.getPropertyValue("--muted").trim() || "transparent";
  context.clearRect(0, 0, width, height);
  const nodes = example.nodes || [];
  if (!nodes.length) return;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const node of nodes) {
    const w = Number(node.w) || NODE_WIDTH;
    const h = Number(node.h) || nodeHeightForType(node.type);
    minX = Math.min(minX, node.x); minY = Math.min(minY, node.y);
    maxX = Math.max(maxX, node.x + w); maxY = Math.max(maxY, node.y + h);
  }
  const pad = 8;
  const scale = Math.min((width - pad * 2) / (maxX - minX), (height - pad * 2) / (maxY - minY));
  const mapPoint = node => {
    const w = Number(node.w) || NODE_WIDTH;
    const h = Number(node.h) || nodeHeightForType(node.type);
    return {
      x: pad + (node.x - minX) * scale, y: pad + (node.y - minY) * scale,
      w: Math.max(6, w * scale), h: Math.max(6, h * scale),
    };
  };
  context.strokeStyle = lineColor;
  context.lineWidth = 1;
  for (const edge of example.edges || []) {
    const from = nodes.find(node => node.id === edge.from?.node);
    const to = nodes.find(node => node.id === edge.to?.node);
    if (!from || !to) continue;
    const a = mapPoint(from), b = mapPoint(to);
    context.beginPath();
    context.moveTo(a.x + a.w, a.y + a.h / 2);
    context.bezierCurveTo(a.x + a.w + 24 * scale, a.y + a.h / 2, b.x - 24 * scale, b.y + b.h / 2, b.x, b.y + b.h / 2);
    context.stroke();
  }
  context.fillStyle = panelColor;
  context.strokeStyle = lineColor;
  for (const node of nodes) {
    const rect = mapPoint(node);
    context.beginPath();
    context.roundRect(rect.x, rect.y, rect.w, rect.h, 4);
    context.fill();
    context.stroke();
    if (node.image || node.generatedImage) {
      context.fillStyle = textColor;
      context.globalAlpha = .3;
      context.beginPath();
      context.roundRect(rect.x + rect.w * .2, rect.y + rect.h * .2, rect.w * .6, rect.h * .4, 2);
      context.fill();
      context.globalAlpha = 1;
      context.fillStyle = panelColor;
    }
  }
  context.fillStyle = textColor;
  context.font = "12px Inter, 'HarmonyOS Sans SC', sans-serif";
  context.fillText(`${nodes.length}`, width - pad - 16, height - pad - 2);
}

function renderExamplesPanel() {
  const examples = Array.isArray(window.CANVASFLOW_EXAMPLES) ? window.CANVASFLOW_EXAMPLES : [];
  if (!examples.length) {
    els.examplesGrid.innerHTML = `<div class="examples-empty">${uiLanguage === "en" ? "No built-in examples yet" : "暂无内置案例"}</div>`;
    return;
  }
  const keywords = String(els.examplesSearchInput?.value || "").normalize("NFKC").toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  // 只排序卡片，保留目录原索引供搜索结果、点击插入及预览使用。
  const order = [
    "作品集手绘", "作品集自我介绍页", "信息图表",
    "根据意向图生成新造型", "意向图生成效果图并修改细节",
    "草图转线稿", "线稿上色",
    "材质修改", "材质改成指定颜色", "连续修改",
    "高清修复", "文字生成图片并抠图",
  ];
  const rank = new Map(order.map((title, i) => [title, i]));
  const ordered = examples.map((example, index) => ({ example, index, rank: rank.get(example.title) ?? order.length }));
  ordered.sort((a, b) => a.rank - b.rank);
  const cards = ordered.map(({ example, index }) => {
    const searchable = [example.title, translateEnglishString(example.title || ""), ...(example.nodes || []).flatMap(node => [node.text, node.prompt, node.toolName])].filter(Boolean).join(" ").normalize("NFKC").toLocaleLowerCase();
    if (!keywords.every(keyword => searchable.includes(keyword))) return "";
    const title = escapeHtml(translateUiString(example.title || ""));
    const coverPath = uiLanguage === "en" ? (example.coverEn || example.cover) : example.cover;
    let cover = coverPath
      ? `<img class="example-cover" src="${escapeHtml(coverPath)}" alt="${title}" loading="lazy">`
      : `<canvas class="example-cover" data-example-index="${index}" data-preview-width="248" data-preview-height="140"></canvas>`;
    // 这张实拍截图未带编组底色。按截图版本裁出节点，背景由统一的卡片样式提供。
    if (coverPath === "assets/examples/ex_canvas-group237.png?v=652441d34919") {
      cover = `<svg class="example-cover" viewBox="0 0 1247 491" role="img" aria-label="${title}">
        <defs><clipPath id="color-example-nodes">
          <rect x="59" y="130" width="231" height="165" rx="16"/>
          <rect x="365" y="53" width="231" height="308" rx="16"/>
          <rect x="671" y="54" width="231" height="308" rx="16"/>
          <rect x="974" y="50" width="237" height="420" rx="20"/>
          <circle cx="60" cy="213" r="7"/><circle cx="288" cy="213" r="7"/>
          <circle cx="366" cy="207" r="7"/><circle cx="594" cy="207" r="7"/>
          <circle cx="672" cy="208" r="7"/><circle cx="900" cy="208" r="7"/>
          <circle cx="978" cy="260" r="7"/><circle cx="1206" cy="260" r="7"/>
        </clipPath></defs>
        <path d="M288 213 C320 213 334 207 366 207 M594 207 L672 208 M900 208 C936 208 942 260 978 260" stroke="var(--muted)" stroke-width="2" fill="none"/>
        <image href="${escapeHtml(coverPath)}" width="1247" height="491" clip-path="url(#color-example-nodes)"/>
      </svg>`;
    }
    return `<button type="button" class="example-item" data-example-index="${index}" title="${uiLanguage === "en" ? "Add to canvas" : "添加到画布"}">
      <span class="example-card-name">${title}</span>
      <span class="example-card">${cover}</span>
    </button>`;
  }).join("");
  els.examplesGrid.innerHTML = cards || `<div class="examples-empty" role="status">${escapeHtml(translateUiString("没有匹配的案例，请尝试其他关键词"))}</div>`;
  for (const canvas of els.examplesGrid.querySelectorAll("canvas.example-cover")) {
    drawExamplePreview(canvas, examples[Number(canvas.dataset.exampleIndex)]);
  }
}

function bindExamples() {
  els.examplesBtn.onclick = () => setExamplesPanelOpen(els.examplesPanel.classList.contains("hidden"));
  els.examplesCloseBtn.onclick = () => setExamplesPanelOpen(false);
  els.examplesSearchInput.addEventListener("input", renderExamplesPanel);
  els.examplesOpenBtn.onclick = () => setExamplesPanelOpen(true);
  els.examplesGrid.addEventListener("click", event => {
    const card = event.target.closest("[data-example-index]");
    if (!card) return;
    const examples = Array.isArray(window.CANVASFLOW_EXAMPLES) ? window.CANVASFLOW_EXAMPLES : [];
    const example = examples[Number(card.dataset.exampleIndex)];
    if (example) addCanvasExample(example);
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    if (!els.examplesPanel.classList.contains("hidden")) setExamplesPanelOpen(false);
  });
  window.addEventListener("resize", () => {
    if (window.innerWidth < SIDEBAR_PAIR_MIN_WIDTH && !els.settings.classList.contains("hidden") && !els.taskQueuePanel.classList.contains("hidden")) {
      setTaskQueueOpen(false);
    } else {
      syncSidebarLayoutClasses();
    }
  });
}
