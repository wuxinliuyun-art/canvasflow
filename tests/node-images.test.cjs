const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const app = require("./canvas-source.cjs");
const images = fs.readFileSync(require.resolve("../modules/node-images.js"), "utf8");
const section = (a,b) => app.slice(app.indexOf(a),app.indexOf(b,app.indexOf(a)));
function setup(ctx) {
  vm.runInNewContext(images + section("function allChatAttachments(", "function saveActiveChatSession(")
    + section("async function migrateNodeAssets(", "function scheduleDesktopAssetMigration("),ctx);
  return ctx;
}

test("便携保存覆盖嵌套节点、组图、会话和批量结果，附件只读一次", async () => {
  const attachment = {assetId:"chat"};
  const node = {imageAssetId:"source",generatedAssetId:"result",images:[{assetId:"group"}],
    chatAttachments:[attachment],chatSessions:[{attachments:[attachment]}],batchTasks:[{resultAssetId:"batch"}],
    items:[{imageAssetId:"child"}],subgraph:{nodes:[{imageAssetId:"deep"}]}};
  const seen = [];
  await setup({}).materializeNodeAssetsForPortableSave([node], async ref => {seen.push(ref.assetId);return ref.assetId;});
  assert.deepEqual(seen, ["source","result","group","chat","batch","child","deep"]);
  assert.doesNotMatch(JSON.stringify(node), /assetId/i);
  assert.equal(node.batchTasks[0].result,"batch");
});

test("主图迁移失败保留原错误分类，继续处理组图和子节点", async () => {
  const order = [];
  const c = setup({nextPaint:()=>order.push("paint"),externalizeImageField:async (holder,field) => {
    order.push(holder.id+"."+field);
    if(holder.id==="parent")throw Error("offline");
    return true;
  }});
  const result = await c.migrateNodeAssets([{id:"parent",images:[{id:"group"}],items:[{id:"child"}]}]);
  assert.equal(result.changed,true);
  assert.deepEqual({...result.failures[0]},{nodeId:"parent",field:"image",message:"offline"});
  assert.deepEqual(order,["parent.image","group.image","child.image","child.generatedImage","paint","paint"]);
});

test("旧项目仅解析本地文件名，保留远端链接和批量结果", async () => {
  const node = {image:"a b.png",generatedImage:"https://example.org",images:[{image:"missing"}],batchTasks:[{result:"untouched"}]};
  const c = setup({fetch:async url=>({ok:!url.endsWith("missing"),blob:()=>url}),fileToDataUrl:url=>url});
  await c.resolveImageRefs([node]);
  assert.equal(node.image,"/download/images/a%20b.png");
  assert.equal(node.generatedImage,"https://example.org");
  assert.equal(node.images[0].image,null);
  assert.equal(node.batchTasks[0].result,"untouched");
});
