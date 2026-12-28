function groupSelection() {
  const nodeIds = new Set([...state.selected].filter(id => {
    const n = findNode(id);
    return n && n.type !== "output";
  }));
  if (state.nodes.some(n => nodeIds.has(n.id) && n.type === "screenshot-input")) return toast("截图功能节点不能放进多任务，请使用编组");
  if (nodeIds.size < 2) return toast("至少选中 2 个节点才能创建多任务");

  const nodes = state.nodes.filter(n => nodeIds.has(n.id));
  const internalEdges = state.edges.filter(e => nodeIds.has(e.from.node) && nodeIds.has(e.to.node)).map(e => ({ ...e }));
  const externalInEdges = state.edges.filter(e => nodeIds.has(e.to.node) && !nodeIds.has(e.from.node));
  const externalOutEdges = state.edges.filter(e => nodeIds.has(e.from.node) && !nodeIds.has(e.to.node));

  const cx = nodes.reduce((s, n) => s + n.x, 0) / nodes.length;
  const cy = nodes.reduce((s, n) => s + n.y, 0) / nodes.length;

  const group = addNode("group", snap(cx - NODE_WIDTH / 2), snap(cy - NODE_HEIGHT / 2), false, { avoidOverlap: false });
  group.images = undefined;
  group.items = JSON.parse(JSON.stringify(nodes));
  group.internalEdges = internalEdges;
  group._extInSources = externalInEdges.length >= 1 ? externalInEdges.map(e => ({ ...e })) : null;
  group._extOutTargets = externalOutEdges.length >= 1 ? externalOutEdges.map(e => ({ ...e })) : null;

  state.nodes = state.nodes.filter(n => !nodeIds.has(n.id));
  state.edges = state.edges.filter(e => !nodeIds.has(e.from.node) && !nodeIds.has(e.to.node));

  if (group._extInSources) {
    for (const e of group._extInSources) {
      state.edges.push(canvasEdge(e.from.node, group.id));
    }
  }
  if (group._extOutTargets) {
    for (const e of group._extOutTargets) {
      state.edges.push(canvasEdge(group.id, e.to.node));
    }
  }

  state.selected = new Set([group.id]);
  commitCanvasEdit();
  toast(`已创建多任务 ${nodes.length} 个节点`);
}

// ── 画布节点编组 ────────────────────────────────────────────────────────────
// 数据模型：成员节点带 node.canvasGroupId；外框按成员范围拟合，缓存进 state.canvasGroupFrames
// （随工程存档，用于复制粘贴与旧档兼容）；整组拖动时 selectedCanvasGroupId 记住当前组，
// 使随后点击组内单个节点能回到"只动这个节点"的语义。
const CANVAS_GROUP_PAD_X = 16;
const CANVAS_GROUP_PAD_TOP = 48; // 顶部留给与节点标题栏(.node-head)同高的编组标题栏
const CANVAS_GROUP_PAD_BOTTOM = 16;
const canvasGroupRuns = new Map();

function canvasGroupNodeRunIsStopped(node) { return !!(node?.canvasGroupId && canvasGroupRuns.get(node.canvasGroupId)?.stopped); }

function canvasGroupMembers(groupId) {
  return state.nodes.filter(node => node.canvasGroupId === groupId);
}

function expandCanvasGroupIds(ids) {
  const selected = new Set(ids);
  const groups = new Set(state.nodes.filter(node => selected.has(node.id) && node.canvasGroupId).map(node => node.canvasGroupId));
  for (const node of state.nodes) if (groups.has(node.canvasGroupId)) selected.add(node.id);
  return selected;
}

function groupCanvasSelection() {
  const ids = expandCanvasGroupIds(state.selected);
  if (ids.size < 2) return toast("至少选中 2 个节点才能创建编组");
  for (const node of state.nodes) if (ids.has(node.id) && node.canvasGroupId) {
    delete state.canvasGroupFrames[node.canvasGroupId];
    delete state.canvasGroupNames[node.canvasGroupId];
    delete state.canvasGroupCollapsed[node.canvasGroupId];
  }
  const groupId = uid("canvas-group");
  for (const node of state.nodes) if (ids.has(node.id)) node.canvasGroupId = groupId;
  state.selected = ids;
  state.selectedCanvasGroupId = groupId;
  canvasGroupBounds(canvasGroupMembers(groupId));
  if (typeof separateCanvasGroupFromOthers === "function") separateCanvasGroupFromOthers(groupId);
  commitCanvasEdit();
  toast(`已将 ${ids.size} 个节点编组`);
}

