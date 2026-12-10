'use strict';
// 内置作品集存储；不启动服务，不访问主画布项目目录。
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto');
const folders={style:'00 风格参考',cover:'01 封面',intro:'02 自我介绍',toc:'03 目录',market:'04 市场调研',user:'05 用户调研',mood:'06 意向图',sketch:'07 草图',render:'08 整体效果',detail:'09 细节图',cmf:'10 配色图',scene:'11 场景图',backcover:'12 封底'};
const imageExt=new Set(['.png','.jpg','.jpeg','.webp','.gif']);
const within=(file,root)=>file===root || file.startsWith(root+path.sep);
function safeFile(file,root) {
 const full=path.resolve(file), base=path.resolve(root);
 if (!within(full,base)) throw new Error('路径超出作品集授权目录');
 const real=fs.realpathSync(full), realRoot=fs.realpathSync(base);
 if (!within(real,realRoot)) throw new Error('不允许通过链接访问目录外的文件');
 return full;
}
function atomic(file,value) {
 fs.mkdirSync(path.dirname(file),{recursive:true});
 const tmp=file+'.'+crypto.randomUUID()+'.tmp';
 try {fs.writeFileSync(tmp,value);fs.renameSync(tmp,file);} finally {if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
}
function sanitize(state) {
 if (!state || typeof state!=='object' || !state.settings || !Array.isArray(state.products)) throw new Error('作品集数据不完整');
 const next=structuredClone(state);
 for (const key of ['apimartApiKey','agtokenApiKey','canvasflowUrl','apiKey']) delete next.settings[key];
 return next;
}
class PortfolioStore {
 constructor(dataRoot,contentRoot) {
  this.root=path.join(dataRoot,'data','portfolio');this.contentRoot=contentRoot;
  this.file=path.join(this.root,'state.json');this.refs=path.join(this.root,'refs');
  for(const dir of ['pages','products','backups','exports','refs'])fs.mkdirSync(path.join(this.root,dir),{recursive:true});
  for(const name of Object.values(folders))fs.mkdirSync(path.join(this.refs,name),{recursive:true});
 }
 load() {
  if(fs.existsSync(this.file))return sanitize(JSON.parse(fs.readFileSync(this.file,'utf8').replace(/^\uFEFF/,'')));
  const state=JSON.parse(fs.readFileSync(path.join(this.contentRoot,'portfolio','default-state.json'),'utf8'));
  state.refLibrary.rootPath=this.refs;return state;
 }
 save(value) {
  const state=sanitize(value);
  if(fs.existsSync(this.file))fs.copyFileSync(this.file,path.join(this.root,'backups',Date.now()+'-'+crypto.randomUUID()+'.json'));
  atomic(this.file,JSON.stringify(state,null,2));
  const backups=fs.readdirSync(path.join(this.root,'backups')).filter(x=>x.endsWith('.json')).sort();
  for(const old of backups.slice(0,-20))fs.unlinkSync(path.join(this.root,'backups',old));
 }
 readImage(file) {
  const roots=[this.root,this.load().refLibrary?.rootPath].filter(Boolean);
  let approved;
  for(const root of roots){try{approved=safeFile(file,root);break;}catch{}}
  if(!approved || !imageExt.has(path.extname(approved).toLowerCase()))throw new Error('图片路径不在授权目录或格式不支持');
  if(fs.statSync(approved).size>64*1024*1024)throw new Error('图片超过64MB');
  return fs.readFileSync(approved);
 }
 mime(file){return ({'.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.gif':'image/gif'})[path.extname(file).toLowerCase()] || 'image/png';}
 scan(root) {
  root=path.resolve(root || this.refs);
  if(!fs.statSync(root).isDirectory())throw new Error('参考图库目录不存在');
  const list=dir=>fs.readdirSync(dir,{withFileTypes:true}).filter(e=>e.isFile() && imageExt.has(path.extname(e.name).toLowerCase())).map(e=>({name:e.name,path:safeFile(path.join(dir,e.name),root)})).sort((a,b)=>a.name.localeCompare(b.name));
  const sections={},mapped={},unclassified=[];
  for(const dir of fs.readdirSync(root,{withFileTypes:true}).filter(e=>e.isDirectory())){
   const key=Object.keys(folders).find(k=>folders[k].replace(/^\d+\s*/,'')===dir.name.replace(/^\d+\s*/,''));
   const full=path.join(root,dir.name);safeFile(full,root);const images=list(full);
   if(key){mapped[key]=full;if(images.length)sections[key]=images;}else if(images.length)unclassified.push({folder:dir.name,images});
  }
  const loose=list(root);if(loose.length)unclassified.push({folder:'(根目录)',images:loose});
  return {rootPath:root,sections,folders:mapped,unclassified};
 }
 import(sourceRoot) {
  const source=path.resolve(sourceRoot), sourceData=path.join(source,'data');
  const state=sanitize(JSON.parse(fs.readFileSync(safeFile(path.join(sourceData,'state.json'),sourceData),'utf8').replace(/^\uFEFF/,'')));
  const oldRefs=path.resolve(state.refLibrary?.rootPath || path.join(source,'参考图库'));
  const batch=path.join(this.root,'imports',crypto.randomUUID());fs.mkdirSync(batch,{recursive:true});
  const cache=new Map(),missing=[];
  const mapValue=value=>{
   if(Array.isArray(value))return value.map(mapValue);
   if(value && typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,mapValue(v)]));
   if(typeof value!=='string' || !imageExt.has(path.extname(value).toLowerCase()))return value;
   if(cache.has(value))return cache.get(value);
   const full=path.resolve(source,value);let target;
   for(const [root,folder] of [[sourceData,'data'],[oldRefs,'refs']]){
    if(!within(full,root))continue;
    try{safeFile(full,root);target=path.join(batch,folder,path.relative(root,full));fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(full,target);}catch{missing.push(value);}
    break;
   }
   if(!target){missing.push(value);return '';}
   cache.set(value,target);return target;
  };
  const imported=mapValue(state);imported.refLibrary.rootPath=path.join(batch,'refs');fs.mkdirSync(imported.refLibrary.rootPath,{recursive:true});
  this.save(imported);return {ok:true,missing:[...new Set(missing)]};
 }
 handle(method,route,body={}) {
  if(route==='/state' && method==='GET')return this.load();
  if(route==='/state' && method==='POST'){this.save(body);return {ok:true};}
  if(route==='/scan-refs' && method==='POST')return this.scan(body.rootPath);
  if(route==='/read-image' && method==='POST')return {dataUrl:'data:'+this.mime(body.path)+';base64,'+this.readImage(body.path).toString('base64')};
  if(route==='/save-image' && method==='POST'){
   const match=/^data:(image\/(png|jpeg|webp|gif));base64,([A-Za-z0-9+/=\r\n]+)$/.exec(body.dataUrl || '');if(!match)throw new Error('图片格式不正确');
   const bytes=Buffer.from(match[3],'base64');if(bytes.length>64*1024*1024)throw new Error('图片超过64MB');
   const file=path.join(this.root,body.kind==='product'?'products':'pages',(String(body.id || 'image').replace(/[^A-Za-z0-9_-]/g,'_').slice(0,100))+'-'+crypto.randomUUID()+'.'+(match[2]==='jpeg'?'jpg':match[2]));
   fs.writeFileSync(file,bytes,{flag:'wx'});return {path:file};
  }
  if(route==='/delete-image' && method==='POST'){
   const file=safeFile(body.path,this.root);if(!imageExt.has(path.extname(file).toLowerCase()))throw new Error('只允许删除作品集图片');fs.unlinkSync(file);return {ok:true};
  }
  if(route==='/save-export' && method==='POST'){
   const file=path.join(this.root,'exports',String(body.name || '作品集.pdf').replace(/[\\/:*?"<>|]/g,'_'));
   atomic(file,Buffer.from(body.base64 || '','base64'));return {path:file};
  }
  if(route==='/import' && method==='POST')return this.import(body.sourceRoot);
  throw new Error('未知作品集接口');
 }
}
async function handlePortfolioRequest(req,res,dataRoot,contentRoot) {
 const store=new PortfolioStore(dataRoot,contentRoot),url=new URL(req.url,'http://localhost'),route=url.pathname.slice('/api/portfolio'.length);
 try{
  if(req.method==='GET' && ['/ref-image','/data-image'].includes(route)){
   const file=url.searchParams.get('path');const bytes=store.readImage(file);res.writeHead(200,{'Content-Type':store.mime(file),'Cache-Control':'no-store'});res.end(bytes);return;
  }
  let body='';for await(const chunk of req){body+=chunk;if(body.length>180*1024*1024)throw new Error('请求过大');}
  const result=store.handle(req.method,route,body?JSON.parse(body):{});
  res.writeHead(200,{'Content-Type':'application/json;charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(result));
 }catch(error){if(!res.headersSent)res.writeHead(400,{'Content-Type':'application/json;charset=utf-8'});res.end(JSON.stringify({error:error.message}));}
}
module.exports={PortfolioStore,handlePortfolioRequest};
