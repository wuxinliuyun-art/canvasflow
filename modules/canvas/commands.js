function deleteNodes(ids) {
  if (!ids.size) return;
  state.nodes = state.nodes.filter(n => !ids.has(n.id));
  state.edges = state.edges.filter(e => !ids.has(e.from.node) && !ids.has(e.to.node));
  state.selected.clear();
  state.selectedCanvasGroupId = "";
  // 编组收尾：成员不足 2 个的组自动解散（单个节点不该再受整组碰撞约束），空组连外框一起清掉
  const memberCounts = new Map();
  for (const node of state.nodes) if (node.canvasGroupId) memberCounts.set(node.canvasGroupId, (memberCounts.get(node.canvasGroupId) || 0) + 1);
  for (const groupId of Object.keys(state.canvasGroupFrames || {})) if ((memberCounts.get(groupId) || 0) < 2) delete state.canvasGroupFrames[groupId];
  for (const groupId of Object.keys(state.canvasGroupNames || {})) if ((memberCounts.get(groupId) || 0) < 2) delete state.canvasGroupNames[groupId];
  for (const groupId of Object.keys(state.canvasGroupCollapsed || {})) if ((memberCounts.get(groupId) || 0) < 2) delete state.canvasGroupCollapsed[groupId];
  for (const node of state.nodes) if (node.canvasGroupId && (memberCounts.get(node.canvasGroupId) || 0) < 2) delete node.canvasGroupId;
  commitCanvasEdit();
}

// 节点启用/停用（2026-11-13 移除、2026-11-14 用户要求加回）：停用节点半透明显示，
// collectUpstreamForAI 等读侧守卫跳过它们（不参与收集、执行与运行整组）；存档保留 disabled 字段
function toggleDisabled(ids, disabled = null) {
  state.nodes.forEach(n => {
    if (ids.has(n.id)) n.disabled = disabled === null ? !n.disabled : disabled;
  });
  commitCanvasEdit();
}
