# 常用功能从哪里改

以下路径以 modules/ 为起点，表内省略 .js。根目录文件单独标明。查具体函数行号和测试用 [CanvasFlow-index](CanvasFlow-index.md)。

| 功能 | 先看 | 相关入口 |
|---|---|---|
|设置、右键菜单、弹窗、提示及通用处理|ui/settings、ui/menus|ui/dialogs、ui/shared|
|查找节点、设置、历史、备份|core/state、core/history|core/storage|
|节点结构与上下游引用|nodes/registry、nodes/inputs|canvas/render、canvas/node-events|
|文字、变量与对话|nodes/text、nodes/chat|features/variables、ai/models|
|图片、文件夹、组合与配色节点|nodes/image、nodes/palette|editor/palette|
|AI 绘图与 1.6K|nodes/ai-image|ai/queue、ai/results|
|视频、视频引用和成片|nodes/ai-video|ai/video、ai/providers|
|角度、浏览器、本地绘图、拓展工具|nodes/angle、nodes/browser、nodes/tools|local-sd|
|截图节点与截图任务|nodes/screenshot、screenshot|根目录 desktop-dotnet/ScreenshotToolWindow.xaml.cs|
|模型列表、添加模型、设置|ai/models、ai/settings|根目录 model-catalog.js|
|站点分派、参考图、鉴权|ai/service、ai/references|ai/providers/apimart、ai/providers/agtoken|
|任务排队、并发、落图与重新下载|ai/queue、ai/generation|ai/results、ai/video|
|编辑器打开、确认、取消、自动保存|editor/session、editor/canvas-bridge|editor/bindings|
|画笔、橡皮、填色、选区、裁剪、撤销|editor/paint、editor/fill、editor/selection|editor/history、fill-selection|
|批注、调色盘、取色|editor/annotations、editor/palette|editor/palette-extraction、image-annotations|
|项目列表、导入导出、素材迁移|features/projects、features/project-files|features/assets、features/folder-import|
|关键词模板、全局库、变量作用域|features/templates、features/library|features/variables|
|案例、新手引导、MCP|features/examples、features/onboarding、features/mcp|canvas-examples 为生成物|
|拖动、选择、布局与小地图|canvas/drag、canvas/layout|canvas/minimap|
|连线、画布批注、删除与复制粘贴|canvas/edges、canvas/annotations|canvas/commands、canvas/clipboard、canvas-edges|
|编组、碰撞、执行与取消|canvas/groups、canvas/group-run|各节点的 execute|

根目录 app.js 还保留启动、部分设置、更新、文件投放、批量修改及宿主集成。节点按钮和表单优先从对应类型文件进入。
