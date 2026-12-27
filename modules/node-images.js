// 按原存档顺序串行处理。桌面迁移在子节点完成后让出一帧，避免大量图片阻塞画布。
async function visitImageNodes(nodes, visit, afterNode) {
  for (const node of nodes || []) {
    await visit(node);
    if (Array.isArray(node.items)) await visitImageNodes(node.items, visit, afterNode);
    if (Array.isArray(node.subgraph?.nodes)) await visitImageNodes(node.subgraph.nodes, visit, afterNode);
    if (afterNode) await afterNode();
  }
}

// 图片内容、原图引用和诊断名称只在这里配对。模板仅收录节点图与组图。
function* nodeImageFields(node, scope) {
  const input = { holder: node, field: "image", asset: "imageAssetId", template: "templateImageId" };
  const output = { holder: node, field: "generatedImage", asset: "generatedAssetId", template: "templateGeneratedId" };
  if (scope === "template") {
    yield output;
    yield input;
  } else {
    yield input;
    yield output;
  }
  for (const holder of node.images || []) {
    if (holder) yield { holder, field: "image", asset: "assetId", template: "templateImageId", kind: "groupImage", fallback: "group-image.png" };
  }
  if (scope === "template") return;
  for (const holder of allChatAttachments(node)) {
    yield { holder, field: "image", asset: "assetId", kind: "chatAttachment", fallback: "chat-attachment.png" };
  }
  if (scope === "legacy") return;
  for (const holder of node.batchTasks || []) {
    yield { holder, field: "result", asset: "resultAssetId", kind: "batchResult", fallback: "batch-result.png" };
  }
}

async function materializeNodeAssetsForPortableSave(nodes, readImage = materializeReferenceImage) {
  await visitImageNodes(nodes, async node => {
    for (const { holder, field, asset } of nodeImageFields(node)) {
      if (!holder[asset]) continue;
      const ref = asset === "assetId" ? holder : { assetId: holder[asset], image: holder[field] };
      holder[field] = await readImage(ref);
      delete holder[asset];
    }
  });
}

async function resolveImageRefs(nodes) {
  await visitImageNodes(nodes, async node => {
    for (const { holder, field } of nodeImageFields(node, "legacy")) {
      const name = holder[field];
      if (!name || name.startsWith("data:") || name.startsWith("http") || name.includes("://")) continue;
      try {
        const response = await fetch("/download/images/" + encodeURIComponent(name));
        holder[field] = response.ok ? await fileToDataUrl(await response.blob()) : null;
      } catch {
        holder[field] = null;
      }
    }
  });
}

async function readMaterialImage(fileName, errorMessage) {
  const response = await fetch(customMaterialImageUrl(fileName));
  if (!response.ok) throw new Error(errorMessage || "HTTP " + response.status);
  return fileToDataUrl(await response.blob());
}

async function embedLibraryImages(data) {
  const failures = [];
  async function embed(item, name, isTemplate) {
    if (!item.fileName) { failures.push(isTemplate ? name + " / 图片" : name); return; }
    try {
      item.data = stripDataUrl(await readMaterialImage(item.fileName));
    } catch (error) {
      failures.push(isTemplate ? name + " / " + item.fileName : name);
      if (isTemplate) console.error("[保存] 多节点模板图片读取失败", name, item.fileName, error);
      else console.error("[保存] 自定义图片读取失败", name, error);
    }
  }
  for (const library of [data.globalLibrary, ...(data.pages || []).map(page => page.data?.customLibrary)]) {
    if (!library) continue;
    for (const item of library.imageMaterials || []) await embed(item, item.name, false);
    for (const template of library.multiNodeTemplates || []) {
      for (const image of template.imageFiles || []) await embed(image, template.name, true);
    }
  }
  return failures;
}

function clearGeneratedTemplateState(node) {
  node.generating = false;
  node.taskId = null;
  node.outputPath = "";
  node._aiProgress = null;
  delete node._queueRunId;
  if ((node.type === "ai-image" || node.type === "angle-image") && Array.isArray(node.batchTasks)) node.batchTasks = [];
}

async function captureMultiTemplateImages(nodes, imageFiles) {
  await visitImageNodes(nodes, async node => {
    clearGeneratedTemplateState(node);
    for (const { holder, field, asset, template } of nodeImageFields(node, "template")) {
      if (!holder[field] && !holder[asset]) continue;
      const generated = field === "generatedImage";
      if (generated && node.type !== "ai-image" && node.type !== "angle-image") continue;
      if (asset === "imageAssetId" && node.type !== "image") continue;
      const name = generated ? node.fileName || "generated.png" : holder.fileName;
      const ref = holder === node
        ? { image: holder[field] || "", assetId: holder[asset] || "", fileName: name || "template.png" }
        : holder;
      const dataUrl = await materializeReferenceImage(ref);
      holder[template] = await storeMultiTemplateImage(dataUrl, name, holder.mime, imageFiles);
      holder[field] = null;
      delete holder[asset];
      if (asset === "imageAssetId" && !node.aiSourceNodeId && !node.angleSourceNodeId) delete node.generationPrompt;
    }
  });
}

async function hydrateMultiTemplateImages(nodes, imageFiles) {
  const byId = new Map((imageFiles || []).map(image => [image.id, image]));
  await visitImageNodes(nodes, async node => {
    for (const { holder, field, asset, template } of nodeImageFields(node, "template")) {
      if (!holder[template]) continue;
      const image = byId.get(holder[template]);
      if (!image?.fileName) throw new Error("模板图片记录不存在：" + (holder.fileName || holder[template]));
      holder[field] = await readMaterialImage(image.fileName, "模板图片无法读取：" + image.fileName);
      if (field === "image") holder.mime = image.mime || holder.mime || "image/png";
      delete holder[template];
      await externalizeImageField(holder, field, asset, holder.fileName || image.fileName);
    }
  });
}
