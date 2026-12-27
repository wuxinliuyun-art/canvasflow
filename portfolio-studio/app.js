'use strict';
/* Portfolio Studio 前端
 * 视图：设置 / 参考图库 / 作品集（结构与生成合并）/ 预览导出
 * 绘图通道：经本机 server → CanvasFlow MCP（桌面桥免 key，node 服务需 key）。
 * 结果历史：每页每次生成都入历史，可切换"当前使用"的那张（预览/PDF 用当前张）。
 */

/* ================= 工具函数 ================= */

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function fmt(str, map) {
  return String(str || '').replace(/\{(\w+)\}/g, (m, k) => (map && map[k] != null ? map[k] : m));
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

async function api(path, opts) {
  opts = opts || {};
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers: opts.body ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.body
  });
  let data = null;
  try { data = await res.json(); } catch (e) { /* 空 or 非 JSON */ }
  if (!res.ok) throw new Error((data && data.error) || ('HTTP ' + res.status));
  return data;
}

let toastTimer = null;
function toast(msg, ms) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms || 2600);
}

function refImageUrl(p) { return '/api/ref-image?path=' + encodeURIComponent(p); }
function dataImageUrl(p) { return '/api/data-image?path=' + encodeURIComponent(p); }
/* 参考库里的图走 ref-image，数据目录（生成结果/产品图）走 data-image */
function anyImageUrl(p) {
  const root = state && state.refLibrary && state.refLibrary.rootPath;
  return root && String(p).startsWith(root) ? refImageUrl(p) : dataImageUrl(p);
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error('图片加载失败：' + url));
    im.src = url;
  });
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

function downloadBlob(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
}

/* 拖拽排序：容器内 itemSelector 元素按拖放结果重排（stopPropagation 防止内外两层同时响应） */
function enableDrag(container, itemSelector, onReorder, insertionLine = false) {
  if (insertionLine) {
    let from = -1;
    const items = () => Array.from(container.querySelectorAll(itemSelector));
    const clear = () => items().forEach(el => el.classList.remove('drop-before', 'drop-after'));
    const position = y => {
      const all = items();
      const index = all.findIndex(el => { const box = el.getBoundingClientRect(); return y < box.top + box.height / 2; });
      return index < 0 ? all.length : index;
    };
    container.addEventListener('dragstart', e => {
      const item = e.target.closest(itemSelector);
      if (!item) return;
      from = items().indexOf(item);
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', item.dataset.id || String(from));
      e.stopPropagation();
    });
    container.addEventListener('dragover', e => {
      if (from < 0) return;
      e.preventDefault(); e.stopPropagation(); clear();
      const all = items();
      const slot = position(e.clientY);
      if (slot === from || slot === from + 1) return;
      if (slot < all.length) all[slot].classList.add('drop-before');
      else if (all.length) all[all.length - 1].classList.add('drop-after');
      e.dataTransfer.dropEffect = 'move';
    });
    container.addEventListener('dragleave', e => {
      if (!container.contains(e.relatedTarget)) clear();
    });
    container.addEventListener('drop', e => {
      if (from < 0) return;
      e.preventDefault(); e.stopPropagation();
      const slot = position(e.clientY);
      const to = slot > from ? slot - 1 : slot;
      const source = from;
      from = -1; clear();
      if (source !== to) onReorder(source, to);
    });
    container.addEventListener('dragleave', e => {
      if (!e.relatedTarget || !container.contains(e.relatedTarget)) clear();
    });
    container.addEventListener('drop', e => {
      if (from < 0) return;
      e.preventDefault(); e.stopPropagation();
      const slot = position(e.clientY);
      const to = slot > from ? slot - 1 : slot;
      const original = from;
      from = -1; clear();
      if (to !== original) onReorder(original, to);
    });
    container.addEventListener('dragend', () => { from = -1; clear(); });
    return;
  }
  let dragIdx = -1;
  container.addEventListener('dragstart', (e) => {
    const item = e.target.closest(itemSelector);
    if (!item) return;
    dragIdx = Array.from(container.querySelectorAll(itemSelector)).indexOf(item);
    e.dataTransfer.effectAllowed = 'move';
    e.stopPropagation();
  });
  container.addEventListener('dragover', (e) => {
    const item = e.target.closest(itemSelector);
    if (!item || dragIdx < 0) return;
    e.preventDefault();
    e.stopPropagation();
    container.querySelectorAll(itemSelector).forEach((el) => el.classList.remove('drag-over'));
    item.classList.add('drag-over');
  });
  container.addEventListener('dragleave', (e) => {
    const item = e.target.closest(itemSelector);
    if (item) item.classList.remove('drag-over');
  });
  container.addEventListener('drop', (e) => {
    const item = e.target.closest(itemSelector);
    if (!item || dragIdx < 0) return;
    e.preventDefault();
    e.stopPropagation();
    const items = Array.from(container.querySelectorAll(itemSelector));
    const toIdx = items.indexOf(item);
    container.querySelectorAll(itemSelector).forEach((el) => el.classList.remove('drag-over'));
    if (toIdx !== dragIdx) onReorder(dragIdx, toIdx);
    dragIdx = -1;
  });
}

/* ================= 常量 ================= */

const SECTIONS = window.PORTFOLIO_SECTIONS;
const SECTION_MAP = Object.fromEntries(SECTIONS.map((s) => [s.type, s]));
const PRODUCT_SECTIONS = window.PORTFOLIO_PRODUCT_SECTIONS;
const FIXED_PAGES = window.PORTFOLIO_FIXED_PAGES;
const TPL = window.PORTFOLIO_TEMPLATES;
const CATALOG = window.PORTFOLIO_MODEL_CATALOG;
const RESEARCH_SECTIONS = window.PORTFOLIO_RESEARCH_SECTIONS;
const RESEARCH_CATEGORIES = window.PORTFOLIO_RESEARCH_CATEGORIES;
const RESEARCH_PROJECT_FIELDS = window.PORTFOLIO_RESEARCH_PROJECT_FIELDS;
const RESEARCH_FORMATS = window.PORTFOLIO_RESEARCH_FORMATS;

function modelDef(s) {
  const list = CATALOG[s.apiType] || [];
  return list.find((m) => m.id === s.model) || list[0] || { id: s.model, qualities: [], resolutions: ['1k'], ratios: ['3:4', '1:1', '16:9', '9:16'] };
}

/* ================= 状态 ================= */

let state = null;
let saveTimer = null;
let svcStatus = null;   // /api/canvasflow-status 最近一次结果 { serviceReachable, mode, needsApiKey }

function persist(immediate) {
  $('#save-indicator').textContent = '保存中…';
  clearTimeout(saveTimer);
  const doSave = async () => {
    try {
      await api('/api/state', { method: 'POST', body: JSON.stringify(state) });
      $('#save-indicator').textContent = '已保存';
    } catch (e) {
      $('#save-indicator').textContent = '保存失败';
      toast('保存失败：' + e.message);
    }
    setTimeout(() => { $('#save-indicator').textContent = ''; }, 1500);
  };
  if (immediate) doSave();
  else saveTimer = setTimeout(doSave, 600);
}

function uid() { return 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

function registerCustomSection(sec) {
  if (sec.custom) SECTION_MAP[sec.type] = { type: sec.type, name: sec.name || '自定义内容', phase: (SECTION_MAP[sec.baseType] || {}).phase || '调研' };
}
function addCustomPage(pid, name, baseType) {
  const product = productById(pid);
  if (!product || !name.trim()) return null;
  const sec = { type: 'custom_' + uid(), name: name.trim(), baseType, custom: true, enabled: true, layoutRestore: true, copy: {title: name.trim(), content: '', manual: true} };
  product.sections.push(sec); registerCustomSection(sec);
  return 'p:' + pid + ':' + sec.type;
}

function newProduct() {
  return {
    id: uid(),
    name: '',
    theme: '',
    useProjectStyle: false,
    projectStylePath: '',
    sections: SECTIONS.map((s) => ({
      type: s.type,
      enabled: false,
      layoutRestore: true,
      copy: { title: '', content: '', manual: false }
    }))
  };
}

/* 旧数据兼容：结果 imagePath → history 数组；有改动时返回 true，启动后立即回写一次 */
function migrateState(st) {
  let changed = false;
  if (!st.fixedCopy) { st.fixedCopy = {}; changed = true; }
  if (!st.introForm) { st.introForm = defaultIntroForm(); changed = true; }
  if (typeof st.tocProductRefs !== 'boolean') { st.tocProductRefs = false; changed = true; }
  if (!st.pageRefDeltas) { st.pageRefDeltas = {}; changed = true; }
  /* 画质默认迁移：旧默认 high 一次性改为 medium（之后手动选 high 不受影响） */
  if (st.settings.__qMigrated !== true) {
    if (st.settings.quality === 'high') { st.settings.quality = 'medium'; }
    st.settings.__qMigrated = true;
    changed = true;
  }
  if (!st.settings.binding) { st.settings.binding = 'none'; changed = true; }
  if (!st.pageResults) { st.pageResults = {}; changed = true; }
  if (!st.productImages) { st.productImages = {}; changed = true; }
  if (!st.settings.aspectRatio) { st.settings.aspectRatio = '3:4'; changed = true; }
  /* 浏览模式恒为 flip（竖版列表已移除，仅保留字段兼容旧数据） */
  st.viewMode = 'flip';
  /* 调研框架（可选步骤）：默认取模板 22 板块，用户勾选/排序/编辑后存于 state */
  if (!st.research || !Array.isArray(st.research.sections)) {
    st.research = { project: {}, sections: RESEARCH_SECTIONS.map((s, i) => Object.assign({ id: 'rs' + (i + 1), selected: Boolean(s.required), enabled: true, custom: false }, s)) };
    changed = true;
  }
  if (!st.research.project || typeof st.research.project !== 'object') { st.research.project = {}; changed = true; }
  /* 一次性清洗：内容文案里误粘贴的调研「输出格式要求…」段（此前把调研提问词粘进文案会带入） */
  const cleanCopies = (copy) => {
    if (!copy || !copy.content) return;
    const cleaned = stripResearchRules(copy.content);
    if (cleaned !== copy.content) { copy.content = cleaned; changed = true; }
  };
  for (const p of st.products || []) for (const sec of p.sections || []) cleanCopies(sec.copy);
  for (const fc of Object.values(st.fixedCopy || {})) cleanCopies(fc);
  for (const pr of Object.values(st.pageResults || {})) {
    if (!pr.promptOverride) continue;
    const cleaned = stripResearchRules(pr.promptOverride);
    if (cleaned !== pr.promptOverride) { pr.promptOverride = cleaned; changed = true; }
  }
  if (st.research.version !== 2) {
    // 保留旧章节及人工编辑；用户可随时切回旧草稿。
    st.research.legacySections = st.research.sections;
    st.research.sections = newResearchSections();
    st.research.version = 2;
    changed = true;
  }
  // 清理开发过程中重复的未编辑样本入口；保留任何人工修改。
  const duplicateSample = {"title": "在售产品样本归纳（资料具备后）", "category": "产品与设计研究", "purpose": "基于用户提供或外部 Agent 收集的真实产品样本，归纳可核对的设计特征。", "content": "先列样本型号、详情页链接、图片和采集日期，再提取功能、布局、造型及 CMF 特征。材料、工艺与结构需明确证据；无样本时仅列资料采集要求。", "method": "逐样本提取、横向比较；区分页面明确标注、图片观察与分析推断。", "output": "样本证据表、共性与差异、样本局限和待验证问题；不直接宣称行业设计趋势。"};
  if (st.research.sections.some(s => s.title === '在售产品样本归纳（待资料）')) {
    const count = st.research.sections.length;
    st.research.sections = st.research.sections.filter(s => s.custom || !Object.keys(duplicateSample).every(k => s[k] === duplicateSample[k]));
    if (count !== st.research.sections.length) changed = true;
  }
  if (!Array.isArray(st.research.formats)) { st.research.formats = []; changed = true; }
  for (const key of ['sections', 'legacySections']) {
    for (const section of st.research[key] || []) {
      if (!section.custom && ['痛点与现有替代办法', '痛点与现有替代方法'].includes(section.title)) {
        const updated = RESEARCH_SECTIONS.find(s => s.title === '使用痛点');
        if (updated) { Object.assign(section, updated); changed = true; }
      }
      const revised = RESEARCH_SECTIONS.find(s => s.title === section.title && s.promptVersion === 3);
      if (!section.custom && revised && section.promptVersion !== 3) {
        Object.assign(section, revised); changed = true;
      }
      if (!section.custom && ['代表竞品', '价格分布', '使用场景'].includes(section.title) && section.promptVersion !== 2) {
        const updated = RESEARCH_SECTIONS.find(s => s.title === section.title);
        if (updated) { Object.assign(section, updated, { selected: section.selected }); changed = true; }
      }
      if (!section.custom && section.title === '品类现状') {
        const updated = RESEARCH_SECTIONS.find(s => s.title === '市场容量及销售数据');
        if (updated) { Object.assign(section, updated); changed = true; }
      }
    }
  }
  const removedResearchTitles = ['技术原理', '产品类型', '安全规范', '制造工艺', '成本与尺寸限制', '待验证问题'];
  for (const key of ['sections', 'legacySections']) {
    if (!Array.isArray(st.research[key])) continue;
    const kept = st.research[key].filter(s => s.custom || !removedResearchTitles.includes(s.title));
    if (kept.length !== st.research[key].length) { st.research[key] = kept; changed = true; }
  }
  for (const pr of Object.values(st.pageResults)) {
    if (pr.imagePath && !Array.isArray(pr.history)) {
      pr.history = [{ imagePath: pr.imagePath, prompt: pr.prompt || '', model: pr.model || '', at: pr.at || Date.now() }];
      delete pr.imagePath;
      changed = true;
    }
    if (!pr.history) { pr.history = []; changed = true; }
    if (typeof pr.currentIndex !== 'number') { pr.currentIndex = Math.max(0, pr.history.length - 1); changed = true; }
  }
  for (const pi of Object.values(st.productImages)) {
    if (pi.imagePath && !Array.isArray(pi.history)) {
      pi.history = [{ imagePath: pi.imagePath, prompt: pi.prompt || '', at: pi.at || Date.now() }];
      delete pi.imagePath;
      changed = true;
    }
    if (!pi.history) { pi.history = []; changed = true; }
    if (typeof pi.currentIndex !== 'number') { pi.currentIndex = Math.max(0, pi.history.length - 1); changed = true; }
  }
  for (const p of st.products || []) for (const sec of p.sections || []) registerCustomSection(sec);
  st.__migrated = changed;
  return st;
}

/* ================= 页面模型 ================= */

/* 页面枚举：includeDisabled=false 只列启用页（作品集实际页序，预览/导出/生成全部用它）；
 * true 连同未启用页一起列（翻页模式目录用，未启用页置灰仍可查看与勾选）。
 * 页序完全由结构决定（固定页 → 产品顺序×板块顺序 → 封底），竖版翻版一致 */
function canonicalPages(includeDisabled) {
  const list = [];
  const fixedOn = (k) => includeDisabled || state.structure[k];
  if (fixedOn('cover')) list.push({ key: 'cover', pageType: 'cover', name: FIXED_PAGES.cover.name });
  if (fixedOn('intro')) list.push({ key: 'intro', pageType: 'intro', name: FIXED_PAGES.intro.name });
  if (fixedOn('toc')) list.push({ key: 'toc', pageType: 'toc', name: FIXED_PAGES.toc.name });
  for (const p of state.products) {
    for (const sec of p.sections) {
      if (!includeDisabled && !sec.enabled) continue;
      list.push({
        key: 'p:' + p.id + ':' + sec.type,
        pageType: 'section',
        sectionType: sec.type,
        productId: p.id,
        name: SECTION_MAP[sec.type].name,
        productName: p.name
      });
    }
  }
  if (fixedOn('backcover')) list.push({ key: 'backcover', pageType: 'backcover', name: FIXED_PAGES.backcover.name });
  return list;
}

function computePageOrder() { return canonicalPages(false); }

function pageResult(key) { return state.pageResults[key] || (state.pageResults[key] = { status: 'idle', history: [], currentIndex: 0 }); }

function currentImagePath(key) {
  const pr = pageResult(key);
  const h = pr.history && pr.history[pr.currentIndex];
  return h ? h.imagePath : '';
}

function productById(id) { return state.products.find((p) => p.id === id) || null; }

function sectionOf(productId, type) {
  const p = productById(productId);
  return p ? p.sections.find((s) => s.type === type) : null;
}

function productImage(pid) { return state.productImages[pid] || null; }
function currentProductImagePath(pid) {
  const pi = productImage(pid);
  const h = pi && pi.history && pi.history[pi.currentIndex];
  return h ? h.imagePath : '';
}
function productImageConfirmed(pid) {
  const pi = productImage(pid);
  return !!(pi && pi.status === 'confirmed' && currentProductImagePath(pid));
}

function enabledSectionRefs(type) {
  const arr = (state.refLibrary.sections[type]) || [];
  return arr.filter((r) => r.enabled);
}

function pageTitle(page) {
  if (page.pageType === 'section') {
    const p = productById(page.productId);
    return (p && p.name ? p.name + ' · ' : '') + page.name;
  }
  return page.name;
}

function pageFromKey(key) {
  if (FIXED_PAGES[key]) return { key, pageType: key, name: FIXED_PAGES[key].name };
  const m = /^p:([^:]+):(\w+)$/.exec(key);
  if (!m) return null;
  const p = productById(m[1]);
  if (!p || !SECTION_MAP[m[2]]) return null;
  return { key, pageType: 'section', sectionType: m[2], productId: m[1], name: SECTION_MAP[m[2]].name, productName: p.name };
}

/* ================= 比例 ================= */

function aspectRatioFor(s) {
  const ratios = modelDef(s).ratios;
  return ratios.includes(s.aspectRatio) ? s.aspectRatio : (ratios.includes('3:4') ? '3:4' : ratios[0]);
}

function buildPageSpec(s) {
  const ratio = aspectRatioFor(s);
  const parts = String(ratio).split(':').map(Number);
  const orient = parts[0] > parts[1] ? '横版' : parts[0] < parts[1] ? '竖版' : '方版';
  return ratio + orient + '印刷级版面设计，中文文案清晰可读，专业作品集排版。';
}

/* ================= 文案：自动生成 + 手改覆盖 ================= */

function sectionAutoCopy(product, sectionType) {
  const theme = (product && product.theme) || (product && product.name) || '产品';
  return {
    title: [product && product.name, SECTION_MAP[sectionType].name].filter(Boolean).join(' · '),
    content: fmt(TPL.copyContent[sectionType] || '{theme}', { theme })
  };
}

function sectionCopyValues(product, sec) {
  if (!sec) return { title: '', content: '' };
  if (sec.copy && sec.copy.manual) return { title: sec.copy.title || '', content: sec.copy.content || '' };
  return sectionAutoCopy(product, sec.type);
}

/* 目录只列产品项目名（不含封面/封底/自我介绍/板块页名），改名后自动跟随 */
function tocLines() {
  return state.products
    .map((p) => (p.name || '').trim())
    .filter(Boolean)
    .map((name, i) => String(i + 1).padStart(2, '0') + ' ' + name);
}

function fixedAutoCopy(page) {
  const ps = state.settings.personal;
  if (page.pageType === 'cover') {
    return { title: ps.portfolioName || '工业设计作品集', content: ['工业设计作品集', ps.author, ps.year].filter(Boolean).join(' · ') };
  }
  if (page.pageType === 'intro') {
    return {
      title: '关于我',
      content: [ps.intro,
        ps.skills ? '技能与工具：' + ps.skills : '',
        ps.experience ? '经历：' + ps.experience : ''].filter(Boolean).join('\n')
    };
  }
  if (page.pageType === 'toc') return { title: '目录', content: tocLines().join('\n') };
  return { title: '感谢观看', content: ps.contact || '' };
}

function getPageCopy(page) {
  if (page.pageType === 'section') {
    return sectionCopyValues(productById(page.productId), sectionOf(page.productId, page.sectionType));
  }
  /* 自我介绍走分栏表单：前端即表单，纯文本只在拼提示词时生成（introForm 缺失时回退旧逻辑） */
  if (page.pageType === 'intro' && state.introForm) return composeIntroCopy();
  const fc = state.fixedCopy[page.key];
  if (fc && fc.manual) return { title: fc.title || '', content: fc.content || '' };
  return fixedAutoCopy(page);
}

function isCopyManual(page) {
  if (page.pageType === 'section') {
    const sec = sectionOf(page.productId, page.sectionType);
    return !!(sec && sec.copy && sec.copy.manual);
  }
  const fc = state.fixedCopy[page.key];
  return !!(fc && fc.manual);
}

/* 内容文案里误粘贴的调研提问词/输出格式要求段（给对话 AI 的规则），不进绘图提示词：从「输出格式要求：请用 TXT …」起整段剔除 */
function stripResearchRules(text) {
  let out = String(text || '');
  out = out.replace(/输出格式要求\s*[：:]\s*请用 TXT[\s\S]*?(?=\n\s*\n|$)/g, '');
  out = out.replace(/\n{3,}/g, '\n\n');
  return out.trim();
}

function setPageCopy(page, title, content) {
  content = stripResearchRules(content);
  if (page.pageType === 'section') {
    const sec = sectionOf(page.productId, page.sectionType);
    if (sec) sec.copy = { title, content, manual: true };
    return;
  }
  state.fixedCopy[page.key] = { title, content, manual: true };
}

function resetPageCopy(page) {
  if (page.pageType === 'section') {
    const sec = sectionOf(page.productId, page.sectionType);
    if (sec) sec.copy = { title: '', content: '', manual: false };
    return;
  }
  delete state.fixedCopy[page.key];
}

/* 文案编辑器组件（作品集视图内由事件委托统一处理）；opts.researchAsk 时附「复制 AI 调研提问」按钮 */
function resizeCopyContent(scope) {
  (scope || document).querySelectorAll('textarea.copy-content').forEach(el => {
    el.style.height = 'auto';
    el.style.height = Math.max(180, el.scrollHeight + 2) + 'px';
  });
}

function copyEditorHtml(key, copy, manual, opts) {
  opts = opts || {};
  return `
    <div class="copy-editor" data-key="${escapeHtml(key)}">
      <input type="text" class="copy-title" value="${escapeHtml(copy.title)}" placeholder="标题文案" aria-label="标题文案">
      <textarea class="copy-content" rows="7" placeholder="内容文案" aria-label="内容文案">${escapeHtml(copy.content)}</textarea>
      <div class="copy-ops">
        <span class="manual-tag"${manual ? '' : ' hidden'}>已手改</span>
        <button class="btn btn-sm copy-reset" data-role="copy-reset" data-key="${escapeHtml(key)}" type="button"${manual ? '' : ' hidden'}>恢复自动文案</button>
        ${opts.researchAsk ? `<button class="btn btn-sm" data-role="research-ask" data-key="${escapeHtml(key)}" type="button" title="复制一段可直接粘给对话 AI 的调研提问；把 AI 回答贴回上方内容文案，即可随版面一起生成">📋 复制 AI 调研提问</button>` : ''}
      </div>
    </div>`;
}

/* 调研板块（市场/用户调研）：拼一段可粘给对话 AI 的调研提问词；用户把返回报告贴回内容文案再生成版面 */
function isResearchSection(page) {
  return page.pageType === 'section' && SECTION_MAP[page.sectionType] && SECTION_MAP[page.sectionType].phase === '调研';
}

function buildResearchAsk(page) {
  const product = productById(page.productId);
  const theme = (product && (product.theme || product.name)) || '产品';
  const sec = sectionOf(page.productId, page.sectionType);
  return fmt(TPL.researchAsk[(sec && sec.baseType) || page.sectionType] || TPL.researchAsk.default, { theme });
}

/* 剪贴板不可用时的兜底：弹窗展示提问全文，点击文本全选手动复制 */
function openResearchAskModal(text) {
  openModal(modalHead('AI 调研提问') + `
    <div class="modal-body">
      <p class="hint">把下面的提问粘贴到任意 AI 对话框发起调研；再把回答中的调研数据复制回该页「内容文案」，生成版面时随提示词一起发给绘图 AI。</p>
      <textarea class="research-ask-text" rows="12" readonly onclick="this.select()">${escapeHtml(text)}</textarea>
      <div class="modal-ops">
        <button class="btn btn-sm btn-primary" data-role="research-copy" type="button">复制全文</button>
        <button class="btn btn-sm" data-role="modal-close" type="button">关闭</button>
      </div>
    </div>`);
}

function copyResearchAsk(key) {
  const page = pageFromKey(key);
  if (!page || !isResearchSection(page)) return;
  const text = buildResearchAsk(page);
  const done = () => toast('调研提问已复制——粘贴给任意 AI 对话，回答贴回「内容文案」即可');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => openResearchAskModal(text));
  } else {
    openResearchAskModal(text);
  }
}

