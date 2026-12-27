registerNodeTypes({
  "text": {
    input: (node, role, ev) => inputTextNode(node, role, ev), change: (node, role, ev) => changeTextNode(node, role, ev),
    title: "文字节点",
    render: node => textNodeBody(node),
    actions: {
      "text-variable-toggle": (node, action) => toggleTextVariable(node, action),
      "prompt-optimize": node => {
        if (typeof node._promptOriginalText !== "string") return openPromptOptimizer(node.id);
        const restored = restorePromptOptimizedText(node.id);
        if (restored.ok) { render(); toast(restored.message); }
      },
      "text-inline-edit": (node, action, nodeEl) => {
        nodeEl.classList.add("is-text-editing");
        const editor = nodeEl.querySelector('textarea[data-role="text"]');
        editor?.focus();
        editor?.setSelectionRange(editor.value.length, editor.value.length);
      },
    },
  },
  "variable": {
    restore(node) { normalizeVariableNode(node); },
    change: (node, role, ev) => changeVariableNode(node, role, ev),
    title: "变量节点",
    create: () => ({ variableRows: [newVariableRow()] }),
    actions: {
      "variable-add-row": (node, action) => changeVariableRows(node, action),
      "variable-remove-row": (node, action) => changeVariableRows(node, action),
    },
    render: node => variableNodeBody(node),
  }
});

const PROMPT_OPTIMIZATION_INSTRUCTIONS = {
  image: "你是图像生成提示词编辑。请保留用户原意、专有名词、数量、变量占位符和明确限制；使主体、场景、构图、光线、色彩、风格更清晰。不要凭空加入品牌、人物身份或用户没有要求的细节。只输出可直接用于图像生成的优化后提示词，不要解释。",
  chat: "你是 AI 对话提示词编辑。请保留用户原意、专有名词、数量、变量占位符和明确限制；使任务目标、必要上下文、约束条件和期望输出更清晰。不要编造事实或改变任务。只输出可直接发送的优化后提示词，不要解释。",
  // 本地 SD 节点「AI优化」（2026-11-14 用户要求）：固定要求正/负两段，输出锚点供 parseSdPromptSections 回填
  sd: "优化stable 提示词及负面提示词，分两段输出。第一段以「正面提示词：」开头，输出优化后的 Stable Diffusion 正面提示词，保留关键词短语风格并补全主体、动作、构图、风格、光影、画质等要素；第二段以「负面提示词：」开头，输出适合该画面的负面提示词。只输出这两段，不要解释、标题或 Markdown 标记；原文缺失的段落也要给出合理内容。",
};

function buildPromptOptimizationMessages(source, mode) {
  const instruction = PROMPT_OPTIMIZATION_INSTRUCTIONS[mode];
  if (!instruction) throw new Error("未知的优化方向");
  return [
    { role: "system", content: instruction },
    { role: "user", content: String(source || "") },
  ];
}

function selectedPromptOptimizeModel(node, models = chatCatalogModels()) {
  const preferred = state.settings.chatDefaultModel || chatDefaultModelForSite();
  return models.find(item => item.id === node?._promptOptimizeModel)
    || models.find(item => item.id === preferred)
    || models[0] || null;
}

function browserPromptPage() {
  if (state.settings.browserExtensionEnabled === false || state.settings.browserPromptOptimizationEnabled !== true) return null;
  try {
    const url = new URL(String(state.settings.browserPromptPageUrl || "").trim());
    return ['http:', 'https:'].includes(url.protocol) ? url : null;
  } catch { return null; }
}

function browserPromptOptimizationEnabled() {
  return state.settings.browserExtensionEnabled !== false && state.settings.browserPromptOptimizationEnabled === true;
}

