using System.IO;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace CanvasFlow.Desktop;

// Windows 内进程存储，不监听端口，不启动 Node。数据隔离在 data/portfolio。
internal sealed class PortfolioStore
{
    private readonly string _root;
    private readonly Func<string> _contentRoot;
    private readonly object _gate = new();
    private string StateFile => Path.Combine(_root, "state.json");
    private string RefRoot => Path.Combine(_root, "refs");
    private static readonly Dictionary<string,string> Folders = new() {
        ["style"]="00 风格参考",["cover"]="01 封面",["intro"]="02 自我介绍",["toc"]="03 目录",["market"]="04 市场调研",["user"]="05 用户调研",["mood"]="06 意向图",["sketch"]="07 草图",["render"]="08 整体效果",["detail"]="09 细节图",["cmf"]="10 配色图",["scene"]="11 场景图",["backcover"]="12 封底"
    };
    private static bool IsImage(string file) => new[]{".png",".jpg",".jpeg",".webp",".gif"}.Contains(Path.GetExtension(file).ToLowerInvariant());
    public static string Mime(string file) => Path.GetExtension(file).ToLowerInvariant() switch {".jpg" or ".jpeg"=>"image/jpeg",".webp"=>"image/webp",".gif"=>"image/gif",_=>"image/png"};
    private static bool Within(string file,string root) => file.Equals(root,StringComparison.OrdinalIgnoreCase) || file.StartsWith(root.TrimEnd(Path.DirectorySeparatorChar)+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase);
    private static string SafeFile(string file,string root)
    {
        var full=Path.GetFullPath(file); var basePath=Path.GetFullPath(root);
        if(!Within(full,basePath)) throw new IOException("路径超出作品集授权目录");
        var current=full;
        while(true) {
            if((File.GetAttributes(current)&FileAttributes.ReparsePoint)!=0) throw new IOException("不允许通过链接访问文件");
            if(current.Equals(basePath,StringComparison.OrdinalIgnoreCase))break;
            current=Path.GetDirectoryName(current) ?? throw new IOException("无效路径");
        }
        return full;
    }
    public PortfolioStore(string root,Func<string> contentRoot)
    {
        _root=Path.Combine(root,"data","portfolio");_contentRoot=contentRoot;
        foreach(var dir in new[]{"pages","products","backups","exports","refs"})Directory.CreateDirectory(Path.Combine(_root,dir));
        foreach(var name in Folders.Values)Directory.CreateDirectory(Path.Combine(RefRoot,name));
    }
    private static JsonObject Sanitize(JsonNode? value)
    {
        if(value is not JsonObject obj || obj["settings"] is not JsonObject settings || obj["products"] is not JsonArray)throw new IOException("作品集数据不完整");
        foreach(var key in new[]{"apiKey","apimartApiKey","agtokenApiKey","canvasflowUrl"})settings.Remove(key);
        return obj;
    }
    private JsonObject Load()
    {
        var file=File.Exists(StateFile)?StateFile:Path.Combine(_contentRoot(),"portfolio","default-state.json");
        var state=Sanitize(JsonNode.Parse(File.ReadAllText(file,Encoding.UTF8)));
        if(!File.Exists(StateFile))state["refLibrary"]!["rootPath"]=RefRoot;
        return state;
    }
    private static void Atomic(string file,byte[] bytes)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(file)!);
        var tmp=file+"."+Guid.NewGuid().ToString("N")+".tmp";
        try{File.WriteAllBytes(tmp,bytes);File.Move(tmp,file,true);}finally{if(File.Exists(tmp))File.Delete(tmp);}
    }
    private void Save(JsonNode? node)
    {
        var state=Sanitize(node?.DeepClone());
        if(File.Exists(StateFile))File.Copy(StateFile,Path.Combine(_root,"backups",$"{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}-{Guid.NewGuid():N}.json"));
        Atomic(StateFile,Encoding.UTF8.GetBytes(state.ToJsonString()));
        foreach(var old in Directory.GetFiles(Path.Combine(_root,"backups"),"*.json").OrderByDescending(f=>f,StringComparer.Ordinal).Skip(20))File.Delete(old);
    }
    public byte[] ReadImage(string file)
    {
        lock(_gate) {
            if(!IsImage(file))throw new IOException("图片格式不支持");
            string? approved=null;
            foreach(var root in new[]{_root,Load()["refLibrary"]?["rootPath"]?.GetValue<string>()}) {
                if(string.IsNullOrWhiteSpace(root))continue;
                try{approved=SafeFile(file,root);break;}catch(IOException){}
            }
            if(approved is null)throw new IOException("图片不在授权目录或不存在");
            if(new FileInfo(approved).Length>64*1024*1024)throw new IOException("图片超过64MB");
            return File.ReadAllBytes(approved);
        }
    }
    private JsonObject Scan(string root)
    {
        root=Path.GetFullPath(string.IsNullOrWhiteSpace(root)?RefRoot:root);
        if(!Directory.Exists(root))throw new IOException("参考图库目录不存在");
        JsonArray Images(string dir)=>new(Directory.GetFiles(dir).Where(IsImage).OrderBy(x=>x,StringComparer.Ordinal).Select(file=>(JsonNode)new JsonObject{["path"]=SafeFile(file,root),["name"]=Path.GetFileName(file)}).ToArray());
        var sections=new JsonObject();var mapped=new JsonObject();var other=new JsonArray();
        foreach(var dir in Directory.GetDirectories(root)) {
            SafeFile(dir,root);
            var shortName=Regex.Replace(Path.GetFileName(dir),@"^\d+\s*","");
            var key=Folders.FirstOrDefault(kv=>Regex.Replace(kv.Value,@"^\d+\s*","")==shortName).Key;
            var images=Images(dir);
            if(key is not null){mapped[key]=dir;if(images.Count>0)sections[key]=images;}
            else if(images.Count>0)other.Add(new JsonObject{["folder"]=Path.GetFileName(dir),["images"]=images});
        }
        var loose=Images(root);if(loose.Count>0)other.Add(new JsonObject{["folder"]="(根目录)",["images"]=loose});
        return new JsonObject{["rootPath"]=root,["sections"]=sections,["folders"]=mapped,["unclassified"]=other};
    }
    private object Import(string sourceRoot)
    {
        var source=Path.GetFullPath(sourceRoot);var sourceData=Path.Combine(source,"data");
        var state=Sanitize(JsonNode.Parse(File.ReadAllText(SafeFile(Path.Combine(sourceData,"state.json"),sourceData),Encoding.UTF8)));
        var oldRefs=state["refLibrary"]?["rootPath"]?.GetValue<string>();
        if(string.IsNullOrWhiteSpace(oldRefs))oldRefs=Path.Combine(source,"参考图库");
        oldRefs=Path.GetFullPath(oldRefs);
        var batch=Path.Combine(_root,"imports",Guid.NewGuid().ToString("N"));Directory.CreateDirectory(batch);
        var cache=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);var missing=new List<string>();
        JsonNode? Map(JsonNode? node) {
            if(node is JsonObject obj){foreach(var key in obj.Select(kv=>kv.Key).ToList())obj[key]=Map(obj[key]?.DeepClone());return obj;}
            if(node is JsonArray arr)return new JsonArray(arr.Select(x=>Map(x?.DeepClone())).ToArray());
            if(node is not JsonValue value || !value.TryGetValue<string>(out var text) || !IsImage(text))return node;
            if(cache.TryGetValue(text,out var saved))return JsonValue.Create(saved);
            var full=Path.GetFullPath(text,source);string? target=null;
            foreach(var (root,folder) in new[]{(sourceData,"data"),(oldRefs,"refs")}) {
                if(!Within(full,root))continue;
                try{SafeFile(full,root);target=Path.Combine(batch,folder,Path.GetRelativePath(root,full));Directory.CreateDirectory(Path.GetDirectoryName(target)!);File.Copy(full,target);}catch(IOException){missing.Add(text);target=null;}
                break;
            }
            if(target is null){missing.Add(text);return JsonValue.Create("");}
            cache[text]=target;return JsonValue.Create(target);
        }
        var imported=Map(state)!;var refs=Path.Combine(batch,"refs");Directory.CreateDirectory(refs);imported["refLibrary"]!["rootPath"]=refs;
        Save(imported);return new{ok=true,missing=missing.Distinct().ToArray()};
    }
    public DesktopApiResponse Handle(string method,string route,string body)
    {
        lock(_gate) {
            try {
                var obj=string.IsNullOrWhiteSpace(body)?new JsonObject():JsonNode.Parse(body)!.AsObject();
                string Text(string key,string fallback="")=>obj[key]?.GetValue<string>() ?? fallback;
                object result;
                if(route=="/state" && method=="GET")result=Load();
                else if(route=="/state" && method=="POST"){Save(obj);result=new{ok=true};}
                else if(route=="/scan-refs" && method=="POST")result=Scan(Text("rootPath"));
                else if(route=="/read-image" && method=="POST"){var file=Text("path");result=new{dataUrl=$"data:{Mime(file)};base64,{Convert.ToBase64String(ReadImage(file))}"};}
                else if(route=="/save-image" && method=="POST") {
                    var match=Regex.Match(Text("dataUrl"),@"^data:image/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=\r\n]+)$");
                    if(!match.Success)throw new IOException("图片格式不正确");var bytes=Convert.FromBase64String(match.Groups[2].Value);if(bytes.Length>64*1024*1024)throw new IOException("图片超过64MB");
                    var ext=match.Groups[1].Value;var file=Path.Combine(_root,Text("kind")=="product"?"products":"pages",Regex.Replace(Text("id","image"),@"[^A-Za-z0-9_-]","_")[..Math.Min(100,Text("id","image").Length)]+"-"+Guid.NewGuid().ToString("N")+"."+(ext=="jpeg"?"jpg":ext));
                    File.WriteAllBytes(file,bytes);result=new{path=file};
                }
                else if(route=="/delete-image" && method=="POST"){var file=SafeFile(Text("path"),_root);if(!IsImage(file))throw new IOException("只允许删除作品集图片");File.Delete(file);result=new{ok=true};}
                else if(route=="/save-export" && method=="POST"){var file=Path.Combine(_root,"exports",Regex.Replace(Text("name","作品集.pdf"),@"[\\/:*?""<>|]","_"));Atomic(file,Convert.FromBase64String(Text("base64")));result=new{path=file};}
                else if(route=="/import" && method=="POST")result=Import(Text("sourceRoot"));
                else return new DesktopApiResponse(404,"{\"error\":\"未知作品集接口\"}");
                return new DesktopApiResponse(200,System.Text.Json.JsonSerializer.Serialize(result));
            }catch(Exception error){return new DesktopApiResponse(400,System.Text.Json.JsonSerializer.Serialize(new{error=error.Message}));}
        }
    }
}
