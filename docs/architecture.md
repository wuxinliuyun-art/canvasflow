# CanvasFlow 架构

从[功能检索表](CanvasFlow-index.md)定位函数与测试，再按[模块索引](module-index.md)阅读实现。[依赖关系](dependencies.md)说明跨模块数据流，[开发与回退](development.md)记录操作步骤。

## 启动顺序

页面使用原生经典脚本，共享一个全局作用域。index.html 先载入模型目录、宿主桥和独立工具，再载入业务脚本。节点类型在对应脚本求值时注册。app.js 负责元素引用、事件装配和 init，随后加载作品集、局部修图等独立功能。模块顶层只声明数据、函数和注册信息，依赖 DOM 的设置在 bind 函数里执行。

## 一次画布修改

1. 节点声明在 modules/nodes/registry.js 的 NODE_TYPES 表注册。buildNodeObject 合并通用字段与 create 的默认值。渲染期间由 nodeTemplate 调用节点自己的 render。
2. 事件从画布或节点委托进入。按 ID 读取节点用 findNode，批量操作用 selectedNodes，按项目定位用 pageById 和 currentPage。updateSetting 负责写单项设置，保存时机由调用方决定。
3. 确认普通编辑时用 commitCanvasEdit 记录历史并重绘。输入法、拖动和异步进度有专门的刷新时机。文本编辑中避免重新创建输入区。
4. cloneData 和 restoreData 在项目切换和撤销时传递数据。恢复阶段调用节点的 restore，旧字段迁移留在 core/history。持久化与自动备份由 core/storage 管理。图片引用的读写由 node-images 和 features/assets 协作。

## 边界

模块按业务分工，保留既有全局函数、state 和 els。编辑器的 editImage(src, onSave) 可把 PNG 数据交给回调，普通画布入口继续通过 editor/canvas-bridge 新建图片节点。它依赖本应用的灯箱 DOM、调色盘和工具脚本，不能单独作为无界面的图片处理库运行。

Web 服务和 Windows 宿主共用前端协议。站点请求经 canvas-runtime.js 进入 server.js 或 desktop-dotnet/DesktopApi.cs。业务脚本无须了解真实密钥存储路径。
