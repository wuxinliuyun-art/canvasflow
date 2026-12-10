const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const core = require('../modules/vector-trace-core.js');
const script = fs.readFileSync(require('node:path').join(__dirname, '../modules/vector-workbench.js'), 'utf8');
function harness(automatic = true) {
  const workers = [], messages = [];
  const base = core.buildDocument('<svg><path fill="#123456" d="M0,0L20,0L20,20L0,20Z"/></svg>', 20, 20);
  class Worker {
    constructor(url) { this.url = url; workers.push(this); }
    terminate() { this.terminated = true; }
    postMessage(message, transfer) {
      messages.push({ message, transfer });
      this.respond = () => {
        const document = message.type === 'edit' ? core.applyEdits(message.document, message.edits) : base;
        this.onmessage({ data: { id: message.id, base: message.type === 'trace' ? base : undefined, document, svg: core.serialize(document) } });
      };
      if (automatic) queueMicrotask(() => { if (!this.terminated) this.respond(); });
    }
  }
  const context = { window: { CanvasFlowVectorCore: core }, Worker, DOMException, atob, Uint8Array, queueMicrotask };
  vm.runInNewContext(script, context);
  return { api: context.window.CanvasFlowVectorWorkbench, workers, messages };
}
const image = { data: 'AQIDBA==', mime: 'image/png', originalWidth: 20, originalHeight: 20 };
test('automatic fill can be toggled without retracing the source image', async () => {
  const env = harness();
  const off = await env.api.trace(image, { fillHiddenRegions: false }, 'preview', false);
  const on = await env.api.trace(image, { fillHiddenRegions: true }, 'preview', false);
  assert.equal(off.document.fillHiddenRegions, false);
  assert.equal(on.document.fillHiddenRegions, true);
  assert.equal(env.messages.filter(x => x.message.type === 'trace').length, 1);
});
test('final preview and export reuse the same traced geometry; local edits do not retrace', async () => {
  const env = harness();
  const preview = await env.api.trace(image, {}, 'preview', false);
  const exported = await env.api.trace(image, {}, 'export', false);
  assert.equal(preview.svg, exported.svg);
  assert.equal(env.messages.filter(x => x.message.type === 'trace').length, 1);
  const shape = preview.base.shapes[0];
  const edited = await env.api.trace(image, { vectorEdits: [{ type: 'fill', id: shape.id, signature: preview.base.signature, fill: '#abcdef' }] }, 'preview', false);
  assert.match(edited.svg, /#abcdef/);
  assert.equal(env.messages.filter(x => x.message.type === 'trace').length, 1);
  assert.ok(env.workers.every(worker => worker.terminated));
});
test('fast and final precision have separate cache entries and transfer encoded bytes', async () => {
  const env = harness();
  await env.api.trace(image, {}, 'preview', true);
  await env.api.trace(image, {}, 'export', false);
  const requests = env.messages.filter(x => x.message.type === 'trace');
  assert.equal(requests.length, 2);
  assert.equal(requests[0].message.fast, true);
  assert.equal(requests[1].message.fast, false);
  assert.deepEqual([...new Uint8Array(requests[0].transfer[0])], [1, 2, 3, 4]);
});
test('cancellation terminates a running worker and rejects promptly', async () => {
  const env = harness(false);
  const pending = env.api.trace(image, {}, 'preview', false);
  env.api.cancel('preview');
  await assert.rejects(pending, error => error.name === 'AbortError');
  assert.equal(env.workers[0].terminated, true);
});
test('replacing preview work cancels only that preview, not a concurrent export', async () => {
  const env = harness(false);
  const first = env.api.trace(image, {}, 'preview', false);
  const exported = env.api.trace(image, {}, 'export', false);
  const second = env.api.trace(image, { maxColors: 8 }, 'preview', false);
  await assert.rejects(first, error => error.name === 'AbortError');
  assert.equal(env.workers[1].terminated, undefined);
  env.api.cancel('export'); env.api.cancel('preview');
  await assert.rejects(exported, error => error.name === 'AbortError');
  await assert.rejects(second, error => error.name === 'AbortError');
});
test('unmatched local edits are reported instead of silently exported', async () => {
  const env = harness();
  const result = await env.api.trace(image, { vectorEdits: [{ type: 'fill', signature: 'old', id: 'unknown', fill: '#ff0000' }] }, 'preview', false);
  assert.equal(result.staleEdits, true);
  assert.doesNotMatch(result.svg, /#ff0000/);
});
