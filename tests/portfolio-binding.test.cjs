const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const src=fs.readFileSync(path.join(root,'portfolio/app.js'),'utf8');
const start=src.indexOf('function buildExportSequence(');
const end=src.indexOf('\nfunction ',start+1);
const ctx=vm.createContext({});
vm.runInContext(src.slice(start,end),ctx);
const build=(pages,mode)=>JSON.parse(JSON.stringify(ctx.buildExportSequence(pages,mode)));
test('binding defaults to off and aspect ratio to 16:9',()=>{
 const defaults=JSON.parse(fs.readFileSync(path.join(root,'portfolio/default-state.json'),'utf8'));
 assert.equal(defaults.settings.binding,'none');assert.equal(defaults.settings.aspectRatio,'16:9');
 assert.match(src,/<input type="checkbox" class="toc-enable" role="switch" id="set-binding"/);
 assert.doesNotMatch(src,/<select[^>]*id="set-binding"/);
});
test('no binding preserves pages without blanks',()=>{
 const pages=[{pageType:'cover'},{pageType:'market'},{pageType:'backcover'}];
 assert.deepEqual(build(pages,'none'),pages.map(img=>({img})));
});
test('automatic binding retains covers and fills multiples of four',()=>{
 for(let count=0;count<12;count++){
  const pages=[{pageType:'cover'},...Array.from({length:count},(_,i)=>({pageType:'content',id:i})),{pageType:'backcover'}];
  const result=build(pages,'auto');
  assert.equal(result.length%4,0);assert.equal(result[0].img.pageType,'cover');
  assert.equal(result.at(-1).img.pageType,'backcover');assert.ok(result[1].blank);assert.ok(result.at(-2).blank);
  assert.deepEqual(result.filter(p=>p.img).map(p=>p.img),pages);
 }
});
test('empty and coverless exports work and legacy binding migrates safely',()=>{
 assert.deepEqual(build([],'auto'),[]);
 assert.equal(build([{pageType:'content'}],'auto').length,4);
 for(const mode of ['cover','cover4'])assert.equal(build([{pageType:'cover'}],mode).length,4);
});
