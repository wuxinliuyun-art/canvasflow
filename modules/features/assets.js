let desktopAssetMigrationTimer = null;
let desktopAssetMigrationPromise = null;
let desktopAssetMigrationQueued = false;

async function externalizeImageField(holder, field, assetField, fallbackName, exportAssetId) {
  const dataUrl = holder?.[field];
  if (holder?.examplePreviews?.[field]) {
    if (isExamplePreview(holder, field)) return false;
    delete holder.examplePreviews[field];
  }
  // Keep vector previews intact through saves and reloads.
  if (field === "image" && holder.mime === "image/svg+xml" && dataUrl?.startsWith("data:image/svg+xml;base64,")) return false;
  // Capture the original PNG prompt before replacing image bytes with a WebP thumbnail.
  if (typeof dataUrl === "string" && dataUrl.startsWith("data:image/")) {
    const prompt = String(readGenerationMetadataFromPng(dataUrl)?.prompt || "").trim();
    if (prompt) holder.generationPrompt = prompt;
  }
  if (!desktop || holder?.[assetField] || typeof dataUrl !== "string" || !dataUrl.startsWith("data:image/")) return false;
  const mime = (dataUrl.match(/^data:([^;]+)/) || [])[1] || holder.mime || "image/png";
  const generated = field === "generatedImage" || field === "result" || holder.aiSourceNodeId || holder.angleSourceNodeId;
  const projectName = generated ? (readGenerationMetadataFromPng(dataUrl)?.["CanvasFlow.Project"] || currentPage()?.name || "项目") : "";
  let assetId = exportAssetId;
  if (!assetId) {
    const stored = await desktop.storeImage(dataUrl, holder.fileName || fallbackName, mime, generated ? "generated" : "originals", projectName);
    assetId = stored.id || stored.Id || "";
  }
  if (!assetId) throw new Error("桌面素材仓库没有返回素材编号");
  holder[assetField] = assetId;
  holder[field] = await dataUrlToThumbnailDataUrl(dataUrl);
  return true;
}

async function migrateNodeAssets(nodes) {
  let changed = false;
  const failures = [];
  await visitImageNodes(nodes, async node => {
    let skipMain = false;
    for (const { holder, field, asset, kind, fallback } of nodeImageFields(node)) {
      // 主图失败时沿用旧行为，跳过该节点的生成图，仍继续处理组图和附件。
      if (skipMain && holder === node) continue;
      try {
        const name = holder.fileName || fallback || (node.id || (field === "image" ? "image" : "generated")) + ".png";
        if (await externalizeImageField(holder, field, asset, name)) changed = true;
      } catch (error) {
        if (holder === node) skipMain = true;
        failures.push({ nodeId: node.id || "unknown", field: kind || "image", message: error.message || String(error) });
      }
    }
  }, nextPaint);
  return { changed, failures };
}

function scheduleDesktopAssetMigration(delay = 80) {
  if (!desktop) return;
  desktopAssetMigrationQueued = true;
  if (desktopAssetMigrationTimer) clearTimeout(desktopAssetMigrationTimer);
  desktopAssetMigrationTimer = window.setTimeout(() => {
    desktopAssetMigrationTimer = null;
    flushDesktopAssetMigration().catch(error => console.error("[素材迁移] 保存失败", error));
  }, delay);
}

async function flushDesktopAssetMigration() {
  if (!desktop) return { changed: false, failures: [] };
  if (desktopAssetMigrationTimer) {
    clearTimeout(desktopAssetMigrationTimer);
    desktopAssetMigrationTimer = null;
  }
  desktopAssetMigrationQueued = true;
  if (desktopAssetMigrationPromise) return desktopAssetMigrationPromise;
  desktopAssetMigrationPromise = (async () => {
    let changed = false;
    const failures = [];
    do {
      desktopAssetMigrationQueued = false;
      const active = await migrateNodeAssets(state.nodes);
      changed = active.changed || changed;
      failures.push(...active.failures);
      saveCurrentPage();
      for (const page of state.pages) {
        if (page.id === state.activePageId) continue;
        const result = await migrateNodeAssets(page.data?.nodes || []);
        changed = result.changed || changed;
        failures.push(...result.failures);
      }
    } while (desktopAssetMigrationQueued);
    if (changed) {
      resetHistory();
      render();
      console.info("[素材迁移] 原图已写入桌面素材仓库，项目状态仅保留缩略图与素材编号");
    }
    persistPages();
    if (failures.length) {
      console.error("[素材迁移] 部分图片保存失败", failures);
      toast(`有 ${failures.length} 张图片未能写入本地素材仓库：可能是图片格式、大小或目录权限问题；请检查图片后重试。`);
    }
    return { changed, failures };
  })().finally(() => { desktopAssetMigrationPromise = null; });
  return desktopAssetMigrationPromise;
}
