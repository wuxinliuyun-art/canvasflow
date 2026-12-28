// AI绘图设置「模型管理」卡（2026-11-19，镜像 AI对话页签同款设计）
// 覆盖：imageModelToggles 勾选覆盖语义、catalogModels 勾选视图过滤、activeCatalog 不过滤
//（官渠固定路由/兜底安全）、normalize 对 hidden/取消勾选模型不回退、静态接线、目录条目。
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const app = require("./canvas-source.cjs");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const server = fs.readFileSync(path.join(root, "server.js"), "utf8");
const catalogSource = fs.readFileSync(path.join(root, "model-catalog.js"), "utf8");

// app.js 为 CRLF 行尾；顶层函数体以行首 "}" 结束。多声明切片直接 runInContext，不要括号包裹
// （多个顶层声明不是合法表达式；切片尾行注释会吞掉右括号）。
function sliceFn(name) {
  const marker = `function ${name}(`;
  const start = app.indexOf(marker);
  assert.ok(start >= 0, `app.js 缺少 ${name}`);
  const end = app.indexOf("\n}", start);
  assert.ok(end > start, `切片结尾未找到: ${name}`);
  return app.slice(start, end + 2);
}

const SLICES = [
  sliceFn("activeApiType"),
  sliceFn("imageModelEnabled"),
  sliceFn("validImageModelId"),
  sliceFn("activeCatalog"),
  sliceFn("modelCatalogEntry"),
  sliceFn("catalogModels"),
  sliceFn("normalizeAiNodeSettings"),
];

function makeContext(settings, catalog) {
  const ctx = { window: {}, console, state: { settings } };
  if (catalog) ctx.window.CANVASFLOW_MODEL_CATALOG = catalog;
  vm.createContext(ctx);
  require("./canvas-fixtures.cjs").loadProviders(ctx);
  for (const slice of SLICES) vm.runInContext(slice, ctx);
  return ctx;
}

const STUB_CATALOG = {
  agtoken: { defaultModel: "m-base", models: [
    { id: "m-base", label: "Base", quality: false, qualities: [], resolutions: ["1k"], sizes: ["1:1"] },
    { id: "m-hidden", label: "Hidden", hidden: true, quality: false, qualities: [], resolutions: ["1k"], sizes: ["1:1"] },
  ] },
  apimart: { defaultModel: "p-base", models: [{ id: "p-base", label: "P", quality: false, qualities: [], resolutions: ["1k"], sizes: ["1:1"] }] },
};

test("imageModelEnabled：缺省 = !hidden；勾选覆盖优先；站点作用域互不串", () => {
  const ctx = makeContext(
    { apiType: "agtoken", imageModelToggles: { agtoken: { "m-base": false, "m-hidden": true } } },
    STUB_CATALOG,
  );
  const enabled = vm.runInContext("imageModelEnabled", ctx);
  assert.strictEqual(enabled("agtoken", { id: "m-base", hidden: false }), false, "显式 false 覆盖缺省开");
  assert.strictEqual(enabled("agtoken", { id: "m-hidden", hidden: true }), true, "显式 true 覆盖缺省关");
  assert.strictEqual(enabled("agtoken", { id: "m-other", hidden: false }), true, "缺省 = 非 hidden 开");
  assert.strictEqual(enabled("agtoken", { id: "m-other2", hidden: true }), false, "缺省 = hidden 关");
  assert.strictEqual(enabled("apimart", { id: "m-base", hidden: false }), true, "apimart 无覆盖 → 缺省开（不串 agtoken 的取消勾选）");
});