/* ---------- 自我介绍分栏表单：前端即表单，勾选分栏与技能、拖拽设百分比；xxx 默认占位保护隐私 ---------- */

function defaultIntroForm() {
  return {
    title: '关于我',
    sections: [
      { id: 'basic', name: '基本信息', enabled: true, fields: [
        { label: '昵称', value: 'xxx' },
        { label: '所在城市', value: 'xxx' },
        { label: '专业/职业方向', value: 'xxx' },
        { label: '一句话介绍', value: 'xxx' }
      ] },
      { id: 'exp', name: '经历', enabled: true, fields: [
        { label: '教育经历', value: 'xxx大学 · xxx专业 · xxxx年–xxxx年' },
        { label: '项目/实习经历', value: '参与过 xxx 项目，负责 xxx 部分，产出 xxx' },
        { label: '获奖/成果', value: 'xxx' },
        { label: '其他经历', value: 'xxx' }
      ] },
      { id: 'skills', name: '技能', enabled: true, skills: [
        { name: 'Photoshop (PS)', pct: 85, enabled: true },
        { name: 'Illustrator (AI)', pct: 80, enabled: true },
        { name: 'AI 绘图（Midjourney / SD 等）', pct: 70, enabled: true },
        { name: 'Rhino', pct: 60, enabled: true },
        { name: 'KeyShot', pct: 65, enabled: true },
        { name: '手绘', pct: 75, enabled: true }
      ] }
    ]
  };
}

/* 按已勾选分栏拼出纯文本文案（仅用于发送给 AI），格式：【分栏】+ 字段/技能条 */
function composeIntroCopy() {
  const f = state.introForm;
  const blocks = [];
  for (const s of f.sections) {
    if (!s.enabled) continue;
    if (s.skills) {
      const rows = s.skills.filter((k) => k.enabled).map((k) => k.name + ' ' + k.pct + '%');
      const body = rows.length ? '以横向条形图呈现，条长与百分比一致，条尾标注百分比：\n' + rows.join('\n') : '';
      blocks.push('【' + s.name + '】' + (body ? '\n' + body : ''));
    } else if (s.fields) {
      blocks.push('【' + s.name + '】\n' + s.fields.map((fd) => fd.label + '：' + fd.value).join('\n'));
    } else {
      blocks.push('【' + s.name + '】' + (s.content ? '\n' + s.content : ''));
    }
  }
  return { title: f.title || '关于我', content: blocks.join('\n\n') };
}

function introSecOf(el) {
  const f = state.introForm;
  const secEl = el && el.closest('.intro-sec');
  return f && secEl ? f.sections[Number(secEl.dataset.i)] || null : null;
}

function introFormHtml() {
  const f = state.introForm;
  const secHtml = f.sections.map((s, i) => {
    let body = '';
    if (s.skills) {
      const rows = s.skills.map((k, j) => `
          <div class="skill-row${k.enabled ? '' : ' off'}">
            <label title="包含该技能"><input type="checkbox" class="intro-skill-on" data-j="${j}"${k.enabled ? ' checked' : ''}></label>
            <input type="text" class="intro-skill-name" data-j="${j}" value="${escapeHtml(k.name)}" aria-label="技能名称">
            <input type="range" class="intro-pct" data-j="${j}" min="0" max="100" step="5" value="${clamp(k.pct | 0, 0, 100)}" aria-label="${escapeHtml(k.name)}熟练度百分比">
            <span class="pct-val hint">${k.pct | 0}%</span>
            <button class="btn-icon" data-role="intro-skill-del" data-i="${i}" data-j="${j}" type="button" title="删除该技能" aria-label="删除该技能">✕</button>
          </div>`).join('');
      body = `${rows}
          <div class="skill-add">
            <input type="text" class="intro-skill-new" placeholder="自定义技能，如 Blender" aria-label="自定义技能名称">
            <button class="btn btn-sm" data-role="intro-skill-add" data-i="${i}" type="button">添加技能</button>
          </div>`;
    } else if (s.fields) {
      body = s.fields.map((fd, j) => `
          <div class="field-row"><span class="f-label hint">${escapeHtml(fd.label)}：</span><input type="text" class="intro-field" data-j="${j}" value="${escapeHtml(fd.value)}" aria-label="${escapeHtml(fd.label)}"></div>`).join('');
    } else {
      body = `<textarea class="intro-content" rows="2" placeholder="该栏内容（可留 xxx 占位）" aria-label="${escapeHtml(s.name)}内容">${escapeHtml(s.content || '')}</textarea>`;
    }
    const custom = !s.skills && !s.fields;   // 自定义分栏：可删除
    return `
        <div class="intro-sec${s.enabled ? '' : ' off'}" data-i="${i}">
          <div class="intro-sec-head">
            <label title="勾选后该分栏拼入提示词"><input type="checkbox" class="intro-sec-on"${s.enabled ? ' checked' : ''}> 包含</label>
            <input type="text" class="intro-sec-name" value="${escapeHtml(s.name)}" aria-label="分栏名称">
            ${custom ? '<button class="btn-icon" data-role="intro-sec-del" type="button" title="删除该分栏" aria-label="删除该分栏">✕</button>' : ''}
          </div>
          ${body}
        </div>`;
  }).join('');
  return `
    <div class="copy-editor intro-form" data-key="intro">
      <input type="text" class="intro-title" value="${escapeHtml(f.title)}" placeholder="页面标题" aria-label="页面标题">
      ${secHtml}
      <div class="intro-ops">
        <button class="btn btn-sm" data-role="intro-sec-add" type="button">＋ 自定义分栏</button>
        <button class="btn btn-sm" data-role="intro-form-reset" type="button">恢复默认表单</button>
        <span class="hint">勾「包含」的分栏才拼入提示词；xxx 为占位符，是否替换由你决定，纯文本只在生成时拼出。个人信息推荐手动排版输入，不要发送给 AI 以免泄露个人信息。</span>
      </div>
    </div>`;
}

/* ================= 通用弹窗（#modal-root 即背景层；点空白 / Esc / ✕ 关闭） ================= */

function openModal(html) {
  const el = $('#modal-root');
  el.innerHTML = '<div class="modal">' + html + '</div>';
  el.hidden = false;
}

function closeModal() {
  activePicker = null;   // 若正停留在选择器，一并作废
  const el = $('#modal-root');
  el.hidden = true;
  el.innerHTML = '';
}

/* 大图查看（灯箱）：点结果缩略图/预览大图时打开，点空白 / Esc / ✕ 关闭 */
function openLightbox(src, setCurrent) {
  if (!src) return;
  let footer = '';
  if (setCurrent && !setCurrent.isCurrent) {
    footer = `<div class="modal-ops lightbox-ops">
        <button class="btn btn-sm btn-primary" data-role="lightbox-set-current" data-key="${escapeHtml(setCurrent.key || '')}" data-pid="${escapeHtml(setCurrent.pid || '')}" data-i="${setCurrent.index}" type="button">设为当前使用</button>
      </div>`;
  }
  const el = $('#modal-root');
  el.innerHTML = `
    <div class="modal lightbox">
      <img class="lightbox-img" src="${escapeHtml(src)}" alt="生成结果大图">
      ${footer}
      <button class="btn-icon lightbox-x" data-role="modal-close" type="button" title="关闭" aria-label="关闭">✕</button>
    </div>`;
  el.hidden = false;
}

function modalHead(title) {
  return `
    <div class="modal-head">
      <h3>${title}</h3>
      <button class="btn-icon" data-role="modal-close" type="button" title="关闭" aria-label="关闭">✕</button>
    </div>`;
}

