function resetLightboxFillState() {
  lightboxFillActions = [];
  lightboxFillLayer.width = 0;
  lightboxFillLayer.height = 0;
  lightboxFillLayerDirty = true;
}

function parseHexColor(hex) {
  const value = String(hex || "").replace("#", "");
  const full = value.length === 3 ? value.split("").map(ch => ch + ch).join("") : value.padEnd(6, "0").slice(0, 6);
  const num = parseInt(full, 16);
  return Number.isNaN(num) ? [255, 59, 48] : [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

let builtinLineArtSessionPromise = null;
async function loadBuiltinLineArtSession() {
  const ort = await loadBuiltinScript("./assets/vendor/onnxruntime/ort.min.js", "ort");
  ort.env.wasm.wasmPaths = new URL("./assets/vendor/onnxruntime/", location.href).href; // 相对前缀会被 ort 按 ort.min.js 自身 URL 解析出双路径
  ort.env.wasm.numThreads = 1;
  if (!builtinLineArtSessionPromise) builtinLineArtSessionPromise = ort.InferenceSession.create("./assets/models/informative-drawings-lineart.onnx", { executionProviders: ["wasm"] });
  return { ort, session: await builtinLineArtSessionPromise };
}

// informative-drawings 输入:RGB 归一化到 0-1,NCHW [1,3,H,W](与 josephrocca/image-to-line-art-js demo 一致)
function lineArtTensorFromImageData(image, width, height) {
  const tensor = new Float32Array(3 * width * height);
  const plane = width * height;
  for (let pixel = 0; pixel < plane; pixel++) {
    const p = pixel * 4;
    tensor[pixel] = image.data[p] / 255;
    tensor[plane + pixel] = image.data[p + 1] / 255;
    tensor[2 * plane + pixel] = image.data[p + 2] / 255;
  }
  return tensor;
}

// 输出:灰度 0-1,×255 得白底黑线(demo 原样输出,不做 min-max 拉伸)
function lineArtPixelsFromOutput(output, pixels) {
  for (let pixel = 0; pixel < output.length; pixel++) {
    const value = Math.max(0, Math.min(255, Math.round(output[pixel] * 255)));
    pixels[pixel * 4] = pixels[pixel * 4 + 1] = pixels[pixel * 4 + 2] = value;
    pixels[pixel * 4 + 3] = 255;
  }
}

async function runLineArtInference(source, width, height, maxSide) {
  const { ort, session } = await loadBuiltinLineArtSession();
  await new Promise(resolve => requestAnimationFrame(resolve)); // 让状态行先渲染
  const scale = Math.min(1, maxSide / Math.max(width, height)); // 全卷积动态输入,长边超过护栏才缩放
  const inputWidth = Math.max(1, Math.round(width * scale));
  const inputHeight = Math.max(1, Math.round(height * scale));
  const input = document.createElement("canvas");
  input.width = inputWidth;
  input.height = inputHeight;
  const inputContext = input.getContext("2d", { willReadFrequently: true });
  // 与 image-to-line-art-js demo 一致:不铺白底,canvas 透明区 RGB=0,alpha 不参与输入。
  // 铺白底会把抠图残留的半透明噪点(平均 alpha 常仅 20±)稀释成"近白灰雾",模型对灰雾强烈响应输出条纹涂抹。
  inputContext.drawImage(source, 0, 0, inputWidth, inputHeight);
  const tensor = lineArtTensorFromImageData(inputContext.getImageData(0, 0, inputWidth, inputHeight), inputWidth, inputHeight);
  const feeds = { [session.inputNames[0]]: new ort.Tensor("float32", tensor, [1, 3, inputHeight, inputWidth]) };
  const outputTensor = (await session.run(feeds))[session.outputNames[0]];
  const output = outputTensor.data;
  // 模型的编解码器会把非 8 倍数输入收缩数个像素；必须按实际输出形状还原，不能继续用输入行宽。
  // 作者 demo 同样使用 output.dims[3]/output.dims[2]，否则会出现斜向切片和横向重复。
  const outputWidth = Number(outputTensor.dims?.[3]);
  const outputHeight = Number(outputTensor.dims?.[2]);
  if (!Number.isInteger(outputWidth) || !Number.isInteger(outputHeight) || outputWidth < 1 || outputHeight < 1 || output.length !== outputWidth * outputHeight) {
    throw new Error("线稿模型返回了无效的图像尺寸");
  }
  const lines = inputContext.createImageData(outputWidth, outputHeight);
  lineArtPixelsFromOutput(output, lines.data);
  const result = document.createElement("canvas");
  result.width = outputWidth;
  result.height = outputHeight;
  result.getContext("2d").putImageData(lines, 0, 0);
  return result;
}

async function makeLightboxLineArt(source, width, height) {
  try {
    return await runLineArtInference(source, width, height, 1024);
  } catch (error) {
    // wasm 内存不足等推理失败:重建会话并降级到 512 长边重试一次
    builtinLineArtSessionPromise = null;
    return await runLineArtInference(source, width, height, 512);
  }
}

async function prepareLightboxLineArtSource(source, width, height, isCurrent = () => true) {
  if (Math.max(width, height) >= 2048) return { source, width, height, upscaled: false };
  await fetchToolExtensions();
  if (!isCurrent()) return null;
  const extension = enabledToolExtensions().find(item => ["upscale-white-point", "realesrgan-upscale"].includes(item.id));
  if (!extension) throw new Error("未找到可用的 Real-ESRGAN 高清放大，请在设置 → 拓展中启用并刷新");
  const input = document.createElement("canvas");
  input.width = width; input.height = height;
  input.getContext("2d").drawImage(source, 0, 0, width, height);
  const route = `/api/extensions/${encodeURIComponent(extension.id)}/run`;
  const init = {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ images: [{ name: "001.png", data: input.toDataURL("image/png").split(",")[1] }], params: { model: "照片 x4", strength: 100, whitePoint: false } })
  };
  const response = desktop?.apiRequest ? await apiFetch(route, init) : await fetch(extensionSettings().serviceUrl.replace(/\/+$/, "") + route, init);
  const result = await response.json().catch(() => ({ ok: false, error: "高清放大返回的不是合法 JSON" }));
  if (!response.ok || !result.ok || !result.images?.[0]?.data) throw new Error(result.error || `高清放大未返回图片（HTTP ${response.status}）`);
  const image = await decodeHtmlImage(`data:${toolMimeFromName(result.images[0].name || "result.png")};base64,${result.images[0].data}`);
  if (Math.max(image.naturalWidth, image.naturalHeight) <= Math.max(width, height)) throw new Error("高清放大结果尺寸未增加，请检查放大拓展");
  const scale = Math.min(1, 2048 / Math.max(image.naturalWidth, image.naturalHeight));
  const prepared = document.createElement("canvas");
  prepared.width = Math.max(1, Math.round(image.naturalWidth * scale));
  prepared.height = Math.max(1, Math.round(image.naturalHeight * scale));
  prepared.getContext("2d").drawImage(image, 0, 0, prepared.width, prepared.height);
  return { source: prepared, width: prepared.width, height: prepared.height, upscaled: true };
}

