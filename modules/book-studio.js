{
  const portfolioOrigin = "http://127.0.0.1:5273";
  const workspace = document.getElementById("portfolioWorkspace");
  const frame = document.getElementById("portfolioFrame");
  const connection = document.getElementById("portfolioConnection");
  const status = document.getElementById("portfolioStatus");
  let ready = false;
  let connectionTimeout;

  function connectPortfolio() {
    clearTimeout(connectionTimeout);
    status.textContent = "正在连接作品集…";
    frame.src = portfolioOrigin;
    connectionTimeout = setTimeout(() => {
      status.textContent = "作品集服务未连接。请在项目目录运行 npm run start:portfolio，再点重新连接。";
    }, 3000);
  }

  window.addEventListener("message", (event) => {
    if (event.origin !== portfolioOrigin || event.source !== frame.contentWindow ||
        event.data !== "portfolio-studio-ready") return;
    ready = true;
    clearTimeout(connectionTimeout);
    connection.classList.add("hidden");
    frame.classList.remove("hidden");
  });

  document.getElementById("portfolioOpenBtn").addEventListener("click", () => {
    workspace.showModal();
    if (!ready) connectPortfolio();
  });
  document.getElementById("portfolioCloseBtn").addEventListener("click", () => workspace.close());
  document.getElementById("portfolioRetryBtn").addEventListener("click", connectPortfolio);
}

function folioInputs(project,page) {
  const refs=[];
  const slots=page.stage===0?[]:page.stage===1?[0]:page.stage===2?[0,1]:[0,1,2];
  for(const i of slots){
    const asset=project.assets[i];
    if(page.skip.includes(i))continue;
    if(asset.accepted)refs.push({role:asset.title,data:asset.accepted});
    else if(i!==1)throw Error("请先确认"+asset.title+"，或直接导入本页成图。");
  }
  refs.push(...page.refs.filter(r=>r.role!=="忽略"));
  if(!refs.length&&!page.brief.trim())throw Error("先上传参考图或填写设计要求。");
  const prompt=[
    ["生成单件产品白底图，保留完整造型、材质和比例，柔光，无文字。",
     "依据白底图制作一张三列两行的正、左、右、背、俯、仰六视图，统一尺度和白底。",
     "制作作品集风格样板页，建立统一网格、留白、光影和字体层级。",
     "制作作品集页面："+page.title][page.stage],
    ...refs.map((r,i)=>"图"+(i+1)+"："+r.role),
    "产品造型以主体和白底图为准。风格样板仅参考视觉语言，构图参考不改变产品外观。",
    page.stage>=2?project.style:"",page.brief
  ].filter(Boolean).join("\n");
  return {prompt,images:refs.map(r=>r.data)};
}

function folioConfirm(project,p,id){
  if(!p.versions.includes(id))return;
  if(p.stage===0 && p.accepted!==id){
    for(const asset of project.assets.slice(1))asset.accepted=null;
  }
  p.accepted=id;
}

function folioValidate(b){
  const str=s=>typeof s==="string";
  const image=k=>str(k)&&Object.hasOwn(b.images,k)&&/^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(b.images[k]);
  if(b?.format!==1||!str(b.name)||!str(b.style)||!["16:9","3:2","4:3","1:1","9:16"].includes(b.ratio)||
    !b.images||!Array.isArray(b.assets)||b.assets.length!==3||!Array.isArray(b.pages))throw Error("无效的作品集工程");
  const ids=new Set();
  [...b.assets,...b.pages].forEach((p,i)=>{
    if(!str(p.id)||ids.has(p.id)||!str(p.title)||!str(p.brief)||p.stage!==Math.min(i,3)||
      !Array.isArray(p.versions)||!p.versions.every(image)||(p.accepted&&!p.versions.includes(p.accepted))||
      !Array.isArray(p.skip)||!Array.isArray(p.refs)||!p.refs.every(r=>str(r.role)&&image(r.data)))throw Error("工程页面或图片不完整");
    ids.add(p.id);
  });
  return b;
}

