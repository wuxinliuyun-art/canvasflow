'use strict';
/*
 * 启动辅助（供 启动.bat 调用）：探测 CanvasFlow / Portfolio Studio 是否已在本机运行。
 * 找到则把端口号写到 stdout，否则不输出（BAT 用 for /f 捕获）。
 *   node launch-check.js canvasflow
 *   node launch-check.js studio [--wait]   --wait：最多等 12 秒（用于刚启动后的等待）
 */
const http = require('http');

const target = process.argv[2];
const wait = process.argv.includes('--wait');
const CONF = target === 'canvasflow'
  ? { ports: [5173, 5174, 5175, 5176, 5177, 5178], path: '/api/runtime-paths', mark: '' }
  : { ports: [5273, 5274, 5275, 5276, 5277, 5278], path: '/api/state', mark: '"refLibrary"' };

function probe(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: CONF.path, timeout: 1500 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { if (body.length < 4096) body += c; });
      res.on('end', () => resolve(res.statusCode === 200 && (!CONF.mark || body.includes(CONF.mark))));
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

async function find() {
  for (const p of CONF.ports) if (await probe(p)) return p;
  return null;
}

(async () => {
  const deadline = Date.now() + (wait ? 12000 : 0);
  for (;;) {
    const p = await find();
    if (p) { process.stdout.write(String(p)); return; }
    if (Date.now() >= deadline) return;
    await new Promise((r) => setTimeout(r, 700));
  }
})();
