async function fetchImageAsBase64(url) {
  if (typeof url === "string" && url.startsWith("data:image/")) return url;
  const maxAttempts = 3;
  const retryDelayMs = 2000;
  let lastError = "";
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const resp = await apiFetch("/api/download-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imageUrl: url }),
      });
      const data = await resp.json();
      if (data.error) {
        const message = typeof data.error === "string" ? data.error : (data.error.message || "图片下载失败");
        throw new Error(message);
      }
      if (!data.base64) throw new Error("图片下载响应缺少 base64 数据");
      return data.base64;
    } catch (error) {
      lastError = error.message || String(error);
      console.warn(`[生成结果] 图片下载失败（第 ${attempt}/${maxAttempts} 次）`, { url, message: lastError });
      if (attempt < maxAttempts) await new Promise(resolve => setTimeout(resolve, retryDelayMs));
    }
  }
  throw new Error(`图片下载失败：${lastError}`);
}

// 2026-11-14 用户规则：文字提示词开头用「名字：」起头时，生成图片直接用名字作文件名
//（多段提示词按空行分段、每段取段首名字，多个名字用「-」连接，如「朗修-夜殇」）。
// 名字只认 ≤16 字符、由文字/数字/·/空格/下划线/连字符组成的短前缀（禁句读符号，段内行如「表情：严肃」不参与），
// 冒号全半角都认；「https://」这类链接前缀不当作名字。重名文件由保存接口既有逻辑自动加 " (n)" 序号区分。
function promptSubjectNameLabels(prompt) {
  const labels = [];
  const seen = new Set();
  let totalWidth = 0;
  for (const paragraph of String(prompt || "").split(/\r?\n\s*\r?\n/)) {
    const firstLine = (paragraph.split(/\r?\n/).find(line => line.trim()) || "").trim();
    const match = /^([\p{L}][\p{L}\p{N}·・_\- ]{0,15}?)\s*[:：](?!\/\/)/u.exec(firstLine);
    if (!match) continue;
    const name = match[1].trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const width = Array.from(name).length;
    if (totalWidth + width + (labels.length ? 1 : 0) > 40) break; // 总长超限不再追加，保住已有完整名字
    if (labels.length) totalWidth += 1;
    labels.push(name);
    totalWidth += width;
  }
  return labels.join("-");
}

function generationFileStem(task, prefix, fallback) {
  const project = safeName(task.projectName || "项目").slice(0, 36) || "项目";
  const taskNumber = Number(String(task.id || "").replace(/^q/, ""));
  const sequence = String(Number.isFinite(taskNumber) && taskNumber > 0 ? taskNumber : fallback).padStart(3, "0");
  const date = new Date();
  const dateLabel = `${String(date.getFullYear()).slice(-2)}${String(date.getMonth() + 1).padStart(2, "0")}${String(date.getDate()).padStart(2, "0")}`;
  return `${dateLabel}-${project}-${prefix}${sequence}`;
}

function generatedResultFileName(task, node, dataUrl) {
  const mime = (String(dataUrl).match(/^data:([^;,]+)/) || [])[1] || "image/png";
  const extension = extensionFor("", mime);
  const resultSuffix = Number(task.resultImageIndex) > 0 ? `_${String(Number(task.resultImageIndex) + 1).padStart(2, "0")}` : "";
  const subjectLabel = promptSubjectNameLabels(task?.prompt);
  if (subjectLabel) return `${subjectLabel}${resultSuffix}.${extension}`;
  const order = Math.max(0, Number(task.resultOrder) || 0) + 1;
  return `${generationFileStem(task, "", order)}${resultSuffix}.${extension}`;
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
let pngCrcTable = null;
function pngCrc32(bytes) {
  if (!pngCrcTable) {
    pngCrcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      pngCrcTable[n] = c >>> 0;
    }
  }
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) crc = pngCrcTable[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function pngChunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, pngCrc32(out.subarray(4, 8 + data.length)));
  return out;
}

