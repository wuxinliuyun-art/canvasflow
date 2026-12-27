registerNodeTypes({
  "angle-image": {
    async execute(node, run) {
      node.generatedImage = null; await generateAngleImage(node.id); return !run.stopped && node._aiProgress?.status === "done";
    },
    fields: { "angle-resolution": "_resolution", "angle-size": "_size" },
    title: "角度变化", height: ANGLE_NODE_HEIGHT, legacyMin: ANGLE_NODE_HEIGHT, minHeight: ANGLE_NODE_HEIGHT,
    create: () => ({ anglePitch: 0, angleYaw: 0, angleRoll: 0, angleZoom: 1, angleReverseDirection: false,
      _model: "gemini-3.1-flash-image-preview", _resolution: "1k", _size: "1:1" }),
    render: node => angleImageBody(node),
    actions: { "clear-image": node => clearNodeImage(node), "angle-edit": node => openAngleEditor(node.id), "angle-generate": node => generateAngleImage(node.id) },
  }
});

function normalizeAngleNodeSettings(node) {
  if (!node || node.type !== "angle-image") return node;
  const clampAngle = (value, fallback) => Math.max(-180, Math.min(180, Number.isFinite(Number(value)) ? Number(value) : fallback));
  node.anglePitch = clampAngle(node.anglePitch, 0);
  node.angleYaw = clampAngle(node.angleYaw, 0);
  node.angleRoll = clampAngle(node.angleRoll, 0);
  node.angleZoom = Number.isFinite(Number(node.angleZoom)) ? Number(node.angleZoom) : 1;
  node.angleReverseDirection = node.angleReverseDirection === true;
  node._model = "gemini-3.1-flash-image-preview";
  node._resolution = node._resolution || "1k";
  node._size = node._size || "1:1";
  return node;
}

function anglePrompt(node) {
  normalizeAngleNodeSettings(node);
  const horizontal = node.angleYaw;
  const vertical = -node.anglePitch;
  const roll = -node.angleRoll;
  let horizontalDirection = horizontal > 0 ? "左" : "右";
  if (node.angleReverseDirection) horizontalDirection = horizontalDirection === "左" ? "右" : "左";
  const changes = [];
  if (Math.abs(horizontal) >= 4) changes.push(`将观察视角向${horizontalDirection}水平旋转约 ${Math.abs(horizontal)}°`);
  if (Math.abs(vertical) >= 4) changes.push(`向${vertical > 0 ? "上" : "下"}垂直旋转约 ${Math.abs(vertical)}°`);
  if (Math.abs(roll) >= 3) changes.push(`将画面${roll > 0 ? "顺时针" : "逆时针"}旋转约 ${Math.abs(roll)}°`);
  if (node.angleZoom >= 1.05) changes.push("采用更近距离的构图");
  else if (node.angleZoom <= .95) changes.push("采用更远距离的构图");
  const viewpoint = changes.length
    ? `以参考图当前视角为基准，${changes.join("，")}。`
    : "以参考图当前视角为基准，保持原有观察角度、画面方向和构图距离。";
  return `${viewpoint}保持主体的造型、结构、比例、材质、颜色、图案、文字和品牌细节一致。保持主体位于画面中心，仅改变观察角度、透视关系和构图距离，不改变主体本身，不添加参考图中不存在的部件。`;
}

function resolvedAnglePrompt(node) {
  return String(node?.anglePromptCustom || "").trim() || anglePrompt(node);
}

function angleNodeControls(node) {
  normalizeAngleNodeSettings(node);
  const resolutions = [["1k", "1K"], ["2k", "2K"], ["4k", "4K"]];
  const ratios = ["1:1", "auto", "3:2", "2:3", "4:3", "3:4", "5:4", "4:5", "16:9", "9:16", "2:1", "1:2", "3:1", "1:3", "21:9", "9:21"].map(value => [value, value]);
  return `<div class="angle-node-settings">
    <label><span>分辨率</span><select data-role="angle-resolution">${selectOptions(resolutions, node._resolution)}</select></label>
    <label><span>比例</span><select data-role="angle-size">${selectOptions(ratios, node._size)}</select></label>
  </div>`;
}

