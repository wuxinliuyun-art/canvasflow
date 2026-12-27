const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const source = require("./canvas-source.cjs");

function load(start, end, globals = {}) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from);
  assert.ok(from >= 0 && to > from);
  vm.runInNewContext(source.slice(from, to), globals);
  return globals;
}

test("变量忽略大小写，模板保留大小写，重命名排除自身", () => {
  const { uniqueTemplateName: name } = load("function uniqueTemplateName(", "function editTemplate(");
  const items = [{ id: "a", name: "A" }, { id: "b", name: "a (2)" }];
  const library = { variableDefinitions: items, multiNodeTemplates: items };
  assert.equal(name("variable", "a", library), "a (3)");
  assert.equal(name("multi", "a", library), "a");
  assert.equal(name("multi", "A", library), "A (2)");
  assert.equal(name("multi", "A", library, "a"), "A");
});

test("旧项目合并按 ID 去重，保留同名不同 ID 的多节点模板", () => {
  const globalLibrary = { textTemplates: [], imageMaterials: [], multiNodeTemplates: [{ id: "a", name: "A" }] };
  const ctx = load("function uniqueTemplateName(", "function editTemplate(", { globalLibrary });
  load("function mergeLibraryTemplates(", "function migrateLegacyMaterials(", ctx);
  const imported = { ...globalLibrary, multiNodeTemplates: [{ id: "a", name: "A" }, { id: "b", name: "A" }] };
  assert.equal(ctx.mergeLibraryTemplates(imported), 1);
  assert.equal(globalLibrary.multiNodeTemplates[1].name, "A (2)");
});

test("查询临时状态和断网可重试，鉴权失败立即终止", async () => {
  let status;
  const ctx = load("async function queryGenerationTask(", "async function pollTask(", {
    console: { warn() {} },
    apiFetch: async route => {
      assert.equal(route, "/task/a%2Fb");
      if (!status) throw Error("offline");
      return { status, ok: status === 200, json: async () => "ok" };
    },
  });
  const query = () => ctx.queryGenerationTask("/task/", "a/b", () => "", 0, "任务", "查询失败");
  for (status of [429, 500, 502, 503, 504, 0]) assert.ok((await query()).retry);
  status = 401;
  await assert.rejects(query, { retryable: false, message: "查询失败（HTTP 401）" });
  status = 200;
  assert.equal((await query()).data, "ok");
});

test("分组索引保留空组和项目顺序，失效分组归入未分组", () => {
  const state = {
    groups: [{ id: "a", name: "A" }, { id: "a", name: "重复" }, { id: "b", name: "B" }],
    pages: [{ id: 1, groupId: "a" }, { id: 2, groupId: "missing" }, { id: 3, groupId: "a" }, { id: 4 }],
  };
  const ctx = load("const UNGROUPED_GROUP_ID =", "function projectPanelIconBtn(", { state });
  ctx.normalizeGroups();
  const groups = [...state.groups, {id: "__ungrouped__"}];
  const index = ctx.indexProjectPages(groups, state.pages);
  assert.deepEqual(groups.map(g => Array.from(index.get(g.id), page => page.id)), [[1, 3], [], [2, 4]]);
});

test("对话解包标准及嵌套回复，保留上游 404 原因和空回复提示", async () => {
  const ctx = {};
  vm.runInNewContext(require("./canvas-fixtures.cjs").functions("readChatCompletion", "chatContentToText"), ctx);
  const read = (body, status = 200) => ctx.readChatCompletion({
    ok: status === 200, status, json: async () => body,
  }, { apiType: "custom" });
  const response = {choices: [{ message: { content: "回复" } }]};
  assert.equal(await read(response), "回复");
  assert.equal(await read({data: response}), "回复");
  await assert.rejects(read({error: {message: "模型未找到"}}, 404), /模型未找到/);
  await assert.rejects(read({choices: []}), /上游未返回文字内容/);
});
