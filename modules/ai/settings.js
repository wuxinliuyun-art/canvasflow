function syncDefaultParameterOptions() {
  const media = els.defaultBananaMediaSelect;
  if (!els.defaultResolutionSelect && !els.defaultSizeSelect && !media) return;
  const catalog = activeCatalog();
  const entry = modelCatalogEntry(state.settings.defaultImageModel) || catalog.models.find(model => !model.hidden) || catalog.models[0];
  if (media) {
    media.closest("label").classList.toggle("hidden", !entry.banana3);
    if (entry.banana3) media.innerHTML = selectOptions(banana3MediaOptions(), state.settings.defaultBananaMedia || "low");
  }
  if (els.defaultResolutionSelect) {
    els.defaultResolutionSelect.innerHTML = entry.resolutions.map(value => `<option value="${value}">${value.toUpperCase()}</option>`).join("");
    if (!entry.resolutions.includes(state.settings.defaultResolution)) state.settings.defaultResolution = entry.resolutions[0];
    els.defaultResolutionSelect.value = state.settings.defaultResolution;
  }
  if (els.defaultSizeSelect) {
    els.defaultSizeSelect.innerHTML = entry.sizes.map(value => `<option value="${value}">${value}</option>`).join("");
    if (!entry.sizes.includes(state.settings.defaultSize)) state.settings.defaultSize = entry.sizes[0];
    els.defaultSizeSelect.value = state.settings.defaultSize;
  }
}

function applyApiTypeSettingsUi() {
  const apiType = activeApiType();
  state.settings.apiType = apiType;
  if (els.apiTypeSelect) els.apiTypeSelect.value = apiType;
  if (els.apimartApiInfo) els.apimartApiInfo.classList.toggle("hidden", apiType !== "apimart");
  if (els.agtokenApiInfo) els.agtokenApiInfo.classList.toggle("hidden", apiType !== "agtoken");
  if (els.customApiSettings) els.customApiSettings.classList.toggle("hidden", apiType !== "custom");
  if (els.customApiBaseUrlInput) els.customApiBaseUrlInput.value = state.settings.customApiBaseUrl || "";
  if (els.customApiHeadersInput) els.customApiHeadersInput.value = state.settings.customApiHeaders || "";
  if (els.apiKeyInput) els.apiKeyInput.value = activeApiKey();
  populateDefaultModelOptions();
  renderImageModelManageList();
  const card = els.apiSettingsCard;
  if (card) card.dataset.apiType = apiType;
  console.info("[API类型] 当前类型：", apiType);
}

// ---------- 设置 → AI对话 页签 ----------
// 站点卡输入走 input/change 委托就地写回（input 只写 state 不压历史、change 冲刷），
// 不得在输入过程中重渲染站点卡，会打断输入与 IME。
let chatSettingsSite = "agtoken";
// 「模型管理」卡默认折叠（会话态）：头按钮点击展开/收起，收起时不影响列表照常渲染
let chatModelCardOpen = false;
// 「添加模型」候选面板的展开状态（会话态）：内置站一个开关，自定义站按站点 id 记在 Set
let chatBuiltinPickerOpen = false;
const chatCustomPickerOpen = new Set();

// 候选模型选择面板（内置站与自定义站卡共用）：拉取结果不全量进列表，用户搜索+勾选后「添加所选」。
// 搜索过滤走纯 DOM hidden（input 事件直接改 style），不重渲染、不打断 IME。
function chatModelPickerHtml(candidates, open, filters = "") {
  if (!open) {
    return '<button type="button" class="apikey-btn" data-picker-toggle>+ 添加模型（从拉取结果选）</button>';
  }
  const rows = candidates.map(id => `<label class="check-row compact chat-picker-item" data-pick-model="${escapeHtml(id)}"><input type="checkbox" class="chat-picker-candidate" data-pick-model="${escapeHtml(id)}"><span>${escapeHtml(id)}</span></label>`).join("");
  return `<div class="chat-model-picker">`
    + `<div class="chat-picker-head"><strong>添加模型</strong><button type="button" class="chat-model-remove" data-picker-toggle title="收起" aria-label="收起添加面板"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>`
    + filters
    + '<input type="text" class="chat-picker-search" placeholder="搜索模型名" aria-label="搜索模型名">'
    + `<div class="chat-picker-list">${rows || '<div class="chat-toggle-hint">还没有拉取过模型列表，或拉取结果都已添加。</div>'}</div>`
    + '<div class="chat-picker-manual"><input type="text" class="chat-picker-manual-input" placeholder="或手动输入模型名" aria-label="手动输入模型名"></div>'
    + '<div class="chat-picker-actions"><button type="button" class="apikey-btn" data-pick-add-selected>添加所选</button></div>'
    + `</div>`;
}

function chatToggleGroupHtml(label, inner, keyReady) {
  return `<div class="chat-model-group"><div class="chat-model-group-head">${escapeHtml(label)}${keyReady ? "" : '<span class="chat-toggle-hint">未填写 Key，暂不可用</span>'}</div>${inner}</div>`;
}

// 每行「设为默认」:已设为默认的显示徽标;新建对话节点与失效回退都优先用该模型(settings.chatDefaultModel)
function chatModelDefaultControlHtml(modelId, usable) {
  if (state.settings.chatDefaultModel === modelId) return `<span class="chat-model-default-badge" title="新建对话节点默认使用此模型">默认</span>`;
  return `<button type="button" class="chat-model-setdefault" data-chat-model-setdefault="${escapeHtml(modelId)}" ${usable ? "" : "disabled"} title="新建对话节点默认使用此模型">设为默认</button>`;
}