function ungroupCanvasSelection() {
  const ids = expandCanvasGroupIds(state.selected);
  let count = 0;
  for (const node of state.nodes) if (ids.has(node.id) && node.canvasGroupId) {
    delete state.canvasGroupFrames[node.canvasGroupId];
    delete state.canvasGroupNames[node.canvasGroupId];
    delete state.canvasGroupCollapsed[node.canvasGroupId];
    delete node.canvasGroupId;
    count++;
  }
  if (!count) return;
  state.selected = ids;
  state.selectedCanvasGroupId = "";
  commitCanvasEdit();
  toast(`已取消编组，保留 ${count} 个节点`);
}

// 编组命名：名称存 state.canvasGroupNames[groupId]，显示在外框左上角，
// 并经 /api/canvas-groups（DesktopApi）暴露给 MCP 伴生服务。
// 就地编辑：点击标题旁 ✎（或右键菜单）把标题切换成输入框，Enter/失焦确认、Esc 取消，不再弹对话框。
let groupInlineRenameId = "";
let groupInlineRenameDraft = "";

function beginCanvasGroupRename(groupId) {
  if (!groupId || canvasGroupMembers(groupId).length < 2) return;
  groupInlineRenameId = groupId;
  groupInlineRenameDraft = String(state.canvasGroupNames?.[groupId] || "");
  renderNodes();
}

function commitCanvasGroupRename(rawValue) {
  if (!groupInlineRenameId) return;
  const groupId = groupInlineRenameId;
  groupInlineRenameId = "";
  groupInlineRenameDraft = "";
  const name = String(rawValue || "").trim().slice(0, 40);
  if (name) state.canvasGroupNames[groupId] = name;
  else delete state.canvasGroupNames[groupId];
  pushHistory();
  renderNodes();
  if (name) toast(`编组已命名：${name}`);
}

// 编组收纳：收纳后外框收缩为一行窄条（名称 + 展开/运行按钮），成员节点、连线、小地图条目全部隐藏。
// 收纳只记状态不挪节点——拖动窄条时整组（含隐藏成员）一起平移，展开后成员仍在原相对位置。
function canvasGroupIsCollapsed(groupId) {
  return Boolean(groupId && state.canvasGroupCollapsed?.[groupId]) && canvasGroupMembers(groupId).length >= 2;
}

function toggleCanvasGroupCollapse(groupId, collapse) {
  const members = canvasGroupMembers(groupId);
  if (!groupId || members.length < 2) return;
  if (collapse) state.canvasGroupCollapsed[groupId] = true;
  else {
    delete state.canvasGroupCollapsed[groupId];
    // 收纳期间普通节点可能被拖进隐藏成员的空隙里，展开时把整组从其他组旁边推开
    separateCanvasGroupFromOthers(groupId);
  }
  state.selected = new Set(members.map(node => node.id));
  state.selectedCanvasGroupId = groupId;
  commitCanvasEdit();
  toast(collapse ? `编组已收纳（${members.length} 个节点）` : "编组已展开");
}

function canvasGroupNodeRect(node) {
  return {
    x: Number(node.x) || 0, y: Number(node.y) || 0,
    w: Number(node.w) || NODE_WIDTH, h: Number(node.h) || NODE_HEIGHT,
  };
}

function canvasGroupBounds(nodes) {
  if (!nodes.length) return { x: 0, y: 0, w: 0, h: 0 };
  const rects = nodes.map(canvasGroupNodeRect);
  const x = Math.min(...rects.map(rect => rect.x)) - CANVAS_GROUP_PAD_X;
  const y = Math.min(...rects.map(rect => rect.y)) - CANVAS_GROUP_PAD_TOP;
  const right = Math.max(...rects.map(rect => rect.x + rect.w)) + CANVAS_GROUP_PAD_X;
  const bottom = Math.max(...rects.map(rect => rect.y + rect.h)) + CANVAS_GROUP_PAD_BOTTOM;
  const bounds = { x, y, w: right - x, h: bottom - y };
  const groupId = nodes[0]?.canvasGroupId;
  if (groupId) (state.canvasGroupFrames ||= {})[groupId] = bounds;
  return bounds;
}