function bindLineArt() {
  document.getElementById("lightboxLineArtBtn").addEventListener("click", () => {
    if (!lightboxPainting || document.querySelector(".line-art-dialog")) return;
    const source = lightboxEditBase || els.lightboxImg;
    const canvas = els.lightboxPaintCanvas;
    const { width, height } = canvas;
    const pageId = state.activePageId;
    const sourceNodeId = lightboxSourceNodeId;
    const dialog = document.createElement("dialog");
    dialog.className = "palette-mask-dialog line-art-dialog";
    dialog.setAttribute("aria-label", "提取线稿");
    dialog.innerHTML = `<h2>提取线稿</h2><div class="palette-mask-surface"></div><p role="status">正在准备…</p>
    <div class="quick-palette-row"><button type="button" data-line-action="apply" disabled>应用线稿</button><button type="button" data-line-action="retry" hidden>重试</button><button type="button" data-line-action="cancel">取消</button></div>`;
    const surface = dialog.querySelector(".palette-mask-surface");
    const status = dialog.querySelector('[role="status"]');
    const applyButton = dialog.querySelector('[data-line-action="apply"]');
    const retryButton = dialog.querySelector('[data-line-action="retry"]');
    let currentLines = null, requestSequence = 0;
    const sessionValid = () => lightboxPainting && state.activePageId === pageId && lightboxSourceNodeId === sourceNodeId && dialog.isConnected;
    async function prepare() {
      const sequence = ++requestSequence;
      applyButton.disabled = true; retryButton.hidden = true;
      status.textContent = "正在加载线稿模型…（首次稍慢）";
      try {
        await loadBuiltinLineArtSession();
        if (sequence !== requestSequence || !sessionValid()) return;
        status.textContent = "正在提取线稿…";
        const lines = await makeLightboxLineArt(source, width, height);
        if (sequence !== requestSequence || !sessionValid()) return;
        currentLines = lines;
        surface.replaceChildren(lines);
        applyButton.disabled = false;
        status.textContent = "提取完成，应用后线稿将替换当前编辑图层（可撤销）。";
      } catch (error) {
        if (sequence !== requestSequence || !sessionValid()) return;
        currentLines = null;
        status.textContent = `提取失败：${error.message}。未修改原图，可重试。`;
        retryButton.hidden = false;
      }
    }
    dialog.addEventListener("click", event => {
      const action = event.target.closest("[data-line-action]")?.dataset.lineAction;
      if (action === "cancel") dialog.close();
      if (action === "retry") { prepare(); return; }
      if (action !== "apply" || !sessionValid() || !currentLines) return;
      try {
        const previous = lightboxEditBase;
        if (!currentLines) return;
        const lines = document.createElement("canvas");
        lines.width = width; lines.height = height;
        lines.getContext("2d").drawImage(currentLines, 0, 0, width, height);
        lightboxEditBase = lines;
        pushLightboxEditUndo(() => { lightboxEditBase = previous; });
        setLightboxPaintMode("idle");
        renderLightboxPaintComposite();
        dialog.close();
      } catch (error) {
        dialog.querySelector("[role=status]").textContent = `提取失败：${error.message}`;
      }
    });
    try {
      showTemporaryDialog(dialog, () => { requestSequence++; });
      prepare();
    } catch (error) {
      dialog.remove();
      toast(`提取线稿失败：${error.message}`);
    }
  });
}