function bindModalEvents() {
  const root = $('#modal-root');
  root.addEventListener('click', (e) => {
    if (e.target === root) { closeModal(); return; }   // 点背景空白关闭
    const el = e.target.closest('[data-role]');
    if (!el) return;
    const role = el.dataset.role;
    if (role === 'project-style-pick') {
      const pid = el.dataset.pid;
      openRefGridPicker({ title: '选择项目风格参考图', selected: [productById(pid).projectStylePath].filter(Boolean), onPick: path => {
        productById(pid).projectStylePath = path;
        productById(pid).useProjectStyle = true;
        persist(); renderPortfolio(); openProjectSettings(pid);
      }, onDone: () => openProjectSettings(pid) });
    } else if (role === 'project-style-clear') {
      productById(el.dataset.pid).projectStylePath = '';
      persist(); renderPortfolio(); openProjectSettings(el.dataset.pid);
    } else if (role === 'project-image-confirm') {
      const pi = productImage(el.dataset.pid);
      if (pi && currentProductImagePath(el.dataset.pid)) { pi.status = 'confirmed'; persist(); renderPortfolio(); openProjectSettings(el.dataset.pid); }
    } else if (role === 'modal-close') {
      closeModal();
    } else if (role === 'research-copy') {
      const ta = root.querySelector('.research-ask-text');
      if (!ta) return;
      const done = () => toast('已复制');
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(ta.value).then(done).catch(() => { ta.select(); document.execCommand('copy'); done(); });
      else { ta.select(); document.execCommand('copy'); done(); }
    } else if (role === 'pick-item') {
      if (!activePicker) return;
      const p = el.dataset.path;
      const o = activePicker;
      const nowSelected = o.onPick(p);   // 约定：返回布尔 = 多选模式下的实时选中态
      if (activePicker === o) {
        if (typeof nowSelected === 'boolean') el.classList.toggle('current', nowSelected);   // 多选不重绘，保住 DOM 连续点击
        else if (!root.hidden) renderRefGridPicker();
      }
    } else if (role === 'picker-done') {
      const done = activePicker && activePicker.onDone;
      activePicker = null;
      if (done) done();
      else closeModal();
    } else if (role === 'lightbox-set-current') {
      const i = Number(el.dataset.i);
      const pid = el.dataset.pid;
      if (pid) {
        const pi = productImage(pid);
        if (pi && pi.history && pi.history[i]) {
          pi.currentIndex = i;
          if (pi.status === 'confirmed') pi.status = 'pending';   // 换了候选需重新确认
          persist();
          renderPortfolio();
          toast(pi.status === 'pending' ? '已设为当前候选（需重新确认）' : '已设为当前使用');
        }
      } else {
        const key = el.dataset.key;
        const pr = pageResult(key);
        if (pr.history && pr.history[i]) {
          pr.currentIndex = i;
          persist();
          refreshPageRow(key);
          toast('已设为当前使用');
        }
      }
      closeModal();
    } else if (role === 'pm-gen') {
      const pid = el.dataset.pid;
      closeModal();
      generateProductImage(pid);
    } else if (role === 'style-ref-pick-item') {
      state.refLibrary.styleRefPath = el.dataset.path;
      persist();
      renderPortfolio();
      closeModal();
      toast('已设为全局风格参考图');
    }
  });
  root.addEventListener('change', async (e) => {
    const t = e.target;
    if (t.classList.contains('project-field')) {
      const p = productById(t.dataset.pid);
      if (!p || !['name', 'theme'].includes(t.dataset.field)) return;
      p[t.dataset.field] = t.value.trim();
      persist(); renderPortfolio();
      const prompt = root.querySelector('.pm-prompt');
      if (prompt) prompt.value = buildProductImagePrompt(p).prompt;
      return;
    }
    if (t.classList.contains('project-style-enabled')) {
      productById(t.dataset.pid).useProjectStyle = t.checked;
      persist(); renderPortfolio(); openProjectSettings(t.dataset.pid); return;
    }
    if (t.classList.contains('project-style-upload') && t.files && t.files[0]) {
      try {
        const dataUrl = await blobToBase64(t.files[0]);
        const saved = await api('/api/save-image', { method: 'POST', body: JSON.stringify({kind: 'product', id: t.dataset.pid + '-style-' + Date.now(), dataUrl}) });
        const p = productById(t.dataset.pid);
        p.projectStylePath = saved.path; p.useProjectStyle = true;
        persist(); renderPortfolio(); openProjectSettings(p.id);
      } catch (err) { toast('上传失败：' + err.message); }
      return;
    }
    if (t.classList.contains('pm-theme')) {
      const pid = t.dataset.pid;
      const product = productById(pid);
      if (!product) return;
      product.theme = t.value.trim();
      if (state.productImages[pid]) { delete state.productImages[pid]; toast('主题已变更，请重新生成或上传白底图'); }
      persist();
      renderPortfolio();
      const ta = root.querySelector('.pm-prompt');
      if (ta) ta.value = buildProductImagePrompt(product).prompt;
      return;
    }
    if (t.classList.contains('pm-upload') && t.files && t.files[0]) {
      const inSettings = !!root.querySelector('[data-project-settings]');
      await uploadProductImage(t.dataset.pid, t.files[0]);
      if (inSettings) openProjectSettings(t.dataset.pid);
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !root.hidden) closeModal();
  });
}

/* ================= 全局风格参考卡片与选择器（作品集页内选择） ================= */

function styleRefCardHtml() {
  const p = state.refLibrary.styleRefPath;
  return `
    <div class="card style-ref-card">
      <h2>全局风格参考</h2>
      <div class="style-ref-line">
        ${p ? `<img class="style-ref-thumb" src="${refImageUrl(p)}" alt="当前风格参考图">` : '<span class="style-ref-thumb hint">未设置</span>'}
        <button class="btn btn-sm btn-primary" data-role="style-ref-pick" type="button">${p ? '更换' : '选择风格参考图'}</button>
        ${p ? '<button class="btn btn-sm" data-role="style-ref-clear" type="button">清除</button>' : ''}
        <span class="hint">作为每页生成的第 1 张参考图（封面除外），建议选<strong>带标题样式与正文内容</strong>的版式图，AI 会模仿其文字排版；未设置时无法生成。</span>
      </div>
    </div>`;
}

async function openStyleRefPicker() {
  openModal(modalHead('选择全局风格参考图') + '<div class="modal-body"><p class="hint">正在读取参考图库…</p></div>');
  let data;
  try {
    data = await api('/api/scan-refs', { method: 'POST', body: JSON.stringify({ rootPath: state.refLibrary.rootPath || '' }) });
  } catch (e) {
    openModal(modalHead('选择全局风格参考图') + `<div class="modal-body"><p class="hint">读取失败：${escapeHtml(e.message)}。请确认参考图库目录存在后重试。</p></div>`);
    return;
  }
  const base = (p) => String(p || '').split(/[\\/]/).pop();
  const groups = Object.entries(data.sections || {}).map(([type, imgs]) => ({ label: base(data.folders[type]), imgs }));
  for (const u of data.unclassified || []) groups.push({ label: u.folder, imgs: u.images });
  const cur = state.refLibrary.styleRefPath;
  const grid = groups.map((g) => `
    <div class="picker-group">
      <div class="picker-group-name">${escapeHtml(g.label || '未归类')}（${g.imgs.length} 张）</div>
      <div class="picker-grid">${g.imgs.map((img) => `
        <figure class="style-ref-item${cur === img.path ? ' current' : ''}" data-role="style-ref-pick-item" data-path="${escapeHtml(img.path)}" title="${escapeHtml(img.name)}">
          <img src="${refImageUrl(img.path)}" alt="${escapeHtml(img.name)}" loading="lazy">
          <figcaption>${escapeHtml(img.name)}</figcaption>
        </figure>`).join('')}
      </div>
    </div>`).join('');
  openModal(modalHead('选择全局风格参考图') + `
    <div class="modal-body">${grid || '<p class="hint">参考图库还没有图片——把图片放进项目目录的「参考图库」文件夹后重试。</p>'}</div>`);
}

/* ---------- 每页独立参考图覆盖 + 通用参考图网格选择器 ---------- */

/* 本页参考图覆盖（相对默认拼装的差异，全部可选） */
function pageDelta(key) {
  if (!state.pageRefDeltas[key]) {
    state.pageRefDeltas[key] = { noStyle: false, stylePath: '', noLayout: false, layoutPath: '', skipProducts: [], extra: [] };
  }
  return state.pageRefDeltas[key];
}

function pageDeltaHas(d) {
  return !!(d && (d.noStyle || d.stylePath || d.noLayout || d.layoutPath ||
    (d.skipProducts && d.skipProducts.length) || (d.extra && d.extra.length)));
}

function sectionDisplayName(type) {
  return (SECTION_MAP[type] || FIXED_PAGES[type] || {}).name || type;
}

let activePicker = null;

/* 通用参考图网格选择器：opts = { title, hint?, multi?, selected?, onPick(path), onDone() } */
async function openRefGridPicker(opts) {
  activePicker = Object.assign({ multi: false, selected: [] }, opts);
  openModal(modalHead(opts.title) + '<div class="modal-body"><p class="hint">正在读取参考图库…</p></div>');
  let data;
  try {
    data = await api('/api/scan-refs', { method: 'POST', body: JSON.stringify({ rootPath: state.refLibrary.rootPath || '' }) });
  } catch (e) {
    activePicker = null;
    openModal(modalHead(opts.title) + `<div class="modal-body"><p class="hint">读取失败：${escapeHtml(e.message)}</p></div>`);
    return;
  }
  const base = (p) => String(p || '').split(/[\\/]/).pop();
  const groups = Object.entries(data.sections || {}).map(([type, imgs]) => ({ label: base(data.folders[type]), imgs }));
  for (const u of data.unclassified || []) groups.push({ label: u.folder, imgs: u.images });
  activePicker.groups = groups;
  renderRefGridPicker();
}

function renderRefGridPicker() {
  const o = activePicker;
  if (!o) return;
  const sel = o.selected || [];
  const grid = o.groups.map((g) => `
    <div class="picker-group">
      <div class="picker-group-name">${escapeHtml(g.label || '未归类')}（${g.imgs.length} 张）</div>
      <div class="picker-grid">${g.imgs.map((img) => `
        <figure class="style-ref-item${sel.includes(img.path) ? ' current' : ''}" data-role="pick-item" data-path="${escapeHtml(img.path)}" title="${escapeHtml(img.name)}">
          <img src="${refImageUrl(img.path)}" alt="${escapeHtml(img.name)}" loading="lazy">
          <figcaption>${escapeHtml(img.name)}</figcaption>
        </figure>`).join('')}
      </div>
    </div>`).join('');
  openModal(modalHead(o.title) + `
    <div class="modal-body">
      ${o.hint ? `<p class="hint">${escapeHtml(o.hint)}</p>` : ''}
      ${grid || '<p class="hint">参考图库还没有图片。</p>'}
      <div class="modal-ops"><button class="btn btn-sm btn-primary" data-role="picker-done" type="button">完成</button></div>
    </div>`);
}

/* ================= 产品白底图弹窗（AI 生成 / 上传本地已有图） ================= */

function openProjectSettings(pid) {
  const p = productById(pid);
  if (!p) return;
  const image = currentProductImagePath(pid);
  const imageBody = productImageModalHtml(pid).split('<div class="modal-body">')[1];
  openModal(modalHead(escapeHtml(p.name || '未命名项目') + ' · 项目设置') + `
    <div class="modal-body project-settings" data-project-settings="${escapeHtml(pid)}">
      <label class="field">项目标题<input class="project-field" data-pid="${escapeHtml(pid)}" data-field="name" value="${escapeHtml(p.name)}"></label>
      <label class="field">项目简介<textarea class="project-field" data-pid="${escapeHtml(pid)}" data-field="theme" rows="3" placeholder="介绍目标用户、产品概念与设计方向">${escapeHtml(p.theme || '')}</textarea></label>
      <p class="hint">简介用于默认文案和产品图提示词；修改简介保留已有产品图与历史记录。</p>
      <h4>项目参考图</h4>
      <label><input type="checkbox" class="project-style-enabled" data-pid="${escapeHtml(pid)}"${p.useProjectStyle ? ' checked' : ''}>使用独立的项目风格参考图</label>
      <p class="hint">项目风格优先于整体风格，仅影响本项目。未启用或尚未选择图片时沿用整体风格；已有单页手动覆盖仍优先。</p>
      ${p.projectStylePath ? `<img class="project-style-thumb" src="${anyImageUrl(p.projectStylePath)}" alt="项目风格参考图">` : '<p class="hint">尚未选择项目参考图</p>'}
      <div class="modal-ops"><button class="btn btn-sm" data-role="project-style-pick" data-pid="${escapeHtml(pid)}">从参考图库选择</button>
      <label class="btn btn-sm">上传项目参考图<input type="file" class="project-style-upload" data-pid="${escapeHtml(pid)}" accept="image/png,image/jpeg,image/webp" hidden></label>
      ${p.projectStylePath ? `<button class="btn btn-sm" data-role="project-style-clear" data-pid="${escapeHtml(pid)}">清除项目参考图</button>` : ''}</div>
      <h4>产品图</h4>
      ${image ? `<img class="project-style-thumb" src="${dataImageUrl(image)}" alt="当前产品图"><p class="hint">${productImageConfirmed(pid) ? '已确认' : '待确认'}</p><button class="btn btn-sm" data-role="project-image-confirm" data-pid="${escapeHtml(pid)}">确认当前产品图</button>` : '<p class="hint">尚无产品图</p>'}
    </div><div class="modal-body">${imageBody.replace(/<div class="field">[\s\S]*?<\/div>/, '')}`);
}

function productImageModalHtml(pid) {
  const product = productById(pid);
  if (!product) return '';
  const prompt = buildProductImagePrompt(product).prompt;
  return modalHead(`${escapeHtml(product.name || '未命名产品')} · 产品白底图`) + `
    <div class="modal-body">
      <div class="field">
        <label>产品主题（驱动文案与绘图）</label>
        <textarea class="pm-theme" data-pid="${escapeHtml(pid)}" rows="3" placeholder="产品主题描述（如：面向都市通勤者的轻量化折叠电动滑板车）">${escapeHtml(product.theme || '')}</textarea>
        <span class="hint">改动主题会使未确认的白底图作废，需重新生成或上传。</span>
      </div>
      <div class="field">
        <label>将发送的提示词（只读）</label>
        <textarea class="pm-prompt" rows="6" readonly>${escapeHtml(prompt)}</textarea>
      </div>
      <div class="modal-ops">
        <button class="btn btn-sm btn-primary" data-role="pm-gen" data-pid="${escapeHtml(pid)}" type="button">AI 生成白底图</button>
        <label class="btn btn-sm pm-upload-label">上传本地白底图<input type="file" class="pm-upload" data-pid="${escapeHtml(pid)}" accept="image/png,image/jpeg,image/webp" hidden></label>
        <span class="hint">已有产品白底图可直接上传使用；上传后在卡片上点「确认当前」。</span>
        <button class="btn btn-sm" data-role="modal-close" type="button">关闭</button>
      </div>
    </div>`;
}

async function uploadProductImage(pid, file) {
  if (!productById(pid)) return;
  try {
    const dataUrl = await blobToBase64(file);
    const sv = await api('/api/save-image', { method: 'POST', body: JSON.stringify({ kind: 'product', id: pid + '-upload-' + Date.now(), dataUrl }) });
    const pi = productImage(pid) || {};
    pi.history = pi.history || [];
    pi.history.push({ imagePath: sv.path, prompt: '本地上传', at: Date.now() });
    pi.currentIndex = pi.history.length - 1;
    pi.status = 'pending';
    state.productImages[pid] = pi;
    persist();
    closeModal();
    renderPortfolio();
    toast('已上传，请在卡片上点「确认当前」');
  } catch (e) {
    toast('上传失败：' + e.message);
  }
}

function refreshCopyEditor(ed, page, fillInputs) {
  if (!ed || !page) return;
  const manual = isCopyManual(page);
  ed.querySelector('.manual-tag').hidden = !manual;
  ed.querySelector('.copy-reset').hidden = !manual;
  if (fillInputs) {
    const copy = getPageCopy(page);
    ed.querySelector('.copy-title').value = copy.title;
    ed.querySelector('.copy-content').value = copy.content;
    resizeCopyContent(ed);
  }
}

/* ================= 提示词组装 ================= */

// 手动单页覆盖 > 项目独立风格 > 整体风格。
function projectStylePath(product) {
  return product && product.useProjectStyle && product.projectStylePath ? product.projectStylePath : state.refLibrary.styleRefPath;
}
function pageStylePath(page) {
  if (page.pageType === 'cover') return '';
  const delta = (state.pageRefDeltas || {})[page.key] || {};
  return delta.stylePath || (delta.noStyle ? '' : projectStylePath(page.productId ? productById(page.productId) : null));
}

function buildPagePrompt(page) {
  const T = TPL.page;
  const parts = [];
  const refs = [];   // [{ path, label, kind, ... }]，顺序即参考图张序
  parts.push(fmt(T.main, { pageName: page.name }));
  let i = 1;
  /* 本页参考图覆盖（提示词弹窗里二次编辑的结果）：每页独立，不影响其他项目 */
  const delta = (state.pageRefDeltas && state.pageRefDeltas[page.key]) || {};
  const skip = delta.skipProducts || [];
  /* 封面不参考全局风格：用封面样式参考或版面关键词兜底 */
  const styleRef = pageStylePath(page);
  if (styleRef) { parts.push(fmt(T.styleRef, { i })); refs.push({ path: styleRef, label: page.productId && productById(page.productId).useProjectStyle && styleRef === productById(page.productId).projectStylePath ? '项目风格参考' : '风格参考', kind: 'style' }); i++; }
  const copy = getPageCopy(page);
  copy.content = stripResearchRules(copy.content);   // 兜底：内容文案误粘贴的调研「输出格式要求…」段不进绘图提示词
  const refType = page.pageType === 'section' ? ((sectionOf(page.productId, page.sectionType) || {}).baseType || page.sectionType) : page.pageType;
  const sec = page.pageType === 'section' ? sectionOf(page.productId, page.sectionType) : null;
  const layoutOn = page.pageType === 'section' ? !!(sec && sec.layoutRestore !== false) : true;
  const secRefs = enabledSectionRefs(refType);
  const layoutPath = delta.layoutPath || (layoutOn && secRefs.length ? secRefs[0].path : '');
  let copyPlaced = false;
  if (!delta.noLayout && layoutPath) {
    parts.push(fmt(T.layoutRef, { i, pageName: page.name, title: copy.title, content: copy.content }));
    refs.push({ path: layoutPath, label: page.name + '样式参考', kind: 'layout', sectionType: refType });
    i++;
    copyPlaced = true;
  }
  /* 调研（市场/用户）与意向图不参考产品图；草图与效果图类板块才附带产品白底图 */
  if (page.pageType === 'section' && PRODUCT_SECTIONS.includes(refType) && productImageConfirmed(page.productId) && !skip.includes(page.productId)) {
    parts.push(fmt(T.productRef, { i }));
    refs.push({ path: currentProductImagePath(page.productId), label: '产品图', kind: 'product', productId: page.productId });
    i++;
  }
  /* 目录页：勾选「白底图入参考」后，各项目当前白底图一并作为参考（本页可逐个移除），便于目录条目带产品小图 */
  if (page.pageType === 'toc' && state.tocProductRefs) {
    for (const p of state.products) {
      if (skip.includes(p.id)) continue;
      const img = currentProductImagePath(p.id);
      if (!img) continue;
      parts.push(fmt(T.tocProductRef, { i, productName: p.name || '未命名' }));
      refs.push({ path: img, label: (p.name || '未命名') + ' 白底图', kind: 'product', productId: p.id });
      i++;
    }
  }
  /* 本页额外补充的参考图 */
  for (const p of delta.extra || []) {
    parts.push(fmt(T.extraRef, { i }));
    refs.push({ path: p, label: '补充参考', kind: 'extra' });
    i++;
  }
  if (!copyPlaced) parts.push(fmt(T.copyLead, { title: copy.title, content: copy.content }));
  if (!styleRef) {
    parts.push(fmt(T.keywordLead, { keywords: TPL.keywords[refType] || '专业作品集版面' }));
    if (state.settings.styleKeywords) parts.push(fmt(T.styleLead, { keywords: state.settings.styleKeywords }));
  }
  parts.push(buildPageSpec(state.settings));
  return { prompt: parts.join('\n'), refs };
}