function chatToggleRowHtml(modelId, label, checked, enabled, note = "") {
  // note 显示在模型名下方独立一行（.chat-model-note 块级），长价格文案不挤压名称列
  const noteHtml = note ? `<span class="chat-model-note">${escapeHtml(note)}</span>` : "";
  return `<div class="chat-model-row">`
    + `<label class="check-row compact chat-model-toggle"><input type="checkbox" data-chat-model="${escapeHtml(modelId)}" ${checked ? "checked" : ""} ${enabled ? "" : "disabled"}><span>${escapeHtml(label)}${noteHtml}</span></label>`
    + chatModelDefaultControlHtml(modelId, checked && enabled)
    + `</div>`;
}

function renderChatSiteKeyArea() {
  // 站点下拉三选一：apimart / agtoken 填 Key，custom 在同一卡片内展开自定义站点列表管理
  const isCustom = chatSettingsSite === "custom";
  if (els.chatSiteKeyArea) els.chatSiteKeyArea.classList.toggle("hidden", isCustom);
  if (els.chatCustomSiteArea) els.chatCustomSiteArea.classList.toggle("hidden", !isCustom);
  if (isCustom) {
    renderChatCustomSiteList();
    return;
  }
  if (els.chatSiteKeyInput) els.chatSiteKeyInput.value = chatSettingsSite === "agtoken" ? (state.settings.agtokenApiKey || "") : (state.settings.apiKey || "");
  if (els.chatSiteKeyHint) {
    els.chatSiteKeyHint.textContent = chatSettingsSite === "agtoken"
      ? "接口地址：https://agtoken.vip（OpenAI 兼容，同步直连）；与 APIMart 的 Key 相互独立。"
      : "API 代理：api.apib.ai / api.aiuxu.com / api.aishuch.com / api.apimart.ai（自动故障转移）。";
  }
}

function renderChatModelToggleList() {
  if (!els.chatModelToggleList) return;
  const disabled = Array.isArray(state.settings.chatDisabledModels) ? state.settings.chatDisabledModels : [];
  if (chatSettingsSite === "custom") {
    // 自定义站点：勾选列表按站点分组；模型名增删在站点卡里管理（textarea/拉取按钮）
    const groups = [];
    for (const site of chatCustomSites()) {
      const names = Array.isArray(site.modelNames) ? site.modelNames.map(item => String(item || "").trim()).filter(Boolean) : [];
      if (!names.length) continue;
      const siteReady = String(site.baseUrl || "").trim().length > 0;
      const siteLabel = String(site.name || "").trim() || "自定义站点";
      const rows = names.map(name => {
        const modelId = `custom:${site.id}:${name}`;
        return chatToggleRowHtml(modelId, `${siteLabel}·${name}${site.multimodal === true ? "（图片）" : ""}`, !disabled.includes(modelId), siteReady);
      }).join("");
      groups.push(chatToggleGroupHtml(siteLabel, siteReady ? rows : rows + '<div class="chat-toggle-hint">未填写接口地址，暂不可用</div>', siteReady));
    }
    els.chatModelToggleList.innerHTML = groups.join("") || '<div class="chat-toggle-hint">还没有自定义站点。在上方站点下拉选择「自定义站点」添加。</div>';
    return;
  }
  // 内置站点（apimart/agtoken）：只显示当前站点模型；拉取进候选池，从池勾选添加，支持全不选与行内删除
  const ready = chatSiteKeyReady(chatSettingsSite);
  const customized = chatSiteModelsCustomized(chatSettingsSite);
  const currentIds = chatBuiltinModelIds(chatSettingsSite);
  const rows = currentIds.map(id => {
    const entry = chatBuiltinModelEntry(chatSettingsSite, id);
    const choice = chatChoiceId(chatSettingsSite, id);
    const label = entry.label || id;
    return `<div class="chat-model-row">`
      + `<label class="check-row compact chat-model-toggle"><input type="checkbox" data-chat-model="${escapeHtml(choice)}" ${disabled.includes(choice) ? "" : "checked"} ${ready ? "" : "disabled"}><span>${escapeHtml(label)}${entry.note ? `<span class="chat-model-note">${escapeHtml(entry.note)}</span>` : ""}</span></label>`
      + chatModelDefaultControlHtml(choice, ready && !disabled.includes(choice))
      + `<button type="button" class="chat-model-remove" data-chat-model-delete="${escapeHtml(id)}" title="从列表移除此模型" aria-label="移除模型 ${escapeHtml(label)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`
      + `</div>`;
  }).join("");
  const fetched = Array.isArray(state.settings.chatSiteModelsFetched?.[chatSettingsSite]) ? state.settings.chatSiteModelsFetched[chatSettingsSite] : [];
  const candidates = fetched.filter(id => !currentIds.includes(id));
  const toolbar = `<div class="chat-model-toolbar">`
    + `<button type="button" class="apikey-btn" data-chat-site-fetch="${escapeHtml(chatSettingsSite)}">拉取模型列表</button>`
    + (currentIds.length ? '<button type="button" class="apikey-btn" data-chat-model-disable-all title="全部取消勾选，再勾选需要的模型">全不选</button>' : "")
    + (customized ? '<button type="button" class="apikey-btn" data-chat-model-reset>恢复默认</button>' : "")
    + `</div>`;
  els.chatModelToggleList.innerHTML = toolbar + rows
    + `<div class="chat-picker-foot">${chatModelPickerHtml(candidates, chatBuiltinPickerOpen)}</div>`
    + (ready ? "" : '<div class="chat-toggle-hint">未填写 Key，暂不可用；填写后可勾选与拉取。</div>');
}

