registerNodeTypes({
  "chat": {
    async execute(node, run) {
      await sendChatNodeMessage(node.id); return !run.stopped && !node._chatError;
    },
    restore(node) {
      normalizeChatNode(node);
      node._chatBusy = false;
      delete node._chatAbort;
      delete node._chatCancelled;
    },
    click: (node, role, action) => handleChatNodeAction(node, role, action),
    input(node, role, ev) {
      if (role !== "chat-text") return;
      node.chatDraft = ev.target.value;
      saveActiveChatSession(node, true);
      markDirty();
    },
    change(node, role, ev) {
      if (role === "chat-model") return changeChatNodeModel(node, ev.target.value);
    },
    title: "AI对话", height: CHAT_NODE_HEIGHT, width: CHAT_NODE_WIDTH,
    create: () => ({ _chatModel: (String(state.settings.chatDefaultModel || "") || chatDefaultModelForSite() || window.CANVASFLOW_CHAT_CATALOG?.defaultModel || ""),
      chatMessages: [], chatText: "", chatDraft: "", chatAttachments: [], chatSessions: [],
      activeChatSessionId: "" }),
    render: node => chatNodeBody(node),
  }
});

function createChatSession(node, overrides = {}) {
  const now = Date.now();
  const session = { id: uid("chat-session"), title: "新对话", closed: false, model: node?._chatModel || chatCatalogModels()[0]?.id || "", messages: [], text: "", draft: "", attachments: [], createdAt: now, updatedAt: now, ...overrides };
  session.title = String(session.title || "新对话").trim() || "新对话";
  return session;
}

function chatSessionTitleFromMessages(messages) {
  const first = (messages || []).find(message => message?.role === "user" && String(message.content || "").trim());
  if (!first) return "";
  const text = String(first.content).replace(/\s+/g, " ").trim();
  return text.length > 18 ? `${text.slice(0, 18)}…` : text;
}

function normalizeChatSession(session, node) {
  const now = Date.now();
  const fallbackId = session?.id || uid("chat-session");
  const fallbackModel = node?._chatModel || chatCatalogModels()[0]?.id || "";
  const messages = Array.isArray(session?.messages) ? session.messages : [];
  return { ...session, id: String(fallbackId), title: String(session?.title || "新对话").trim() || "新对话", closed: session?.closed === true, model: String(session?.model || fallbackModel), messages: messages.filter(item => item && (item.role === "user" || item.role === "assistant") && typeof item.content === "string" && item.content.trim()).slice(-CHAT_HISTORY_LIMIT), text: String(session?.text || ""), draft: String(session?.draft || ""), attachments: Array.isArray(session?.attachments) ? session.attachments : [], createdAt: Number(session?.createdAt) || now, updatedAt: Number(session?.updatedAt) || now };
}

function activeChatSession(node) {
  return node?.chatSessions?.find(session => session.id === node.activeChatSessionId) || null;
}

function allChatAttachments(node) {
  const attachments = [...(node?.chatAttachments || [])];
  for (const session of node?.chatSessions || []) attachments.push(...(session.attachments || []));
  return attachments.filter((item, index, items) => item && items.indexOf(item) === index);
}

function saveActiveChatSession(node, touch = false) {
  const session = activeChatSession(node);
  if (!session) return null;
  session.model = node._chatModel || "";
  session.messages = node.chatMessages || [];
  session.text = node.chatText || "";
  session.draft = node.chatDraft || "";
  session.attachments = node.chatAttachments || [];
  if (touch) session.updatedAt = Date.now();
  return session;
}

function loadChatSession(node, sessionId) {
  const session = node.chatSessions?.find(item => item.id === sessionId);
  if (!session) return false;
  node.activeChatSessionId = session.id;
  session.closed = false;
  node._chatModel = session.model || chatCatalogModels()[0]?.id || "";
  node.chatMessages = session.messages;
  node.chatText = session.text;
  node.chatDraft = session.draft;
  node.chatAttachments = session.attachments;
  node._chatError = "";
  return true;
}

function ensureChatSessions(node) {
  if (!Array.isArray(node.chatSessions) || !node.chatSessions.length) {
    const migrated = createChatSession(node, { title: chatSessionTitleFromMessages(node.chatMessages) || "对话 1", model: node._chatModel, messages: Array.isArray(node.chatMessages) ? node.chatMessages : [], text: node.chatText || "", draft: node.chatDraft || "", attachments: Array.isArray(node.chatAttachments) ? node.chatAttachments : [] });
    node.chatSessions = [migrated];
    node.activeChatSessionId = migrated.id;
  } else {
    saveActiveChatSession(node);
    node.chatSessions = node.chatSessions.map(session => normalizeChatSession(session, node));
    if (!node.chatSessions.some(session => session.id === node.activeChatSessionId)) node.activeChatSessionId = node.chatSessions.find(session => !session.closed)?.id || node.chatSessions[0].id;
    loadChatSession(node, node.activeChatSessionId);
  }
}

function normalizeChatNode(node) {
  // 尺寸不强制:节点支持拖拽缩放(与文字节点一致),只钳制最小值;新建默认 380×380
  node.w = Math.max(280, Number(node.w) || CHAT_NODE_WIDTH);
  node.h = Math.max(220, Number(node.h) || CHAT_NODE_HEIGHT);
  ensureChatSessions(node);
  const messages = Array.isArray(node.chatMessages) ? node.chatMessages : [];
  node.chatMessages = messages
    .filter(item => item && (item.role === "user" || item.role === "assistant") && typeof item.content === "string" && item.content.trim())
    .slice(-CHAT_HISTORY_LIMIT);
  // 回退以"当前可见集合"为准：key 被清、模型被勾选关闭、自定义站点被删，节点都自动切回;
  // 回退目标优先用设置里的「默认模型」,不可见才落到第一个可用模型
  if (!chatCatalogModels().some(model => model.id === node._chatModel)) {
    const preferred = String(state.settings.chatDefaultModel || "");
    const visible = chatCatalogModels();
    node._chatModel = (preferred && visible.some(model => model.id === preferred) ? preferred : visible[0]?.id) || "";
  }
  node.chatAttachments = (Array.isArray(node.chatAttachments) ? node.chatAttachments : [])
    .filter(item => item && (typeof item.image === "string" || typeof item.assetId === "string"))
    .map(item => ({
      id: String(item.id || uid("chat-image")),
      image: String(item.image || ""),
      assetId: String(item.assetId || ""),
      fileName: String(item.fileName || "对话附件.png"),
      mime: String(item.mime || "image/png"),
    }))
    .filter(item => item.image || item.assetId)
    .slice(0, CHAT_MAX_REFERENCE_IMAGES);
  // 内测旧字段 chatResult 平滑迁移为 chatText
  if (node.chatText === undefined && node.chatResult !== undefined) node.chatText = node.chatResult;
  delete node.chatResult;
  // chatText 仅保留旧版兼容与最新输出；新消息草稿使用 chatDraft。
  node.chatText = String(node.chatText || "");
  if (node.chatDraft === undefined) {
    const legacy = findChatResultDivider(node.chatText);
    const hasLegacyDivider = node.chatText.split(/\r?\n/).some(line => CHAT_RESULT_DIVIDER_LINE_RE.test(line));
    node.chatDraft = hasLegacyDivider || !node.chatMessages.length ? legacy.prompt.trim() : "";
  }
  node.chatDraft = String(node.chatDraft || "");
  node._chatError = String(node._chatError || "");
  saveActiveChatSession(node);
  // 注意:这里不重置 _chatBusy/_chatAbort——模板每次渲染都会走本函数,
  // 运行时状态只能由存档加载路径清掉(见 loadProject 的 walkNodes)
  return node;
}

// 上游 content 可能是字符串，也可能是多模态内容数组（[{type:"text",...},...]），统一取文字
function chatContentToText(content) {
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    return content.map(part => (part && typeof part === "object" && typeof part.text === "string" ? part.text : "")).join("").trim();
  }
  return "";
}

// ---------- 提示词优化（文字节点 → 对话接口） ----------
// 优化规则与消息构造独立成纯函数，便于在不依赖 DOM 的测试中验证。

function findChatResultDivider(text) {
  const raw = String(text || "").replace(/\r\n?/g, "\n");
  const lines = raw.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (CHAT_RESULT_DIVIDER_LINE_RE.test(lines[i])) return { prompt: lines.slice(0, i).join("\n"), result: lines.slice(i + 1).join("\n") };
  }
  return { prompt: raw, result: "" };
}

// 对话节点的结果 = 最后一条结果分隔线之后的文字(即最新回复);没有分隔线时整段框内文字都是结果(首次生成前/手改后)
function chatResultPortion(text) {
  const raw = String(text || "").replace(/\r\n?/g, "\n");
  const lines = raw.split("\n");
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    if (CHAT_RESULT_DIVIDER_LINE_RE.test(lines[i])) start = i + 1;
  }
  return (start < 0 ? raw : lines.slice(start).join("\n")).trim();
}

