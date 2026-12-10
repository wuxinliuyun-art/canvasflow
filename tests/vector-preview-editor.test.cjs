const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8');
const start = source.indexOf('const vectorizePreparedImages = new Map();');
const end = source.indexOf('async function runBuiltinVectorize', start);

function harness({ width = 800, height = 600, fail = false } = {}) {
  let calls = 0;
  const context = {
    document: { createElement: () => ({ getContext: () => ({ drawImage() {} }), toDataURL: () => 'data:image/png;base64,PREPARED' }) },
    loadHtmlImage: async () => ({ naturalWidth: width, naturalHeight: height }),
    prepareLightboxLineArtSource: async () => {
      calls++;
      if (fail) throw Error('upscaler unavailable');
      return { width: 2048, height: 1536, source: { toDataURL: () => 'data:image/png;base64,PREPARED' } };
    }
  };
  vm.runInNewContext(`${source.slice(start, end)}\nthis.prepare = prepareVectorizeImage; this.cache = vectorizePreparedImages;`, context);
  return { ...context, calls: () => calls };
}

test('preview and export share pending and completed upscale results independent of vector parameters', async () => {
  const env = harness();
  const settings = { upscaleMode: 'AI 高清放大' };
  const [first, second] = await Promise.all([env.prepare('data:image/png;base64,SOURCE', null, settings), env.prepare('data:image/png;base64,SOURCE', null, settings)]);
  assert.equal(first, second);
  assert.equal(first.data, 'PREPARED');
  assert.equal(env.calls(), 1);
  assert.equal(await env.prepare('data:image/png;base64,SOURCE', null, settings), first);
  assert.equal(env.calls(), 1);
});

test('original is the default; 2K images skip optional AI enlargement', async () => {
  const env = harness({ width: 2048, height: 1024 });
  const result = await env.prepare('data:image/jpeg;base64,JPEG', null, { upscaleMode: 'AI 高清放大' });
  assert.equal(env.calls(), 0);
  assert.equal(result.mime, 'image/jpeg');
  assert.equal(result.data, 'JPEG');
});

test('failed upscale results are not cached and memory cache is bounded', async () => {
  const failing = harness({ fail: true });
  await assert.rejects(failing.prepare('data:image/png;base64,SOURCE', null, { upscaleMode: 'AI 高清放大' }), /upscaler unavailable/);
  assert.equal(failing.cache.size, 0);
  const env = harness();
  for (let index = 0; index < 6; index++) await env.prepare(`data:image/png;base64,SOURCE${index}`);
  assert.equal(env.cache.size, 3);
});

test('both vector paths use the same preprocessor and double click opens the editor', () => {
  const runner = source.slice(source.indexOf('async function runBuiltinVectorize'), source.indexOf('const VECTOR_PREVIEW_DEBOUNCE_MS'));
  const preview = source.slice(source.indexOf('async function updateVectorPreview'), source.indexOf('let vectorPreviewEditor'));
  assert.match(runner, /await prepareVectorizeImage/);
  assert.match(preview, /await prepareVectorizeImage/);
  assert.match(source, /els\.nodes\.addEventListener\("dblclick", async ev => \{\s*const vectorPreview/);
  assert.match(source, /openVectorPreviewEditor\(nodeElement\.dataset\.id\)/);
});

test('parameter editor reuses node controls, synchronizes values, exports and cleans up', () => {
  const editor = source.slice(source.indexOf('function openVectorPreviewEditor'), source.indexOf('function notifyVectorizeInputsChanged'));
  assert.match(editor, /template\.innerHTML = toolNodeBody\(node, true\)/);
  assert.match(editor, /current\.toolValues\[key\] = value/);
  assert.match(editor, /updateVectorPreview\(nodeId\)/);
  assert.match(editor, /await runToolNode\(nodeId\)/);
  assert.match(editor, /state\.activePageId !== pageId/);
  assert.match(editor, /observer\.disconnect\(\)/);
  const workbench = fs.readFileSync(path.join(__dirname, '../modules/vector-workbench.js'), 'utf8');
  assert.match(workbench, /input\.disabled = !!node\.toolRunning/);
});

test('ordinary enlargement is optional, bounded, and retains original SVG dimensions', async () => {
  const env = harness({ width: 300, height: 200 });
  const original = await env.prepare('data:image/png;base64,SOURCE');
  assert.equal(original.data, 'SOURCE');
  assert.equal(env.calls(), 0);
  const enlarged = await env.prepare('data:image/png;base64,SOURCE', null, { upscaleMode: '普通放大 2×' });
  assert.equal(enlarged.width, 600);
  assert.equal(enlarged.height, 400);
  assert.equal(enlarged.originalWidth, 300);
  assert.equal(enlarged.originalHeight, 200);
  const large = harness({ width: 5000, height: 4000 });
  await assert.rejects(large.prepare('data:image/png;base64,SOURCE'), /1600 万/);
});
