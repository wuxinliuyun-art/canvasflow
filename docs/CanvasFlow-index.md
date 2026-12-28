# CanvasFlow 功能索引

每次只查相关行。未注明文件的函数和常量用 --find 定位。也可查阅[架构](architecture.md)、[模块索引](module-index.md)、[依赖关系](dependencies.md)和[开发规范](development.md)。测试栏是 `tests/*.test.cjs` 文件名的关键字，可以组合。最后一栏是[原始项目备忘](CanvasFlow-history.md)中的固定行号，供追溯旧决策，不代表功能现状。

```powershell
node tools/check-canvas.cjs --find 变量库
node tools/check-canvas.cjs --sync --feature 变量库
```

| 功能 | 源码入口 | 测试关键字 | 旧记录行号 |
|---|---|---|---|
| 项目管理、项目存取、桌面素材、便携文件 | bindProjectPanel、indexProjectPages、saveCurrentPage、restoreData、persistPages、migrateNodeAssets、materializeReferenceImage、modules/node-images.js | shared-operations node-images keep-generated context-clipboard shared-drawing | 185–201、250–263 |
| 节点创建、渲染、焦点、拖动 | buildNodeObject、renderNodes、updateCompositeHover、renderEdges | node-viewport text-node-scroll | 76–82、235–241 |
| 编组、插入连线、执行 | groupCanvasSelection、insertNodeIntoEdge、collectUpstreamForAI、modules/canvas-edges.js | canvas-edges canvas-group edge-insert task-result-edge | 90–99、368–377、384–393 |
| 缩略图、画布标注 | renderMinimap、startAnnotationEdit | canvas-minimap canvas-annotation | — |
| 剪贴板、上传、模板 | addDroppedImages、pasteNodes、renderLibraryList、bindLibraryDragSort、uniqueTemplateName、mergeLibraryTemplates、postMaterial、restoreLibrariesFromJson、modules/node-images.js | shared-operations node-images keep-generated canvas-shared context-clipboard multi-file composer-upload | 76–82、197–201 |
| 文字节点、关键词组件（原变量库）、项目变量与全局变量 | renderVariableDefinitions、variableScopeButtons、changeVariableScope、saveVariableDefinition、projectVariables、expandTextNodeVariables | text-node | 100–104、264–273 |
| 右键菜单管理、显隐与分组 | blankCanvasMenuItems、CONTEXT_MENU_MANAGER_GROUPS、filterContextMenuItems、renderMenuManager、showMenu | menu builtin-vectorize | 384–393 |
| 设置、主题、语言 | index.html、styles.css、defaultSettings、bindCanvasPreferences、syncSettingsPanel、applySettings、modules/ui-language.js | canvas-shared settings-english light-theme | 34–40、458–462 |
| 内置案例、案例封面 | renderExamplesPanel、addCanvasExample、drawExamplePreview、isExamplePreview、tools/build-canvas-examples.mjs | canvas-examples release-inventory | 440–450 |
| 新手教程、新手引导、注册获取 API | onboardingSteps、playOnboardingWorkflow、highlightOnboardingCue、setOnboardingRect、updateOnboardingApiStatus、showOnboardingStep | onboarding-highlight | 440–450 |
| AI绘图模型管理、拉取模型、默认参数 | model-catalog.js、activeCatalog、fetchImageModels、renderImageModelManageList、normalizeAiNodeSettings | image-model model-catalog image-price | 169–179 |
| 1.6K、亚马逊详情页 | aiNodeControls、changeImageNode、queuedGenerationSettings、fetchGeneratedImage、redownloadAiResults | image-model-management canvas-structure | — |
| APIMart、AGToken、绘图提交 | aiProvider、submitApimartGeneration、submitGeneration、submitAgtokenGeneration、queryGenerationTask、pollVideoTask、pollTask、canvas-runtime.js、server.js、desktop-dotnet/DesktopApi.cs | shared-operations agtoken banana3 midjourney server-secret | 192–196、222–227、308–327 |
| 排队、扇入、多任务、结果连线 | collectUpstreamForAI、enqueueAiNode、pumpAiTaskQueue、applyQueuedResult、generationFileStem、renderTaskQueue | subject-name-filing task- parallel-input pr5-send ai-result | 90–99、180–208 |
| AI 对话、提示词优化 | sendChatNodeMessage、readChatCompletion、renderChatModelToggleList、handleModelPickerEvent、requestSiteModelList | shared-operations canvas-shared chat- prompt-optimizer | 113–118、160–168、378–383 |
| AI 视频、参考视频、视频模型管理、视频默认设置 | generateAiVideo、runQueuedVideoTask、videoCatalog、videoNodeDefaults、renderVideoSettings、bindVideoSettings | video- | 119–139 |
| 浏览器生图、传图 | browser-extension/、modules/browser-transfer-server.js、server.js、desktop-dotnet/DesktopApi.cs | browser- | 105–112 |
| 本地 SD、ComfyUI | modules/local-sd.js、modules/comfyui-server.js、desktop-dotnet/ComfyUiApi.cs | comfyui | 140–159 |
| 图片编辑、画笔、钢笔、撤销 | setLightboxPaintMode、updateLightboxImage、syncLightboxBrushRing、modules/fill-selection.js | image-editor image-annotation-editor brush- pen- lightbox | 235–241 |
| 调色盘、材质换色、指定颜色 | paletteMarkup、renderEditorPalette、choosePalette、openPaletteExtraction、modules/region-hue.js | palette-compact region-hue material-adjustments color-tool | — |
| 批注、关键词、还原流程 | modules/image-annotations.js、generationKeywordMenuItems、restoreAiWorkflowFromNode | image-annotation generation-keywords workflow-restore | 274–286、411–417、451–457 |
| 线稿、抠图 | modules/manual-matting.js、BUILTIN_MATTING_TOOL、app.js | line-art matting | 287–307、403–410、418–425、433–439 |
| 矢量化 | modules/vector-workbench.js、modules/vector-trace-core.js、modules/vector-trace-worker.js | vector | 394–402 |
| Python 拓展 | extensions-presets/拓展脚本规范.md、extensionSettings、enabledToolExtensions | builtin-vectorize matting-chain | 3–7、242–249 |
| 作品集、书稿 | modules/book-studio.js、modules/portfolio-launcher.js、modules/portfolio-store.cjs、portfolio-studio/ | portfolio book-draft | — |
| 截图工具、截图功能节点、区域边框 | modules/screenshot.js、desktop-dotnet/ScreenshotToolWindow.xaml、desktop-dotnet/ScreenshotToolWindow.xaml.cs、desktop-dotnet/ScreenCaptureService.cs、desktop-dotnet/MainWindow.xaml.cs | screenshot task-queue-pause | 55–68、83–89 |
| PS 与桌面桥 | desktop-dotnet/MainWindow.xaml.cs、desktop-dotnet/DesktopApi.cs、canvas-runtime.js | ps- uxp-panel | 55–68、83–89、257–263 |
| 打包、热更新、发布 | package.json、desktop-dotnet/CanvasFlow.Desktop.csproj、build-web-update.ps1、build-mac.ps1 | release-inventory frontend-versions | 27–75、209–234、328–353 |
| 开发工具、功能索引、资源版本同步 | tools/check-canvas.cjs、tools/canvas-structure.cjs、docs/CanvasFlow-index.md | canvas-index canvas-structure frontend-versions | — |

