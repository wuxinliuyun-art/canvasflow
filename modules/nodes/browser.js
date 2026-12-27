registerNodeTypes({
  "browser-image": {
    async execute(node, run) {
      node.generatedImage = null; await generateBrowserImage(node.id); return !run.stopped && !!node.generatedImage;
    },
    restore(node) {
      normalizeBrowserNode(node);
      node.generating = false;
      node._browserStatus = "";
      node._browserTaskId = null;
    },
    input(node, role, ev) {
      if (role === "browser-prompt") node.prompt = ev.target.value;
      else if (role === "browser-origin") node._browserOrigin = ev.target.value;
      else return;
      markDirty();
    },
    change(node, role, ev) {
      if (role === "browser-new-conversation") { node._browserNewConversation = ev.target.checked; pushHistory(); }
      if (role === "browser-site") { node._browserSite = ev.target.value; commitCanvasEdit(); }
    },
    title: "浏览器生图", height: BROWSER_NODE_HEIGHT, help: true,
    create: () => ({ _browserSite: BROWSER_SITES[0].id, _browserOrigin: "" }),
    render: node => browserNodeBody(node),
    actions: {
      "browser-generate": node => generateBrowserImage(node.id),
      "browser-cancel": node => cancelBrowserGeneration(node),
      "browser-clear": node => {
        node.generatedImage = null;
        delete node.generatedAssetId;
        commitCanvasEdit();
      },
    },
  },
  "local-sd": {
    async execute(node, run) {
      await window.LocalSD?.generate?.(node.id); return !run.stopped && !node._sdError;
    },
    restore(node) {
      window.LocalSD?.normalizeNode(node);
      node.generating = false;
      node._sdTaskId = "";
      node._sdStatus = "";
      node._sdError = ""; // 上次运行的报错不跨会话残留
    },
    input: (node, role, ev) => window.LocalSD?.handleInput(node, role, ev.target),
    change: (node, role, ev) => window.LocalSD?.handleChange(node, role, ev.target),
    click: (node, role) => window.LocalSD?.handleClick(node, role),
    title: "本地 SD", height: 430, help: true,
    create: () => ({ _sdWorkflowId: "", _sdNegative: "", _sdSeed: Math.floor(Math.random() * 2147483647), _sdDenoise: 0.7,
      _sdDuration: 5, _sdResolution: "1K", _sdRatio: "1:1", _sdMaskData: "" }),
    render: node => window.LocalSD?.nodeBody(node) || `<div class="local-sd-empty">本地 SD 模块正在载入…</div>`,
  }
});

function normalizeBrowserNode(node) {
  if (!BROWSER_SITES.some(site => site.id === node._browserSite) && node._browserSite !== "custom") node._browserSite = BROWSER_SITES[0].id;
  node._browserOrigin = String(node._browserOrigin || "").trim();
  node._browserNewConversation = node._browserNewConversation === true;
  node._browserError = String(node._browserError || "");
  node._browserStatus = String(node._browserStatus || "");
  return node;
}

// 自定义站点输入 → 规整 origin(https://host);内置站点直接返回 id,由本地服务映射到允许的 origin
function browserNodeSiteTarget(node) {
  if (node._browserSite !== "custom") return node._browserSite;
  const raw = String(node._browserOrigin || "").trim();
  if (!raw) return "";
  try {
    const parsed = new URL(raw.includes("://") ? raw : `https://${raw}`);
    return `${parsed.protocol}//${parsed.host}`.toLowerCase();
  } catch {
    return "";
  }
}

