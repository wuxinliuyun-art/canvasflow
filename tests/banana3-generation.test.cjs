const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const source = require("./canvas-source.cjs");
const window = {};
vm.runInNewContext(fs.readFileSync(path.join(root, 'model-catalog.js'), 'utf8'), { window });
const entry = window.CANVASFLOW_MODEL_CATALOG.apimart.models.find(m => m.id === 'gemini-nano-banana-3');
const context = vm.createContext({
  activeApiType: () => 'apimart', normalizeAiNodeSettings: () => {},
  image25ExtVersion: () => null, isImage25StandardModel: () => false,
  materializeReferenceImage: async value => value, desktop: true,
});
function load(start, end) {
  vm.runInContext(source.slice(source.indexOf(start), source.indexOf(end)), context);
}
load('function banana3MediaOptions(', 'function setAiNodeProgress(');
load('async function submitGeneration(', 'async function pollTask(');
require("./canvas-fixtures.cjs").loadProviders(context);
vm.runInContext(require("./canvas-fixtures.cjs").functions("queuedGenerationSettings"), context);
const plain = value => JSON.parse(JSON.stringify(value));

test('Banana 3 仅保留精度、背景、格式选项，价格链接只有一处', () => {
  const controlsContext = vm.createContext({
    normalizeAiNodeSettings: () => {}, modelCatalogEntry: () => entry,
    catalogModels: () => [entry], imageModelOptions: () => '',
    activeApiType: () => 'apimart', escapeHtml: value => String(value),
  });
  const selectStart = source.indexOf('function selectOptions(');
  vm.runInContext(source.slice(selectStart, source.indexOf('function dataUrlToBytes(', selectStart)), controlsContext);
  vm.runInContext(source.slice(source.indexOf('function imageModelPricingHtml('), source.indexOf('function banana3GenerationOptions(')), controlsContext);
  const html = controlsContext.aiNodeControls({ _model: entry.id, _resolution: '1k', _size: '1:1', _count: 1 });
  assert.equal((html.match(/查看模型广场价格 ↗/g) || []).length, 1);
  for (const key of ['media', 'background', 'format']) assert.ok(html.includes(`ai-banana3-${key}`));
  assert.doesNotMatch(html, /思考程度|联网搜索|ai-banana3-thinking|ai-banana3-search/);
  // 旧刷新代码会误把提示行替换成第二个价格链接；费用估算移除后无需按分辨率等刷新链接。
  assert.ok(!source.includes('pricingElement.outerHTML = imageModelPricingHtml'));
});

test('Banana 3 目录支持 8K、极端比例与 14 张参考图', () => {
  assert.equal(entry.maxImages, 14);
  assert.ok(entry.resolutions.includes('8k'));
  assert.equal(entry.sizes.length, 15);
  assert.ok(entry.sizes.includes('1:8'));
  assert.equal(entry.pricePerImage, undefined);
});

test('参数默认值、透明 PNG 与旧思考/搜索设置不再发送', () => {
  assert.deepEqual(plain(context.banana3GenerationOptions({}, false)), { background: 'auto' });
  const options = context.banana3GenerationOptions({ _banana3: { thinking: 'low', media: 'ultra_high', background: 'transparent', format: 'jpeg', search: 'images' } }, true);
  assert.deepEqual(plain(options), { media_resolution: 'ultra_high', background: 'transparent', output_format: 'png' });
});

test('排队快照独立保存参数', () => {
  const node = { _model: entry.id, _banana3: { background: 'transparent' } };
  const snapshot = context.queuedGenerationSettings(node);
  node._banana3.background = 'opaque';
  assert.equal(snapshot._banana3.background, 'transparent');
});