function buildProductImagePrompt(product) {
  const T = TPL.productImage;
  const parts = [fmt(T.main, { theme: product.theme || product.name || '产品' })];
  const refs = [];
  let i = 1;
  const style = projectStylePath(product);
  if (style) { parts.push(fmt(T.styleRef, { i })); refs.push({ path: style, label: product.useProjectStyle && product.projectStylePath ? '项目风格参考' : '整体风格参考' }); i++; }
  const moodRefs = enabledSectionRefs('mood');
  if (moodRefs.length) { parts.push(fmt(T.moodRef, { i })); refs.push({ path: moodRefs[0].path, label: '意向参考' }); i++; }
  return { prompt: parts.join('\n'), refs };
}

function getEffectivePrompt(page) {
  const pr = pageResult(page.key);
  if (pr.promptOverride) return pr.promptOverride;
  return buildPagePrompt(page).prompt;
}

/* "有内容"的产品：填了名字/主题或启用了板块；空白占位产品不参与门控 */
function productActive(p) {
  return !!(p.name || p.theme || p.sections.some((s) => s.enabled));
}

/* 作品集就绪：所有有内容的产品都已确认产品白底图（固定页也在此之后才开始） */
function portfolioReady() {
  return state.products.every((p) => !productActive(p) || productImageConfirmed(p.id));
}

function pageLocked(page) {
  // 流程：先确认产品白底图，再开始做任何页面（含目录等固定页）
  if (page.pageType === 'section') return !productImageConfirmed(page.productId);
  return !portfolioReady();
}

/* ================= 视图切换 ================= */

const RENDERERS = {
  settings: renderSettings,
  refs: renderRefs,
  research: renderResearch,
  portfolio: renderPortfolio,
  preview: renderPreview
};

