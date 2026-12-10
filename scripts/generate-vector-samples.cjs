/* Offline synthetic fixtures only. Never opens a canvas or reads user projects. */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const core = require('../modules/vector-trace-core.js');
const root = path.resolve(__dirname, '..');
const output = path.join(root, 'docs', 'vectorize-samples');
function crc32(buffer) {
  let crc = -1;
  for (const byte of buffer) { crc ^= byte; for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0); }
  return (crc ^ -1) >>> 0;
}
function chunk(type, data) {
  const name = Buffer.from(type), length = Buffer.alloc(4), crc = Buffer.alloc(4);
  length.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, crc]);
}
function png(pixels, width, height) {
  const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  const rows = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) Buffer.from(pixels.buffer, y * width * 4, width * 4).copy(rows, y * (width * 4 + 1) + 1);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
async function main() {
  fs.mkdirSync(output, { recursive: true });
  const wasm = await import('data:text/javascript;base64,' + fs.readFileSync(path.join(root, 'assets/vendor/vtracer/vtracer-wasm.js')).toString('base64'));
  await wasm.initVTracerWasm('data:application/wasm;base64,' + fs.readFileSync(path.join(root, 'assets/vendor/vtracer/vtracer_wasm_bg.wasm')).toString('base64'));
  const width = 256, height = 256, pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const inside = Math.hypot(x - 128, y - 128) < 102, square = Math.abs(x - 128) < 31 && Math.abs(y - 128) < 31;
    pixels.set(inside && !square ? [185, 135, 35, 255] : [245, 245, 245, 255], (y * width + x) * 4);
  }
  fs.writeFileSync(path.join(output, 'coin-input.png'), png(pixels, width, height));
  const traced = wasm.vectorize_rgba(pixels, width, height, { preset: 'poster', mode: 'spline', hierarchical: 'cutout', maxColors: 3, filterSpeckle: 2, layerDifference: 24, simplify: 0 });
  for (const background of [false, true]) {
    const document = core.buildDocument(traced, width, height, { tracePreset: 'logo', fitOutline: true, fitTolerance: 2, ignoreBackground: background });
    fs.writeFileSync(path.join(output, background ? 'coin-two-layers.svg' : 'coin-with-background.svg'), core.serialize(document));
  }
  const points = Array.from({ length: 160 }, (_, i) => { const a = i / 159 * Math.PI, r = 88 + Math.sin(i * 1.7) * .6; return [128 + Math.cos(a) * r, 104 + Math.sin(a) * r]; });
  const raw = 'M' + points.map(p => p.join(',')).join('L') + 'Z';
  const source = `<svg><path fill="#b98723" d="${raw}"/></svg>`;
  fs.writeFileSync(path.join(output, 'arc-before.svg'), core.serialize(core.buildDocument(source, 256, 224)));
  fs.writeFileSync(path.join(output, 'arc-after.svg'), core.serialize(core.buildDocument(source, 256, 224, { tracePreset: 'logo', fitOutline: true, smoothStrength: 90, fitTolerance: 2 })));
  console.log('Generated coin input, editable SVG layers and arc comparison in docs/vectorize-samples');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