async function requestBrowserPromptOptimization(source, mode, signal) {
  const page = browserPromptPage();
  if (!page) throw new Error("请先在设置 → 拓展 → 浏览器插件中启用网页提示词优化并填写页面网址");
  const messages = buildPromptOptimizationMessages(source, mode);
  const prompt = `${messages[0].content}\n\n需要优化的原文：\n${messages[1].content}`;
  const response = await apiFetch("/api/browser-task", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "text", site: page.origin, pageUrl: page.href, newConversation: false, prompt, images: [] }),
  });
  const created = await response.json().catch(() => ({}));
  if (!response.ok || created.error) throw new Error(created.error?.message || created.error || `创建网页任务失败（HTTP ${response.status}）`);
  const taskId = String(created.taskId || "");
  if (!taskId) throw new Error("未获取到网页任务编号");
  const cancel = () => apiFetch("/api/browser-task/cancel", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ taskId }),
  }).catch(() => {});
  if (signal?.aborted) { cancel(); return; }
  signal?.addEventListener("abort", cancel, { once: true });
  const startedAt = Date.now();
  for (;;) {
    await new Promise(resolve => setTimeout(resolve, BROWSER_TASK_POLL_MS));
    if (signal?.aborted) return;
    const statusResponse = await apiFetch(`/api/browser-task/status/${encodeURIComponent(taskId)}`, { signal });
    const status = await statusResponse.json().catch(() => ({}));
    if (!statusResponse.ok || !status.status) throw new Error(status.error?.message || status.error || `网页任务查询失败（HTTP ${statusResponse.status}）`);
    if (status.status === "completed") {
      const text = String(status.text || "").trim();
      if (!text) throw new Error("网页已完成，但没有获取到文字回复");
      return text;
    }
    if (status.status === "failed") throw new Error(status.error?.message || status.error || "网页提示词优化失败");
    if (status.status === "expired") throw new Error("网页任务已过期或本机服务已重启");
    if (Date.now() - startedAt > BROWSER_TASK_TIMEOUT_MS) throw new Error("等待网页回复超时，请确认插件已启用并校准回复区域");
  }
}

async function requestPromptOptimization(source, mode, modelId, signal) {
  const entry = chatModelEntry(modelId);
  if (!entry) throw new Error("所选优化模型不可用，请先在设置 → AI 对话中填写对应站点的 API Key");
  const payload = {
    apiType: entry.apiType,
    model: entry.apiType === "custom" ? entry.model : entry.id,
    stream: false,
    messages: buildPromptOptimizationMessages(source, mode),
  };
  authorizeChat(payload, entry);
  const resp = await postChatCompletion(payload, signal);
  return readChatCompletion(resp, entry, true);
}

const promptOptimizationPending = new Map();
function promptTaskKey(nodeId) {
  return JSON.stringify([state.activePageId, nodeId]);
}
const imageKeywordReversePending = new Set();

// 结果为空或节点内容已被编辑时一律保留现状。
function applyPromptOptimization(nodeId, optimizedText, originalText) {
  const node = findNode(nodeId);
  if (!node) return { ok: false, message: "节点不存在，已保留原文" };
  const value = String(optimizedText || "").trim();
  if (!value) return { ok: false, message: "优化结果为空，已保留原文" };
  if (String(node.text || "") !== String(originalText || "")) return { ok: false, message: "节点内容已被编辑，已保留最新内容" };
  if (value === originalText) return { ok: false, message: "模型返回了相同的文字，已保留原文" };
  if (typeof node._promptOriginalText !== "string") node._promptOriginalText = String(originalText || "");
  node.text = value;
  pushHistory();
  return { ok: true, message: "优化后的提示词已应用，可点击「还原」恢复原文" };
}

function restorePromptOptimizedText(nodeId) {
  const node = findNode(nodeId);
  if (!node || typeof node._promptOriginalText !== "string") return { ok: false, message: "" };
  node.text = node._promptOriginalText;
  delete node._promptOriginalText;
  pushHistory();
  return { ok: true, message: "已还原优化前的提示词" };
}