;function installIndependentFolio(){
  const el=id=>document.getElementById(id), panel=el("folioPanel");
  if(!panel)return;
  const make=(title,stage=3)=>({id:crypto.randomUUID(),title,stage,include:true,brief:"",versions:[],accepted:null,skip:[],refs:[]});
  const fresh=name=>({format:1,id:crypto.randomUUID(),name,images:{},assets:["白底标准图","产品六视图","风格样板"].map((t,i)=>make(t,i)),pages:[],ratio:"16:9",style:""});
  const busy=new Map(),messages=new Map(),names=new Map();
  let db,b,p,view,timer,drag,mode,dirty=false;
  const all=()=>[...b.assets,...b.pages];
  const msg=t=>el("pfStatus").textContent=t;
  const saved=t=>el("pfSaved").textContent=t;
  function transaction(store,method,...args){
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(store,method==="put"?"readwrite":"readonly");
      const req=tx.objectStore(store)[method](...args);
      tx.oncomplete=()=>resolve(req.result);
      tx.onabort=()=>reject(tx.error);
    });
  }
  async function flush(){
    clearTimeout(timer);
    if(!dirty)return true;
    const target=b;
    dirty=false;
    try{
      if(!db)throw Error("存储不可用");
      await transaction("books","put",target);
      await transaction("names","put",{id:target.id,name:target.name});
      if(target===b&&!dirty)saved("已保存");
      return true;
    }catch{
      if(target===b){dirty=true;saved("未保存，请保存工程文件");}
      return false;
    }
  }
  function change(){
    dirty=true;saved("保存中");clearTimeout(timer);timer=setTimeout(flush,350);
  }
  function menu(){
    names.set(b.id,b.name);
    const sel=el("pfProject");sel.replaceChildren();
    for(const [id,name] of names)sel.add(new Option(name,id));
    sel.value=b.id;
  }
  function activate(book){
    b=book;menu();
    try{localStorage.setItem("cf.folio.last",b.id);}catch{}
    el("pfStyle").value=b.style;el("pfRatio").value=b.ratio;
    select(all().find(x=>x.id===b.current)||b.assets[0]);
    saved(db?"本地项目":"临时项目，请保存工程");
  }
  el("folioOpen").onclick=async()=>{
    if(!b){
      try{
        db=await new Promise((resolve,reject)=>{
          const r=indexedDB.open("CanvasFlowIndependentFolio",1);
          r.onupgradeneeded=()=>{for(const name of ["books","names"])r.result.createObjectStore(name,{keyPath:"id"});};
          r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
        });
        for(const x of await transaction("names","getAll"))names.set(x.id,x.name);
        const id=localStorage.getItem("cf.folio.last")||names.keys().next().value;
        if(id){const book=await transaction("books","get",id);if(book)activate(book);}
      }catch{db=null;}
      if(!b){activate(fresh("我的作品集"));change();}
    }
    if(!panel.open)panel.showModal();
  };
  panel.addEventListener("close",flush);
  for(const e of ["keydown","paste","copy","cut","wheel","drop","dragover"])panel.addEventListener(e,event=>{
    event.stopPropagation();if(e==="drop"||e==="dragover")event.preventDefault();
  });
  async function switchable(){
    if(busy.size){msg("请等当前任务完成后切换项目。");return false;}
    return flush();
  }
  el("pfProject").onchange=async e=>{
    const id=e.target.value;e.target.value=b.id;
    if(await switchable()){
      try{activate(await transaction("books","get",id));}catch{msg("项目读取失败");}
    }
  };
  el("pfNew").onclick=async()=>{
    const name=prompt("新作品集名称","作品集 "+(names.size+1))?.trim();
    if(name&&await switchable()){activate(fresh(name));change();}
  };
  el("pfRename").onclick=()=>{
    const name=prompt("作品集名称",b.name)?.trim();if(name){b.name=name;menu();change();}
  };
  el("pfBackup").onclick=()=>downloadBlob(new Blob([JSON.stringify(b)],{type:"application/json"}),"Portfolio.project.json");
  el("pfRestore").onclick=()=>el("pfJSON").click();
  el("pfJSON").onchange=async e=>{
    const f=e.target.files[0];e.target.value="";
    if(!f)return;
    try{
      const book=folioValidate(JSON.parse(await f.text()));
      if(!await switchable())return;
      book.id=crypto.randomUUID();book.name+=" · 导入";activate(book);change();
    }catch{msg("工程文件无效或图片不完整。");}
  };
  function image(id){
    const img=document.createElement("img");img.src=b.images[id];img.draggable=false;img.alt="作品图片";return img;
  }
  function move(from,to){
    if(from<0||to<0||to>=b.pages.length||from===to)return;
    b.pages.splice(to,0,b.pages.splice(from,1)[0]);change();list();
  }
  function list(){
    for(const [items,box] of [[b.assets,el("pfAssets")],[b.pages,el("pfList")]]){
      box.replaceChildren();
      items.forEach((x,i)=>{
        const btn=document.createElement("button");btn.className="pf-card";btn.setAttribute("aria-current",String(x===p));
        const id=x.accepted||x.versions.at(-1);if(id)btn.append(image(id));
        const title=document.createElement("span"),status=document.createElement("small");
        title.textContent=(x.stage===3?String(i+1).padStart(2,"0")+"  ":"")+x.title;
        status.textContent=(busy.get(x)||(!id?"待制作":x.accepted?"已确认":"待审核"))+(x.include?"":" · 不导出");
        title.append(status);btn.append(title);btn.onclick=()=>select(x);
        if(x.stage===3){
          btn.draggable=true;
          btn.ondragstart=e=>{drag=x;e.dataTransfer.setData("text/plain",x.id);e.stopPropagation();};
          btn.ondragend=()=>drag=null;
          btn.ondragover=e=>e.preventDefault();
          btn.ondrop=e=>{e.preventDefault();if(drag)move(items.indexOf(drag),i);drag=null;};
        }
        box.append(btn);
      });
    }
    const i=b.pages.indexOf(p);el("pfUp").disabled=i<=0;el("pfDown").disabled=i<0||i===b.pages.length-1;
  }
  function select(x){
    p=x;b.current=x.id;view=x.accepted||x.versions.at(-1);
    el("pfPageTools").hidden=x.stage!==3;
    el("pfTitle").value=x.title;el("pfInclude").checked=x.include;
    el("folioBrief").value=x.brief;
    refresh();
  }
  function references(){
    const box=el("folioRefs");box.replaceChildren();
    function row(id,title,options,index,update){
      const label=document.createElement("label"),sel=document.createElement("select");
      options.forEach(t=>sel.add(new Option(t,t)));sel.selectedIndex=index;
      sel.onchange=()=>{update(sel);change();references();};
      label.append(image(id),title,sel);box.append(label);
    }
    b.assets.slice(0,p.stage).forEach((x,i)=>{
      if(!x.accepted)return;
      const optional=i===1;
      row(x.accepted,x.title,optional?["引用","忽略"]:["已引用"],p.skip.includes(i)?1:0,s=>{
        p.skip=s.selectedIndex?[i]:[];
      });
    });
    const roles=["主体外观","风格参考","构图参考","局部细节","忽略","移除"];
    p.refs.forEach((r,i)=>row(r.data,"补充图 "+(i+1),roles,roles.indexOf(r.role),s=>{
      if(s.value==="移除")p.refs.splice(i,1);else r.role=s.value;
    }));
    if(!box.childElementCount)box.textContent="可上传多张图片并指定用途。";
  }
  function refresh(){
    list();references();
    el("pfName").textContent=p.title;
    const picker=el("pfVersions");picker.replaceChildren();
    p.versions.forEach((id,i)=>picker.add(new Option("V"+(i+1)+(p.accepted===id?" · 已确认":""),id)));
    picker.selectedIndex=p.versions.indexOf(view);picker.disabled=!view;
    const area=el("pfImage");area.replaceChildren();
    if(view)area.append(image(view));else area.textContent="上传参考图后生成，或直接导入已有成图。";
    el("pfAccept").disabled=!view||busy.has(p);
    el("pfAccept").textContent=p.stage===3?"确认此页":"确认并继续";
    el("pfRun").disabled=busy.has(p);el("folioCut").disabled=!view||busy.has(p);
    el("pfRun").textContent=(view?"重新生成":"生成当前页")+" · 2K × 1";
    el("folioHint").textContent=["上传产品原图，确认后再制作六视图。","只制作一张含六个角度的图片。","上传喜欢的风格案例并标为风格参考。","自动引用白底图和样板，可按页忽略六视图。"][p.stage];
    el("folioNotice").textContent="生成会提交一次绘图请求。确认只保存所选版本。";
    msg(busy.get(p)||messages.get(p)||(!view?"尚无成图":view===p.accepted?"已确认":"待审核"));
  }
  el("pfVersions").onchange=e=>{view=e.target.value;refresh();};
  el("pfAccept").onclick=()=>{
    if(!view||busy.has(p))return;
    if(p.stage===0&&p.accepted!==view&&b.assets.slice(1).some(x=>x.accepted)&&!confirm("修改白底图会取消六视图和样板的确认，保留历史图片。继续吗？"))return;
    folioConfirm(b,p,view);change();
    if(p.stage<2)select(b.assets[p.stage+1]);
    else if(p.stage===2){if(!b.pages.length)b.pages.push(make("项目封面"));select(b.pages[0]);}
    else refresh();
  };
  el("pfStyle").oninput=e=>{b.style=e.target.value;change();};
  el("pfRatio").onchange=e=>{b.ratio=e.target.value;change();};
  el("folioBrief").oninput=e=>{p.brief=e.target.value;change();};
  el("pfTitle").onchange=e=>{p.title=e.target.value.trim()||"未命名页面";change();refresh();};
  el("pfInclude").onchange=e=>{p.include=e.target.checked;change();list();};
  el("pfAdd").onclick=()=>{b.pages.push(make("新页面"));select(b.pages.at(-1));change();};
  el("pfOutline").onclick=()=>{
    for(const t of ["项目封面","项目背景","用户研究","设计定位","草图推演","方案展示","产品细节","CMF 设计","使用场景","结束页"])
      if(!b.pages.some(x=>x.title===t))b.pages.push(make(t));
    list();change();
  };
  el("pfDuplicate").onclick=()=>{
    const copy=JSON.parse(JSON.stringify(p));copy.id=crypto.randomUUID();copy.title+=" 副本";
    b.pages.splice(b.pages.indexOf(p)+1,0,copy);select(copy);change();
  };
  el("pfRemove").onclick=()=>{
    if(busy.has(p))return msg("此页任务尚未结束。");
    if(!confirm("移除当前页面？"))return;
    const i=b.pages.indexOf(p);b.pages.splice(i,1);select(b.pages[i]||b.pages.at(-1)||b.assets[2]);change();
  };
  for(const [key,d] of [["pfUp",-1],["pfDown",1]])el(key).onclick=()=>move(b.pages.indexOf(p),b.pages.indexOf(p)+d);
  function storeImage(data){
    const id=crypto.randomUUID();b.images[id]=data;return id;
  }
  function addVersion(target,data){
    const id=storeImage(data);target.versions.push(id);messages.delete(target);
    if(target===p)view=id;change();
  }
  for(const key of ["pfImport","pfRef"])el(key).onclick=()=>{
    mode=key;el("pfFile").multiple=key==="pfRef";el("pfFile").click();
  };
  el("pfFile").onchange=async e=>{
    const files=[...e.target.files],target=p,owner=b,ref=mode==="pfRef";e.target.value="";
    try{
      for(const file of files){
        if(!/^image\/(png|jpeg|webp)$/.test(file.type))throw Error("图片格式不支持");
        const data=await new Promise((resolve,reject)=>{
          const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(file);
        });
        const img=new Image();img.src=data;await img.decode();
        if(b!==owner||!all().includes(target))return;
        if(ref)target.refs.push({role:["主体外观","局部细节","风格参考","构图参考"][target.stage],data:storeImage(data)});
        else addVersion(target,data);
        change();refresh();
      }
    }catch{msg("图片读取失败，请检查格式。");}
  };
  async function produce(cut){
    const target=p,original=view;
    if(busy.has(target))return;
    let release;
    try{
      busy.set(target,cut?"正在抠图":"等待生成");refresh();
      let data;
      if(cut)data=await runExtensionMatting(b.images[original],BUILTIN_MATTING_TOOL.id);
      else{
        const {prompt,images}=folioInputs(b,target);
        if(!activeApiKey())throw Error("请先在设置中配置绘图 API Key。");
        const ratio=target.stage>=2?b.ratio:target.stage?"3:2":"1:1";
        const cfg={type:"ai-image",_model:state.settings.defaultImageModel,_apiType:activeApiType(),_resolution:"2k",_size:ratio,_count:1};
        normalizeAiNodeSettings(cfg);
        if(cfg._resolution.toLowerCase()!=="2k"||cfg._size!==ratio)throw Error("当前模型不支持 2K 或指定比例，请调整模型。");
        const limit=modelCatalogEntry(cfg._model,cfg._apiType)?.maxImages;
        if(limit!=null&&images.length>limit)throw Error("参考图超出当前模型上限 "+limit+" 张。");
        release=await acquireAiApiSlot("作品集");
        busy.set(target,"正在生成");refresh();
        const task=await submitGeneration(prompt,images.map(id=>b.images[id]),cfg);
        data=await fetchImageAsBase64(await pollTask(task));
      }
      if(!/^data:image\/(?:png|jpeg|jpg|webp);base64,/i.test(data))throw Error("未获得可保存的图片。");
      addVersion(target,data);
    }catch(error){messages.set(target,error.message||"操作失败");}
    finally{release?.();busy.delete(target);refresh();}
  }
  el("pfRun").onclick=()=>produce(false);
  el("folioCut").onclick=()=>produce(true);
  function gallery(ids){
    const dialog=el("pfGallery"),area=dialog.querySelector("div");area.replaceChildren();
    ids.forEach(id=>area.append(image(id)));dialog.showModal();
  }
  el("pfImage").onclick=()=>{if(view)gallery([view]);};
  function output(exporting){
    const pages=b.pages.filter(x=>x.include);
    if(!pages.length)return msg("请先添加作品页面。");
    const incomplete=pages.find(x=>!x.accepted);
    if(incomplete)return msg("请先确认「"+incomplete.title+"」或取消该页参与导出。");
    if(!exporting)return gallery(pages.map(x=>x.accepted));
    const html=['<!doctype html><html lang="zh"><meta charset="utf-8"><title>'+escapeHtml(b.name)+'</title><style>body{margin:0}img{display:block;width:100%}@page{margin:0;size:'+b.ratio.split(":").map(x=>Number(x)*20+"mm").join(" ")+'}@media print{img{height:100vh;object-fit:contain;break-after:page}img:last-child{break-after:auto}}</style><body>'];
    for(const x of pages)html.push('<img alt="'+escapeHtml(x.title)+'" src="'+escapeHtml(b.images[x.accepted])+'">');
    html.push("</body></html>");
    downloadBlob(new Blob(html,{type:"text/html;charset=utf-8"}),"Portfolio.html");
  }
  el("pfPreview").onclick=()=>output(false);
  el("pfExport").onclick=()=>output(true);
}
installIndependentFolio();