// 下游与截图收集读取对话节点输出的统一入口:生成期间读最近一条回复(框内是提问草稿),其余时候读最新结果
function chatNodeOutputText(node) {
  const latestReply = String([...(node.chatMessages || [])].reverse().find(message => message.role === "assistant")?.content || "");
  return latestReply || chatResultPortion(node.chatText);
}

// 解析 a. b. c. 序号回复:返回序号后的内容数组;无序号行并入上一条(多行提示词),序号条目不足 2 条视为普通回复(返回 null)
function parseNumberedChatItems(text) {
  const items = [];
  for (const rawLine of String(text || "").split(/\r?\n/)) {
    const line = rawLine.replace(/[*`_#>]/g, "").trim();
    if (!line) continue;
    const matched = line.match(/^([a-zA-Z])\s*[.、．)）:：]\s*(.+)$/);
    if (matched) items.push(matched[2].trim());
    else if (items.length) items[items.length - 1] += `\n${line}`;
  }
  return items.length >= 2 ? items : null;
}

// 把拆分出的提示词在对话节点右侧排成一列文字节点(与图片结果落位同风格);不负责 pushHistory,由调用方一次性提交
function createChatPromptTextNodes(chatNode, items) {
  const baseX = chatNode.x + chatNode.w + 40;
  items.forEach((text, index) => {
    const textNode = addNode("text", baseX, chatNode.y + index * (NODE_HEIGHT + 40), false);
    textNode.text = text;
  });
  render();
}

let chatRequestSeq = 0;
// AI 对话节点:消息记录与输入草稿分离；历史由 CanvasFlow 随请求重发，API 本身不保存会话。
// 「批量」只追加序号输出指令；编号回复由用户在消息操作中明确拆成文字节点，不自动创建节点。
// 下游始终消费最新 assistant 回复，不读取输入框草稿。
async function sendChatNodeMessage(nodeId, options = {}) {
  const node = findNode(nodeId);
  if (!node || node.type !== "chat" || node.disabled || node._chatBusy) return;
  normalizeChatNode(node);
  const entry = chatModelEntry(node._chatModel);
  if (!entry) {
    node._chatError = chatCatalogModels().length ? "对话模型不可用，请重新选择模型" : "请先在设置 → API 中填写对应站点的 API Key";
    syncChatNodeBody(node);
    return;
  }
  const retryAssistantIndex = Number.isInteger(options.retryAssistantIndex) ? options.retryAssistantIndex : -1;
  const retryUser = retryAssistantIndex > 0 && node.chatMessages[retryAssistantIndex]?.role === "assistant"
    ? node.chatMessages[retryAssistantIndex - 1]
    : null;
  const typed = retryUser?.role === "user" ? String(retryUser.content || "").trim() : node.chatDraft.trim();
  const collected = collectUpstreamForAI(node.id, buildIncomingIndex());
  const upstreamText = collected.texts.join("，").trim();
  const userText = retryUser ? typed : [upstreamText, typed].filter(Boolean).join("\n\n");
  const attachedImages = node.chatAttachments.map(item => ({
    image: item.image,
    assetId: item.assetId,
    fileName: item.fileName,
    mime: item.mime,
  }));
  const imageRefs = (retryUser ? [] : [...attachedImages, ...collected.images])
    .filter((ref, index, refs) => refs.findIndex(other => (other.assetId || other.image) === (ref.assetId || ref.image)) === index)
    .slice(0, CHAT_MAX_REFERENCE_IMAGES);
  if (!userText && !imageRefs.length) {
    node._chatError = "需要输入内容，或添加/连接图片";
    syncChatNodeBody(node);
    return;
  }
  const requestText = userText || translateUiString("请分析这些图片");
  let imageDataUrls = [];
  if (imageRefs.length) {
    try {
      imageDataUrls = (await Promise.all(imageRefs.map(ref => materializeReferenceImage(ref)))).filter(url => typeof url === "string" && url);
    } catch (error) {
      node._chatError = `图片读取失败：${error.message || "请重新添加图片"}`;
      syncChatNodeBody(node);
      return;
    }
  }
  const historyMessages = retryUser ? node.chatMessages.slice(0, retryAssistantIndex - 1) : node.chatMessages;
  const history = historyMessages.map(message => ({ role: message.role, content: message.content }));
  const userContent = imageDataUrls.length
    ? [{ type: "text", text: requestText }, ...imageDataUrls.map(url => ({ type: "image_url", image_url: { url } }))]
    : requestText;
  const payload = { apiType: entry.apiType, model: entry.model || node._chatModel, stream: false, messages: [...history, { role: "user", content: userContent }] };
  authorizeChat(payload, entry);

  node._chatBusy = true;
  node._chatError = "";
  node._chatCancelled = false;
  // 回车发送时输入框仍持有焦点,置 disabled 会丢焦点;完成后若之前在输入就还给它,方便连续追问
  node._chatRefocus = document.activeElement?.matches?.(`.node[data-id="${node.id}"] textarea[data-role="chat-text"], .chat-workspace-backdrop[data-node-id="${node.id}"] textarea[data-role="chat-text"]`) || false;
  const controller = new AbortController();
  node._chatAbort = controller;
  const requestId = ++chatRequestSeq;
  node._chatRequestId = requestId;
  syncChatNodeBody(node);
  try {
    const resp = await postChatCompletion(payload, controller.signal);
    // 停止后迟到的结果直接丢弃(桌面桥无法中断进行中的请求)
    if (node._chatRequestId !== requestId || node._chatCancelled) return;
    const reply = await readChatCompletion(resp, entry);
    if (node._chatRequestId !== requestId || node._chatCancelled) return;
    if (retryUser) {
      node.chatMessages[retryAssistantIndex] = { role: "assistant", content: reply };
    } else {
      // 消息历史存 420px WebP 缩略图供回看,原图只在本次请求里发送;单张缩略失败不阻塞落消息
      const messageThumbs = [];
      for (const url of imageDataUrls) {
        try { messageThumbs.push(await dataUrlToThumbnailDataUrl(url)); } catch (error) { /* 忽略该张 */ }
      }
      node.chatMessages.push({ role: "user", content: requestText, imageCount: imageDataUrls.length, images: messageThumbs });
      node.chatMessages.push({ role: "assistant", content: reply });
      node.chatDraft = "";
      node.chatAttachments = [];
    }
    if (node.chatMessages.length > CHAT_HISTORY_LIMIT) node.chatMessages = node.chatMessages.slice(-CHAT_HISTORY_LIMIT);
    // 关键词区原样保留,结果区整体替换为最新回复(不累加);下游/截图收集只取最后一条分隔线之后的结果
    node.chatText = typed ? `${typed}\n\n${CHAT_RESULT_DIVIDER}\n\n${reply}` : reply;
    node._chatError = "";
    const session = saveActiveChatSession(node, true);
    if (session && (/^对话\s+\d+$/.test(session.title) || session.title === "新对话")) session.title = chatSessionTitleFromMessages(node.chatMessages) || session.title;
    pushHistory();
  } catch (error) {
    if (node._chatRequestId !== requestId) return;
    if (node._chatCancelled || error.name === "AbortError") node._chatError = "已停止生成";
    else node._chatError = error.message || "对话请求失败";
  } finally {
    if (node._chatRequestId === requestId) {
      node._chatBusy = false;
      delete node._chatAbort;
      delete node._chatCancelled;
      syncChatNodeBody(node);
      const messageList = els.nodes.querySelector(`.node[data-id="${node.id}"] .chat-messages`);
      if (messageList) messageList.scrollTop = messageList.scrollHeight;
      if (node._chatRefocus) {
        const textarea = expandedChatNodeId === node.id
          ? document.querySelector(`.chat-workspace-backdrop[data-node-id="${node.id}"] textarea[data-role="chat-text"]`)
          : els.nodes.querySelector(`.node[data-id="${node.id}"] textarea[data-role="chat-text"]`);
        if (textarea) {
          textarea.focus();
          textarea.setSelectionRange(textarea.value.length, textarea.value.length);
        }
      }
      delete node._chatRefocus;
      markDirty();
    }
  }
}

// 就地刷新对话节点正文(不整节点重建);仅在对话自身状态变化时调用
function syncChatNodeBody(node) {
  const nodeEl = els.nodes.querySelector(`.node[data-id="${node.id}"]`);
  const body = nodeEl?.querySelector(".node-body");
  if (!nodeEl || !body) return;
  body.innerHTML = chatNodeBody(node);
  const messages = nodeEl.querySelector(".chat-messages");
  if (messages) messages.scrollTop = messages.scrollHeight;
  renderChatWorkspace();
}

let expandedChatNodeId = "";

// 对话节点标签文案:优先用当前会话名,否则按项目内序号命名
function chatNodeTabLabel(node) {
  const session = (node.chatSessions || []).find(item => item.id === node.activeChatSessionId);
  const index = state.nodes.filter(item => item.type === "chat").indexOf(node) + 1;
  return String(session?.title || `AI 对话 ${index}`).trim() || "AI 对话";
}

// 工作区顶部浏览器式标签条:每标签 = 画布上一个对话节点;chatWorkspaceClosed 的节点不出现在条上(历史面板可重开)
function chatWorkspaceNodeTabs(activeNodeId) {
  return state.nodes
    .filter(item => item.type === "chat" && item.chatWorkspaceClosed !== true)
    .map(item => {
      const active = item.id === activeNodeId;
      const label = chatNodeTabLabel(item);
      const busy = item._chatBusy === true;
      return `<div class="chat-node-tab${active ? " is-active" : ""}${busy ? " is-busy" : ""}" role="tab" aria-selected="${active}">`
        + `<button type="button" class="chat-node-tab-label" data-role="ws-tab" data-node-id="${escapeHtml(item.id)}" title="${escapeHtml(label)}"><span class="chat-node-tab-dot" aria-hidden="true"></span><span class="chat-node-tab-text">${escapeHtml(label)}</span></button>`
        + `<button type="button" class="chat-node-tab-close" data-role="ws-tab-close" data-node-id="${escapeHtml(item.id)}" title="关闭标签（对话与画布节点保留，可从历史面板重新打开）" aria-label="关闭标签 ${escapeHtml(label)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`
        + `</div>`;
    }).join("");
}

function chatOverlayClass(baseClass) {
  return `${baseClass}${els.app.classList.contains("theme-dark") ? " theme-dark" : ""}`;
}

function closeChatWorkspace() {
  expandedChatNodeId = "";
  document.querySelector(".chat-workspace-backdrop")?.remove();
}

function renderChatWorkspace() {
  const existing = document.querySelector(".chat-workspace-backdrop");
  if (!expandedChatNodeId) { existing?.remove(); return; }
  const node = findNode(expandedChatNodeId);
  if (!node || node.type !== "chat") { closeChatWorkspace(); return; }
  const backdrop = existing || document.createElement("div");
  backdrop.className = chatOverlayClass("chat-workspace-backdrop");
  backdrop.dataset.nodeId = node.id;
  backdrop.innerHTML = `<section class="chat-workspace" role="dialog" aria-modal="true" aria-label="AI 对话工作区">`
    + `<header class="chat-workspace-head">`
    + `<div class="chat-workspace-tabs" role="tablist" aria-label="对话节点标签">${chatWorkspaceNodeTabs(node.id)}</div>`
    + `<span class="chat-workspace-head-actions">`
    + `<button class="chat-head-tool" type="button" data-role="chat-session-history" title="历史对话" aria-label="历史对话"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 3"/></svg></button>`
    + `<button class="chat-head-tool chat-node-add" data-role="ws-node-add" type="button" title="新建对话节点" aria-label="新建对话节点"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button>`
    + `<button type="button" data-chat-workspace-close aria-label="关闭对话工作区"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`
    + `</span>`
    + `</header>`
    + `<div class="chat-workspace-body">${chatNodeBody(node, true)}</div>`
    + chatSessionHistoryHtml(node)
    + `</section>`;
  if (!existing) document.body.appendChild(backdrop);
  const composer = backdrop.querySelector(".chat-composer");
  const controls = backdrop.querySelector(".chat-node-bar");
  const send = backdrop.querySelector(".chat-composer-send");
  if (composer && controls && send) composer.insertBefore(controls, send);
  const messages = backdrop.querySelector(".chat-messages");
  if (messages) messages.scrollTop = messages.scrollHeight;
}

function openChatWorkspace(nodeId) {
  expandedChatNodeId = nodeId;
  renderChatWorkspace();
  window.requestAnimationFrame(() => document.querySelector(".chat-workspace textarea[data-role='chat-text']")?.focus());
}

function openChatHtmlPreview(node, messageIndex, initialMode = "preview") {
  const html = extractHtmlDocument(node?.chatMessages?.[messageIndex]?.content);
  if (!html) return toast("没有识别到完整 HTML 文档");
  const backdrop = document.createElement("div");
  backdrop.className = chatOverlayClass("chat-html-preview-backdrop");
  backdrop.innerHTML = `<section class="chat-html-preview-dialog" role="dialog" aria-modal="true" aria-label="HTML 网页预览与代码">`
    + `<div class="chat-html-preview-main">`
    + `<header><div><strong>HTML 网页</strong><span data-html-view-description></span></div></header>`
    + `<iframe title="HTML 网页完整预览" sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe>`
    + `<textarea class="chat-html-code" aria-label="完整 HTML 代码" readonly spellcheck="false"></textarea></div>`
    + `<aside class="chat-html-view-rail" role="group" aria-label="HTML 查看方式">`
    + `<button type="button" data-html-view="preview">预览</button><button type="button" data-html-view="code">代码</button><button type="button" data-html-copy-code>复制代码</button><button type="button" data-html-save>保存 HTML</button>`
    + `<span class="chat-html-view-rail-spacer"></span>`
    + `<button type="button" data-html-view-close aria-label="关闭 HTML 查看器"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></aside></section>`;
  const close = () => backdrop.remove();
  const frame = backdrop.querySelector("iframe");
  const code = backdrop.querySelector(".chat-html-code");
  const description = backdrop.querySelector("[data-html-view-description]");
  const setMode = mode => {
    const codeMode = mode === "code";
    frame.hidden = codeMode;
    code.hidden = !codeMode;
    description.textContent = codeMode ? "完整源码（只读）" : "内容运行在隔离沙箱中";
    backdrop.querySelectorAll("[data-html-view]").forEach(button => button.classList.toggle("is-active", button.dataset.htmlView === mode));
  };
  backdrop.querySelector("[data-html-view-close]").addEventListener("click", close);
  backdrop.querySelectorAll("[data-html-view]").forEach(button => button.addEventListener("click", () => setMode(button.dataset.htmlView)));
  backdrop.querySelector("[data-html-copy-code]").addEventListener("click", async () => {
    if (await copyTextValue(html)) toast("已复制 HTML 代码");
    else toast("复制失败，请在代码视图中手动选择复制");
  });
  backdrop.querySelector("[data-html-save]").addEventListener("click", () => saveChatHtmlFile(html));
  backdrop.addEventListener("mousedown", event => { if (event.target === backdrop) close(); });
  frame.srcdoc = html;
  code.value = html;
  setMode(initialMode === "code" ? "code" : "preview");
  document.body.appendChild(backdrop);
}

function saveChatHtmlFile(html) {
  const source = String(html || "").trim();
  if (!source) return false;
  const now = new Date();
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}-${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}${String(now.getSeconds()).padStart(2, "0")}`;
  const url = URL.createObjectURL(new Blob([source], { type: "text/html;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `CanvasFlow-网页-${stamp}.html`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast("HTML 已保存到本地下载目录");
  return true;
}

let chatHtmlEditorState = null;

function replaceHtmlDocumentInMessage(content, nextHtml) {
  const source = String(content || "");
  let replaced = false;
  const fenced = source.replace(/```(?:html)?\s*([\s\S]*?)```/gi, (whole, block) => {
    if (replaced || !extractHtmlDocument(block)) return whole;
    replaced = true;
    return `\`\`\`html\n${nextHtml.trim()}\n\`\`\``;
  });
  if (replaced) return fenced;
  const current = extractHtmlDocument(source);
  return current ? source.replace(current, nextHtml.trim()) : source;
}

