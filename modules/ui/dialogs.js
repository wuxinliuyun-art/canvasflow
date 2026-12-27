async function askBatchMattingMask(count) {
  return showCanvasDialog({
    title: "批量自动抠图",
    message: `检测到多任务中的 ${count} 张图片。是否先绘制排除蒙版？涂抹区域会从抠图结果中移除。`,
    confirmText: "绘制排除蒙版",
    cancelText: "直接抠图",
  });
}

function showQueuedTaskDetail(taskId) {
  const task = aiTaskQueue.items.find(item => item.id === taskId);
  if (!task) return;
  const images = queuedTaskSendImages(task);
  const promptText = String(task.prompt || "");
  const notSentYet = queueTaskIsUnsent(task);
  const thumbs = images.map((ref, index) => {
    const src = ref?.image || "";
    const caption = `第${index + 1}张${ref?.fileName ? ` · ${ref.fileName}` : ""}${ref?.hasColorArrowNotes ? " · 带标注" : ""}`;
    return `<figure${src ? ` data-detail-image="${index}"` : ""}><div class="task-detail-thumb-box">${src ? `<img src="${escapeHtml(src)}" alt="${escapeHtml(ref?.fileName || "")}" loading="lazy" draggable="false">` : `<div class="task-detail-thumb-empty">素材待读取</div>`}</div><figcaption>${escapeHtml(caption)}</figcaption></figure>`;
  }).join("");
  const overlay = mountCanvasDialog(`<section class="canvas-confirm-panel task-detail-panel" role="dialog" aria-modal="true" aria-label="任务发送详情">
    <h3>任务详情 · ${escapeHtml(task.label)}</h3>
    <p>${escapeHtml(queueTaskStatusText(task))} · ${escapeHtml(task.model || "")} · ${escapeHtml(task.resolution || "")} · ${escapeHtml(task.size || "")} · ${notSentYet ? "以下为将发送内容" : "以下为实际发送内容"}</p>
    <div class="task-detail-block">
      <div class="task-detail-block-head"><span>发送文字</span><button type="button" data-detail-copy${promptText ? "" : " disabled"}>复制文字</button></div>
      <div class="task-detail-prompt">${promptText ? escapeHtml(promptText) : ""}</div>
    </div>
    <div class="task-detail-block">
      <div class="task-detail-block-head"><span>参考图 ${images.length} 张（按发送顺序）</span></div>
      <div class="screenshot-batch-thumbs task-detail-thumbs">${thumbs || ""}</div>
      ${images.length ? "" : `<div class="task-detail-empty">无参考图</div>`}
    </div>
    <div class="canvas-confirm-actions"><button type="button" data-detail-close>关闭</button></div>
  </section>`, { cancel: true, escape: true });
  overlay.querySelector("[data-detail-copy]").onclick = async () => {
    toast(await copyTextValue(promptText) ? "已复制发送文字" : "复制失败");
  };

  overlay.querySelectorAll("[data-detail-image]").forEach(figure => {
    figure.addEventListener("click", () => {
      const srcs = images.map(ref => ref?.image).filter(Boolean);
      const clicked = images[Number(figure.dataset.detailImage)]?.image || "";
      const at = Math.max(0, srcs.indexOf(clicked));
      showLightbox([...srcs.slice(at), ...srcs.slice(0, at)]);
    });
  });
}

function showTemporaryDialog(dialog, onClose) {
  dialog.addEventListener("close", () => { dialog.remove(); onClose?.(); }, { once: true });
  if (!dialog.isConnected) document.body.append(dialog);
  try { dialog.showModal(); }
  catch (error) { dialog.remove(); throw error; }
}

function mountCanvasDialog(html, { cancel = false, escape = false, resolve } = {}) {
  const overlay = document.createElement("div");
  overlay.className = "canvas-confirm-backdrop";
  overlay.innerHTML = html;
  const finish = value => {
    if (!overlay.isConnected) return;
    if (escape) document.removeEventListener("keydown", onKey);
    overlay.remove();
    resolve?.(value);
  };
  const onKey = event => { if (event.key === "Escape") finish(false); };
  if (escape) document.addEventListener("keydown", onKey);
  if (cancel) overlay.onmousedown = event => { if (event.target === overlay) finish(false); };
  overlay.querySelector("[data-dialog-confirm]")?.addEventListener("click", () => finish(true));
  overlay.querySelector("[data-dialog-cancel], [data-detail-close]")?.addEventListener("click", () => finish(false));
  document.body.appendChild(overlay);
  return overlay;
}

function showCanvasDialog({ title, message, content = "", confirmText = "确定", cancelText = "" }) {
  return new Promise(resolve => mountCanvasDialog(`<section class="canvas-confirm-panel" role="dialog" aria-modal="true"><h3>${escapeHtml(title)}</h3><p>${escapeHtml(message)}</p>${content}<div class="canvas-confirm-actions">${cancelText ? `<button data-dialog-cancel>${escapeHtml(cancelText)}</button>` : ""}<button class="primary" data-dialog-confirm>${escapeHtml(confirmText)}</button></div></section>`,
    { cancel: Boolean(cancelText), resolve }));
}

function showAppAlert(message) { return showCanvasDialog({ title: "无法发送任务", message, confirmText: "知道了" }); }

function bindDismissibleDialog(dialog, close, buttons, { escape = true, backdrop = false } = {}) {
  for (const button of buttons) button.onclick = () => close();
  if (backdrop) dialog.onclick = event => { if (event.target === dialog) close(); };
  if (escape) document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !dialog.classList.contains("hidden")) close();
  });
}
