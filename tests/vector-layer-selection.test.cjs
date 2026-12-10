const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../modules/vector-workbench.js'), 'utf8');
const start = source.indexOf('function revealLayerInList(');
const end = source.indexOf('const SVG =', start);
const context = {};
vm.runInNewContext(source.slice(start, end) + '\nthis.reveal = revealLayerInList;', context);
const shapes = Array.from({ length: 650 }, (_, i) => ({ id: `shape-${i}` }));
test('selecting an object beyond the first layer page loads its row and scrolls only the layer panel', () => {
  let shown = 160, pages = 0;
  const panel = { scrollTop: 10, clientHeight: 300, getBoundingClientRect: () => ({ top: 100 }) };
  const row = { getBoundingClientRect: () => ({ top: 760, bottom: 784, height: 24 }) };
  context.reveal('shape-500', shapes, () => shown, () => { shown += 160; pages++; }, id => Number(id.slice(6)) < shown ? row : null, panel);
  assert.equal(pages, 3);
  assert.equal(panel.scrollTop, 532);
});
test('an already visible selected row does not jump the layer list', () => {
  let pages = 0;
  const panel = { scrollTop: 80, clientHeight: 300, getBoundingClientRect: () => ({ top: 100 }) };
  context.reveal('shape-5', shapes, () => 160, () => pages++, () => ({ getBoundingClientRect: () => ({ top: 120, bottom: 144, height: 24 }) }), panel);
  assert.equal(panel.scrollTop, 80);
  assert.equal(pages, 0);
});
test('a missing object or exhausted page loader does not loop or scroll', () => {
  let pages = 0;
  const panel = { scrollTop: 20 };
  context.reveal('gone', shapes, () => 160, () => pages++, () => null, panel);
  context.reveal('shape-500', shapes, () => 160, () => pages++, () => null, panel);
  assert.equal(pages, 1);
  assert.equal(panel.scrollTop, 20);
});