function buildLightboxFillLayer(mask, source, color, materialSeed = null) {
  const { width, height, data } = source;
  const layer = document.createElement("canvas");
  layer.width = width;
  layer.height = height;
  const context = layer.getContext("2d");
  const image = context.createImageData(width, height);
  const rgb = parseHexColor(color);
  const pixels = image.data;
  if (materialSeed) {
    const luma = p => (54 * data[p] + 183 * data[p + 1] + 19 * data[p + 2]) / 256;
    const anchor = luma((materialSeed.y * width + materialSeed.x) * 4);
    for (let i = 0, p = 0; i < mask.length; i++, p += 4) {
      if (!mask[i]) continue;
      const delta = luma(p) - anchor;
      for (let c = 0; c < 3; c++) {
        pixels[p + c] = delta < 0 ? rgb[c] * (1 + delta / Math.max(1, anchor))
          : rgb[c] + (255 - rgb[c]) * delta / Math.max(1, 255 - anchor);
      }
      pixels[p + 3] = data[p + 3];
    }
    context.putImageData(image, 0, 0);
    return { layer, inkLayer: null };
  }
  const inkLayer = document.createElement("canvas");
  inkLayer.width = width;
  inkLayer.height = height;
  const inkContext = inkLayer.getContext("2d");
  const inkImage = inkContext.createImageData(width, height);
  for (let i = 0, p = 0; i < mask.length; i++, p += 4) {
    if (!mask[i]) continue;
    writeSketchFillPixel(pixels, data, p, rgb, false);
    writeSketchFillPixel(inkImage.data, data, p, rgb, true);
    pixels[p + 3] = inkImage.data[p + 3] = 255;
  }
  context.putImageData(image, 0, 0);
  inkContext.putImageData(inkImage, 0, 0);
  return { layer, inkLayer };
}