function switchTab(name) {
  $$('#tabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  $$('.view').forEach((v) => { v.hidden = v.id !== 'view-' + name; });
  try {
    if (RENDERERS[name]) RENDERERS[name]();
  } catch (e) {
    /* 渲染失败时给出可见提示，避免表现为"点了没反应"；切回作品集保底可操作 */
    toast(name + ' 页面渲染失败：' + e.message);
    console.error('switchTab ' + name + ' failed:', e);
  }
}

/* ================= 设置视图 ================= */

function modeText(st) {
  if (!st || !st.serviceReachable) return '未连接：请运行 CanvasFlow 桌面版（推荐）或 node server.js';
  if (st.mode === 'desktop') return '已连接 CanvasFlow 桌面版桥接——自动使用其中保存的 API 密钥，无需在下方填写';
  return st.needsApiKey ? '已连接 node 服务——需在下方填写对应通道的 API Key' : '已连接 node 服务';
}

function renderSettings() {
  const s = state.settings;
  const root = $('#view-settings');
  const md = modelDef(s);
  const ratios = md.ratios;
  if (!ratios.includes(s.aspectRatio)) s.aspectRatio = ratios.includes('3:4') ? '3:4' : ratios[0];
  root.innerHTML = `
    <div class="card">
      <h2>页面比例与风格</h2>
      <div class="form-row">
        <div class="field">
          <label for="set-aspect">画面比例（${escapeHtml(md.label || md.id)} 支持的档位，直接传给绘图）</label>
          <select id="set-aspect">${ratios.map((r) => `<option value="${r}"${s.aspectRatio === r ? ' selected' : ''}>${r}</option>`).join('')}</select>
        </div>
        <div class="field">
          <label for="set-binding">装订（打印预留空白页）</label>
          <select id="set-binding">
            <option value="none"${s.binding === 'none' ? ' selected' : ''}>不考虑装订</option>
            <option value="cover"${s.binding === 'cover' ? ' selected' : ''}>封面背面留白</option>
            <option value="cover4"${s.binding === 'cover4' ? ' selected' : ''}>封面+封底背面留白（凑 4 的倍数页）</option>
          </select>
        </div>
      </div>
      <p class="hint" id="binding-note">${escapeHtml(bindingNote(s.binding || 'none'))}</p>
      <div class="field">
        <label for="set-styleKeywords">全局风格关键词（无风格参考图时的兜底）</label>
        <textarea id="set-styleKeywords" rows="2" placeholder="如：简洁现代渲染风格，柔和棚拍光影，低饱和灰白+品牌橙色调">${escapeHtml(s.styleKeywords)}</textarea>
      </div>
    </div>

    <div class="card">
      <h2>绘图通道（CanvasFlow）</h2>
      <div class="form-row">
        <div class="field">
          <label for="set-apiType">API 类型</label>
          <select id="set-apiType">
            <option value="agtoken"${s.apiType === 'agtoken' ? ' selected' : ''}>agtoken（同步直连，推荐）</option>
            <option value="apimart"${s.apiType === 'apimart' ? ' selected' : ''}>APIMart（提交+轮询）</option>
          </select>
        </div>
        <div class="field">
          <label for="set-model">默认模型</label>
          <select id="set-model">${(CATALOG[s.apiType] || []).map((m) => `<option value="${m.id}"${s.model === m.id ? ' selected' : ''}>${escapeHtml(m.label || m.id)}</option>`).join('')}</select>
        </div>
        <div class="field">
          <label for="set-resolution">分辨率</label>
          <select id="set-resolution">${(md.resolutions || ['1k']).map((r) => `<option value="${r}"${s.resolution === r ? ' selected' : ''}>${r}</option>`).join('')}</select>
        </div>
        <div class="field" id="quality-field"${md.qualities.length ? '' : ' hidden'}>
          <label for="set-quality">画质</label>
          <select id="set-quality">${md.qualities.map((q) => `<option value="${q}"${s.quality === q ? ' selected' : ''}>${q}</option>`).join('')}</select>
        </div>
      </div>
      <p class="hint" id="cf-mode-note">${escapeHtml(modeText(svcStatus))}</p>
      <div class="form-row">
        <div class="field"><label for="set-agtokenKey">agtoken API Key（桌面版桥接时可不填）</label><input type="password" id="set-agtokenKey" value="${escapeHtml(s.agtokenApiKey)}" autocomplete="off"></div>
        <div class="field"><label for="set-apimartKey">APIMart API Key（桌面版桥接时可不填）</label><input type="password" id="set-apimartKey" value="${escapeHtml(s.apimartApiKey)}" autocomplete="off"></div>
      </div>
      <div class="form-row">
        <div class="field"><label for="set-cfUrl">CanvasFlow 服务地址（留空自动探测）</label><input type="text" id="set-cfUrl" value="${escapeHtml(s.canvasflowUrl)}" placeholder="http://127.0.0.1:5173"></div>
        <div class="field"><label for="set-conc">生成并发数（1-5）</label><input type="number" id="set-conc" min="1" max="5" value="${clamp(Number(s.concurrency) || 3, 1, 5)}"></div>
      </div>
      <div class="field"><button class="btn" id="btn-test-cf" type="button">测试 CanvasFlow 连接</button><span class="hint" id="cf-status"></span></div>
    </div>`;

  const bind = (id, fn) => { $(id).addEventListener('change', () => { fn(); persist(); }); };
  $('#set-aspect').addEventListener('change', () => { s.aspectRatio = $('#set-aspect').value; persist(); });
  $('#set-binding').addEventListener('change', () => {
    s.binding = $('#set-binding').value;
    $('#binding-note').textContent = bindingNote(s.binding) + '导出 PDF 时自动插入空白页。';
    persist();
  });
  $('#set-styleKeywords').addEventListener('change', () => { s.styleKeywords = $('#set-styleKeywords').value.trim(); persist(); });
  /* 个人信息字段已随设置页移除（封面/封底文案在页面行手改即可） */

  bind('#set-apiType', () => {
    s.apiType = $('#set-apiType').value;
    const list = CATALOG[s.apiType] || [];
    if (!list.some((m) => m.id === s.model)) s.model = list[0] && list[0].id;
    renderSettings();
  });
  bind('#set-model', () => {
    s.model = $('#set-model').value;
    const md2 = modelDef(s);
    if (!md2.qualities.includes(s.quality)) s.quality = md2.qualities[0] || '';
    if (!(md2.resolutions || []).includes(s.resolution)) s.resolution = (md2.resolutions || ['1k'])[0];
    renderSettings();
  });
  bind('#set-resolution', () => { s.resolution = $('#set-resolution').value; });
  $('#set-quality').addEventListener('change', () => { s.quality = $('#set-quality').value; persist(); });
  bind('#set-agtokenKey', () => { s.agtokenApiKey = $('#set-agtokenKey').value.trim(); });
  bind('#set-apimartKey', () => { s.apimartApiKey = $('#set-apimartKey').value.trim(); });
  bind('#set-cfUrl', () => { s.canvasflowUrl = $('#set-cfUrl').value.trim(); });
  bind('#set-conc', () => { s.concurrency = clamp(Number($('#set-conc').value) || 3, 1, 5); });
  $('#btn-test-cf').addEventListener('click', async () => {
    const el = $('#cf-status');
    el.textContent = '检测中…';
    try {
      persist(true);
      svcStatus = await api('/api/canvasflow-status', { method: 'POST', body: '{}' });
      el.textContent = svcStatus.serviceReachable ? ('已连接 ' + svcStatus.service + '（' + (svcStatus.mode === 'desktop' ? '桌面桥，免密钥' : 'node 服务') + '）') : ('未连接：' + (svcStatus.error || '本地服务不在线'));
      const note = $('#cf-mode-note');
      if (note) note.textContent = modeText(svcStatus);
    } catch (e) {
      el.textContent = '检测失败：' + e.message;
    }
    refreshServiceDot();
  });
}

/* ================= 参考图库视图 ================= */

async function scanAndMergeRefs(rootPath) {
  const r = await api('/api/scan-refs', { method: 'POST', body: JSON.stringify({ rootPath }) });
  const lib = state.refLibrary;
  lib.rootPath = r.rootPath;
  lib.folders = r.folders || {};
  const merged = {};
  for (const [type, imgs] of Object.entries(r.sections)) {
    merged[type] = imgs.map((img) => {
      const old = (lib.sections[type] || []).find((x) => x.path === img.path);
      return { path: img.path, name: img.name, enabled: old ? !!old.enabled : false };
    });
  }
  lib.sections = merged;
  const allPaths = Object.values(merged).flat().map((x) => x.path);
  if (lib.styleRefPath && !allPaths.includes(lib.styleRefPath)) lib.styleRefPath = '';
  persist();
  return r;
}

function renderRefs(scanned) {
  const lib = state.refLibrary;
  lib.folders = lib.folders || {};
  const root = $('#view-refs');
  const groupTypes = ['style', 'cover', 'intro', 'toc'].concat(SECTIONS.map((s) => s.type)).concat(['backcover']);
  const groupName = (t) => {
    if (t === 'style') return '风格参考（全局，必选一张）';
    if (FIXED_PAGES[t]) return FIXED_PAGES[t].name + '（固定页样式参考）';
    return SECTION_MAP[t].name;
  };
  const folderName = (p) => (p ? String(p).split(/[\\/]/).pop() : '');

  let groupsHtml = '';
  for (const t of groupTypes) {
    const images = lib.sections[t] || [];
    const folder = lib.folders[t] || '';
    const cards = images.map((img) => `
            <figure class="ref-card${img.enabled ? ' enabled' : ''}${lib.styleRefPath === img.path ? ' is-style-ref' : ''}" data-path="${escapeHtml(img.path)}">
              <img src="${refImageUrl(img.path)}" alt="${escapeHtml(img.name)}">
              <figcaption class="ref-name" title="${escapeHtml(img.name)}">${escapeHtml(img.name)}</figcaption>
              <div class="ref-ops">
                ${t === 'style'
                  ? '<span class="hint">点 ★ 选用</span>'
                  : `<label><input type="checkbox" class="ref-enable"${img.enabled ? ' checked' : ''}> 选用</label>`}
                <button class="btn-icon star-btn${lib.styleRefPath === img.path ? ' on' : ''}" type="button" title="设为全局风格参考图（再点取消）" aria-label="设为全局风格参考图">★</button>
              </div>
            </figure>`).join('');
    const chosen = images.find((r) => r.enabled);
    const summary = t === 'style'
      ? (lib.styleRefPath ? '已选 ★ ' + escapeHtml(folderName(lib.styleRefPath)) : (images.length ? '未选择——点图片上的 ★' : ''))
      : (chosen ? '已选用：' + escapeHtml(chosen.name) : (images.length ? '未选用——勾选一张作为该页样式参考' : ''));
    groupsHtml += `
      <div class="section-group" data-type="${t}">
        <div class="section-group-head">
          <span class="name">${escapeHtml(groupName(t))}</span>
          <span class="count">${summary}</span>
          <span class="hint folder-hint" title="${escapeHtml(folder)}">${folder ? '文件夹：' + escapeHtml(folderName(folder)) : '未找到对应子文件夹'}</span>
        </div>
        ${images.length
          ? `<div class="ref-grid">${cards}</div>`
          : `<div class="hint ref-empty">暂无图片——把图片放进 ${escapeHtml(folder || '对应子文件夹')} 后点「刷新」</div>`}
      </div>`;
  }

  root.innerHTML = `
    <div class="card">
      <h2>参考图库目录</h2>
      <div class="form-row">
        <div class="field" style="flex:3"><input type="text" id="ref-root" value="${escapeHtml(lib.rootPath)}" placeholder="默认为项目目录下的 参考图库"></div>
        <div class="field" style="flex:0"><button class="btn" id="btn-copy-root" type="button">复制路径</button></div>
        <div class="field" style="flex:0"><button class="btn" id="btn-clear-sel" type="button" title="取消所有文件夹的选用与风格参考">清空全部选用</button></div>
        <div class="field" style="flex:0"><button class="btn btn-primary" id="btn-scan" type="button">刷新</button></div>
      </div>
      <p class="hint">参考图库默认在项目目录下，启动时已按作品集顺序自动创建编号子文件夹（${escapeHtml(window.PORTFOLIO_FOLDER_HINT)}）。把图片放进对应文件夹后点「刷新」（切到本页也会自动刷新）。<strong>刷新不会自动选用任何图片</strong>：每个文件夹里勾「选用」一张作为该页「样式参考图」（单选）；「00 风格参考」里点 ★ 选一张作为全局风格参考图（每页第1张参考图，再点一次取消）。</p>
    </div>
    <div class="card"><h2>板块分组</h2>${groupsHtml}</div>`;

  $('#btn-scan').addEventListener('click', async () => {
    const rootPath = $('#ref-root').value.trim();
    if (!rootPath) { toast('请先填写参考图库目录'); return; }
    try {
      const r = await scanAndMergeRefs(rootPath);
      renderRefs(true);
      toast('已刷新：' + Object.values(r.sections).reduce((n, a) => n + a.length, 0) + ' 张图片');
    } catch (e) {
      toast('刷新失败：' + e.message);
    }
  });
  $('#btn-clear-sel').addEventListener('click', () => {
    if (!confirm('取消所有文件夹的选用，并清空全局风格参考图？')) return;
    for (const arr of Object.values(lib.sections)) for (const img of arr) img.enabled = false;
    lib.styleRefPath = '';
    persist();
    renderRefs(true);
    toast('已清空全部选用');
  });
  $('#btn-copy-root').addEventListener('click', async () => {
    const input = $('#ref-root');
    try {
      await navigator.clipboard.writeText(input.value);
    } catch (e) {
      input.select();
      document.execCommand('copy');
    }
    toast('路径已复制');
  });

  root.querySelectorAll('.ref-card').forEach((card) => {
    const p = card.dataset.path;
    const enable = card.querySelector('.ref-enable');
    if (enable) {
      // 每个文件夹只选用一张：勾新的自动取消旧的；取消勾选即清空
      enable.addEventListener('change', (e) => {
        const type = card.closest('.section-group').dataset.type;
        for (const img of (lib.sections[type] || [])) img.enabled = e.target.checked && img.path === p;
        persist();
        renderRefs(true);
      });
    }
    card.querySelector('.star-btn').addEventListener('click', () => {
      lib.styleRefPath = lib.styleRefPath === p ? '' : p;
      persist();
      renderRefs(true);
      toast(lib.styleRefPath ? '已设为全局风格参考图' : '已取消全局风格参考图');
    });
  });

  // 切到本页时自动读取参考图库（文件系统为准），读完重绘一次
  if (!scanned && lib.rootPath) {
    scanAndMergeRefs(lib.rootPath)
      .then(() => renderRefs(true))
      .catch((e) => toast('自动刷新参考图库失败：' + e.message));
  }
}

/* ================= 作品集视图（结构编辑 + 生成合并） ================= */

const genState = { running: false, queue: [], cancelled: new Set() };

const STATUS_BADGE = {
  idle: '<span class="badge">待生成</span>',
  queued: '<span class="badge">排队中</span>',
  running: '<span class="badge running">生成中…</span>',
  done: '<span class="badge done">已完成</span>',
  failed: '<span class="badge failed">失败</span>',
  cancelled: '<span class="badge">已取消</span>',
  locked: '<span class="badge locked">待产品图确认</span>'
};

function pageSub(page) {
  return page.pageType === 'section' ? '板块页 · ' + SECTION_MAP[page.sectionType].phase : '固定页';
}

function refNoteFor(page) {
  const refType = page.pageType === 'section' ? ((sectionOf(page.productId, page.sectionType) || {}).baseType || page.sectionType) : page.pageType;
  const sec = page.pageType === 'section' ? sectionOf(page.productId, page.sectionType) : null;
  if (sec && sec.layoutRestore === false) return '版式还原已关';
  const chosen = enabledSectionRefs(refType)[0];
  return chosen ? '样式参考：' + chosen.name : '无样式参考图';
}

function historyStripHtml(idValue, hist, currentIndex, viewRole, delRole, idAttr) {
  if (!hist || !hist.length) return '';
  const thumbs = hist.map((h, i) => `
      <span class="hist-item">
        <button class="hist-thumb${i === currentIndex ? ' current' : ''}" data-role="${viewRole}" ${idAttr}="${escapeHtml(idValue)}" data-i="${i}" type="button" title="放大查看${i === currentIndex ? '（当前使用）' : ''}">
          <img src="${dataImageUrl(h.imagePath)}" alt="" onerror="this.outerHTML='<span class=hist-lost>文件丢失</span>'">
        </button>
        <button class="hist-del" data-role="${delRole}" ${idAttr}="${escapeHtml(idValue)}" data-i="${i}" type="button" title="删除此结果" aria-label="删除此结果">✕</button>
      </span>`).join('');
  return `<div class="hist-strip"><span class="hint">结果（点击放大查看）：</span>${thumbs}</div>`;
}

/* 目录页「白底图入参考」可引用的项目数（有当前白底图的项目） */
function tocProductRefCount() {
  return state.products.filter((p) => currentProductImagePath(p.id)).length;
}

function toolbarHtml() {
  const pages = computePageOrder();
  const pending = pages.filter((p) => !pageLocked(p) && pageResult(p.key).status !== 'done').length;
  const s = state.settings;
  const md = modelDef(s);
  return `
    <button class="btn btn-primary" data-role="gen-all" type="button"${genState.running ? ' disabled' : ''}>生成全部待处理（${pending}）</button>
    ${genState.running ? '<span class="hint">生成中，剩余 ' + genState.queue.length + ' 页…</span>' : ''}
    <span class="hint">并发 ${clamp(Number(s.concurrency) || 3, 1, 5)} · 错峰 500ms · ${escapeHtml(md.label || md.id)} · ${escapeHtml(aspectRatioFor(s))} · ${escapeHtml(s.resolution)}</span>`;
}

function portfolioWarnings() {
  const list = [];
  if (svcStatus && svcStatus.serviceReachable && svcStatus.needsApiKey && !state.settings.agtokenApiKey && !state.settings.apimartApiKey) {
    list.push('当前为 node 服务模式且未填 API Key，生成会失败（设置 → 绘图通道，或改用 CanvasFlow 桌面版）。');
  } else if (svcStatus && !svcStatus.serviceReachable) {
    list.push('CanvasFlow 未连接，生成会失败：运行 CanvasFlow 桌面版（免填密钥）或 node server.js。');
  }
  return list;
}

function renderPortfolio() {
  renderPortfolioFlip();
}

/* ================= 横版翻页模式（左侧目录勾选/排序 + 右侧单页，提示词直接展开不弹窗） ================= */

let flipKey = null;   // 翻页模式当前显示的页 key

function flipPages() { return canonicalPages(true); }

function pageEnabled(page) {
  if (page.pageType === 'section') {
    const sec = sectionOf(page.productId, page.sectionType);
    return !!(sec && sec.enabled);
  }
  return !!state.structure[page.key];
}

function ensureFlipKey() {
  const list = flipPages();
  if (!list.some((p) => p.key === flipKey)) flipKey = list.length ? list[0].key : null;
}

function gotoFlip(delta) {
  const list = flipPages();
  ensureFlipKey();
  const i = list.findIndex((p) => p.key === flipKey);
  const to = clamp(i + delta, 0, list.length - 1);
  if (to !== i && to >= 0) { flipKey = list[to].key; refreshFlipAll(); }
}

/* 目录拖拽直接作用于结构（与竖版互通）：板块在编组内重排 = sections 重排；编组重排 = products 重排 */
function flipReorderSection(pid, from, to) {
  const p = productById(pid);
  if (!p || from === to) return;
  const [moved] = p.sections.splice(from, 1);
  p.sections.splice(to, 0, moved);
  persist();
  refreshFlipAll();
}

function flipReorderProduct(from, to) {
  if (from === to) return;
  const [moved] = state.products.splice(from, 1);
  state.products.splice(to, 0, moved);
  persist();
  refreshFlipAll();
}

const TOC_DOT_TIP = { idle: '待生成', queued: '排队中', running: '生成中', done: '已完成', failed: '失败', cancelled: '已取消', locked: '待产品图确认' };

/* 目录条目：固定页显示页名，板块页在编组内只显示板块名（产品名在编组头）；idx 为全局页码（与右侧 x/N 一致） */
function flipTocItemHtml(p, name, idx) {
  const pr = pageResult(p.key);
  const status = pageLocked(p) && pr.status !== 'running' && pr.status !== 'done' ? 'locked' : pr.status;
  return `
      <li class="flip-toc-item${p.key === flipKey ? ' current' : ''}${pageEnabled(p) ? '' : ' dimmed'}" data-role="flip-goto" data-key="${p.key}" title="${escapeHtml(pageTitle(p))}">
        <span class="drag-handle" draggable="true" title="拖拽排序" aria-label="拖拽排序">⋮⋮</span>
        <span class="toc-idx">${idx}</span>
        <span class="toc-name">${escapeHtml(name)}</span>
        ${p.pageType === 'section' && (sectionOf(p.productId,p.sectionType) || {}).custom ? `<button class="btn-icon" data-role="delete-custom-page" data-key="${p.key}" aria-label="删除自定义页${escapeHtml(name)}">×</button>` : ''}
        <label class="toc-en hint" title="启用后计入预览、导出与批量生成"><input type="checkbox" class="toc-enable" role="switch" aria-label="启用${escapeHtml(name)}" data-key="${p.key}"${pageEnabled(p) ? ' checked' : ''}><span class="toc-switch-track" aria-hidden="true"></span></label>
      </li>`;
}

/* 编组头内的产品白底图状态条：上传/生成入口（管理弹窗）+ 待确认时就地确认 */
function flipGateLineHtml(p) {
  const pi = productImage(p.id);
  const cur = currentProductImagePath(p.id);
  const badge = pi && pi.status === 'confirmed'
    ? '<span class="badge done">已确认</span>'
    : (cur ? '<span class="badge locked">待确认</span>' : '<span class="badge">未生成</span>');
  const confirmBtn = cur && (!pi || pi.status !== 'confirmed')
    ? `<button class="btn btn-sm btn-primary" data-role="gate-confirm" data-pid="${p.id}" type="button">确认当前</button>`
    : '';
  return `
        <div class="flip-gate-line">
          ${cur
            ? `<img class="gate-thumb" src="${dataImageUrl(cur)}" alt="当前白底图" title="点击放大" onclick="openLightbox(this.getAttribute('src'))">`
            : '<span class="gate-thumb hint">无图</span>'}
          <span class="hint">产品白底图</span>${badge}
          <button class="btn btn-sm" data-role="gate-gen" data-pid="${p.id}" type="button" title="AI 生成或上传本地白底图；生成任何页面前需先确认">生成 / 上传</button>
          ${confirmBtn}
        </div>`;
}

/* 目录编组结构：固定页组 → 产品编组×N（组头改名/改主题/删除，组内板块勾选与拖拽） → 收尾 */
function flipTocHtml() {
  const pages = flipPages();
  ensureFlipKey();
  let idx = 0;   // 全局页码，与右侧 x/N 翻页计数一致
  const item = (p, name) => flipTocItemHtml(p, name, ++idx);

  const fixedGroup = `
      <div class="flip-group">
        <div class="flip-group-title">固定页</div>
        <ol class="group-pages">${['cover', 'intro', 'toc'].filter((k) => pages.some((p) => p.key === k)).map((k) => item(pageFromKey(k), FIXED_PAGES[k].name)).join('')}</ol>
      </div>`;

  const productGroups = state.products.map((p) => {
    const secPages = pages.filter((pg) => pg.pageType === 'section' && pg.productId === p.id);
    return `
      <div class="flip-group" data-pid="${p.id}" data-drag="1">
        <div class="flip-group-head">
          <span class="drag-handle" draggable="true" title="拖拽排序产品" aria-label="拖拽排序产品">⋮⋮</span>
          <input type="text" class="g-name" value="${escapeHtml(p.name)}" placeholder="产品名" aria-label="产品名">
          <button class="btn-icon" data-role="del-product" data-pid="${p.id}" type="button" title="删除产品" aria-label="删除产品">✕</button>
        </div>
        <button class="btn btn-sm" data-role="project-settings" data-pid="${escapeHtml(p.id)}" type="button">项目设置</button>
        <p class="hint project-summary">${escapeHtml(p.theme || '在项目设置中填写简介、管理产品图与独立参考图')}</p>
        ${flipGateLineHtml(p)}
        <ol class="group-pages">${secPages.map((pg) => item(pg, SECTION_MAP[pg.sectionType].name)).join('')}</ol>
        <button class="btn btn-sm" type="button" data-role="add-custom-page" data-pid="${escapeHtml(p.id)}">＋ 添加自定义内容页</button>
      </div>`;
  }).join('');

  const backGroup = pages.some((p) => p.key === 'backcover') ? `
      <div class="flip-group">
        <div class="flip-group-title">收尾</div>
        <ol class="group-pages">${item(pageFromKey('backcover'), FIXED_PAGES.backcover.name)}</ol>
      </div>` : '';

  return `
    <aside class="flip-toc">
      <div class="flip-toc-head">目录 <span class="hint">${pages.length} 页 · 拖 ⋮⋮ 排序</span></div>
      <div class="flip-groups">${fixedGroup}${productGroups}</div>
      ${backGroup}
      <div style="margin-top:10px"><button class="btn btn-sm" data-role="add-product" type="button">＋ 新增产品</button></div>
      <p class="hint" style="margin:8px 0 0">勾选计入预览、导出与批量生成；组头拖 ⋮⋮ 调产品顺序，组内拖 ⋮⋮ 调板块顺序，与竖版列表互通。</p>
    </aside>`;
}

/* 翻页模式当前页（stage 与编辑面板共用） */
function flipCurrentPage() {
  const list = flipPages();
  ensureFlipKey();
  return flipKey ? list.find((p) => p.key === flipKey) || null : null;
}

/* 翻页模式中间列：页头 + 门控 + 结果大图（等宽 1080px，与竖版等内容区一致） */
function flipStageHtml() {
  const list = flipPages();
  ensureFlipKey();
  const page = flipKey ? list.find((p) => p.key === flipKey) : null;
  if (!page) return '<div class="card empty-tip">还没有页面——先启用封面或添加产品。</div>';
  const idx = list.indexOf(page);
  const pr = pageResult(page.key);
  const locked = pageLocked(page);
  const status = locked && pr.status !== 'running' && pr.status !== 'done' ? 'locked' : pr.status;
  const cur = currentImagePath(page.key);
  const sec = page.pageType === 'section' ? sectionOf(page.productId, page.sectionType) : null;
  const layoutOn = sec ? sec.layoutRestore !== false : true;
  const genBtn = genState.running && genState.queue.includes(page.key)
    ? `<button class="btn btn-sm btn-danger" data-role="cancel" data-key="${page.key}" type="button">取消</button>`
    : `<button class="btn btn-sm btn-primary" data-role="gen" data-key="${page.key}" type="button"${locked || !pageEnabled(page) ? ' disabled title="' + (locked ? '先生成并确认产品白底图' : '先在左侧目录勾选启用该页') + '"' : ''}>${status === 'done' ? '重新生成' : '生成'}</button>`;

  /* 未确认产品白底图时的门控行（生成前置条件），直接摆在当前页上方 */
  let gates = '';
  if (locked) {
    gates = page.pageType === 'section'
      ? productGateHtml(productById(page.productId))
      : state.products.filter((p) => productActive(p) && !productImageConfirmed(p.id)).map(productGateHtml).join('');
    if (gates) gates = `<div class="flip-gates">${gates}</div>`;
  }

  return `
    <div class="flip-page" data-key="${page.key}">
      <div class="flip-page-head">
        <button class="btn btn-sm" data-role="flip-prev" type="button" aria-label="上一页"${idx <= 0 ? ' disabled' : ''}>‹</button>
        <button class="btn btn-sm" data-role="flip-next" type="button" aria-label="下一页"${idx >= list.length - 1 ? ' disabled' : ''}>›</button>
        <span class="hint" title="← / → 键也可翻页">${idx + 1} / ${list.length}</span>
        <span class="page-title">${escapeHtml(pageTitle(page))}</span>
        ${STATUS_BADGE[status] || ''}
        <span class="flip-page-ops">
          ${sec ? `<label class="hint"><input type="checkbox" class="sec-layout" data-key="${page.key}"${layoutOn ? ' checked' : ''}> 版式还原</label>` : ''}
          ${page.pageType === 'toc' ? `<label class="hint" title="勾选后把各项目当前白底图一并作为参考图发给 AI，便于目录条目带产品小图"><input type="checkbox" class="toc-prod-ref" data-key="${page.key}"${state.tocProductRefs ? ' checked' : ''}> 白底图入参考（${tocProductRefCount()}）</label>` : ''}
          <label class="btn btn-sm" title="把已有的版面图上传为该页结果（与生成结果同等使用）">上传结果图<input type="file" class="page-upload" data-key="${page.key}" accept="image/png,image/jpeg,image/webp" hidden></label>
          ${genBtn}
        </span>
      </div>
      <div class="flip-page-sub">
        <span class="page-sub">${escapeHtml(pageSub(page))} · ${escapeHtml(refNoteFor(page))}</span>
        ${pr.error ? `<div class="prompt-error">${escapeHtml(pr.error)}</div>` : ''}
      </div>
      ${gates}
      <div class="flip-image-col">
        ${cur
          ? `<img class="flip-img" src="${dataImageUrl(cur)}" alt="当前结果" title="点击放大" onclick="openLightbox(this.getAttribute('src'))" onerror="this.outerHTML='<div class=preview-lost>该页图片文件已丢失（data 目录下的文件被删除或移动）——重新生成即可恢复</div>'">`
          : '<div class="img-placeholder hint">该页还没有结果图<br>点上方「生成」或「上传结果图」</div>'}
        ${(pr.history && pr.history.length) ? historyStripHtml(page.key, pr.history, pr.currentIndex, 'hist', 'hist-del', 'data-key') : ''}
      </div>
    </div>`;
}

/* 翻页模式右侧编辑边栏（与左侧目录同宽）：文案/介绍编辑器 + 提示词区直接展开（不弹窗） */
function flipEditPanelHtml() {
  const page = flipCurrentPage();
  if (!page) return '<div class="empty-tip">还没有页面</div>';
  const pr = pageResult(page.key);
  const built = buildPagePrompt(page);
  const text = pr.promptOverride || built.prompt;
  const delta = (state.pageRefDeltas && state.pageRefDeltas[page.key]) || {};
  const refThumbs = built.refs.map((r, i) => `
      <figure class="ref-mini ref-clickable" data-kind="${escapeHtml(r.kind || '')}" data-type="${escapeHtml(r.sectionType || '')}" data-pid="${escapeHtml(r.productId || '')}" title="点击更换这张参考图（本页覆盖）">
        <img src="${anyImageUrl(r.path)}" alt="${escapeHtml(r.label)}">
        <button class="ref-x" data-role="ref-remove" data-kind="${escapeHtml(r.kind || '')}" data-pid="${escapeHtml(r.productId || '')}" data-path="${escapeHtml(r.path)}" type="button" title="本页移除这张参考图" aria-label="本页移除这张参考图">✕</button>
        <figcaption class="hint">第${i + 1}张 · ${escapeHtml(r.label)}</figcaption>
      </figure>`).join('');
  const intro = page.pageType === 'intro' && state.introForm;
  return `
    <div class="flip-panel-page" data-key="${page.key}">
      ${panelStyleRefHtml()}
      ${intro ? introFormHtml() : copyEditorHtml(page.key, getPageCopy(page), isCopyManual(page), { researchAsk: isResearchSection(page) })}
      <div class="flip-prompt">
        <div class="flip-prompt-head">
          <strong>提示词</strong>
          <span class="prompt-count hint" data-key="${escapeHtml(page.key)}">（${text.length} 字 · ${built.refs.length} 张参考图）</span>
          <span class="manual-tag"${pr.promptOverride ? '' : ' hidden'}>已手改</span>
        </div>
        <div class="prompt-refs">${refThumbs}<button class="ref-add" data-role="ref-add" data-key="${escapeHtml(page.key)}" type="button" title="添加补充参考图（可多选）">＋</button></div>
        <p class="hint prompt-note"${pr.promptOverride ? '' : ' hidden'}>提示词已手改，文案修改不会自动带入；点「恢复默认提示词」后生效。</p>
        <textarea class="prompt-edit" data-key="${escapeHtml(page.key)}" rows="${clamp(Math.ceil(text.length / 110), 6, 14)}">${escapeHtml(text)}</textarea>
        <div class="modal-ops">
          <button class="btn btn-sm" data-role="prompt-reset" data-key="${escapeHtml(page.key)}" type="button">恢复默认提示词</button>
          ${pageDeltaHas(delta) ? `<button class="btn btn-sm" data-role="ref-reset" data-key="${escapeHtml(page.key)}" type="button">恢复默认参考图</button>` : ''}
          <span class="hint">参考图可点 ✕ 本页移除、点图更换（仅影响本页）。</span>
        </div>
      </div>
    </div>`;
}

/* 编辑面板顶部：全局风格参考（按钮事件走同一委托） */
function panelStyleRefHtml() {
  const p = state.refLibrary.styleRefPath;
  return `
      <div class="flip-panel-style">
        <div class="flip-panel-style-head"><strong>全局风格参考</strong>${p ? '<button class="btn btn-sm" data-role="style-ref-clear" type="button">清除</button>' : ''}</div>
        <div class="flip-panel-style-line">
          ${p
            ? `<img class="panel-style-thumb" src="${refImageUrl(p)}" alt="全局风格参考图" title="点击放大" onclick="openLightbox(this.getAttribute('src'))">`
            : '<span class="panel-style-thumb hint">未设置</span>'}
          <button class="btn btn-sm btn-primary" data-role="style-ref-pick" type="button">${p ? '更换' : '选择'}</button>
        </div>
        <p class="hint" style="margin:4px 0 0">未设置项目独立风格时使用；项目风格优先，单页手动覆盖最高。封面沿用封面样式参考。</p>
      </div>`;
}

function renderPortfolioFlip() {
  const root = $('#view-portfolio');
  root.classList.add('view-flip');
  const warnings = portfolioWarnings().map((w) => `<div class="warn-note flip-warn">${escapeHtml(w)}</div>`).join('');
  root.innerHTML = `
    <div class="flip-topbar">
      <div id="pf-toolbar" class="gen-toolbar">${toolbarHtml()}</div>
      ${warnings}
    </div>
    <div class="flip-wrap">
      ${flipTocHtml()}
      <div class="flip-stage" id="flip-stage">${flipStageHtml()}</div>
      <aside class="flip-edit-panel" id="flip-edit-panel">${flipEditPanelHtml()}</aside>
    </div>`;
  attachFlipDrag(root);
  resizeCopyContent(root);
}

/* 两层拖拽：产品编组（data-drag）重排 products；编组内板块条目重排 sections。enableDrag 内部 stopPropagation 防串层 */
function attachFlipDrag(scopeEl) {
  const root = scopeEl || $('#view-portfolio');
  const groupsEl = root.querySelector('.flip-groups');
  if (groupsEl) enableDrag(groupsEl, '.flip-group[data-drag]', flipReorderProduct, true);
  root.querySelectorAll('.flip-group[data-pid] .group-pages').forEach((listEl) => {
    const pid = listEl.closest('.flip-group').dataset.pid;
    enableDrag(listEl, '.flip-toc-item', (from, to) => flipReorderSection(pid, from, to), true);
  });
}

function refreshFlipToc() {
  const el = document.querySelector('#view-portfolio .flip-toc');
  if (!el) return;
  el.outerHTML = flipTocHtml();
  attachFlipDrag();
}

function refreshFlipStage() {
  const el = $('#flip-stage');
  if (el) el.innerHTML = flipStageHtml();
}

function refreshFlipEditPanel() {
  const el = document.querySelector('#flip-edit-panel');
  if (el) { el.innerHTML = flipEditPanelHtml(); resizeCopyContent(el); }
}

function refreshFlipAll() { refreshFlipToc(); refreshFlipStage(); refreshFlipEditPanel(); }

/* 翻页模式：文案/参考图变化后就地更新提示词区（字数、覆盖标记、未覆盖时重填文本） */
function refreshFlipPromptMeta(key) {
  const pageEl = document.querySelector('#flip-edit-panel .flip-panel-page[data-key="' + key + '"]');
  const page = pageFromKey(key);
  if (!pageEl || !page) return;
  const pr = pageResult(key);
  const built = buildPagePrompt(page);
  const text = pr.promptOverride || built.prompt;
  const cnt = pageEl.querySelector('.prompt-count');
  if (cnt) cnt.textContent = '（' + text.length + ' 字 · ' + built.refs.length + ' 张参考图）';
  const note = pageEl.querySelector('.prompt-note');
  if (note) note.hidden = !pr.promptOverride;
  const tag = pageEl.querySelector('.manual-tag');
  if (tag) tag.hidden = !pr.promptOverride;
  const ta = pageEl.querySelector('.prompt-edit');
  if (ta && !pr.promptOverride && document.activeElement !== ta) ta.value = text;
}

/* 翻页模式提示词就地保存（input 防抖与失焦 change 共用）：非默认内容即覆盖，恢复默认即删除覆盖 */
let promptEditTimer = null;
function applyPromptEdit(ta) {
  const key = ta.dataset.key;
  const page = pageFromKey(key);
  if (!page) return;
  const def = buildPagePrompt(page).prompt;
  const pr = pageResult(key);
  if (ta.value.trim() && ta.value.trim() !== def) pr.promptOverride = ta.value.trim();
  else delete pr.promptOverride;
  persist();
  refreshFlipPromptMeta(key);
}

function refreshToolbar() {
  const el = document.querySelector('#pf-toolbar');
  if (el) el.innerHTML = toolbarHtml();
}

/* 就地刷新一个页面行（横版：目录状态点 + 当前页内容与编辑面板） */
function refreshPageRow(key) {
  refreshFlipToc();
  if (flipKey === key) { refreshFlipStage(); refreshFlipEditPanel(); }
}

function refreshPortfolioCopy(key, ed, isReset) {
  refreshCopyEditor(ed, pageFromKey(key), isReset);
  refreshFlipPromptMeta(key);
  // 目录页文案随产品项目名联动（横版下目录页正显示时由 refreshFlipPromptMeta 更新）
}

function deleteHistoryItem(key, i) {
  const pr = pageResult(key);
  const h = pr.history && pr.history[i];
  if (!h) return;
  pr.history.splice(i, 1);
  if (pr.currentIndex >= pr.history.length) pr.currentIndex = Math.max(0, pr.history.length - 1);
  if (!pr.history.length) { pr.status = 'idle'; pr.error = ''; }
  persist();
  refreshPageRow(key);
  api('/api/delete-image', { method: 'POST', body: JSON.stringify({ path: h.imagePath }) }).catch(() => {});
}

function deleteProductHistoryItem(pid, i) {
  const pi = productImage(pid);
  const h = pi && pi.history && pi.history[i];
  if (!h) return;
  pi.history.splice(i, 1);
  if (pi.currentIndex >= pi.history.length) pi.currentIndex = Math.max(0, pi.history.length - 1);
  if (!pi.history.length) pi.status = 'none';
  else if (pi.status === 'confirmed') pi.status = 'pending'; // 当前张变了需重新确认
  persist();
  renderPortfolio();
  api('/api/delete-image', { method: 'POST', body: JSON.stringify({ path: h.imagePath }) }).catch(() => {});
}

/* ---------- 作品集事件委托（一次绑定，渲染后无需重挂） ---------- */

function bindPortfolioEvents() {
  const root = $('#view-portfolio');

  root.addEventListener('click', (e) => {
    const el = e.target.closest('[data-role]');
    if (!el) {
      /* 翻页模式：参考图缩略图（非 ✕ 部位）点击更换这张参考（仅本页覆盖），与提示词弹窗同交互 */
      const refFig = e.target.closest('.ref-mini.ref-clickable');
      if (refFig && refFig.dataset.kind) {
        const pageEl = refFig.closest('.flip-page, .flip-panel-page');
        const key = pageEl ? pageEl.dataset.key : '';
        if (!key || !pageFromKey(key)) return;
        const kind = refFig.dataset.kind;
        const d = pageDelta(key);
        if (kind === 'style') {
          openRefGridPicker({
            title: '替换本页风格参考图',
            selected: d.stylePath ? [d.stylePath] : [],
            hint: '选一张作为本页风格参考（仅本页覆盖，不动全局设置）；再点当前选中图可清除覆盖。',
            onPick: (p) => {
              const dd = pageDelta(key);
              activePicker = null;
              if (dd.stylePath === p) dd.stylePath = '';
              else { dd.stylePath = p; dd.noStyle = false; }
              persist();
              closeModal();
              refreshFlipEditPanel();
            }
          });
        } else if (kind === 'layout') {
          openRefGridPicker({
            title: '替换本页「' + escapeHtml(sectionDisplayName(refFig.dataset.type)) + '」样式参考图',
            selected: d.layoutPath ? [d.layoutPath] : [],
            hint: '选一张作为本页样式参考（仅本页覆盖，不动参考图库的选用）；再点当前选中图可清除覆盖。',
            onPick: (p) => {
              const dd = pageDelta(key);
              activePicker = null;
              if (dd.layoutPath === p) dd.layoutPath = '';
              else { dd.layoutPath = p; dd.noLayout = false; }
              persist();
              closeModal();
              refreshFlipEditPanel();
            }
          });
        } else if (kind === 'product' && refFig.dataset.pid) {
          openModal(productImageModalHtml(refFig.dataset.pid));
        }
        /* kind === 'extra'：缩略图点击不动作，移除用 ✕ */
      }
      return;
    }
    const role = el.dataset.role;
    const key = el.dataset.key;
    const pid = el.dataset.pid;
    if (role === 'gen-all') {
      const keys = computePageOrder().filter((p) => !pageLocked(p) && pageResult(p.key).status !== 'done').map((p) => p.key);
      if (!keys.length) { toast('没有待生成页面'); return; }
      generatePages(keys);
    } else if (role === 'gen') {
      if (genState.running) return;
      if (el.disabled) return;
      generatePages([key]);
    } else if (role === 'cancel') {
      genState.cancelled.add(key);
      toast('已标记取消');
    } else if (role === 'hist') {
      const pr = pageResult(key);
      const i = Number(el.dataset.i);
      if (pr.history && pr.history[i]) {
        openLightbox(dataImageUrl(pr.history[i].imagePath), { key, index: i, isCurrent: i === pr.currentIndex });
      }
    } else if (role === 'hist-del') {
      e.stopPropagation();
      deleteHistoryItem(key, Number(el.dataset.i));
    } else if (role === 'flip-goto') {
      if (e.target.closest('input, .drag-handle, .toc-en')) return;   // 勾选/拖拽把手不触发跳页
      flipKey = key;
      refreshFlipAll();
    } else if (role === 'flip-prev') {
      gotoFlip(-1);
    } else if (role === 'flip-next') {
      gotoFlip(1);
    } else if (role === 'prompt-reset') {
      /* 翻页模式提示词区的恢复默认（弹窗内的同角色由 modal-root 处理） */
      if (!el.closest('.flip-page, .flip-panel-page')) return;
      delete pageResult(key).promptOverride;
      persist();
      refreshFlipEditPanel();
      toast('已恢复默认提示词');
    } else if (role === 'ref-remove') {
      /* 翻页模式参考图 ✕ 移除（弹窗内的同角色由 modal-root 处理） */
      const pageEl = el.closest('.flip-page, .flip-panel-page');
      const fkey = pageEl ? pageEl.dataset.key : '';
      const page = pageFromKey(fkey);
      if (!page) return;
      const d = pageDelta(fkey);
      const kind = el.dataset.kind;
      if (kind === 'style') { d.noStyle = true; d.stylePath = ''; }
      else if (kind === 'layout') { d.noLayout = true; d.layoutPath = ''; }
      else if (kind === 'product' && el.dataset.pid) {
        if (!d.skipProducts.includes(el.dataset.pid)) d.skipProducts.push(el.dataset.pid);
      } else if (kind === 'extra') {
        const ix = d.extra.indexOf(el.dataset.path);
        if (ix >= 0) d.extra.splice(ix, 1);
      }
      persist();
      refreshFlipEditPanel();
    } else if (role === 'ref-reset') {
      const pageEl = el.closest('.flip-page, .flip-panel-page');
      const fkey = pageEl ? pageEl.dataset.key : '';
      if (!fkey || !pageFromKey(fkey)) return;
      delete state.pageRefDeltas[fkey];
      persist();
      refreshFlipEditPanel();
      toast('已恢复本页默认参考图');
    } else if (role === 'ref-add' && el.closest('.flip-page, .flip-panel-page')) {
      const pageEl = el.closest('.flip-page, .flip-panel-page');
      const fkey = pageEl.dataset.key;
      const d = pageDelta(fkey);
      openRefGridPicker({
        title: '添加补充参考图（可多选）',
        multi: true,
        selected: [...d.extra],
        hint: '点击图片加入本页补充参考，再点一次移出；选完点「完成」。',
        onPick: (p) => {
          const dd = pageDelta(fkey);
          const ix = dd.extra.indexOf(p);
          if (ix >= 0) dd.extra.splice(ix, 1);
          else dd.extra.push(p);
          persist();
          refreshFlipPromptMeta(fkey);
          return dd.extra.includes(p);
        },
        onDone: () => { closeModal(); refreshFlipEditPanel(); }
      });
    } else if (role === 'style-ref-pick') {
      openStyleRefPicker();
    } else if (role === 'style-ref-clear') {
      state.refLibrary.styleRefPath = '';
      persist();
      renderPortfolio();
      toast('已清除全局风格参考图');
    } else if (role === 'copy-reset') {
      const page = pageFromKey(key);
      if (!page) return;
      resetPageCopy(page);
      persist();
      refreshPortfolioCopy(key, el.closest('.copy-editor'), true);
    } else if (role === 'research-ask') {
      copyResearchAsk(key);
    } else if (role === 'intro-sec-add') {
      const name = prompt('新分栏名称（如：联系方式 / 设计理念）：');
      if (name && name.trim()) {
        state.introForm.sections.push({ id: 'c' + Date.now(), name: name.trim(), enabled: true, content: 'xxx' });
        persist();
        refreshPageRow('intro');
      }
    } else if (role === 'intro-sec-del') {
      const i = Number(el.closest('.intro-sec').dataset.i);
      const s = state.introForm.sections[i];
      if (s && confirm('删除分栏「' + s.name + '」？')) {
        state.introForm.sections.splice(i, 1);
        persist();
        refreshPageRow('intro');
      }
    } else if (role === 'intro-skill-add') {
      const s = introSecOf(el);
      const input = el.closest('.skill-add').querySelector('.intro-skill-new');
      const name = input ? input.value.trim() : '';
      if (!s || !s.skills) return;
      if (!name) { toast('请先填写技能名称'); return; }
      s.skills.push({ name, pct: 50, enabled: true });
      persist();
      refreshPageRow('intro');
    } else if (role === 'intro-skill-del') {
      const s = introSecOf(el);
      if (s && s.skills) {
        s.skills.splice(Number(el.dataset.j), 1);
        persist();
        refreshPageRow('intro');
      }
    } else if (role === 'intro-form-reset') {
      if (!confirm('恢复自我介绍默认表单？当前表单内容会被重置。')) return;
      state.introForm = defaultIntroForm();
      persist();
      refreshPageRow('intro');
      toast('已恢复默认表单');
    } else if (role === 'pi-hist') {
      const pi = productImage(pid);
      const i = Number(el.dataset.i);
      if (pi && pi.history && pi.history[i]) {
        openLightbox(dataImageUrl(pi.history[i].imagePath), { pid, index: i, isCurrent: i === pi.currentIndex });
      }
    } else if (role === 'pi-hist-del') {
      deleteProductHistoryItem(pid, Number(el.dataset.i));
    } else if (role === 'delete-custom-page') {
      const page = pageFromKey(key);
      const sec = page && sectionOf(page.productId, page.sectionType);
      if (!sec || !sec.custom || !confirm('删除自定义页「' + sec.name + '」？')) return;
      const product = productById(page.productId);
      product.sections = product.sections.filter(s => s.type !== sec.type);
      persist(); renderPortfolio();
    } else if (role === 'add-custom-page') {
      const product = productById(pid);
      if (!product) return;
      const current = pageFromKey(flipKey);
      const currentSection = current && current.productId === pid ? sectionOf(pid, current.sectionType) : null;
      const baseType = currentSection ? (currentSection.baseType || currentSection.type) : 'market';
      const number = product.sections.filter(s => s.custom).length + 1;
      const created = addCustomPage(pid, '自定义内容 ' + number, baseType);
      if (!created) return;
      flipKey = created;
      persist(); renderPortfolio();
      const title = root.querySelector('.copy-title');
      if (title) { title.focus(); title.select(); }
    } else if (role === 'project-settings') {
      openProjectSettings(pid);
    } else if (role === 'gate-gen') {
      openModal(productImageModalHtml(pid));
    } else if (role === 'gate-confirm') {
      const pi = productImage(pid);
      if (pi && currentProductImagePath(pid)) {
        pi.status = 'confirmed';
        persist();
        renderPortfolio();
        toast('产品图已确认，相关板块页已解锁');
      }
    } else if (role === 'del-product') {
      const product = productById(pid);
      if (!product) return;
      if (!confirm('删除产品「' + (product.name || '未命名') + '」？其生成记录与产品图会一并清除。')) return;
      state.products = state.products.filter((x) => x.id !== pid);
      delete state.productImages[pid];
      persist();
      renderPortfolio();
    } else if (role === 'add-product') {
      state.products.push(newProduct());
      persist();
      renderPortfolio();
    }
  });

  root.addEventListener('change', (e) => {
    const t = e.target;
    /* 翻页目录编组头：产品名 / 产品主题（简介）编辑，语义与竖版卡片一致 */
    if (t.classList.contains('g-name') || t.classList.contains('g-theme')) {
      const pid = t.closest('.flip-group').dataset.pid;
      const product = productById(pid);
      if (!product) return;
      if (t.classList.contains('g-name')) product.name = t.value.trim();
      else {
        product.theme = t.value.trim();
        if (state.productImages[pid]) { delete state.productImages[pid]; toast('主题已变更，请重新生成或上传白底图'); }
      }
      persist();
      renderPortfolioFlip();   // change 在失焦后触发，整目录重绘安全
      return;
    }
    /* 翻页模式提示词直接展开编辑：语义与弹窗一致（非默认内容即覆盖保存） */
    if (t.classList.contains('prompt-edit')) {
      clearTimeout(promptEditTimer);
      applyPromptEdit(t);
      return;
    }
    /* 翻页目录勾选启用：与竖版行的启用开关同源 */
    if (t.classList.contains('toc-enable')) {
      const key = t.dataset.key;
      if (FIXED_PAGES[key]) { state.structure[key] = t.checked; persist(); }
      else {
        const page = pageFromKey(key);
        const sec = page && page.pageType === 'section' ? sectionOf(page.productId, page.sectionType) : null;
        if (sec) { sec.enabled = t.checked; persist(); }
      }
      refreshFlipAll();
      refreshToolbar();
      return;
    }
    if (t.classList.contains('copy-title') || t.classList.contains('copy-content')) {
      const ed = t.closest('.copy-editor');
      const page = pageFromKey(ed.dataset.key);
      if (!page) return;
      setPageCopy(page, ed.querySelector('.copy-title').value.trim(), ed.querySelector('.copy-content').value.trim());
      persist();
      refreshPortfolioCopy(page.key, ed, false);
      return;
    }
    /* 自我介绍分栏表单：文本/勾选变化 → 改 state，就地更新提示词预览 */
    if (t.classList.contains('intro-title')) {
      state.introForm.title = t.value.trim();
      persist();
      refreshFlipPromptMeta('intro');
      return;
    }
    if (t.classList.contains('intro-sec-on')) {
      const s = introSecOf(t);
      if (s) {
        s.enabled = t.checked;
        t.closest('.intro-sec').classList.toggle('off', !t.checked);
        persist();
        refreshFlipPromptMeta('intro');
      }
      return;
    }
    if (t.classList.contains('intro-sec-name')) {
      const s = introSecOf(t);
      if (s && t.value.trim()) { s.name = t.value.trim(); persist(); refreshFlipPromptMeta('intro'); }
      return;
    }
    if (t.classList.contains('intro-field')) {
      const s = introSecOf(t);
      const fd = s && s.fields && s.fields[Number(t.dataset.j)];
      if (fd) { fd.value = t.value.trim(); persist(); refreshFlipPromptMeta('intro'); }
      return;
    }
    if (t.classList.contains('intro-content')) {
      const s = introSecOf(t);
      if (s) { s.content = t.value.trim(); persist(); refreshFlipPromptMeta('intro'); }
      return;
    }
    if (t.classList.contains('intro-skill-on')) {
      const s = introSecOf(t);
      const k = s && s.skills && s.skills[Number(t.dataset.j)];
      if (k) {
        k.enabled = t.checked;
        t.closest('.skill-row').classList.toggle('off', !t.checked);
        persist();
        refreshFlipPromptMeta('intro');
      }
      return;
    }
    if (t.classList.contains('intro-skill-name')) {
      const s = introSecOf(t);
      const k = s && s.skills && s.skills[Number(t.dataset.j)];
      if (k && t.value.trim()) { k.name = t.value.trim(); persist(); refreshFlipPromptMeta('intro'); }
      return;
    }
    if (t.classList.contains('page-upload') && t.files && t.files[0]) {
      uploadPageImage(t.dataset.key, t.files[0]);
      return;
    }
    if (t.classList.contains('toc-prod-ref')) {
      state.tocProductRefs = t.checked;
      persist();
      refreshFlipEditPanel();   // 参考图列表变了，刷新编辑面板
      return;
    }
    if (t.classList.contains('sec-layout')) {
      const page = pageFromKey(t.dataset.key);
      const sec = page && page.pageType === 'section' ? sectionOf(page.productId, page.sectionType) : null;
      if (sec) { sec.layoutRestore = t.checked; persist(); refreshPageRow(page.key); }
      return;
    }
  });

  /* 提示词直接展开：输入即存（防抖 500ms），失焦 change 兜底 —— 部分内嵌浏览器合成输入不派发 change */
  root.addEventListener('input', (e) => {
    const t = e.target;
    if (t.classList.contains('copy-content')) resizeCopyContent(t.parentElement);
    if (!t.classList.contains('prompt-edit')) return;
    clearTimeout(promptEditTimer);
    promptEditTimer = setTimeout(() => applyPromptEdit(t), 500);
  });

  /* 技能百分比滑条：拖动时实时更新百分比标签与提示词预览（persist 自带 600ms 防抖） */
  root.addEventListener('input', (e) => {
    const t = e.target;
    if (!t.classList.contains('intro-pct')) return;
    const s = introSecOf(t);
    const k = s && s.skills && s.skills[Number(t.dataset.j)];
    if (!k) return;
    k.pct = Number(t.value);
    const label = t.closest('.skill-row').querySelector('.pct-val');
    if (label) label.textContent = k.pct + '%';
    persist();
    refreshFlipPromptMeta('intro');
  });

  // 拖拽把手在行内，行由 renderPortfolio 后 enableDrag 挂容器监听（见 renderPortfolio）
}

/* 手动上传已有版面图：与生成结果同等入列历史（可切换、预览、导出） */
async function uploadPageImage(key, file) {
  const page = pageFromKey(key);
  if (!page) return;
  try {
    const dataUrl = await blobToBase64(file);
    const sv = await api('/api/save-image', { method: 'POST', body: JSON.stringify({ kind: 'page', id: key.replace(/[^a-zA-Z0-9_-]/g, '_') + '-upload-' + Date.now(), dataUrl }) });
    const pr = pageResult(key);
    pr.history = pr.history || [];
    pr.history.push({ imagePath: sv.path, prompt: '手动上传', at: Date.now() });
    pr.currentIndex = pr.history.length - 1;
    pr.status = 'done';
    pr.error = '';
    persist();
    refreshPageRow(key);
    refreshToolbar();
    toast('已上传并设为当前使用结果');
  } catch (e) {
    toast('上传失败：' + e.message);
  }
}

/* ---------- 生成 ---------- */

async function generateProductImage(pid) {
  const product = productById(pid);
  if (!product) return;
  if (!product.theme && !product.name) { toast('请先填写产品主题'); return; }
  if (!projectStylePath(product)) { toast('请先设置项目或整体风格参考图'); openProjectSettings(pid); return; }
  const built = buildProductImagePrompt(product);
  state.productImages[pid] = Object.assign(productImage(pid) || {}, { status: 'generating' });
  renderPortfolio();
  const s = state.settings;
  const md = modelDef(s);
  try {
    const r = await api('/api/generate', {
      method: 'POST',
      body: JSON.stringify({
        prompt: built.prompt,
        reference_image_paths: built.refs.map((r2) => r2.path),
        aspect_ratio: aspectRatioFor(s),
        resolution: s.resolution,
        quality: md.qualities.length ? s.quality : undefined,
        apiType: s.apiType,
        model: s.model
      })
    });
    if (!r.images || !r.images.length) throw new Error(r.text || '未返回图片');
    const sv = await api('/api/save-image', { method: 'POST', body: JSON.stringify({ kind: 'product', id: pid + '-' + Date.now(), dataUrl: r.images[0] }) });
    const pi = productImage(pid) || {};
    pi.history = pi.history || [];
    pi.history.push({ imagePath: sv.path, prompt: built.prompt, at: Date.now() });
    pi.currentIndex = pi.history.length - 1;
    pi.status = 'pending';
    state.productImages[pid] = pi;
    persist();
    toast('产品图已生成，请确认（可多次生成后挑选）');
  } catch (e) {
    toast('产品图生成失败：' + e.message);
  }
  renderPortfolio();
}

async function generateOne(key) {
  const page = pageFromKey(key);
  if (!page) return;
  const pr = pageResult(key);
  pr.status = 'running';
  pr.error = '';
  refreshPageRow(key);
  const built = buildPagePrompt(page);
  const prompt = pr.promptOverride || built.prompt;
  const s = state.settings;
  const md = modelDef(s);
  try {
    const r = await api('/api/generate', {
      method: 'POST',
      body: JSON.stringify({
        prompt,
        reference_image_paths: built.refs.map((r2) => r2.path),
        aspect_ratio: aspectRatioFor(s),
        resolution: s.resolution,
        quality: md.qualities.length ? s.quality : undefined,
        apiType: s.apiType,
        model: s.model
      })
    });
    if (genState.cancelled.has(key)) { pr.status = 'cancelled'; return; }
    if (!r.images || !r.images.length) throw new Error(r.text || '未返回图片');
    const sv = await api('/api/save-image', { method: 'POST', body: JSON.stringify({ kind: 'page', id: key.replace(/[^a-zA-Z0-9_-]/g, '_') + '-' + Date.now(), dataUrl: r.images[0] }) });
    pr.history = pr.history || [];
    pr.history.push({ imagePath: sv.path, prompt, model: s.model, at: Date.now() });
    pr.currentIndex = pr.history.length - 1;
    pr.status = 'done';
  } catch (err) {
    if (genState.cancelled.has(key)) pr.status = 'cancelled';
    else { pr.status = 'failed'; pr.error = err.message; }
  }
}

async function generatePages(keys) {
  if (genState.running) { toast('已有生成任务在运行'); return; }
  /* 生成前必须有全局风格参考图（单页与"生成全部"都走这里） */
  const missingStyle = keys.map(pageFromKey).find(page => page && page.pageType !== 'cover' && !pageStylePath(page));
  if (missingStyle) {
    toast('请先设置项目或整体风格参考图');
    if (missingStyle.productId) openProjectSettings(missingStyle.productId); else openStyleRefPicker();
    return;
  }
  genState.running = true;
  genState.queue = [...keys];
  genState.cancelled = new Set();
  keys.forEach((k) => { pageResult(k).status = 'queued'; refreshPageRow(k); });
  refreshToolbar();
  const conc = clamp(Number(state.settings.concurrency) || 3, 1, 5);
  const worker = async () => {
    while (genState.queue.length) {
      const key = genState.queue.shift();
      if (!key || genState.cancelled.has(key)) continue;
      await generateOne(key);
      refreshPageRow(key);
      persist();
      refreshToolbar();
      await sleep(500); // 提交错峰
    }
  };
  await Promise.all(Array.from({ length: Math.min(conc, keys.length) }, worker));
  genState.running = false;
  refreshToolbar();
}

/* ================= 预览导出视图 ================= */

let previewIndex = 0;

RENDERERS.preview = renderPreview;

function renderPreview() {
  const root = $('#view-preview');
  const pages = computePageOrder();
  const done = pages.map((p, i) => ({ page: p, idx: i })).filter((x) => currentImagePath(x.page.key));
  if (previewIndex >= done.length) previewIndex = Math.max(0, done.length - 1);
  const current = done[previewIndex];

  root.innerHTML = `
    <div class="card">
      <div class="gen-toolbar">
        <h2 style="margin:0">预览（${done.length}/${pages.length} 页已有结果）</h2>
        <div style="flex:1"></div>
        <button class="btn btn-primary" id="btn-export-pdf" type="button"${done.length ? '' : ' disabled'}>导出 PDF</button>
      </div>
      ${(state.settings.binding || 'none') !== 'none' ? `<p class="hint" style="margin:0 0 8px">${escapeHtml(bindingNote(state.settings.binding))}（预览不显示留白页，导出的 PDF 中包含）</p>` : ''}
      ${current ? `
        <div class="preview-stage">
          <img class="page-image" src="${dataImageUrl(currentImagePath(current.page.key))}" alt="${escapeHtml(pageTitle(current.page))}" title="点击放大" onclick="openLightbox(this.getAttribute('src'))" onerror="this.outerHTML='<div class=preview-lost>该页图片文件已丢失（data 目录下的文件被删除或移动）——重新生成即可恢复</div>'">
          <div class="preview-nav">
            <button class="btn btn-sm" id="pv-prev" type="button" aria-label="上一页" ${previewIndex <= 0 ? 'disabled' : ''}>‹ 上一页</button>
            <span>${previewIndex + 1} / ${done.length} · ${escapeHtml(pageTitle(current.page))}</span>
            <button class="btn btn-sm" id="pv-next" type="button" aria-label="下一页" ${previewIndex >= done.length - 1 ? 'disabled' : ''}>下一页 ›</button>
          </div>
        </div>` : '<div class="empty-tip">还没有生成结果。先到「作品集」生成。</div>'}
      <div class="preview-list">
        ${done.map((d, i) => `
          <button class="pv-thumb${i === previewIndex ? ' current' : ''}" data-i="${i}" type="button" aria-label="第${i + 1}页">
            <img src="${dataImageUrl(currentImagePath(d.page.key))}" alt=""><span class="pv-idx">${i + 1}</span>
          </button>`).join('')}
      </div>
    </div>`;

  const prev = $('#pv-prev');
  const next = $('#pv-next');
  if (prev) prev.addEventListener('click', () => { previewIndex--; renderPreview(); });
  if (next) next.addEventListener('click', () => { previewIndex++; renderPreview(); });
  root.querySelectorAll('.pv-thumb').forEach((b) => {
    b.addEventListener('click', () => { previewIndex = Number(b.dataset.i); renderPreview(); });
  });
  $('#btn-export-pdf').addEventListener('click', exportPdf);
}

/* ---------- PDF 导出（零依赖：JPEG/DCTDecode 直接嵌入） ---------- */

function pageSizePt(s) {
  const ratio = aspectRatioFor(s);
  const parts = String(ratio).split(':').map(Number);
  const LONG = 841.89;
  if (!parts[0] || !parts[1]) return { w: 595.28, h: 841.89 };
  return parts[0] >= parts[1]
    ? { w: LONG, h: LONG * parts[1] / parts[0] }
    : { w: LONG * parts[0] / parts[1], h: LONG };
}

/* ---------- 装订（打印预留空白页） ---------- */

function bindingNote(mode) {
  if (mode === 'cover') return '封面背面留白：导出 PDF 时在封面后插入 1 页空白。';
  if (mode === 'cover4') return '封面+封底背面留白：导出 PDF 时在封面后插入空白页，并在末尾补空白凑满 4 的倍数页。';
  return '不考虑装订：导出 PDF 不插入空白页。';
}

/* 导出页序：pages 为有结果的页面，按装订模式插入空白页占位（{img:page} / {blank:true}） */
function buildExportSequence(pages, binding) {
  const seq = pages.map((p) => ({ img: p }));
  if (binding === 'cover' || binding === 'cover4') {
    const idx = seq.findIndex((it) => it.img && it.img.pageType === 'cover');
    if (idx >= 0) seq.splice(idx + 1, 0, { blank: true });
  }
  if (binding === 'cover4') {
    while (seq.length % 4 !== 0) seq.push({ blank: true });
  }
  return seq;
}

function buildPdfBlob(pages, size) {
  const enc = new TextEncoder();
  const chunks = [];
  let offset = 0;
  const offsets = [];
  const push = (data) => {
    const b = typeof data === 'string' ? enc.encode(data) : data;
    chunks.push(b);
    offset += b.length;
  };
  const beginObj = (num) => { offsets[num] = offset; push(num + ' 0 obj\n'); };

  push('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n');
  const n = pages.length;
  beginObj(1); push('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  const kids = pages.map((_, i) => (3 + 3 * i) + ' 0 R').join(' ');   // Page 对象 = 每页首对象（3+3i）
  beginObj(2); push('<< /Type /Pages /Kids [' + kids + '] /Count ' + n + ' >>\nendobj\n');
  pages.forEach((pg, i) => {
    /* 每页占 3 个连续对象号（Page/Contents/Image），避免跨页编号冲突 */
    const num = 3 + 3 * i;
    const w = size.w.toFixed(2), h = size.h.toFixed(2);
    beginObj(num);
    push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + w + ' ' + h + '] /Contents ' + (num + 1) + ' 0 R /Resources << /XObject << /Im' + i + ' ' + (num + 2) + ' 0 R >> >> >>\nendobj\n');
    const content = 'q\n' + w + ' 0 0 ' + h + ' 0 0 cm\n/Im' + i + ' Do\nQ\n';
    beginObj(num + 1);
    push('<< /Length ' + content.length + ' >>\nstream\n' + content + 'endstream\nendobj\n');
    beginObj(num + 2);
    push('<< /Type /XObject /Subtype /Image /Width ' + pg.w + ' /Height ' + pg.h + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + pg.bytes.length + ' >>\nstream\n');
    push(pg.bytes);
    push('\nendstream\nendobj\n');
  });
  /* xref 需覆盖 0 号空闲项 + 全部对象（最大编号 3n+2），故总数为 3n+3 */
  const count = 3 * n + 3;
  const xrefPos = offset;
  let xref = 'xref\n0 ' + count + '\n0000000000 65535 f \n';
  for (let i = 1; i < count; i++) xref += String(offsets[i] || 0).padStart(10, '0') + ' 00000 n \n';
  push(xref);
  push('trailer\n<< /Size ' + count + ' /Root 1 0 R >>\nstartxref\n' + xrefPos + '\n%%EOF\n');
  return new Blob(chunks, { type: 'application/pdf' });
}

async function exportPdf() {
  const withImg = computePageOrder().filter((p) => currentImagePath(p.key));
  if (!withImg.length) { toast('暂无已完成页面'); return; }
  const binding = state.settings.binding || 'none';
  const seq = buildExportSequence(withImg, binding);
  const blanks = seq.filter((it) => it.blank).length;
  toast(blanks ? '正在生成 PDF…（含装订留白页 ' + blanks + ' 页）' : '正在生成 PDF…');
  try {
    const size = pageSizePt(state.settings);
    const scale = 2;
    const jpegPages = [];
    for (const it of seq) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(size.w * scale));
      canvas.height = Math.max(1, Math.round(size.h * scale));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      if (it.img) {
        const im = await loadImage(dataImageUrl(currentImagePath(it.img.key)));
        const k = Math.min(canvas.width / im.naturalWidth, canvas.height / im.naturalHeight);
        const w = im.naturalWidth * k, h = im.naturalHeight * k;
        ctx.drawImage(im, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
      }
      const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
      jpegPages.push({ bytes: base64ToBytes(dataUrl.split(',')[1]), w: canvas.width, h: canvas.height });
    }
    const blob = buildPdfBlob(jpegPages, size);
    const name = ((state.settings.personal.portfolioName || 'portfolio') + '-' + new Date().toISOString().slice(0, 10)).replace(/[\\/:*?"<>|]/g, '_') + '.pdf';
    downloadBlob(blob, name);
    const b64 = await blobToBase64(blob);
    await api('/api/save-export', { method: 'POST', body: JSON.stringify({ name, base64: b64.split(',')[1] }) });
    toast('PDF 已导出并存至 export 目录：' + name);
  } catch (e) {
    toast('导出失败：' + e.message);
  }
}

/* ================= 调研框架（独立标签页，可选步骤） ================= */

function newResearchSections() {
  return RESEARCH_SECTIONS.map((s, i) => ({ ...s, id: 'rs-v2-' + i, selected: Boolean(s.required), enabled: true, custom: false }));
}

function visibleResearchSections() { return state.research.sections; }

function buildResearchPrompt() {
  const r = state.research;
  const p = r.project;
  const projectLines = RESEARCH_PROJECT_FIELDS
    .filter(f => String(p[f.key] || '').trim())
    .map(f => '- ' + f.label + '：' + String(p[f.key]).trim());
  const projectText = projectLines.length ? '## 项目信息\n' + projectLines.join('\n') + '\n\n' : '';

  const active = visibleResearchSections().filter((s) => s.selected);
  const chapterText = active.length
    ? active.map((s, i) => {
        const lines = [
          ['研究目的', s.purpose],
          ['需要调查', String(s.content || '').replace(/\[品类\/行业\]|\[目标地区\]|\[调研时间\]|\[目标用户\]/g, token => ({ '[品类/行业]': p.category, '[目标地区]': p.region, '[调研时间]': p.period, '[目标用户]': p.audience })[token] || token)],
          ['资料与分析要求', s.method],
          ['预期输出', s.output]
        ].filter(([, v]) => String(v || '').trim()).map(([k, v]) => '- ' + k + '：' + String(v).trim());
        return '## ' + (i + 1) + '. ' + s.title + (lines.length ? '\n' + lines.join('\n') : '');
      }).join('\n\n')
    : '## 【尚未选择调研板块】\n请先在板块列表勾选至少一个板块。';
  return `# 工业产品调研任务\n\n你是一名资深工业产品研究顾问。请围绕下列项目完成一份能够支持工业设计前期探索与作品集调研表达的调研报告。不得预设结论，必须让证据支持判断。\n\n${projectText}## 调研章节与任务\n\n${chapterText}\n\n## 分析与呈现形式\n${(r.formats || []).map(id => RESEARCH_FORMATS.find(f => f.id === id)).filter(Boolean).map(f => '- ' + f.title + '（适用：' + f.category + '）').join('\n') || '未指定，优先清晰的定性表格。'}\n${p.customFormats ? '- 自定义要求：' + p.customFormats : ''}\n仅用于已选调研内容，不因勾选形式扩展研究范围。同一形式可综合多个主题；条件不满足时解释缺口，输出模板或采集计划。SWOT区分内部优劣势与外部机会威胁，注明分析对象；TOWS须对应SWOT证据。无定量数据不生成统计图、精确坐标或评分。\n\n## 产品样本与用户资料规则\n先收集详情页和在售产品样本，记录型号、图片与来源，再归纳特征。区分页面明示信息与图片推断，不能从图片直接认定材料、结构，不把样本频次当行业趋势。无资料只输出采集计划。未实施访谈、观察或测试时，仅输出提纲与计划，不能冒充已完成研究。\n\n## 证据与时效规则\n1. 优先引用政府、标准组织、企业公告、研究机构、学术论文和主流销售平台的可核查资料。\n2. 每项关键数据必须注明来源链接或出处、发布日、数据年份、地区、样本量和统计口径；不同口径不得直接混用。\n3. 明确区分“已验证事实”“合理推断”“待验证假设”。缺少可靠证据时写明“暂无可靠数据”，禁止编造数字、来源、标准或用户观点。\n4. 检查资料时效性。引用旧数据时说明局限，并寻找更新数据交叉验证。\n5. 涉及竞品价格、销量、法规和标准时，记录查询日期。\n\n## 输出格式要求（优先于各板块的报告写法）\n${window.PORTFOLIO_RESEARCH_OUTPUT_RULES}`;
}

function researchSectionHtml(s, i) {
  const fields = [['purpose', '研究目的'], ['content', '需要调查'], ['method', '资料与分析要求'], ['output', '预期输出']];
  return `
      <li class="rs-item${s.selected ? '' : ' rs-off'}" data-id="${escapeHtml(s.id)}">
        <span class="drag-handle" draggable="true" title="拖拽排序" aria-label="拖拽排序">⋮⋮</span>
        <span class="rs-idx">${i + 1}</span>
        <label class="rs-sel hint" title="勾选后纳入调研提问词"><input type="checkbox" class="rs-select" data-id="${escapeHtml(s.id)}"${s.selected ? ' checked' : ''}>纳入</label>
        <details class="rs-detail">
          <summary title="点击展开编辑"><strong>${escapeHtml(s.title)}</strong><span class="badge">${escapeHtml(s.category)}</span>${s.custom ? '<span class="badge">自定义</span>' : ''}</summary>
          <div class="rs-edit">
            <label class="rs-edit-title">板块名称<input type="text" class="rs-field" data-id="${escapeHtml(s.id)}" data-field="title" value="${escapeHtml(s.title)}"></label>
            ${fields.map(([k, label]) => `<label>${label}<textarea class="rs-field" data-id="${escapeHtml(s.id)}" data-field="${k}">${escapeHtml(s[k] || '')}</textarea></label>`).join('')}
            ${s.custom ? `<button class="btn btn-sm btn-danger" data-role="rs-del" data-id="${escapeHtml(s.id)}" type="button">删除该自定义板块</button>` : ''}
          </div>
        </details>
      </li>`;
}

function renderResearch() {
  const root = $('#view-research');
  const r = state.research;
  const prompt = buildResearchPrompt();
  const visible = visibleResearchSections();
  root.innerHTML = `
    <div class="card">
      <h2>项目信息 <span class="hint">专业调研（可选）——填写并选择内容后生成详细任务词，交给外部 AI 调研，再将要点贴回作品集页面。不使用本页时，可直接使用作品集内容框中的基础关键词。</span></h2>
      <div class="form-row">
        ${RESEARCH_PROJECT_FIELDS.map((f) => `<div class="field"><label for="rs-p-${f.key}">${escapeHtml(f.label)}</label><datalist id="rs-opts-${f.key}">${[...new Set([...(f.options || []), ...(f.key === 'name' ? state.products.map(p => p.name).filter(Boolean) : [])])].map(v => `<option value="${escapeHtml(v)}"></option>`).join('')}</datalist><input type="text" id="rs-p-${f.key}" list="rs-opts-${f.key}" class="rs-proj" data-key="${f.key}" value="${escapeHtml(r.project[f.key] || '')}" placeholder="${escapeHtml(f.placeholder || '输入或从下拉选择常用项')}" title="可直接输入，也可从下拉建议中选"></div>`).join('')}
      </div>
      <div class="rs-ops">
        <button class="btn btn-sm" data-role="rs-from-products" type="button" title="把产品名与各产品主题填入项目信息">从产品带入</button>
        <button class="btn btn-sm" data-role="rs-reset-sections" type="button" title="恢复新版推荐勾选，保留自定义板块">恢复推荐板块</button>
        ${r.legacySections ? '<button class="btn btn-sm" data-role="rs-legacy" type="button">切换保留的旧草稿</button>' : ''}
      </div>
    </div>
    <div class="card">
      <h2>调研板块 <span class="hint">${visible.filter((s) => s.selected).length}/${visible.length} 已纳入 · 拖 ⋮⋮ 排序 · 点标题展开编辑</span></h2>
      <p class="hint">产品与设计研究待样本资料后归纳，默认不选。所有板块可自由拖拽排序，提问词按列表顺序输出。</p>
      <ol class="rs-list" id="rs-list">${visible.map(researchSectionHtml).join('')}</ol>
      <div style="margin-top:10px"><button class="btn btn-sm" data-role="rs-add" type="button">＋ 新增自定义板块</button></div>
    </div>
    <div class="card">
      <h2>分析与呈现形式 <span class="hint">可多选，与调研内容独立配置；仅表达有资料支持的已选内容</span></h2>
      ${RESEARCH_CATEGORIES.filter(cat => RESEARCH_FORMATS.some(f => f.category === cat)).map(cat => `<section class="rs-group"><h3>${cat}</h3><div class="rs-formats">${RESEARCH_FORMATS.filter(f => f.category === cat).map(f => `<label><input type="checkbox" class="rs-format" value="${f.id}"${(r.formats || []).includes(f.id) ? ' checked' : ''}>${f.title}</label>`).join('')}</div></section>`).join('')}
      <label class="field">自定义分析与呈现要求<input class="rs-proj" data-key="customFormats" value="${escapeHtml(r.project.customFormats || '')}" placeholder="例如：用亲和图整理已有访谈记录"></label>
    </div>
    <div class="card">
      <h2>调研提问词 <span class="hint" id="rs-count">${prompt.length} 字</span></h2>
      <pre class="rs-prompt-block" id="rs-prompt-block">${escapeHtml(prompt)}</pre>
      <div class="modal-ops">
        <button class="btn btn-sm btn-primary" data-role="rs-copy" type="button">复制提问词</button>
        <button class="btn btn-sm" data-role="rs-download" type="button">下载 TXT 提问词</button>
        <span class="hint">粘贴给任意对话 AI 生成完整调研报告；要点精简后贴回市场调研 / 用户调研页的内容文案。</span>
      </div>
    </div>`;
  enableDrag(root.querySelector('#rs-list'), '.rs-item', (from, to) => {
    researchReorder(r.sections.indexOf(visible[from]), r.sections.indexOf(visible[to]));
  }, true);
}

function researchReorder(from, to) {
  if (from === to) return;
  const arr = state.research.sections;
  const [moved] = arr.splice(from, 1);
  arr.splice(to, 0, moved);
  persist();
  renderResearch();
}

/* 项目信息或板块变化后，就地更新提问词文本块与字数 */
function researchUpdatePrompt() {
  const root = $('#view-research');
  if (!root) return;
  const prompt = buildResearchPrompt();
  const block = root.querySelector('.rs-prompt-block');
  if (block) block.textContent = prompt;
  const cnt = root.querySelector('#rs-count');
  if (cnt) cnt.textContent = prompt.length + ' 字';
}

function researchCopy() {
  const text = buildResearchPrompt();
  const done = () => toast('调研提问词已复制——粘贴给任意对话 AI');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => openResearchAskModal(text));
  } else {
    openResearchAskModal(text);
  }
}