async function openPromptOptimizer(nodeId) {
  const node = findNode(nodeId);
  if (!node || node.type !== "text") return;
  const pageId = state.activePageId;
  const key = promptTaskKey(nodeId);
  const pending = promptOptimizationPending.get(key);
  if (pending) return pending.abort();
  const originalText = String(node.text || "");
  if (!originalText.trim()) return toast("请先输入需要优化的提示词");
  const useBrowser = browserPromptOptimizationEnabled();
  const model = useBrowser ? null : selectedPromptOptimizeModel(node);
  if (!useBrowser && !model) return toast("请在设置 → AI 对话中配置 API Key 并启用对话模型");
  const controller = new AbortController();
  const { signal } = controller;
  const source = useBrowser ? "浏览器网页" : model.label;
  promptOptimizationPending.set(key, controller);
  const timeout = setTimeout(() => controller.abort("timeout"), 120000);
  try {
    renderNodes();
    toast(`正在使用 ${source} 优化提示词…`);
    // 桌面宿主可能不支持中断网络请求，先结束本地等待，迟到的结果不再写入。
    const cancelled = new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
    const request = useBrowser
      ? requestBrowserPromptOptimization(originalText, "image", signal)
      : requestPromptOptimization(originalText, "image", model.id, signal);
    const text = await Promise.race([request, cancelled]);
    if (signal.aborted) return;
    if (pageId !== state.activePageId) return toast("项目已切换，优化结果未写入");
    const result = applyPromptOptimization(nodeId, text, originalText);
    if (result.ok) render();
    toast(result.message);
  } catch (error) {
    if (signal.aborted) {
      toast(signal.reason === "timeout" ? `${source} 等待超过 2 分钟，已停止等待，请检查连接或切换模型` : "已停止等待，保留原文");
    } else toast(`${source} 优化失败：${error?.message || error}`);
  } finally {
    clearTimeout(timeout);
    promptOptimizationPending.delete(key);
    if (pageId === state.activePageId) renderNodes();
  }
}

// 浏览器生图节点:把提示词/参考图交给浏览器扩展,在 Gemini/ChatGPT 等站点页面模拟人工操作并回收结果

function newVariableRow() {
  return { id: uid("vrow"), definitionId: "", optionId: "", variableNameSnapshot: "", valueLabelSnapshot: "" };
}

function normalizeVariableNode(node) {
  node.w = Math.max(420, Number(node.w) || 420);
  if (!Array.isArray(node.variableRows) || !node.variableRows.length) node.variableRows = [newVariableRow()];
  node.variableRows = node.variableRows.map(row => ({
    id: row?.id || uid("vrow"), definitionId: String(row?.definitionId || ""), optionId: String(row?.optionId || ""),
    variableNameSnapshot: String(row?.variableNameSnapshot || ""), valueLabelSnapshot: String(row?.valueLabelSnapshot || ""),
  }));
  return node;
}

function resolvedVariableRow(row) {
  const definition = variableDefinitionById(row.definitionId);
  const option = definition?.options.find(item => item.id === row.optionId) || null;
  return { definition, option, variableName: definition?.name || row.variableNameSnapshot || "", valueLabel: option?.label || row.valueLabelSnapshot || "", invalid: !!(row.definitionId && (!definition || (row.optionId && !option))) };
}

function variableNodeOutput(node) {
  normalizeVariableNode(node);
  return node.variableRows.map(resolvedVariableRow).filter(row => row.variableName && row.valueLabel).map(row => `${row.variableName}：${row.valueLabel}`).join("，");
}

// ===== 文字节点内嵌变量：文字内容中出现变量库名称时自动出现下拉，选择后按“值+变量名”展开 =====
function consolidateProject13ReferenceDescriptions() {
  const project = state.pages.find(page => page.id === "pmxnicilhv8y7p");
  const data = project?.data;
  const variables = data?.projectVariables;
  if (!variables?.some(variable => variable.id === "folio13_0")) return;
  const name = "【参考图说明】";
  if (variables.some(variable => variable.name === name)) return;
  const options = [];
  for (const node of data.nodes) {
    if (node.type !== "text" || !node.canvasGroupId) continue;
    const pair = node.text.match(/^第一张图是[^\r\n]+\r?\n第二张图是[^\r\n]+$/m);
    if (!pair) continue;
    const label = pair[0].replace(/\r?\n/g, " ");
    let option = options.find(item => item.label === label);
    if (!option) {
      option = { id: "folio13_reference_" + options.length, label };
      options.push(option);
    }
    node.text = node.text.replace(pair[0], name);
    node.variableChoices = { ...node.variableChoices, [name]: { optionId: option.id, label } };
  }
  if (options.length) variables.push({ id: "folio13_reference", name, options, valueOnly: true, revision: 1 });
}

function projectVariables() {
  if (typeof state==="undefined") return [];
  const data=state.pages?.find(p=>p.id===state.activePageId)?.data;
  return data ? (data.projectVariables ||= []) : [];
}
function visibleVariables() {
  const local=projectVariables();
  if (!local.length) return globalLibrary.variableDefinitions;
  const names=new Set(local.map(v=>v.name.toLocaleLowerCase()));
  return local.concat(globalLibrary.variableDefinitions.filter(v=>!names.has(v.name.toLocaleLowerCase())));
}
function variableDefinitionByName(name) {
  const target = String(name || "").trim().toLocaleLowerCase();
  if (!target) return null;
  return visibleVariables().find(item => item.name.toLocaleLowerCase() === target) || null;
}

