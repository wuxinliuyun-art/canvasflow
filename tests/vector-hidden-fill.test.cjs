const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../modules/vector-trace-core.js');
const rect = (fill, x, y, w, h) => `<path fill="${fill}" d="M${x},${y}L${x + w},${y}L${x + w},${y + h}L${x},${y + h}Z"/>`;
function fixture(paths) {
  const document = core.buildDocument(`<svg>${paths}</svg>`, 100, 100);
  document.fillHiddenRegions = true;
  return document;
}
function hide(document, predicate) {
  return core.applyEdits(document, document.shapes.filter(predicate).map(shape => ({ type: 'hidden', id: shape.id, signature: document.signature, hidden: true })));
}
test('cancelling a neighboring color patch fills its own footprint with the touching visible color', () => {
  const document = fixture(rect('#556666', 10, 10, 30, 80) + rect('#abcdef', 40, 20, 10, 60));
  const target = document.shapes.find(s => s.fill === '#abcdef');
  const result = hide(document, s => s.id === target.id);
  assert.equal(result.fillRepairs.length, 1);
  assert.equal(result.fillRepairs[0].fill, '#556666');
  assert.equal(result.fillRepairs[0].d, target.d);
  assert.ok(core.serialize(result).includes(`id="repair-${target.id}"`));
  assert.ok(!core.serialize(result).includes('#abcdef'));
  assert.equal(core.renderableShapes(result).length, 2);
});
test('a disconnected color elsewhere is not used as an invented fill', () => {
  const document = fixture(rect('#556666', 10, 10, 20, 20) + rect('#abcdef', 60, 60, 10, 10));
  const result = hide(document, s => s.fill === '#abcdef');
  assert.equal(result.fillRepairs.length, 0);
});
test('a true full supporting lower layer is revealed without making an extra duplicate repair', () => {
  const document = fixture(rect('#556666', 10, 10, 80, 80) + rect('#ffffff', 40, 40, 10, 10));
  const result = hide(document, s => s.fill === '#ffffff');
  assert.equal(result.fillRepairs.length, 0);
  assert.equal(core.renderableShapes(result).length, 1);
  assert.equal(core.renderableShapes(result)[0].fill, '#556666');
});
test('a large canvas background is not confused with an actual supporting foreground color', () => {
  const document = fixture(rect('#ffffff', 0, 0, 100, 100) + rect('#556666', 10, 10, 30, 80) + rect('#abcdef', 40, 20, 10, 60));
  const result = hide(document, s => s.fill === '#abcdef');
  assert.equal(result.fillRepairs[0].fill, '#556666');
});
test('hiding a touching cluster propagates the surrounding fill across its hidden members', () => {
  const document = fixture(rect('#556666', 10, 10, 30, 80) + rect('#aabbcc', 40, 20, 5, 60) + rect('#bbaacc', 45, 20, 5, 60) + rect('#ccaabb', 50, 20, 5, 60));
  const result = hide(document, s => s.fill !== '#556666');
  assert.equal(result.fillRepairs.length, 3);
  assert.ok(result.fillRepairs.every(patch => patch.fill === '#556666'));
});
test('removing a border-connected background keeps it transparent instead of flooding with foreground color', () => {
  const document = fixture(rect('#aabbcc', 0, 20, 10, 60) + rect('#bbaacc', 10, 20, 10, 60) + rect('#556666', 20, 20, 30, 60));
  const result = hide(document, s => s.fill !== '#556666');
  assert.equal(result.fillRepairs.length, 0);
});
test('restoring a cancelled patch restores its original color and removes the repair', () => {
  const document = fixture(rect('#556666', 10, 10, 30, 80) + rect('#abcdef', 40, 20, 10, 60));
  const result = hide(document, s => s.fill === '#abcdef'), target = result.shapes.find(s => s.hidden);
  const restored = core.applyEdits(result, [{ type: 'hidden', id: target.id, signature: result.signature, hidden: false }]);
  assert.equal(restored.fillRepairs.length, 0);
  assert.equal(core.serialize(restored), core.serialize(document));
});
test('switching automatic repair off retains ordinary transparent hiding', () => {
  const document = fixture(rect('#556666', 10, 10, 30, 80) + rect('#abcdef', 40, 20, 10, 60));
  document.fillHiddenRegions = false;
  const result = hide(document, s => s.fill === '#abcdef');
  assert.equal(result.fillRepairs, undefined);
  assert.equal(core.renderableShapes(result).length, 1);
});
