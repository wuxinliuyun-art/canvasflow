# 小范围修改与验证

1. 从 `node tools/check-canvas.cjs --find 变量库` 开始，替换为实际功能名称。按返回位置查看相关实现、测试和[历史索引](CanvasFlow-index.md)。接口变动前核对服务文档。
2. 新增节点时在对应类型脚本调用 registerNodeTypes，按需提供 create、render、restore、fields、change、actions、execute。只有提供 execute 的节点才参与编组执行。涉及截图等专门工具时同时核对独立服务。
3. 新脚本登记在 index.html 的依赖之后、app.js 之前，同步 build-web-update.ps1、build-mac.ps1 和 desktop-dotnet/CanvasFlow.Desktop.csproj。各端使用相同相对路径。不要直接编辑生成的案例清单。
4. 修改后执行 `node tools/check-canvas.cjs --sync --feature 变量库`。跨模块再执行 `node tools/check-canvas.cjs` 和 `node tools/canvas-structure.cjs`。新增测试优先直接装配相关模块和行为，避免依赖文件间的排列顺序。
5. 服务端行为调整时同时核对 canvas-runtime.js、server.js 和 desktop-dotnet/DesktopApi.cs。服务端修改需重启源码服务。界面和鼠标操作由项目负责人验收，未经确认不发布。

## 统计与恢复

查看[阶段日志](decoupling-log.md)的范围和备份目录。先备份当前改动，然后从目标阶段开始前的 inventory.json 查找文件，逐项比较。新增文件按各阶段 result.json 中 added 的清单核对。回退多个阶段要从最后一个开始倒序处理，入口、资源版本和打包清单一起恢复。恢复后重新运行全量检查。阶段备份位于系统临时目录，系统清理可能移除它们。
