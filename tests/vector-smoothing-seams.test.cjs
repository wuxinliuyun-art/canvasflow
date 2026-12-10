const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../modules/vector-trace-core.js');
const multiColorHole = '<svg><path fill="#222222" d="M0,0L100,0L100,100L0,100ZM20,20L20,80L80,80L80,20Z"/><path fill="#aa2222" d="M20,20L80,20L20,80Z"/><path fill="#2222aa" d="M80,20L80,80L20,80Z"/></svg>';
const adjacent = '<svg><path fill="#444444" d="M0,0L50,0C60,12 40,28 50,40L0,40Z"/><path fill="#888888" d="M50,0L100,0L100,40L50,40C40,28 60,12 50,0Z"/></svg>';
function inside(p, polygon) {
  let value = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) value = !value;
  }
  return value;
}
function assertCovered(document) {
  const polygons = document.shapes.map(s => core.samples(core.parsePath(s.d)[0], .2));
  for (let y = .25; y < 40; y += .5) for (let x = 42.25; x < 58; x += .5) assert.ok(polygons.some(p => inside({ x, y }, p)), `uncovered point ${x},${y}`);
}
test('a hole occupied by several opaque colors never receives an invented white object', () => {
  const pixels = new Uint8Array(100 * 100 * 4).fill(255);
  for (const fitOutline of [false, true]) {
    const result = core.buildDocument(multiColorHole, 100, 100, { fitOutline, fitTolerance: 2 }, pixels);
    assert.equal(result.shapes.length, 3);
    assert.ok(result.shapes.every(s => s.fill.toLowerCase() !== '#ffffff'));
    assert.ok(!result.warnings.some(s => s.includes('透明内孔')));
  }
});
test('transparency elsewhere is not evidence that an opaque enclosed region needs a white cover', () => {
  const pixels = new Uint8Array(100 * 100 * 4);
  for (let y = 15; y <= 85; y++) for (let x = 15; x <= 85; x++) pixels[(y * 100 + x) * 4 + 3] = 255;
  const result = core.buildDocument(multiColorHole, 100, 100, {}, pixels);
  assert.equal(result.shapes.length, 3);
});
test('missing source alpha does not fabricate white holes', () => {
  assert.equal(core.buildDocument(multiColorHole, 100, 100).shapes.length, 3);
});
test('a sparse opaque detail between alpha probes prevents an invented white cover', () => {
  const pixels = new Uint8Array(100 * 100 * 4);
  pixels[(33 * 100 + 31) * 4 + 3] = 255;
  assert.equal(core.buildDocument(multiColorHole, 100, 100, {}, pixels).shapes.length, 3);
});
test('global smoothing preserves matching boundaries of adjacent color regions without white cracks', () => {
  const result = core.buildDocument(adjacent, 100, 40, { fitOutline: true, smoothStrength: 100, fitTolerance: 8, preserveCorners: false });
  assert.equal(result.shapes.length, 2);
  assertCovered(result);
  const curves = fill => core.parsePath(result.shapes.find(s => s.fill === fill).d)[0].segments.filter(segment => segment.a);
  assert.ok(curves('#444444').some(s => s.a.x === 60 && s.b.x === 40));
  assert.ok(curves('#888888').some(s => s.a.x === 40 && s.b.x === 60));
});
test('strong local smoothing of only one color cannot pull its shared edge away from its neighbor', () => {
  const document = core.buildDocument(adjacent, 100, 40);
  const result = core.applyEdits(document, [{ type: 'smooth', id: document.shapes[0].id, signature: document.signature, ...core.localSmoothingSettings(100, document), localStrengthVersion: 2, corners: false, geometry: false }]);
  assertCovered(result);
  assert.equal(result.shapes[1].d, document.shapes[1].d);
  assert.ok(result.warnings.some(s => s.includes('共用内边界')));
});
