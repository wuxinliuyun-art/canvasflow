const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const app = require("./canvas-source.cjs");
const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');

test('both built-in and extension auto-matting tools recognize multi-task images', () => {
  assert.match(app, /String\(node\.toolMeta\?\.id \|\| ""\)\.startsWith\("auto-matting"\)/);
  assert.match(app, /node\.toolMeta\.id === "image-to-pptx" \|\| isAutoMattingTool\(node\)/);
  assert.match(app, /collected\.groupImages\.length && await askBatchMattingMask/);
  assert.match(app, /item\.image, item\.imageAssetId/);
  assert.match(app, /materializeReferenceImage\(ref, \{ requireOriginal: isAutoMattingTool\(node\) \}\)/);
});

test('batch matting mask editor keeps per-image masks and previous-next navigation', () => {
  assert.match(app, /const masks = payloadImages\.map\(\(\) => null\)/);
  assert.match(app, /data-batch-mask-prev/);
  assert.match(app, /data-batch-mask-next/);
  assert.match(app, /data-batch-mask-clear/);
  assert.match(app, /globalCompositeOperation = "destination-out"/);
  assert.match(app, /canvas\.width = source\.naturalWidth; canvas\.height = source\.naturalHeight/);
});

test('batch matting brush uses a dashed ring', () => {
  assert.match(css, /\.batch-matting-brush-ring[^}]*border: 1px dashed var\(--inverse-text\)/);
  assert.match(app, /data-batch-mask-tool="eraser"/);
  assert.match(app, /drawLightboxPaintSegment\(paint\.getContext\("2d"\), \{\s*mode: tool/);
  assert.match(app, /action\.mode === "eraser" \? "destination-out" : "source-over"/);
  assert.match(app, /dialog\.appendChild\(brushRing\)/);
  assert.match(app, /surface\.addEventListener\("wheel"/);
  assert.match(app, /event\.preventDefault\(\)/);
  assert.match(app, /const zooms = payloadImages\.map\(\(\) => 1\)/);
  assert.match(css, /\.batch-matting-mask-dialog \{ width: 98vw;/);
});
