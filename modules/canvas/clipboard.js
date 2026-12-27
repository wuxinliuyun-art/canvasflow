const CLIPBOARD_NODES_HTML_MARK = "canvasflow-nodes-v1";

// 节点复制数据序列化进系统剪贴板的 text/html 注释：多实例多开时页面内存
// state.clipboard 不共享，靠这段隐藏 HTML 注释在实例之间传递节点数据。
function encodeCanvasflowNodesHtml(payload) {
  try {
    if (!payload || (!payload.nodes?.length && !payload.edges?.length)) return "";
    return `<!--${CLIPBOARD_NODES_HTML_MARK}:${btoa(unescape(encodeURIComponent(JSON.stringify(payload))))}-->`;
  } catch (err) {
    return "";
  }
}

function decodeCanvasflowNodesHtml(html) {
  try {
    const raw = typeof html === "string" ? html : "";
    const prefix = `<!--${CLIPBOARD_NODES_HTML_MARK}:`;
    const start = raw.indexOf(prefix);
    if (start < 0) return null;
    const end = raw.indexOf("-->", start + prefix.length);
    if (end < 0) return null;
    const payload = JSON.parse(decodeURIComponent(escape(atob(raw.slice(start + prefix.length, end)))));
    if (!payload || !Array.isArray(payload.nodes) || !Array.isArray(payload.edges)) return null;
    return payload;
  } catch (err) {
    return null;
  }
}

async function copySelection(event = null) {
  const nodes = selectedNodes().map(cloneNodeForClipboard);
  const payload = {
    copyId: uid("copy"),
    nodes,
    edges: state.edges.filter(e => state.selected.has(e.from.node) && state.selected.has(e.to.node)),
    // 整组被完整复制时带上外框与名称，粘贴后保留被撑开的组内空间和编组名
    canvasGroupFrames: Object.fromEntries(canvasDragGroupFrames(nodes).map(({ groupId, ...bounds }) => [groupId, bounds])),
    canvasGroupNames: Object.fromEntries(canvasDragGroupFrames(nodes).map(({ groupId }) => [groupId, String(state.canvasGroupNames?.[groupId] || "")]).filter(([, name]) => name)),
    canvasGroupCollapsed: Object.fromEntries(canvasDragGroupFrames(nodes).map(({ groupId }) => [groupId, true]).filter(([groupId]) => state.canvasGroupCollapsed?.[groupId])),
  };
  if (!desktop && event?.clipboardData) {
    const html = encodeCanvasflowNodesHtml(payload);
    if (!html) return false;
    event.clipboardData.setData("text/html", html);
    state.clipboard = payload;
    toast(`已复制 ${nodes.length} 个节点`);
    return true;
  }
  try {
    if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
      throw new Error("当前环境不支持写入节点剪贴板");
    }
    const portable = structuredClone(payload);
    // Start the clipboard write while the copy gesture still grants access.
    const htmlBlob = (async () => {
      if (desktop) {
        await materializeNodeAssetsForPortableSave(portable.nodes, async ({ assetId }) => {
          const { dataUrl } = await desktop.readAsset(assetId);
          if (!dataUrl) throw new Error("素材原图为空");
          return dataUrl;
        });
      }
      const html = encodeCanvasflowNodesHtml(portable);
      if (!html) throw new Error("节点数据无法写入剪贴板");
      return new Blob([html], { type: "text/html" });
    })();
    await navigator.clipboard.write([new ClipboardItem({ "text/html": htmlBlob })]);
    state.clipboard = payload;
    toast(`已复制 ${nodes.length} 个节点`);
    return true;
  } catch (error) {
    console.warn("[节点复制] 剪贴板写入失败", error);
    toast("复制失败，请检查原图是否可读取以及剪贴板权限");
    return false;
  }
}