function serializeEditedHtml(doc, original) {
  const doctype = /^\s*<!doctype[^>]*>/i.exec(String(original || ""))?.[0] || "<!DOCTYPE html>";
  return `${doctype}\n${doc.documentElement.outerHTML}`;
}

function chatHtmlEditorDocument(html) {
  return new DOMParser().parseFromString(String(html || ""), "text/html");
}

function chatHtmlColorToHex(value) {
  const source = String(value || "").trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(source);
  if (hex) {
    const body = hex[1].length === 3 ? hex[1].split("").map(ch => ch + ch).join("") : hex[1];
    return `#${body.toLowerCase()}`;
  }
  const rgb = /^rgba?\(\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})/i.exec(source);
  if (rgb) return `#${[1, 2, 3].map(part => Number(rgb[part]).toString(16).padStart(2, "0")).join("")}`;
  return "";
}

function chatHtmlEditorElement(doc, index) {
  return [...doc.body.querySelectorAll("*")][Number(index)] || null;
}

function chatHtmlEditorTextEditable(element) {
  return /^(H[1-6]|P|SPAN|A|LI|BUTTON|LABEL|STRONG|EM|SMALL|FIGCAPTION|BLOCKQUOTE|TD|TH)$/i.test(element?.tagName || "")
    || element?.children?.length === 0 && element?.tagName !== "IMG";
}

