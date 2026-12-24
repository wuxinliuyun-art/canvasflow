// AI 绘图价格元数据与价格页链接（2026-12-10 移除费用估算）：
// ①目录价格数据完整性（currency + priceByResolution/pricePerImage/pricePerCall）
// ②牌价数值回归（agtoken 分档 ¥0.02/0.03/0.04、官渠 ¥0.15、nano ¥0.1；APIMart ext 分档 $）
// ③价格行只显示服务商链接，不显示预计费用
// ④APIMart flare/sunburst quality 五档启用 + ext 提交透传 quality（静态断言）
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const catalog = js => {
  const window = {};
  const sandbox = vm.createContext({ window });
  vm.runInContext(fs.readFileSync(path.join(root, "model-catalog.js"), "utf8"), sandbox);
  return window.CANVASFLOW_MODEL_CATALOG;
};

test("目录价格数据：两桶都有 currency；非 Token 计费的模型都带牌价字段且覆盖分辨率档", () => {
  const catalogs = catalog();
  assert.equal(catalogs.apimart.currency, "积分");
  assert.equal(catalogs.agtoken.currency, "¥");
  // Token 计费（无每张牌价）的白名单：apimart gpt-image-2-official / gpt-image-2.5
  const tokenBilled = new Set(["gpt-image-2-official", "gpt-image-2.5", "gemini-nano-banana-3"]);
  for (const [apiType, bucket] of Object.entries(catalogs)) {
    for (const entry of bucket.models) {
      const priced = entry.priceByResolution || Number.isFinite(entry.pricePerImage) || Number.isFinite(entry.pricePerCall);
      if (tokenBilled.has(entry.id)) {
        assert.ok(!priced, `${apiType}/${entry.id} 按 Token 计费，不应有每张牌价`);
        continue;
      }
      assert.ok(priced, `${apiType}/${entry.id} 缺少牌价字段（估算价格会落空）`);
      if (entry.priceByResolution) {
        const keys = Object.keys(entry.priceByResolution);
        for (const resolution of entry.resolutions) {
          assert.ok(keys.includes(resolution), `${apiType}/${entry.id} 分辨率 ${resolution} 无牌价`);
          assert.ok(Number.isFinite(entry.priceByResolution[resolution]) && entry.priceByResolution[resolution] > 0);
        }
      }
    }
  }
});

test("牌价数值回归：agtoken 分档/官渠/nano，APIMart ext 分档", () => {
  const catalogs = catalog();
  const agtoken = Object.fromEntries(catalogs.agtoken.models.map(m => [m.id, m]));
  const apimart = Object.fromEntries(catalogs.apimart.models.map(m => [m.id, m]));
  assert.deepEqual(agtoken["gpt-image-2.5-flare"].priceByResolution, { "1k": 0.02, "2k": 0.03, "4k": 0.04 });
  assert.deepEqual(agtoken["gpt-image-2.5-sunburst"].priceByResolution, { "1k": 0.02, "2k": 0.03, "4k": 0.04 });
  assert.deepEqual(agtoken["gpt-image-2"].priceByResolution, { "1k": 0.02, "2k": 0.03 });
  assert.equal(agtoken["gpt-image-2官渠"].pricePerImage, 0.15);
  assert.equal(agtoken["gpt-image-2.5-sunburst官渠"].pricePerImage, 0.15);
  assert.equal(agtoken["nano-banana-2"].pricePerImage, 0.1);
  assert.equal(agtoken["nano-banana-pro"].pricePerImage, 0.1);
  // flare/sunburst 走 gpt-image-2.5-ext 的 version_resolution 牌价
  assert.deepEqual(apimart["gpt-image-2.5-flare"].priceByResolution, { "1k": 0.010625, "2k": 0.0375, "4k": 0.05 });
  assert.deepEqual(apimart["gpt-image-2.5-sunburst"].priceByResolution, { "1k": 0.010625, "2k": 0.0375, "4k": 0.05 });
  assert.deepEqual(apimart["gpt-image-2"].priceByResolution, { "1k": 0.010625, "2k": 0.01875, "4k": 0.0275 });
  assert.deepEqual(apimart["gemini-3.1-flash-image-preview"].priceByResolution, { "1k": 0.015, "2k": 0.0175, "4k": 0.0225 });
  assert.deepEqual(apimart["gemini-3-pro-image-preview"].priceByResolution, { "1k": 0.0375, "2k": 0.0375, "4k": 0.05 });
  assert.equal(apimart.midjourney.pricePerCall, 0.0563);
});

function loadPricing() {
  const source = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const slice = source.slice(source.indexOf('function imageModelPricingHtml'), source.indexOf('function aiNodeControls'));
  return vm.runInNewContext(`(${slice}\n)`, { escapeHtml: value => String(value), activeApiType: () => 'apimart' });
}

test('价格行只提供服务商链接，不显示任何预计费用', () => {
  const pricing = loadPricing();
  for (const apiType of ['apimart', 'agtoken']) {
    const html = pricing({ id: 'test', pricingUrl: 'https://apimart.ai/pricing', pricePerImage: 1 }, { _count: 4 }, apiType);
    assert.match(html, /<a /);
    assert.doesNotMatch(html, /预计|Estimated|<span>|积分|¥/);
  }
  assert.equal(pricing(null, {}, 'apimart'), '');
});

test("APIMart flare/sunburst 启用 quality 五档，与 agtoken 同款", () => {
  const catalogs = catalog();
  const qualities = ["low", "medium", "high", "xhigh", "max"];
  for (const id of ["gpt-image-2.5-flare", "gpt-image-2.5-sunburst"]) {
    assert.equal(catalogs.apimart.models.find(m => m.id === id).quality, true, `apimart/${id} 应启用 quality`);
    assert.deepEqual(catalogs.apimart.models.find(m => m.id === id).qualities, qualities);
    assert.deepEqual(catalogs.agtoken.models.find(m => m.id === id).qualities, qualities, "agtoken 同款回归");
  }
});

test("接线：ext 提交透传 quality、价格行不再估算、mc/cr 版本成对", () => {
  const app = fs.readFileSync(path.join(root, "app.js"), "utf8").replace(/\r\n/g, "\n");
  assert.ok(app.includes("(extVersion && modelSupportsQuality(node._model))"), "ext 分支应按目录声明透传 quality");
  assert.ok(!app.includes("aiNodePriceEstimateText"), "估算函数及调用应移除");
  assert.ok(!app.includes("预计约"), "不再显示预计金额");
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  assert.match(html, /model-catalog\.js\?v=20261224-banana3ext/);
  assert.match(html, /canvas-runtime\.js\?v=20261224-banana3ext/);
});