function syncBookPlanRefs() {
  for (const n of state.nodes) {
    if (!n.bookSlot) continue;
    const pin=state.bookPins?.[n.bookSlot];
    const source=pin && findNode(pin.id);
    const ref=source && !source.disabled && nodeImageReference(source);
    n.image=ref?.image || "";
    n.imageAssetId=ref?.assetId || "";
    n.bookLabel=(ref ? "已确认 · " : "待确认 · ")+n.fileName;
  }
}

function planBookRows(book, pages, roles, prompts) {
  const specs=new Map([
    ["项目封面",[[1,3],"以产品为视觉中心，留出项目名称和简短副标题的位置。"]],
    ["项目背景",[[1,3],"展示产品所处的环境与设计动机，保留说明区域。"]],
    ["用户研究",[[3],"以使用者和使用行为为主，留出研究结论区域，不虚构数据。"]],
    ["设计定位",[[1,3],"以设计关键词和产品轮廓呈现设计方向，保留文字区域。"]],
    ["草图推演",[[1,2,3],"围绕同一结构绘制工业设计草图，展示形态推演与局部探索。"]],
    ["方案展示",[[1,2,3],"展示产品主视角和辅助视角，突出比例和设计特征。"]],
    ["产品细节",[[1,2,3],"展示关键部件、接缝和操作细节的局部特写。"]],
    ["CMF 设计",[[1,2,3],"展示材质细节、表面处理与配色样本，不虚构材料参数。"]],
    ["使用场景",[[1,2,3],"展示真实使用情境、人与产品的尺度关系和自然光影。"]],
    ["结束页",[[1,3],"以简洁的产品剪影呼应封面，预留落款区域。"]]
  ]);
  const center=visibleWorldCenter();
  const startX=state.nodes.reduce((x,n)=>Math.max(x,n.x+n.w+160),center.x);
  const plans=[];
  for (const p of [...book.assets,...pages]) {
    if (p.planId && findNode(p.planId)) continue;
    const [slots,detail]=p.stage===3 ? specs.get(p.title)||[[1,2,3],""] : [[[],[1],[1,2]][p.stage],""];
    const refs=slots.map(slot=>({slot,label:roles[slot]}));
    for(const input of p.inputs){
      const n=findNode(input.id);
      if (!n || n.disabled || !nodeImageReference(n) || (p.stage===1 && input.role!==4)) continue;
      refs.push({ref:nodeImageReference(n),label:roles[input.role]});
    }
    if (!p.stage && !refs.length && !p.brief.trim()) refs.push({label:"产品原图"});
    const config={type:"ai-image",_count:1,_model:state.settings.defaultImageModel,_resolution:"2k",_size:p.stage>=2?book.ratio:p.stage?"3:2":"1:1"};
    normalizeAiNodeSettings(config);
    if (config._resolution.toLowerCase()!=="2k" || (p.stage>=2 && config._size!==book.ratio)) throw Error("默认模型不支持 2K 或所选页面比例，请先调整。");
    const label=(p.stage===3?String(pages.indexOf(p)+1).padStart(2,"0"):"资产 "+(p.stage+1))+" · "+p.title;
    const text=[prompts[p.stage],p.stage===3?p.title:"",detail,
      ...refs.map((r,i)=>"图"+(i+1)+"："+r.label),
      slots.includes(3)?"风格样板只参考版式、字体、配色和光影，不复制样板内容。":"",
      slots.includes(1)?"产品外观以白底图为准。":"",p.stage>=2?book.style:"",p.brief].filter(Boolean).join("\n");
    plans.push({p,refs,label,text,config});
  }
  const created=[];
  let y=center.y;
  for(const {p,refs,label,text,config} of plans){
    const row=[];
    let x=startX;
    function append(type,props){
      const n=addNode(type,x,y,false,{avoidOverlap:false});
      Object.assign(n,props);
      if(row.length) state.edges.push({id:uid("e"),from:{node:row.at(-1).id,port:"out"},to:{node:n.id,port:"in"},label:""});
      row.push(n);x=n.x+n.w+64;
      return n;
    }
    for(const r of refs)append("image",{fileName:r.label,bookLabel:r.label,bookSlot:r.slot,image:r.ref?.image||"",imageAssetId:r.ref?.assetId||""});
    append("text",{text,bookLabel:label});
    const ai=append("ai-image",{...config,bookLabel:label,bookRow:row.map(n=>n.id)});
    p.planId=ai.id;p.runs.push(ai.id);
    created.push(ai);y+=Math.max(480,...row.map(n=>n.h||0))+128;
  }
  syncBookPlanRefs();
  for(const ai of created) refreshAiPrompt(ai.id);
  return created;
}

