function canvasGroupExecutionPlan(groupId) {
  const members = canvasGroupMembers(groupId);
  const ids = new Set(members.map(node => node.id));
  const incoming = new Map(members.map(node => [node.id, 0]));
  const outgoing = new Map(members.map(node => [node.id, []]));
  for (const edge of state.edges) if (ids.has(edge.from.node) && ids.has(edge.to.node)) {
    incoming.set(edge.to.node, incoming.get(edge.to.node) + 1);
    outgoing.get(edge.from.node).push(edge.to.node);
  }
  const byPosition = (a, b) => a.x - b.x || a.y - b.y;
  const ready = members.filter(node => incoming.get(node.id) === 0).sort(byPosition);
  const ordered = [];
  while (ready.length) {
    const node = ready.shift(); ordered.push(node);
    for (const id of outgoing.get(node.id)) {
      incoming.set(id, incoming.get(id) - 1);
      if (incoming.get(id) === 0) ready.push(findNode(id));
    }
    ready.sort(byPosition);
  }
  if (ordered.length !== members.length) throw new Error("编组内存在循环连线，请先断开循环后再运行");
  return { ordered: ordered.filter(node => NODE_TYPES[node.type]?.execute && !node.disabled), outgoing };
}

function waitForGroupQueueTasks(node, run, tasks) {
  return new Promise(resolve => {
    const timer = window.setInterval(() => {
      if (run.stopped) for (const task of tasks) if (task.status === "waiting") task.status = "cancelled";
      if (tasks.length && tasks.every(queueTaskIsSettled)) {
        clearInterval(timer);
        resolve(tasks.every(task => task.status === "done"));
      }
    }, 150);
  });
}

// 编组链路的每步之间可能隔着任务级等待（AI 队列单任务可达数分钟），期间用户切走再切回
// 项目页会把全部节点对象换成新身份（saveCurrentPage/restoreData 深克隆），编组所在页也可能
// 不再是当前画布——所以每步执行前必须按 id 重新解析活节点。节点暂时不在当前画布（用户在
// 浏览其他项目）就等它回来再执行，与任务队列"结果自动落回所属项目"的语义一致；节点在任何
// 页都不存在（被删除）才中止该步。不这样做的话 runToolNode 等运行器的 findNode 守卫会静默
// 跳过本步，而成功判定读到的是编组计划时捕获的旧对象（可能还留着上次执行的状态），编组
// 会"正常完成"却什么都没做（2026-11-21 实踩：AI 图生成完成时用户已切到其他页，抠图被静默跳过）。
function resolveGroupNodeForStep(node, run) {
  return new Promise(resolve => {
    const timer = window.setInterval(() => {
      if (run.stopped) { clearInterval(timer); resolve(null); return; }
      const live = findNode(node.id);
      if (live) { clearInterval(timer); resolve(live); return; }
      // 不在当前画布：只要节点还存在于某个项目页数据里就继续等（用户切回即恢复执行）
      const kept = state.pages.some(page => (page.data?.nodes || []).some(item => item.id === node.id));
      if (!kept) { clearInterval(timer); resolve(null); }
    }, 250);
  });
}

async function runGroupedGeneration(node, run, enqueue) {
  const start = aiTaskQueue.items.length;
  if (!enqueue(node.id)) return false;
  const tasks = aiTaskQueue.items.slice(start);
  tasks.forEach(task => task.groupRunId = run.id);
  if (!await waitForGroupQueueTasks(node, run, tasks)) return false;
  return tasks;
}

async function runCanvasGroupNode(node, run) {
  node = await resolveGroupNodeForStep(node, run);
  if (!node || run.stopped) return false;
  run.activeNodeId = node.id;
  renderNodes();
  return NODE_TYPES[node.type]?.execute?.(node, run) ?? true;
}

async function runCanvasGroup(groupId) {
  if (canvasGroupRuns.has(groupId)) return;
  let plan;
  try { plan = canvasGroupExecutionPlan(groupId); }
  catch (error) { return toast(error.message); }
  if (!plan.ordered.length) return toast("该编组没有可执行节点");
  const run = { id: `group-run-${Date.now()}`, groupId, stopped: false, activeNodeId: "", failed: new Set() };
  canvasGroupRuns.set(groupId, run); renderNodes();
  try {
    for (const node of plan.ordered) {
      if (run.stopped) break;
      const blocked = state.edges.some(edge => edge.to.node === node.id && run.failed.has(edge.from.node));
      if (blocked) { run.failed.add(node.id); continue; }
      if (!await runCanvasGroupNode(node, run)) run.failed.add(node.id);
    }
    toast(run.stopped ? "已停止编组运行，未发送任务已截断" : run.failed.size ? `编组运行完成，${run.failed.size} 个节点失败或被跳过` : "编组运行完成");
  } finally {
    canvasGroupRuns.delete(groupId); renderNodes();
  }
}

function stopCanvasGroup(groupId) {
  const run = canvasGroupRuns.get(groupId);
  if (!run) return;
  run.stopped = true;
  const node = findNode(run.activeNodeId);
  if (node?._chatBusy) { node._chatCancelled = true; node._chatAbort?.abort(); }
  if (node?.type === "browser-image") { node._browserRequestId = `stopped-${Date.now()}`; node.generating = false; }
  if (node?.type === "local-sd") window.LocalSD?.cancel?.(node);
  for (const task of aiTaskQueue.items) if (task.groupRunId === run.id && task.status === "waiting") task.status = "cancelled";
  renderTaskQueue(); renderNodes();
}