// 选中单个节点：整组被选中（或刚拖过外框）时收敛为只选它，避免误动整组
function selectCanvasNode(id, additive = false) {
  if (!additive && (!state.selected.has(id) || state.selectedCanvasGroupId)) state.selected = new Set([id]);
  else if (additive) state.selected.add(id);
  state.selectedCanvasGroupId = "";
}

function selectCanvasFrameForDrag(groupId) {
  const members = canvasGroupMembers(groupId);
  if (members.length < 2) return [];
  // 外框已完整包含在混合选区中时，拖动它与拖动已选节点一致。
  if (state.selected.size > members.length && members.every(node => state.selected.has(node.id))) {
    state.selectedCanvasGroupId = "";
    return selectedNodes();
  }
  state.selected = new Set(members.map(node => node.id));
  state.selectedCanvasGroupId = groupId;
  return members;
}

function canvasDragGroupFrames(nodes) {
  const ids = new Set(nodes.map(node => node.id));
  const groups = new Set(nodes.map(node => node.canvasGroupId).filter(Boolean));
  const frames = [];
  for (const groupId of groups) {
    const members = canvasGroupMembers(groupId);
    const bounds = canvasGroupBounds(members);
    if (members.every(node => ids.has(node.id))) frames.push({ groupId, ...bounds });
  }
  return frames;
}

// 沿单个轴求允许位移：把"成员外扩边"与"整组平移"都限制在组外节点之外。
// 允许沿已接触的边滑行（tangent），允许反向退出（收缩），正向只走到贴着障碍为止。
function constrainCanvasGroupDelta(nodes, axis, delta, movingIds, blockedGroups) {
  if (!delta) return delta;
  const groups = new Set(nodes.map(node => node.canvasGroupId).filter(Boolean));
  let allowed = delta;
  for (const groupId of groups) {
    const members = canvasGroupMembers(groupId);
    if (members.length < 2) continue; // 只剩一个成员时等同于普通节点，不再套用整组碰撞
    const moving = members.filter(node => movingIds.has(node.id)).map(canvasGroupNodeRect);
    const frame = canvasGroupBounds(members);
    const horizontal = axis === "x", size = horizontal ? "w" : "h";
    const otherAxis = horizontal ? "y" : "x", otherSize = horizontal ? "h" : "w";
    const leading = Math.min(...moving.map(node => node[axis])) - (horizontal ? CANVAS_GROUP_PAD_X : CANVAS_GROUP_PAD_TOP);
    const trailing = Math.max(...moving.map(node => node[axis] + node[size])) + CANVAS_GROUP_PAD_X;
    const beforeGroup = allowed;
    for (const obstacle of state.nodes) {
      if (obstacle.canvasGroupId === groupId || movingIds.has(obstacle.id)) continue;
      const box = canvasGroupNodeRect(obstacle);
      if (frame[otherAxis] > box[otherAxis] + box[otherSize] || frame[otherAxis] + frame[otherSize] < box[otherAxis]) continue;
      const tangent = frame[otherAxis] === box[otherAxis] + box[otherSize] || frame[otherAxis] + frame[otherSize] === box[otherAxis];
      const overlapsAxis = frame[axis] < box[axis] + box[size] && frame[axis] + frame[size] > box[axis];
      if (tangent && overlapsAxis) continue; // 沿接触边滑行，不进入障碍
      // 接触包含拐角：已经轻微重叠的边也继续挡，但允许反向退出
      if (delta > 0 && frame[axis] < box[axis] && frame[axis] + frame[size] <= box[axis] + box[size]) {
        allowed = Math.min(allowed, Math.max(0, box[axis] - trailing));
      } else if (delta < 0 && frame[axis] + frame[size] > box[axis] + box[size] && frame[axis] >= box[axis]) {
        allowed = Math.max(allowed, Math.min(0, box[axis] + box[size] - leading));
      }
    }
    const otherGroupIds = [...new Set(state.nodes.map(node => node.canvasGroupId).filter(id => id && id !== groupId))];
    for (const otherGroupId of otherGroupIds) {
      const box = canvasGroupBounds(canvasGroupMembers(otherGroupId));
      if (frame[otherAxis] >= box[otherAxis] + box[otherSize] || frame[otherAxis] + frame[otherSize] <= box[otherAxis]) continue;
      if (delta > 0 && frame[axis] < box[axis]) allowed = Math.min(allowed, Math.max(0, box[axis] - frame[axis] - frame[size]));
      else if (delta < 0 && frame[axis] > box[axis]) allowed = Math.max(allowed, Math.min(0, box[axis] + box[size] - frame[axis]));
    }
    if (allowed !== beforeGroup) blockedGroups?.add(groupId);
  }
  return allowed;
}