function buildChatHtmlEditorPreview(html) {
  const doc = chatHtmlEditorDocument(html);
  doc.querySelectorAll('meta[http-equiv="Content-Security-Policy" i]').forEach(item => item.remove());
  [...doc.body.querySelectorAll("*")].forEach((element, index) => element.setAttribute("data-cf-edit-id", String(index)));
  const appStyle = getComputedStyle(document.documentElement);
  const editorPrimary = appStyle.getPropertyValue("--primary").trim();
  const editorInverseText = appStyle.getPropertyValue("--inverse-text").trim();
  const bridge = doc.createElement("script");
  bridge.setAttribute("data-cf-editor-bridge", "1");
  bridge.textContent = `(()=>{if(window.__cfVisualEditor)return;window.__cfVisualEditor=true;const primary=${JSON.stringify(editorPrimary)},inverseText=${JSON.stringify(editorInverseText)};let selected=null,hover=null;const root=document.createElement('div'),hoverBox=document.createElement('div'),selectedBox=document.createElement('div'),label=document.createElement('div');root.style.cssText='position:fixed;inset:0;z-index:299;pointer-events:none';hoverBox.style.cssText='position:fixed;display:none;border:2px dashed '+primary+';pointer-events:none';selectedBox.style.cssText='position:fixed;display:none;border:2px solid '+primary+';pointer-events:none';label.style.cssText='position:fixed;display:none;padding:2px 6px;border-radius:4px;background:'+primary+';color:'+inverseText+';font:12px/1.5 inherit;pointer-events:none';root.append(hoverBox,selectedBox,label);(document.body||document.documentElement).append(root);const draw=(box,el)=>{if(!el){box.style.display='none';return}const r=el.getBoundingClientRect();box.style.display='block';box.style.left=r.left+'px';box.style.top=r.top+'px';box.style.width=r.width+'px';box.style.height=r.height+'px'};const tick=()=>{draw(hoverBox,hover===selected?null:hover);draw(selectedBox,selected);if(selected){const r=selected.getBoundingClientRect();label.style.display='block';label.style.left=Math.max(0,r.left)+'px';label.style.top=Math.max(0,r.top-22)+'px';label.textContent=selected.tagName.toLowerCase()}else label.style.display='none';requestAnimationFrame(tick)};const pick=(x,y,fallback)=>{let best=fallback,bestArea=Infinity;if(best){const r=best.getBoundingClientRect();bestArea=r.width*r.height}const stack=document.elementsFromPoint?document.elementsFromPoint(x,y):[];for(const el of stack){if(!(el instanceof Element)||root.contains(el)||!el.hasAttribute('data-cf-edit-id'))continue;const r=el.getBoundingClientRect();if(r.width<1||r.height<1)continue;const a=r.width*r.height;if(a<bestArea){bestArea=a;best=el}}for(;;){let child=null,childArea=Infinity;for(const c of best?best.children:[]){if(!c.hasAttribute('data-cf-edit-id'))continue;const r=c.getBoundingClientRect();if(r.width<1||r.height<1||x<r.left||x>r.right||y<r.top||y>r.bottom)continue;const a=r.width*r.height;if(a<childArea){childArea=a;child=c}}if(!child)break;best=child;bestArea=childArea}return best};document.addEventListener('mousemove',e=>{hover=e.target instanceof Element?pick(e.clientX,e.clientY,e.target.closest('[data-cf-edit-id]')):null},true);document.addEventListener('click',e=>{const el=e.target instanceof Element?pick(e.clientX,e.clientY,e.target.closest('[data-cf-edit-id]')):null;if(!el)return;e.preventDefault();e.stopPropagation();selected=el;const style=getComputedStyle(el);parent.postMessage({type:'cf-html-element-selected',id:Number(el.getAttribute('data-cf-edit-id')),tag:el.tagName.toLowerCase(),text:el.children.length?'':el.textContent||'',isImage:el.tagName==='IMG',src:el.getAttribute('src')||'',style:{color:style.color,backgroundColor:style.backgroundColor,fontSize:style.fontSize,fontWeight:style.fontWeight,textAlign:style.textAlign,borderRadius:style.borderRadius,width:style.width,height:style.height}},'*')},true);document.addEventListener('submit',e=>e.preventDefault(),true);tick()})()`;
  doc.body.appendChild(bridge);
  return serializeEditedHtml(doc, html);
}

function updateChatHtmlEditorElement(mutator) {
  const state = chatHtmlEditorState;
  if (!state || state.selectedIndex === null) return false;
  const doc = chatHtmlEditorDocument(state.current);
  const element = chatHtmlEditorElement(doc, state.selectedIndex);
  if (!element) return false;
  state.undo.push(state.current);
  if (state.undo.length > 50) state.undo.shift();
  state.redo = [];
  mutator(element, doc);
  state.current = serializeEditedHtml(doc, state.current);
  return true;
}

function refreshChatHtmlEditor({ preview = true, selection = true } = {}) {
  const state = chatHtmlEditorState;
  const root = document.querySelector(".chat-html-editor-backdrop");
  if (!state || !root) return;
  if (preview) root.querySelector("iframe").srcdoc = buildChatHtmlEditorPreview(state.current);
  root.querySelector("[data-html-editor-undo]").disabled = !state.undo.length;
  root.querySelector("[data-html-editor-redo]").disabled = !state.redo.length;
  if (!selection) return;
  const empty = root.querySelector(".chat-html-editor-empty");
  const fields = root.querySelector(".chat-html-editor-fields");
  empty.hidden = state.selectedIndex !== null;
  fields.hidden = state.selectedIndex === null;
  if (state.selectedIndex === null) return;
  const doc = chatHtmlEditorDocument(state.current);
  const element = chatHtmlEditorElement(doc, state.selectedIndex);
  if (!element) { state.selectedIndex = null; return refreshChatHtmlEditor({ preview: false }); }
  root.querySelector("[data-html-selected-tag]").textContent = `<${element.tagName.toLowerCase()}>`;
  const textEditable = chatHtmlEditorTextEditable(element);
  root.querySelector("[data-html-property-text]").value = textEditable ? (element.textContent || "") : "";
  root.querySelector("[data-html-property-text]").disabled = !textEditable;
  const computed = state.selectedInfo?.style || {};
  root.querySelector("[data-html-property-color]").value = element.style.color || computed.color || "";
  root.querySelector("[data-html-property-bg]").value = element.style.backgroundColor || computed.backgroundColor || "";
  root.querySelector("[data-html-property-color-picker]").value = chatHtmlColorToHex(element.style.color || computed.color) || "#000000";
  root.querySelector("[data-html-property-bg-picker]").value = chatHtmlColorToHex(element.style.backgroundColor || computed.backgroundColor) || "#000000";
  root.querySelector("[data-html-property-size]").value = element.style.fontSize || computed.fontSize || "";
  root.querySelector("[data-html-property-weight]").value = element.style.fontWeight || computed.fontWeight || "";
  root.querySelector("[data-html-property-align]").value = element.style.textAlign || computed.textAlign || "";
  root.querySelector("[data-html-property-radius]").value = element.style.borderRadius || computed.borderRadius || "";
  root.querySelector("[data-html-property-width]").value = element.style.width || computed.width || "";
  root.querySelector("[data-html-property-height]").value = element.style.height || computed.height || "";
  root.querySelector(".chat-html-editor-image-field").hidden = element.tagName !== "IMG";
}

function closeChatHtmlEditor() {
  if (chatHtmlEditorState?.messageHandler) window.removeEventListener("message", chatHtmlEditorState.messageHandler);
  document.querySelector(".chat-html-editor-backdrop")?.remove();
  chatHtmlEditorState = null;
}