// 检测文字中出现的变量名：命中要求变量名前后都是空白（文字首尾也视为边界），普通词句里的相同文字不触发；
// 再按名称长度降序占用区间，避免“发色”/“发色板”这类子串互相误伤
function detectTextNodeVariables(text) {
  const value = String(text || "");
  if (!value || !visibleVariables().length) return [];
  const lowerValue = value.toLocaleLowerCase();
  const atSpaceBoundary = index => index < 0 || index >= value.length || /\s/.test(value[index]);
  const taken = new Array(value.length).fill(false);
  const found = [];
  const definitions = [...visibleVariables()].sort((a, b) => (b.name.length - a.name.length) || String(a.name).localeCompare(String(b.name)));
  for (const definition of definitions) {
    const name = String(definition.name || "");
    if (!name) continue;
    const lowerName = name.toLocaleLowerCase();
    let from = 0;
    while (from <= lowerValue.length - lowerName.length) {
      const index = lowerValue.indexOf(lowerName, from);
      if (index < 0) break;
      from = index + Math.max(1, lowerName.length);
      if (!atSpaceBoundary(index - 1) || !atSpaceBoundary(index + lowerName.length)) continue;
      if (taken.slice(index, index + lowerName.length).some(Boolean)) continue;
      taken.fill(true, index, index + lowerName.length);
      found.push({ definition, name, index, length: lowerName.length });
    }
  }
  return found;
}

// 展开文字内容：已选择值的变量名替换为“值+变量名”（与原变量节点输出格式一致）；未选择的保持原文
function expandTextNodeVariables(node) {
  const value = String(node?.text || "");
  if (!value || !visibleVariables().length) return value;
  const choices = node?.variableChoices || {};
  const matches = detectTextNodeVariables(value).filter(match => {
    const choice = choices[match.name];
    return choice?.label && choice.enabled !== false;
  }).sort((a, b) => a.index - b.index);
  if (!matches.length) return value;
  let expanded = "";
  let cursor = 0;
  for (const match of matches) {
    const choice = choices[match.name];
    const live = match.definition.options.find(option => option.id === choice.optionId);
    const token = value.slice(match.index, match.index + match.length);
    const replacement = (match.definition.valueOnly ? token.replace(/^【|】$/g, "") : token) + "：" + (match.definition.valueOnly ? (live?.label || choice.label) : choice.label);
    expanded += value.slice(cursor, match.index) + replacement;
    cursor = match.index + match.length;
  }
  return expanded + value.slice(cursor);
}

function textPromptActionsHtml(node) {
  const restoring = typeof node._promptOriginalText === "string";
  const busy = promptOptimizationPending.has(promptTaskKey(node.id));
  const label = busy ? "停止等待优化结果" : restoring ? "还原优化前的提示词" : "优化提示词";
  return `<div class="text-prompt-actions"><button type="button" class="prompt-optimize-btn${restoring ? " is-restore" : ""}${busy ? " is-busy" : ""}" data-role="prompt-optimize" title="${label}" aria-label="${label}">${busy ? "优化中 · 取消" : restoring ? "还原" : "AI优化"}</button></div>`;
}

function textNodeBody(node) {
  return `${textVariableStripHtml(node)}<textarea data-role="text" placeholder="请输入文字内容">${escapeHtml(node.text || "")}</textarea>${textPromptActionsHtml(node)}<span class="resize-handle" title="拖拽缩放"></span>`;
}

