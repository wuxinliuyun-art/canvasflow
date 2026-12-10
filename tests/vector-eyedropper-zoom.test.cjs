const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const core = require('../modules/vector-trace-core.js');
const source = fs.readFileSync(path.join(__dirname, '../modules/vector-workbench.js'), 'utf8');
const context = { core };
vm.runInNewContext(source.slice(source.indexOf('function previewImagePoint('), source.indexOf('const SVG =')) + '\nthis.point = previewImagePoint; this.wheel = previewWheelScale; this.hex = sampledPixelHex; this.fill = vectorPreviewFill;', context);
test('picking maps a scrolled and zoomed image to its own normalized coordinates', () => {
  const point = context.point(120, 150, { left: -80, top: 50, width: 400, height: 200 });
  assert.equal(point.x, .5); assert.equal(point.y, .5);
  assert.equal(context.point(20, 40, { left: 40, top: 50, width: 400, height: 200 }), null);
  assert.equal(context.point(0, 0, { left: 0, top: 0, width: 0, height: 0 }), null);
});
test('transparent pixels cannot become a sampled checkerboard color', () => {
  assert.equal(context.hex(new Uint8Array([255, 255, 255, 0])), null);
  assert.equal(context.hex(new Uint8Array([12, 128, 255, 255])), '#0c80ff');
});
test('wheel supports zooming both below fit size and above 100% with bounded scale', () => {
  assert.ok(context.wheel(.5, 120) < .5);
  assert.ok(context.wheel(1, -120) > 1);
  assert.equal(context.wheel(.02, 1200), .02);
  assert.equal(context.wheel(32, -1200), 32);
  assert.ok(Math.abs(context.wheel(context.wheel(1, 120), -120) - 1) < 1e-10);
});
test('wheel line and page delta units are normalized consistently', () => {
  assert.equal(context.wheel(1, 1, 1), context.wheel(1, 16, 0));
  assert.equal(context.wheel(1, 1, 2, 600), context.wheel(1, 600, 0));
  assert.equal(context.wheel(1, NaN), 1);
});
test('mouse anchor remains at the same image position after scroll compensation', () => {
  const before = { left: -80, top: -30, width: 400, height: 200 }, after = { left: -80, top: -30, width: 800, height: 400 };
  const point = context.point(120, 70, before), dx = after.left + point.x * after.width - 120, dy = after.top + point.y * after.height - 70;
  const anchored = context.point(120, 70, { ...after, left: after.left - dx, top: after.top - dy });
  assert.equal(anchored.x, point.x); assert.equal(anchored.y, point.y);
});
test('vector eyedropper samples the topmost actual fill and skips hidden paths', () => {
  const document = { shapes: [{ id: 'bottom', fill: '#112233' }, { id: 'hidden', fill: '#ffffff', hidden: true }, { id: 'top', fill: '#aabbcc' }] };
  assert.equal(context.fill(document, () => true), '#aabbcc');
  assert.equal(context.fill(document, shape => shape.id !== 'top'), '#112233');
  assert.equal(context.fill(document, () => false), null);
});
test('vector eyedropper includes the visible repair color instead of the cancelled original color', () => {
  const document = { shapes: [{ id: 'a', fill: '#112233' }, { id: 'b', fill: '#ffffff', hidden: true }], fillRepairs: [{ sourceId: 'b', fill: '#556677', d: 'M0,0L1,0L1,1Z' }] };
  assert.equal(context.fill(document, () => true), '#556677');
});
test('picked fill can be applied to the selected paths as a reversible edit without changing their geometry', () => {
  const document = core.buildDocument('<svg><path fill="#112233" d="M0,0L10,0L10,10L0,10Z"/><path fill="#556677" d="M20,0L30,0L30,10L20,10Z"/></svg>', 40, 20);
  const selected = document.shapes[0], result = core.applyEdits(document, [{ type: 'fill', id: selected.id, signature: document.signature, fill: '#aabbcc' }]);
  assert.equal(result.shapes[0].fill, '#aabbcc');
  assert.equal(result.shapes[0].d, selected.d);
  assert.equal(result.shapes[1].fill, document.shapes[1].fill);
  assert.equal(core.applyEdits(document, []).shapes[0].fill, selected.fill);
});
