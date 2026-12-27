const {test} = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const app = require("./canvas-source.cjs");

function section(start, end) {
  const a = app.indexOf(start), b = app.indexOf(end, a);
  assert.ok(a >= 0 && b > a, start);
  return app.slice(a, b);
}

test("新建和恢复项目共用默认值，旧字段仅在恢复时补齐，项目间隔离", () => {
  const defaults = section("function defaultSettings(", "const state =");
  const fresh = section("const state = {", "let onboardingSeenVersion").match(/settings: (defaultSettings\(\)),/)[1];
  const restore = section("function restoreData(", "function inferNext(").match(/state.settings = (\{ .*? \});/)[1];
  const create = vm.runInNewContext(defaults + "(data => data ? (" + restore + ") : " + fresh + ")");
  const a = create(), b = create({}), c = create({settings:{snap:false, model:"custom"}});
  for (const key of Object.keys(a)) {
    assert.deepEqual(b[key], a[key], key);
    if (a[key] && typeof a[key] === "object") assert.notEqual(a[key], b[key], key);
  }
  assert.equal(a.model, undefined);
  assert.equal(b.model, "gpt-image-2");
  assert.equal(c.model, "custom");
  assert.equal(c.snap, false);
});

test("项目和全局素材使用相同恢复协议，失败时保留原图", async () => {
  const apiFetch = async (url, options) => {
    assert.equal(url, "/api/custom-material");
    assert.equal(options.method, "POST");
    const {name,data} = JSON.parse(options.body);
    assert.equal(data, "AAAA");
    return {json:async () => ({success:name === "custom.png",fileName:"saved.png"})};
  };
  const restore = vm.runInNewContext(section("function postMaterial(", "async function addCustomMaterial(")
    + app.match(/^function stripDataUrl.*$/m)[0] + "\nrestoreMaterialFile", {apiFetch});
  const image = {data:"data:image/png;base64,AAAA"};
  await assert.rejects(restore(image, "template.png"), /恢复失败/);
  assert.ok(image.data);
  await restore(image, "custom.png");
  assert.deepEqual(image, {fileName:"saved.png"});
});

test("自定义站点输入只更新内存，提交时才保存一次且不重建密钥输入框", async () => {
  const state = {settings:{}}, site = {id:"test"}, calls = [];
  const update = vm.runInNewContext(section("function handleModelPickerEvent(", "function chatCollectPickerFresh(") + section("async function updateCustomChatSite(", 'els.chatCustomSiteList.addEventListener("input"')
    + "\nupdateCustomChatSite", {
    state, chatCustomSiteById:id => id === site.id && site,
    desktop:{saveApiKey:async (value,slot) => calls.push([slot,value])},
    pushHistory:() => calls.push("history"),
    renderChatModelToggleList:() => calls.push("list"),
    renderChatSettingsTab:() => calls.push("tab")
  });
  const target = {value:" sample ", closest:selector => selector === ".chat-custom-site" ? {getAttribute:()=>site.id} : null, classList:{contains:c => c === "chat-site-key"}};
  await update({target,type:"input"});
  assert.equal(state.settings.chatCustomKeys.test,"sample");
  assert.deepEqual(calls, []);
  await update({target,type:"change"});
  assert.deepEqual(calls, [["chatcustom:test","sample"], "history", "list"]);
});

test("批量拖图每行最多四张，保持顺序、原图引用与工作流元数据", async () => {
  const nodes = [];
  const add = vm.runInNewContext(section("async function addDroppedImages(", 'els.viewport.addEventListener("drop"')
    + "\naddDroppedImages", {
    IMAGE_NODE_VERTICAL_STEP:260,
    addNode(type,x,y,commit) {
      const node = {id:nodes.length,type,x,y,commit};
      nodes.push(node);
      return node;
    },
    externalizeImageField: async node => {node.image = "thumb";},
    syncImageNodeWorkflowMeta: (node,src) => {node.original = src;}
  });
  const input = Array.from({length:5}, (_,i) => ({image:String(i),fileName:i+".png",mime:"image/png"}));
  assert.deepEqual([...await add([], {})], []);
  assert.deepEqual([...await add(input, {x:10,y:20})], [0,1,2,3,4]);
  assert.deepEqual(nodes.map(n => [n.x,n.y]), [[10,20],[290,20],[570,20],[850,20],[10,280]]);
  assert.deepEqual(nodes.map(n => n.original), input.map(n => n.image));
});

test("本地、桌面和备份保存跳过历史及密钥，保留原项目内存", () => {
  const settings = { apiKey:"test", agtokenApiKey:"test", chatCustomKeys:{custom:"test"}, snap:true };
  const history = [{toJSON() { throw Error("历史不应参与序列化"); }}];
  const page = { id:"p", data:{settings}, _history:history, _future:history };
  const context = { state:{pages:[page],groups:[],activePageId:"p",nextPageNum:2}, globalLibrary:{},
    uiLanguage:"zh", onboardingSeenVersion:1, saveCurrentPage(){} };
  const api = vm.runInNewContext(section("function projectSnapshot(", "function persistPages(") +
    section("function desktopStateSnapshot(", "async function writeAutoBackup(") +
    "({sessionSnapshot,desktopStateSnapshot,autoBackupContent})", context);
  for (const snapshot of [api.sessionSnapshot(), api.desktopStateSnapshot(), JSON.parse(api.autoBackupContent())]) {
    assert.deepEqual(JSON.parse(JSON.stringify(snapshot.pages)), [{id:"p",data:{settings:{apiKey:"",agtokenApiKey:"",snap:true}}}]);
  }
  assert.equal(settings.apiKey, "test");
  assert.equal(settings.chatCustomKeys.custom, "test");
  assert.equal(page._history, history);
});
