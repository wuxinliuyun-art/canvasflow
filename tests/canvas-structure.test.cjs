const test = require("node:test");
const assert = require("node:assert/strict");
const { verify, parts } = require("../tools/canvas-structure.cjs");

test("业务模块在启动前只声明接口，入口与三端发布清单一致", () => {
  assert.equal(verify(), new Set(parts()).size);
});

const vm = require("node:vm");
const fs = require("node:fs");

test("按页面顺序装配入口，注册节点与启动事件，不访问磁盘项目或网络", () => {
  const ids = new Map(), events = new Set();
  const noop = () => {};
  function element(id = "") {
    return {
      id, style: {setProperty: noop}, dataset: {}, classList: {add: noop, remove: noop, toggle: noop, contains: () => false},
      addEventListener: type => events.add(id + "/" + type), querySelector: () => element(),
      querySelectorAll: () => [], setAttribute: noop, appendChild: noop, getContext: () => ({})
    };
  }
  const document = {
    ...element("document"), hasFocus: () => false, body: element(), documentElement: element(), createElement: () => element(),
    getElementById(id) {
      if (!ids.has(id)) ids.set(id,element(id));
      return ids.get(id);
    }
  };
  // 暂停在首次异步读库，验证同步初始化和事件注册。
  const pending = () => new Promise(noop);
  const ctx = vm.createContext({
    document, console, CanvasFlowRuntime: { desktop: null, apiFetch: pending },
    crypto: { randomUUID: () => "test" }, localStorage: {getItem: () => null},
    ResizeObserver: class {observe() {}}, MutationObserver: class {observe() {}},
    setTimeout: noop, setInterval: noop, requestAnimationFrame: noop, addEventListener: noop
  });
  ctx.window = ctx;
  for (const file of ["model-catalog.js","modules/canvas-edges.js","modules/node-images.js","modules/screenshot.js","modules/ui-language.js",...parts(),"app.js"]) {
    new vm.Script(fs.readFileSync(require.resolve("../"+file),"utf8"),{filename:file}).runInContext(ctx);
  }
  assert.ok(events.has("lightboxPaintCanvas/pointerdown"));
  assert.ok(events.has("minimap/keydown"));
  assert.ok(events.has("viewport/mousedown"));
  const types = vm.runInContext("Object.keys(NODE_TYPES)",ctx);
  const nodes = types.map(type => ctx.buildNodeObject(type, {x:0,y:0}, 240,ctx.nodeHeightForType(type)));
  const image = nodes.find(n => n.type === "ai-image");
  Object.assign(image, {_outputPixels:1600, _resolution:"2k", _size:"16:9"});
  ctx.render = noop;
  ctx.restoreData({ nodes });
  const saved = ctx.cloneData();
  ctx.restoreData(saved);
  const snapshot = ctx.cloneData();
  assert.deepEqual(Array.from(snapshot.nodes,n=>n.type), Array.from(types));
  const restored = ctx.findNode(image.id);
  assert.equal(restored._size, "1:1");
  assert.equal(ctx.queuedGenerationSettings(restored)._outputPixels,1600);
  assert.ok(vm.runInContext("NODE_TYPES['ai-image'].execute && NODE_TYPES['ai-video'].execute",ctx));
});
