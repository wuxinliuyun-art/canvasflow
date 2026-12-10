const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const core = require('../modules/vector-trace-core.js');
const root = path.resolve(__dirname, '..');
let enginePromise;
function engine() {
  return enginePromise ||= (async () => {
    const module = await import('data:text/javascript;base64,' + fs.readFileSync(path.join(root, 'assets/vendor/vtracer/vtracer-wasm.js')).toString('base64'));
    await module.initVTracerWasm('data:application/wasm;base64,' + fs.readFileSync(path.join(root, 'assets/vendor/vtracer/vtracer_wasm_bg.wasm')).toString('base64'));
    return module;
  })();
}
function coin(size = 192, transparent = false) {
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const outside = Math.hypot(x - size / 2, y - size / 2) > size * .4;
    const square = Math.abs(x - size / 2) < size * .12 && Math.abs(y - size / 2) < size * .12;
    pixels.set(outside || square ? [245, 245, 245, transparent && outside ? 0 : 255] : [185, 135, 35, 255], (y * size + x) * 4);
  }
  return pixels;
}
async function trace(pixels, width, height, values = {}) {
  const opts = core.options(values);
  const processed = core.preprocess(pixels, width, height, opts);
  const svg = (await engine()).vectorize_rgba(processed, width, height, core.wasmOptions(opts));
  return core.buildDocument(svg, width, height, values, processed);
}
test('real WASM coin becomes a full circular bottom and an independent square above it', async () => {
  const doc = await trace(coin(), 192, 192, { tracePreset: '标志 / 几何', ignoreBackground: true, fitOutline: true, fitTolerance: 2, maxColors: 3 });
  assert.equal(doc.shapes.length, 2);
  const [circle, square] = doc.shapes;
  assert.ok(circle.area > square.area * 5);
  for (const shape of doc.shapes) {
    assert.equal(core.parsePath(shape.d).length, 1);
    assert.equal((shape.d.match(/M/g) || []).length, 1);
  }
  const pts = core.samples(core.parsePath(circle.d)[0], 1);
  const center = { x: circle.bounds.x + circle.bounds.width / 2, y: circle.bounds.y + circle.bounds.height / 2 };
  const radii = pts.map(p => Math.hypot(p.x - center.x, p.y - center.y));
  assert.ok(Math.max(...radii) - Math.min(...radii) < 2);
  assert.ok(square.d.includes('L'), 'square corners remain straight');
  const exported = core.serialize(doc);
  assert.equal((exported.match(/<g /g) || []).length, 2);
  assert.doesNotMatch(exported, /<image|clipPath|mask|fill-rule/);
});
test('keeping background preserves a third editable background object', async () => {
  const doc = await trace(coin(), 192, 192, { maxColors: 3 });
  assert.equal(doc.shapes.length, 3);
  assert.ok(doc.shapes[0].area >= 192 * 192 * .98);
});
test('transparent exterior does not acquire an opaque canvas background', async () => {
  const doc = await trace(coin(128, true), 128, 128, { maxColors: 3 });
  assert.equal(doc.shapes.length, 2);
  assert.ok(doc.shapes.every(s => s.area < 128 * 128 * .9));
});
test('a transparent inner hole becomes an independent editable covering object', async () => {
  const pixels = coin(128, true);
  for (let y = 50; y <= 78; y++) for (let x = 50; x <= 78; x++) pixels[(y * 128 + x) * 4 + 3] = 0;
  const doc = await trace(pixels, 128, 128, { maxColors: 3 });
  assert.equal(doc.shapes.length, 2);
  assert.ok(doc.shapes[1].area < doc.shapes[0].area / 4);
  assert.equal(doc.shapes[1].fill.toLowerCase(), '#ffffff');
  assert.ok(doc.warnings.some(w => w.includes('透明内孔')));
  assert.ok(doc.shapes.every(s => core.parsePath(s.d).length === 1));
});
test('black and white presets transform actual pixels and preserve alpha', () => {
  const pixels = new Uint8Array([80, 50, 30, 0, 230, 200, 180, 128]);
  const out = core.preprocess(pixels, 2, 1, core.options({ tracePreset: '黑白剪影' }));
  assert.deepEqual([...out], [0, 0, 0, 0, 255, 255, 255, 128]);
  const inverse = core.preprocess(pixels, 2, 1, core.options({ tracePreset: 'lineart', invert: true }));
  assert.deepEqual([...inverse], [255, 255, 255, 0, 0, 0, 0, 128]);
  assert.deepEqual([...pixels], [80, 50, 30, 0, 230, 200, 180, 128]);
});
test('poster mode changes quantization and numeric values are clamped', () => {
  const pixels = new Uint8Array([100, 120, 145, 255]);
  assert.notDeepEqual([...core.preprocess(pixels, 1, 1, core.options({ tracePreset: '海报化' }))], [...pixels]);
  assert.equal(core.options({ maxColors: '1000' }).colors, 64);
  assert.equal(core.options({ maxColors: 'bad' }).colors, 12);
  assert.equal(core.options({ tracePreset: '高保真彩色' }).colors, 48);
});
test('detailed black-white input keeps exact black in the real WASM output', async () => {
  const width = 96, pixels = new Uint8Array(width * width * 4);
  let random = 1234567;
  for (let y = 0; y < width; y++) for (let x = 0; x < width; x++) {
    random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
    const value = (random >>> 24) < 55 || Math.hypot(x - 48, y - 48) < 20 ? 0 : 255;
    pixels.set([value, value, value, 255], (y * width + x) * 4);
  }
  for (const tracePreset of ['silhouette', 'lineart']) {
    const doc = await trace(pixels, width, width, { tracePreset, textureSuppression: 0, filterSpeckle: 3 });
    const colors = new Set(doc.shapes.map(s => s.fill.toLowerCase()));
    assert.ok(colors.has('#000000'), `${tracePreset} must retain real black`);
    assert.ok([...colors].every(fill => ['#000000', '#ffffff'].includes(fill)), 'no averaged gray ink');
  }
});
test('optional texture suppression removes fine background pattern while retaining solid dark features', () => {
  const size = 64, pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const value = x > 22 && x < 42 && y > 22 && y < 42 ? 20 : (x + y) % 2 ? 142 : 180;
    pixels.set([value, value, value, 255], (y * size + x) * 4);
  }
  const raw = core.preprocess(pixels, size, size, core.options({ tracePreset: 'silhouette', textureSuppression: 0 }));
  const smooth = core.preprocess(pixels, size, size, core.options({ tracePreset: 'silhouette', textureSuppression: 2 }));
  let before = 0, after = 0;
  for (let y = 4; y < 16; y++) for (let x = 4; x < 16; x++) { if (raw[(y * size + x) * 4] === 0) before++; if (smooth[(y * size + x) * 4] === 0) after++; }
  assert.ok(after < before / 4);
  assert.equal(smooth[(32 * size + 32) * 4], 0);
});
test('relative cubic commands roundtrip without moving control points', () => {
  const contour = core.parsePath('M10,10c10,0,10,20,20,20l-20,0z')[0];
  assert.deepEqual(contour.segments[0].a, { x: 20, y: 10 });
  assert.deepEqual(contour.segments[0].q, { x: 30, y: 30 });
  assert.deepEqual(core.parsePath(core.contourD(contour)), [contour]);
  assert.throws(() => core.parsePath('M0,0A10,10,0,0,0,5,5'), /不支持/);
});
test('separate same-color islands remain independent objects', () => {
  const doc = core.buildDocument('<svg><path fill="#123456" d="M0,0L10,0L10,10L0,10ZM20,0L30,0L30,10L20,10Z"/></svg>', 40, 20);
  assert.equal(doc.shapes.length, 2);
});
test('turning off smoothing preserves original source geometry', () => {
  const d = 'M0,0C8,3 11,-3 20,0L20,20L0,20Z';
  const doc = core.buildDocument(`<svg><path fill="#123456" d="${d}"/></svg>`, 40, 40, { fitOutline: false });
  assert.deepEqual(core.parsePath(doc.shapes[0].d), core.parsePath(d));
});
test('local edits affect only selected objects and are invalidated on source changes', async () => {
  const doc = await trace(coin(), 192, 192, { ignoreBackground: true, maxColors: 3 });
  const edit = { type: 'fill', id: doc.shapes[1].id, signature: doc.signature, fill: '#ff0000' };
  const changed = core.applyEdits(doc, [edit]);
  assert.equal(changed.shapes[1].fill, '#ff0000');
  assert.deepEqual(changed.shapes[0], doc.shapes[0]);
  assert.notEqual(doc.shapes[1].fill, '#ff0000');
  assert.deepEqual(core.applyEdits(doc, [{ ...edit, signature: 'old' }]).shapes, doc.shapes);
});
test('local smoothing keeps outside source segments exactly and preserves closed paths', () => {
  const c = core.parsePath('M0,0C5,8 15,-8 20,0L20,20L0,20Z')[0];
  const opts = core.options({ smoothStrength: 80, preserveCorners: true, fitTolerance: 2 });
  const out = core.parsePath(core.smoothContour(c, opts, { x: 0, y: -10, width: 20, height: 20 }))[0];
  assert.ok(out.segments.some(s => JSON.stringify(s) === JSON.stringify(c.segments[2])), 'outside bottom segment retains exact geometry');
  for (const p of core.samples(out, .2).filter(p => p.y > 10)) assert.ok(Math.abs(p.x) < .001 || Math.abs(p.x - 20) < .001 || Math.abs(p.y - 20) < .001, 'unselected sides remain unchanged');
  assert.equal(out.closed, true);
  assert.notDeepEqual(out.segments[0], c.segments[0]);
});
test('smoothing reduces fine contour oscillation without turning the shape into a circle', () => {
  const points = Array.from({ length: 120 }, (_, i) => { const angle = i / 120 * Math.PI * 2, radius = 70 + Math.sin(i * 1.8) * .8; return [100 + Math.cos(angle) * radius, 100 + Math.sin(angle) * radius]; });
  const original = core.parsePath('M' + points.map(p => p.join(',')).join('L') + 'Z')[0];
  const smooth = core.parsePath(core.smoothContour(original, core.options({ smoothStrength: 100, fitTolerance: 2, preserveCorners: true })))[0];
  const rms = contour => { const samples = core.samples(contour, .5); return Math.sqrt(samples.reduce((sum, p) => sum + (Math.hypot(p.x - 100, p.y - 100) - 70) ** 2, 0) / samples.length); };
  assert.ok(rms(smooth) < rms(original) * .65);
  assert.ok(smooth.segments.length < original.segments.length / 2);
});
test('geometric fitting recognizes a semicircle while retaining its straight closing edge', () => {
  const points = Array.from({ length: 80 }, (_, i) => { const angle = i / 79 * Math.PI; return [100 + Math.cos(angle) * 70, 100 + Math.sin(angle) * 70]; });
  const original = core.parsePath('M' + points.map(p => p.join(',')).join('L') + 'Z')[0];
  const fitted = core.parsePath(core.smoothContour(original, core.options({ tracePreset: 'logo', smoothStrength: 60, fitTolerance: 1.5 })))[0];
  assert.equal(fitted.segments.filter(s => s.a).length, 2);
  assert.equal(fitted.segments.filter(s => !s.a).length, 1);
  assert.equal(fitted.closed, true);
});
test('hiding and reordering layers is reflected in SVG without destroying saved objects', async () => {
  const doc = await trace(coin(), 192, 192, { ignoreBackground: true, maxColors: 3 });
  const edits = [{ type: 'hidden', id: doc.shapes[0].id, signature: doc.signature, hidden: true }];
  assert.equal((core.serialize(core.applyEdits(doc, edits)).match(/<path /g) || []).length, 1);
  const moved = core.applyEdits(doc, [{ type: 'move', id: doc.shapes[0].id, signature: doc.signature, delta: 1 }]);
  assert.equal(moved.shapes[1].id, doc.shapes[0].id);
  assert.equal(doc.shapes[0].hidden, undefined);
});
test('all packaging inventories include the workbench, worker and core', () => {
  for (const file of ['build-mac.ps1', 'build-web-update.ps1']) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    for (const asset of ['vector-trace-core.js', 'vector-trace-worker.js', 'vector-workbench.js', 'vector-workbench.css']) assert.ok(text.includes(asset), `${file}: ${asset}`);
  }
  const project = fs.readFileSync(path.join(root, 'desktop-dotnet/CanvasFlow.Desktop.csproj'), 'utf8');
  assert.ok(project.includes('vector-*.js') && project.includes('vector-*.css'));
});