test("catalogModels 只出勾选启用视图；activeCatalog 不过滤（官渠路由/兜底安全）", () => {
  const ctx = makeContext(
    { apiType: "agtoken", imageModelToggles: { agtoken: { "m-base": false, "m-hidden": true } } },
    STUB_CATALOG,
  );
  assert.strictEqual(JSON.stringify(vm.runInContext("catalogModels", ctx)().map(m => m.id)), JSON.stringify(["m-hidden"]));
  // modelCatalogEntry 对被取消勾选的模型仍然认可（normalize 不回退、渠道兜底目标可达）
  assert.ok(vm.runInContext("modelCatalogEntry", ctx)("m-base"), "取消勾选的模型目录条目必须仍可查到");
  const entry = vm.runInContext("modelCatalogEntry", ctx)("m-hidden");
  assert.ok(entry && entry.hidden === true);
});

test("normalizeAiNodeSettings：hidden/被取消勾选的模型不回退（官渠固定路由与兜底依赖此语义）", () => {
  const ctx = makeContext(
    { apiType: "agtoken", imageModelToggles: { agtoken: { "m-base": false, "m-hidden": true } } },
    STUB_CATALOG,
  );
  const normalize = vm.runInContext("normalizeAiNodeSettings", ctx);
  const keptHidden = normalize({ type: "ai-image", _model: "m-hidden", _resolution: "1k", _size: "1:1", _count: 1 });
  assert.strictEqual(keptHidden._model, "m-hidden", "勾选启用的 hidden 模型不回退");
  const keptDisabled = normalize({ type: "ai-image", _model: "m-base", _resolution: "1k", _size: "1:1", _count: 1 });
  assert.strictEqual(keptDisabled._model, "m-base", "被取消勾选的既有节点模型不回退（仅下拉不再提供）");
  const unknown = normalize({ type: "ai-image", _model: "m-nope", _resolution: "1k", _size: "1:1", _count: 1 });
  assert.strictEqual(unknown._model, "m-base", "目录里彻底不存在的模型仍回退默认");
});

test("静态接线：模型管理卡 DOM、事件、默认值键齐全；站点模型拉取入口齐全", () => {
  assert.match(html, /id="imageModelCardToggle"/);
  assert.match(html, /id="imageModelCardBody"/);
  assert.match(html, /id="imageModelManageList"/);
  assert.match(html, />模型管理</);
  const els = require("./canvas-fixtures.cjs").bindings(app);
  assert.equal(els.imageModelCardToggle, "imageModelCardToggle");
  assert.equal(els.imageModelManageList, "imageModelManageList");
  assert.match(app, /if \(name === "ai"\) renderImageModelManageList\(\);/);
  const applySlice = sliceFn("applyApiTypeSettingsUi");
  assert.ok(applySlice.includes("populateDefaultModelOptions();") && applySlice.includes("renderImageModelManageList();"));
  for (const attr of ["data-image-model", "data-image-model-disable-all", "data-image-model-reset"]) {
    assert.ok(app.includes(attr), `app.js 缺少 ${attr}`);
  }
  assert.ok(app.includes('imageModelCardToggle.addEventListener'), "缺模型管理卡折叠头接线");
  assert.equal((app.match(/imageModelToggles: \{\}/g) || []).length, 1, "模型开关共用默认值");
  assert.ok(app.includes("data-image-fetch") && app.includes("data-image-remove"));
  assert.ok(!app.includes("api/pricing"), "模型拉取使用已有代理，不直连 pricing");
  assert.ok(!app.includes("imageSiteModels"), "旧添加机制 settings 键不应残留");
  assert.ok(!html.includes("imageModelToggleList"), "旧可用模型卡容器不应残留");
});

test("新键为非密钥：persistPages 与 server.js 剥离清单均不含 imageModelToggles", () => {
  const persistSlice = sliceFn("persistPages");
  assert.ok(!persistSlice.includes("imageModelToggles"), "imageModelToggles 是非密钥，不得进剥离/清空清单");
  assert.ok(!server.includes("imageModelToggles"), "server.js 不得剥离非密钥设置键 imageModelToggles");
  assert.match(app, /settings\.apiKey = "";/); // 既有剥离逻辑保持不变
});

