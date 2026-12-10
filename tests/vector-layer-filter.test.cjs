const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const core = require('../modules/vector-trace-core.js');
const source = fs.readFileSync(path.join(__dirname, '../modules/vector-workbench.js'), 'utf8');
const context = {};
vm.runInNewContext(source.slice(source.indexOf('function filterLayerGroups('), source.indexOf('const SVG =')) + '\nthis.filter = filterLayerGroups;', context);
const document = { width: 100, height: 100, shapes: [
  { id: 'a', fill: '#ffffff', d: 'M0,0L10,0L10,10Z' },
  { id: 'b', fill: '#fafafa', hidden: true, d: 'M10,0L20,0L20,10Z' },
  { id: 'c', fill: '#000000', hidden: true, d: 'M20,0L30,0L30,10Z' },
  { id: 'd', fill: '#ffffff', d: 'M30,0L40,0L40,10Z' },
  { id: 'e', fill: '#ffffff', hidden: true, d: 'M40,0L50,0L50,10Z' },
] };
const groups = [{ id: 'one', ids: ['a', 'b'] }, { id: 'two', ids: ['c'] }, { id: 'three', ids: ['d', 'e'] }];
const listed = result => result.flatMap(group => group.listedIds);
test('hidden and visible filters separate object states without changing group numbers', () => {
  const hidden = context.filter(document, groups, 'hidden');
  assert.deepEqual(listed(hidden), ['b', 'c', 'e']);
  assert.deepEqual(hidden.map(group => group.number), [1, 2, 3]);
  assert.deepEqual(listed(context.filter(document, groups, 'visible')), ['a', 'd']);
  assert.deepEqual(context.filter(document, groups, 'visible').map(group => group.number), [1, 3]);
});
test('search supports stable original object numbers, group numbers and case-insensitive color codes', () => {
  assert.deepEqual(listed(context.filter(document, groups, 'all', '对象 3')), ['c']);
  assert.deepEqual(listed(context.filter(document, groups, 'all', '组3')), ['d', 'e']);
  assert.deepEqual(listed(context.filter(document, groups, 'all', '#FFF')), ['a', 'd', 'e']);
  assert.deepEqual(listed(context.filter(document, groups, 'hidden', '#FFF')), ['e']);
});
test('a filtered group retains all member IDs for its explicitly whole-group visibility switch', () => {
  const result = context.filter(document, groups, 'hidden', '对象 2');
  assert.deepEqual(result[0].listedIds, ['b']);
  assert.deepEqual(result[0].ids, ['a', 'b']);
});
test('filtering searches beyond the first displayed page and handles no matches', () => {
  const shapes = Array.from({ length: 350 }, (_, i) => ({ id: `id-${i}`, fill: '#ffffff', hidden: i === 349 }));
  const result = context.filter({ shapes }, [{ ids: shapes.map(shape => shape.id) }], 'hidden');
  assert.deepEqual(listed(result), ['id-349']);
  assert.equal(context.filter(document, groups, 'all', '不存在的颜色').length, 0);
});
test('clearing filters restores the full list; filtering never changes visibility or SVG output', () => {
  const snapshot = JSON.stringify(document), svg = core.serialize(document);
  context.filter(document, groups, 'hidden'); context.filter(document, groups, 'all', '组2');
  assert.deepEqual(listed(context.filter(document, groups, 'all', '')), ['a', 'b', 'c', 'd', 'e']);
  assert.equal(JSON.stringify(document), snapshot);
  assert.equal(core.serialize(document), svg);
});
