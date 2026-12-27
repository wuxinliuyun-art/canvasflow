"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {frontendVersions} = require("../tools/check-canvas.cjs");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const tags = ['<script src="app.js"></script>', '<link rel="stylesheet" href="styles.css">',
  '<script src="model-catalog.js"></script>', '<script src="canvas-runtime.js"></script>',
  '<script src="modules/example.js"></script>'].join("\n");
const contents = file => "line1\n" + file;
const initial = frontendVersions(tags, contents, new Date(2025, 0, 1)).output;

test("入口引用与实际文件内容一致，缺失或过期时给出同步命令", () => {
  const {changed} = frontendVersions(html);
  assert.deepEqual(changed, [], "需同步 " + changed.join(", ") + "。执行 node tools/check-canvas.cjs --sync");
  assert.match(html, /app\.js\?v=\d{8}-[a-f0-9]{12}"/);
  assert.match(html, /styles\.css\?v=\d{8}-[a-f0-9]{12}"/);
});

test("跨日、换行符变化和重复同步均不造成版本漂移", () => {
  const {output, changed} = frontendVersions(initial, file => contents(file).replaceAll("\n", "\r\n"), new Date(2025, 0, 3));
  assert.equal(output, initial);
  assert.deepEqual(changed, []);
  assert.equal(initial.replace(/\?v=\d{8}-[a-f0-9]{12}/g, ""), tags);
});

test("主程序、样式及独立模块改动只影响本文件", () => {
  for (const target of ["app.js","styles.css","modules/example.js"]) {
    const load = file => contents(file) + (file === target ? " changed" : "");
    const {changed, output} = frontendVersions(initial, load);
    assert.deepEqual(changed, [target]);
    assert.deepEqual(frontendVersions(output, load).changed, []);
  }
});

test("模型目录和运行时任一变化均同步两个标签", () => {
  const pair = ["model-catalog.js","canvas-runtime.js"];
  for (const target of pair) {
    const {changed, output} = frontendVersions(initial, file => contents(file) + (file === target ? " v2" : ""));
    assert.deepEqual(changed, pair);
    assert.equal(output.match(/model-catalog\.js\?v=([^"]+)/)[1], output.match(/canvas-runtime\.js\?v=([^"]+)/)[1]);
  }
});

test("拒绝缺少关键入口、重复引用和目录外路径", () => {
  assert.throws(() => frontendVersions(tags.replace('src="app.js"', ''), contents), /缺少资源/);
  assert.throws(() => frontendVersions(tags + tags, contents), /检查资源/);
  assert.throws(() => frontendVersions(tags + '<script src="../bad.js"></script>', contents), /检查资源/);
});