function openChatHtmlEditor(node, messageIndex) {
  const html = extractHtmlDocument(node?.chatMessages?.[messageIndex]?.content);
  if (!html) return toast("没有识别到完整 HTML 文档");
  closeChatHtmlEditor();
  chatHtmlEditorState = { nodeId: node.id, messageIndex, original: html, current: html, undo: [], redo: [], selectedIndex: null, selectedInfo: null, messageHandler: null };
  const backdrop = document.createElement("div");
  backdrop.className = chatOverlayClass("chat-html-editor-backdrop");
  backdrop.innerHTML = `<section class="chat-html-editor" role="dialog" aria-modal="true" aria-label="HTML 编辑器">`
    + `<header class="chat-html-editor-head"><div><strong>编辑 HTML</strong><span>修改同一条 AI 回复，不创建聊天分支</span></div><div class="chat-html-editor-head-actions">`
    + `<button type="button" data-html-editor-undo disabled>撤销</button><button type="button" data-html-editor-redo disabled>重做</button>`
    + `<button type="button" data-html-editor-cancel>取消</button><button type="button" class="is-primary" data-html-editor-apply>应用到聊天</button></div></header>`
    + `<div class="chat-html-editor-body"><section class="chat-html-editor-preview"><div class="chat-html-editor-panel-title"><strong>网页画布</strong><span>点击页面中的对象进行编辑</span></div><iframe title="HTML 可视化编辑画布" sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe></section>`
    + `<aside class="chat-html-editor-properties"><div class="chat-html-editor-panel-title"><strong>属性</strong><span data-html-selected-tag>未选择</span></div>`
    + `<div class="chat-html-editor-empty">请在左侧网页中点击文字、图片或容器。</div><div class="chat-html-editor-fields" hidden>`
    + `<label class="is-wide">文字内容<textarea data-html-property-text rows="5" placeholder="包含子元素的容器不能直接修改文字"></textarea></label>`
    + `<label>文字颜色<span class="chat-html-editor-color-row"><input type="color" data-html-property-color-picker aria-label="文字颜色取色器"><input type="text" data-html-property-color placeholder="#222 或 rgb(...)"></span></label><label>背景颜色<span class="chat-html-editor-color-row"><input type="color" data-html-property-bg-picker aria-label="背景颜色取色器"><input type="text" data-html-property-bg placeholder="transparent"></span></label>`
    + `<label>字号<input type="text" data-html-property-size placeholder="例如 24px"></label><label>字重<input type="text" data-html-property-weight placeholder="400 / 700"></label>`
    + `<label>对齐<select data-html-property-align><option value="">继承</option><option value="left">左对齐</option><option value="center">居中</option><option value="right">右对齐</option><option value="justify">两端对齐</option></select></label><label>圆角<input type="text" data-html-property-radius placeholder="例如 12px"></label>`
    + `<label>宽度<input type="text" data-html-property-width placeholder="auto / 100% / 320px"></label><label>高度<input type="text" data-html-property-height placeholder="auto / 240px"></label>`
    + `<div class="chat-html-editor-image-field is-wide" hidden><span>图片</span><button type="button" data-html-editor-replace-image>替换所选图片</button><input type="file" accept="image/*" data-html-editor-image-file hidden></div>`
    + `<div class="chat-html-editor-object-actions is-wide"><button type="button" data-html-editor-delete>删除所选对象</button></div>`
    + `</div></aside></div></section>`;
  document.body.appendChild(backdrop);
  const frame = backdrop.querySelector("iframe");
  chatHtmlEditorState.messageHandler = event => {
    if (event.source !== frame.contentWindow || event.data?.type !== "cf-html-element-selected") return;
    chatHtmlEditorState.selectedIndex = Number(event.data.id);
    chatHtmlEditorState.selectedInfo = event.data;
    refreshChatHtmlEditor({ preview: false });
  };
  window.addEventListener("message", chatHtmlEditorState.messageHandler);
  refreshChatHtmlEditor();
  backdrop.addEventListener("mousedown", event => { if (event.target === backdrop) closeChatHtmlEditor(); });
  backdrop.addEventListener("click", event => {
    const state = chatHtmlEditorState;
    if (!state) return;
    if (event.target.closest("[data-html-editor-cancel]")) return closeChatHtmlEditor();
    if (event.target.closest("[data-html-editor-undo]")) {
      const previous = state.undo.pop();
      if (previous !== undefined) { state.redo.push(state.current); state.current = previous; refreshChatHtmlEditor(); }
      return;
    }
    if (event.target.closest("[data-html-editor-redo]")) {
      const next = state.redo.pop();
      if (next !== undefined) { state.undo.push(state.current); state.current = next; refreshChatHtmlEditor(); }
      return;
    }
    if (event.target.closest("[data-html-editor-replace-image]")) {
      backdrop.querySelector("[data-html-editor-image-file]").click();
      return;
    }
    if (event.target.closest("[data-html-editor-delete]")) {
      if (updateChatHtmlEditorElement(element => element.remove())) {
        state.selectedIndex = null;
        refreshChatHtmlEditor();
      }
      return;
    }
    if (event.target.closest("[data-html-editor-apply]")) {
      const liveNode = findNode(state.nodeId);
      const message = liveNode?.chatMessages?.[state.messageIndex];
      if (!message) return closeChatHtmlEditor();
      message.content = replaceHtmlDocumentInMessage(message.content, state.current);
      pushHistory();
      closeChatHtmlEditor();
      render();
      toast("HTML 已更新，可继续对话修改");
    }
  });
  backdrop.querySelector(".chat-html-editor-fields").addEventListener("change", event => {
    const target = event.target;
    const propertyMap = {
      htmlPropertyColor: "color", htmlPropertyBg: "backgroundColor", htmlPropertySize: "fontSize", htmlPropertyWeight: "fontWeight",
      htmlPropertyAlign: "textAlign", htmlPropertyRadius: "borderRadius", htmlPropertyWidth: "width", htmlPropertyHeight: "height",
    };
    if (target.matches("[data-html-property-text]")) {
      if (updateChatHtmlEditorElement(element => { element.textContent = target.value; })) refreshChatHtmlEditor();
      return;
    }
    const pickerMap = { htmlPropertyColorPicker: ["color", "[data-html-property-color]"], htmlPropertyBgPicker: ["backgroundColor", "[data-html-property-bg]"] };
    const pickerKey = Object.keys(pickerMap).find(name => target.dataset[name] !== undefined);
    if (pickerKey) {
      const [property, textSelector] = pickerMap[pickerKey];
      backdrop.querySelector(textSelector).value = target.value;
      if (updateChatHtmlEditorElement(element => { element.style[property] = target.value; })) refreshChatHtmlEditor();
      return;
    }
    const key = Object.keys(propertyMap).find(name => target.dataset[name] !== undefined);
    if (!key) return;
    if (updateChatHtmlEditorElement(element => { element.style[propertyMap[key]] = target.value.trim(); })) refreshChatHtmlEditor();
  });
  backdrop.querySelector("[data-html-editor-image-file]").addEventListener("change", event => {
    const file = event.target.files?.[0];
    const state = chatHtmlEditorState;
    if (!file || !state) return;
    const reader = new FileReader();
    reader.onload = () => {
      const changed = updateChatHtmlEditorElement(image => {
        if (image.tagName !== "IMG") return;
        image.setAttribute("src", String(reader.result || ""));
      });
      if (changed) refreshChatHtmlEditor();
    };
    reader.readAsDataURL(file);
    event.target.value = "";
  });
  window.requestAnimationFrame(() => frame.focus());
}

