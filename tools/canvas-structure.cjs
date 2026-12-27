"use strict";
// 只读源码。忽略生成案例、运行时项目、第三方包和发布副本。
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root,file),"utf8").replace(/\r\n/g,"\n");
const scripts = () => Array.from(read("index.html").matchAll(/<script\b[^>]*\bsrc="([\w./-]+\.js)(?:\?[^"]*)?"/gi), m => m[1]);
const parts = () => scripts().filter(f => /^modules\/(?:ui|core|nodes|ai|editor|canvas|features)\//.test(f));
function declarations(file) {
  const found = new Map();
  read(file).split("\n").forEach((line,i) => {
    const name = /^(?:async )?(?:function|const|let|var) ([\w$]+)/.exec(line)?.[1];
    if (name) found.set(name, i+1);
  });
  return found;
}
function measure() {
  const files = ["app.js","index.html","model-catalog.js","canvas-runtime.js","server.js","styles.css",
    ...fs.readdirSync(path.join(root,"modules"),{recursive:true}).map(f=>"modules/"+f.replaceAll("\\","/"))
      .filter(f=>/\.(css|c?js)$/.test(f) && f!=="modules/canvas-examples.js")];
  const windows = new Set();
  const result = {app:0, lines:0, bytes:0, stateLines:0, duplicateWindows:0};
  for (const f of files) {
    const source = read(f), lines = source.split("\n").map(l=>l.trim()).filter(Boolean);
    if (f==="app.js") result.app = lines.length;
    result.lines += lines.length;
    result.bytes += Buffer.byteLength(source);
    if (!f.endsWith(".js")) continue;
    result.stateLines += lines.filter(l=>/\bstate[.[]/.test(l)).length;
    for (let i=4;i<lines.length;i++) {
      const key = lines.slice(i-4,i+1).join("\n");
      if (key.length<90) continue;
      if (windows.has(key)) result.duplicateWindows++;
      windows.add(key);
    }
  }
  return result;
}
// 声明级依赖线索，包含字符串中的名称，不能当作精确调用图。
function dependencies() {
  const files = [...parts(), "app.js"];
  const owners = new Map(files.flatMap(file => [...declarations(file).keys()].map(name=>[name,file])));
  return files.map(file=>{
    const text = read(file);
    const uses = new Set((text.match(/\b[a-zA-Z_$][\w$]*/g)||[]).map(n=>owners.get(n)).filter(f=>f && f!==file));
    return {file, lines:text.split("\n").filter(l=>l.trim()).length, uses:[...uses].sort()};
  });
}
function verify() {
  const sources = parts(), html = scripts();
  const folders = ["ui","core","nodes","ai","editor","canvas","features"];
  if (html.filter(f=>f==="app.js").length !== 1) throw Error("入口脚本登记异常");
  for (const folder of folders) {
    const base = "modules/"+folder;
    for (const item of fs.readdirSync(path.join(root,base),{recursive:true})) {
      const file = base+"/"+item.replaceAll("\\","/");
      if (file.endsWith(".js") && !sources.includes(file)) throw Error("入口缺少模块 "+file);
    }
  }
  const manifests = ["build-web-update.ps1","build-mac.ps1","desktop-dotnet/CanvasFlow.Desktop.csproj"].map(f=>read(f).replaceAll("\\","/"));
  for (const file of sources) {
    if (html.indexOf(file)>html.indexOf("app.js") || manifests.some(s=>!s.includes('"'+file+'"'))) throw Error("资源登记不完整 "+file);
  }
  const ctx = vm.createContext({});
  for (const file of sources) new vm.Script(read(file),{filename:file}).runInContext(ctx);
  new vm.Script([...sources,"app.js"].map(read).join("\n;\n"));
  return sources.length;
}
module.exports = {parts,declarations,dependencies,measure,verify};
if (require.main===module) {
  console.log(JSON.stringify({...measure(),parts:verify()}));
  if (process.argv.includes("--deps")) console.log(JSON.stringify(dependencies(),null,2));
}