function installBookStudio({roles,prompts,el,panel,step,brief,notice,populate,fingerprint,update,createDraft,getRows}) {
  const pageNames = ["项目封面","项目背景","用户研究","设计定位","草图推演","方案展示","产品细节","CMF 设计","使用场景","结束页"];
  const item = (title,stage=3) => ({id:uid("bp"),title,stage,brief:"",include:true,runs:[],inputs:[],imports:[],layers:[]});
  const fresh = () => ({assets:["白底标准图","产品六视图","风格样板"].map((t,i)=>item(t,i)),pages:[],ratio:"16:9",style:""});
  let book, current, owner, selection, timer, signature, dragging, importing, viewId;
  let knownVersions = new Set();
  const valid = () => panel.open && owner===state.activePageId && book===state.portfolioBook;
  const all = () => [...book.assets,...book.pages];
  const nodeFor = id => id && state.nodes.find(n=>n.id===id);
  const imageFor = id => nodeImageReference(nodeFor(id));
  function versions(p) {
    const ids = new Set(p.imports);
    if (p.stage<3) {
      const pin=state.bookPins?.[p.stage+1];
      if (pin) ids.add(pin.id);
    }
    for (const id of p.runs) {
      if (imageFor(id)) ids.add(id);
      for (const n of state.nodes) if (n.aiSourceNodeId===id && nodeImageReference(n)) ids.add(n.id);
    }
    return [...ids].filter(imageFor);
  }
  const approved = p => p.stage<3 ? state.bookPins?.[p.stage+1]?.id : p.accepted;
  function report(text) {
    notice.textContent=text;
    el("bkStatus").textContent=text;
  }
  const pending = p => p.runs.some(id=>taskQueueForNode(id).some(t=>!queueTaskIsSettled(t)));
  function thumb(id) {
    const img=document.createElement("img");
    img.alt="加载中";
    img.draggable=false;
    materializeReferenceImage(imageFor(id)).then(url=>{
      if (url) { img.src=url; img.alt="作品预览"; }
      else img.alt="图片不可用";
    }).catch(()=>{img.alt="读取失败";});
    return img;
  }
  function move(from,to) {
    if (from<0 || to<0 || to>=book.pages.length || from===to) return;
    book.pages.splice(to,0,book.pages.splice(from,1)[0]);
    pushHistory(); list();
  }
  function list() {
    for (const [items,box] of [[book.assets,el("bkAssets")],[book.pages,el("bkList")]]) {
      box.replaceChildren();
      items.forEach((p,i)=>{
        const b=document.createElement("button");
        b.className="bk-card";
        b.setAttribute("aria-current",String(p===current));
        const ids=versions(p), id=ids.includes(approved(p))?approved(p):ids.at(-1);
        if (id) b.append(thumb(id));
        const label=document.createElement("span");
        label.textContent=(p.stage===3?String(i+1).padStart(2,"0")+"  ":"")+p.title;
        const status=document.createElement("small");
        status.textContent=pending(p)?"生成中":!id?"待制作":id===approved(p)?"已确认":"待审核";
        if (!p.include) status.textContent+=" · 不导出";
        label.append(status); b.append(label);
        b.onclick=()=>select(p);
        if (p.stage===3) {
          b.draggable=true;
          b.ondragstart=e=>{dragging=p;e.dataTransfer.setData("text/plain",p.id);e.stopPropagation();};
          b.ondragend=()=>{dragging=null;};
          b.ondragover=e=>{if(dragging){e.preventDefault();e.stopPropagation();}};
          b.ondrop=e=>{e.preventDefault();e.stopPropagation();if(dragging)move(items.indexOf(dragging),i);dragging=null;};
        }
        box.append(b);
      });
      if (!items.length) box.textContent="添加新页，或从标准目录开始。";
    }
    const i=book.pages.indexOf(current);
    el("bkUp").disabled=i<=0;
    el("bkDown").disabled=i<0 || i===book.pages.length-1;
  }
  function refresh() {
    if (!valid()) return;
    list();
    const ids=versions(current);
    const newest=ids.filter(id=>!knownVersions.has(id)).at(-1);
    if (newest && knownVersions.size) viewId=newest;
    knownVersions=new Set(ids);
    if (!ids.includes(viewId)) viewId=ids.includes(approved(current))?approved(current):ids.at(-1);
    const picker=el("bkVersions");
    picker.replaceChildren();
    ids.forEach((id,i)=>picker.add(new Option("V"+(i+1)+(id===approved(current)?" · 已确认":""),id)));
    picker.selectedIndex=ids.indexOf(viewId);
    picker.disabled=!ids.length;
    const area=el("bkImage");
    area.replaceChildren();
    if (viewId) area.append(thumb(viewId));
    else area.textContent="在右侧导入成图，或填写设计要求并生成。";
    const busy=pending(current), last=current.runs.at(-1);
    const task=last && taskQueueForNode(last).at(-1);
    el("bkStatus").textContent=busy?"任务已入队，完成后可在此审核":task?.status==="failed"?"生成失败 · "+(task.error||"请查看任务队列"):!viewId?"尚无成图":viewId===approved(current)?"已确认 · 可切换历史版本":"待审核 · 确认前不会替换已选版本";
    el("bkRun").disabled=busy;
    el("bkRun").textContent=(viewId?"重新生成":"生成当前页")+" · 2K × 1";
    el("bkAccept").disabled=!viewId || busy;
    el("bkAccept").textContent=current.stage===3?"确认此页":"确认并继续";
    el("bkLocate").disabled=!nodeFor(viewId||last);
    el("bkName").textContent=current.title;
  }
  function rememberInputs() {
    current.inputs=getRows().filter(r=>r.select.selectedIndex===0 || r.select.selectedIndex===4)
      .map(r=>({id:r.id,role:r.select.selectedIndex}));
  }
  function select(p,initial=false) {
    if (!valid()) return;
    if (!initial) rememberInputs();
    current=p; book.current=p.id; viewId=undefined;
    knownVersions=new Set(versions(p));
    step.selectedIndex=p.stage; brief.value=p.brief;
    el("bkTitle").value=p.title; el("bkInclude").checked=p.include;
    el("bkPageTools").hidden=p.stage!==3;
    const ids=new Set(p.inputs.map(r=>r.id));
    if (initial) for(const id of selection) ids.add(id);
    populate(ids);
    for(const r of getRows()) {
      const saved=p.inputs.find(input=>input.id===r.id);
      if(saved && !r.select.selectedIndex) r.select.selectedIndex=saved.role;
    }
    refresh();
  }
  function add(title="新页面") {
    const p=item(title);
    book.pages.push(p);select(p);pushHistory();
  }
  function open() {
    owner=state.activePageId; selection=new Set(state.selected);
    book=state.portfolioBook ||= fresh();
    for (const p of book.assets) {
      const id=approved(p);
      if(id && !p.imports.includes(id)) p.imports.push(id);
    }
    el("bkProject").textContent=currentPage()?.name || "当前项目";
    el("bkStyle").value=book.style; el("bkRatio").value=book.ratio;
    select(all().find(p=>p.id===book.current)||book.assets[0],true);
    signature=watchKey();
    clearInterval(timer);
    timer=setInterval(()=>{
      if(!valid()){clearInterval(timer);if(panel.open)panel.close();return;}
      const next=watchKey();
      if(next!==signature){signature=next;refresh();}
    },900);
  }
  el("bookOpen").reviewResult=n=>{
    el("bookOpen").click();
    const p=all().find(entry=>entry.planId===n.aiSourceNodeId);
    if (!p) return report("对应页面已移除，可通过采用画布选图重新加入。");
    select(p);viewId=n.id;refresh();
  };
  function watchKey() {
    return JSON.stringify(all().map(p=>[versions(p),pending(p),approved(p)]));
  }
  panel.addEventListener("close",()=>clearInterval(timer));
  for (const event of ["keydown","paste","copy","cut","wheel","dragover","drop"]) {
    panel.addEventListener(event,e=>{
      e.stopPropagation();
      if(event==="drop" || event==="dragover")e.preventDefault();
    });
  }
  step.onchange=()=>{
    if(step.selectedIndex<3) select(book.assets[step.selectedIndex]);
    else if(book.pages.length) select(book.pages[0]);
    else add();
  };
  brief.oninput=()=>{current.brief=brief.value;markDirty();};
  el("bkStyle").oninput=e=>{book.style=e.target.value;markDirty();};
  el("bkRatio").onchange=e=>{book.ratio=e.target.value;pushHistory();};
  el("bkTitle").onchange=e=>{current.title=e.target.value.trim()||"未命名页面";e.target.value=current.title;pushHistory();refresh();};
  el("bkInclude").onchange=e=>{current.include=e.target.checked;pushHistory();list();};
  el("bkAdd").onclick=()=>add();
  el("bkPlan").onclick=()=>{
    if(!valid())return;
    rememberInputs();
    const pages=book.pages.length?book.pages:pageNames.map(t=>item(t));
    let created;
    try { created=planBookRows(book,pages,roles,prompts); }
    catch(err){report(err.message);return;}
    book.pages=pages;
    const target=created[0]||nodeFor(current.planId);
    if(!target)return;
    panel.close();
    state.selected=new Set([target.id]);
    revealCreatedNode(target);
    if(created.length)pushHistory();
    render();
    toast(created.length?"已串联 "+created.length+" 行，未提交任务。确认资产后会填入后续参考图。":"整套已搭建，已定位当前页。");
  };
  el("bkOutline").onclick=()=>{
    const extra=pageNames.filter(t=>!book.pages.some(p=>p.title===t)).map(t=>item(t));
    if(extra.length){book.pages.push(...extra);select(extra[0]);pushHistory();}
  };
  el("bkDuplicate").onclick=()=>{
    const p=JSON.parse(JSON.stringify(current));
    delete p.planId;p.id=uid("bp");p.title+=" 副本";p.imports=versions(current);p.runs=[];
    book.pages.splice(book.pages.indexOf(current)+1,0,p);select(p);pushHistory();
  };
  el("bkRemove").onclick=()=>{
    if(!confirm("从作品集移除此页？画布上的节点和图像会保留。"))return;
    const i=book.pages.indexOf(current);
    book.pages.splice(i,1);select(book.pages[i]||book.pages.at(-1)||book.assets[2]);pushHistory();
  };
  for (const [name,delta] of [["bkUp",-1],["bkDown",1]]) el(name).onclick=()=>{
    const i=book.pages.indexOf(current);move(i,i+delta);
  };
  el("bookRefs").addEventListener("change",()=>{rememberInputs();markDirty();});
  el("bkVersions").onchange=e=>{viewId=versions(current)[e.target.selectedIndex];refresh();};
  el("bkRun").onclick=()=>{
    if (!valid() || pending(current)) return;
    createDraft(true);
    if (notice.textContent) el("bkStatus").textContent=notice.textContent;
  };
  el("bkLocate").onclick=()=>{
    const n=nodeFor(viewId||current.runs.at(-1));
    if(n){panel.close();state.selected=new Set([n.id]);revealCreatedNode(n);render();}
  };
  el("bkAccept").onclick=()=>{
    if(!valid() || !imageFor(viewId) || pending(current))return;
    if(current.stage===3){current.accepted=viewId;pushHistory();refresh();return;}
    const slot=current.stage+1;
    const pins=state.bookPins ||= {};
    if(slot===1 && pins[1] && (pins[1].id!==viewId || pins[1].key!==fingerprint(imageFor(viewId)))){
      delete pins[2];delete pins[3];
    }
    pins[slot]={id:viewId,key:fingerprint(imageFor(viewId))};
    if (typeof syncBookPlanRefs==="function") {syncBookPlanRefs();render();}
    if(!current.imports.includes(viewId))current.imports.push(viewId);
    if(slot<3)select(book.assets[slot]);
    else if(book.pages.length)select(book.pages[0]);
    else {book.pages.push(item("项目封面"));select(book.pages[0]);}
    pushHistory();
  };
  function adopt(id) {
    if(!current.imports.includes(id))current.imports.push(id);
    viewId=id;pushHistory();refresh();
  }
  el("bkUse").onclick=()=>{
    const ids=[...selection].filter(imageFor);
    if(ids.length!==1)return notice.textContent="请先在画布只选中一张成图，再打开作品集。";
    adopt(ids[0]);
  };
  for (const name of ["bkImport","bkRef"]) el(name).onclick=()=>{
    importing=name;el("bkFile").click();
  };
  el("bkFile").onchange=async e=>{
    const file=e.target.files[0],target=current,mode=importing;
    e.target.value="";
    if(!file || !/^image\/(png|jpeg|webp)$/.test(file.type))return;
    try {
      const data=await new Promise((resolve,reject)=>{
        const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(file);
      });
      const img=new Image();img.src=data;await img.decode();
      if(!valid()||target!==current)return;
      const pos=visibleWorldCenter(),n=addNode("image",pos.x,pos.y,false);
      Object.assign(n,{image:data,fileName:file.name,mime:file.type});
      if(mode==="bkImport")adopt(n.id);
      else {
        rememberInputs();current.inputs.push({id:n.id,role:current.stage?4:0});
        select(current,true);pushHistory();
      }
      render();
    } catch {notice.textContent="图片读取失败，请检查文件。";}
  };
  function outputIds() {
    const pages=book.pages.filter(p=>p.include);
    if(!pages.length)throw Error("请先添加需要导出的作品页面。");
    const missing=pages.find(p=>!imageFor(p.accepted));
    if(missing)throw Error("请先确认「"+missing.title+"」的成图，或取消该页参与导出。");
    return pages.map(p=>({title:p.title,ref:imageFor(p.accepted)}));
  }
  el("bkImage").onclick=()=>{
    if(!imageFor(viewId))return;
    const gallery=el("bkGallery"),area=gallery.querySelector("div");
    area.replaceChildren(thumb(viewId));
    gallery.showModal();
  };
  el("bkPreview").onclick=()=>{
    const gallery=el("bkGallery"),area=gallery.querySelector("div");
    area.replaceChildren();
    for(const p of book.pages.filter(p=>p.include)){
      const title=document.createElement("h3");title.textContent=p.title+(imageFor(p.accepted)?"":" · 待确认");
      area.append(title);if(imageFor(p.accepted))area.append(thumb(p.accepted));
    }
    if(!area.childElementCount)area.textContent="暂无参与导出的页面。";
    gallery.showModal();
  };
  el("bkExport").onclick=async()=>{
    const button=el("bkExport");button.disabled=true;
    try {
      const pages=outputIds(),parts=['<!doctype html><html lang="zh"><meta charset="utf-8"><title>作品集</title><style>body{margin:0}img{display:block;width:100%}@page{margin:0;size:'+book.ratio.split(":").map(v=>Number(v)*20+"mm").join(" ")+'}@media print{img{height:100vh;object-fit:contain;break-after:page}img:last-child{break-after:auto}}</style><body>'];
      for(const p of pages){
        const data=await materializeReferenceImage(p.ref);
        if(!/^data:image\/(png|jpeg|webp|jpg);base64,/i.test(data))throw Error("无法嵌入「"+p.title+"」的图片。");
        parts.push('<img alt="'+escapeHtml(p.title)+'" src="'+escapeHtml(data)+'">');
      }
      parts.push("</body></html>");
      downloadBlob(new Blob(parts,{type:"text/html;charset=utf-8"}),"Portfolio.html");
      report("已请求导出 "+pages.length+" 页。打开 HTML 后可打印为 PDF。");
    } catch(err){report(err.message);}
    finally{button.disabled=false;}
  };
  return {open,refresh,prompt:stage=>stage>=2?[stage===3?current.title:"",book.style].filter(Boolean).join("\n"):"",
    record(ai){rememberInputs();current.runs.push(ai.id);viewId=undefined;}};
}