test('真实提交路径携带新参数、单请求 n=1、参考图上限与旧模型隔离', async () => {
  let sent;
  context.apiFetch = async (url, init) => {
    sent = { url, body: JSON.parse(init.body) };
    return { ok: true, json: async () => ({ data: [{ task_id: 'task_banana3_example' }] }) };
  };
  const node = { _model: entry.id, _resolution: '8k', _size: '1:8', _count: 4, _banana3: { thinking: 'high', search: 'images', background: 'transparent' } };
  assert.equal(await context.submitGeneration('test', ['data:image/png;base64,AA=='], node), 'task_banana3_example');
  assert.equal(sent.url, '/api/generate');
  assert.equal(sent.body.n, 1);
  assert.equal(sent.body.resolution, '8k');
  assert.equal(sent.body.output_format, 'png');
  assert.equal(sent.body.google_search, undefined);
  assert.equal(sent.body.google_image_search, undefined);
  assert.equal(sent.body.thinking_level, undefined);
  assert.equal(sent.body.media_resolution, 'low');
  await assert.rejects(context.submitGeneration('test', Array(15).fill('image'), node), /14/);
  await context.submitGeneration('test', [], { ...node, _model: 'gemini-3.1-flash-image-preview' });
  assert.equal(sent.body.thinking_level, undefined);
  assert.equal(sent.body.google_search, undefined);
});

test('Banana 3 EXT 独立按张计费，文生图与参考图使用 EXT 参数', async () => {
  const ext = window.CANVASFLOW_MODEL_CATALOG.apimart.models.find(m => m.id === 'gemini-nano-banana-3-ext');
  assert.ok(ext.banana3);
  assert.equal(ext.maxImages, 14);
  assert.deepEqual(ext.sizes, entry.sizes);
  assert.deepEqual(plain(ext.priceByResolution), { '1k': 0.012, '2k': 0.014, '4k': 0.018, '8k': 0.02 });
  let body;
  context.apiFetch = async (_, init) => {
    body = JSON.parse(init.body);
    return { ok: true, json: async () => ({ data: [{ task_id: 'task_ext' }] }) };
  };
  const node = { _model: ext.id, _size: '1:8', _resolution: '8k', _count: 2, _banana3: { background: 'transparent' } };
  assert.equal(await context.submitGeneration('test', [], node), 'task_ext');
  assert.deepEqual(body, { model: ext.id, prompt: 'test', aspect_ratio: '1:8', resolution: '8K', n: 1, background: 'transparent', output_format: 'png' });
  const refs = Array(14).fill('data:image/png;base64,AA==');
  await context.submitGeneration('edit', refs, node);
  assert.deepEqual(body.image_urls, refs);
  assert.equal(body.media_resolution, 'low');
  await assert.rejects(context.submitGeneration('edit', [...refs, 'extra'], node), /14/);
});

test("默认参考图精度仅随 Banana 3 和 EXT 显示，新节点继承，已有选择和排队快照独立", () => {
  const catalog = window.CANVASFLOW_MODEL_CATALOG.apimart;
  const media = { closest: () => ({ classList: { toggle: (_, hidden) => { media.hidden = hidden; } } }) };
  const settings = {};
  const ctx = { state: {settings}, els: {defaultBananaMediaSelect:media},
    activeCatalog: () => catalog, activeApiType: () => "apimart",
    modelCatalogEntry: id => catalog.models.find(m => m.id === id), pushHistory() {} };
  vm.runInNewContext(require("./canvas-fixtures.cjs").functions("defaultSettings", "updateSetting", "bindSetting",
    "selectOptions", "syncDefaultParameterOptions", "banana3MediaOptions", "normalizeAiNodeSettings",
    "queuedGenerationSettings", "banana3GenerationOptions"),ctx);
  Object.assign(settings,ctx.defaultSettings());
  ctx.syncDefaultParameterOptions();
  assert.equal(media.hidden,true);
  ctx.bindSetting(media,"defaultBananaMedia");
  for (const id of [entry.id, entry.id + "-ext"]) {
    settings.defaultImageModel = id;
    ctx.syncDefaultParameterOptions();
    assert.equal(media.hidden,false);
    assert.match(media.innerHTML,/value="low" selected/);
    const create = () => ctx.normalizeAiNodeSettings({type:"ai-image",_model:id});
    const first = create();
    media.value = "high";
    media.onchange();
    const second = create();
    const queued = ctx.queuedGenerationSettings(second);
    assert.equal(ctx.normalizeAiNodeSettings(first)._banana3.media,"low");
    media.value = "low";
    media.onchange();
    assert.equal(ctx.normalizeAiNodeSettings(second)._banana3.media,"high");
    assert.equal(ctx.banana3GenerationOptions(queued,true).media_resolution,"high");
    assert.equal(ctx.banana3GenerationOptions(queued,false).media_resolution,undefined);
  }
});
