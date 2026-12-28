const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = require("./canvas-source.cjs");
function block(name) {
  const start = source.indexOf(`function ${name}(`);
  return source.slice(start, source.indexOf('\nfunction ', start + 10));
}
function harness(enabled, direct = false) {
  const nodes = [
    { id: 't1', type: 'text', text: '文字1' },
    { id: 't2', type: 'text', text: '文字2' },
    { id: 'i1', type: 'image', image: '图片1', x: 200 },
    { id: 'i2', type: 'image', image: '图片2', x: 400 },
    { id: 'ai', type: 'ai-image' },
  ];
  const pairs = direct ? [['t1','ai'], ['i2','ai'], ['i1','ai'], ['t2','ai']]
    : [['t1','i1'], ['t2','i1'], ['i1','i2'], ['i2','ai']];
  const edges = pairs.map(([from,to], i) => ({id: `e${i}`, from: {node: from}, to: {node: to}}));
  const state = { settings: enabled === undefined ? {} : {combineParallelInputs: enabled}, nodes, edges };
  const context = {
    state, window: {}, findNode: id => nodes.find(n => n.id === id),
    buildIncomingIndex: () => { const map = new Map(); for (const e of edges) { if (!map.has(e.to.node)) map.set(e.to.node, []); map.get(e.to.node).push(e); } return map; },
    expandTextNodeVariables: n => n.text || '', variableNodeOutput: () => '',
    isLinkedUpscaleNode: () => false, isAutoMattingTool: () => false,
  };
  vm.createContext(context);
  vm.runInContext(block('collectUpstreamForAI') + '\n' + block('splitMultiInputAiNode'), context);
  return { context, state, collect: () => JSON.parse(JSON.stringify(context.collectUpstreamForAI('ai'))) };
}
test('Seedance 两个渠道均收集独立连线的参考图，重复连线只取一次', () => {
  const h = harness(false, true);
  vm.runInContext(fs.readFileSync(require.resolve('../model-catalog.js'), 'utf8'), h.context);
  const models = h.context.window.CANVASFLOW_VIDEO_CATALOG.models.filter(m => /seedance/i.test(m.id));
  assert.deepEqual([...new Set(models.map(m => m.apiType))].sort(), ['agtoken', 'apimart']);
  h.context.videoCatalogEntry = id => models.find(m => m.id === id);
  h.state.edges.push({ id: 'extra', from: { node: 'i1' }, to: { node: 'ai' } });
  for (const model of models) {
    Object.assign(h.state.nodes.find(n => n.id === 'ai'), { type: 'ai-video', _model: model.id });
    const result = h.collect();
    assert.deepEqual(result.texts, ['文字1', '文字2']);
    assert.deepEqual(result.orderedRefs.map(ref => ref.image), ['图片1', '图片2'], model.id);
  }
});

test('可灵首尾帧：先接文字、再逆序接两张图片仍按画布从左到右取图', () => {
  const h = harness(false, true);
  vm.runInContext(fs.readFileSync(require.resolve('../model-catalog.js'), 'utf8'), h.context);
  h.context.videoCatalogEntry = id => h.context.window.CANVASFLOW_VIDEO_CATALOG.models.find(m => m.id === id);
  Object.assign(h.state.nodes.find(n => n.id === 'ai'), { type: 'ai-video', _model: 'kling-v4.5-preview' });
  const result = h.collect();
  assert.deepEqual(result.texts, ['文字1', '文字2']);
  assert.deepEqual(result.orderedRefs.map(ref => ref.image), ['图片1', '图片2']);
});

test('默认或关闭：用户示例分别生成两条支线，各带两张图片', () => {
  for (const enabled of [undefined, false]) {
    const result = harness(enabled).collect();
    assert.deepEqual(result.branches.map(b => ({texts: b.texts, images: b.images.map(i => i.image)})), [
      {texts: ['文字1'], images: ['图片1','图片2']}, {texts: ['文字2'], images: ['图片1','图片2']},
    ]);
  }
});
test('开启：两段文字和两张共用图片合为一个分支，图片不重复', () => {
  const h = harness(true);
  const result = h.collect();
  assert.equal(result.branches.length, 1);
  assert.deepEqual(result.branches[0].texts, ['文字1','文字2']);
  assert.deepEqual(result.branches[0].images.map(i => i.image), ['图片1','图片2']);
  h.state.settings.combineParallelInputs = false;
  assert.equal(h.collect().branches.length, 2);
});
test('开启也覆盖 AI 多条直接入线，不拆 AI 节点，合并后图片按画布 x 排序', () => {
  const h = harness(true, true);
  assert.deepEqual(Array.from(h.context.splitMultiInputAiNode('ai')), ['ai']);
  assert.equal(h.state.nodes.length, 5);
  const result = h.collect();
  assert.equal(result.branches.length, 1);
  assert.deepEqual(result.branches[0].texts, ['文字1','文字2']);
  assert.deepEqual(result.branches[0].images.map(i => i.image), ['图片1','图片2']);
});
test('已有节点合并标记保持兼容，工具节点不受全局开关影响', () => {
  const h = harness(false);
  h.state.nodes.find(n => n.id === 'ai').keepCombinedInputs = true;
  assert.equal(h.collect().branches.length, 1);
  h.state.nodes.find(n => n.id === 'ai').type = 'tool-node';
  h.state.settings.combineParallelInputs = true;
  assert.equal(h.collect().branches.length, 2);
});
test('设置在新建和旧存档加载时默认关闭，开关写回可持久化设置', () => {
  assert.equal((source.slice(source.indexOf("function defaultSettings("),source.indexOf("const state =")).match(/combineParallelInputs: false/g) || []).length, 1);
  const code = require("./canvas-fixtures.cjs").functions("updateSetting") + "\n" + source.slice(source.indexOf("function bindSetting("), source.indexOf("function bindGeneralSettings(")) + "bindCanvasPreferences();";
  const keys = ["snap", "smoothEdges", "autoAlign", "editOnOverlap", "aiResultAsImageNode", "combineParallelInputs", "textMergeOnOverlap"];
  const els = Object.fromEntries(keys.map(k => [k, {checked:true}]));
  const state = {settings:{}};
  let history = 0, applied = 0, rendered = 0;
  vm.runInNewContext(code + "\nsyncCanvasPreferences();", {els,state,pushHistory:()=>history++,applySettings:()=>applied++,render:()=>rendered++});
  for (const key of keys) {
    assert.equal(els[key].checked, ["autoAlign", "editOnOverlap", "textMergeOnOverlap"].includes(key), key);
    els[key].checked = true;
    els[key].onchange();
    assert.equal(state.settings[key], true);
  }
  assert.deepEqual([history, applied, rendered], [keys.length, 1, 1]);
  const html = fs.readFileSync(require.resolve('../index.html'), 'utf8');
  assert.match(html, /id="combineParallelInputsToggle" type="checkbox">/);
  assert.match(html, /aria-label="并联连线任务说明"/);
});
