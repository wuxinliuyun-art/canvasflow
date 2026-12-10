const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'..');
test('Windows图片使用独立未映射域名，保留中文和特殊字符路径',()=>{
 const context=vm.createContext({window:{portfolioHost:{imageOrigin:'https://canvasflow-portfolio-images.local'},addEventListener(){}},setTimeout,clearTimeout,URL});
 vm.runInContext(fs.readFileSync(path.join(root,'portfolio/runtime.js'),'utf8'),context);
 const file='E:\\参考图库\\图 + # (3).png';const url=new URL(context.window.portfolioRuntime.imageUrl('ref-image',file));
 assert.equal(url.hostname,'canvasflow-portfolio-images.local');assert.equal(url.searchParams.get('path'),file);
 const cs=fs.readFileSync(path.join(root,'desktop-dotnet/PortfolioWindow.cs'),'utf8');
 assert.ok(cs.includes('AddWebResourceRequestedFilter("https://canvasflow-portfolio-images.local/api/portfolio/*"'));
 assert.ok(!cs.includes('SetVirtualHostNameToFolderMapping("canvasflow-portfolio-images.local"'));
 assert.ok(cs.includes('Access-Control-Allow-Origin: https://canvasflow-portfolio.local'));
 assert.ok(fs.readFileSync(path.join(root,'portfolio/app.js'),'utf8').includes("im.crossOrigin = 'anonymous'"));
 const injected=cs.split('AddScriptToExecuteOnDocumentCreatedAsync("""')[1].split('""")')[0];
 new vm.Script(injected);
});
test('返回画布必须先完成保存；保存失败时仍留在作品集',async()=>{
 const script=fs.readFileSync(path.join(root,'portfolio/app.js'),'utf8').split("document.querySelector('#portfolio-back').addEventListener")[1];
 let listener;const button={disabled:false,addEventListener:(name,fn)=>{listener=fn;}};let saved=false,returned=false,failed=false;
 const context=vm.createContext({document:{querySelector:()=>button},window:{portfolioFlush:async()=>{if(failed)throw new Error('disk');saved=true;},portfolioRuntime:{returnToCanvas:async()=>{assert.equal(saved,true);returned=true;}}},toast(){}});
 vm.runInContext("document.querySelector('#portfolio-back').addEventListener"+script,context);
 await listener();assert.equal(returned,true);assert.equal(button.disabled,false);
 saved=false;returned=false;failed=true;await listener();assert.equal(returned,false);assert.equal(button.disabled,false);
});