function variableNodeBody(node) {
  normalizeVariableNode(node);
  if (!visibleVariables().length && !node.variableRows.some(row => row.variableNameSnapshot)) {
    return `<div class="variable-node-empty">请先在设置 → 变量库中创建变量</div><button data-role="variable-add-row" class="variable-add-row" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg><span>添加一行</span></button>`;
  } else {
    const rows = node.variableRows.map(row => {
      const resolved = resolvedVariableRow(row);
      const definitionOptions = visibleVariables().map(item => `<option value="${escapeHtml(item.id)}" ${item.id === row.definitionId ? "selected" : ""}>${escapeHtml(item.name)}</option>`).join("");
      const missingDefinition = row.definitionId && !resolved.definition ? `<option value="${escapeHtml(row.definitionId)}" selected>已失效：${escapeHtml(row.variableNameSnapshot || "未知变量")}</option>` : "";
      const options = resolved.definition?.options.map(item => `<option value="${escapeHtml(item.id)}" ${item.id === row.optionId ? "selected" : ""}>${escapeHtml(item.label)}</option>`).join("") || "";
      const missingOption = row.optionId && !resolved.option ? `<option value="${escapeHtml(row.optionId)}" selected>已失效：${escapeHtml(row.valueLabelSnapshot || "未知值")}</option>` : "";
      return `<div class="variable-node-row ${resolved.invalid ? "is-invalid" : ""}" data-row-id="${escapeHtml(row.id)}"><span class="variable-select-wrap"><select data-role="variable-definition" aria-label="变量"><option value="" hidden></option>${missingDefinition}${definitionOptions}</select><span class="variable-select-chevron" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></span></span><span class="variable-select-wrap"><select data-role="variable-option" aria-label="变量值" ${resolved.definition ? "" : "disabled"}><option value="" hidden></option>${missingOption}${options}</select><span class="variable-select-chevron" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></span></span><button class="variable-row-remove" data-role="variable-remove-row" type="button" title="删除该行" aria-label="删除该行"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>`;
    }).join("");
    const output = variableNodeOutput(node);
    return `<div class="variable-node-rows">${rows}</div><div class="variable-node-add-wrap"><button data-role="variable-add-row" class="variable-add-row" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg><span>添加一行</span></button></div><div class="variable-node-output">${escapeHtml(output || "暂无组合数据")}</div>`;
  }
}

function textVariableStripHtml(node) {
  const matches = detectTextNodeVariables(node?.text);
  if (!matches.length) return "";
  const choices = node?.variableChoices || {};
  const chips = new Map(matches.map(match => {
    const choice = choices[match.name] || null;
    const enabled = choice ? choice.enabled !== false : true;
    const hasValidChoice = !!(choice?.optionId && match.definition.options.some(option => option.id === choice.optionId));
    const missingOption = choice?.optionId && !hasValidChoice ? `<option value="${escapeHtml(choice.optionId)}" selected>已失效：${escapeHtml(choice.label || "未知值")}</option>` : "";
    const options = match.definition.options.map(option => `<option value="${escapeHtml(option.id)}" ${choice?.optionId === option.id ? "selected" : ""}>${escapeHtml(option.label)}</option>`).join("");
    const toggleTitle = `${enabled ? "停用" : "启用"}变量${match.name}`;
    const displayLabel = hasValidChoice ? ((match.definition.valueOnly && match.definition.options.find(option => option.id === choice.optionId)?.label) || choice.label || match.definition.options.find(option => option.id === choice.optionId)?.label || "选值") : (choice?.optionId ? `已失效：${choice.label || "未知值"}` : "选值");
    const width = variableChoiceSelectWidth(displayLabel);
    return [match.name, `<span style="--variable-color:${variableColor(match.definition)}" class="text-variable-chip ${enabled ? "" : "is-off"}"><button type="button" class="text-variable-toggle" data-role="text-variable-toggle" data-var-name="${escapeHtml(match.name)}" role="switch" aria-checked="${enabled}" aria-label="${toggleTitle}" title="${toggleTitle}">${escapeHtml(match.name)}</button><span class="variable-select-wrap"><select data-role="text-variable-choice" title="${escapeHtml(displayLabel)}" data-var-name="${escapeHtml(match.name)}" style="width:${width}px" aria-label="选择${escapeHtml(match.name)}的值"${enabled ? "" : " disabled"}><option value="" ${hasValidChoice ? "" : "selected"}>${hasValidChoice ? "清除选择" : "选值"}</option>${missingOption}${options}</select><span class="variable-select-chevron" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></span></span></span>`];

  }));
  const text = String(node.text || "");
  const ordered = [...matches].sort((a, b) => a.index - b.index);
  let html = "";
  let cursor = 0;
  for (const match of ordered) {
    html += escapeHtml(text.slice(cursor, match.index)) + chips.get(match.name);
    cursor = match.index + match.length;
  }
  html += escapeHtml(text.slice(cursor));
  return `<div class="text-inline-preview" data-role="text-inline-edit" tabindex="0" aria-label="文字内容，点击编辑">${html}</div>`;
}

