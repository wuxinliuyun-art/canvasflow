const NODE_WIDTH = 240;
const NODE_HEIGHT = 172;
const IMAGE_NODE_HEIGHT = 316;
const IMAGE_NODE_VERTICAL_STEP = IMAGE_NODE_HEIGHT + 40;
const AI_NODE_HEIGHT = 300;
const ANGLE_NODE_HEIGHT = 430;
const TOOL_NODE_HEIGHT = 250;
const DEFAULT_EXTENSION_SERVICE_URL = "http://127.0.0.1:8788";
const GROUP_NODE_HEIGHT = 244;
const SCREENSHOT_NODE_HEIGHT = 250;
const CHAT_NODE_WIDTH = 300;
const CHAT_NODE_HEIGHT = 220;
const CHAT_HISTORY_LIMIT = 20;
const CHAT_MAX_REFERENCE_IMAGES = 12;
// 回复不覆盖框内关键词,而是以一条长横线分隔展示在关键词区之后;该线只能由程序写入(键盘敲不出 U+2500)
const CHAT_RESULT_DIVIDER = "────────";
const CHAT_RESULT_DIVIDER_LINE_RE = /^[ \t]*─{6,}[ \t\r]*$/;
const BROWSER_NODE_HEIGHT = 300;
const BROWSER_TASK_TIMEOUT_MS = 360000;
const BROWSER_TASK_POLL_MS = 2500;
const CANVAS_MIN_SCALE = .15;
const CANVAS_MAX_SCALE = 2.5;
// AI 视频节点（ai-video）：统一视频接口异步生成 mp4，成片落盘 download/videos，节点只存文件名
const VIDEO_NODE_WIDTH = 340;
const VIDEO_NODE_HEIGHT = 430;
const VIDEO_TASK_POLL_MS = 5000;
const VIDEO_TASK_MAX_ATTEMPTS = 360; // 5 秒一轮 × 360 ≈ 30 分钟总超时
const VIDEO_TASK_MAX_IMAGES = 9;
// 视频引用节点（video-ref）：只存本地视频文件的绝对路径或已上传 URL，不存文件字节——
// 发送时经 /api/apimart/video-upload 按路径/内容上传 apimart 换公网 URL 再进 video_urls[]
const VIDEO_REF_NODE_WIDTH = 280;
const VIDEO_REF_NODE_HEIGHT = 190;
// 生成视频结果节点（video-result）：AI 视频生成完成后外置的独立视频卡片，与参考视频节点同款视觉
const VIDEO_RESULT_NODE_WIDTH = 280;
const VIDEO_RESULT_NODE_HEIGHT = 236;
const VIDEO_REF_MAX_BYTES = 50 * 1024 * 1024; // apimart 上传接口默认单文件上限 50MB
const VIDEO_REF_EXPIRY_MARGIN_MS = 10 * 60 * 1000; // URL 过期前余量，到点自动重传
const BROWSER_SITES = [
  { id: "gemini", label: "Gemini" },
  { id: "chatgpt", label: "ChatGPT" },
];

const NODE_TYPES = Object.create(null);
function registerNodeTypes(types) {
  for (const [type, definition] of Object.entries(types)) {
    if (NODE_TYPES[type] || typeof definition.render !== "function") throw Error("无效或重复的节点 " + type);
    NODE_TYPES[type] = definition;
  }
}

function nodeHeightForType(type) {
  return NODE_TYPES[type]?.height ?? NODE_HEIGHT;
}

function buildNodeObject(type, position, width, height) {
  return {
    id: uid("n"),
    type,
    x: position.x,
    y: position.y,
    w: width,
    h: height,
    disabled: false,
    created: Date.now() + state.nextNode,
    text: "",
    image: null,
    fileName: "",
    mime: "",
    prompt: "",
    generatedImage: null,
    taskId: null,
    generating: false,
    items: null,
    internalEdges: null,
    seq: 0,
    ...NODE_TYPES[type]?.create?.(),
  };
}

