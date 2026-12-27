const test = require('node:test');
const assert = require('node:assert/strict');
const source = require("./canvas-source.cjs");

test('提取线稿和拖放色块不再启动草图填色', () => {
  assert.doesNotMatch(source, /applyLightboxFillAt|paletteDragType|setLightboxPaintMode\("fill"\)|lightboxPaintFill|lightboxSketchPrepare|reapplyLightboxLastFill/);
  assert.match(source, /lightboxEditBase = lines;[^}]*}[^;]*;\s*setLightboxPaintMode\("idle"\)/);
});

test('吸管退出后返回先前工具，钢笔选区仍可填色', () => {
  assert.match(source, /lightboxPickReturnMode = lightboxPaintMode;/);
  assert.match(source, /setLightboxPaintMode\(lightboxPickReturnMode\)/);
  assert.match(source, /buildLightboxFillLayer\(lightboxSelection.mask, source, color\)/);
});
