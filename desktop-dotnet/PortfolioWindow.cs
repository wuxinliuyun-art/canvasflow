using System.IO;
using System.Text.Json;
using System.Windows;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

namespace CanvasFlow.Desktop;

internal sealed class PortfolioWindow : Window
{
    private readonly WebView2 _view=new();
    private readonly string _root;
    private readonly string _contentRoot;
    private readonly DesktopApi _api;
    private readonly Action _focusCanvas;
    private readonly Func<Task<string>> _drawingSettings;
    private readonly Func<string,Task<string>> _generate;
    private readonly PortfolioStore _store;
    private TaskCompletionSource<bool>? _flush;
    private bool _closing;
    private bool _ready;
    private bool _dark;
    internal PortfolioWindow(string root,string contentRoot,DesktopApi api,PortfolioStore store,bool dark,Action focusCanvas,Func<Task<string>> drawingSettings,Func<string,Task<string>> generate)
    {
        _root=root;_contentRoot=contentRoot;_api=api;_store=store;_dark=dark;_focusCanvas=focusCanvas;_drawingSettings=drawingSettings;_generate=generate;
        Title="CanvasFlow 作品集";Width=1440;Height=940;MinWidth=1000;MinHeight=680;
        WindowStartupLocation=WindowStartupLocation.CenterScreen;Content=_view;
        Loaded+=async(_,_)=>{if(_ready)return;try{await InitializeAsync();}catch(Exception error){System.Windows.MessageBox.Show(this,"作品集加载失败："+error.Message);}};
        Closing+=async(_,e)=>{
            if(_closing)return;e.Cancel=true;
            try {await FlushAsync();Hide();}catch(Exception error){System.Windows.MessageBox.Show(this,"作品集未成功保存："+error.Message);}
        };
    }
    internal void ShowAndActivate(){if(WindowState==WindowState.Minimized)WindowState=WindowState.Normal;Show();Activate();}
    internal async Task ApplyThemeAsync(bool dark){_dark=dark;if(_ready)await _view.ExecuteScriptAsync($"document.documentElement.classList.toggle('theme-dark', {dark.ToString().ToLowerInvariant()});");}
    private async Task InitializeAsync()
    {
        var environment=await CoreWebView2Environment.CreateAsync(null,Path.Combine(_root,"data","portfolio-webview"));
        await _view.EnsureCoreWebView2Async(environment);
        _view.CoreWebView2.SetVirtualHostNameToFolderMapping("canvasflow-portfolio.local",_contentRoot,CoreWebView2HostResourceAccessKind.DenyCors);
        _view.CoreWebView2.Settings.IsPasswordAutosaveEnabled=false;
        _view.CoreWebView2.Settings.IsGeneralAutofillEnabled=false;
        _view.CoreWebView2.NavigationStarting+=(_,e)=>{if(!e.Uri.StartsWith("https://canvasflow-portfolio.local/portfolio/",StringComparison.OrdinalIgnoreCase))e.Cancel=true;};
        _view.CoreWebView2.NewWindowRequested+=(_,e)=>{e.Handled=true;};
        _view.CoreWebView2.AddWebResourceRequestedFilter("https://canvasflow-portfolio-images.local/api/portfolio/*",CoreWebView2WebResourceContext.All);
        _view.CoreWebView2.WebResourceRequested+=(_,e)=>{
            try {
                var uri=new Uri(e.Request.Uri);
                if(uri.Host != "canvasflow-portfolio-images.local")throw new IOException("无效图片域名");
                if(uri.AbsolutePath is not "/api/portfolio/ref-image" and not "/api/portfolio/data-image")throw new IOException("无效图片接口");
                var pair=uri.Query.TrimStart('?').Split('&').FirstOrDefault(x=>x.StartsWith("path=")) ?? "path=";
                var file=Uri.UnescapeDataString(pair[5..]);
                e.Response=environment.CreateWebResourceResponse(new MemoryStream(_store.ReadImage(file)),200,"OK","Content-Type: "+PortfolioStore.Mime(file)+"\nCache-Control: no-store\nAccess-Control-Allow-Origin: https://canvasflow-portfolio.local");
            } catch {e.Response=environment.CreateWebResourceResponse(new MemoryStream(),404,"Not Found","Content-Type: text/plain");}
        };
        _view.CoreWebView2.WebMessageReceived+=async(_,e)=>{
            if(!e.Source.StartsWith("https://canvasflow-portfolio.local/portfolio/",StringComparison.OrdinalIgnoreCase))return;
            try {
                using var doc=JsonDocument.Parse(e.WebMessageAsJson);var msg=doc.RootElement;
                if(msg.GetProperty("type").GetString()=="portfolio:return") {
                    Hide();_focusCanvas();
                    _view.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new{id=msg.GetProperty("id").GetString(),result=new{ok=true}}));
                    return;
                }
                if(msg.GetProperty("type").GetString()=="portfolio:flushed") {
                    if(msg.TryGetProperty("error",out var error))_flush?.TrySetException(new IOException(error.GetString()));
                    else _flush?.TrySetResult(true);return;
                }
                var id=msg.GetProperty("id").GetString();
                try {
                    if(msg.GetProperty("type").GetString()=="portfolio:choose-folder") {
                        var purpose=msg.GetProperty("purpose").GetString();
                        var current=msg.TryGetProperty("currentPath",out var currentElement)?currentElement.GetString():null;
                        var dialog=new Microsoft.Win32.OpenFolderDialog { Title=purpose=="import"?"选择旧作品集工具文件夹（包含 data/state.json）":"选择参考图库文件夹", Multiselect=false };
                        if(!string.IsNullOrWhiteSpace(current) && Directory.Exists(current))dialog.InitialDirectory=current;
                        var chosen=dialog.ShowDialog(this)==true;
                        _view.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new{id,result=new{cancelled=!chosen,path=chosen?dialog.FolderName:""}}));
                        return;
                    }
                    var path=msg.GetProperty("path").GetString() ?? "";var method=msg.GetProperty("method").GetString() ?? "GET";var body=msg.GetProperty("body").GetString() ?? "";
                    if(body.Length>180*1024*1024)throw new IOException("请求过大");
                    DesktopApiResponse response;
                    if(path=="/api/portfolio/drawing-settings")response=new DesktopApiResponse(200,await _drawingSettings());
                    else if(path=="/api/portfolio/host-generate")response=new DesktopApiResponse(200,await _generate(body));
                    else if(path.StartsWith("/api/portfolio/",StringComparison.Ordinal))response=await Task.Run(()=>_store.Handle(method,path["/api/portfolio".Length..].Split('?')[0],body));
                    else if(path is "/api/generate" or "/api/agtoken/generate" or "/api/agtoken/edits" or "/api/download-image" || path.StartsWith("/api/task/",StringComparison.Ordinal))response=await _api.HandleAsync(method,path,body,"",CancellationToken.None);
                    else throw new IOException("作品集不允许调用该接口");
                    _view.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new{id,result=new{status=response.Status,body=response.Body}}));
                }catch(Exception error){_view.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new{id,error=error.Message}));}
            }catch(Exception error){System.Diagnostics.Debug.WriteLine(error);}
        };
        await _view.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync("""
        (()=>{
          let sequence=0;const pending=new Map();
          window.chrome.webview.addEventListener('message',event=>{const m=event.data;const request=pending.get(m.id);if(!request)return;pending.delete(m.id);clearTimeout(request.timer);if(m.error)request.reject(new Error(m.error));else request.resolve(m.result);});
          const returnToCanvas=()=>new Promise((resolve,reject)=>{
            const id='portfolio_'+(++sequence);const timer=setTimeout(()=>{pending.delete(id);reject(new Error('返回画布超时'));},15000);
            pending.set(id,{resolve,reject,timer});window.chrome.webview.postMessage({type:'portfolio:return',id});
          });
          const choosePortfolioFolder=(purpose,currentPath='')=>new Promise((resolve,reject)=>{
            const id='portfolio_'+(++sequence);const timer=setTimeout(()=>{pending.delete(id);reject(new Error('选择文件夹超时'));},600000);
            pending.set(id,{resolve,reject,timer});window.chrome.webview.postMessage({type:'portfolio:choose-folder',id,purpose,currentPath});
          });
          window.portfolioHost={
            getDrawingSettings:async()=>JSON.parse((await window.portfolioHost.apiRequest('/api/portfolio/drawing-settings')).body),
            generatePortfolio:async(args)=>{const response=await window.portfolioHost.apiRequest('/api/portfolio/host-generate',{method:'POST',body:JSON.stringify(args)});if(response.status!==200)throw new Error(response.body);return JSON.parse(response.body);},
            choosePortfolioFolder,imageOrigin:'https://canvasflow-portfolio-images.local',returnToCanvas,apiRequest:(path,options={})=>new Promise((resolve,reject)=>{
            const id='portfolio_'+(++sequence);const timer=setTimeout(()=>{pending.delete(id);reject(new Error('作品集请求超时'));},960000);
            pending.set(id,{resolve,reject,timer});window.chrome.webview.postMessage({type:'portfolio:request',id,path,method:options.method || 'GET',body:options.body || ''});
          })};
        })();
        """);
        _view.NavigationCompleted+=async(_,e)=>{if(e.IsSuccess){_ready=true;await ApplyThemeAsync(_dark);}};
        _view.Source=new Uri("https://canvasflow-portfolio.local/portfolio/index.html?v=20261201-portfolio-fix1");
    }
    internal async Task FlushAsync()
    {
        if(!_ready)return;
        _flush=new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        await _view.ExecuteScriptAsync("Promise.resolve(window.portfolioFlush?.()).then(()=>window.chrome.webview.postMessage({type:'portfolio:flushed'})).catch(e=>window.chrome.webview.postMessage({type:'portfolio:flushed',error:e.message}));");
        await _flush.Task.WaitAsync(TimeSpan.FromSeconds(15));
    }
    internal async Task<bool> IsBusyAsync()=>_ready && await _view.ExecuteScriptAsync("Boolean(window.portfolioBusy?.())")=="true";
    internal void Shutdown(){_closing=true;Close();_view.Dispose();}
}