function cloneNodeForClipboard(n) {
  const copy = JSON.parse(JSON.stringify(n));
  // 组合两侧语义:master 的完整重置(图/视频/SD) + 旧线的 walkNodes 层级(编组内嵌套节点同样重置)
  walkNodes([copy], node => {
    if (node.type === "ai-image" || node.type === "angle-image") {
      // 副本保留生成结果图（generatedImage 缩略图 + generatedAssetId 原图引用随节点走）——
      // 跨项目粘贴要能看到作图结果（用户要求：收录作图过程时图片不丢）；桌面跨实例由
      // copySelection 的 materializeNodeAssetsForPortableSave 把素材物化成完整 dataURL。只清运行态。
      node.taskId = null;
      node.generating = false;
    }
    if (node.type === "ai-video") {
      // 副本指向同一份磁盘文件即可(只读播放),但运行状态必须归零
      node.taskId = null;
      node.generating = false;
      node._aiProgress = null;
      delete node._queueRunId;
      delete node._pendingVideoUrl;
    }
    if (node.type === "video-ref") {
      // 副本共享同一份文件引用(路径/已上传 URL),上传中状态不跟随副本
      node._videoRefUploading = false;
    }
    if (node.type === "local-sd") {
      node.generating = false;
      node._sdTaskId = "";
      node._sdStatus = "";
      node._sdError = "";
      node._sdRequestSeq = 0;
    }
  });
  return copy;
}

function rekeyContainedGraph(nodes, edges) {
  const map = new Map();
  for (const node of nodes || []) {
    const oldId = node.id;
    node.id = uid("n");
    map.set(oldId, node.id);
  }
  for (const node of nodes || []) {
    if (map.has(node.aiSourceNodeId)) node.aiSourceNodeId = map.get(node.aiSourceNodeId);
    if (map.has(node.angleSourceNodeId)) node.angleSourceNodeId = map.get(node.angleSourceNodeId);
    if (Array.isArray(node.items)) rekeyContainedGraph(node.items, node.internalEdges || []);
    if (Array.isArray(node.subgraph?.nodes)) {
      rekeyContainedGraph(node.subgraph.nodes, node.subgraph.edges || []);
      node.subgraph.nextNode = inferNext("n", node.subgraph.nodes.map(item => item.id));
      node.subgraph.nextEdge = inferNext("e", (node.subgraph.edges || []).map(edge => edge.id));
    }
  }
  for (const edge of edges || []) {
    edge.id = uid("e");
    if (map.has(edge.from?.node)) edge.from.node = map.get(edge.from.node);
    if (map.has(edge.to?.node)) edge.to.node = map.get(edge.to.node);
  }
}

