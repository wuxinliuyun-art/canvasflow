const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const core = require('../modules/vector-trace-core.js');
const source = fs.readFileSync(path.join(__dirname, '../modules/vector-workbench.js'), 'utf8');
const context = {};
vm.runInNewContext(source.slice(source.indexOf('function groupVisibility('), source.indexOf('const SVG =')) + '\nthis.toggle = groupVisibility;', context);
function fixture() {
  const document = core.buildDocument('<svg><path fill="#222222" d="M0,0L300,0L300,200L0,200Z"/><path fill="#ffffff" d="M20,100L24,100L24,106L20,106ZM29,100L33,100L33,106L29,106ZM240,100L244,100L244,106L240,106Z"/></svg>', 300, 200);
  return { document, group: core.groupLayerObjects(document).find(group => group.ids.length === 2) };
}
const map = document => new Map(document.shapes.map(shape => [shape.id, shape]));
test('a group toggle hides every member from SVG and leaves other groups visible', () => {
  const { document, group } = fixture();
  const action = context.toggle(group, map(document), document.signature, false);
  assert.equal(action.edits.length, 2);
  const result = core.applyEdits(document, action.edits), svg = core.serialize(result);
  for (const id of group.ids) assert.ok(!svg.includes(`id="${id}"`));
  for (const shape of document.shapes.filter(shape => !group.ids.includes(shape.id))) assert.ok(svg.includes(`id="${shape.id}"`));
  assert.ok(document.shapes.every(shape => !shape.hidden));
});
test('a hidden group can be restored without losing geometry, colors or layer order', () => {
  const { document, group } = fixture();
  const hidden = core.applyEdits(document, context.toggle(group, map(document), document.signature, false).edits);
  const restored = core.applyEdits(hidden, context.toggle(group, map(hidden), hidden.signature, true).edits);
  assert.equal(core.serialize(restored), core.serialize(document));
});
test('individual visibility changes are reflected in a mixed group state', () => {
  const { document, group } = fixture();
  const mixed = core.applyEdits(document, [{ type: 'hidden', id: group.ids[0], signature: document.signature, hidden: true }]);
  const state = context.toggle(group, map(mixed), mixed.signature);
  assert.equal(state.checked, false);
  assert.equal(state.indeterminate, true);
  assert.equal(state.count, 1);
  assert.equal(context.toggle(group, map(mixed), mixed.signature, false).edits.length, 1);
});
test('a group action covers members beyond the currently rendered page', () => {
  const shapes = Array.from({ length: 400 }, (_, i) => ({ id: `shape-${i}` })), document = { shapes, signature: 'base' };
  const state = context.toggle({ ids: shapes.map(shape => shape.id) }, map(document), 'base', false);
  assert.equal(state.edits.length, 400);
  assert.equal(state.edits.at(-1).id, 'shape-399');
});
