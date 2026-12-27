# 依赖与数据流

| 起点 | 依次经过 | 重要约束 |
|---|---|---|
|新建或加载项目|features/projects → core/history → nodes/registry → canvas/render|节点类型、序列化字段和旧档迁移需兼容|
|编组运行|canvas/group-run → NODE_TYPES 的 execute → ai/generation 或对应工具|跨页后重新按项目及节点 ID 查找，停止时取消尚未提交的任务|
|绘图|nodes/ai-image → ai/queue → ai/generation → ai/service → ai/providers → ai/results|提交用队列快照，完成后再解析目标节点|
|视频|nodes/ai-video → ai/video → ai/providers|参考视频可能改变通道，查询沿用提交通道|
|模型添加|ai/settings → ai/service → ai/models|站点内隔离候选列表和已启用模型|
|修改图片|editor/session → editor/paint、selection、history → 保存回调|写入成功后清空撤销记录，失败保留编辑内容|
|截图|nodes/screenshot → screenshot → 绘图队列|宿主窗口负责区域和发送，模型参数来自画布|

## 1.6K 的兼容约定

选项由绘图控件统一插入。节点保存 _resolution 为 2k、_size 为 1:1、_outputPixels 为 1600。供应商收到各自的 2K 参数。ai/results 的 fetchGeneratedImage 在写入前缩放，非方图等比缩放后补白。重新下载使用待下载项中的尺寸。其他档位清除 _outputPixels。新增模型仍需核实上游支持的实际分辨率。

## 查询代码依赖

运行 `node tools/canvas-structure.cjs --deps` 查看脚本行数与跨文件引用线索。工具匹配声明与同名标识符，会包含字符串和同名局部变量，也可能漏掉动态分派及旧独立脚本。需要确认调用时查实际函数和测试。共享全局状态、宿主桥和节点注册表仍是跨模块依赖。
