async function createEditedImageNode(image, sourceId) {
  clearCompositeHover();
  const source = findNode(sourceId);
  const x = source ? source.x + NODE_WIDTH + 40 : lastPointerWorld.x;
  const y = source ? source.y : lastPointerWorld.y;
  const node = addNode("image", x, y, false);
  node.image = image;
  node.fileName = `局部修改_${Date.now()}.png`;
  node.mime = "image/png";
  // 来源图本身带配色标注(重编辑时旧标注已烘焙进底图):产物继承标记,任务发送时据此内置颜色修改提示词
  // 灯箱箭头标注已下线,画笔不会再产生新标注;此继承只服务存量旧图
  if (source?.hasColorArrowNotes) node.hasColorArrowNotes = true;
  await externalizeImageField(node, "image", "imageAssetId", node.fileName);
  commitCanvasEdit();
}

async function placeImageInLightbox(source) {
  const element = await loadHtmlImage(source, "置入图片无法读取");
  const previous = cloneLightboxPlacedImage();
  const canvas = els.lightboxPaintCanvas;
  const scale = Math.min(canvas.width * .55 / element.naturalWidth, canvas.height * .55 / element.naturalHeight, 1);
  const width = Math.max(24, element.naturalWidth * scale);
  const height = Math.max(24, element.naturalHeight * scale);
  lightboxPlacedImage = { element, source, x: (canvas.width - width) / 2, y: (canvas.height - height) / 2, w: width, h: height, rotation: 0, flipX: false, flipY: false };
  lightboxPlacedSelected = true;
  syncLightboxPlacedControls();
  setLightboxPaintMode("transform");
  pushLightboxEditUndo(() => {
    lightboxPlacedImage = cloneLightboxPlacedImage(previous);
    lightboxPlacedSelected = !!previous;
    syncLightboxPlacedControls();
  });
  renderLightboxPaintComposite();
}

function compositeNodeLabel(node) {
  if (node.type === "ai-image") return node.seq ? `AI绘图 #${node.seq}` : "AI绘图结果";
  if (node.type === "angle-image") return "角度变化结果";
  return node.fileName || (node.seq ? `图片 #${node.seq}` : "图片节点");
}

async function openNodeCompositeEditor(baseNode, placedNode) {
  try {
    const [baseSource, placedSource] = await Promise.all([
      materializeReferenceImage(nodeImageReference(baseNode)),
      materializeReferenceImage(nodeImageReference(placedNode)),
    ]);
    if (!baseSource || !placedSource) throw new Error("无法读取参与合成的原图");
    showLightbox(baseSource, baseNode.id);
    await startLightboxPaint();
    await placeImageInLightbox(placedSource);
  } catch (error) {
    console.error("[节点叠放合成] 打开失败", { baseNodeId: baseNode?.id, placedNodeId: placedNode?.id, message: error.message });
    toast(`无法打开合成编辑：节点原图可能丢失或目录无权限；请检查 data 素材目录后重试。${error.message || ""}`);
  }
}