function angleNodeInput(nodeId) {
  const upstream = collectUpstreamForAI(nodeId);
  return upstream.images[0]?.image || upstream.groupImages[0]?.image || null;
}

function angleImageBody(node) {
  normalizeAngleNodeSettings(node);
  const source = angleNodeInput(node.id);
  const transform = `perspective(1600px) rotateX(${node.anglePitch}deg) rotateY(${node.angleYaw}deg) rotateZ(${node.angleRoll}deg) scale(${node.angleZoom})`;
  const status = node.generating ? `<div class="angle-node-busy">生成中...</div>` : source ? `<div class="angle-node-grid"></div><div class="angle-node-plane" style="transform:${transform}"><img src="${source}" alt="三维角度预览" draggable="false"></div>` : `<div class="angle-node-empty">连接图片节点使用</div>`;
  return `<div class="angle-node-preview ${node.generating ? "is-generating" : ""}">${status}</div>
    <div class="node-hover-controls">
      <div class="angle-node-actions">
        <button data-role="angle-edit">编辑角度</button>
        <button data-role="angle-generate" class="ai-generate-btn">生成</button>
      </div>
      <div class="angle-prompt-preview" data-role="angle-prompt" title="双击编辑关键词">${escapeHtml(resolvedAnglePrompt(node))}</div>
      ${angleNodeControls(node)}
    </div>${node._aiProgress ? aiNodeProgressMarkup(node) : ""}`;
}

async function generateAngleImage(nodeId) {
  const node = findNode(nodeId);
  if (!node || node.type !== "angle-image") return;
  if (!activeApiKey()) return toast("请先在设置中填入 API Key");
  const source = angleNodeInput(node.id);
  if (!source) return toast("请先连接一个图片节点");
  normalizeAngleNodeSettings(node);
  node.generating = true;
  node.prompt = resolvedAnglePrompt(node);
  node._aiProgress = { status: "submitting", label: "正在提交", percent: null, error: "" };
  render();
  console.log("[角度变化] 提交生成", { nodeId, pitch: node.anglePitch, yaw: node.angleYaw, roll: node.angleRoll, zoom: node.angleZoom, resolution: node._resolution, size: node._size });
  try {
    const releaseSlot = await acquireAiApiSlot(`角度变化 ${node.id}`);
    let imageUrl;
    try {
    const taskId = await submitGeneration(node.prompt, [source], node);
    node.taskId = taskId;
    node._aiProgress = { status: "generating", label: "正在生成", percent: null, error: "" };
    renderNodes();
    imageUrl = await pollTask(taskId, pct => {
      node._aiProgress = { status: "generating", label: "正在生成", percent: pct, error: "" };
      renderNodes();
    });
    if (canvasGroupNodeRunIsStopped(node)) { node.generating = false; node._aiProgress = { status: "cancelled", label: "已停止", percent: null, error: "" }; render(); return; }
    } finally {
      releaseSlot();
    }
    node._aiProgress = { status: "downloading", label: "正在下载", percent: 96, error: "" };
    renderNodes();
    let generatedImage;
    try {
      generatedImage = await fetchImageAsBase64(imageUrl);
    } catch (downloadError) {
      throw new Error(`任务已完成，但结果图片下载失败（${downloadError.message}）。请检查网络或代理后重新生成`);
    }
    node.generationPrompt = node.prompt || "";
    const taggedImage = embedGenerationMetadata(generatedImage, generationMetadataFor(node.generationPrompt, currentPage()?.name || "项目", node.taskId));
    const outputTask = {
      id: `angle-${Date.now()}`,
      projectName: currentPage()?.name || "项目",
      exportFolder: state.settings.exportFolderLabel || "export",
      referenceName: "角度变化",
    };
    let savedOutput = null;
    try {
      savedOutput = await saveGeneratedOutput(taggedImage, outputTask, node);
    } catch (saveError) {
      console.warn("[角度变化] 图片已生成，但保存到输出文件夹失败", saveError);
      toast(`图片已生成，但保存失败：${saveError.message || saveError}`);
    }
    const fileName = savedOutput?.fileName || `angle_generated_${Date.now()}.png`;
    const existingResults = state.nodes.filter(item => item.type === "image" && item.aiSourceNodeId === node.id);
    const resultNode = addNode("image", node.x + NODE_WIDTH + 40, node.y + existingResults.length * IMAGE_NODE_VERTICAL_STEP, false);
    resultNode.image = taggedImage;
    resultNode.generationPrompt = node.generationPrompt;
    resultNode.fileName = fileName;
    resultNode.mime = "image/png";
    resultNode.outputPath = savedOutput?.outputPath || "";
    resultNode.aiSourceNodeId = node.id;
    resultNode.angleSourceNodeId = node.id;
    await externalizeImageField(resultNode, "image", "imageAssetId", fileName, savedOutput?.assetId);
    state.edges.push(canvasEdge(node.id, resultNode.id));
    node.generating = false;
    node._aiProgress = { status: "done", label: "生成完成", percent: 100, error: "" };
    console.log("[角度变化] 已创建结果图片节点", { nodeId, resultNodeId: resultNode.id, fileName });
    commitCanvasEdit();
    toast("角度变化图片已生成并连接");
    window.setTimeout(() => { if (node._aiProgress?.status === "done") { node._aiProgress = null; renderNodes(); } }, 1800);
  } catch (err) {
    node.generating = false;
    node._aiProgress = { status: "failed", label: "生成失败", percent: null, error: err.message || String(err) };
    console.error("[角度变化] 生成失败", err);
    render();
    toast(`角度变化生成失败：${err.message || err}`);
  }
}

