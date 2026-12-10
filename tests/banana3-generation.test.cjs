const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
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
load('function banana3GenerationOptions(', 'function normalizeAngleNodeSettings(');
load('async function submitGeneration(', 'async function pollTask(');
load('function queuedGenerationSettings(', '// 队列任务数系数');
const plain = value => JSON.parse(JSON.stringify(value));

test('Banana 3 目录支持 8K、极端比例与 14 张参考图', () => {
  assert.equal(entry.maxImages, 14);
  assert.ok(entry.resolutions.includes('8k'));
  assert.equal(entry.sizes.length, 15);
  assert.ok(entry.sizes.includes('1:8'));
  assert.equal(entry.pricePerImage, undefined);
});

test('参数默认值、非法值回退与透明 PNG / 图片搜索依赖', () => {
  assert.deepEqual(plain(context.banana3GenerationOptions({}, false)), { thinking_level: 'medium', background: 'auto' });
  const options = context.banana3GenerationOptions({ _banana3: { thinking: 'low', media: 'ultra_high', background: 'transparent', format: 'jpeg', search: 'images' } }, true);
  assert.deepEqual(plain(options), { thinking_level: 'medium', media_resolution: 'ultra_high', background: 'transparent', output_format: 'png', google_search: true, google_image_search: true });
});

test('排队快照独立保存参数', () => {
  const node = { _model: entry.id, _banana3: { thinking: 'high' } };
  const snapshot = context.queuedGenerationSettings(node);
  node._banana3.thinking = 'minimal';
  assert.equal(snapshot._banana3.thinking, 'high');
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
  assert.equal(sent.body.google_search, true);
  assert.equal(sent.body.google_image_search, true);
  assert.equal(sent.body.thinking_level, 'high');
  assert.equal(sent.body.media_resolution, 'high');
  await assert.rejects(context.submitGeneration('test', Array(15).fill('image'), node), /14/);
  await context.submitGeneration('test', [], { ...node, _model: 'gemini-3.1-flash-image-preview' });
  assert.equal(sent.body.thinking_level, undefined);
  assert.equal(sent.body.google_search, undefined);
});
