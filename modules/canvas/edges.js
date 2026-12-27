function addEdge(fromNode, toNode) {
  if (fromNode === toNode) return toast("不能连接到自己");
  if (findNode(fromNode)?.type === "screenshot-input") return toast("截图功能节点只接收输入，不能向后连接");
  const target = findNode(toNode);
  if (!target) return;
  if (state.edges.some(e => e.from.node === fromNode && e.to.node === toNode)) return toast("这两个端口已经连接");
  let replacedAngleInputs = 0;
  if (target.type === "angle-image") {
    const before = state.edges.length;
    state.edges = state.edges.filter(e => e.to.node !== toNode);
    replacedAngleInputs = before - state.edges.length;
  }
  state.edges.push(canvasEdge(fromNode, toNode, ""));
  if (state.settings.autoAlign !== false) {
    const source = findNode(fromNode);
    autoAlignEdgeTarget(source, target);
  }
  if (target.type === "angle-image") {
    console.log("[角度变化] 输入连线已更新", { nodeId: toNode, sourceNodeId: fromNode, replaced: replacedAngleInputs });
  }
  if (target.type === "ai-video") refreshAiVideoPrompt(toNode);
  notifyVectorizeInputsChanged([toNode]);
  commitCanvasEdit();
  if (replacedAngleInputs) toast("已断开旧参考图并接入新图片");
}

function removeEdge(id) {
  const edge = state.edges.find(e => e.id === id);
  state.edges = state.edges.filter(e => e.id !== id);
  if (edge) {
    for (const nodeId of [edge.from.node, edge.to.node]) {
      if (findNode(nodeId)?.type === "ai-video") refreshAiVideoPrompt(nodeId);
    }
    notifyVectorizeInputsChanged([edge.from.node, edge.to.node]);
  }
  commitCanvasEdit();
}

function insertNodeIntoEdge(edgeId, nodeId) {
  const edge = state.edges.find(item => item.id === edgeId);
  const node = findNode(nodeId);
  if (!edge || !edgeInsertableNode(node)) return false;
  const fromNode = findNode(edge.from.node);
  const toNode = findNode(edge.to.node);
  if (!fromNode || !toNode) return false;
  if (state.edges.some(item => item.id !== edgeId && item.from.node === fromNode.id && item.to.node === nodeId)
    || state.edges.some(item => item.id !== edgeId && item.from.node === nodeId && item.to.node === toNode.id)) {
    toast("插入失败：节点与连线两端已存在相同连线");
    return false;
  }
  state.edges = state.edges.filter(item => item.id !== edgeId);
  if (node.type === "angle-image") state.edges = state.edges.filter(item => item.to.node !== nodeId);
  if (toNode.type === "angle-image") state.edges = state.edges.filter(item => item.to.node !== toNode.id);
  state.edges.push(canvasEdge(fromNode.id, nodeId, edge.label || ""));
  state.edges.push(canvasEdge(nodeId, toNode.id, ""));
  // 两端同属一个编组时，插入节点随链路入组并刷新组框（已在别的编组里的节点不抢）
  let joinedGroup = "";
  if (fromNode.canvasGroupId && fromNode.canvasGroupId === toNode.canvasGroupId && !node.canvasGroupId) {
    node.canvasGroupId = fromNode.canvasGroupId;
    joinedGroup = node.canvasGroupId;
    canvasGroupBounds(canvasGroupMembers(joinedGroup));
  }
  notifyVectorizeInputsChanged([nodeId, toNode.id]);
  commitCanvasEdit();
  toast(joinedGroup ? "已将节点插入连线，自动连接两端并加入编组" : "已将节点插入连线，自动连接两端");
  console.log("[连线插入] 节点已接入原连线两端", { previous: `${fromNode.id} -> ${toNode.id}`, inserted: nodeId, joinedGroup });
  return true;
}

function disconnectEdges(ids) {
  if (!ids.size) return;
  const affected = new Set();
  for (const edge of state.edges) if (ids.has(edge.from.node) || ids.has(edge.to.node)) { affected.add(edge.from.node); affected.add(edge.to.node); }
  state.edges = state.edges.filter(e => !ids.has(e.from.node) && !ids.has(e.to.node));
  notifyVectorizeInputsChanged([...affected]);
  commitCanvasEdit();
}

function outputNodes() {
  return state.nodes.filter(n => n.type === "output").sort((a, b) => a.y - b.y || a.x - b.x || a.created - b.created);
}

function outputNumber(id) {
  return outputNodes().findIndex(n => n.id === id) + 1;
}

function portPoint(node, side) {
  const rendered = els.nodes.querySelector(`.node[data-id="${node.id}"]`);
  const width = rendered?.offsetWidth || node.w;
  const height = rendered?.offsetHeight || node.h;
  return {
    x: node.x + (side === "out" ? width : 0),
    y: node.y + (Number(node._portAnchorY) || height / 2),
  };
}

function edgeGeometry(a, b) {
  const p1 = portPoint(a, "out");
  const p2 = portPoint(b, "in");
  if (state.settings.smoothEdges) {
    const dx = Math.abs(p2.x - p1.x) * 0.5;
    return { type: "cubic", p1, c1: { x: p1.x + dx, y: p1.y }, c2: { x: p2.x - dx, y: p2.y }, p2 };
  }
  const gap = 60;
  const mid = p2.x > p1.x + gap ? (p1.x + p2.x) / 2 : Math.max(p1.x + gap, p2.x - gap);
  return { type: "polyline", points: [p1, { x: mid, y: p1.y }, { x: mid, y: p2.y }, p2] };
}