function pasteNodes(data, anchor = null) {
  let screenshots = 0;
  walkNodes(data.nodes, node => { if (node.type === "screenshot-input") screenshots++; });
  if (screenshots > 1 || (screenshots && state.nodes.some(node => node.type === "screenshot-input"))) {
    toast("每个画布只能有一个截图功能节点，本次未粘贴");
    return false;
  }
  const map = new Map();
  const groupMap = new Map();
  const pasted = [];
  const minX = Math.min(...data.nodes.map(n => n.x));
  const minY = Math.min(...data.nodes.map(n => n.y));
  const maxX = Math.max(...data.nodes.map(n => n.x + (Number(n.w) || NODE_WIDTH)));
  const maxY = Math.max(...data.nodes.map(n => n.y + (Number(n.h) || nodeHeightForType(n.type))));
  const pasteAnchor = anchor || currentPasteAnchor();
  const desiredMinX = pasteAnchor.x;
  const desiredMinY = pasteAnchor.y;
  const groupPosition = findFreeNodePosition(desiredMinX, desiredMinY, maxX - minX, maxY - minY);
  data.nodes.forEach(n => {
    const nn = {
      ...JSON.parse(JSON.stringify(n)),
      id: uid("n"),
      x: groupPosition.x + (n.x - minX),
      y: groupPosition.y + (n.y - minY),
      w: NODE_WIDTH,
      h: NODE_TYPES[n.type]?.legacyMin ? Math.max(Number(n.h) || 0, NODE_TYPES[n.type].legacyMin) : NODE_HEIGHT,
      created: Date.now() + state.nextNode,
    };
    if (nn.type === "video-ref") {
      // 视频引用节点固定宽高档：默认 NODE_WIDTH/172 会把内容挤坏
      nn.w = VIDEO_REF_NODE_WIDTH;
      nn.h = Math.max(Number(n.h) || 0, VIDEO_REF_NODE_HEIGHT);
    }
    if (nn.type === "video-result") {
      // 生成视频卡片同款宽高档
      nn.w = VIDEO_RESULT_NODE_WIDTH;
      nn.h = Math.max(Number(n.h) || 0, VIDEO_RESULT_NODE_HEIGHT);
    }
    if (n.canvasGroupId && data.nodes.filter(item => item.canvasGroupId === n.canvasGroupId).length > 1) {
      // 新组 ID，避免和原组混在一起；组内成员保留原始宽高以维持组内布局
      if (!groupMap.has(n.canvasGroupId)) groupMap.set(n.canvasGroupId, uid("canvas-group"));
      nn.canvasGroupId = groupMap.get(n.canvasGroupId);
      nn.w = Number(n.w) || NODE_WIDTH;
      nn.h = Number(n.h) || nodeHeightForType(n.type);
    } else {
      delete nn.canvasGroupId;
    }
    if (Array.isArray(nn.items)) rekeyContainedGraph(nn.items, nn.internalEdges || []);
    if (Array.isArray(nn.subgraph?.nodes)) rekeyContainedGraph(nn.subgraph.nodes, nn.subgraph.edges || []);
    walkNodes([nn], pastedNode => { if (pastedNode.customRef) delete pastedNode.customRef; });
    // PR-5 图片批注：粘贴副本重新生成批注 ID（坐标深拷贝、顺序保留、imageId 指向新节点），旧 comments 一并规范化为 imageAnnotations
    if (Array.isArray(nn.imageAnnotations) || Array.isArray(nn.comments)) {
      const pasteAnnotationModule = window.CanvasFlowImageAnnotations;
      if (pasteAnnotationModule) pasteAnnotationModule.writeNodeAnnotations(nn, pasteAnnotationModule.remapAnnotationIds(pasteAnnotationModule.readNodeAnnotations(nn)));
      else console.warn("[图片批注] 模块未加载，粘贴副本保留原批注 ID");
    }
    map.set(n.id, nn.id);
    pasted.push(nn);
  });
  state.nodes.push(...pasted);
  for (const [oldId, newId] of groupMap) {
    const bounds = data.canvasGroupFrames?.[oldId];
    if (bounds) state.canvasGroupFrames[newId] = { ...bounds, x: bounds.x + groupPosition.x - minX, y: bounds.y + groupPosition.y - minY };
    const groupName = data.canvasGroupNames?.[oldId];
    if (groupName) state.canvasGroupNames[newId] = String(groupName);
    if (data.canvasGroupCollapsed?.[oldId]) (state.canvasGroupCollapsed ||= {})[newId] = true;
  }
  (data.edges || []).forEach(e => {
    if (map.has(e.from.node) && map.has(e.to.node)) {
      state.edges.push(canvasEdge(map.get(e.from.node), map.get(e.to.node), e.label || ""));
    }
  });
  state.selected = new Set(pasted.map(n => n.id));
  state.selectedCanvasGroupId = groupMap.size === 1 && pasted.every(node => node.canvasGroupId === pasted[0].canvasGroupId) ? pasted[0].canvasGroupId : "";
  commitCanvasEdit();
  toast(`已粘贴 ${pasted.length} 个节点`);
}

