// 只构造连线。校验、撤销及渲染由各入口负责，兼容不含 label 的旧连线。
function canvasEdge(from, to, label, id = uid("e")) {
  const edge = { id, from: { node: from, port: "out" }, to: { node: to, port: "in" } };
  if (label !== undefined) edge.label = label;
  return edge;
}

function connectNodeSources(node, sourceIds, allowOutput = false) {
  for (const id of sourceIds || []) {
    const source = findNode(id);
    if (source && (allowOutput || source.type !== "output")) state.edges.push(canvasEdge(id, node.id));
  }
}

function appendNodeChain(nodes) {
  for (let i = 1; i < nodes.length; i++) state.edges.push(canvasEdge(nodes[i - 1].id, nodes[i].id, ""));
}

function replaceInternalChain(nodes, ids) {
  state.edges = state.edges.filter(e => !ids.has(e.from.node) || !ids.has(e.to.node));
  appendNodeChain(nodes);
}

// 划线和隔离均只桥接相邻的两条断边，按入边、出边原顺序跳过自环和重复。
function bridgeCutEdges(incoming, outgoing = incoming) {
  if (!incoming.length || !outgoing.length) return 0;
  const next = new Map();
  for (const edge of outgoing) {
    const id = edge.from.node;
    if (!next.has(id)) next.set(id, []);
    next.get(id).push(edge);
  }
  const linked = new Map();
  for (const { from, to } of state.edges) {
    if (!linked.has(from.node)) linked.set(from.node, new Set());
    linked.get(from.node).add(to.node);
  }
  let count = 0;
  for (const first of incoming) {
    const from = first.from.node;
    if (!linked.has(from)) linked.set(from, new Set());
    const targets = linked.get(from);
    for (const second of next.get(first.to.node) || []) {
      const to = second.to.node;
      if (from === to || targets.has(to)) continue;
      state.edges.push(canvasEdge(from, to, ""));
      targets.add(to);
      count++;
    }
  }
  return count;
}
