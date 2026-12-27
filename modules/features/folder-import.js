let pendingFolderImport = null;

function closeFolderImportDialog(force = false) {
  if (!force && els.folderImportConfirmBtn.disabled) return;
  els.folderImportDialog.classList.add("hidden");
  pendingFolderImport = null;
}

function openFolderImportDialog(entries, folderName = "") {
  const imageEntries = Array.from(entries || []).filter(entry => isSupportedImageFile(entry.file || entry));
  if (!imageEntries.length) {
    toast("文件夹中没有图片文件");
    return;
  }
  pendingFolderImport = { entries: imageEntries, folderName };
  els.folderImportSummary.textContent = uiLanguage === "en"
    ? `${folderName || "Selected folder"} · ${imageEntries.length} images`
    : `${folderName || "所选文件夹"} · ${imageEntries.length} 张图片`;
  const hint = els.folderImportDialog.querySelector(".folder-import-hint");
  if (hint) hint.textContent = "画布只保存缩略图；执行 AI 时读取本地原图。项目使用期间请勿移动或删除原文件夹。";
  els.folderImportDialog.classList.remove("hidden");
  window.setTimeout(() => els.folderImportConfirmBtn.focus(), 0);
}

async function createGroupFromFolderFiles(imageEntries, folderName = "") {
  const preparedImages = [];
  for (let index = 0; index < imageEntries.length; index++) {
    const entry = imageEntries[index];
    const file = entry.file || entry;
    els.folderImportSummary.textContent = uiLanguage === "en"
      ? `Creating thumbnails ${index + 1}/${imageEntries.length}`
      : `正在生成缩略图 ${index + 1}/${imageEntries.length}`;
    const image = desktop ? await fileToThumbnailDataUrl(file) : await fileToDataUrl(file);
    preparedImages.push({
      image,
      assetId: entry.assetId || "",
      fileName: file.name,
      mime: file.type || "image/png",
      name: file.name.replace(/\.[^.]+$/, ""),
    });
    if (index % 2 === 0) await nextPaint();
  }
  const center = visibleWorldCenter();
  const nodeType = "group";
  const node = addNode(nodeType, center.x - NODE_WIDTH / 2, center.y - NODE_HEIGHT / 2, false);
  node.images = preparedImages;
  if (nodeType === "folder") node.folderName = folderName || "图片文件夹";
  commitCanvasEdit();
  toast(nodeType === "folder" ? `已创建文件夹节点，包含 ${node.images.length} 张图片` : `已创建多任务节点，包含 ${node.images.length} 张图片`);
}

async function confirmFolderImport() {
  if (!pendingFolderImport) return;
  const { entries, folderName } = pendingFolderImport;
  els.folderImportConfirmBtn.disabled = true;
  els.folderImportCancelBtn.disabled = true;
  els.folderImportCloseBtn.disabled = true;
  try {
    await createGroupFromFolderFiles(entries, folderName);
    closeFolderImportDialog(true);
  } catch (error) {
    console.error("[文件夹上传] 图片读取失败", error);
    toast(`文件夹上传失败：可能是图片无法读取或权限不足；请重新选择文件夹。${error.message || ""}`);
  } finally {
    els.folderImportConfirmBtn.disabled = false;
    els.folderImportCancelBtn.disabled = false;
    els.folderImportCloseBtn.disabled = false;
  }
}

async function collectFolderImageFiles(directoryHandle) {
  const files = [];
  async function visit(handle, parentPath = "") {
    for await (const entry of handle.values()) {
      const relativePath = parentPath ? `${parentPath}/${entry.name}` : entry.name;
      if (entry.kind === "directory") await visit(entry, relativePath);
      else {
        const file = await entry.getFile();
        if (isSupportedImageFile(file)) files.push({ file, relativePath });
      }
    }
  }
  await visit(directoryHandle);
  return files;
}

function bindFolderImport() {
  if (window.chrome?.webview) {
    window.chrome.webview.addEventListener("message", async event => {
      const message = event.data || {};
      if (message.type === "desktop:paste") {
        const active = document.activeElement;
        const isTextField = active?.matches?.("textarea,input");
        if (message.kind === "text" && isTextField) {
          const value = String(message.text || "");
          const start = active.selectionStart ?? active.value.length;
          const end = active.selectionEnd ?? start;
          active.setRangeText(value, start, end, "end");
          active.dispatchEvent(new Event("input", { bubbles: true }));
        } else if (message.kind === "image" && String(message.dataUrl || "").startsWith("data:image/")) {
          const blob = await (await fetch(message.dataUrl)).blob();
          const file = new File([blob], `clipboard_${timestamp()}.png`, { type: message.mime || "image/png" });
          if (active === els.composerText) await createFromImageFile(file);
          else await addImageNodeFromDataUrl(message.dataUrl, message.name || `clipboard_${timestamp()}.png`, message.mime || "image/png", "已从剪贴板创建图片节点");
        } else if (message.kind === "text" && String(message.text || "").trim()) {
          const anchor = currentPasteAnchor();
          const node = addNode("text", anchor.x, anchor.y, false);
          node.text = String(message.text);
          commitCanvasEdit();
          toast("已从剪贴板创建文字节点");
        }
      } else if (message.type === "image-folder-selected") {
        try {
          const directoryHandle = event.additionalObjects?.[0];
          if (!directoryHandle) throw new Error("没有取得文件夹读取权限");
          const imageFiles = await collectFolderImageFiles(directoryHandle);
          const assetsByPath = new Map((message.assets || []).map(asset => [String(asset.relativePath || "").replace(/\\/g, "/").toLowerCase(), asset]));
          for (const entry of imageFiles) {
            const asset = assetsByPath.get(String(entry.relativePath || "").replace(/\\/g, "/").toLowerCase());
            if (asset) entry.assetId = asset.assetId || "";
          }
          openFolderImportDialog(imageFiles, message.folderName || directoryHandle.name || "");
        } catch (error) {
          console.error("[文件夹上传] 无法读取所选文件夹", error);
          toast(`无法读取所选文件夹：可能是权限已失效；请重新选择。${error.message || ""}`);
        }
      } else if (message.type === "image-folder-error") {
        toast(`无法选择文件夹：${message.error || "系统文件夹选择器发生错误"}；请重新尝试。`);
      } else if (message.type === "screenshot:enqueue") {
        try { await enqueueScreenshotTasks(message); }
        catch (error) { notifyScreenshotRequestFailure(message, error.message || "截图任务发送失败"); }
      }
    });
  }

  bindDismissibleDialog(els.folderImportDialog, closeFolderImportDialog, [els.folderImportCloseBtn, els.folderImportCancelBtn], { backdrop: true });
  els.folderImportConfirmBtn.onclick = confirmFolderImport;

  els.composerFolderInput.onchange = () => {
    const files = Array.from(els.composerFolderInput.files || []);
    if (files.length) {
      const relativePath = files[0].webkitRelativePath || "";
      openFolderImportDialog(files.map(file => ({ file, relativePath: file.webkitRelativePath || file.name })), relativePath.split("/")[0]);
    }
    els.composerFolderInput.value = "";
  };
}
