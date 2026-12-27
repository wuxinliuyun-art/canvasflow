const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const read = f => require("node:fs").readFileSync(require.resolve("../"+f), "utf8");
const app = require("./canvas-source.cjs");
const workflow = read("modules/screenshot.js");
const block = (a,b) => app.slice(app.indexOf(a), app.indexOf(b,app.indexOf(a)));
function setup() {
  const nodes = [{id:"shot",type:"screenshot-input",_count:2,_model:"canvas",_size:"3:2"}, {id:"text",type:"text",text:"来自上游"}];
  const ctx = {
    state:{nodes,settings:{},activePageId:"project"}, messages:[], aiTaskQueue:{items:[],nextId:1},
    window:{chrome:{webview:{postMessage:m=>ctx.messages.push(m)}}},
    activeApiKey:()=>true, findNode:id=>nodes.find(n=>n.id===id),
    buildIncomingIndex:()=>new Map([["shot",[{from:{node:"text"}}]]]),
    isLinkedUpscaleNode:()=>false, isAutoMattingTool:()=>false, expandTextNodeVariables:n=>n.text,
    queuedGenerationSettings:n=>({...n}), currentPage:()=>({name:"project"}),
    toast(){},renderTaskQueue(){},pumpAiTaskQueue(){},render(){},revealCreatedNode(){},
    walkNodes(nodes,fn){nodes.forEach(fn)}
  };
  vm.runInNewContext(workflow,ctx);
  return ctx;
}
const request = {imageDataUrl:"data:image/png;base64,AAAA",model:"ignored",count:4,prompt:"ignored"};

test("截图任务只使用画布模型、张数及上游内容",async()=>{
  const c = setup();
  assert.equal(await c.enqueueScreenshotTasks(request),2);
  for(const task of c.aiTaskQueue.items){
    assert.equal(task.prompt,"来自上游");
    assert.equal(task.model,"canvas");
    assert.equal(task.size,"3:2");
    assert.equal(task.generationSettings._count,1);
    assert.equal(task.regularImages[0].image,request.imageDataUrl);
  }
});

test("无节点、节点停用、缺少文字、异步准备中切换项目均不入队",async()=>{
  for(const action of [
    c=>c.state.nodes.shift(), c=>c.state.nodes[0].disabled=true, c=>c.state.nodes[1].text=" ",
    c=>c.prepareScreenshotReferences=async()=>{c.state.activePageId="other";return {valid:[],failed:0};}
  ]){
    const c=setup();
    action(c);
    assert.equal(await c.enqueueScreenshotTasks(request),0);
    assert.equal(c.messages.at(-1).status,"failed");
    assert.equal(c.aiTaskQueue.items.length,0);
  }
});

test("同一画布重复添加选中已有节点，重复粘贴不更改图，旧节点保留连接和参数",()=>{
  const c=setup();
  const src = require("./canvas-fixtures.cjs").functions("nodeHeightForType","addNode","pasteNodes","normalizeNodeSizes");
  Object.assign(c,{NODE_TYPES:require("./canvas-fixtures.cjs").nodeTypes(),NODE_WIDTH:200,AI_NODE_HEIGHT:410,SCREENSHOT_NODE_HEIGHT:300,NODE_HEIGHT:200});
  vm.runInContext(src,c);
  assert.equal(c.addNode("screenshot-input").id,"shot");
  assert.equal(c.pasteNodes({nodes:[{type:"screenshot-input"}]}),false);
  assert.equal(c.state.nodes.length,2);
  c.state.nodes.push({id:"extra",type:"screenshot-input",_model:"old"});
  c.normalizeNodeSizes();
  assert.equal(c.state.nodes.filter(n=>n.type==="screenshot-input").length,1);
  assert.equal(c.findNode("extra").disabled,true);
  assert.equal(c.findNode("extra")._model,"old");
});

test("桌面工具只保留四项操作，隐藏、最小化及捕获时关闭边框",()=>{
  const xaml=read("desktop-dotnet/ScreenshotToolWindow.xaml");
  assert.equal((xaml.match(/<(?:ToggleButton|Button)\s/g)||[]).length,4);
  for(const title of ["截图","发送任务","置顶","查看结果"])assert.ok(xaml.includes(title));
  const code=read("desktop-dotnet/ScreenshotToolWindow.xaml.cs");
  assert.doesNotMatch(code,/AutoCapture|PromptCombo|ModelCombo|CanvasNodeCombo/);
  assert.ok(code.includes("_capturing || !IsVisible || WindowState == WindowState.Minimized"));
  assert.ok(code.includes("ScreenCaptureService.RegionBounds"));
  assert.ok(code.includes("await CaptureAsync(false)"));
  assert.ok(code.includes("await CaptureAsync(true)"));
});