test("model-catalog：官渠系全部 hidden；2.5 标准型与 flare 官渠已删；2.6 系勾选启用；gpt-image-2官渠仍是兜底条目", () => {
  const ctx = { window: {} };
  vm.createContext(ctx);
  require("./canvas-fixtures.cjs").loadProviders(ctx);
  vm.runInContext(catalogSource, ctx);
  const agtoken = ctx.window.CANVASFLOW_MODEL_CATALOG.agtoken.models;
  const byId = Object.fromEntries(agtoken.map(m => [m.id, m]));
  assert.ok(!byId["gpt-image-2.5-flare官渠"], "flare 官渠不进目录：flare 是快速看效果的便宜档，勿用官渠满血贵渠道（2026-11-19 拍板）");
  assert.ok(!byId["gpt-image-2.5"], "gpt-image-2.5 标准型已删（与 Flare/Sunburst 重复），旧存档引用走 normalize 回退");
  for (const id of ["gpt-image-2官渠", "gpt-image-2.5-sunburst官渠", "gpt-image-2.6-flare", "gpt-image-2.6-sunburst"]) {
    assert.ok(byId[id], `agtoken 目录缺少 ${id}`);
    assert.strictEqual(byId[id].hidden, true, `${id} 应为 hidden（模型管理勾选启用）`);
  }
  assert.ok(byId["gpt-image-2官渠"].note, "官渠条目应带计费说明 note");
  assert.strictEqual(byId["gpt-image-2.6-flare"].quality, true);
  assert.strictEqual(JSON.stringify(byId["gpt-image-2.6-flare"].qualities), JSON.stringify(["low", "medium", "high", "xhigh", "max"]));
  assert.strictEqual(byId["gpt-image-2.5-sunburst官渠"].quality, false);
  // 普通渠道不受影响：gpt-image-2 / flare / sunburst / nano-banana 仍默认进下拉
  for (const id of ["gpt-image-2", "gpt-image-2.5-flare", "gpt-image-2.5-sunburst", "nano-banana-2"]) {
    assert.strictEqual(byId[id].hidden, undefined, `${id} 应保持可见`);
  }
});

test("默认模型回退走勾选视图：catalogModels 为空时兜底目录 defaultModel", () => {
  const ctx = makeContext({ apiType: "agtoken", imageModelToggles: { agtoken: { "m-base": false } } }, STUB_CATALOG);
  assert.strictEqual(vm.runInContext("catalogModels", ctx)().length, 0, "唯一可见模型被取消勾选后勾选视图为空");
  const fallback = vm.runInContext("catalogModels", ctx)()[0]?.id || vm.runInContext("activeCatalog", ctx)("agtoken").defaultModel;
  assert.strictEqual(fallback, "m-base", "全不选时默认模型兜底到目录 defaultModel");
});


function makeImagePickerContext() {
  const ctx = makeContext({ apiType:"apimart", apiKey:"test-a", agtokenApiKey:"test-b" });
  vm.runInContext(catalogSource, ctx);
  for (const name of ["activeApiKey", "imageModelToggleStore", "imageModelCandidates", "imagePickerFor", "addImageModels", "image25ExtVersion", "isImage25StandardModel", "agtokenSubmitModelId"]) {
    vm.runInContext(sliceFn(name), ctx);
  }
  for (const name of ["requestSiteModelList", "fetchImageModels", "submitGeneration", "submitAgtokenGeneration"]) {
    vm.runInContext("async " + sliceFn(name), ctx);
  }
  vm.runInContext("const imagePickerSessions = new WeakMap(); let agtokenSyncSeq = 0; const agtokenSyncResults = new Map();", ctx);
  ctx.renderImageModelManageList = () => {};
  ctx.toast = message => { ctx.notice = message; };
  return ctx;
}