// 浏览器生图:建任务 → 扩展内容脚本在站点页面模拟人工操作 → 轮询取结果。
// 首图进节点预览,多余图片各自生成图片节点(与 AI 节点多图语义一致)。
async function generateBrowserImage(nodeId) {
  const node = findNode(nodeId);
  if (!node || node.type !== "browser-image" || node.disabled || node.generating) return;
  if (state.settings.browserExtensionEnabled === false) {
    node._browserError = "浏览器插件功能已关闭，请先在设置 → 拓展中启用";
    render();
    return;
  }
  normalizeBrowserNode(node);
  const siteTarget = browserNodeSiteTarget(node);
  if (!siteTarget) {
    node._browserError = "请填写自定义站点网址（含域名）";
    render();
    return;
  }
  const collected = collectUpstreamForAI(node.id, buildIncomingIndex());
  const upstreamText = collected.texts.join("，").trim();
  const prompt = String(node.prompt || "").trim() || upstreamText;
  const images = [];
  for (const ref of [...(collected.branches || []).flatMap(branch => branch.images || []), ...(collected.groupImages || [])].filter((ref, index, refs) => refs.findIndex(other => (other.assetId || other.image || other._nodeId) === (ref.assetId || ref.image || ref._nodeId)) === index).slice(0, 4)) {
      // 自动抠图必须使用素材仓库原图；原图缺失时明确阻止执行，不能静默用 420px 画布缩略图生成低分辨率结果。
      const url = await materializeReferenceImage(ref, { requireOriginal: isAutoMattingTool(node) });
    if (typeof url === "string" && url.startsWith("data:image/")) images.push(url);
  }
  if (!prompt && !images.length) {
    node._browserError = "需要提示词，或连接上游文字/图片节点";
    render();
    return;
  }
  node.generating = true;
  node._browserError = "";
  node._browserStatus = "正在创建任务";
  const queueTask = { id: `q${aiTaskQueue.nextId++}`, kind: "browser", nodeId: node.id, pageId: state.activePageId, label: "浏览器生图", model: node._browserSite, resolution: "串行", size: node._browserNewConversation ? "新对话" : "继续对话", projectName: currentPage()?.name || "", prompt, thumbnail: images[0] || "", status: "waiting", progress: 0 };
  aiTaskQueue.items.push(queueTask);
  renderTaskQueue();
  const requestId = `breq-${++chatRequestSeq}`;
  node._browserRequestId = requestId;
  render();
  try {
    const resp = await apiFetch("/api/browser-task", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ site: siteTarget, pageUrl: node._browserSite === "custom" ? node._browserOrigin : "", newConversation: node._browserNewConversation, prompt, images, nodeId: node.id }),
    });
    const data = await resp.json();
    if (!resp.ok || data.error) throw new Error((typeof data.error === "string" ? data.error : data.error?.message) || `创建任务失败（HTTP ${resp.status}）`);
    const taskId = String(data.taskId || "");
    node._browserTaskId = taskId;
    queueTask.browserTaskId = taskId;
    node._browserStatus = "等待浏览器插件领取";
    renderNodes();
    const startedAt = Date.now();
    for (;;) {
      await new Promise(resolve => setTimeout(resolve, BROWSER_TASK_POLL_MS));
      if (node._browserRequestId !== requestId || node._browserTaskId !== taskId) { queueTask.status = "cancelled"; renderTaskQueue(); return; } // 已取消/节点已删除
      let status;
      try {
        const statusResp = await apiFetch(`/api/browser-task/status/${encodeURIComponent(taskId)}`);
        status = await statusResp.json();
      } catch (error) {
        if (Date.now() - startedAt > BROWSER_TASK_TIMEOUT_MS) throw new Error("查询任务状态失败");
        continue;
      }
      queueTask.status = status.status === "running" ? "generating" : "waiting";
      queueTask.progress = status.status === "running" ? 30 : 0;
      if (status.status === "running" && !queueTask.startedAt) queueTask.startedAt = Date.now();
      renderTaskQueue();
      if (status.status === "completed") {
        const urls = Array.isArray(status.images) ? status.images.filter(url => typeof url === "string") : [];
        if (!urls.length) throw new Error(status.text ? "站点只返回了文字，没有生成图片" : "站点未返回图片");
        queueTask.status = "done"; queueTask.progress = 100; queueTask.thumbnail = urls[0]; renderTaskQueue();
        node.generatedImage = urls[0];
        urls.slice(1).forEach((url, index) => {
          const imageNode = addNode("image", node.x + node.w + 40, node.y + index * IMAGE_NODE_VERTICAL_STEP, false);
          imageNode.image = url;
          imageNode.fileName = `browser-result-${index + 2}.png`;
          imageNode.mime = "image/png";
        });
        node.generating = false;
        node._browserStatus = "";
        node._browserError = "";
        commitCanvasEdit();
        toast(urls.length > 1 ? `浏览器生成完成，共 ${urls.length} 张` : "浏览器生成完成");
        return;
      }
      if (status.status === "failed") throw new Error(status.error || "浏览器生成失败");
      if (status.status === "expired") throw new Error("浏览器任务已过期或服务已重启，请重新生成");
      if (queueTask.startedAt && Date.now() - queueTask.startedAt > BROWSER_TASK_TIMEOUT_MS) throw new Error("浏览器插件超时未响应（确认已在目标站点页面安装并启用 CanvasFlow 插件）");
      node._browserStatus = status.status === "running" ? "浏览器页面执行中…" : "等待浏览器插件领取";
      renderNodes();
    }
  } catch (error) {
    if (node._browserRequestId !== requestId) return;
    node.generating = false;
    queueTask.status = "failed"; queueTask.error = error.message || "浏览器生成失败"; renderTaskQueue();
    node._browserError = error.message || "浏览器生成失败";
    render();
  } finally {
    if (node._browserRequestId === requestId) delete node._browserRequestId;
  }
}