function bindChatWorkspace() {
  document.addEventListener("click", async event => {
    const backdrop = event.target.closest?.(".chat-workspace-backdrop");
    if (!backdrop) return;
    if (event.target.closest("[data-chat-workspace-close]") || event.target === backdrop) {
      closeChatWorkspace();
      return;
    }
    // 历史面板是悬浮下拉:点击面板与「历史」按钮之外的任意处自动收起
    const historyOwner = findNode(backdrop.dataset.nodeId);
    if (historyOwner?.type === "chat" && historyOwner._chatHistoryOpen && !event.target.closest(".chat-history-panel") && !event.target.closest("[data-role='chat-session-history']")) {
      historyOwner._chatHistoryOpen = false;
      syncChatNodeBody(historyOwner);
    }
    // 工作区顶部对话节点标签:切换 / 关闭(仅收起标签,节点与历史保留) / 新建节点
    const wsAction = event.target.closest("[data-role='ws-tab-close'], [data-role='ws-tab'], [data-role='ws-node-add']");
    if (wsAction?.dataset.role === "ws-tab-close") {
      const tabNode = findNode(wsAction.dataset.nodeId);
      if (tabNode?.type === "chat") {
        tabNode.chatWorkspaceClosed = true;
        pushHistory();
        if (tabNode.id === backdrop.dataset.nodeId) {
          const next = state.nodes.find(item => item.type === "chat" && item.chatWorkspaceClosed !== true);
          if (!next) { closeChatWorkspace(); return; }
          expandedChatNodeId = next.id;
        }
        renderChatWorkspace();
      }
      return;
    }
    if (wsAction?.dataset.role === "ws-tab") {
      const tabNode = findNode(wsAction.dataset.nodeId);
      if (tabNode?.type === "chat") {
        tabNode.chatWorkspaceClosed = false;
        expandedChatNodeId = tabNode.id;
        renderChatWorkspace();
        document.querySelector(`.chat-workspace-backdrop textarea[data-role="chat-text"]`)?.focus();
      }
      return;
    }
    if (wsAction?.dataset.role === "ws-node-add") {
      const created = addNode("chat", 160, 120);
      if (created) {
        expandedChatNodeId = created.id;
        renderChatWorkspace();
        requestAnimationFrame(() => document.querySelector(`.chat-workspace-backdrop textarea[data-role="chat-text"]`)?.focus());
      }
      return;
    }
    const action = event.target.closest("[data-role]");
    if (!action || action.dataset.role === "chat-expand") return;
    const node = findNode(backdrop.dataset.nodeId);
    if (!node) return closeChatWorkspace();
    if (action.dataset.role === "chat-html-open") {
      openChatHtmlPreview(node, Number(action.dataset.messageIndex));
      return;
    }
    if (action.dataset.role === "chat-html-code") {
      openChatHtmlPreview(node, Number(action.dataset.messageIndex), "code");
      return;
    }
    if (action.dataset.role === "chat-html-edit") {
      openChatHtmlEditor(node, Number(action.dataset.messageIndex));
      return;
    }
    // 对话节点专属控件直接分发:紧凑卡上没有同名控件,转发到画布会落空（附件按钮失联的根因）
    if (node.type === "chat" && action.dataset.role?.startsWith("chat-")) {
      await handleChatNodeAction(node, action.dataset.role, action);
      return;
    }
    let selector = `.node[data-id="${CSS.escape(node.id)}"] [data-role="${CSS.escape(action.dataset.role)}"]`;
    if (action.dataset.messageIndex !== undefined) selector += `[data-message-index="${CSS.escape(action.dataset.messageIndex)}"]`;
    if (action.dataset.attachmentId !== undefined) selector += `[data-attachment-id="${CSS.escape(action.dataset.attachmentId)}"]`;
    els.nodes.querySelector(selector)?.click();
  });

  document.addEventListener("input", event => {
    const backdrop = event.target.closest?.(".chat-workspace-backdrop");
    if (!backdrop) return;
    const node = findNode(backdrop.dataset.nodeId);
    if (!node) return;
    if (event.target.dataset.role === "chat-history-search") {
      node._chatHistoryQuery = event.target.value;
      syncChatNodeBody(node);
      document.querySelector('.chat-workspace [data-role="chat-history-search"]')?.focus();
      return;
    }
    if (event.target.dataset.role !== "chat-text") return;
    node.chatDraft = event.target.value;
    saveActiveChatSession(node, true);
    const compactInput = els.nodes.querySelector(`.node[data-id="${CSS.escape(node.id)}"] textarea[data-role="chat-text"]`);
    if (compactInput) compactInput.value = node.chatDraft;
    markDirty();
  });

  document.addEventListener("change", async event => {
    const backdrop = event.target.closest?.(".chat-workspace-backdrop");
    const role = event.target.dataset?.role;
    if (!backdrop || role !== "chat-model") return;
    const node = findNode(backdrop.dataset.nodeId);
    if (!node) return;
    const compactControl = node && els.nodes.querySelector(`.node[data-id="${CSS.escape(node.id)}"] [data-role="${CSS.escape(role)}"]`);
    if (compactControl) {
      compactControl.value = event.target.value;
      compactControl.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }
    // 紧凑卡上没有同名控件时直接写回节点（与画布 change 委托同款语义）
    await changeChatNodeModel(node, event.target.value);
  });

  document.addEventListener("dblclick", event => {
    const tab = event.target.closest?.(".chat-session-tab");
    const backdrop = tab?.closest(".chat-workspace-backdrop");
    if (!tab || !backdrop) return;
    const node = findNode(backdrop.dataset.nodeId);
    const opener = tab.querySelector('[data-role="chat-session-open"]');
    if (node && opener) handleChatNodeAction(node, "chat-session-rename", opener);
  });

  document.addEventListener("dragstart", event => {
    const tab = event.target.closest?.(".chat-session-tab");
    if (!tab) return;
    event.dataTransfer?.setData("text/x-canvasflow-chat-session", tab.dataset.chatSessionId || "");
    if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
  });

  document.addEventListener("dragover", event => {
    if (event.target.closest?.(".chat-session-tab")) event.preventDefault();
  });

  document.addEventListener("drop", event => {
    const target = event.target.closest?.(".chat-session-tab");
    const backdrop = target?.closest(".chat-workspace-backdrop");
    const sourceId = event.dataTransfer?.getData("text/x-canvasflow-chat-session");
    if (!target || !backdrop || !sourceId || sourceId === target.dataset.chatSessionId) return;
    event.preventDefault();
    const node = findNode(backdrop.dataset.nodeId);
    if (!node) return;
    const from = node.chatSessions.findIndex(session => session.id === sourceId);
    const to = node.chatSessions.findIndex(session => session.id === target.dataset.chatSessionId);
    if (from < 0 || to < 0) return;
    const [session] = node.chatSessions.splice(from, 1);
    node.chatSessions.splice(to, 0, session);
    pushHistory(); syncChatNodeBody(node);
  });

  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && document.querySelector(".chat-html-editor-backdrop")) {
      closeChatHtmlEditor();
      return;
    }
    if (event.key === "Escape" && document.querySelector(".chat-html-preview-backdrop")) {
      document.querySelector(".chat-html-preview-backdrop")?.remove();
      return;
    }
    if (event.key === "Escape" && expandedChatNodeId) {
      closeChatWorkspace();
      return;
    }
    const backdrop = event.target.closest?.(".chat-workspace-backdrop");
    if (!backdrop || event.target.dataset.role !== "chat-text" || event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    const node = findNode(backdrop.dataset.nodeId);
    if (node && !node._chatBusy) sendChatNodeMessage(node.id);
  });
}

function chatAttachmentBar(node, entry, busy) {
  const attachments = node.chatAttachments || [];
  const atLimit = attachments.length >= CHAT_MAX_REFERENCE_IMAGES;
  const addTitle = atLimit ? `最多添加 ${CHAT_MAX_REFERENCE_IMAGES} 张图片` : "添加图片附件";
  const thumbnails = attachments.map(item => {
    const name = escapeHtml(item.fileName || "对话附件");
    const preview = item.image
      ? `<img src="${escapeHtml(item.image)}" alt="" draggable="false">`
      : `<span class="chat-attachment-placeholder" aria-hidden="true">图</span>`;
    return `<span class="chat-attachment-item" title="${name}">${preview}<button type="button" data-role="chat-attachment-remove" data-attachment-id="${escapeHtml(item.id)}" title="移除 ${name}" aria-label="移除附件 ${name}" ${busy ? "disabled" : ""}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></span>`;
  }).join("");
  const status = attachments.length
    ? `<span class="chat-attachment-status">${attachments.length}/${CHAT_MAX_REFERENCE_IMAGES}</span>`
    : `<span class="chat-attachment-status">发送后保留</span>`;
  return `<div class="chat-attachment-bar">`
    + `<button class="chat-attachment-add" data-role="chat-attachment-add" type="button" title="${addTitle}" aria-label="${addTitle}" ${(busy || atLimit) ? "disabled" : ""}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 11.5 12 20a6 6 0 0 1-8.5-8.5l9-9a4 4 0 0 1 5.7 5.7l-9 9a2 2 0 0 1-2.9-2.8l8.5-8.5"/></svg><span>附件</span></button>`
    + `<div class="chat-attachment-list" aria-label="已添加的图片附件">${thumbnails}</div>`
    + status
    + (attachments.length ? `<button class="chat-attachment-clear" data-role="chat-attachment-clear" type="button" title="清空图片附件" aria-label="清空图片附件" ${busy ? "disabled" : ""}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>` : "")
    + `</div>`;
}

// 对话节点正文 = 顶部模型条 + 整块可输入文本框 + 底部图片附件栏。
function chatMessageActions(message, index, lastAssistantIndex, busy, previousHasImages) {
  const copy = `<button type="button" data-role="chat-message-copy" data-message-index="${index}" aria-label="复制消息">复制</button>`;
  if (message.role !== "assistant") return copy;
  const split = parseNumberedChatItems(message.content)
    ? `<button type="button" data-role="chat-message-split" data-message-index="${index}" aria-label="拆成文字节点">拆成文字节点</button>`
    : "";
  const retry = index === lastAssistantIndex
    ? `<button type="button" data-role="chat-message-retry" data-message-index="${index}" aria-label="重新生成" title="${previousHasImages ? "含图片的旧消息暂不支持重新生成" : "重新生成"}" ${busy || previousHasImages ? "disabled" : ""}>重新生成</button>`
    : "";
  return copy + split + retry;
}

function extractHtmlDocument(text) {
  const source = String(text || "");
  const fenced = [...source.matchAll(/```(?:html)?\s*([\s\S]*?)```/gi)]
    .map(match => match[1].trim())
    .find(block => /<(?:!doctype\s+html|html)\b/i.test(block));
  const candidate = fenced || source.slice(Math.max(0, source.search(/<(?:!doctype\s+html|html)\b/i))).trim();
  if (!candidate || !/<html\b[^>]*>/i.test(candidate) || !/<\/html\s*>/i.test(candidate)) return "";
  return candidate.slice(0, candidate.search(/<\/html\s*>/i) + candidate.match(/<\/html\s*>/i)[0].length);
}

function chatHtmlPreviewCard(message, index) {
  if (message.role !== "assistant" || !extractHtmlDocument(message.content)) return "";
  return `<section class="chat-html-card" aria-label="HTML 网页操作">`
    + `<div class="chat-html-card-head"><div><strong>HTML 网页</strong><span>完整文档已生成</span></div><span class="chat-html-card-actions"><button type="button" data-role="chat-html-open" data-message-index="${index}">预览</button><button type="button" data-role="chat-html-code" data-message-index="${index}">代码</button><button type="button" data-role="chat-html-save" data-message-index="${index}">保存</button><button type="button" data-role="chat-html-edit" data-message-index="${index}">编辑</button></span></div>`
    + `</section>`;
}

