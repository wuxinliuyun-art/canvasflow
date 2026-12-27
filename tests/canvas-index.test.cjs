"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {spawnSync} = require("node:child_process");
const {features, locations} = require("../tools/check-canvas.cjs");

test("功能索引中的源码与测试入口必须可定位", () => {
  const files = fs.readdirSync(__dirname).filter(f => f.endsWith(".test.cjs"));
  const lines = locations();
  const rows = features();
  assert.ok(rows.length > 0);
  for (const row of rows) {
    for (const name of row.source) {
      if (/[./]/.test(name)) assert.ok(fs.existsSync(path.resolve(__dirname, "..", name)), name);
      else assert.ok(lines.has(name), row.label + " 缺少源码声明 " + name);
    }
    for (const term of row.terms) {
      assert.ok(term && files.some(file => file.includes(term)), row.label + " 未匹配测试 " + term);
    }
  }
});

test("同一张表支持中文、函数名、测试名和多行匹配", () => {
  assert.deepEqual(features("变量库"), features("changeVariableScope"));
  assert.deepEqual(features("新手引导"), features("onboarding-highlight"));
  assert.deepEqual(features("AI 绘图模型"), features("fetchImageModels"));
  assert.ok(features("server.js").length > 1);
  assert.throws(() => features("   "), /请指定/);
  assert.throws(() => features("不存在的功能"), /未找到/);
});

test("查询只返回定位信息，不能混用同步参数", () => {
  const run = (...args) => spawnSync(process.execPath, [require.resolve("../tools/check-canvas.cjs"), ...args],
    {cwd:__dirname, encoding:"utf8", windowsHide:true});
  const found = run("--find", "变量库");
  assert.equal(found.status, 0, found.stderr);
  assert.match(found.stdout, /modules\/features\/variables\.js:\d+ changeVariableScope/);
  assert.match(found.stdout, /测试 text-node/);
  assert.doesNotMatch(found.stdout, /前端版本|已同步/);
  assert.match(run("--find", "变量库", "--sync").stderr, /用法/);
  assert.match(run("--feature", "--sync").stderr, /用法/);
  assert.match(run("--feature", "不存在的功能").stderr, /未找到/);
});
