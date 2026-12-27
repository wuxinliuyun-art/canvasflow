// 读取入口中实际登记的业务代码，供旧版的跨文件源码断言使用。
const fs = require("node:fs");
const {parts} = require("../tools/canvas-structure.cjs");
module.exports = [...parts(), "app.js"].map(file => fs.readFileSync(require.resolve("../"+file), "utf8")).join("\n");
