const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = require("./canvas-source.cjs");

function setup(settings) {
  const ctx = vm.createContext({ window: {}, state: { settings }, console, pushHistory() {}, render() {} });
  for (const file of ["model-catalog.js", "modules/ai/models.js"]) {
    vm.runInContext(fs.readFileSync(require.resolve("../" + file), "utf8"), ctx);
  }
  for (const name of ["escapeHtml", "selectOptions", "groupedModelOptions", "normalizeAiNodeSettings",
    "imageModelOptions", "changeImageNode", "queuedGenerationSettings", "videoNodeControls", "videoCapabilitySummary"]) {
    const start = source.indexOf("function " + name + "(");
    assert.ok(start >= 0, name);
    vm.runInContext(source.slice(start, source.indexOf("\n}", start) + 2), ctx);
  }
  vm.runInContext(source.slice(source.indexOf("function videoCatalog("), source.indexOf("function videoUpstreamSummary(")), ctx);
  return ctx;
}

test("绘图同名模型按站点分隔，排队后保留提交站点", () => {
  const settings = { apiType: "apimart", imageMultiSite: true, addedImageModels: { agtoken: ["demo"], apimart: ["demo"] } };
  const ctx = setup(settings);
  const node = {type: "ai-image", _model: "demo"};
  ctx.normalizeAiNodeSettings(node);
  const options = ctx.imageModelOptions(node._model, node._imageSite);
  assert.match(options, /apimart:demo" selected/);
  assert.match(options, /<\/optgroup><hr><optgroup label="AGToken">/);
  ctx.changeImageNode(node, "ai-model", {target:{value:"agtoken:demo"}});
  const queued = ctx.queuedGenerationSettings(node);
  settings.imageMultiSite = false;
  ctx.normalizeAiNodeSettings(node);
  assert.equal(node._imageSite, undefined);
  assert.equal(queued._apiType, "agtoken");
  assert.equal(queued._model, "demo");
  assert.doesNotMatch(ctx.imageModelOptions(node._model), /<hr>/);
});

test("对话两站同名模型和自定义站点独立分组，切回单站只保留当前站点", () => {
  const settings = { apiKey: "a", agtokenApiKey: "b", chatSite: "agtoken", chatMultiSite: true,
    chatSiteModels: { agtoken: ["demo"], apimart: ["demo"] },
    chatCustomSites: [{ id:"local", name:"A & B", baseUrl:"http://localhost/v1", modelNames:["demo"] }] };
  const ctx = setup(settings);
  const models = ctx.chatCatalogModels();
  assert.equal(models.length, 3);
  const html = ctx.groupedModelOptions(models, models[1].id);
  assert.equal(html.match(/<hr>/g).length, 2);
  assert.match(html, /A &amp; B/);
  for (const m of models) {
    const entry = ctx.chatModelEntry(m.id);
    assert.equal(entry.apiType, m.apiType);
    assert.equal(entry.model || entry.id, "demo");
  }
  settings.chatMultiSite = false;
  assert.deepEqual(Array.from(ctx.chatCatalogModels(), m => m.apiType), ["agtoken"]);
});

test("视频多站点保留跨站选择和隐藏项，设置默认值仍按当前站点", () => {
  const ctx = setup({videoSite:"agtoken",videoMultiSite:true,hiddenVideoModels:["MiniMax-H3-Max"]});
  const node = {type:"ai-video", _model:"MiniMax-H3"};
  const html = ctx.videoNodeControls(node);
  assert.match(html, /<hr>/);
  assert.doesNotMatch(html, /MiniMax-H3-Max/);
  assert.equal(node._model, "MiniMax-H3");
  assert.equal(ctx.videoCatalogEntry(ctx.videoNodeDefaults()._model).apiType, "agtoken");
  ctx.state.settings.videoMultiSite = false;
  assert.doesNotMatch(ctx.videoNodeControls(node), /MiniMax-H3|<hr>/);
});