function bindResearchEvents() {
  const root = $('#view-research');
  root.addEventListener('input', (e) => {
    const t = e.target;
    if (t.classList.contains('rs-proj')) {
      state.research.project[t.dataset.key] = t.value.trim();

      persist();
      researchUpdatePrompt();
      return;
    }
    if (t.classList.contains('rs-field')) {
      const sec = state.research.sections.find((x) => x.id === t.dataset.id);
      if (sec && t.dataset.field) { sec[t.dataset.field] = t.value.trim(); persist(); researchUpdatePrompt(); }
    }
  });
  root.addEventListener('change', (e) => {
    const t = e.target;
    if (t.classList.contains('rs-format')) {
      state.research.formats = Array.from(root.querySelectorAll('.rs-format:checked'), x => x.value);
      persist(); researchUpdatePrompt();
    }
    if (t.classList.contains('rs-select')) {
      const sec = state.research.sections.find((x) => x.id === t.dataset.id);
      if (!sec) return;
      sec.selected = t.checked;
      const item = t.closest('.rs-item');
      if (item) item.classList.toggle('rs-off', !t.checked);
      persist();
      researchUpdatePrompt();
    }
  });
  root.addEventListener('click', (e) => {
    const el = e.target.closest('[data-role]');
    if (!el) return;
    const role = el.dataset.role;
    if (role === 'rs-legacy') {
      const old = state.research.sections;
      state.research.sections = state.research.legacySections;
      state.research.legacySections = old;
      persist(); renderResearch();
    } else if (role === 'rs-copy') {
      researchCopy();
    } else if (role === 'rs-download') {
      const name = '调研任务-' + ((state.research.project.name || '未命名') + '-' + new Date().toISOString().slice(0, 10)).replace(/[\\/:*?"<>|]/g, '_') + '.txt';
      downloadBlob(new Blob(['\uFEFF' + buildResearchPrompt()], { type: 'text/plain;charset=utf-8' }), name);
      toast('已下载：' + name);
    } else if (role === 'rs-add') {
      const name = prompt('自定义板块名称：');
      if (!name || !name.trim()) return;
      state.research.sections.push({ id: 'rsc' + Date.now().toString(36), title: name.trim(), category: '自定义', purpose: '', content: '', method: '', output: '', selected: true, custom: true });
      persist();
      renderResearch();
    } else if (role === 'rs-del') {
      const id = el.dataset.id;
      const sec = state.research.sections.find((x) => x.id === id);
      if (sec && confirm('删除自定义板块「' + sec.title + '」？')) {
        state.research.sections = state.research.sections.filter((x) => x.id !== id);
        persist();
        renderResearch();
      }
    } else if (role === 'rs-reset-sections') {
      if (!confirm('恢复新版推荐板块？项目信息、自定义板块和呈现形式保留。')) return;
      state.research.sections = [...newResearchSections(), ...state.research.sections.filter(s => s.custom)];
      persist();
      renderResearch();
      toast('已恢复默认板块');
    } else if (role === 'rs-from-products') {
      const named = state.products.filter((p) => p.name || p.theme);
      if (!named.length) { toast('还没有填写名称或主题的产品'); return; }
      const p = state.research.project;
      if (!String(p.name || '').trim()) p.name = named[0].name || '';
      const themes = named.map((x) => (x.name || '未命名') + '：' + (x.theme || '（主题未填）')).join('；');
      p.notes = String(p.notes || '').trim() ? String(p.notes).trim() + '；产品主题：' + themes : '产品主题：' + themes;
      persist();
      renderResearch();
      toast('已带入 ' + named.length + ' 个产品的名称与主题');
    }
  });
}

/* ================= 服务状态点 ================= */
async function refreshServiceDot() {
  const dot = $('#service-dot');
  try {
    svcStatus = await api('/api/canvasflow-status', { method: 'POST', body: '{}' });
    dot.className = 'service-dot ' + (svcStatus.serviceReachable ? 'on' : 'off');
    dot.title = svcStatus.serviceReachable
      ? ('CanvasFlow 已连接 ' + svcStatus.service + '（' + (svcStatus.mode === 'desktop' ? '桌面桥，免密钥' : 'node 服务') + '）')
      : 'CanvasFlow 未连接';
  } catch (e) {
    svcStatus = { serviceReachable: false };
    dot.className = 'service-dot off';
    dot.title = 'CanvasFlow 未连接';
  }
  const note = document.querySelector('#cf-mode-note');
  if (note) note.textContent = modeText(svcStatus);
}

/* ================= 启动 ================= */

(async function boot() {
  $$('#tabs .tab').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
  document.addEventListener('keydown', (e) => {
    if ($('#view-preview').hidden) return;
    if (e.key === 'ArrowLeft') { const b = $('#pv-prev'); if (b && !b.disabled) { previewIndex--; renderPreview(); } }
    if (e.key === 'ArrowRight') { const b = $('#pv-next'); if (b && !b.disabled) { previewIndex++; renderPreview(); } }
  });
  /* 翻页模式 ← / → 键翻页（输入框聚焦或弹窗打开时不响应） */
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    if (!$('#modal-root').hidden || $('#view-portfolio').hidden) return;
    if (e.target && e.target.matches && e.target.matches('input, textarea, select')) return;
    gotoFlip(e.key === 'ArrowLeft' ? -1 : 1);
  });
  try {
    state = migrateState(await api('/api/state'));
    if (state.__migrated) { delete state.__migrated; persist(true); } else { delete state.__migrated; }
  } catch (e) {
    document.body.innerHTML = '<div style="padding:40px;color:#dc2626">状态加载失败：' + escapeHtml(e.message) + '</div>';
    return;
  }
  bindPortfolioEvents();
  bindModalEvents();
  bindResearchEvents();
  refreshServiceDot();
  setInterval(refreshServiceDot, 30000);
  switchTab('portfolio');
})();

if (window.parent !== window) window.parent.postMessage("portfolio-studio-ready", "*");
