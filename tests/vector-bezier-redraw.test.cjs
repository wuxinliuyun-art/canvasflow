const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../modules/vector-trace-core.js');
function source() {
  const points = Array.from({ length: 240 }, (_, i) => { const a = i / 240 * Math.PI * 2, r = 70 + 3 * Math.sin(i * .6); return [100 + Math.cos(a) * r, 100 + Math.sin(a) * r]; });
  return core.buildDocument(`<svg><path fill="#123456" d="M${points.map(p => p.join(',')).join('L')}Z"/></svg>`, 200, 200);
}
function redraw(doc, strength = 75, extra = {}) {
  return core.applyEdits(doc, [{ type: 'smooth', id: doc.shapes[0].id, signature: doc.signature, ...core.localSmoothingSettings(strength, doc, true), localStrengthVersion: 3, corners: false, geometry: false, ...extra }]);
}
test('default redraw replaces hundreds of jagged anchors with a few approximate cubic curves', () => {
  const document = source(), result = redraw(document);
  const contour = core.parsePath(result.shapes[0].d)[0];
  assert.ok(contour.segments.length <= 8, `got ${contour.segments.length} anchors`);
  assert.ok(contour.segments.every(s => s.a && s.b));
  assert.equal(contour.closed, true);
  assert.equal(result.redrawSummary.before, 240);
  assert.equal(result.redrawSummary.after, contour.segments.length);
  assert.doesNotMatch(result.shapes[0].d, /NaN|Infinity/);
  const area = Math.abs(core.area(core.samples(contour, .5)));
  assert.ok(area > 12000 && area < 18000, `redraw keeps the broad silhouette: ${area}`);
});
test('the new redraw strength has a broader approximation budget than legacy smoothing', () => {
  assert.ok(core.localSmoothingSettings(75, {}, true).tolerance > 18);
  assert.equal(core.localSmoothingSettings(100, {}, true).tolerance, 32);
  assert.ok(redraw(source(), 75).redrawSummary.after < redraw(source(), 10).redrawSummary.after / 4);
});
test('closed Bezier redraw has matching tangent directions at the closing join', () => {
  const contour = core.parsePath(redraw(source()).shapes[0].d)[0], first = contour.segments[0], last = contour.segments.at(-1);
  assert.deepEqual(last.q, first.p);
  const a = { x: first.a.x - first.p.x, y: first.a.y - first.p.y }, b = { x: last.q.x - last.b.x, y: last.q.y - last.b.y };
  assert.ok((a.x * b.x + a.y * b.y) / (Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y)) > .999);
});
test('zero redraw strength leaves the current outline unchanged', () => {
  const document = source(); assert.equal(redraw(document, 0).shapes[0].d, document.shapes[0].d);
});
test('local corner preservation is optional and can retain the four corners of a small square', () => {
  const document = core.buildDocument('<svg><path fill="#123456" d="M20,20L30,20L30,30L20,30Z"/></svg>', 100, 100);
  const result = redraw(document, 75, { corners: true });
  const contour = core.parsePath(result.shapes[0].d)[0];
  for (const [x, y] of [[20, 20], [30, 20], [30, 30], [20, 30]]) assert.ok(contour.segments.some(s => Math.hypot(s.p.x - x, s.p.y - y) < .01));
});
test('bold redraw does not collapse a small object into a point', () => {
  const document = core.buildDocument('<svg><path fill="#123456" d="M20,20L30,20L30,30L20,30Z"/></svg>', 100, 100);
  const result = redraw(document);
  assert.ok(Math.abs(core.area(core.samples(core.parsePath(result.shapes[0].d)[0], .1))) > 50);
});
test('redrawing only one color keeps the shared seam and the neighboring object unchanged', () => {
  const document = core.buildDocument('<svg><path fill="#444444" d="M0,0L50,0C60,12 40,28 50,40L0,40Z"/><path fill="#888888" d="M50,0L100,0L100,40L50,40C40,28 60,12 50,0Z"/></svg>', 100, 40);
  const result = redraw(document);
  assert.equal(result.shapes[1].d, document.shapes[1].d);
  const originalShared = core.parsePath(document.shapes[0].d)[0].segments.find(s => s.a);
  assert.ok(core.parsePath(result.shapes[0].d)[0].segments.some(s => JSON.stringify(s) === JSON.stringify(originalShared)));
});
test('rectangular redraw keeps unselected outside edges', () => {
  const document = core.buildDocument('<svg><path fill="#123456" d="M0,0C5,8 15,-8 20,0L20,20L0,20Z"/></svg>', 40, 40);
  const result = redraw(document, 75, { region: { x: 0, y: 0, width: .5, height: .25 } });
  for (const p of core.samples(core.parsePath(result.shapes[0].d)[0], .2).filter(p => p.y > 10)) assert.ok(Math.abs(p.x) < .001 || Math.abs(p.x - 20) < .001 || Math.abs(p.y - 20) < .001);
});
