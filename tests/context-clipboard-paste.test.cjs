const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = require("./canvas-source.cjs");
function harness(read) {
  const nodes = [], external = [], messages = [];
  const context = vm.createContext({
    navigator: { clipboard: { read } }, File, timestamp: () => 'test',
    state: { clipboard: { nodes: [{ id: 'stale' }], edges: [] } }, desktop: false,
    decodeCanvasflowNodesHtml: html => html.startsWith('nodes:') ? JSON.parse(html.slice(6)) : null,
    pasteNodes: (data, anchor) => nodes.push({ data, anchor }),
    createNodeFromClipboard: async (event, anchor) => { external.push({ data: event.clipboardData, anchor }); return true; },
    toast: message => messages.push(message), console: { warn() {} },
  });
  vm.runInContext(source.slice(source.indexOf('async function pasteCanvasClipboardData('), source.indexOf('async function createNodeFromClipboard(')), context);
  return { context, nodes, external, messages };
}
const item = values => ({ types: Object.keys(values), getType: async type => new Blob([values[type]], { type }) });
test('右键读取当前文字，不粘贴内存中的旧节点，保留右键位置', async () => {
  const h = harness(async () => [item({ 'text/plain': 'new text' })]);
  const anchor = { x: 12, y: 34 };
  await h.context.pasteCurrentClipboard(anchor);
  assert.equal(h.nodes.length, 0);
  assert.equal(h.external[0].data.getData('text/plain'), 'new text');
  assert.equal(h.external[0].anchor, anchor);
});
test('新复制的图片优先于旧节点，交给公共图片粘贴路径', async () => {
  const h = harness(async () => [item({ 'image/png': 'png bytes' })]);
  await h.context.pasteCurrentClipboard();
  assert.equal(h.nodes.length, 0);
  assert.equal(h.external[0].data.files.length, 1);
  assert.equal(h.external[0].data.items[0].getAsFile().type, 'image/png');
});
test('系统剪贴板中的节点优先，并更新缓存，不使用旧副本', async () => {
  const payload = { nodes: [{ id: 'new' }], edges: [] };
  const h = harness(async () => [item({ 'text/html': 'nodes:' + JSON.stringify(payload), 'text/plain': 'other' })]);
  await h.context.pasteCurrentClipboard();
  assert.equal(h.nodes[0].data.nodes[0].id, 'new');
  assert.equal(h.external.length, 0);
  assert.equal(h.context.state.clipboard.nodes[0].id, 'new');
});
test('空剪贴板、无关 HTML 和权限失败均不复活旧节点', async () => {
  for (const read of [async () => [], async () => [item({ 'text/html': '<b>unsupported</b>' })], async () => { throw new Error('denied'); }]) {
    const h = harness(read);
    await h.context.pasteCurrentClipboard();
    assert.equal(h.nodes.length, 0);
    assert.equal(h.external.length, 0);
    assert.equal(h.messages.length, 1);
  }
});
test('Ctrl+V 与右键调用同一个数据处理函数；菜单不依赖过期节点缓存', () => {
  const listener = source.slice(source.indexOf('window.addEventListener("paste", async ev => {'), source.indexOf('function droppedVideoFile('));
  assert.match(listener, /await pasteCanvasClipboardData\(data\)/);
  assert.doesNotMatch(listener, /pasteNodes\(state.clipboard/);
  assert.equal((source.match(/void pasteCurrentClipboard\(p\)/g) || []).length, 2);
  assert.ok(!source.includes('if (state.clipboard?.nodes?.length) items.push(["粘贴节点"'));
});

test('空白画布与教程复用菜单，粘贴项调用系统剪贴板', () => {
  const menu = source.slice(source.indexOf('function blankCanvasMenuItems('), source.indexOf('function toolMenuItems('));
  assert.match(menu, /void pasteCurrentClipboard\(p\)/);
  assert.match(menu, /添加AI绘图节点/);
  assert.match(source, /showMenu\(ev.clientX, ev.clientY, blankCanvasMenuItems\(p\)\)/);
  assert.match(source, /showMenu\(x, y, blankCanvasMenuItems\(position\)\)/);
});
