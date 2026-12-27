const test = require("node:test");
const assert = require("node:assert/strict");
const {loadEdges} = require("./canvas-fixtures.cjs");

function graph() {
  let seq = 0;
  const c = {state:{edges:[]}, uid:()=>++seq, findNode:id=>id && {type:id}};
  loadEdges(c);
  return c;
}

test("来源过滤、串联顺序和未设置标签的边保持原状", () => {
  const c = graph();
  c.connectNodeSources({id:"ai"}, ["image", null, "output"]);
  c.connectNodeSources({id:"tool"}, ["output"], true);
  c.appendNodeChain(["text","ref","ai"].map(id=>({id})));
  assert.deepEqual(c.state.edges.map(e=>[e.from.node,e.to.node,e.label]), [
    ["image","ai",undefined],["output","tool",undefined],["text","ref",""],["ref","ai",""]
  ]);
  assert.ok(!("label" in c.state.edges[0]));
  assert.equal(c.canvasEdge("x","y","注释","fixed").id, "fixed");
});

test("划线与隔离仅桥接相邻断边，保留已有标签，不生成自环和重复边", () => {
  for (const isolate of [false,true]) {
    const c = graph(), edge = c.canvasEdge;
    c.state.edges.push(edge("a","b","existing"));
    const ins = [edge("a","x"),edge("c","x")];
    const outs = [edge("x","b"),edge("x","a"),edge("x","b")];
    const n = isolate ? c.bridgeCutEdges(ins,outs) : c.bridgeCutEdges([...ins,...outs]);
    const pairs = c.state.edges.map(e=>e.from.node+e.to.node);
    assert.deepEqual(pairs, ["ab","cb","ca"]);
    assert.equal(n, 2);
    assert.equal(c.state.edges[0].label, "existing");
  }
});