function addNode(type, x = 160, y = 120, commit = true, placementOptions = {}) {
  if (type === "screenshot-input") {
    const existing = state.nodes.find(node => node.type === type);
    if (existing) {
      state.selected = new Set([existing.id]);
      revealCreatedNode(existing);
      render();
      toast("本画布已有截图功能节点，已选中");
      return existing;
    }
  }
  const width = placementOptions.width || NODE_TYPES[type]?.width || NODE_WIDTH;
  const height = placementOptions.height || nodeHeightForType(type);
  let position = placementOptions.avoidOverlap === false
    ? { x: snap(x), y: snap(y) }
    : findFreeNodePosition(x, y, width, height, placementOptions);
  if (commit && placementOptions.autoAlign !== false && state.settings.autoAlign !== false) {
    position = autoAlignPosition(position.x, position.y, width, height);
  }
  const node = buildNodeObject(type, position, width, height);
  state.nodes.push(node);
  state.selected = new Set([node.id]);
  // 工作区开着时,新对话节点立即以标签形式出现在顶部标签条(右键菜单与工作区 + 都覆盖)
  if (type === "chat" && expandedChatNodeId) renderChatWorkspace();
  if (commit || placementOptions.reveal === true) revealCreatedNode(node);
  if (commit) {
    commitCanvasEdit();
  }
  return node;
}

// 离页落位专用:把结果节点直接写进非激活项目的 page.data(深克隆副本),不渲染、不选中、不进当前页历史
function addNodeToPageData(page, type, x, y) {
  const node = buildNodeObject(type, { x: snap(x), y: snap(y) }, NODE_WIDTH, nodeHeightForType(type));
  page.data.nodes.push(node);
  return node;
}

function walkNodes(nodes, fn) {
  for (const node of nodes || []) {
    fn(node);
    if (Array.isArray(node.items)) walkNodes(node.items, fn);
    if (Array.isArray(node.subgraph?.nodes)) walkNodes(node.subgraph.nodes, fn);
  }
}

function normalizeNodeSizes() {
  // 旧项目保留首个启用的截图节点，其余保留原 ID、连线和绘图设置，禁止自动运行。
  const captures = state.nodes.filter(node => node.type === "screenshot-input");
  const primary = captures.find(node => !node.disabled) || captures[0];
  for (const node of captures) {
    if (node === primary) continue;
    Object.assign(node, { type: "ai-image", disabled: true, h: AI_NODE_HEIGHT });
  }
  if (captures.length > 1) toast("旧画布中的额外截图节点已保留为停用的 AI 绘图节点");
  state.nodes.forEach(n => {
    if (!n.w) n.w = NODE_WIDTH;
    if (!n.h) n.h = NODE_TYPES[n.type]?.legacyMin ? nodeHeightForType(n.type) : NODE_HEIGHT;
    if (n.type === "ai-image" && n.h === 400) n.h = AI_NODE_HEIGHT;
    if (n.type === "angle-image") normalizeAngleNodeSettings(n);
  });
}

function bindNodeInputs() {
  els.nodes.addEventListener("input", ev => {
    const el = ev.target.closest(".node");
    const node = el && findNode(el.dataset.id);
    if (node) NODE_TYPES[node.type]?.input?.(node, ev.target.dataset.role, ev);
  });
}

function bindNodeChanges() {
  els.nodes.addEventListener("change", async ev => {
    const nodeEl = ev.target.closest(".node");
    const node = nodeEl ? findNode(nodeEl.dataset.id) : null;
    const role = ev.target.dataset.role;
    if (ev.target.matches?.(".node select")) releaseNodeSelectLock(ev.target);
    if (!node || !role) return;
    const type = NODE_TYPES[node.type];
    if (type?.fields && Object.hasOwn(type.fields, role)) {
      node[type.fields[role]] = ev.target.value;
      pushHistory();
    } else return type?.change?.(node, role, ev);
  });
}

function bindNodeClicks() {
  els.nodes.addEventListener("click", async ev => {
    const nodeEl = ev.target.closest(".node");
    if (!nodeEl) return;
    const node = findNode(nodeEl.dataset.id);
    const action = ev.target.closest("[data-role]");
    const actionRole = action?.dataset.role;
    if (!node) return;
    if (actionRole === "open-source-page") {
      const sourceUrl = String(node.sourceUrl || "");
      if (/^https?:\/\//i.test(sourceUrl)) window.open(sourceUrl, "_blank", "noopener,noreferrer");
      else toast("来源网页地址无效");
      return;
    }
    if (actionRole === "book-review") {
      const open=document.getElementById("bookOpen");
      open.reviewResult?.(node);
      return;
    }
    if (actionRole === "node-help") {
      await showNodeHelp(node);
      return;
    }
    const {actions, click} = NODE_TYPES[node.type] || {};
    if (actions && Object.hasOwn(actions, actionRole)) return actions[actionRole](node, action, nodeEl, ev);
    return click?.(node, actionRole, action);
  });
}