test("站点候选使用对应代理及密钥，兼容嵌套结果、按类型和名称筛选并去重", async () => {
  const ctx = makeImagePickerContext();
  const requests = [];
  ctx.apiFetch = async (route, init) => {
    requests.push([route, init.headers["X-CanvasFlow-Api-Key"]]);
    const rows = ["flux-test","flux-test",{id:"example",output_modalities:["image"]},{id:"image-to-video",type:"video"},"text-only","<img>","__proto__"];
    return {ok:true,json:async()=>route === "/api/models" ? {data:{data:rows}} : {data:rows}};
  };
  for (const site of ["apimart","agtoken"]) {
    ctx.state.settings.apiType = site;
    await ctx.fetchImageModels(site);
    const session = ctx.imagePickerFor(site);
    assert.deepStrictEqual([...session.ids], ["flux-test","example","image-to-video","text-only"]);
    assert.deepStrictEqual([...session.likely], ["flux-test","example"]);
    assert.ok(session.open && !session.loading);
  }
  assert.deepStrictEqual(requests, [["/api/models","test-a"], ["/api/agtoken/models","test-b"]]);
  assert.ok(!JSON.stringify(ctx.state.settings).includes("flux-test"));
});

test("添加启用已隐藏模型，保留专用参数，新增 ID 随设置保存并按站点隔离", () => {
  const ctx = makeImagePickerContext();
  const known = ctx.activeCatalog().models[0];
  ctx.imageModelToggleStore("apimart")[known.id] = false;
  assert.equal(ctx.addImageModels("apimart",[known.id,"my-image","my-image","<bad>"]),2);
  assert.equal(ctx.addImageModels("apimart",[known.id,"my-image"]),0);
  assert.deepStrictEqual([...ctx.state.settings.addedImageModels.apimart],["my-image"]);
  ctx.state.settings = JSON.parse(JSON.stringify(ctx.state.settings));
  assert.ok(ctx.catalogModels().some(m=>m.id===known.id && !m.userAdded));
  assert.equal(ctx.modelCatalogEntry("my-image","agtoken"),null);
  assert.ok(ctx.catalogModels().some(m=>m.id==="my-image"));
  ctx.imageModelToggleStore("apimart")["my-image"] = false;
  assert.ok(!ctx.catalogModels().some(m=>m.id==="my-image"));
  assert.ok(ctx.modelCatalogEntry("my-image").userAdded);
});

test("站点列表请求出错保留上次结果，换站后丢弃迟到响应",async () => {
  const ctx = makeImagePickerContext();
  const session = ctx.imagePickerFor("apimart");
  session.ids = ["before"];
  ctx.apiFetch = async () => ({ok:false,status:401,json:async()=>({error:{message:"invalid key"}})});
  await ctx.fetchImageModels("apimart");
  assert.match(ctx.notice,/invalid key/);
  ctx.apiFetch = async () => ({ok:true,json:async()=>({data:["late"]})});
  const pending = ctx.fetchImageModels("apimart");
  ctx.state.settings.apiType = "agtoken";
  await pending;
  assert.deepStrictEqual(session.ids,["before"]);
  assert.equal(session.loading,false);
  assert.equal(ctx.imagePickerFor("agtoken").ids.length,0);
});

test("两站目录外模型提交保持 ID 并省略未确认的尺寸字段",async () => {
  const ctx = makeImagePickerContext();
  ctx.desktop = true;
  ctx.parseAgtokenImageResponse = resp=>resp.json();
  for (const site of ["apimart","agtoken"]) {
    ctx.state.settings.apiType = site;
    ctx.addImageModels(site,["new-image"]);
    let request;
    ctx.apiFetch = async (route,init) => {
      request = {route,body:JSON.parse(init.body)};
      return {ok:true,json:async()=>({data:[{task_id:"task_mock",url:"mock"}]})};
    };
    await ctx.submitGeneration("example",[],{type:"ai-image",_model:"new-image"});
    assert.equal(request.route,site==="apimart"?"/api/generate":"/api/agtoken/generate");
    assert.equal(request.body.model,"new-image");
    for (const key of ["size","resolution","quality","aspect_ratio"]) assert.ok(!(key in request.body),key);
  }
});