// 内置站点拉取上游全量模型：apimart 走 /api/models（透传 /v1/models），agtoken 走 /api/agtoken/models；
// 桌面模式桥自动从 secrets 注入，浏览器/服务器模式带 X-CanvasFlow-Api-Key 头。
// 结果进候选池 chatSiteModelsFetched（不直接进列表——中转站动辄上百个模型，由用户勾选添加）。

async function fetchChatSiteModels(site, card) {
  const custom = typeof site !== "string";
  if (custom && !String(site.baseUrl || "").trim()) { toast("请先填写接口地址（填到 /v1 一级）"); return; }
  const button = custom ? card.querySelector('[data-chat-site-action="fetch"]')
    : els.chatModelToggleList?.querySelector(`[data-chat-site-fetch="${site}"]`);
  const original = button?.textContent;
  const action = custom ? "获取" : "拉取";
  if (button) { button.disabled = true; button.textContent = action + "中…"; }
  try {
    const ids = (await requestSiteModelList(site)).map(item => item.id);
    if (!ids.length) throw new Error("上游未返回模型列表");
    if (custom) {
      site.fetchedModels = ids;
      chatCustomPickerOpen.add(site.id);
    } else {
      const settings = state.settings;
      if (!settings.chatSiteModelsFetched || typeof settings.chatSiteModelsFetched !== "object") settings.chatSiteModelsFetched = {};
      settings.chatSiteModelsFetched[site] = ids;
      chatBuiltinPickerOpen = true;
    }
    pushHistory();
    if (custom) renderChatCustomSiteList();
    renderChatModelToggleList();
    toast(`已拉取 ${ids.length} 个模型，请勾选需要的加入列表`);
  } catch (error) {
    toast(`${action}模型列表失败：${error.message}（可在添加面板手动输入）`);
  } finally {
    if (button) { button.disabled = false; button.textContent = original; }
  }
}

// 候选面板通用行为：收集勾选+手输、更新按钮计数、搜索过滤（纯 DOM，不打断输入）
function chatUpdatePickerCount(panel) {
  if (!panel) return;
  const count = panel.querySelectorAll(".chat-picker-candidate:checked").length;
  const button = panel.querySelector("[data-pick-add-selected]");
  if (button) button.textContent = count ? `添加所选（${count}）` : "添加所选";
}

function filterModelPicker(panel) {
  const query = panel.querySelector(".chat-picker-search").value.trim().toLowerCase();
  const toggle = panel.querySelector("[data-image-show-all]");
  const likely = toggle && !toggle.checked ? imagePickerFor(activeApiType()).likely : null;
  let count = 0;
  for (const row of panel.querySelectorAll(".chat-picker-item")) {
    const id = row.dataset.pickModel;
    row.hidden = (likely && !likely.has(id)) || !id.toLowerCase().includes(query);
    if (!row.hidden) count++;
  }
  if (toggle) panel.querySelector("[data-image-count]").textContent = onboardingCopy(count + " 个候选", count + " candidates");
}

function handleModelPickerEvent({type, target}) {
  const panel = target.closest(".chat-model-picker");
  if (!panel) return false;
  if (type === "input" && target.matches(".chat-picker-search")) filterModelPicker(panel);
  else if (type === "change" && target.matches("[data-image-show-all]")) filterModelPicker(panel);
  else if (type === "change" && target.matches(".chat-picker-candidate")) chatUpdatePickerCount(panel);
  else return false;
  return true;
}

function chatCollectPickerFresh(panel, existingIds) {
  const picked = [...panel.querySelectorAll(".chat-picker-candidate:checked")].map(box => box.getAttribute("data-pick-model")).filter(Boolean);
  const manual = String(panel.querySelector(".chat-picker-manual-input")?.value || "").trim();
  return [...new Set([...picked, manual].filter(Boolean))].filter(id => !existingIds.includes(id));
}
function commitChatModels(custom = false) {
  pushHistory();
  if (custom) renderChatCustomSiteList();
  renderChatModelToggleList();
  renderNodes();
}

function handleChatPickerClick(target, site) {
  if (target.closest("[data-picker-toggle]")) {
    if (typeof site === "string") {
      chatBuiltinPickerOpen = !chatBuiltinPickerOpen;
      renderChatModelToggleList();
    } else {
      if (!chatCustomPickerOpen.delete(site.id)) chatCustomPickerOpen.add(site.id);
      renderChatCustomSiteList();
    }
    return true;
  }
  const add = target.closest("[data-pick-add-selected]");
  if (!add) return false;
  const panel = add.closest(".chat-model-picker");
  if (panel) chatAddPicked(site, panel);
  return true;
}

function chatAddPicked(site, panel) {
  const builtin = typeof site === "string";
  const existing = builtin ? chatBuiltinModelIds(site) : Array.isArray(site.modelNames) ? site.modelNames : [];
  const fresh = chatCollectPickerFresh(panel, existing);
  if (!fresh.length) { toast("请先勾选要添加的模型，或输入新模型名"); return; }
  const models = [...existing, ...fresh];
  if (builtin) {
    const settings = state.settings;
    if (!settings.chatSiteModels || typeof settings.chatSiteModels !== "object") settings.chatSiteModels = {};
    settings.chatSiteModels[site] = models;
    const disabled = new Set(settings.chatDisabledModels || []);
    fresh.forEach(id => disabled.delete(chatChoiceId(site, id)));
    settings.chatDisabledModels = [...disabled];
    chatBuiltinPickerOpen = false;
  } else {
    site.modelNames = models;
    chatCustomPickerOpen.delete(site.id);
  }
  commitChatModels(!builtin);
  toast(`已添加 ${fresh.length} 个模型`);
}

