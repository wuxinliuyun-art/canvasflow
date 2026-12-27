"use strict";
// node tools/check-canvas.cjs [--sync] [--versions] [测试文件名关键字 ...]
// node tools/check-canvas.cjs --find 变量库 | node tools/check-canvas.cjs [--sync] --feature 变量库
const fs = require("node:fs");
const path = require("node:path");
const {createHash} = require("node:crypto");
const {spawnSync} = require("node:child_process");
const root = path.resolve(__dirname, "..");
const read = name => fs.readFileSync(path.join(root, name), "utf8");
const pair = ["model-catalog.js", "canvas-runtime.js"];
const required = ["app.js", "styles.css", ...pair];

function frontendVersions(html, load = read, now = new Date()) {
  const day = [now.getFullYear(), now.getMonth()+1, now.getDate()].map(n => String(n).padStart(2,"0")).join("");
  const tags = new Map();
  const pattern = /<(?:script\b[^>]*?\bsrc|link\b[^>]*?\bhref)\s*=\s*["']([\w./-]+\.(?:js|css))(?:\?v=([^"']*))?["']/gi;
  for (const [,file,version] of html.matchAll(pattern)) {
    if (file === "dev-flag.js") continue; // 发布时单独处理的开发标志
    if (file.startsWith("/") || file.includes("..") || tags.has(file)) throw Error("请检查资源引用 " + file);
    tags.set(file, version);
  }
  for (const file of required) if (!tags.has(file)) throw Error("缺少资源引用 " + file);
  const updates = new Map();
  for (const file of tags.keys()) {
    if (file === pair[1]) continue;
    const group = file === pair[0] ? pair : [file];
    const hash = createHash("sha256");
    for (const name of group) hash.update(name + "\0").update(load(name).replace(/\r\n/g, "\n")).update("\0");
    const suffix = hash.digest("hex").slice(0,12);
    // 未变化的资源保留原日期，跨天、跨平台重跑不会产生无关改动。
    const current = group.map(name => tags.get(name)).find(tag => /^\d{8}-[a-f0-9]{12}$/.test(tag) && tag.endsWith(suffix));
    const next = current || day + "-" + suffix;
    for (const name of group) if (tags.get(name) !== next) updates.set(name, next);
  }
  const output = html.replace(pattern, (tag, file) => updates.has(file)
    ? tag.replace(/(\.(?:css|js))(?:\?v=[^"']*)?(["'])$/i, "$1?v=" + updates.get(file) + "$2") : tag);
  return {output, changed:[...updates.keys()]};
}

// 直接使用维护者阅读的表格，不另建需要同步的行号清单。
function features(query) {
  const normalize = value => value.toLowerCase().replace(/\s/g, "");
  const rows = read("docs/CanvasFlow-index.md").split(/\r?\n/)
    .filter(line => line.startsWith("| ") && !line.startsWith("| 功能 |"))
    .map(line => {
      const [,label,source,tests,history] = line.split("|").map(s => s.trim());
      return {label,source:source.split("、"),terms:tests.split(/\s+/),history};
    });
  if (query === undefined) return rows;
  const key = normalize(query);
  if (!key) throw Error("请指定功能名称");
  const matches = rows.filter(r => [r.label,...r.source,...r.terms].some(s => normalize(s).includes(key)));
  if (!matches.length) throw Error("未找到功能 " + query + "，可查 docs/CanvasFlow-index.md");
  return matches;
}

function locations() {
  const result = new Map();
  const {parts,declarations} = require("./canvas-structure.cjs");
  for (const file of ["app.js", ...parts()]) {
    for (const [name, line] of declarations(file)) result.set(name, file + ":" + line);
  }
  return result;
}

function main(args) {
  if (args.includes("--find")) {
    if (args.length !== 2 || args[0] !== "--find" || args[1].startsWith("-")) throw Error("用法 --find 功能名称");
    const rows = features(args[1]);
    if (rows.length > 4) return console.log("请缩小范围\n" + rows.map(r => r.label).join("\n"));
    const lines = locations();
    for (const row of rows) {
      console.log(row.label + "  归档 " + row.history);
      for (const name of row.source) console.log(lines.has(name) ? lines.get(name) + " " + name : name);
      console.log("测试 " + row.terms.join(" "));
    }
    return;
  }
  const at = args.indexOf("--feature");
  if (at !== -1) {
    const query = args[at+1];
    if (!query || query.startsWith("-")) throw Error("用法 --feature 功能名称");
    const rows = features(query);
    console.log("已选 " + rows.map(row => row.label).join(" / "));
    args.splice(at, 2, ...new Set(rows.flatMap(row => row.terms)));
  }
  const bad = args.find(a => a.startsWith("-") && !["--sync","--versions"].includes(a));
  if (bad) throw Error("未知参数 " + bad);
  const terms = args.filter(a => !a.startsWith("-"));
  const names = fs.readdirSync(path.join(root,"tests")).filter(f => f.endsWith(".test.cjs"));
  for (const term of terms) if (!names.some(f => f.includes(term))) throw Error("未匹配到测试 " + term);
  const html = read("index.html");
  const {output,changed} = frontendVersions(html);
  if (changed.length) {
    if (!args.includes("--sync")) throw Error("版本未同步 " + changed.join(", ") + "。运行 node tools/check-canvas.cjs --sync");
    if (html !== read("index.html")) throw Error("index.html 已变动，请重新执行");
    fs.writeFileSync(path.join(root,"index.html"), output);
    console.log("已同步 " + changed.join(", "));
  } else console.log("前端版本一致");
  if (args.includes("--versions")) return;
  const files = names.filter(f => !terms.length || terms.some(t => f.includes(t)) || f==="frontend-versions.test.cjs");
  const result = spawnSync(process.execPath, ["--test", "--test-reporter=spec", ...files.map(f=>"tests/"+f)], {
    cwd:root, encoding:"utf8", windowsHide:true, maxBuffer:32*1024*1024, env:{...process.env,NO_COLOR:"1"}
  });
  if (result.error) throw result.error;
  const lines = result.stdout.split(/\r?\n/);
  const summary = lines.filter(line => /^ℹ (tests|pass|fail|skipped|cancelled|todo|duration_ms) /.test(line));
  if (result.status !== 0) {
    const errors = lines.filter(line=>/^(✖ |test at |\s*(?:\w*Error|error):)/.test(line));
    console.error((errors.length ? errors : lines.slice(-15)).slice(0,20).map(line=>line.slice(0,220)).join("\n"));
    if (result.stderr) console.error(result.stderr.slice(0,600));
    process.exitCode = 1;
  }
  console.log(summary.length ? summary.join("  ") : result.stdout.slice(-300));
}
module.exports = {frontendVersions, features, locations};
if (require.main === module) {
  try { main(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exitCode = 1; }
}
