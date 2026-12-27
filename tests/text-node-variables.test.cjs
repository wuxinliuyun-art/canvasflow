const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const app = require("./canvas-source.cjs");
function fixture(definitions) {
  const c = { globalLibrary: { variableDefinitions: definitions }, console };
  vm.createContext(c);
  vm.runInContext(app.slice(app.indexOf('// ===== 文字节点内嵌变量'), app.indexOf('function textPromptActionsHtml(')), c);
  return c;
}
const hair = { id: 'var-1', name: '发色', options: [{ id: 'opt-1', label: '红色' }] };
const board = { id: 'var-2', name: '发色板', options: [{ id: 'opt-2', label: '水彩' }] };

test('variable name only triggers with spaces before and after', () => {
  const c = fixture([hair]);
  assert.deepEqual(Array.from(c.detectTextNodeVariables('红色 发色 长发')).map(m => m.name), ['发色']);
  assert.equal(c.detectTextNodeVariables('红色发色长发').length, 0);
  assert.equal(c.detectTextNodeVariables('红发色长').length, 0);
});

test('text start and end count as boundaries, full-width space works', () => {
  const c = fixture([hair]);
  assert.deepEqual(Array.from(c.detectTextNodeVariables('发色 很好看')).map(m => m.name), ['发色']);
  assert.deepEqual(Array.from(c.detectTextNodeVariables('她喜欢 发色')).map(m => m.name), ['发色']);
  assert.deepEqual(Array.from(c.detectTextNodeVariables('发色')).map(m => m.name), ['发色']);
  assert.deepEqual(Array.from(c.detectTextNodeVariables('红色　发色　长发')).map(m => m.name), ['发色']);
});

test('longer name wins overlapping interval and follows space rule itself', () => {
  const c = fixture([board, hair]);
  assert.deepEqual(Array.from(c.detectTextNodeVariables('使用 发色板 工具')).map(m => m.name), ['发色板']);
  assert.equal(c.detectTextNodeVariables('使用 发色板工具').length, 0);
  assert.deepEqual(Array.from(c.detectTextNodeVariables('使用 发色 工具')).map(m => m.name), ['发色']);
});

test('all spaced occurrences are detected and expansion puts name first only there', () => {
  const c = fixture([hair]);
  const matches = c.detectTextNodeVariables('红色发色 发色 和 发色');
  assert.equal(matches.length, 2);
  const node = { text: '红色发色 发色 和 发色', variableChoices: { 发色: { optionId: 'opt-1', label: '红色' } } };
  assert.equal(c.expandTextNodeVariables(node), '红色发色 发色：红色 和 发色：红色');
});

test('disabled or unchosen variables keep original text', () => {
  const c = fixture([hair]);
  const off = { text: '红色 发色 长发', variableChoices: { 发色: { optionId: 'opt-1', label: '红色', enabled: false } } };
  assert.equal(c.expandTextNodeVariables(off), '红色 发色 长发');
  const none = { text: '红色 发色 长发', variableChoices: {} };
  assert.equal(c.expandTextNodeVariables(none), '红色 发色 长发');
});

test("作品集引用实时读取库选项，普通变量也按名称在前展开",()=>{
  const v={name:"【产品名称】",valueOnly:true,options:[{id:"product",label:"跑步机"}]};
  const c=fixture([v,hair]);
  const n={text:"【产品名称】 发色",variableChoices:{"【产品名称】":{optionId:"product",label:"跑步机"},发色:{optionId:"opt-1",label:"红色"}}};
  v.options[0].label="划船机";
  assert.equal(c.expandTextNodeVariables(n),"产品名称：划船机 发色：红色");
});

test("项目变量只在所属项目可见，同名项目变量可独立修改，旧全局变量保持共享",()=>{
  const c=fixture([hair]);
  const local=(id,label)=>({id,name:"【产品名称】",valueOnly:true,options:[{id:"p",label}]});
  c.state={activePageId:"a",pages:[{id:"a",data:{projectVariables:[local("one","跑步机")]}},{id:"b",data:{projectVariables:[local("two","哑铃")]}},{id:"c",data:{}}]};
  const n={text:"【产品名称】",variableChoices:{"【产品名称】":{label:"旧值",optionId:"p"}}};
  assert.equal(c.expandTextNodeVariables(n),"产品名称：跑步机");
  c.state.activePageId="b";
  assert.equal(c.expandTextNodeVariables(n),"产品名称：哑铃");
  assert.ok(c.variableDefinitionByName("发色"));
  c.state.activePageId="c";
  assert.equal(c.expandTextNodeVariables(n),"【产品名称】");
  assert.equal(c.visibleVariables().length,1);
});

function scopeFixture() {
  const c = fixture([hair]);
  const item = {id:"local",name:"产品名称",options:[{id:"run",label:"跑步机"}],revision:3};
  const local = [item,board];
  const other = [];
  c.state = {activePageId:"a",pages:[{id:"a",data:{projectVariables:local}},{id:"b",data:{projectVariables:other}}]};
  const saved = [];
  Object.assign(c, {
    escHtml: String, translateUiString: String, confirm:()=>true, toast: m=>{c.message=m;},
    persistLibraries:()=>saved.push("global"), markDirty:()=>saved.push("project"),
    renderVariableDefinitions(){}, render(){}, els:{variableDefinitionsList:{querySelectorAll:()=>[]}}
  });
  vm.runInContext(app.slice(app.indexOf("function variableScopeButtons("),app.indexOf("function renderVariableDefinitions(")),c);
  return {c,item,local,other,saved};
}

test("变量卡片直接切换范围，保持选项、标识和同组其余条目的顺序",()=>{
  const {c,item,local,saved}=scopeFixture();
  const before=JSON.stringify(item);
  assert.match(c.variableScopeButtons(item),/role="switch" aria-checked="false" data-variable-action="global"/);
  c.changeVariableScope(item,false);
  assert.equal(saved.length,0);
  c.changeVariableScope(item,true);
  assert.match(c.variableScopeButtons(item),/role="switch" aria-checked="true" data-variable-action="local"/);
  assert.deepEqual(local,[board]);
  assert.deepEqual(c.globalLibrary.variableDefinitions,[item,hair]);
  c.state.activePageId="b";
  assert.equal(c.variableDefinitionByName(item.name),item);
  c.state.activePageId="a";
  c.confirm=()=>false;
  c.changeVariableScope(item,false);
  assert.equal(c.globalLibrary.variableDefinitions[0],item);
  c.confirm=()=>true;
  c.changeVariableScope(item,false);
  assert.deepEqual(local,[board,item]);
  assert.deepEqual(c.globalLibrary.variableDefinitions,[hair]);
  assert.equal(JSON.stringify(item),before);
  assert.deepEqual(saved,["global","project","global","project"]);
});

test("其他项目有同名变量时阻止外置开关提升为全局",()=>{
  const {c,item,local,other,saved}=scopeFixture();
  other.push({...item,id:"other"});
  c.changeVariableScope(item,true);
  assert.match(c.message,/其他项目中有同名变量/);
  assert.equal(local[0],item);
  assert.equal(saved.length,0);
  assert.deepEqual(c.globalLibrary.variableDefinitions,[hair]);
});