async function pasteCanvasClipboardData(data, anchor = null) {
  if (!data) return false;
  const crossCopy = decodeCanvasflowNodesHtml(data.getData("text/html"));
  if (crossCopy && (crossCopy.nodes.length || crossCopy.edges.length)) {
    state.clipboard = crossCopy;
    if (pasteNodes(crossCopy, anchor) === false) return;
    if (desktop) scheduleDesktopAssetMigration();
    return true;
  }
  const hasExternalContent = Array.from(data.items || []).some(item => item.kind === "file") || (data.files && data.files.length > 0) || !!data.getData("text/plain").trim();
  if (hasExternalContent) return createNodeFromClipboard({ clipboardData: data }, anchor);
  // Empty or unsupported system clipboard must never resurrect an old node copy.
  return false;
}

async function pasteCurrentClipboard(anchor = null) {
  try {
    if (!navigator.clipboard?.read) throw new Error("Clipboard read unavailable");
    const entries = await navigator.clipboard.read();
    const texts = {};
    const files = [];
    for (const entry of entries) {
      for (const type of ["text/html", "text/plain"]) {
        if (entry.types.includes(type)) texts[type] = await (await entry.getType(type)).text();
      }
      const imageType = entry.types.find(type => /^image\/(png|jpeg|webp|gif)$/i.test(type));
      if (imageType) files.push(new File([await entry.getType(imageType)], `clipboard_${timestamp()}.${imageType.split("/")[1]}`, { type: imageType }));
    }
    const data = {
      getData: type => texts[type] || "",
      files,
      items: files.map(file => ({ kind: "file", type: file.type, getAsFile: () => file })),
    };
    if (!await pasteCanvasClipboardData(data, anchor)) toast("剪贴板中没有可粘贴的节点、文字或图片");
  } catch (error) {
    console.warn("[画布粘贴] 无法读取系统剪贴板", error);
    toast("无法读取系统剪贴板，请使用 Ctrl+V 粘贴");
  }
}

async function createNodeFromClipboard(ev, pasteAnchor = null) {
  const data = ev.clipboardData;
  if (!data) return false;
  // 文件夹里多选复制:Chromium 把资源管理器复制的文件整体暴露为 kind="file" 的剪贴板项,
  // 常见图片类型是 image/*,部分文件(尤其靠扩展名识别的)type 为空串,所以统一过 isSupportedImageFile
  // (mime 或扩展名任一命中)。旧实现 items.find 只取第一张,多选粘贴永远只落一张图。
  const clipboardFiles = Array.from(data.items || [])
    .filter(item => item.kind === "file")
    .map(item => item.getAsFile())
    .filter(isSupportedImageFile);
  if (!clipboardFiles.length) clipboardFiles.push(...Array.from(data.files || []).filter(isSupportedImageFile));
  if (clipboardFiles.length) {
    await addImageFilesInGrid(clipboardFiles, pasteAnchor || currentPasteAnchor(), true);
    toast(clipboardFiles.length === 1 ? "已从剪贴板创建图片节点" : `已从剪贴板创建 ${clipboardFiles.length} 个图片节点`);
    return true;
  }
  const text = data.getData("text/plain");
  if (text && text.trim()) {
    const anchor = pasteAnchor || currentPasteAnchor();
    const node = addNode("text", anchor.x, anchor.y, false);
    node.text = text;
    commitCanvasEdit();
    toast("已从剪贴板创建文字节点");
    return true;
  }
  return false;
}

async function addImageFilesInGrid(files, anchor, clipboard = false) {
  const cols = Math.min(files.length, 4);
  for (const [i, file] of files.entries()) {
    const node = addNode("image", anchor.x + (i % cols) * 280, anchor.y + Math.floor(i / cols) * IMAGE_NODE_VERTICAL_STEP, false);
    node.image = await fileToDataUrl(file);
    node.fileName = file.name || (clipboard ? `clipboard_${timestamp()}.png` : file.name);
    node.mime = file.type || "image/png";
    await externalizeImageField(node, "image", "imageAssetId", node.fileName);
  }
  commitCanvasEdit();
}
