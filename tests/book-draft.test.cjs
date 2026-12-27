const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const src = require("./canvas-source.cjs") + "\n" + fs.readFileSync(require.resolve("../modules/book-studio.js"), "utf8");
test("portfolio requires approval and combines references into one draft", () => {
  const controls = {}, selects = [], cuts = [];
  function element() {
    return {value:"",selectedIndex:0,add(){},addEventListener(){},append(){},replaceChildren(){},showModal(){},close(){}};
  }
  const state={activePageId:1,settings:{},selected:new Set([1,2]),nodes:[{id:1,x:0},{id:2,x:1}],edges:[]};
  const document={getElementById:id=>controls[id]??=element(),createElement(tag){
    const item=element();
    if(tag==="select") selects.push(item);
    return item;
  }};
  const noop=()=>{};
  vm.runInNewContext(src.slice(src.lastIndexOf(";(() => {")),{
    BUILTIN_MATTING_TOOL:{},addBuiltinToolNode:(tool,x,y,ids)=>cuts.push(ids[0]),
    document,state,Option:function(){},nodeImageReference:n=>({image:String(n.id)}),
    materializeReferenceImage:async ref=>ref.image,normalizeAiNodeSettings:noop,
    visibleWorldCenter:()=>({x:0,y:0}),addNode(type,x,y){
      const node={type,x,y,w:100,id:state.nodes.length+1};
      state.nodes.push(node);
      return node;
    },uid:noop,refreshAiPrompt:noop,revealCreatedNode:noop,pushHistory:noop,render:noop
  });
  controls.bookOpen.onclick();
  controls.bookStep.selectedIndex=3;
  controls.bookCreate.onclick();
  assert.equal(state.nodes.length,2);
  selects[0].selectedIndex=1;
  controls.bookCreate.onclick();
  assert.equal(state.nodes.length,2);
  selects[1].selectedIndex=3;
  controls.bookSave.onclick();
  assert.equal(state.bookPins[1].id,1);
  assert.equal(state.bookPins[3].id,2);
  state.selected.clear();
  controls.bookOpen.onclick();
  assert.deepEqual(selects.slice(-2).map(s=>s.selectedIndex),[1,3]);
  controls.bookCut.onclick();
  assert.deepEqual(cuts,[1]);
  controls.bookOpen.onclick();
  controls.bookCreate.onclick();
  const ai=state.nodes.at(-1);
  assert.equal(ai._resolution,"2k");
  assert.equal(ai._count,1);
  assert.deepEqual(state.edges.map(e=>[e.from.node,e.to.node]),[[3,4],[4,5],[5,6]]);
  function load(name) {
    const start=src.indexOf("function "+name+"(");
    const code=src.slice(start,src.indexOf("\nfunction ",start+10));
    return vm.runInNewContext("("+code+"\n)",{
      state,window:{},findNode:id=>state.nodes.find(n=>n.id===id),
      buildIncomingIndex:()=>new Map(state.edges.map(e=>[e.to.node,[e]])),
      expandTextNodeVariables:n=>n.text,isLinkedUpscaleNode:()=>false,isAutoMattingTool:()=>false,
      queuedGenerationSettings:()=>ai,isImage25ExtModel:()=>false,currentPage:()=>({name:"book"}),
      aiTaskQueue:{nextId:1}
    });
  }
  const upstream=load("collectUpstreamForAI")(ai.id);
  assert.equal(upstream.branches.length,1);
  const branch=upstream.branches[0];
  const tasks=load("buildAiQueueTasks")(ai,{...upstream,branchTexts:branch.texts,
    images:branch.images,orderedRefs:branch.images},"node-preview","book");
  assert.equal(tasks.length,1);
  assert.equal(tasks[0].prompt,state.nodes[4].text);
  assert.deepEqual(Array.from(tasks[0].orderedImages,i=>i.image),["1","2"]);

  state.selected.add(3);
  controls.bookOpen.onclick();
  const latest=selects.slice(-3);
  latest.find(s=>s.selectedIndex===0).selectedIndex=1;
  controls.bookSave.onclick();
  assert.equal(state.bookPins[1].id,1, "duplicate slot rejected");
  latest[0].selectedIndex=5;
  controls.bookSave.onclick();
  assert.equal(state.bookPins[1].id,3);
  assert.equal(state.bookPins[3],undefined);
  assert.equal(state.nodes.length,6);
});

test("studio approves assets, keeps versions, orders pages and exports only accepted images", async()=>{
  const controls={}, state={activePageId:"p",selected:new Set(),nodes:[],bookPins:{}};
  let next=0,download,interval;
  const noop=()=>{};
  function element(){
    return {open:true,children:[],addEventListener:noop,setAttribute:noop,add:noop,
      append(...items){this.children.push(...items)},replaceChildren(...items){this.children=items}};
  }
  const el=id=>controls[id] ||= element();
  const context={state,uid:()=>++next,currentPage:()=>({name:"Demo"}),markDirty:noop,
    document:{createElement:element},Option:function(){},taskQueueForNode:()=>[],queueTaskIsSettled:()=>true,
    pushHistory:noop,clearInterval:noop,setInterval:fn=>{interval=fn},nodeImageReference:n=>n?.image?{image:n.image}:null,
    materializeReferenceImage:async r=>r.image,escapeHtml:s=>s,Blob,downloadBlob:b=>{download=b}};
  const start=src.indexOf("function installBookStudio(");
  const install=vm.runInNewContext("("+src.slice(start,src.indexOf(";(() => {",start))+"\n)",context);
  const api=install({el,panel:el("bookPanel"),step:el("bookStep"),brief:el("bookBrief"),
    notice:el("bookNotice"),populate:noop,fingerprint:r=>r.image,getRows:()=>[]});
  api.open();
  const book=state.portfolioBook;
  function result(id){
    api.record({id});
    state.nodes.push({id:id+1,aiSourceNodeId:id,image:"data:image/png;base64,"+id});
    interval();
  }
  for(const id of [10,20,30]){
    result(id);el("bkAccept").onclick();
  }
  assert.equal(book.pages.length,1);
  assert.equal(state.bookPins[3].id,31);
  result(40);el("bkAccept").onclick();
  result(50);
  assert.equal(book.pages[0].accepted,41);
  assert.equal(el("bkVersions").selectedIndex,1);
  el("bkAdd").onclick();
  await el("bkExport").onclick();
  assert.equal(download,undefined);
  result(60);el("bkAccept").onclick();
  el("bkUp").onclick();
  assert.equal(book.pages[0].accepted,61);
  await el("bkExport").onclick();
  const html=await download.text();
  assert.ok(html.includes("base64,60") && html.indexOf("base64,60")<html.indexOf("base64,40"));
  assert.ok(!html.includes("base64,50") && !html.includes("base64,10"));
});