function moveCanvasDragNodes(dragState, point) {
  const moving = dragState.original.map(item => findNode(item.id)).filter(Boolean);
  if (!moving.length) return;
  const first = dragState.original[0];
  const involvesGroup = moving.some(node => node.canvasGroupId);
  if (!involvesGroup) {
    // 未编组：保持改动前的逐节点吸附行为，避免影响普通多选的既有手感
    const dx = point.x - dragState.start.x, dy = point.y - dragState.start.y;
    for (const item of dragState.original) {
      const node = findNode(item.id);
      if (!node) continue;
      node.x = snap(item.x + dx);
      node.y = snap(item.y + dy);
    }
    return;
  }
  // 整组：只吸附一次共享位移，组内成员的相对间距/离格偏移原样保留
  const dx = snap(first.x + point.x - dragState.start.x) - first.x;
  const dy = snap(first.y + point.y - dragState.start.y) - first.y;
  const movingIds = new Set(moving.map(node => node.id));
  dragState.blockedGroups = new Set();
  for (const [axis, delta] of [["x", dx], ["y", dy]]) {
    // 从当前实际位置推进，受阻后仍可滑行、反向时立刻解除阻挡
    const requested = first[axis] + delta - findNode(first.id)[axis];
    const allowed = constrainCanvasGroupDelta(moving, axis, requested, movingIds, dragState.blockedGroups);
    for (const node of moving) node[axis] += allowed;
  }
  for (const frame of dragState.groupFrames || []) {
    state.canvasGroupFrames[frame.groupId] = { x: frame.x + dx, y: frame.y + dy, w: frame.w, h: frame.h };
  }
  const groups = new Set(dragState.original.map(item => findNode(item.id)?.canvasGroupId).filter(Boolean));
  for (const groupId of groups) canvasGroupBounds(canvasGroupMembers(groupId));
}