// iTXt uses UTF-8 so Chinese prompts survive; layout: keyword NUL flag method langNUL translatedNUL text
function embedGenerationMetadata(dataUrl, meta) {
  try {
    if (!/^data:image\/png;base64,/i.test(String(dataUrl))) return dataUrl;
    const bytes = dataUrlToBytes(dataUrl);
    if (bytes.length < 8 || PNG_SIGNATURE.some((value, index) => bytes[index] !== value)) return dataUrl;
    const chunks = [];
    for (const [keyword, value] of Object.entries(meta)) {
      if (!value) continue;
      const keywordBytes = new TextEncoder().encode(keyword);
      const textBytes = new TextEncoder().encode(String(value));
      const payload = new Uint8Array(keywordBytes.length + 5 + textBytes.length);
      payload.set(keywordBytes, 0);
      payload.set(textBytes, keywordBytes.length + 5);
      chunks.push(pngChunk("iTXt", payload));
    }
    if (!chunks.length) return dataUrl;
    const extra = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const insertAt = bytes.length - 12; // before IEND chunk (length + type + crc)
    const out = new Uint8Array(bytes.length + extra);
    out.set(bytes.subarray(0, insertAt), 0);
    let offset = insertAt;
    for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.length; }
    out.set(bytes.subarray(insertAt), offset);
    console.debug("[生成结果] 已写入PNG生成信息", Object.keys(meta));
    return bytesToDataUrl(out);
  } catch (error) {
    console.warn("[生成结果] 写入PNG生成信息失败，使用原始图片", error);
    return dataUrl;
  }
}

function readGenerationMetadataFromPng(dataUrl) {
  try {
    const bytes = dataUrlToBytes(dataUrl);
    if (bytes.length < 8 || PNG_SIGNATURE.some((value, index) => bytes[index] !== value)) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const decoder = new TextDecoder();
    const meta = {};
    let offset = 8;
    while (offset + 12 <= bytes.length) {
      const length = view.getUint32(offset);
      const type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
      if (type === "IEND") break;
      if (type === "iTXt") {
        const data = bytes.subarray(offset + 8, offset + 8 + length);
        const keywordEnd = data.indexOf(0);
        // uncompressed iTXt: flag=0 right after keyword NUL; text starts after flag + method + lang NUL + translated NUL
        if (keywordEnd > 0 && data[keywordEnd + 1] === 0 && data[keywordEnd + 4] === 0) {
          const keyword = decoder.decode(data.subarray(0, keywordEnd));
          meta[keyword] = decoder.decode(data.subarray(keywordEnd + 5));
        }
      }
      offset += 12 + length;
    }
    return Object.keys(meta).length ? meta : null;
  } catch (error) {
    console.warn("[生成结果] 读取PNG生成信息失败", error);
    return null;
  }
}

function generationMetadataFor(prompt, projectName, taskId) {
  return {
    prompt,
    "CanvasFlow.Project": projectName || "",
    "CanvasFlow.Time": new Date().toISOString(),
    "CanvasFlow.TaskId": taskId || "",
  };
}

// 作图流程元数据:参考图内容哈希清单 + 模型 id,写进生成 PNG 的 iTXt,供「还原作图流程」重建链路。
// 素材仓库 originals 按 sha256 内容寻址,凭哈希即可精确取回原图字节。
// 只认标准 AI 绘图任务(本地抠图/截图/角度变化不写);参考图未外部化(非桌面模式无 assetId)时返回 null,
// 没有 References 就没有还原依据——右键菜单按这个判据隐藏,符合"只有包含作图流程才显示"。
function workflowMetaForTask(task, node) {
  if (!task || task.localMatting || task.source === "screenshot") return null;
  if (!node || node.type !== "ai-image") return null;
  const refs = [...new Set(
    (task.orderedImages || (task.groupImage ? [...task.regularImages, task.groupImage] : task.regularImages) || [])
      .map(image => String(image?.assetId || "").trim())
      .filter(Boolean)
  )];
  if (!refs.length) return null;
  return { references: JSON.stringify(refs), model: String(task.generationSettings?._model || "").trim() };
}

function workflowReferencesFromMeta(meta) {
  let raw = [];
  try { raw = JSON.parse(String(meta?.["CanvasFlow.References"] || "[]")); } catch (_) { raw = []; }
  return Array.isArray(raw) ? [...new Set(raw.map(id => String(id).trim()).filter(Boolean))] : [];
}

// 勾选"以项目名称创建文件夹导出"时,生成图片保存到 ai_generated/项目名/ 子文件夹(保存接口支持文件名带子目录并自动建目录)
function projectExportFileName(fileName, projectName) {
  if (!state.settings.projectExportFolder) return fileName;
  const folder = safeName(projectName || "项目").slice(0, 36) || "项目";
  return `${folder}/${fileName}`;
}