function chatMessageContentHtml(message) {
  const html = message.role === "assistant" ? extractHtmlDocument(message.content) : "";
  if (!html) return `<div class="chat-message-content">${escapeHtml(message.content || "")}</div>`;
  const source = String(message.content || "");
  const narrative = source.replace(/```(?:html)?\s*([\s\S]*?)```/gi, (whole, block) => extractHtmlDocument(block) ? "" : whole)
    .replace(html, "")
    .trim();
  return narrative ? `<div class="chat-message-content">${escapeHtml(narrative)}</div>` : "";
}

function chatMessagesHtml(node, busy) {
  const messages = node.chatMessages || [];
  const assistantAvatar = `<span class="chat-message-avatar" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3l1.7 4.3L18 9l-4.3 1.7L12 15l-1.7-4.3L6 9l4.3-1.7L12 3Z"/></svg></span>`;
  const userAvatar = `<span class="chat-message-avatar" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="3.4"/><path d="M5.5 20a6.5 6.5 0 0 1 13 0"/></svg></span>`;
  // 生成中的占位消息:AI 侧文本框 + 旋转加载,回复到达/停止后随 busy 消失
  const pending = busy
    ? `<article class="chat-message is-assistant is-pending" aria-label="正在生成回复">`
      + `<div class="chat-message-head">${assistantAvatar}<strong>AI</strong></div>`
      + `<div class="chat-message-content"><span class="chat-pending-spinner" aria-hidden="true"></span><span>正在生成…</span></div>`
      + `</article>`
    : "";
  if (!messages.length) return pending || `<div class="chat-empty-state"><span class="chat-empty-mark" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3l1.7 4.3L18 9l-4.3 1.7L12 15l-1.7-4.3L6 9l4.3-1.7L12 3ZM18.5 15l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2Z"/></svg></span><strong>开始一段新对话</strong><span>输入消息与 AI 对话，历史随画布保存。</span></div>`;
  const lastAssistantIndex = messages.findLastIndex(message => message.role === "assistant");
  return messages.map((message, index) => {
    const role = message.role === "assistant" ? "assistant" : "user";
    const label = role === "assistant" ? "AI" : "你";
    const thumbs = role === "user" && Array.isArray(message.images) && message.images.length
      ? `<div class="chat-message-thumbs">${message.images.map(src => `<img src="${escapeHtml(src)}" alt="" draggable="false">`).join("")}</div>`
      : "";
    const imageNote = role === "user" && Number(message.imageCount) > 0 && !thumbs ? `<span class="chat-message-images">${Number(message.imageCount)} 张图片</span>` : "";
    const avatar = role === "assistant" ? assistantAvatar : userAvatar;
    return `<article class="chat-message is-${role}" data-message-index="${index}">`
      + `<div class="chat-message-head">${avatar}<strong>${label}</strong>${imageNote}<div class="chat-message-actions">${chatMessageActions(message, index, lastAssistantIndex, busy, Number(messages[index - 1]?.imageCount) > 0)}</div></div>`
      + thumbs
      + chatMessageContentHtml(message)
      + chatHtmlPreviewCard(message, index)
      + `</article>`;
  }).join("") + pending;
}

function chatSessionHistoryHtml(node) {
  if (!node._chatHistoryOpen) return "";
  const query = String(node._chatHistoryQuery || "").trim().toLowerCase();
  const sessions = [...(node.chatSessions || [])].sort((a, b) => b.updatedAt - a.updatedAt).filter(session => !query || session.title.toLowerCase().includes(query));
  const items = sessions.map(session => {
    const model = chatModelEntry(session.model)?.label || session.model || "未选择模型";
    const time = new Date(session.updatedAt).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
    return `<div class="chat-history-item${session.id === node.activeChatSessionId ? " is-active" : ""}" data-session-id="${escapeHtml(session.id)}"><button type="button" data-role="chat-session-open" data-session-id="${escapeHtml(session.id)}"><strong>${escapeHtml(session.title)}</strong><span>${escapeHtml(model)} · ${escapeHtml(time)}</span></button><div><button type="button" data-role="chat-session-rename" data-session-id="${escapeHtml(session.id)}">改名</button><button type="button" data-role="chat-session-delete" data-session-id="${escapeHtml(session.id)}">删除</button></div></div>`;
  }).join("") || `<div class="chat-history-empty">没有匹配的对话</div>`;
  // 顶部列出项目内全部对话节点:已关闭标签的节点在此重新打开,打开中的可直接切换
  const nodeItems = state.nodes.filter(item => item.type === "chat").map(item => {
    const closed = item.chatWorkspaceClosed === true;
    const label = chatNodeTabLabel(item);
    return `<div class="chat-history-node${item.id === node.id ? " is-active" : ""}${closed ? " is-closed" : ""}"><button type="button" data-role="ws-tab" data-node-id="${escapeHtml(item.id)}" title="${escapeHtml(label)}"><strong>${escapeHtml(label)}</strong><span>${item._chatBusy ? "生成中…" : closed ? "标签已关闭，点击重新打开" : `${(item.chatMessages || []).length} 条消息`}</span></button></div>`;
  }).join("");
  return `<aside class="chat-history-panel" aria-label="聊天历史"><div class="chat-history-panel-head"><strong>历史对话</strong><button type="button" class="chat-history-add" data-role="chat-session-add" title="在当前对话节点新建一个会话" aria-label="新建会话">＋ 新对话</button></div><label><span>搜索历史</span><input type="search" data-role="chat-history-search" value="${escapeHtml(node._chatHistoryQuery || "")}" placeholder="搜索对话名称"></label><div class="chat-history-nodes"><div class="chat-history-nodes-title">对话节点标签</div>${nodeItems}</div><div class="chat-history-list">${items}</div></aside>`;
}

function chatNodeBody(node, expanded = false) {
  normalizeChatNode(node);
  const busy = node._chatBusy === true;
  const entry = chatModelEntry(node._chatModel);
  // 中转站费用提示（2026-11-20 用户要求）：画布卡片与对话工作区各显示一处
  const feeHint = "中转站对话费用较高，不推荐使用昂贵模型";
  if (!expanded) {
    const messageCount = (node.chatMessages || []).length;
    const hasHtml = (node.chatMessages || []).some(message => message.role === "assistant" && extractHtmlDocument(message.content));
    const summary = busy ? "正在生成…" : node._chatError ? "生成失败，点击查看" : hasHtml ? "含网页回复，可预览编辑" : "";
    return `<button class="chat-compact-card${busy ? " is-busy" : ""}${node._chatError ? " has-error" : ""}" data-role="chat-expand" type="button" aria-label="打开 AI 对话侧边栏">`
      + `<span class="chat-compact-card-head"><span class="chat-compact-mark" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3l1.7 4.3L18 9l-4.3 1.7L12 15l-1.7-4.3L6 9l4.3-1.7L12 3ZM18.5 15l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2Z"/></svg></span><span><strong>AI 对话</strong><small>${escapeHtml(entry?.label || "选择模型")}</small></span><span class="chat-compact-status-dot" aria-hidden="true"></span></span>`
      + `<span class="chat-compact-summary"><strong>${messageCount ? `${messageCount} 条消息` : "尚未开始"}</strong>${summary ? `<small>${escapeHtml(summary)}</small>` : ""}<small class="chat-compact-fee">${feeHint}</small></span>`
      + `<span class="chat-compact-card-foot"><span>打开侧边栏</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></span>`
      + `</button><span class="resize-handle" title="拖拽缩放"></span>`;
  }
  const choices = chatCatalogModels();
  const models = (state.settings.chatMultiSite || choices.some(m => m.apiType === "custom") ? groupedModelOptions(choices, node._chatModel) : choices.map(model => `<option value="${escapeHtml(model.id)}" ${node._chatModel === model.id ? "selected" : ""}>${escapeHtml(model.label)}</option>`).join("")) || '<option value="">请先填写 API Key</option>';
  const expandTool = `<button class="chat-tool-btn" data-role="chat-expand" type="button" title="编辑对话" aria-label="展开编辑对话"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5"/></svg></button>`;
  const historyTool = busy
    ? `<button class="chat-tool-btn is-busy" data-role="chat-stop" type="button" title="停止生成" aria-label="停止生成"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="1.5"/></svg></button>`
    : `<button class="chat-tool-btn" data-role="chat-clear" type="button" title="清空对话（保留输入框草稿）" aria-label="清空对话" ${(node.chatMessages || []).length ? "" : "hidden"}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`;
  return `<div class="chat-node-bar"><select data-role="chat-model" aria-label="对话模型" ${busy ? "disabled" : ""}>${models}</select>${expandTool}${historyTool}</div>`
    + `<div class="chat-node-fee-hint">${feeHint}</div>`
    + (node._chatError ? `<div class="chat-node-error">${escapeHtml(node._chatError)}</div>` : "")
    + `<div class="chat-messages" role="log" aria-label="对话记录">${chatMessagesHtml(node, busy)}</div>`
    + `<div class="chat-composer"><textarea data-role="chat-text" placeholder="输入新消息，Enter 发送；Shift+Enter 换行" ${busy ? "disabled" : ""}>${escapeHtml(node.chatDraft || "")}</textarea>`
    + chatAttachmentBar(node, entry, busy)
    + `<button class="chat-composer-send" data-role="chat-send" type="button" title="发送（Enter）" aria-label="发送消息" ${busy ? "disabled" : ""}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5m-6 6 6-6 6 6"/></svg></button></div>`
    + `<span class="resize-handle" title="拖拽缩放"></span>`;
}