test("整套预排不入队，各行串联，确认后按用途填图，重复搭建不重复建节点",()=>{
  const state={settings:{},nodes:[],edges:[],bookPins:{}};
  const page=(title,stage=3)=>({title,stage,brief:"",inputs:[],runs:[]});
  const pages=["项目封面","项目背景","用户研究","设计定位","草图推演","方案展示","产品细节","CMF 设计","使用场景","结束页"].map(t=>page(t));
  const book={assets:[page("白底",0),page("六视图",1),page("样板",2)],ratio:"16:9"};
  const ctx={
    state,visibleWorldCenter:()=>({x:0,y:0}),findNode:id=>state.nodes.find(n=>n.id===id),
    nodeImageReference:n=>n?.image?{image:n.image}:null,normalizeAiNodeSettings(){},
    addNode(type,x,y){const n={type,x,y,w:300,h:320,id:state.nodes.length+1};state.nodes.push(n);return n;},
    uid:()=>state.edges.length,refreshAiPrompt(){},window:{},expandTextNodeVariables:n=>n.text,
    isLinkedUpscaleNode:()=>false,isAutoMattingTool:()=>false,
    buildIncomingIndex:()=>new Map(state.edges.map(e=>[e.to.node,[e]]))
  };
  vm.runInNewContext(src.slice(src.indexOf("function syncBookPlanRefs"),src.indexOf("function installBookStudio")),ctx);
  const build=()=>ctx.planBookRows(book,pages,["原图","白底图","六视图","风格"],["白底","结构","风格","内页"]);
  const rows=build();
  assert.equal(rows.length,13);
  assert.equal(build().length,0);
  assert.equal(new Set(state.edges.map(e=>e.to.node)).size,state.edges.length);
  for(const n of rows){assert.equal(n._count,1);assert.equal(n._resolution,"2k");}
  for(const slot of [1,2,3]){
    const id=1000+slot;
    state.nodes.push({id,image:"img"+slot});
    state.bookPins[slot]={id};
  }
  ctx.syncBookPlanRefs();
  const start=src.indexOf("function collectUpstreamForAI(");
  vm.runInNewContext(src.slice(start,src.indexOf("\nfunction ",start+10)),ctx);
  for(const [i,n] of rows.entries()){
    const data=ctx.collectUpstreamForAI(n.id);
    assert.equal(data.branches.length,1);
    const slots=[[],[1],[1,2],[1,3],[1,3],[3],[1,3],[1,2,3],[1,2,3],[1,2,3],[1,2,3],[1,2,3],[1,3]][i];
    assert.deepEqual(Array.from(data.branches[0].images,r=>r.image),slots.map(v=>"img"+v));
  }
  delete state.bookPins[2];ctx.syncBookPlanRefs();
  assert.ok(state.nodes.filter(n=>n.bookSlot===2).every(n=>!n.image));
});

test("独立作品集按顺序引用已确认素材，撤销下游确认且保留版本",()=>{
  const code=src.slice(src.indexOf("function folioInputs("),src.indexOf("function syncBookPlanRefs("));
  assert.doesNotMatch(code,/\b(addNode|enqueueAiNode|state\.nodes|state\.edges|uid)\(/);
  const ctx={document:{getElementById:()=>null}};
  vm.runInNewContext(code,ctx);
  const project={format:1,ratio:"16:9",name:"test",style:"studio",images:{},assets:[],pages:[]};
  for(let i=0;i<4;i++){
    const id="i"+i;
    project.images[id]="data:image/png;base64,YQ==";
    (i===3?project.pages:project.assets).push({stage:i,title:id,id,brief:"",skip:[],refs:[],accepted:null,versions:[id]});
  }
  const page=project.pages[0];
  assert.throws(()=>ctx.folioInputs(project,page),/先确认/);
  project.assets.forEach(p=>ctx.folioConfirm(project,p,p.id));
  assert.deepEqual([...ctx.folioInputs(project,page).images],["i0","i1","i2"]);
  page.skip=[1];
  assert.deepEqual([...ctx.folioInputs(project,page).images],["i0","i2"]);
  assert.equal(ctx.folioValidate(project),project);
  project.assets[0].versions.push("i3");
  ctx.folioConfirm(project,project.assets[0],"i3");
  assert.equal(project.assets[2].accepted,null);
  assert.equal(project.assets[2].versions.length,1);
  delete project.images.i0;
  assert.throws(()=>ctx.folioValidate(project));
});