async function saveGeneratedOutput(dataUrl, task, node) {
  const fileName = generatedResultFileName(task, node, dataUrl);
  const response = await apiFetch("/api/save-export-files", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ folderName: "ai_generated", linkGenerated: Boolean(node), baseFolder: task.exportFolder || "export", files: [{ name: projectExportFileName(fileName, task.projectName), data: dataUrl }] }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.success) throw new Error(result.error || `HTTP ${response.status}`);
  return { fileName, outputPath: result.files?.[0] || "", outputFolder: result.path || "", assetId: result.assetIds?.[0] || "" };
}

// 使用任务快照，避免排队后改动节点影响历史任务。非方图等比缩放并补白。
async function fetchGeneratedImage(url, outputPixels) {
  const source = await fetchImageAsBase64(url);
  if (outputPixels !== 1600) return source;
  const image = await loadHtmlImage(source);
  const { naturalWidth: w, naturalHeight: h } = image;
  if (!w || !h) throw new Error("无法读取生成图片尺寸");
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = outputPixels;
  const ctx = canvas.getContext("2d");
  if (w !== h) {
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, outputPixels, outputPixels);
  }
  const scale = outputPixels / Math.max(w, h);
  const width = Math.round(w * scale), height = Math.round(h * scale);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, Math.floor((outputPixels - width) / 2), Math.floor((outputPixels - height) / 2), width, height);
  return canvas.toDataURL("image/png");
}

async function applyQueuedResult(task, node, rawResultDataUrl) {
  const workflow = workflowMetaForTask(task, node);
  const meta = generationMetadataFor(task.prompt, task.projectName, task.id);
  if (workflow) {
    meta["CanvasFlow.References"] = workflow.references;
    if (workflow.model) meta["CanvasFlow.Model"] = workflow.model;
  }
  const dataUrl = embedGenerationMetadata(rawResultDataUrl, meta);
  let saved = null;
  try {
    saved = await saveGeneratedOutput(dataUrl, task, node);
    task.outputPath = saved.outputPath;
  } catch (error) {
    task.warning = `图片已生成，但保存到输出文件夹失败：${error.message}`;
    console.error("[生成结果] 输出文件保存失败", { taskId: task.id, nodeId: node.id, message: error.message });
  }
  const fileName = saved?.fileName || generatedResultFileName(task, node, dataUrl);
  // 离页落位:任务所属项目不是当前页时,直接写回该项目的 page.data(节点按 id 重新解析,新节点不进当前画布)
  const targetPage = taskTargetPage(task);
  const offPage = targetPage && targetPage.id !== state.activePageId ? targetPage : null;
  if (offPage) {
    node = nodeFromPageData(offPage, task.nodeId) || node;
  }
  if (task.resultMode === "node-preview") {
    node.generatedImage = dataUrl;
    delete node.generatedAssetId;
    node.fileName = fileName;
    node.mime = (String(dataUrl).match(/^data:([^;,]+)/) || [])[1] || "image/png";
    node.generationPrompt = task.prompt || "";
    node.outputPath = saved?.outputPath || "";
    if (workflow) node.hasWorkflowMeta = true; else delete node.hasWorkflowMeta;
    await externalizeImageField(node, "generatedImage", "generatedAssetId", fileName, saved?.assetId);
  } else {
    const columns = Math.min(3, Math.max(1, Number(task.resultCount) || 1));
    const resultIndex = Math.max(0, Number(task.resultOrder) || 0);
    const column = resultIndex % columns;
    const row = Math.floor(resultIndex / columns);
    const resultNode = offPage
      ? addNodeToPageData(offPage, "image", node.x + NODE_WIDTH + 40 + column * (NODE_WIDTH + 40), node.y + row * IMAGE_NODE_VERTICAL_STEP)
      : addNode("image", node.x + NODE_WIDTH + 40 + column * (NODE_WIDTH + 40), node.y + row * IMAGE_NODE_VERTICAL_STEP, false);
    resultNode.image = dataUrl;
    resultNode.fileName = fileName;
    resultNode.mime = (String(dataUrl).match(/^data:([^;,]+)/) || [])[1] || "image/png";
    resultNode.generationPrompt = task.prompt || "";
    resultNode.aiSourceNodeId = node.id;
    if (workflow) resultNode.hasWorkflowMeta = true;
    if (task.source === "region-matting") {
      resultNode.mattingSourceRect = task.mattingSourceRect?.slice();
      resultNode.mattingSourceSize = task.mattingSourceSize?.slice();
    }
    resultNode.aiBatchIndex = task.groupIndex >= 0 ? task.groupIndex : null;
    resultNode.outputPath = saved?.outputPath || "";
    task.resultNodeId = resultNode.id;
    // 结果图片节点用连线挂回生成节点:整条链读作 上游→AI→结果(与角度变化结果同款),
    // 多任务等批量结果不再是一盘散图;离页落位时连线写入目标项目的边表
    const resultEdge = canvasEdge(node.id, resultNode.id);
    if (offPage) (offPage.data.edges = offPage.data.edges || []).push(resultEdge);
    else state.edges.push(resultEdge);
    if (!offPage) render();
    try {
      await externalizeImageField(resultNode, "image", "imageAssetId", fileName, saved?.assetId);
    } catch (error) {
      task.warning = `结果已显示，但写入素材仓库失败：${error.message}`;
      console.error("[生成结果] 素材仓库写入失败，保留画布结果", { taskId: task.id, resultNodeId: resultNode.id, message: error.message });
    }
  }
  if (offPage) {
    // 离页变更直接持久化(page.data 已改写),不进当前页的撤销历史
    markDirty();
  } else {
    commitCanvasEdit();
  }
}

