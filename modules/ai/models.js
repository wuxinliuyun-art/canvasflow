function isImage25StandardModel(model) {
  return model === "gpt-image-2.5";
}

// ---- 模型目录（model-catalog.js）访问层：模型列表/画质档/分辨率档均由目录驱动 ----
function activeApiType() {
  const value = state.settings.apiType;
  return value === "agtoken" ? "agtoken" : "apimart";
}

function validImageModelId(id) {
  return typeof id === "string" && id.length > 0 && id.length <= 256 && id === id.trim()
    && !/[\x00-\x1f<>"'&\x7f]/.test(id) && !(id in Object.prototype)
    && !/^(?:nano-banana-pro|gemini-3-pro-image-preview(?:-official)?)$/i.test(id);
}

function activeCatalog(apiType = activeApiType()) {
  const fallback = {
    defaultModel: "gpt-image-2.5-flare",
    models: [
      { id: "gpt-image-2", label: "GPT Image 2（ext · 便宜）", quality: false, qualities: [], resolutions: ["1k", "2k", "4k"], sizes: ["1:1", "auto", "3:2", "2:3", "4:3", "3:4", "5:4", "4:5", "16:9", "9:16", "2:1", "1:2", "3:1", "1:3", "21:9", "9:21"] },
      { id: "gpt-image-2.5-flare", label: "GPT Image 2.5 Flare（快速）", quality: false, qualities: [], resolutions: ["1k", "2k", "4k"], sizes: ["1:1", "auto", "3:2", "2:3", "4:3", "3:4", "5:4", "4:5", "16:9", "9:16", "21:9"] },
      { id: "gpt-image-2.5-sunburst", label: "GPT Image 2.5 Sunburst（质量）", quality: false, qualities: [], resolutions: ["1k", "2k", "4k"], sizes: ["1:1", "auto", "3:2", "2:3", "4:3", "3:4", "5:4", "4:5", "16:9", "9:16", "21:9"] },
      { id: "gemini-3.1-flash-image-preview", label: "Nano Banana 2", quality: false, qualities: [], resolutions: ["1k", "2k", "4k"], sizes: ["1:1", "auto", "3:2", "2:3", "4:3", "3:4", "5:4", "4:5", "16:9", "9:16", "2:1", "1:2", "3:1", "1:3", "21:9", "9:21"] },
    ],
  };
  const catalog = (window.CANVASFLOW_MODEL_CATALOG || {})[apiType];
  const base = catalog && Array.isArray(catalog.models) && catalog.models.length ? catalog : fallback;
  const added = state.settings.addedImageModels?.[apiType];
  if (!Array.isArray(added) || !added.length) return base;
  const known = new Set(base.models.map(model => model.id));
  const extras = [...new Set(added)].filter(id => validImageModelId(id) && !known.has(id)).map(id => ({
    id, label: id, userAdded: true, quality: false, qualities: [], resolutions: ["auto"], sizes: ["auto"],
    note: "使用站点默认参数，绘图及参考图支持待验证。",
  }));
  return { ...base, models: [...base.models, ...extras] };
}

// ---- AI绘图设置「模型管理」卡（2026-11-19，镜像 AI对话页签同款设计）----
// settings.imageModelToggles[apiType][modelId] = true|false 勾选覆盖；缺省 = !entry.hidden。
// 官渠系/2.6 系等 hidden 条目不进绘图下拉，在「模型管理」卡勾选后经 catalogModels() 进下拉视图。
// activeCatalog 本身不过滤：normalize/modelCatalogEntry 对 hidden 与被取消勾选的模型仍然认可——
// 提交层固定路由（gpt-image-2 2K → 官渠）与渠道兜底切换后的节点不能被归一化回退。
function imageModelEnabled(apiType, entry) {
  const map = state.settings.imageModelToggles?.[apiType];
  const flag = map && typeof map === "object" ? map[entry.id] : undefined;
  return flag === undefined ? !entry.hidden : flag === true;
}

function modelCatalogEntry(model, apiType = activeApiType()) {
  return activeCatalog(apiType).models.find(item => item.id === model) || null;
}

// PR-5 图片批注：模型参考图上限只采信目录里来源明确的 maxImages 声明（如 APIMart 文档 image_urls ≤16、Nano Banana 3 ≤14）。
// 未声明的模型视为上限未知 → 返回 0，发送准备将保守跳过定位图（仅坐标说明提交），不把任何历史数值当作通用模型能力。
function annotationModelImageLimit(settings) {
  const entry = modelCatalogEntry(settings?._model, settings?._apiType || activeApiType());
  return Number.isFinite(entry?.maxImages) && entry.maxImages > 0 ? entry.maxImages : 0;
}

function catalogModels() {
  // 「模型管理」勾选视图：官方下拉只出勾选启用的模型（hidden 条目默认不勾选）
  return activeCatalog().models.filter(model => imageModelEnabled(activeApiType(), model));
}

// ---- 拓展（扩展服务 + 拓展节点）----
// 拓展 = 拓展文件夹里遵守《拓展脚本规范.md》的文件夹工具，由扩展服务扫描并通过
// HTTP 暴露；画布里表现为 tool-node，执行时把上游图片发给服务、结果回画布。

function activeApiKey(apiType = activeApiType()) {
  return apiType === "agtoken" ? (state.settings.agtokenApiKey || "") : (state.settings.apiKey || "");
}

function setActiveApiKey(value, site = activeApiType()) {
  updateSetting(site === "agtoken" ? "agtokenApiKey" : "apiKey", value);
}

function image25ExtVersion(model) {
  if (model === "gpt-image-2.5-flare") return "flare";
  if (model === "gpt-image-2.5-sunburst") return "sunburst";
  return "";
}

function isImage25ExtModel(model) {
  return Boolean(image25ExtVersion(model));
}

function modelSupportsQuality(model, site) {
  return Boolean(modelCatalogEntry(model, site)?.quality);
}

// AI 对话（chat）节点：模型目录与工具函数。对话与绘图是两套目录、两套网关格式，互不回退。
// 下拉只显示已填 key 的站点：只填一家只出该站点模型,两家都填才全部显示;都没填时不显示模型，提示填写 API Key。
// 自定义 OpenAI 兼容站点存 settings.chatCustomSites，key 存 settings.chatCustomKeys（按站点 id；
// 落盘剥离、桌面模式经 secrets "chatcustom:<siteId>" 槽持久化）；模型 id 形如 "custom:<siteId>:<modelName>"。
function chatCustomSites() {
  const sites = state?.settings?.chatCustomSites;
  if (!Array.isArray(sites)) return [];
  return sites.filter(site => site && site.id && typeof site.baseUrl === "string");
}

function chatCustomSiteById(siteId) {
  return chatCustomSites().find(site => site.id === siteId) || null;
}

function chatCustomSiteKey(siteId) {
  const keys = state?.settings?.chatCustomKeys;
  return keys && typeof keys === "object" ? String(keys[siteId] || "").trim() : "";
}

function chatModelEnabled(modelId) {
  const disabled = state?.settings?.chatDisabledModels;
  return !(Array.isArray(disabled) && disabled.includes(modelId));
}

// 分站点默认对话模型：只填一家的 key 时新建对话节点取该站默认（目录 siteDefaults）；
// 两家都填或都没填返回空串（调用方落回目录全局 defaultModel）。
// settings.chatDefaultModel（用户显式设置的默认模型）优先级更高，由调用方先行判断。
// 站点物化列表里删掉了默认模型时同样返回空串，避免默认指向不可见模型。
function chatDefaultModelForSite() {
  const defaults = window.CANVASFLOW_CHAT_CATALOG?.siteDefaults || {};
  const apimartReady = chatSiteKeyReady("apimart");
  const agtokenReady = chatSiteKeyReady("agtoken");
  if (apimartReady !== agtokenReady) {
    const site = apimartReady ? "apimart" : "agtoken";
    const fallback = String(defaults[site] || "").trim();
    return fallback && chatBuiltinModelIds(site).includes(fallback) ? fallback : "";
  }
  return "";
}

// 内置站点的模型列表：settings.chatSiteModels[site] 有值（拉取/手动编辑过的）用之，
// 否则用目录默认（非 hidden）。拉取与手动增删只改这份列表，勾选开关仍走 chatDisabledModels。
function chatSiteKeyReady(site) {
  return String((site === "agtoken" ? state?.settings?.agtokenApiKey : state?.settings?.apiKey) || "").trim().length > 0;
}

function chatBuiltinModelIds(site) {
  const explicit = state?.settings?.chatSiteModels?.[site];
  if (Array.isArray(explicit)) return explicit.map(item => String(item || "").trim()).filter(Boolean);
  return (window.CANVASFLOW_CHAT_CATALOG?.models || [])
    .filter(model => model.apiType === site && !model.hidden)
    .map(model => model.id);
}

function chatSiteModelsCustomized(site) {
  return Array.isArray(state?.settings?.chatSiteModels?.[site]);
}

function chatBuiltinModelEntry(site, modelId) {
  const known = (window.CANVASFLOW_CHAT_CATALOG?.models || []).find(model => model.id === modelId && model.apiType === site);
  if (known) return known;
  // 拉取/手动添加的未知模型：默认纯文本（多模态未知时不发参考图，安全侧）
  return { id: modelId, label: modelId, apiType: site, multimodal: false };
}

// 自定义站点派生模型条目：就绪条件 = baseUrl + 至少一个模型名（key 可选，本地服务通常无需 key）
function chatCustomModels() {
  const models = [];
  for (const site of chatCustomSites()) {
    const baseUrl = String(site.baseUrl || "").trim();
    const names = Array.isArray(site.modelNames) ? site.modelNames.map(item => String(item || "").trim()).filter(Boolean) : [];
    if (!baseUrl || !names.length) continue;
    const siteLabel = String(site.name || "").trim() || "自定义站点";
    for (const name of names) {
      models.push({
        id: `custom:${site.id}:${name}`,
        label: `${siteLabel}·${name}`,
        apiType: "custom",
        multimodal: site.multimodal === true,
        model: name,
        siteId: site.id,
      });
    }
  }
  return models;
}

function activeChatSite() {
  const site = state.settings.chatSite;
  if (["apimart", "agtoken", "custom"].includes(site)) return site;
  const preferred = state.settings.chatDefaultModel;
  if (preferred && parseCustomChatModelId(preferred)) return "custom";
  if (preferred?.startsWith("builtin:agtoken:") && chatSiteKeyReady("agtoken")) return "agtoken";
  const ready = ["agtoken", "apimart"].filter(chatSiteKeyReady);
  return ready.find(s => chatBuiltinModelIds(s).includes(preferred)) || ready[0] || (chatCustomModels().length ? "custom" : "agtoken");
}

function chatChoiceId(site, id) {
  return site === "agtoken" && chatBuiltinModelIds("apimart").includes(id) ? "builtin:agtoken:" + id : id;
}

function chatCatalogModels() {
  const single = state.settings.chatMultiSite ? "" : activeChatSite();
  const out = [];
  const seen = new Set();
  for (const site of ["apimart", "agtoken"]) {
    if ((single && single !== site) || !chatSiteKeyReady(site)) continue;
    for (const id of chatBuiltinModelIds(site)) {
      const choice = chatChoiceId(site, id);
      if (seen.has(choice)) continue;
      seen.add(choice);
      const entry = chatBuiltinModelEntry(site, id);
      if (chatModelEnabled(choice)) out.push({ ...entry, id: choice, model: id });
    }
  }
  if (single && single !== "custom") return out;
  for (const model of chatCustomModels()) {
    if (seen.has(model.id)) continue;
    seen.add(model.id);
    if (chatModelEnabled(model.id)) out.push(model);
  }
  return out;
}

function parseCustomChatModelId(modelId) {
  const raw = String(modelId || "");
  if (!raw.startsWith("custom:")) return null;
  const rest = raw.slice("custom:".length);
  const sep = rest.indexOf(":");
  if (sep <= 0) return null;
  const siteId = rest.slice(0, sep);
  const modelName = rest.slice(sep + 1).trim();
  if (!siteId || !modelName) return null;
  const site = chatCustomSiteById(siteId);
  if (!site) return null;
  const siteLabel = String(site.name || "").trim() || "自定义站点";
  return {
    id: raw,
    label: `${siteLabel}·${modelName}`,
    apiType: "custom",
    multimodal: site.multimodal === true,
    model: modelName,
    siteId,
  };
}

function chatModelEntry(modelId) {
  if (String(modelId).startsWith("builtin:agtoken:")) {
    const id = modelId.slice("builtin:agtoken:".length);
    return chatSiteKeyReady("agtoken") && chatBuiltinModelIds("agtoken").includes(id)
      ? { ...chatBuiltinModelEntry("agtoken", id), id: modelId, model: id } : null;
  }
  const custom = parseCustomChatModelId(modelId);
  if (custom) return custom;
  const raw = String(modelId || "");
  // 先查两站点的当前列表（覆盖拉取/手动添加的非目录模型）
  for (const site of ["apimart", "agtoken"]) {
    if (chatBuiltinModelIds(site).includes(raw)) {
      return chatSiteKeyReady(site) ? chatBuiltinModelEntry(site, raw) : null;
    }
  }
  // 目录兜底（含 hidden：老节点存量模型不受列表重构影响）
  const model = (window.CANVASFLOW_CHAT_CATALOG?.models || []).find(item => item.id === modelId) || null;
  if (!model) return null;
  return chatSiteKeyReady(model.apiType) ? model : null;
}
