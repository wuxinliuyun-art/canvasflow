async function materializeReferenceImage(reference, options = {}) {
  if (typeof reference === "string") return reference;
  const assetBridge = window.canvasflowDesktop || desktop;
  if (assetBridge && reference?.assetId) {
    try {
      const result = await assetBridge.readAsset(reference.assetId);
      return result.dataUrl || "";
    } catch (error) {
      const node = reference._nodeId ? findNode(reference._nodeId) : null;
      const inline = String(reference.image || node?.image || node?.generatedImage || "");
      const fallback = inline.startsWith("data:image/") ? inline : "";
      if (options.requireOriginal && await matchesLegacyExample(inline)) throw Object.assign(new Error(examplePreviewNotice), { examplePreview: true });
      console.warn("[参考图] 素材读取失败", { assetId: reference.assetId, fileName: reference.fileName, usedInline: Boolean(fallback), message: error.message });
      if (options.requireOriginal) {
        markNodeAssetIssue(node, `原图素材读取失败，已阻止使用缩略图编辑：${reference.fileName || "未命名图片"}`);
        throw error;
      }
      if (fallback) {
        markNodeAssetIssue(node, `素材文件丢失，本次已自动改用内嵌缩略图（清晰度可能降低）；建议重新上传图片：${reference.fileName || "未命名图片"}`);
        return fallback;
      }
      markNodeAssetIssue(node, `素材文件丢失，可能已被移动或删除，请重新上传图片：${reference.fileName || "未命名图片"}`);
      throw error;
    }
  }
  if (reference?.assetId && options.requireOriginal) {
    if (await matchesLegacyExample(reference.image)) throw Object.assign(new Error(examplePreviewNotice), { examplePreview: true });
    throw new Error("当前运行方式无法读取素材仓库原图");
  }
  return reference?.image || "";
}

function markNodeAssetIssue(node, message) {
  if (!node || node._assetIssue === message) return;
  node._assetIssue = message;
  console.warn("[参考图] 节点素材问题标记", { nodeId: node.id, message });
  renderNodes();
}