// 浏览器生图节点正文:站点下拉(+自定义网址)/提示词/生成按钮/结果预览

function addChatSession(node, overrides = {}) {
  saveActiveChatSession(node, true);
  const session = createChatSession(node, { title: `对话 ${node.chatSessions.length + 1}`, ...overrides });
  node.chatSessions.push(session);
  loadChatSession(node, session.id);
  pushHistory();
  syncChatNodeBody(node);
}

async function changeChatNodeModel(node, nextModel) {
  if (!node || node.type !== "chat" || !nextModel || nextModel === node._chatModel) return;
  const previous = chatModelEntry(node._chatModel);
  const next = chatModelEntry(nextModel);
  const hasHistory = Boolean(node.chatMessages?.length);
  if (hasHistory && previous?.apiType && next?.apiType && previous.apiType !== next.apiType) {
    const keepHistory = await showCanvasDialog({ title: "切换对话站点", message: "继续当前对话会把已有聊天历史发送给新站点。你也可以新建一份空对话。", confirmText: "当前对话继续", cancelText: "新建对话" });
    if (!keepHistory) return addChatSession(node, { model: nextModel });
  }
  node._chatModel = nextModel;
  node._chatError = "";
  saveActiveChatSession(node, true);
  commitCanvasEdit();
}

async function handleChatNodeAction(node, actionRole, action) {
  if (!node || node.type !== "chat") return;
  if (actionRole === "chat-session-history") {
    node._chatHistoryOpen = !node._chatHistoryOpen;
    syncChatNodeBody(node);
    return;
  }
  if (actionRole === "chat-session-add") {
    if (node._chatBusy) return toast("请等当前回复完成后再新建对话");
    return addChatSession(node);
  }
  if (actionRole === "chat-session-open") {
    if (node._chatBusy) return toast("请等当前回复完成后再切换对话");
    if (action.dataset.sessionId === node.activeChatSessionId) return;
    saveActiveChatSession(node, true);
    if (loadChatSession(node, action.dataset.sessionId)) { pushHistory(); syncChatNodeBody(node); }
    return;
  }
  // 会话「关闭标签」入口已随工作区会话条移除(会话管理统一在历史面板,面板不再过滤 closed 标记)
  if (actionRole === "chat-session-rename") {
    const session = node.chatSessions.find(item => item.id === action.dataset.sessionId);
    const host = action.closest(".chat-history-item, .chat-session-tab");
    if (!session || !host || host.querySelector(".chat-session-rename-input")) return;
    const input = document.createElement("input");
    input.className = "chat-session-rename-input";
    input.value = session.title;
    input.setAttribute("aria-label", "对话名称");
    const target = host.querySelector("strong") || host.querySelector('[data-role="chat-session-open"]');
    target.replaceWith(input);
    let finished = false;
    const finish = save => {
      if (finished) return;
      finished = true;
      const value = input.value.trim();
      if (save && value) { session.title = value; session.updatedAt = Date.now(); pushHistory(); }
      else if (save && !value) toast("对话名称不能为空");
      syncChatNodeBody(node);
    };
    input.addEventListener("keydown", event => { if (event.key === "Enter") finish(true); if (event.key === "Escape") finish(false); });
    input.addEventListener("blur", () => finish(Boolean(input.value.trim())), { once: true });
    input.focus(); input.select();
    return;
  }
  if (actionRole === "chat-session-delete") {
    const session = node.chatSessions.find(item => item.id === action.dataset.sessionId);
    if (!session) return;
    if (node._chatBusy && session.id === node.activeChatSessionId) return toast("请先停止或等待当前回复完成");
    const confirmed = await showCanvasDialog({ title: "删除对话", message: `将永久删除“${session.title}”及其聊天记录。`, confirmText: "删除", cancelText: "取消" });
    if (!confirmed) return;
    node.chatSessions = node.chatSessions.filter(item => item.id !== session.id);
    let next = node.chatSessions.find(item => !item.closed);
    if (!next) { next = createChatSession(node, { title: "新对话" }); node.chatSessions.push(next); }
    if (session.id === node.activeChatSessionId) loadChatSession(node, next.id);
    pushHistory(); syncChatNodeBody(node);
    return;
  }
  if (actionRole === "chat-attachment-add") uploadChatAttachments(node);
  if (actionRole === "chat-attachment-remove" || actionRole === "chat-attachment-clear") {
    normalizeChatNode(node);
    node.chatAttachments = actionRole === "chat-attachment-clear" ? []
      : node.chatAttachments.filter(item => item.id !== action.dataset.attachmentId);
    node._chatError = "";
    saveActiveChatSession(node, true);
    pushHistory();
    syncChatNodeBody(node);
  }
  if (actionRole === "chat-send") sendChatNodeMessage(node.id);
  if (actionRole === "chat-expand") openChatWorkspace(node.id);
  if (actionRole === "chat-html-open") openChatHtmlPreview(node, Number(action.dataset.messageIndex));
  if (actionRole === "chat-html-code") openChatHtmlPreview(node, Number(action.dataset.messageIndex), "code");
  if (actionRole === "chat-html-save") {
    const html = extractHtmlDocument(node.chatMessages?.[Number(action.dataset.messageIndex)]?.content);
    if (!saveChatHtmlFile(html)) toast("没有识别到完整 HTML 文档");
  }
  if (actionRole === "chat-html-edit") openChatHtmlEditor(node, Number(action.dataset.messageIndex));
  if (actionRole === "chat-message-copy") {
    const message = node.chatMessages?.[Number(action.dataset.messageIndex)];
    if (message && await copyTextValue(message.content)) toast("已复制消息");
  }
  if (actionRole === "chat-message-retry") {
    sendChatNodeMessage(node.id, { retryAssistantIndex: Number(action.dataset.messageIndex) });
  }
  if (actionRole === "chat-message-split" && node.type === "chat") {
    const message = node.chatMessages?.[Number(action.dataset.messageIndex)];
    const items = message?.role === "assistant" ? parseNumberedChatItems(message.content) : null;
    if (!items) toast("这条回复没有至少两项 a. b. 编号内容");
    else {
      createChatPromptTextNodes(node, items);
      pushHistory();
      toast(`已拆分为 ${items.length} 个文字节点`);
    }
  }
  if (actionRole === "chat-stop" && node._chatBusy) {
    // 桌面桥无法中断进行中的请求:立即回到可输入状态,迟到的结果由请求序列号丢弃
    node._chatCancelled = true;
    node._chatAbort?.abort();
    node._chatBusy = false;
    node._chatError = "已停止生成";
    syncChatNodeBody(node);
  }
  if (actionRole === "chat-clear") {
    const confirmed = await showCanvasDialog({ title: "清空当前对话", message: "将删除当前对话的全部消息和待发图片，保留对话名称与模型。", confirmText: "清空", cancelText: "取消" });
    if (confirmed) {
      node.chatMessages = [];
      node.chatText = "";
      node.chatAttachments = [];
      node._chatError = "";
      saveActiveChatSession(node, true);
      commitCanvasEdit();
    }
  }
}

async function uploadChatAttachments(node) {
  if (!node || node.type !== "chat" || node._chatBusy) return;
  normalizeChatNode(node);
  chooseNodeImages(true, async selectedFiles => {
    const files = selectedFiles.filter(isSupportedImageFile);
    if (!files.length) return;
    const remaining = CHAT_MAX_REFERENCE_IMAGES - node.chatAttachments.length;
    const selected = files.slice(0, Math.max(0, remaining));
    let storageFailures = 0;
    for (const file of selected) {
      const attachment = {
        id: uid("chat-image"),
        image: await fileToDataUrl(file),
        assetId: "",
        fileName: file.name,
        mime: file.type || "image/png",
      };
      try {
        await externalizeImageField(attachment, "image", "assetId", attachment.fileName);
      } catch (error) {
        storageFailures += 1;
        console.warn("[对话附件] 原图保存失败，暂以内嵌图片保留", { fileName: file.name, message: error.message });
      }
      node.chatAttachments.push(attachment);
    }
    node._chatError = "";
    saveActiveChatSession(node, true);
    pushHistory();
    syncChatNodeBody(node);
    if (files.length > selected.length) toast(`最多保留 ${CHAT_MAX_REFERENCE_IMAGES} 张对话附件`);
    else if (storageFailures) toast(`已添加 ${selected.length} 张图片，其中 ${storageFailures} 张暂以内嵌方式保存`);
    else toast(`已添加 ${selected.length} 张对话图片`);
  });
}