// 生成成功但下载失败时，把结果链接暂存到节点上，供“重新下载结果”取回（结果链接约24小时有效）
function recordNodePendingResults(node, task, urls) {
  if (!node || node.type !== "ai-image" || !Array.isArray(urls)) return;
  const list = urls.filter(Boolean);
  if (!list.length) return;
  const pending = node._pendingResults && Array.isArray(node._pendingResults.items) ? node._pendingResults : { items: [] };
  for (const url of list) {
    if (pending.items.some(item => item.url === url)) continue;
    pending.items.push({ url, outputPixels: task.generationSettings?._outputPixels, prompt: task.prompt || "", taskId: task.taskId || "", at: Date.now() });
  }
  if (pending.items.length > 16) pending.items.splice(0, pending.items.length - 16);
  node._pendingResults = pending;
}

function clearNodePendingResults(node, task) {
  const pending = node?._pendingResults;
  if (!pending?.items?.length) return;
  pending.items = pending.items.filter(item => !task?.taskId || item.taskId !== task.taskId);
  if (!pending.items.length) delete node._pendingResults;
}

async function redownloadAiResults(nodeId) {
  const node = findNode(nodeId);
  const items = (node?._pendingResults?.items || []).slice();
  if (!node || !items.length || node.generating || node._redownloadBusy) return;
  node._redownloadBusy = true;
  setAiNodeProgress(node, "downloading", "正在重新下载结果", 8);
  let recovered = 0;
  let firstToNode = !node.generatedImage;
  const failedItems = [];
  for (let i = 0; i < items.length; i++) {
    setAiNodeProgress(node, "downloading", `正在重新下载结果 ${i + 1}/${items.length}`, 8 + Math.round(((i + 1) / items.length) * 84));
    try {
      const dataUrl = await fetchGeneratedImage(items[i].url, items[i].outputPixels);
      const task = {
        id: `q${aiTaskQueue.nextId++}`,
        nodeId: node.id,
        pageId: state.activePageId,
        projectName: currentPage()?.name || "项目",
        exportFolder: state.settings.exportFolderLabel || "export",
        referenceName: "重新下载结果",
        prompt: items[i].prompt || "",
        groupIndex: -1,
        resultMode: firstToNode ? "node-preview" : "image-node",
        resultOrder: state.nodes.filter(n => n.type === "image" && n.aiSourceNodeId === node.id).length,
        resultCount: 1,
      };
      firstToNode = false;
      await applyQueuedResult(task, node, dataUrl);
      recovered++;
    } catch (error) {
      failedItems.push(items[i]);
      console.error("[生成结果] 重新下载失败", { url: items[i].url, message: error.message });
    }
  }
  delete node._redownloadBusy;
  if (failedItems.length) node._pendingResults = { items: failedItems };
  else delete node._pendingResults;
  if (recovered) {
    setAiNodeProgress(node, "done", `已取回 ${recovered} 张结果`, 100);
    clearAiNodeProgressSoon(node);
    setProgress(100, "AI生成完成");
    hideProgressSoon();
    toast(failedItems.length ? `已取回 ${recovered} 张，仍有 ${failedItems.length} 张下载失败，可稍后重试` : `已取回 ${recovered} 张生成结果`);
  } else {
    setAiNodeProgress(node, "failed", "重新下载失败", null, "图片下载仍失败，请检查网络或代理后重试；结果链接约24小时内有效");
    toast("重新下载失败，请检查网络或代理后重试");
  }
  commitCanvasEdit();
}