;(() => {
  const el = id => document.getElementById(id);
  const panel = el("bookPanel");
  if (!panel) return;
  const step = el("bookStep"), notice = el("bookNotice"), brief = el("bookBrief");
  const prompts = [
    "生成单件产品白底标准图，完整展示主体，准确保留造型、材质、颜色和细节。",
    "依据已确认白底图，在一张横图中按三列两行排列正、左、右、背、俯、仰六个正交视图。统一比例、白底、无文字。",
    "设计作品集风格样板页，突出产品，建立统一的色彩、光影、网格和留白，为后期标题留出空间。",
    "设计同系列作品集内页，延续样板页的配色、光影、网格与留白，按本页主题调整构图。"
  ];
  const roles = ["主体外观", "已确认白底图", "结构六视图", "风格样板", "构图参考", "忽略"];
  let rows = [], page, studio;
  const slots = [1,2,3];
  function fingerprint(ref) {
    if (ref.assetId) return "asset:" + ref.assetId;
    const data = ref.image || "";
    let hash = 2166136261;
    for (let i=0; i<data.length; i++) hash = Math.imul(hash ^ data.charCodeAt(i), 16777619);
    return data.length + ":" + hash;
  }
  function chosen() {
    if (page !== state.activePageId) { panel.close(); return null; }
    const active = rows.filter(r => r.select.selectedIndex !== 5);
    for (const row of active) {
      const live = nodeImageReference(state.nodes.find(n => n.id === row.id && !n.disabled));
      if (!live || fingerprint(live) !== fingerprint(row.ref)) {
        notice.textContent = "参考图已变化，请重新打开面板核对。";
        return null;
      }
    }
    for (const slot of slots) {
      if (active.filter(r => r.select.selectedIndex === slot).length > 1) {
        notice.textContent = roles[slot] + "只能选择一张，请把旧图改为忽略。";
        return null;
      }
    }
    return active;
  }
  el("bookSave").onclick = () => {
    const active = chosen();
    if (!active) return;
    const pins = {};
    for (const row of active) {
      const slot = row.select.selectedIndex;
      if (slots.includes(slot)) pins[slot] = {id:row.id, key:fingerprint(row.ref)};
    }
    const previous = state.bookPins || {};
    const changed = previous[1] && (previous[1].id !== pins[1]?.id || previous[1].key !== pins[1]?.key);
    if (changed) for (const slot of [2,3]) {
      if (pins[slot] && previous[slot]?.id === pins[slot].id) delete pins[slot];
    }
    state.bookPins = pins;
    if (typeof syncBookPlanRefs==="function") {syncBookPlanRefs();render();}
    pushHistory();
    populate(studio ? new Set(rows.map(r=>r.id)) : state.selected);
    studio?.refresh();
    notice.textContent = changed ? "白底图已变更。旧六视图和样板已解除绑定，请重新确认，原图仍在画布。" : "已保存项目参考图 " + Object.keys(pins).length + " 张。";
  };
  el("bookCut").onclick = () => {
    const active = chosen();
    if (!active) return;
    const white = active.find(r => r.select.selectedIndex === 1);
    if (!white) return notice.textContent = "请先指定已确认白底图。";
    const src = state.nodes.find(n => n.id === white.id);
    panel.close();
    addBuiltinToolNode(BUILTIN_MATTING_TOOL, src.x + src.w + 48, src.y, [src.id]);
  };
  function update() {
    el("bookHint").textContent = prompts[step.selectedIndex];
    notice.textContent = "生成将提交一次绘图任务。仅创建节点不扣费。";
  }
  step.onchange = update;
  el("bookOpen").onclick = () => {
    if (page !== state.activePageId) { step.selectedIndex = 0; brief.value = ""; }
    page = state.activePageId;
    if (!studio) populate();
    panel.showModal();
    studio?.open();
  };
  function populate(selected = state.selected) {
    update();
    const pins = state.bookPins || {};
    const assigned = new Map();
    const stale = [];
    for (const slot of slots) {
      const pin = pins[slot];
      if (!pin) continue;
      const node = state.nodes.find(n => n.id === pin.id && !n.disabled);
      const ref = node && nodeImageReference(node);
      if (!ref || fingerprint(ref) !== pin.key || stale.includes(1)) stale.push(slot);
      else assigned.set(pin.id,slot);
    }
    if (stale.length) notice.textContent = "请重新确认：" + stale.map(i => roles[i]).join("、");
    const list = el("bookRefs");
    list.replaceChildren();
    rows = state.nodes.filter(n => (assigned.has(n.id) || selected.has(n.id)) && !n.disabled && nodeImageReference(n))
      .sort((a,b) => a.x-b.x || a.y-b.y).map((n,i) => {
        const ref = nodeImageReference(n);
        const label = document.createElement("label"), img = document.createElement("img");
        const select = document.createElement("select");
        roles.forEach(role => select.add(new Option(role,role)));
        select.selectedIndex = assigned.get(n.id) || 0;
        img.alt = "图 " + (i+1);
        materializeReferenceImage(ref).then(src => { if (src && img.isConnected) img.src = src; }).catch(() => {});
        label.append(img, n.fileName || n.title || img.alt, select);
        list.append(label);
        return {ref,select,id:n.id};
      });
    if (!rows.length) list.textContent = "点击上方「上传参考图」，也可以在画布选图后打开工作台。";
  }
  panel.addEventListener("close", () => { rows = []; el("bookRefs").replaceChildren(); });
  for (const id of ["portfolioBtn","portfolioOpenBtn"]) el(id).addEventListener("click", () => panel.close(), true);
  el("bookCreate").onclick = () => createDraft(false);
  function createDraft(run) {
    const stage = step.selectedIndex;
    const active = chosen();
    if (!active) return;
    const refs = active.filter(r => {
      const role = r.select.selectedIndex;
      if (stage === 0) return role === 0 || role === 4;
      if (stage === 1) return role === 1 || role === 4;
      return true;
    });
    const has = index => refs.some(r => r.select.selectedIndex === index);
    if (page !== state.activePageId) return panel.close();
    if (stage && !has(1)) return notice.textContent = "请将满意的产品图标为「已确认白底图」。";
    if (stage === 3 && !has(3)) return notice.textContent = "请选择一张风格样板，保持系列统一。";
    if (!stage && !has(0) && !brief.value.trim()) return notice.textContent = "请提供主体图或产品描述。";
    const config = {_model:state.settings.defaultImageModel, type:"ai-image", _resolution:"2k", _size:stage ? "3:2" : "1:1"};
    normalizeAiNodeSettings(config);
    if (config._resolution.toLowerCase() !== "2k") return notice.textContent = "请先在设置中选择支持 2K 的默认模型。";
    if (run && !activeApiKey()) return notice.textContent = "请先在画布设置中配置绘图 API Key。";
    if (studio && stage >= 2) {
      config._size = el("bkRatio").value;
      normalizeAiNodeSettings(config);
      if (config._size !== el("bkRatio").value) return notice.textContent = "当前模型不支持该比例，请调整比例或切换模型。";
    }
    const center = visibleWorldCenter();
    let x = center.x;
    // 独立引用，避免把原图上游的文案、图片带进本次任务。
    const sources = refs.map(({ref,select}) => {
      const copy = addNode("image", x, center.y, false);
      Object.assign(copy,{image:ref.image,imageAssetId:ref.assetId,fileName:select.value});
      x = copy.x + copy.w + 48;
      return copy;
    });
    const instruction = addNode("text",x,center.y,false);
    instruction.text = [prompts[stage], ...refs.map(({select},i) => "图"+(i+1)+"："+select.value),
      refs.length ? "主体外观以产品图为准，风格和构图参考不改变产品造型。" : "",studio?.prompt(stage),brief.value.trim()].filter(Boolean).join("\n");
    const ai = addNode("ai-image",instruction.x+instruction.w+48,center.y,false);
    Object.assign(ai,config,{_count:1});
    const chain = [...sources,instruction,ai];
    for (let i=1; i<chain.length; i++) {
      state.edges.push({id:uid("e"),from:{node:chain[i-1].id,port:"out"},to:{node:chain[i].id,port:"in"},label:""});
    }
    refreshAiPrompt(ai.id);
    studio?.record(ai,active);
    if (!run) { panel.close(); revealCreatedNode(ai); }
    pushHistory();
    render();
    if (run) {
      const ok = enqueueAiNode(ai.id,"image-node");
      notice.textContent = ok ? "已提交一项任务，生成后请审核。" : "未能入队，请检查画布任务面板。";
      studio.refresh();
    }
  }
  if (typeof installBookStudio === "function") studio = installBookStudio({
    roles,prompts,el,panel,step,brief,notice,populate,fingerprint,update,createDraft,getRows:()=>rows
  });
})();
