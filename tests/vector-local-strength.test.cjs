const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../modules/vector-trace-core.js');
function noisyCircle() {
  const points = Array.from({ length: 160 }, (_, i) => { const angle = i / 160 * Math.PI * 2, radius = 70 + 3 * Math.sin(i * .6); return [100 + Math.cos(angle) * radius, 100 + Math.sin(angle) * radius]; });
  return core.buildDocument(`<svg><path fill="#123456" d="M${points.map(p => p.join(',')).join('L')}Z"/></svg>`, 200, 200);
}
function smooth(document, strength, region) {
  const settings = core.localSmoothingSettings(strength, document);
  return core.applyEdits(document, [{ type: 'smooth', id: document.shapes[0].id, signature: document.signature, ...settings, localStrengthVersion: 2, corners: true, geometry: false, region }]);
}
function error(document) {
  const points = core.samples(core.parsePath(document.shapes[0].d)[0], .5);
  return Math.sqrt(points.reduce((sum, p) => sum + (Math.hypot(p.x - 100, p.y - 100) - 70) ** 2, 0) / points.length);
}
test('local strength independently spans subtle to strong displacement', () => {
  const low = core.localSmoothingSettings(10), middle = core.localSmoothingSettings(50), high = core.localSmoothingSettings(100);
  assert.ok(low.tolerance < .5);
  assert.ok(middle.tolerance > 3);
  assert.equal(high.tolerance, 12);
  assert.equal(core.localSmoothingSettings(100, { width: 800, outputWidth: 200 }).tolerance, 48);
});
test('high local strength visibly reduces contour oscillation more than low strength', () => {
  const document = noisyCircle(), low = smooth(document, 10), high = smooth(document, 100);
  assert.ok(error(high) < error(low) * .6, `${error(high)} vs ${error(low)}`);
  assert.notEqual(high.shapes[0].d, low.shapes[0].d);
});
test('zero local strength restores the geometry before this local operation', () => {
  const document = noisyCircle();
  assert.deepEqual(smooth(document, 0).shapes, document.shapes);
});
test('high strength honors sharp corners instead of rounding a small square into a circle', () => {
  const document = core.buildDocument('<svg><path fill="#123456" d="M20,20L30,20L30,30L20,30Z"/></svg>', 100, 100);
  const result = core.applyEdits(document, [{ type: 'smooth', id: document.shapes[0].id, signature: document.signature, ...core.localSmoothingSettings(100), localStrengthVersion: 2, corners: true, geometry: true }]);
  const contour = core.parsePath(result.shapes[0].d)[0];
  for (const corner of [[20, 20], [30, 20], [30, 30], [20, 30]]) assert.ok(contour.segments.some(s => Math.hypot(s.p.x - corner[0], s.p.y - corner[1]) < .01));
  assert.ok(contour.segments.every(s => !s.a));
});
test('strong rectangle smoothing preserves outside edges', () => {
  const document = core.buildDocument('<svg><path fill="#123456" d="M0,0C5,8 15,-8 20,0L20,20L0,20Z"/></svg>', 40, 40);
  const result = smooth(document, 100, { x: 0, y: 0, width: .5, height: .25 });
  for (const p of core.samples(core.parsePath(result.shapes[0].d)[0], .2).filter(p => p.y > 10)) assert.ok(Math.abs(p.x) < .001 || Math.abs(p.x - 20) < .001 || Math.abs(p.y - 20) < .001);
});