// ---- AI绘图设置「模型管理」卡（#imageModelManageList）：镜像 AI对话页签同款设计 ----
// 勾选覆盖存 settings.imageModelToggles[apiType][id]；hidden 条目（官渠系/2.6 系/gpt-image-2.5）
// 默认不勾选、不进下拉，勾选后经 catalogModels() 进下拉。拉取结果只在当前会话中保留，勾选添加后按站点保存模型 ID。
let imageModelCardOpen = false;

function imageModelToggleStore(apiType) {
  const store = state.settings.imageModelToggles && typeof state.settings.imageModelToggles === "object" && !Array.isArray(state.settings.imageModelToggles)
    ? state.settings.imageModelToggles
    : (state.settings.imageModelToggles = {});
  if (!store[apiType] || typeof store[apiType] !== "object") store[apiType] = {};
  return store[apiType];
}

const imagePickerSessions = new WeakMap();
function imagePickerFor(site) {
  const settings = state.settings;
  if (!imagePickerSessions.has(settings)) imagePickerSessions.set(settings, {});
  return imagePickerSessions.get(settings)[site] ??= { open: false, loading: false, ids: [], likely: new Set() };
}

function imageModelCandidates(list, known) {
  const ids = new Set(), likely = new Set();
  for (const item of list) {
    const id = item.id.trim();
    if (!validImageModelId(id)) continue;
    ids.add(id);
    const info = [item.type, item.model_type, item.category, item.output_modalities, item.architecture?.output_modalities, item.supported_endpoint_types].flat().join(" ");
    if (!known.has(id) && /video|i2v|t2v|embedding|audio|rerank|视频|语音/i.test(id + " " + info)) continue;
    if (known.has(id) || /image|绘图|生图/i.test(info) ||
        (!/video|image[-_]?to[-_]?video|i2v|t2v|vision|embedding|audio|chat/i.test(id) &&
         /image|banana|dall[-_ ]?e|flux|seedream|imagen|recraft|ideogram|stable[-_ ]?diffusion|sdxl|midjourney|kolors|绘图|生图/i.test(id))) likely.add(id);
  }
  return { ids: [...ids], likely };
}

async function fetchImageModels(site) {
  const session = imagePickerFor(site);
  if (session.loading) return;
  const key = activeApiKey(site);
  const current = () => imagePickerFor(site) === session && activeApiType() === site && activeApiKey(site) === key;
  session.loading = true;
  renderImageModelManageList();
  try {
    const list = await requestSiteModelList(site);
    if (!current()) return;
    const result = imageModelCandidates(list, new Set(activeCatalog(site).models.map(m => m.id)));
    if (!result.ids.length) throw new Error("上游未返回可用的模型 ID");
    Object.assign(session, result, {open:true});
  } catch (error) {
    if (current()) {
      session.open = true;
      toast("拉取模型列表失败：" + error.message + "，可手动添加模型 ID");
    }
  } finally {
    session.loading = false;
    if (imagePickerFor(site) === session && activeApiType() === site) renderImageModelManageList();
  }
}

function addImageModels(site, ids) {
  const entries = activeCatalog(site).models;
  const existing = new Map(entries.map(m => [m.id, m]));
  const fresh = [...new Set(ids)].filter(id => validImageModelId(id) && (!existing.has(id) || !imageModelEnabled(site, existing.get(id))));
  if (!fresh.length) return 0;
  const store = state.settings.addedImageModels ??= {};
  const added = entries.filter(m => m.userAdded).map(m => m.id);
  const toggles = imageModelToggleStore(site);
  for (const id of fresh) {
    if (!existing.has(id)) added.push(id);
    toggles[id] = true;
  }
  store[site] = added;
  return fresh.length;
}

function refreshImageModels() {
  populateDefaultModelOptions();
  renderImageModelManageList();
  pushHistory();
  renderNodes();
}

function imageModelManageRowHtml(entry, checked) {
  // note 显示在模型名下方独立一行（同对话模型列表，.chat-model-note 块级）
  const noteHtml = entry.note ? `<span class="chat-model-note">${escapeHtml(entry.note)}</span>` : "";
  return `<div class="chat-model-row">`
    + `<label class="check-row compact chat-model-toggle"><input type="checkbox" data-image-model="${escapeHtml(entry.id)}" ${checked ? "checked" : ""}><span>${escapeHtml(entry.label)}${noteHtml}</span></label>`
    + (entry.userAdded ? '<button type="button" class="apikey-btn" data-image-remove="' + escapeHtml(entry.id) + '">移除</button>' : "")
    + `</div>`;
}

