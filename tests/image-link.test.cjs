const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");

test("跨编组统一参数、双向修改、切换和解除关联", () => {
  const nodes = Array.from({length:5}, (_,id) => ({
    id, type:id===4?"text":"ai-image", x:4-id, y:0, canvasGroupId:id,
    _model:"model"+id, _size:"3:2", _count:1, prompt:"prompt"+id
  }));
  const [a,b,c,d] = nodes;
  const state = {nodes, selected:new Set([0,4])};
  let serial=0;
  const ctx = vm.createContext({state, uid:()=>String(++serial),
    selectedNodes:()=>nodes.filter(n=>state.selected.has(n.id)),
    normalizeAiNodeSettings(){}, commitCanvasEdit(){}, render(){}, pushHistory(){},
    selectOptions:opts=>JSON.stringify(opts),escapeHtml:s=>s});
  const src = fs.readFileSync("modules/nodes/ai-image.js","utf8");
  vm.runInContext(src.slice(src.indexOf("function imageLinks()")),ctx);
  const change = (n,r,value)=>ctx.changeImageNode(n,r,{target:{value}});
  assert.equal(ctx.imageLinkActions().length,0);
  state.selected.add(1);
  ctx.imageLinkActions()[0][1]();
  assert.equal(a._model,b._model);
  assert.equal(a.prompt,"prompt0");
  assert.equal(nodes[4].imageLinkId,undefined);
  change(a,"ai-resolution","1.6k");
  assert.equal(b._outputPixels,1600);
  change(b,"ai-resolution","2k");
  assert.equal(a._outputPixels,undefined);
  change(b,"ai-count","3");
  assert.equal(a._count,3);
  state.selected=new Set([2,3]);
  ctx.imageLinkActions()[0][1]();
  assert.notEqual(a.imageLinkColor,c.imageLinkColor);
  assert.match(ctx.imageLinkControl(c),/🔵.*🟢.*解除关联/);
  change(c,"image-link",a.imageLinkId);
  assert.equal(c._count,3);
  change(c,"ai-size","16:9");
  assert.equal(a._size,"16:9");
  assert.equal(d._size,"3:2");
  change(c,"image-link","");
  change(a,"ai-size","1:1");
  assert.equal(c._size,"16:9");
  assert.equal(c.imageLinkId,undefined);
  const original = a.imageLinkId;
  state.selected = new Set([0,2,4]);
  ctx.imageLinkActions()[0][1]();
  assert.equal(c.imageLinkId,original);
  assert.equal(c._size,"1:1");
  assert.equal(c.imageLinkColor,b.imageLinkColor);
  ctx.imageLinkActions()[0][1]();
  assert.equal(a.imageLinkId,original);
  state.selected = new Set([0,2,3,4]);
  ctx.imageLinkActions().find(([label])=>label==="解除 AI 生图参数关联")[1]();
  for (const n of [a,c,d]) {
    assert.equal(n.imageLinkId,undefined);
    assert.equal(n.imageLinkColor,undefined);
  }
  assert.equal(b.imageLinkId,original);
  assert.equal(c._size,"1:1");
  assert.equal(d._size,"3:2");
  assert.equal(ctx.imageLinkActions().length,1);
  change(b,"ai-count","4");
  assert.equal(a._count,3);
});
