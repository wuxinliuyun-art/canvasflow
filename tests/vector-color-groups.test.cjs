const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../modules/vector-trace-core.js');
function shape(id, fill, x, y, width = 4, height = 6) {
  return { id, fill, d: `M${x},${y}L${x + width},${y}L${x + width},${y + height}L${x},${y + height}Z`, bounds: { x, y, width, height } };
}
function example() {
  return { width: 300, height: 200, shapes: [shape('left-1', '#ffffff', 30, 100), shape('right-1', '#f7f7f7', 230, 100), shape('red', '#ff0000', 28, 100), shape('left-2', '#fafafa', 39, 102), shape('right-2', '#ffffff', 239, 102)] };
}
test('near-white islands form separate left and right groups when their spatial gap is large', () => {
  const groups = core.groupLayerObjects(example());
  const left = groups.find(g => g.ids.includes('left-1')), right = groups.find(g => g.ids.includes('right-1'));
  assert.deepEqual(left.ids, ['left-1', 'left-2']);
  assert.deepEqual(right.ids, ['right-1', 'right-2']);
  assert.notEqual(left.id, right.id);
  assert.equal(left.family, right.family);
  assert.equal(Math.abs(groups.indexOf(left) - groups.indexOf(right)), 1);
});
test('nearby objects of unrelated colors do not share a group', () => {
  const groups = core.groupLayerObjects(example());
  assert.deepEqual(groups.find(g => g.ids.includes('red')).ids, ['red']);
});
test('a large background does not bridge distant clusters of white details', () => {
  const document = example(); document.shapes.push(shape('background', '#ffffff', 0, 0, 300, 200));
  const groups = core.groupLayerObjects(document);
  assert.deepEqual(groups.find(g => g.ids.includes('background')).ids, ['background']);
  assert.notEqual(groups.find(g => g.ids.includes('left-1')).id, groups.find(g => g.ids.includes('right-1')).id);
});
test('display grouping does not merge geometry, recolor objects, or change exported layer order', () => {
  const document = example(), before = core.serialize(document), snapshot = JSON.stringify(document);
  const groups = core.groupLayerObjects(document);
  assert.equal(JSON.stringify(document), snapshot);
  assert.equal(core.serialize(document), before);
  assert.deepEqual(groups.flatMap(group => group.ids).sort(), document.shapes.map(s => s.id).sort());
});
test('families do not chain a continuous gradient from white into dark gray', () => {
  const groups = core.groupLayerObjects({ width: 300, height: 200, shapes: ['#ffffff', '#eeeeee', '#dddddd', '#cccccc', '#bbbbbb'].map((fill, i) => shape(String(i), fill, i * 5, 50)) });
  assert.ok(new Set(groups.map(g => g.family)).size >= 3);
});
test('spatial grouping scales with artwork resolution', () => {
  const document = example(), enlarged = { width: 1200, height: 800, shapes: document.shapes.map(s => ({ ...s, bounds: Object.fromEntries(Object.entries(s.bounds).map(([key, value]) => [key, value * 4])) })) };
  assert.deepEqual(core.groupLayerObjects(enlarged).map(g => g.ids), core.groupLayerObjects(document).map(g => g.ids));
});