function renderImageModelManageList() {
  if (!els.imageModelManageList) return;
  const apiType = activeApiType();
  const entries = activeCatalog(apiType).models;
  const rows = entries.map(entry => imageModelManageRowHtml(entry, imageModelEnabled(apiType, entry))).join("");
  const session = imagePickerFor(apiType);
  const enabled = new Set(entries.filter(m => imageModelEnabled(apiType, m)).map(m => m.id));
  const candidates = session.ids.filter(id => !enabled.has(id));
  const filters = '<div class="chat-model-toolbar"><label class="check-row compact"><input type="checkbox" data-image-show-all>显示全部类型</label><span class="chat-toggle-hint" data-image-count></span></div>'
    + '<p class="setting-desc">按模型信息和名称筛选，可能有遗漏。已启用的模型不重复列出。目录外模型使用站点默认参数，需自行确认支持绘图。</p>';
  const toolbar = `<div class="chat-model-toolbar">
    <button type="button" class="apikey-btn" data-image-fetch ${session.loading ? "disabled" : ""}>${session.loading ? "拉取中…" : "获取模型列表"}</button>
    <button type="button" class="apikey-btn" data-picker-toggle>${session.open ? "收起" : "添加模型"}</button>
    <button type="button" class="apikey-btn" data-image-model-disable-all title="全部取消勾选，再勾选需要的模型">全不选</button>
    <button type="button" class="apikey-btn" data-image-model-reset>恢复默认</button>
  </div>`;
  els.imageModelManageList.innerHTML = toolbar + (session.open ? chatModelPickerHtml(candidates, true, filters) : "") + rows;
  if (session.open) filterModelPicker(els.imageModelManageList.querySelector(".chat-model-picker"));
}

function setImageModelToggle(apiType, id, checked) {
  imageModelToggleStore(apiType)[id] = checked === true;
  populateDefaultModelOptions();
  if (imagePickerFor(apiType).open) renderImageModelManageList();
  pushHistory();
  renderNodes();
}

function renderChatCustomSiteList() {
  if (!els.chatCustomSiteList) return;
  const sites = chatCustomSites();
  if (!sites.length) {
    els.chatCustomSiteList.innerHTML = '<div class="chat-toggle-hint">还没有自定义站点。点击下方按钮添加，可接入本地 Ollama、中转站等任意 OpenAI 兼容服务。</div>';
    return;
  }
  els.chatCustomSiteList.innerHTML = sites.map(site => {
    const modelNames = Array.isArray(site.modelNames) ? site.modelNames : [];
    const fetchedModels = Array.isArray(site.fetchedModels) ? site.fetchedModels : [];
    const pickCandidates = fetchedModels.filter(id => !modelNames.includes(id));
    return `
    <div class="chat-custom-site" data-site-id="${escapeHtml(site.id)}">
      <div class="chat-custom-site-head">
        <input type="text" class="chat-site-name" value="${escapeHtml(site.name || "")}" placeholder="站点名称（如 本地Ollama）" aria-label="站点名称">
        <button type="button" class="apikey-btn danger" data-chat-site-action="delete" title="删除此站点">删除</button>
      </div>
      <label>接口地址（Base URL，填到 /v1 一级）
        <input type="text" class="chat-site-url" value="${escapeHtml(site.baseUrl || "")}" placeholder="例如 http://127.0.0.1:11434/v1">
      </label>
      <label>API Key（可选）
        <input type="password" class="chat-site-key" value="${escapeHtml(chatCustomSiteKey(site.id))}" placeholder="本地服务通常无需填写">
      </label>
      <label>模型名（每行一个）
        <textarea class="chat-site-models" rows="3" placeholder="每行一个模型名">${escapeHtml((Array.isArray(site.modelNames) ? site.modelNames : []).join("\n"))}</textarea>
      </label>
      <div class="chat-picker-foot">${chatModelPickerHtml(pickCandidates, chatCustomPickerOpen.has(site.id))}</div>
      <div class="chat-custom-site-actions">
        <label class="check-row compact"><input type="checkbox" class="chat-site-multimodal" ${site.multimodal === true ? "checked" : ""}><span>支持图片输入（多模态）</span></label>
        <button type="button" class="apikey-btn" data-chat-site-action="fetch">获取模型列表</button>
      </div>
    </div>`;
  }).join("");
}

function renderChatSettingsTab() {
  if (!els.chatSiteSelect) return;
  chatSettingsSite = activeChatSite();
  if (!["apimart", "agtoken", "custom"].includes(chatSettingsSite)) chatSettingsSite = "apimart";
  els.chatSiteSelect.innerHTML = [
    '<option value="apimart">APIMart</option>',
    '<option value="agtoken">AGToken</option>',
    '<option value="custom">自定义站点</option>',
  ].join("");
  els.chatSiteSelect.value = chatSettingsSite;
  renderChatSiteKeyArea();
  renderChatModelToggleList();
  renderChatCustomSiteList();
}

async function saveChatSiteKey() {
  const value = els.chatSiteKeyInput.value.trim();
  const site = chatSettingsSite === "agtoken" ? "agtoken" : "apimart";
  setActiveApiKey(value, site);
  if (desktop) await desktop.saveApiKey(value, site);
  pushHistory();
  renderChatModelToggleList();
  toast(value ? "API Key 已保存" : "API Key 已清除");
}