function syncTextNodeVariableStrip(node) {
  const nodeEl = els.nodes.querySelector(`.node[data-id="${node.id}"]`);
  const textarea = nodeEl?.querySelector('textarea[data-role="text"]');
  if (!nodeEl || !textarea) return;
  const html = textVariableStripHtml(node);
  const preview = nodeEl.querySelector(".text-inline-preview");
  if (html) {
    if (preview) { const wrap = document.createElement("div"); wrap.innerHTML = html; preview.replaceWith(wrap.firstElementChild); }
    else textarea.insertAdjacentHTML("beforebegin", html);
  } else preview?.remove();
  syncTextNodeScrollEdges(node.id);
}

function syncTextNodeScrollEdges(nodeId) {
  const nodes = nodeId ? [findNode(nodeId)] : state.nodes;
  for (const node of nodes) {
    if (!node || node.type !== "text") continue;
    const nodeEl = els.nodes.querySelector(`.node[data-id="${node.id}"]`);
    if (!nodeEl) continue;
    const preview = nodeEl.querySelector(".text-inline-preview");
    const editing = nodeEl.classList.contains("is-text-editing");
    const scroller = editing || !preview ? nodeEl.querySelector('textarea[data-role="text"]') : preview;
    if (!scroller) continue;
    const before = scroller.scrollTop > 1;
    const after = scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 1;
    nodeEl.classList.toggle("has-scroll-before", before);
    nodeEl.classList.toggle("has-scroll-after", after);
  }
}

function inputTextNode(node, role, ev) {
  if (role !== "text") return;
  node.text = ev.target.value;
  markDirty();
  syncTextNodeScrollEdges(node.id);
  if (!ev.isComposing) {
    window.clearTimeout(textVariableStripSyncTimer);
    textVariableStripSyncTimer = window.setTimeout(() => syncTextNodeVariableStrip(node), 250);
  }
}

function changeVariableNode(node, role, ev) {
  const rowElement = ev.target.closest(".variable-node-row");
  const row = node.variableRows?.find(item => item.id === rowElement?.dataset.rowId);
  if (!row) return;
  if (role === "variable-definition") {
    const definition = variableDefinitionById(ev.target.value);
    row.definitionId = definition?.id || "";
    row.variableNameSnapshot = definition?.name || "";
    row.optionId = "";
    row.valueLabelSnapshot = "";
  } else if (role === "variable-option") {
    const definition = variableDefinitionById(row.definitionId);
    const option = definition?.options.find(item => item.id === ev.target.value);
    row.optionId = option?.id || "";
    row.valueLabelSnapshot = option?.label || "";
    row.variableNameSnapshot = definition?.name || row.variableNameSnapshot;
  } else return;
  commitCanvasEdit();
}

function changeTextNode(node, role, ev) {
  if (role === "text") return pushHistory();
  if (role !== "text-variable-choice") return;
  const definition = variableDefinitionByName(ev.target.dataset.varName);
  const option = definition?.options.find(item => item.id === ev.target.value) || null;
  node.variableChoices = node.variableChoices || {};
  if (definition && option) node.variableChoices[definition.name] = { optionId: option.id, label: option.label };
  else delete node.variableChoices[definition?.name || ev.target.dataset.varName];
  commitCanvasEdit();
}

function changeVariableRows(node, action) {
  normalizeVariableNode(node);
  if (action.dataset.role === "variable-remove-row") {
    const id = action.closest(".variable-node-row")?.dataset.rowId;
    node.variableRows = node.variableRows.filter(row => row.id !== id);
  }
  if (!node.variableRows.length || action.dataset.role === "variable-add-row") node.variableRows.push(newVariableRow());
  commitCanvasEdit();
}

function toggleTextVariable(node, action) {
  const definition = variableDefinitionByName(action.dataset.varName);
  if (definition) {
    node.variableChoices = node.variableChoices || {};
    const entry = node.variableChoices[definition.name];
    const isOn = entry ? entry.enabled !== false : true;
    node.variableChoices[definition.name] = { ...(entry || {}), enabled: !isOn };
    commitCanvasEdit();
  }
}