function edgePath(a, b) {
  const g = edgeGeometry(a, b);
  if (g.type === "cubic") return `M ${g.p1.x} ${g.p1.y} C ${g.c1.x} ${g.c1.y}, ${g.c2.x} ${g.c2.y}, ${g.p2.x} ${g.p2.y}`;
  return g.points.map((p, i) => `${i ? "L" : "M"} ${p.x} ${p.y}`).join(" ");
}

function edgeSamplePoints(a, b) {
  const g = edgeGeometry(a, b);
  if (g.type === "polyline") return g.points;
  const points = [];
  const steps = 32;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    points.push({
      x: mt * mt * mt * g.p1.x + 3 * mt * mt * t * g.c1.x + 3 * mt * t * t * g.c2.x + t * t * t * g.p2.x,
      y: mt * mt * mt * g.p1.y + 3 * mt * mt * t * g.c1.y + 3 * mt * t * t * g.c2.y + t * t * t * g.p2.y,
    });
  }
  return points;
}

function segmentsIntersect(p1, p2, p3, p4) {
  const d = (p2.x - p1.x) * (p4.y - p3.y) - (p2.y - p1.y) * (p4.x - p3.x);
  if (!d) return false;
  const t = ((p3.x - p1.x) * (p4.y - p3.y) - (p3.y - p1.y) * (p4.x - p3.x)) / d;
  const u = ((p3.x - p1.x) * (p2.y - p1.y) - (p3.y - p1.y) * (p2.x - p1.x)) / d;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1;
}

function renderEdges() {
  els.edges.innerHTML = "";
  for (const e of state.edges) {
    const a = findNode(e.from.node);
    const b = findNode(e.to.node);
    if (!a || !b) continue;
    // 收纳编组的成员节点隐藏时，与它们相连的连线一并隐藏（展开后恢复）
    if ((a.canvasGroupId && canvasGroupIsCollapsed(a.canvasGroupId)) || (b.canvasGroupId && canvasGroupIsCollapsed(b.canvasGroupId))) continue;
    const d = edgePath(a, b);
    const hit = document.createElementNS("http://www.w3.org/2000/svg", "path");
    hit.setAttribute("class", "edge-hit");
    hit.setAttribute("d", d);
    hit.dataset.edgeId = e.id;    hit.addEventListener("dblclick", ev => {
      ev.stopPropagation();
      removeEdge(e.id);
    });
    hit.addEventListener("contextmenu", ev => {
      ev.preventDefault();
      ev.stopPropagation();
      showMenu(ev.clientX, ev.clientY, [["取消连线", () => removeEdge(e.id)]]);
    });
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    const dropReady = edgeDropArmed && e.id === edgeDropTargetId;
    const releaseReady = nodeReleaseTargetId && (e.from.node === nodeReleaseTargetId || e.to.node === nodeReleaseTargetId);
    let edgeClass = "edge";
    if (dropReady) edgeClass += " edge-drop-ready";
    if (releaseReady) edgeClass += " edge-release-ready";
    path.setAttribute("class", edgeClass);
    path.setAttribute("d", d);
    els.edges.appendChild(hit);
    els.edges.appendChild(path);
  }
  if (connectDraft) {
    const draftTarget = { x: connectDraft.end.x, y: connectDraft.end.y - NODE_HEIGHT / 2, w: 0, h: NODE_HEIGHT };
    const draftSource = { x: connectDraft.start.x - NODE_WIDTH, y: connectDraft.start.y - NODE_HEIGHT / 2, w: NODE_WIDTH, h: NODE_HEIGHT };
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("class", "edge");
    path.setAttribute("d", edgePath(draftSource, draftTarget));
    els.edges.appendChild(path);
  }
}

function strokeSmoothPath(points) {
  if (points.length < 3) return `M ${points.map(p => `${p.x} ${p.y}`).join(" L ")}`;
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const mx = (points[i].x + points[i + 1].x) / 2;
    const my = (points[i].y + points[i + 1].y) / 2;
    d += ` Q ${points[i].x} ${points[i].y}, ${mx} ${my}`;
  }
  const last = points[points.length - 1];
  d += ` L ${last.x} ${last.y}`;
  return d;
}

function renderCutStroke() {
  const svg = els.gestureStroke;
  svg.innerHTML = "";
  if (!cutStroke || cutStroke.points.length < 2) return;
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("class", "cut-stroke-line");
  path.setAttribute("d", strokeSmoothPath(cutStroke.points));
  svg.appendChild(path);
}

function applyCutStroke(points) {
  if (points.length < 2) return;
  const hitEdges = [];
  for (const e of state.edges) {
    const a = findNode(e.from.node);
    const b = findNode(e.to.node);
    if (!a || !b) continue;
    const samples = edgeSamplePoints(a, b);
    outer: for (let i = 0; i < samples.length - 1; i++) {
      for (let j = 0; j < points.length - 1; j++) {
        if (segmentsIntersect(samples[i], samples[i + 1], points[j], points[j + 1])) {
          hitEdges.push(e);
          break outer;
        }
      }
    }
  }
  if (!hitEdges.length) return;
  const ids = new Set(hitEdges.map(e => e.id));
  state.edges = state.edges.filter(e => !ids.has(e.id));
  const bridged = bridgeCutEdges(hitEdges);
  commitCanvasEdit();
  toast(bridged ? `已切断 ${ids.size} 条连线，两端节点已重新连接` : `已切断 ${ids.size} 条连线`);
  console.log("[划线切线] 手势完成", { cut: ids.size, bridged });
}