function renderVideoSettings() {
  const defaults = videoNodeDefaults();
  const entry = videoCatalogEntry(defaults._model);
  if (!entry) return;
  const site = activeVideoSite();
  $("videoSiteSelect").value = site;
  const models = videoCatalogModels();
  const options = models.map(m => [m.id, escapeHtml(m.label)]);
  const durations = entry.durationLimitsByResolution?.[defaults._videoResolution] || entry.durations;
  const field = (key, label, options) => `<label>${label}<select data-video-field="${key}">${selectOptions(options, String(defaults[key]))}</select></label>`;
  $("videoDefaultsCard").innerHTML = [
    videoSiteKeyReady(site) ? "" : '<span class="api-url-hint">请先在 AI 绘图设置中填写该站点的 API 密钥。</span>',
    field("_model", "默认视频模型", options),
    field("_videoResolution", "默认分辨率", entry.resolutions.map(r => [r, r.toUpperCase()])),
    entry.ratios.length ? field("_videoRatio", "默认比例", entry.ratios.map(r => [r, r === "adaptive" ? "自适应" : r])) : "",
    field("_videoDuration", "默认时长", durations.map(d => [String(d), d === -1 ? "智能" : d + " 秒"])),
    entry.audio ? `<label class="check-row"><input type="checkbox" data-video-field="_videoAudio" ${defaults._videoAudio ? "checked" : ""}>默认生成声音</label>` : "",
    `<span class="api-url-hint">${escapeHtml([entry.note, entry.tips].filter(Boolean).join(" "))}</span>`,
  ].join("");
  const rows = orderedVideoModels().filter(m => m.apiType === site).map(m => {
      const id = escapeHtml(m.id);
      const checked = !state.settings.hiddenVideoModels?.includes(m.id);
      const control = m.id === defaults._model ? '<span class="chat-model-default-badge">默认</span>'
        : `<button type="button" class="chat-model-setdefault" data-video-default="${id}" ${models.includes(m) ? "" : "disabled"}>设为默认</button>`;
      return `<div class="chat-model-row" data-video-row="${id}">
        <button type="button" class="material-drag-handle" draggable="true" title="拖动排序" aria-label="拖动排序">⋮⋮</button>
        <label class="check-row compact chat-model-toggle"><input type="checkbox" data-video-toggle="${id}" ${checked ? "checked" : ""}>
        <span>${escapeHtml(m.label)}<span class="chat-model-note">${escapeHtml(m.note || "")}</span></span></label>${control}</div>`;
    }).join("");
  $("videoModelManageList").innerHTML = chatToggleGroupHtml(site === "agtoken" ? "AGToken" : "APIMart", rows, videoSiteKeyReady(site));
}

function bindVideoSettings() {
  const page = $("videoSettingsPage");
  const picker = $("videoSiteSelect");
  const otherSiteIds = ids => (ids || []).filter(id => videoCatalogEntry(id)?.apiType !== picker.value);
  const save = (patch = {}, refresh = false) => {
    const current = videoNodeDefaults();
    const defaults = patch._model && patch._model !== current._model ? videoModelDefaults(videoCatalogEntry(patch._model)) : null;
    const { videoFile, ...values } = videoNodeDefaults({ ...current, ...defaults, ...patch });
    if (!refresh || state.settings.hiddenVideoModels?.includes(state.settings.videoDefaults?._model)) {
      state.settings.videoDefaults = values;
    }
    pushHistory();
    renderVideoSettings();
    if (refresh) renderNodes();
  };
  $("videoModelCardToggle").onclick = event => {
    const hidden = $("videoModelCardBody").classList.toggle("hidden");
    event.currentTarget.setAttribute("aria-expanded", String(!hidden));
  };
  $("videoModelsReset").onclick = () => {
    state.settings.hiddenVideoModels = otherSiteIds(state.settings.hiddenVideoModels);
    state.settings.videoModelOrder = otherSiteIds(state.settings.videoModelOrder);
    save({}, true);
  };
  page.onchange = ({ target }) => {
    if (target === picker) {
      const settings = state.settings;
      const { videoFile, ...current } = videoNodeDefaults();
      settings.videoDefaultsBySite = { ...settings.videoDefaultsBySite, [activeVideoSite()]: current };
      settings.videoSite = picker.value;
      settings.videoDefaults = settings.videoDefaultsBySite[picker.value] || {};
      save({}, true);
      return;
    }
    const { videoField, videoToggle } = target.dataset;
    if (videoField) {
      save({ [videoField]: target.type === "checkbox" ? target.checked : target.value });
    } else if (videoToggle) {
      const hidden = new Set(state.settings.hiddenVideoModels || []);
      if (target.checked) hidden.delete(videoToggle);
      else hidden.add(videoToggle);
      const site = videoCatalogEntry(videoToggle).apiType;
      if (!videoCatalog().models.some(m => m.apiType === site && !hidden.has(m.id))) {
        target.checked = true;
        return toast("每个站点至少保留一个视频模型");
      }
      state.settings.hiddenVideoModels = [...hidden];
      save({}, true);
    }
  };
  const list = $("videoModelManageList");
  list.onclick = ({ target }) => {
    if (target.dataset.videoDefault) save({ _model: target.dataset.videoDefault });
  };
  let source;
  list.ondragstart = event => {
    if (!event.target.matches(".material-drag-handle")) return;
    source = event.target.closest("[data-video-row]");
    event.dataTransfer.setData("text/plain", source.dataset.videoRow);
    event.dataTransfer.effectAllowed = "move";
  };
  list.ondragover = event => {
    const row = event.target.closest("[data-video-row]");
    if (!source || !row || row.parentNode !== source.parentNode) return;
    event.preventDefault();
    if (row === source) return;
    const rect = row.getBoundingClientRect();
    row.parentNode.insertBefore(source, event.clientY > rect.top + rect.height / 2 ? row.nextSibling : row);
  };
  list.ondrop = event => {
    if (!source) return;
    event.preventDefault();
    event.stopPropagation();
    source = null;
    const order = Array.from(list.querySelectorAll("[data-video-row]"), row => row.dataset.videoRow);
    state.settings.videoModelOrder = [...otherSiteIds(state.settings.videoModelOrder), ...order];
    save({}, true);
  };
  list.ondragend = () => {
    if (source) renderVideoSettings();
    source = null;
  };
}