test("自定义站点拉取模型只用本站密钥和独立代理，保留数字 ID", async () => {
  const ctx = makeImagePickerContext();
  ctx.chatCustomSiteKey = id => "test-" + id;
  let request;
  ctx.apiFetch = async (route, init) => {
    request = [route, init.method, JSON.parse(init.body)];
    return {ok:true, json:async () => ({data:[{id:123}, "demo"]})};
  };
  const models = await ctx.requestSiteModelList({id:"custom",baseUrl:" https://example.invalid/v1 "});
  assert.deepEqual(request, ["/api/chat-custom/models","POST",{baseUrl:"https://example.invalid/v1",siteId:"custom",_apiKey:"test-custom"}]);
  assert.deepEqual(Array.from(models, m => m.id), ["123","demo"]);
});

test("所有站点内置和手动添加的绘图模型均可选择 1.6K，按 2K 方图提交并保留重下载规格", async () => {
  const ctx = makeImagePickerContext();
  for (const name of ["selectOptions", "imageModelOptions", "aiNodeControls", "changeImageNode", "queuedGenerationSettings", "recordNodePendingResults"]) vm.runInContext(sliceFn(name),ctx);
  Object.assign(ctx,{desktop:true, render(){}, pushHistory(){}, imageModelPricingHtml:()=>"", banana3Controls:()=>"", parseAgtokenImageResponse:resp=>resp.json()});
  for (const site of ["apimart","agtoken"]) {
    ctx.state.settings.apiType = site;
    ctx.addImageModels(site,["my-image"]);
    for (const entry of ctx.activeCatalog(site).models) {
      const node = {type:"ai-image",_model:entry.id,_resolution:entry.resolutions[0],_size:entry.sizes.at(-1)};
      const pick = value => ctx.changeImageNode(node, "ai-resolution", {target:{value}});
      assert.match(ctx.aiNodeControls(node), /value="1.6k"[^>]*>1.6K</);
      pick("1.6k");
      assert.match(ctx.aiNodeControls(node), /data-role="ai-size" disabled/);
      const snapshot = ctx.queuedGenerationSettings(node);
      pick(entry.resolutions[0]);
      assert.equal(node._outputPixels, undefined);
      assert.equal(snapshot._outputPixels,1600);
      assert.equal(snapshot._resolution,"2k");
      assert.equal(snapshot._size,"1:1");
      ctx.recordNodePendingResults(node,{generationSettings:snapshot},["retry"]);
      assert.equal(node._pendingResults.items[0].outputPixels,1600);
      if (!entry.userAdded && entry.id !== "midjourney") continue;
      let body;
      ctx.apiFetch = async (route,init) => {
        body = JSON.parse(init.body);
        return {ok:true,json:async()=>({data:[{task_id:"mock",url:"mock"}]})};
      };
      await ctx.submitGeneration("test",[],snapshot);
      assert.equal(site === "agtoken" ? body.size : body.resolution,"2k");
      assert.equal(site === "agtoken" ? body.aspect_ratio : body.size,"1:1");
      assert.ok(!("_outputPixels" in body));
    }
  }
});

test("两个渠道移除 Banana Pro，Banana 3 默认关闭且可重新启用，EXT 默认开启", () => {
  const retired = ["gemini-3-pro-image-preview", "gemini-3-pro-image-preview-official", "nano-banana-pro"];
  const settings = { apiType: "apimart", addedImageModels: { apimart: retired, agtoken: retired } };
  const ctx = makeContext(settings);
  vm.runInContext(catalogSource, ctx);
  for (const site of ["apimart", "agtoken"]) {
    assert.ok(ctx.activeCatalog(site).models.every(model => !retired.includes(model.id)));
  }
  const id = "gemini-nano-banana-3";
  const enabled = model => ctx.catalogModels().some(entry => entry.id === model);
  assert.ok(ctx.modelCatalogEntry(id));
  assert.equal(enabled(id), false);
  assert.equal(enabled(id + "-ext"), true);
  settings.imageModelToggles = { apimart: { [id]: true } };
  assert.equal(enabled(id), true);
});