function openAngleEditor(nodeId) {
  const node = findNode(nodeId);
  const source = node ? angleNodeInput(node.id) : null;
  if (!node || node.type !== "angle-image") return;
  if (!source) return toast("请先连接一个图片节点");
  normalizeAngleNodeSettings(node);
  const draft = { pitch: node.anglePitch, yaw: node.angleYaw, roll: node.angleRoll, zoom: node.angleZoom, reverseDirection: node.angleReverseDirection };
  const overlay = document.createElement("div");
  overlay.className = "angle-editor-backdrop";
  overlay.innerHTML = `<div class="angle-editor" role="dialog" aria-modal="true" aria-label="角度变化编辑器">
    <div class="angle-editor-head"><div><strong>角度变化</strong><span>拖动预览调整视角，滚轮缩放</span></div><button data-angle-close>×</button></div>
    <div class="angle-editor-main">
      <div class="angle-source"><span>原始参考图</span><div><img src="${source}" draggable="false" alt="原始参考图"></div></div>
      <div class="angle-stage-wrap"><span>三维视角预览</span><div class="angle-stage"><div class="angle-grid"></div><div class="angle-plane"><img src="${source}" draggable="false" alt="三维预览"></div><small>拖动调整 X / Y · 滚轮缩放</small></div></div>
    </div>
    <div class="angle-editor-controls"></div>
    <label class="angle-direction-toggle"><input type="checkbox" data-angle-reverse><span><strong>反转左右关键词</strong><small>仅交换自动关键词中的左、右，不镜像图片</small></span></label>
    <div class="angle-editor-prompt"></div>
    <div class="angle-editor-actions"><button data-angle-reset>恢复默认</button><div><button data-angle-close>取消</button><button class="primary" data-angle-confirm>确认角度</button></div></div>
  </div>`;
  document.body.appendChild(overlay);
  const stage = overlay.querySelector(".angle-stage");
  const plane = overlay.querySelector(".angle-plane");
  const controls = overlay.querySelector(".angle-editor-controls");
  const reverseDirectionToggle = overlay.querySelector("[data-angle-reverse]");
  const promptBox = overlay.querySelector(".angle-editor-prompt");
  let dragging = false, start = null;
  const fields = [["pitch","X","俯仰",-180,180,1],["yaw","Y","水平",-180,180,1],["roll","Z","滚转",-180,180,1],["zoom","S","缩放",.35,1.8,.05]];
  controls.innerHTML = fields.map(([key,axis,label,min,max,step]) => `<label><span><b>${axis}</b>${label}</span><input data-angle-key="${key}" type="range" min="${min}" max="${max}" step="${step}"><output></output></label>`).join("");
  function updateEditor() {
    plane.style.transform = `perspective(1800px) rotateX(${draft.pitch}deg) rotateY(${draft.yaw}deg) rotateZ(${draft.roll}deg) scale(${draft.zoom})`;
    controls.querySelectorAll("input").forEach(input => { input.value = draft[input.dataset.angleKey]; input.nextElementSibling.textContent = `${draft[input.dataset.angleKey]}${input.dataset.angleKey === "zoom" ? "×" : "°"}`; });
    reverseDirectionToggle.checked = draft.reverseDirection;
    const temp = { ...node, anglePitch: draft.pitch, angleYaw: draft.yaw, angleRoll: draft.roll, angleZoom: draft.zoom, angleReverseDirection: draft.reverseDirection };
    promptBox.textContent = anglePrompt(temp);
  }
  stage.addEventListener("pointerdown", ev => {
    ev.preventDefault();
    ev.stopPropagation();
    dragging = true;
    start = { x: ev.clientX, y: ev.clientY, pitch: draft.pitch, yaw: draft.yaw };
    stage.setPointerCapture(ev.pointerId);
  });
  stage.addEventListener("pointermove", ev => {
    if (!dragging || !start) return;
    ev.preventDefault();
    draft.yaw = Math.max(-180, Math.min(180, Math.round(start.yaw + (ev.clientX-start.x)*.35)));
    draft.pitch = Math.max(-180, Math.min(180, Math.round(start.pitch - (ev.clientY-start.y)*.35)));
    updateEditor();
  });
  const stopAngleDrag = () => { dragging = false; start = null; };
  stage.addEventListener("pointerup", stopAngleDrag);
  stage.addEventListener("pointercancel", stopAngleDrag);
  stage.addEventListener("lostpointercapture", stopAngleDrag);
  stage.addEventListener("dragstart", ev => { ev.preventDefault(); ev.stopPropagation(); });
  stage.addEventListener("wheel", ev => { ev.preventDefault(); ev.stopPropagation(); draft.zoom = Math.max(.35, Math.min(1.8, Number((draft.zoom + (ev.deltaY > 0 ? -.08 : .08)).toFixed(2)))); updateEditor(); }, { passive: false });
  controls.addEventListener("input", ev => { const key = ev.target.dataset.angleKey; if (!key) return; draft[key] = Number(ev.target.value); updateEditor(); });
  reverseDirectionToggle.addEventListener("change", () => { draft.reverseDirection = reverseDirectionToggle.checked; updateEditor(); });
  overlay.querySelectorAll("[data-angle-close]").forEach(btn => btn.onclick = () => overlay.remove());
  overlay.querySelector("[data-angle-reset]").onclick = () => { Object.assign(draft, { pitch: 0, yaw: 0, roll: 0, zoom: 1, reverseDirection: false }); updateEditor(); };
  overlay.querySelector("[data-angle-confirm]").onclick = () => { node.anglePitch=draft.pitch; node.angleYaw=draft.yaw; node.angleRoll=draft.roll; node.angleZoom=draft.zoom; node.angleReverseDirection=draft.reverseDirection; node.anglePromptCustom=""; node.prompt=anglePrompt(node); commitCanvasEdit(); overlay.remove(); };
  updateEditor();
}

function addAngleImageNode(x, y, sourceIds = []) {
  // 与 addAiImageNode 相同：先渲染定型高度，再按最终几何 reveal。
  const node = addNode("angle-image", x, y, false);
  normalizeAngleNodeSettings(node);
  connectNodeSources(node, sourceIds.slice(0, 1));
  node.prompt = anglePrompt(node);
  commitCanvasEdit(); revealCreatedNode(node); render(); toast("已创建角度变化节点（测试功能）");
  return node;
}
