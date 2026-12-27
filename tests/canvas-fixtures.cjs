const vm = require("node:vm");
const assert = require("node:assert/strict");

// 用 ID 代替实际 DOM 元素，直接验证绑定结果，不限制源码写法。
exports.bindings = source => {
  const start = source.indexOf("function elements(");
  const end = source.indexOf("let composerImage =", start);
  assert.ok(start >= 0 && end > start);
  return vm.runInNewContext(source.slice(start, end) + "\nels", { $: id => id });
};

exports.loadEdges = context => vm.runInNewContext(
  require("node:fs").readFileSync(require.resolve("../modules/canvas-edges.js"), "utf8"), context);

exports.functions = (...names) => names.map(name => {
  const source = require("./canvas-source.cjs");
  const start = source.search(new RegExp("^(?:async )?function "+name+"[(]", "m"));
  const end = source.indexOf("\n}", start);
  assert.ok(start>=0 && end>start, name);
  return source.slice(start,end+2);
}).join("\n");
exports.loadCommands = context => vm.runInNewContext(exports.functions("selectedNodes","pageById","updateSetting","commitCanvasEdit"), context);

exports.nodeTypes = (overrides = {}) => {
  const ctx = vm.createContext({});
  const parts = require("../tools/canvas-structure.cjs").parts();
  for (const file of parts.filter(f=>f.startsWith("modules/nodes/"))) {
    vm.runInContext(require("node:fs").readFileSync(require.resolve("../"+file), "utf8"), ctx);
  }
  Object.assign(ctx,overrides);
  return vm.runInContext("NODE_TYPES",ctx);
};

exports.loadProviders = context => vm.runInNewContext(exports.functions("aiProvider", "submitApimartGeneration", "submitAgtokenGeneration", "agtokenVideoPayload", "apimartVideoPayload"), context);
