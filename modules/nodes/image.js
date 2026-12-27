registerNodeTypes({
  "image": {
    title: "图片节点", height: IMAGE_NODE_HEIGHT, legacyMin: 160,
    render: node => imageNodeBody(node),
    actions: {
      "clear-image": node => clearNodeImage(node),
      upload: node => { uploadImage(node); delete node._assetIssue; },
      "reverse-image-keywords": node => reverseImageKeywords(node),
    },
  },
  "folder": {
    actions: { "upload-group": node => uploadGroupImages(node), "clear-group": node => clearGroupImages(node) },
    title: node => (node.folderName || "图片文件夹"), height: GROUP_NODE_HEIGHT, legacyMin: GROUP_NODE_HEIGHT,
    create: () => ({ images: [] }),
    render: node => folderNodeBody(node),
  },
  "group": {
    actions: { "upload-group": node => uploadGroupImages(node), "clear-group": node => clearGroupImages(node) },
    title: "多任务节点", height: GROUP_NODE_HEIGHT, legacyMin: GROUP_NODE_HEIGHT,
    create: () => ({ images: [] }),
    render: node => groupNodeBody(node),
  }
});

function imageAspectStyle(node) {
  const ratio = Number(node?._previewAspect);
  return Number.isFinite(ratio) && ratio > 0 ? ` style="aspect-ratio:${ratio}"` : "";
}

function previewThumbnails(images) {
  const more = images.length > 8 ? `<div class="group-more">+${images.length - 8}</div>` : "";
  return images.slice(0, 8).map(item => {
    const src = item.type === "ai-image" && item.generatedImage ? item.generatedImage : item.image;
    return `<img src="${src}" alt="" draggable="false">`;
  }).join("") + more || "暂无图片";
}

function folderNodeBody(node) {
  const images = node.images || [];
  const title = node.type === "folder" ? ' title="双击浏览文件夹图片"' : "";
  return `<div class="group-preview"${title}>${previewThumbnails(images)}</div>
    <div class="group-count">${images.length} 张图片</div>
    <div class="image-actions"><button data-role="upload-group">添加图片</button><button data-role="clear-group">清空</button></div>`;
}

function groupNodeBody(node) {
  if (!node.items) return folderNodeBody(node);
  const parts = [];
  for (const [type, label] of [["text", "文字"], ["image", "图片"], ["ai-image", "AI绘图"]]) {
    const count = node.items.filter(item => item.type === type).length;
    if (count) parts.push(count + label);
  }
  const images = node.items.filter(it => (it.type === "image" && it.image) || (it.type === "ai-image" && it.generatedImage));
  return `<div class="group-preview">${previewThumbnails(images)}</div>
    <div class="group-count">${parts.join(" + ") || "空多任务"}</div>`;
}

function imageNodeBody(node) {
  const seqTag = node.seq ? `<span class="image-seq">#${node.seq}</span>` : "";
  return `<div class="image-preview" title="双击放大预览"${imageAspectStyle(node)}>${node.image ? `<img src="${node.image}" alt="" draggable="false">` : "无图片"}${seqTag}</div>
    <div class="node-hover-controls">
      <div class="image-actions">
        <button data-role="upload">上传</button>
        ${(node.image || node.imageAssetId) ? `<button data-role="reverse-image-keywords" ${imageKeywordReversePending.has(node.id) ? "disabled" : ""}>${imageKeywordReversePending.has(node.id) ? "反推中…" : "关键词反推"}</button>` : ""}
        <button data-role="clear-image">清除</button>
      </div>
    </div>`;
}

function clearGroupImages(node) {
  node.images = [];
  commitCanvasEdit();
}

function clearNodeImage(node) {
  node.outputPath = "";
  delete node._assetIssue;
  if (node.type === "ai-image" || node.type === "angle-image") {
    node.generatedImage = null;
    delete node.generatedAssetId;
    node.taskId = null;
    delete node._pendingResults;
  } else {
    node.image = null;
    delete node.generationPrompt;
    delete node.imageAssetId;
    node.fileName = "";
    node.mime = "";
  }
  commitCanvasEdit();
}

async function uploadImage(node) {
  chooseNodeImages(false, async ([file]) => {
    node.image = await fileToDataUrl(file);
    delete node.generationPrompt;
    delete node.generatedAssetId;
    delete node.generatedImage;
    delete node.imageAssetId;
    node.fileName = file.name;
    node.mime = file.type || "image/png";
    await externalizeImageField(node, "image", "imageAssetId", node.fileName);
    commitCanvasEdit();
  });
}

async function uploadGroupImages(node) {
  if (node.type !== "group" && node.type !== "folder") return;
  chooseNodeImages(true, async files => {
    if (!node.images) node.images = [];
    for (const file of files) {
      const image = {
        image: await fileToDataUrl(file),
        fileName: file.name,
        mime: file.type || "image/png",
        name: file.name.replace(/\.[^.]+$/, ""),
      };
      await externalizeImageField(image, "image", "assetId", image.fileName);
      node.images.push(image);
    }
    commitCanvasEdit();
  });
}

function fitImageNodeToNaturalSize(node, imageElement) {
  if (!node || (node.type !== "image" && node.type !== "ai-image")) return false;
  const naturalWidth = Number(imageElement?.naturalWidth) || 0;
  const naturalHeight = Number(imageElement?.naturalHeight) || 0;
  if (!naturalWidth || !naturalHeight) return false;
  const ratio = naturalWidth / naturalHeight;
  if (Math.abs((Number(node._previewAspect) || 0) - ratio) < .001) return false;
  node._previewAspect = ratio;
  console.log("[节点预览] 已读取原图比例", { nodeId: node.id, nodeType: node.type, naturalWidth, naturalHeight, ratio });
  return true;
}
