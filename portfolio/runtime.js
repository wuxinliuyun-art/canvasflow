(() => {
  'use strict';
  const prefix = '/api/portfolio';
  let credentials = {};
  const ready = !window.portfolioHost && !window.canvasflowDesktop && window.opener ? new Promise(resolve => {
    const receive = event => {
      if (event.source !== window.opener || event.origin !== location.origin || event.data?.type !== 'portfolio:context') return;
      credentials = event.data.credentials || {};
      document.documentElement.classList.toggle('theme-dark', event.data.dark === true);
      window.removeEventListener('message', receive); resolve();
    };
    window.addEventListener('message', receive);
    window.opener.postMessage({type:'portfolio:ready'}, location.origin);
    setTimeout(resolve, 5000);
  }) : Promise.resolve();
  async function transport(path, method = 'GET', body, apiType = '') {
    await ready;
    const options = {method, body: body === undefined ? '' : JSON.stringify(body)};
    const host = window.portfolioHost || window.canvasflowDesktop;
    if (host) {
      const result = await host.apiRequest(path, options);
      const value = typeof result.body === 'string' ? JSON.parse(result.body || '{}') : result.body;
      if (result.status < 200 || result.status >= 300 || value?.error) throw new Error(value?.error?.message || value?.error || '请求失败：' + result.status);
      return value;
    }
    const headers = {'Content-Type':'application/json'};
    const key = credentials[apiType];
    if (key) headers['X-CanvasFlow-Api-Key'] = key;
    if (key && body && path === '/api/generate') options.body = JSON.stringify({...body,_apiKey:key});
    const response = await fetch(path, {...options, body: method === 'GET' ? undefined : options.body, headers});
    const value = await response.json();
    if (!response.ok || value?.error) throw new Error(value?.error?.message || value?.error || '请求失败：' + response.status);
    return value;
  }
  let nextRequest=0;
  const mainRequests=new Map();
  window.addEventListener('message',event=>{
    if(event.source!==window.opener || event.origin!==location.origin || event.data?.type!=='portfolio:response')return;
    const item=mainRequests.get(event.data.id);if(!item)return;
    mainRequests.delete(event.data.id);clearTimeout(item.timer);
    if(event.data.error)item.reject(new Error(event.data.error));else item.resolve(event.data.result);
  });
  function requestMain(action,args) {
    if(!window.opener || window.opener.closed)throw new Error('请从 CanvasFlow 主画布打开作品集');
    return new Promise((resolve,reject)=>{const id=++nextRequest;const timer=setTimeout(()=>{mainRequests.delete(id);reject(new Error('主画布请求超时'));},960000);mainRequests.set(id,{resolve,reject,timer});window.opener.postMessage({type:'portfolio:request',id,action,args},location.origin);});
  }
  async function drawingSettings() {
    const host=window.portfolioHost || window.canvasflowDesktop;
    if(host?.getDrawingSettings)return host.getDrawingSettings();
    return requestMain('settings');
  }
  async function generate(a) {
    if (!String(a.prompt || '').trim()) throw new Error('提示词不能为空');
    const images = await Promise.all((a.reference_image_paths || []).map(path => transport(prefix + '/read-image','POST',{path}).then(x=>x.dataUrl)));
    const sharedHost=window.portfolioHost || window.canvasflowDesktop;
    if(sharedHost?.generatePortfolio || window.opener) {
      const result=sharedHost?.generatePortfolio ? await sharedHost.generatePortfolio({...a,images}) : await requestMain('generate',{...a,images});
      const output=await Promise.all((result.urls || []).map(async url=>url.startsWith('data:image/')?url:(await transport('/api/download-image','POST',{imageUrl:url})).base64));
      if(!output.length || output.some(url=>!url?.startsWith('data:image/')))throw new Error('生成结果下载失败');
      return {images:output,text:'生成完成'};
    }
    const apiType = a.apiType || 'agtoken';
    const model = a.model || 'gpt-image-2.5-flare';
    let urls;
    if (apiType === 'agtoken') {
      const body = {model,prompt:a.prompt,n:Math.max(1,Math.min(4,a.n || 1)),size:a.resolution || '1k',aspect_ratio:a.aspect_ratio || '3:4',response_format:'url'};
      if (a.quality && model.startsWith('gpt-image')) body.quality = a.quality;
      if (images.length) body.images = images;
      const result = await transport(images.length ? '/api/agtoken/edits' : '/api/agtoken/generate','POST',body,'agtoken');
      urls = (result.data || []).map(x=>x.b64_json ? (x.b64_json.startsWith('data:') ? x.b64_json : 'data:image/png;base64,' + x.b64_json) : x.url).filter(Boolean);
    } else {
      const ext = /^gpt-image-(2\.[56])-(flare|sunburst)$/.exec(model);
      const body = {model:ext ? `gpt-image-${ext[1]}-ext` : model,prompt:a.prompt,n:Math.max(1,Math.min(4,a.n || 1)),size:a.aspect_ratio || '3:4',resolution:String(a.resolution || '1k').toUpperCase()};
      if (ext) body.version=ext[2];
      if (a.quality && model.startsWith('gpt-image')) body.quality=a.quality;
      if (images.length) body.image_urls=images;
      const result = await transport('/api/generate','POST',body,'apimart');
      const id = result.data?.id || result.data?.[0]?.task_id;
      if (!id) throw new Error('生成响应缺少任务号');
      for (let attempt=0;attempt<180;attempt++) {
        await new Promise(r=>setTimeout(r,3000));
        const task = await transport('/api/task/'+encodeURIComponent(id),'GET',undefined,'apimart');
        if (['failed','error','cancelled'].includes(task.data?.status)) throw new Error(task.data?.error?.message || '绘图任务失败');
        if (task.data?.status === 'completed') { urls=(task.data.result?.images || []).map(x=>Array.isArray(x.url)?x.url[0]:x.url).filter(Boolean); break; }
      }
    }
    if (!urls?.length) throw new Error('生成未返回图片，或任务查询超时；请勿立即重复付费提交');
    const output=await Promise.all(urls.map(async url => {
      if (url.startsWith('data:image/')) return url;
      const result = await transport('/api/download-image','POST',{imageUrl:url});
      if (!result.base64?.startsWith('data:image/')) throw new Error('生成结果下载失败');
      return result.base64;
    }));
    return {images:output,text:'生成完成'};
  }
  window.portfolioRuntime={
    drawingSettings,
    imageUrl:(kind,path) => (window.portfolioHost?.imageOrigin || '') + prefix + '/' + kind + '?path=' + encodeURIComponent(path),
    chooseFolder:async (purpose,currentPath='') => {
      const host=window.portfolioHost || window.canvasflowDesktop;
      if (!host?.choosePortfolioFolder) throw new Error('选择文件夹需要使用新版 CanvasFlow 桌面版');
      return host.choosePortfolioFolder(purpose,currentPath);
    },
    returnToCanvas:async () => {
      const host=window.portfolioHost || window.canvasflowDesktop;
      if (host?.returnToCanvas) { await host.returnToCanvas(); return; }
      if (window.opener && !window.opener.closed) {
        window.opener.postMessage({type:'portfolio:return'},location.origin);
        window.opener.focus(); window.close(); return;
      }
      location.assign('/');
    },
    request:async (path,opts={}) => {
    const body=opts.body ? JSON.parse(opts.body) : undefined;
    if (path === '/api/generate') return generate(body || {});
    if (path === '/api/canvasflow-status') return {serviceReachable:true,service:'CanvasFlow 内置',mode:'desktop',needsApiKey:false};
    return transport(prefix + path.slice(4),opts.method || 'GET',body);
  }};
  window.addEventListener('message',event=>{
    if (event.source === window.opener && event.origin === location.origin && event.data?.type === 'portfolio:flush') {
      Promise.resolve(window.portfolioFlush?.()).then(()=>window.opener?.postMessage({type:'portfolio:flushed'},location.origin));
    }
  });
})();
