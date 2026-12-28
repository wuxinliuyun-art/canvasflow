"use strict";
// 编组菜单精简（2026-11-20 用户要求）：
// ① 编组中的节点右键只保留「取消编组」，收纳/重命名编组从节点菜单移除（走编组外框头部按钮与外框右键）；
// ② 编组外框头部「收纳」左边新增「取消编组」按钮；
// ③ 「打开生成图片所在文件夹」在节点菜单中向下挪一位（换到「在 PS 中编辑」之后）。
// app.js 为 CRLF 行尾：断言用单行正则/字符串定位，不内嵌 \n。
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

const root = path.join(__dirname, "..");
const app = require("./canvas-source.cjs");

test("节点右键菜单：收纳/重命名编组已移除，只留取消编组", () => {
  assert.ok(!app.includes("selectedGroupIds"), "单节点菜单的编组段辅助变量应随收纳/重命名项一起删除");
  assert.ok(!app.includes('[[canvasGroupIsCollapsed(selectedGroupIds[0])'), "节点菜单不得再提供收纳/展开编组");
  assert.ok(!app.includes('[["重命名编组", () => beginCanvasGroupRename(selectedGroupIds[0])]]'), "节点菜单不得再提供重命名编组");
  assert.match(app, /\[\["取消编组", \(\) => ungroupCanvasSelection\(\)\]\]/);
});

test("编组外框右键菜单保留完整三项（收纳/重命名/取消）", () => {
  assert.match(app, /\["重命名编组", \(\) => beginCanvasGroupRename\(groupId\)\]/);
  const frameMenu = app.indexOf('const frameEl = ev.target.closest(".node-group-frame")');
  const ungroup = app.indexOf('["取消编组", () => ungroupCanvasSelection()]', frameMenu);
  assert.ok(ungroup > -1, "外框右键菜单保留取消编组");
});

test("编组头部：取消编组按钮在收纳按钮左边", () => {
  const ungroupBtn = app.indexOf('data-group-action="ungroup"');
  const collapseBtn = app.indexOf('data-group-action="${collapsed ? "expand" : "collapse"}"');
  assert.ok(ungroupBtn > -1 && collapseBtn > -1);
  assert.ok(ungroupBtn < collapseBtn, "取消编组按钮必须渲染在收纳按钮之前");
  assert.match(app, /else if \(action === "ungroup"\) \{/);
  assert.match(app, /state\.selected = new Set\(canvasGroupMembers\(groupFrame\.dataset\.groupId\)\.map\(node => node\.id\)\);/);
  assert.match(app, /ungroupCanvasSelection\(\);/);
});

test("「打开生成图片所在文件夹」移到「在 PS 中编辑」之后", () => {
  const psAi = app.indexOf('(selectedNode?.type === "ai-image" || selectedNode?.type === "angle-image") && (selectedNode?.generatedAssetId || selectedNode?.outputPath) ? [["在 PS 中编辑"');
  const folder = app.indexOf('[["打开生成图片所在文件夹", () => openGeneratedFileLocation(selectedNode)]]');
  assert.ok(psAi > -1 && folder > -1);
  assert.ok(folder > psAi, "打开生成图片所在文件夹必须在 PS 编辑项之后（向下挪一位）");
});


test("节点菜单按用途分组，多选优先展示编组和排列，删除始终单独置底", () => {
  const start = app.indexOf("    const selectionActions = [", app.indexOf("const hasSelectedConnections ="));
  const end = app.indexOf("    showMenu(ev.clientX, ev.clientY, sections", start);
  assert.ok(start >= 0 && end > start);
  const sectionsFor = new Function("state", "selectedNode", "hasSelectedConnections", `
    const selectedNodes = () => state.nodes.filter(node => state.selected.has(node.id));
    ${app.slice(app.indexOf("function imageLinkActions()"), app.indexOf("function imageLinkControl("))}
    const window = { canvasflowDesktop: { launchInPs: true } };
    const drawSelectedNodes = () => {}, vectorizeAction = () => {}, isGroupWithItems = false;
    const extensionSources = selectedNode.generatedImage ? [selectedNode] : [];
    const generationKeywordMenuItems = () => selectedNode.generatedImage ? [["提取生成所用关键词"]] : [];
    const generationWorkflowMenuItems = () => selectedNode.hasWorkflowMeta ? [["还原作图流程"]] : [];
    ${app.slice(start, end)}
    return sections.filter(group => group.length).map(group => group.map(([label]) => label));
  `);
  const node = { type: "ai-image", id: "a", generatedImage: "data:image/png", outputPath: "a.png", canvasGroupId: "g", hasWorkflowMeta: true };
  const state = { selected: new Set(["a"]), nodes: [node] };
  assert.deepEqual(sectionsFor(state, node, true), [
    ["复制图片", "另存为", "在 PS 中编辑", "打开生成图片所在文件夹"],
    ["AI绘图", "拓展"], ["提取生成所用关键词", "还原作图流程", "保存为自定义图片"],
    ["复制节点", "取消编组", "切换启用/停用", "断开连接"], ["删除节点"]
  ]);
  assert.deepEqual(sectionsFor({selected:new Set(["b"]), nodes:[]}, {type:"ai-image"}, false),
    [["AI绘图"], ["复制节点"], ["删除节点"]]);
  state.selected.add("b");
  assert.deepEqual(sectionsFor(state, node, true)[0], ["创建编组", "多任务", "依次连接", "对齐所选节点", "保存为自定义组件"]);
  state.nodes.push({id:"b",type:"ai-image"});
  assert.equal(sectionsFor(state, node, true)[0][0], "统一 AI 生图参数");
});

test("空分组和设置中隐藏的分组不产生额外分隔线", () => {
  const start = app.indexOf("  const sections = grouped ? items : [items];");
  const end = app.indexOf("  menu.style.left", start);
  assert.ok(start > 0 && end > start);
  const render = new Function("items","grouped", `
    const output = [], menu = { get childElementCount() { return output.length; }, appendChild() { output.push("|"); } };
    const document = { createElement: () => ({setAttribute(){}}) };
    const filterContextMenuItems = items => items.filter(item => item !== "hidden");
    const buildMenu = (menu, visible) => output.push(...visible);
    ${app.slice(start,end)}
    return output;
  `);
  assert.deepEqual(render([[], ["a"], ["hidden"], [], ["b"], []], true), ["a","|","b"]);
  assert.deepEqual(render(["a","b"], false), ["a","b"]);
});
