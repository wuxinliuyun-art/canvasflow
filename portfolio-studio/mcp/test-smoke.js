'use strict';
/*
 * CanvasFlow MCP 冒烟测试：
 *   node mcp/test-smoke.js            只验证 initialize / tools/list / 服务探活（不耗额度）
 *   node mcp/test-smoke.js --generate 真实生成一张测试图（需 CanvasFlow 在跑且已配 key）
 */

const fs = require('fs');
const path = require('path');
const { McpClient } = require('./mcp-client');

(async () => {
  const client = new McpClient({
    serverPath: path.join(__dirname, 'canvasflow-mcp.js'),
    log: (t) => console.error(t)
  });
  try {
    const init = await client.initialize();
    console.log('initialize OK:', JSON.stringify(init.serverInfo), 'protocol', init.protocolVersion);
    const tools = await client.listTools();
    console.log('tools:', tools.tools.map((t) => t.name).join(', '));
    const models = await client.callTool('canvasflow_list_models', {});
    const info = JSON.parse(models.content[0].text);
    console.log('serviceReachable:', info.serviceReachable, 'service:', info.service);
    console.log('models apimart:', info.models.apimart.map((m) => m.id).join(', '));
    console.log('models agtoken:', info.models.agtoken.map((m) => m.id).join(', '));
    if (process.argv.includes('--generate')) {
      const g = await client.callTool('canvasflow_generate_image', {
        prompt: '简洁测试图：浅蓝背景上的白色圆形徽章，居中，极简',
        n: 1,
        aspect_ratio: '1:1'
      });
      const imgs = (g.content || []).filter((c) => c.type === 'image');
      if (g.isError) throw new Error((g.content || []).map((c) => c.text).join(' '));
      console.log('generate OK, images:', imgs.length);
      if (imgs[0]) {
        fs.writeFileSync(path.join(__dirname, 'smoke-output.png'), Buffer.from(imgs[0].data, 'base64'));
        console.log('已保存 mcp/smoke-output.png');
      }
    }
    console.log('SMOKE PASS');
  } finally {
    client.stop();
  }
})().catch((e) => {
  console.error('SMOKE FAIL:', e.message);
  process.exit(1);
});
