function defaultSettings() {
  return {
    gridSize: 40, snap: true, smoothEdges: true, autoAlign: true,
    editOnOverlap: true, textMergeOnOverlap: true, combineParallelInputs: false, aiResultAsImageNode: false,
    browserExtensionEnabled: true, browserPromptOptimizationEnabled: false, browserPromptPageUrl: "",
    showBrowserNodeMenu: true, showVideoNodeMenu: true,
    showLocalSdNodeMenu: false, showScreenshotNodeMenu: false,
    canvasBackground: "grid", theme: "dark", exportFolderLabel: "", projectFolderLabel: "",
    apiKey: "", agtokenApiKey: "", apiType: "agtoken", customApiBaseUrl: "", customApiHeaders: "",
    chatDisabledModels: [], chatDefaultModel: "", chatCustomSites: [], chatCustomKeys: {},
    chatSiteModels: {}, chatSiteModelsFetched: {},
    imageModelToggles: {}, hiddenMenuItems: [],
    defaultImageModel: "gpt-image-2.5-flare", defaultResolution: "1k", defaultBananaMedia: "low",
    generationConcurrency: 5, defaultSize: "1:1",
    zipExport: false, exportInputs: false, projectExportFolder: false, customMaterials: [], uiColors: {}
  };
}

const state = {
  pages: [],
  groups: [],
  activePageId: "",
  nodes: [],
  edges: [],
  annotations: [],
  selectedAnnotationId: "",
  selected: new Set(),
  // 画布节点编组：成员节点带 canvasGroupId，外框按成员范围拟合后缓存在这里
  canvasGroupFrames: {},
  // 编组名称（groupId → 名称）：显示在外框左上角，并经 /api/canvas-groups 暴露给 MCP
  canvasGroupNames: {},
  // 编组收纳状态（groupId → true）：收纳后外框收缩为一行窄条，成员节点与连线隐藏
  canvasGroupCollapsed: {},
  selectedCanvasGroupId: "",
  view: { x: 120, y: 90, scale: 1 },
  settings: defaultSettings(),
  customLibrary: { textTemplates: [], imageMaterials: [], multiNodeTemplates: [], variableDefinitions: [] },
  nextNode: 1,
  nextEdge: 1,
  nextPageNum: 1,
  _deletedPage: null,
  history: [],
  future: [],
  clipboard: null,
  exportDirHandle: null,
  dirty: false,
};
let onboardingSeenVersion = 0;

function findNode(id) {
  return state.nodes.find(n => n.id === id);
}

function pageById(id) {
  return state.pages.find(page => page.id === id);
}

function selectedNodes() {
  return state.nodes.filter(node => state.selected.has(node.id));
}

function updateSetting(key, value) {
  state.settings[key] = value;
  return value;
}
