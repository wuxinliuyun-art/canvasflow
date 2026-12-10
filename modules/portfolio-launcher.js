(() => {
  'use strict';
  window.canvasflowPortfolio = {
    settings: () => ({apiType:activeApiType(),model:state.settings.defaultImageModel,resolution:state.settings.defaultResolution,quality:state.settings.quality || 'medium',concurrency:aiGenerationConcurrency()}),
    generate: async args => {
      const release = await acquireAiApiSlot('作品集');
      try {
        const config=window.canvasflowPortfolio.settings();
        const node={_apiType:config.apiType,_model:config.model,_resolution:config.resolution,_quality:config.quality,_size:args.aspect_ratio || '3:4',_count:1};
        const task=await submitGeneration(args.prompt,args.images || [],node);
        return {urls:await pollTask(task,null,true)};
      } finally { release(); }
    }
  };
  window.chrome?.webview?.addEventListener('message',async event=>{
    const message=event.data;
    if(message?.type!=='portfolio:generate')return;
    try {
      const result=await window.canvasflowPortfolio.generate(message.args);
      window.chrome.webview.postMessage({type:'portfolio:generate-result',requestId:message.requestId,result:JSON.stringify(result)});
    } catch(error) {window.chrome.webview.postMessage({type:'portfolio:generate-result',requestId:message.requestId,error:error.message});}
  });
  let popup;
  const button=document.querySelector('#portfolioBtn');
  button?.addEventListener('click', async()=>{
    try {
      if (window.canvasflowDesktop?.openPortfolioWindow) {await window.canvasflowDesktop.openPortfolioWindow();return;}
      if(popup && !popup.closed){popup.focus();return;}
      popup=window.open('/portfolio/index.html','canvasflow-portfolio','width=1440,height=940');
      if(!popup)throw new Error('请允许打开作品集窗口');
    }catch(error){window.alert('无法打开作品集：'+error.message);}
  });
  window.addEventListener('message',event=>{
    if(!popup || event.source!==popup || event.origin!==location.origin)return;
    if(event.data?.type==='portfolio:request') {
      const request=event.data;
      Promise.resolve(request.action==='settings' ? window.canvasflowPortfolio.settings() : window.canvasflowPortfolio.generate(request.args)).then(result=>popup.postMessage({type:'portfolio:response',id:request.id,result},location.origin)).catch(error=>popup.postMessage({type:'portfolio:response',id:request.id,error:error.message},location.origin));
      return;
    }
    if(event.data?.type==='portfolio:return'){window.focus();return;}
    if(event.data?.type!=='portfolio:ready')return;
    // 仅传给本次打开的同源作品集窗口，凭据只保留在内存。
    popup.postMessage({type:'portfolio:context',credentials:{apimart:state.settings.apiKey || '',agtoken:state.settings.agtokenApiKey || ''},dark:state.settings.theme==='dark'},location.origin);
  });
})();