## 版本与测试

- `--find 名称` 只查表，显示当前源码位置、测试关键字和归档行号。可按功能、函数名、文件或测试关键字搜索。宽泛匹配时改用更具体的词。
- `--feature 名称` 按匹配行的测试关键字运行，多个匹配取并集。关键字通过文件名筛选，覆盖范围取决于本表，跨模块改动仍跑全量。新增或重命名入口时同步表格，`tests/canvas-index.test.cjs` 会检查失效引用。

- `node tools/check-canvas.cjs` 只读检查版本并跑全量 Node 测试。只看版本加 `--versions`，只跑某个功能附上表中测试关键字。任一关键字无匹配会报错。
- `node tools/check-canvas.cjs --sync` 先更新入口中已变化的本地 JS、CSS 版本标签，再运行测试。它会处理工作区所有已变化的入口资源。多人协作时先用 `--versions` 看范围。只写标签可用 `--sync --versions`。
- 资源版本使用本地日期与内容摘要，统一换行后计算。模型目录和运行时共同计算。开发标志 dev-flag.js 例外。应用发行版本仍由 package.json 管理。
- 检查失败时用 `node --test tests/具体文件.test.cjs` 查看单套日志。原有 npm test 保持可用，测试不会自动修改入口。
- 查看某段历史可用 `Get-Content docs/CanvasFlow-history.md -Encoding UTF8 | Select-Object -Skip 89 -First 10`。不要在归档中追加记录，新增专题说明放在 docs 下并链接到本表。