function browserNodeBody(node) {
  normalizeBrowserNode(node);
  const isCustom = node._browserSite === "custom";
  const sites = BROWSER_SITES.map(site => `<option value="${escapeHtml(site.id)}" ${node._browserSite === site.id ? "selected" : ""}>${escapeHtml(site.label)}</option>`).join("")
    + `<option value="custom" ${isCustom ? "selected" : ""}>自定义站点…</option>`;
  const status = node.generating
    ? `<div class="browser-node-status is-busy">${escapeHtml(node._browserStatus || "执行中…")}<button class="browser-node-cancel" data-role="browser-cancel" type="button" title="取消等待" aria-label="取消等待">取消</button></div>`
    : node._browserError
      ? `<div class="browser-node-status is-error">${escapeHtml(node._browserError)}</div>`
      : "";
  const preview = node.generatedImage
    ? `<div class="image-preview" title="双击放大预览"><img src="${node.generatedImage}" alt="" draggable="false"></div>`
    : `<div class="browser-node-empty">未生成——连接上游文字/图片，或直接在上方输入提示词</div>`;
  return `<div class="ai-node-settings"><label class="ai-model-field">站点<select data-role="browser-site" ${node.generating ? "disabled" : ""}>${sites}</select></label><label class="${isCustom ? "" : "hidden"}">站点网址<input type="text" data-role="browser-origin" placeholder="https://站点域名" value="${escapeHtml(node._browserOrigin)}" ${node.generating ? "disabled" : ""}></label></div>`
    + `<textarea data-role="browser-prompt" rows="2" placeholder="提示词" ${node.generating ? "disabled" : ""}>${escapeHtml(node.prompt || "")}</textarea>`
    + `<label class="browser-new-conversation"><input type="checkbox" data-role="browser-new-conversation" ${node._browserNewConversation ? "checked" : ""} ${node.generating ? "disabled" : ""}>每次创建新对话</label>`
    + status
    + `<div class="image-actions browser-node-actions">${node.generating ? "" : `<button type="button" data-role="browser-generate" class="ai-generate-btn">生成</button>${node.generatedImage ? `<button type="button" data-role="browser-clear">清除结果</button>` : ""}`}</div>`
    + preview;
}

// 文字节点正文底部的提示词操作行：未优化过 → 打开优化对话框；已应用过优化 → 一键还原原文。

function cancelBrowserGeneration(node) {
  if (!node.generating) return;
  if (node._browserTaskId) apiFetch("/api/browser-task/cancel", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ taskId: node._browserTaskId }) }).catch(() => {});
  for (const task of aiTaskQueue.items) if (task.kind === "browser" && task.nodeId === node.id && !queueTaskIsSettled(task)) task.status = "cancelled";
  renderTaskQueue();
  node.generating = false;
  node._browserTaskId = null;
  node._browserStatus = "";
  node._browserError = "已取消等待（站点页面可能仍在生成）";
  render();
}