function ungroupNode(groupId) {
  const group = findNode(groupId);
  if (!group || group.type !== "group") return toast("不是多任务节点");

  const liveIncoming = state.edges.filter(edge => edge.to.node === groupId).map(edge => JSON.parse(JSON.stringify(edge)));
  const liveOutgoing = state.edges.filter(edge => edge.from.node === groupId).map(edge => JSON.parse(JSON.stringify(edge)));
  const restoredIds = new Set();
  const addRestoredEdge = (fromNode, toNode, label = "") => {
    if (!fromNode || !toNode || fromNode === toNode) return;
    if (state.edges.some(edge => edge.from.node === fromNode && edge.to.node === toNode)) return;
    state.edges.push(canvasEdge(fromNode, toNode, label));
  };
  if (group.items) {
    for (const item of group.items) {
      if (item.type === "image") item.h = Math.max(Number(item.h) || 0, 160);
      state.nodes.push(item);
      restoredIds.add(item.id);
    }
    if (group.internalEdges) {
      for (const e of group.internalEdges) state.edges.push(e);
    }
    if (group._extInSources) {
      for (const e of group._extInSources) addRestoredEdge(e.from.node, e.to.node, e.label || "");
    }
    if (group._extOutTargets) {
      for (const e of group._extOutTargets) addRestoredEdge(e.from.node, e.to.node, e.label || "");
    }
    const restoredNodeIds = new Set(group.items.map(item => item.id));
    const internalEdges = group.internalEdges || [];
    const entryNodeIds = group.items.filter(item => !internalEdges.some(edge => edge.to.node === item.id && restoredNodeIds.has(edge.from.node))).map(item => item.id);
    const terminalNodeIds = group.items.filter(item => !internalEdges.some(edge => edge.from.node === item.id && restoredNodeIds.has(edge.to.node))).map(item => item.id);
    const storedIncomingSources = new Set((group._extInSources || []).map(edge => edge.from.node));
    const storedOutgoingTargets = new Set((group._extOutTargets || []).map(edge => edge.to.node));
    for (const edge of liveIncoming) {
      if (storedIncomingSources.has(edge.from.node)) continue;
      for (const entryId of entryNodeIds) addRestoredEdge(edge.from.node, entryId, edge.label || "");
    }
    for (const edge of liveOutgoing) {
      if (storedOutgoingTargets.has(edge.to.node)) continue;
      for (const terminalId of terminalNodeIds) addRestoredEdge(terminalId, edge.to.node, edge.label || "");
    }
  } else if (group.images && group.images.length) {
    const createdImageIds = [];
    for (let i = 0; i < group.images.length; i++) {
      const gImg = group.images[i];
      const imgNode = addNode("image", group.x + i * 260, group.y + 60, false, { ignoredIds: new Set([groupId]) });
      imgNode.image = gImg.image || null;
      imgNode.imageAssetId = gImg.assetId || "";
      imgNode.fileName = gImg.fileName || "";
      imgNode.mime = gImg.mime || "";
      restoredIds.add(imgNode.id);
      createdImageIds.push(imgNode.id);
    }
    for (const edge of liveIncoming) for (const imageId of createdImageIds) addRestoredEdge(edge.from.node, imageId, edge.label || "");
    for (const edge of liveOutgoing) for (const imageId of createdImageIds) addRestoredEdge(imageId, edge.to.node, edge.label || "");
  } else {
    return toast("该多任务节点无可取消的内容");
  }

  state.nodes = state.nodes.filter(n => n.id !== groupId);
  state.edges = state.edges.filter(e => e.from.node !== groupId && e.to.node !== groupId);

  state.selected = restoredIds;
  commitCanvasEdit();
  toast("已取消多任务");
}

function splitMultiInputAiNode(nodeId) {
  const node = findNode(nodeId);
  if (!node || node.type !== "ai-image") return [nodeId];
  if (node.keepCombinedInputs || state.settings.combineParallelInputs === true) return [nodeId];

  const incoming = buildIncomingIndex();
  const directEdges = incoming.get(nodeId) || [];
  if (directEdges.length <= 1) return [nodeId];

  const newNodeIds = [nodeId];
  for (let i = 1; i < directEdges.length; i++) {
    const newAi = JSON.parse(JSON.stringify(node));
    newAi.id = uid("n");
    const position = findFreeNodePosition(node.x + i * (NODE_WIDTH + 40), node.y, Number(newAi.w) || NODE_WIDTH, Number(newAi.h) || AI_NODE_HEIGHT);
    newAi.x = position.x;
    newAi.y = position.y;
    newAi.seq = state.nextNode++;
    newAi.generating = false;
    newAi.generatedImage = null;
    delete newAi.generatedAssetId;
    newAi.taskId = null;
    newAi.batchTasks = null;
    state.nodes.push(newAi);
    newNodeIds.push(newAi.id);
    var edge = directEdges[i];
    var existingEdge = state.edges.find(function(e) { return e.id === edge.id; });
    if (existingEdge) existingEdge.to.node = newAi.id;
  }
  return newNodeIds;
}

function canvasGroupFramesOverlap(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function separateCanvasGroupFromOthers(groupId) {
  const members = canvasGroupMembers(groupId);
  if (members.length < 2) return;
  let bounds = canvasGroupBounds(members);
  for (let attempt = 0; attempt < 100; attempt++) {
    const otherIds = [...new Set(state.nodes.map(node => node.canvasGroupId).filter(id => id && id !== groupId))];
    const hit = otherIds.map(id => canvasGroupBounds(canvasGroupMembers(id))).find(other => canvasGroupFramesOverlap(bounds, other));
    if (!hit) return;
    const dx = snap(hit.x + hit.w + CANVAS_GROUP_PAD_X - bounds.x);
    for (const node of members) node.x += dx;
    bounds = canvasGroupBounds(members);
  }
}