function bindModelSettings() {
  for (const box of els.settings.querySelectorAll("[data-multi-site]")) {
    box.onchange = () => {
      state.settings[box.dataset.multiSite] = box.checked;
      if (box.dataset.multiSite === "chatMultiSite") state.settings.chatSite = chatSettingsSite;
      pushHistory();
      renderNodes();
    };
  }
  bindVideoSettings();
  els.apiTypeSelect.onchange = () => {
    state.settings.apiType = els.apiTypeSelect.value === "agtoken" ? "agtoken" : "apimart";
    console.info("[API类型] 切换为", state.settings.apiType);
    applyApiTypeSettingsUi();
    commitCanvasEdit();
  };
  els.imageModelManageList.addEventListener("input", handleModelPickerEvent);
  els.imageModelManageList.addEventListener("change", event => {
    if (handleModelPickerEvent(event)) return;
    const box = event.target.closest("input[data-image-model]");
    if (!box) return;
    setImageModelToggle(activeApiType(), box.getAttribute("data-image-model"), box.checked);
  });
  els.imageModelManageList.addEventListener("click", event => {
    const target = event.target.closest("button");
    if (!target) return;
    const apiType = activeApiType();
    const session = imagePickerFor(apiType);
    if (target.hasAttribute("data-image-fetch")) return fetchImageModels(apiType);
    if (target.hasAttribute("data-picker-toggle")) {
      session.open = !session.open;
      renderImageModelManageList();
      return;
    }
    if (target.hasAttribute("data-pick-add-selected")) {
      const ids = chatCollectPickerFresh(target.closest(".chat-model-picker"), []);
      if (ids.some(id => !validImageModelId(id))) return toast("请检查模型 ID");
      const count = addImageModels(apiType, ids);
      if (!count) return toast("请勾选模型或输入尚未启用的模型 ID");
      session.open = false;
      toast(`已添加并启用 ${count} 个绘图模型`);
    } else if (target.hasAttribute("data-image-remove")) {
      const id = target.dataset.imageRemove;
      let used = false;
      walkNodes(state.nodes, node => { if (node._model === id) used = true; });
      if (used) return toast("画布中仍有节点使用此模型，可取消勾选隐藏，或先切换节点模型");
      state.settings.addedImageModels[apiType] = state.settings.addedImageModels[apiType].filter(value => value !== id);
      delete imageModelToggleStore(apiType)[id];
    } else if (target.hasAttribute("data-image-model-disable-all")) {
      const store = imageModelToggleStore(apiType);
      activeCatalog(apiType).models.forEach(model => { store[model.id] = false; });
    } else if (target.hasAttribute("data-image-model-reset")) {
      delete state.settings.imageModelToggles?.[apiType];
    } else return;
    refreshImageModels();
  });
  els.imageModelCardToggle.addEventListener("click", () => {
    imageModelCardOpen = !imageModelCardOpen;
    els.imageModelCardToggle.setAttribute("aria-expanded", imageModelCardOpen ? "true" : "false");
    els.imageModelCardBody.classList.toggle("hidden", !imageModelCardOpen);
    if (imageModelCardOpen) renderImageModelManageList();
  });
  if (els.chatSiteSelect) {
    els.chatSiteSelect.addEventListener("change", () => {
      chatSettingsSite = els.chatSiteSelect.value || "apimart";
      state.settings.chatSite = chatSettingsSite;
      pushHistory();
      if (!state.settings.chatMultiSite) renderNodes();
      chatBuiltinPickerOpen = false;
      renderChatSiteKeyArea();
      renderChatModelToggleList();
    });
    // 输入即生效：只写运行时 state + 刷新模型列表启停（不压历史、不落 secrets）；
    // 失焦或点「保存」才走 saveChatSiteKey 持久化，避免每个击键都加密写盘
    els.chatSiteKeyInput.addEventListener("input", () => {
      setActiveApiKey(els.chatSiteKeyInput.value.trim(), chatSettingsSite);
      renderChatModelToggleList();
    });
    els.chatSiteKeyInput.addEventListener("change", saveChatSiteKey);
    els.chatSiteKeySaveBtn.addEventListener("click", saveChatSiteKey);
    els.chatSiteKeyClearBtn.addEventListener("click", () => {
      els.chatSiteKeyInput.value = "";
      saveChatSiteKey();
    });
    els.chatModelCardToggle.addEventListener("click", () => {
      chatModelCardOpen = !chatModelCardOpen;
      els.chatModelCardToggle.setAttribute("aria-expanded", chatModelCardOpen ? "true" : "false");
      els.chatModelCardBody.classList.toggle("hidden", !chatModelCardOpen);
    });
    els.chatModelToggleList.addEventListener("change", event => {
      const input = event.target.closest("input[data-chat-model]");
      if (!input || input.disabled) return;
      const modelId = input.getAttribute("data-chat-model");
      const set = new Set(Array.isArray(state.settings.chatDisabledModels) ? state.settings.chatDisabledModels : []);
      if (input.checked) set.delete(modelId); else set.add(modelId);
      state.settings.chatDisabledModels = [...set];
      pushHistory();
      renderNodes();
    });
    els.chatModelToggleList.addEventListener("click", async event => {
      // 设为默认:新建对话节点与模型失效回退都优先用此模型(settings.chatDefaultModel)
      const setDefaultButton = event.target.closest("[data-chat-model-setdefault]");
      if (setDefaultButton && !setDefaultButton.disabled) {
        state.settings.chatDefaultModel = setDefaultButton.getAttribute("data-chat-model-setdefault") || "";
        commitChatModels();
        toast("已设为对话默认模型，新建对话节点将默认使用它");
        return;
      }
      // 内置站点行删除：从 chatSiteModels 列表移除（首次操作会把目录默认物化成显式列表）
      const deleteButton = event.target.closest("[data-chat-model-delete]");
      if (deleteButton && chatSettingsSite !== "custom") {
        const modelId = deleteButton.getAttribute("data-chat-model-delete");
        const site = chatSettingsSite;
        if (!state.settings.chatSiteModels || typeof state.settings.chatSiteModels !== "object") state.settings.chatSiteModels = {};
        state.settings.chatSiteModels[site] = chatBuiltinModelIds(site).filter(item => item !== modelId);
        state.settings.chatDisabledModels = (state.settings.chatDisabledModels || []).filter(item => item !== chatChoiceId(site, modelId));
        commitChatModels();
        return;
      }
      if (chatSettingsSite !== "custom" && handleChatPickerClick(event.target, chatSettingsSite)) return;
      // 全不选：当前列表全部取消勾选（黑名单整体加入），方便先清空再挑需要的
      const disableAll = event.target.closest("[data-chat-model-disable-all]");
      if (disableAll && chatSettingsSite !== "custom") {
        const set = new Set(state.settings.chatDisabledModels || []);
        chatBuiltinModelIds(chatSettingsSite).forEach(id => set.add(chatChoiceId(chatSettingsSite, id)));
        state.settings.chatDisabledModels = [...set];
        commitChatModels();
        return;
      }
      const resetButton = event.target.closest("[data-chat-model-reset]");
      if (resetButton && chatSettingsSite !== "custom") {
        if (state.settings.chatSiteModels) delete state.settings.chatSiteModels[chatSettingsSite];
        commitChatModels();
        return;
      }
      const fetchButton = event.target.closest("[data-chat-site-fetch]");
      if (fetchButton) await fetchChatSiteModels(fetchButton.getAttribute("data-chat-site-fetch"));
    });
    els.chatModelToggleList.addEventListener("keydown", event => {
      if (event.key !== "Enter" || !event.target.classList.contains("chat-picker-manual-input")) return;
      event.preventDefault();
      const panel = event.target.closest(".chat-model-picker");
      if (panel) chatAddPicked(chatSettingsSite, panel);
    });
    els.chatModelToggleList.addEventListener("change", handleModelPickerEvent);
    els.chatModelToggleList.addEventListener("input", handleModelPickerEvent);
    // 输入时只更新内存。提交时才持久化密钥、记录历史和刷新站点。
    async function updateCustomChatSite(event) {
      const {target} = event;
      const card = target.closest(".chat-custom-site");
      const site = card && chatCustomSiteById(card.getAttribute("data-site-id"));
      if (!site) return;
      const commit = event.type === "change";
      if (handleModelPickerEvent(event)) return;
      if (commit && target.classList.contains("chat-site-multimodal")) {
        site.multimodal = target.checked === true;
        pushHistory();
        renderChatModelToggleList();
        return;
      }
      if (target.classList.contains("chat-site-name")) site.name = target.value;
      else if (target.classList.contains("chat-site-url")) site.baseUrl = target.value.trim();
      else if (target.classList.contains("chat-site-models")) site.modelNames = target.value.split(/\r?\n/).map(item => item.trim()).filter(Boolean);
      else if (target.classList.contains("chat-site-key")) {
        state.settings.chatCustomKeys = state.settings.chatCustomKeys && typeof state.settings.chatCustomKeys === "object" ? state.settings.chatCustomKeys : {};
        state.settings.chatCustomKeys[site.id] = target.value.trim();
        if (commit && desktop) await desktop.saveApiKey(state.settings.chatCustomKeys[site.id], `chatcustom:${site.id}`);
      }
      if (!commit) return;
      pushHistory();
      renderChatModelToggleList();
      if (!target.classList.contains("chat-site-key")) renderChatSettingsTab();
    }
    els.chatCustomSiteList.addEventListener("input", updateCustomChatSite);
    els.chatCustomSiteList.addEventListener("change", updateCustomChatSite);
    els.chatCustomSiteList.addEventListener("click", async event => {
      const card = event.target.closest(".chat-custom-site");
      const site = card ? chatCustomSiteById(card.getAttribute("data-site-id")) : null;
      if (!site) return;
      if (handleChatPickerClick(event.target, site)) return;
      const button = event.target.closest("[data-chat-site-action]");
      if (!button) return;
      if (button.getAttribute("data-chat-site-action") === "delete") {
        state.settings.chatCustomSites = chatCustomSites().filter(item => item.id !== site.id);
        if (state.settings.chatCustomKeys) delete state.settings.chatCustomKeys[site.id];
        chatCustomPickerOpen.delete(site.id);
        if (desktop) await desktop.saveApiKey("", `chatcustom:${site.id}`);
        pushHistory();
        renderChatSettingsTab();
        renderNodes();
        toast("已删除自定义站点，使用它的对话节点已回退默认模型");
      } else if (button.getAttribute("data-chat-site-action") === "fetch") {
        await fetchChatSiteModels(site, card);
      }
    });
    els.chatAddCustomSiteBtn.addEventListener("click", () => {
      const site = { id: uid("cs"), name: "", baseUrl: "", modelNames: [], multimodal: false };
      state.settings.chatCustomSites = [...chatCustomSites(), site];
      state.settings.chatSite = "custom";
      pushHistory();
      chatSettingsSite = "custom";
      renderChatSettingsTab();
      // 新卡片的名称输入框直接聚焦，减少一次点击
      els.chatCustomSiteList.querySelector(`.chat-custom-site[data-site-id="${CSS.escape(site.id)}"] .chat-site-name`)?.focus();
    });
  }
}
