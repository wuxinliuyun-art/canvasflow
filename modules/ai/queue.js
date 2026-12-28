const AI_QUEUE_MAX_CONCURRENT = 5;
// 多任务批量(组图/批量参考图,task.groupImage 非空)单独限流:瞬时并发提交过多
// 容易被同步接口拒绝,批量任务同时占满 5 个槽位也会拖慢单个任务的完成节奏
const AI_GROUP_TASK_CONCURRENT = 2;
// 远程 AI 与本地 BiRefNet 分开计数：本地任务不占用远程并发名额，
// 但本地拓展仍固定串行，避免多个任务同时清理同一 input/output 目录。
const aiTaskQueue = { items: [], running: 0, localRunning: 0, groupRunning: 0, nextId: 1 };
const aiApiSlots = { active: 0, waiters: [] };

function aiGenerationConcurrency() {
  const value = Math.trunc(Number(state.settings.generationConcurrency));
  return Math.max(1, Math.min(AI_QUEUE_MAX_CONCURRENT, Number.isFinite(value) && value > 0 ? value : AI_QUEUE_MAX_CONCURRENT));
}
function drainAiApiSlots() {
  while (aiApiSlots.active < aiGenerationConcurrency() && aiApiSlots.waiters.length) aiApiSlots.waiters.shift()();
}
function acquireAiApiSlot(label = "AI任务") {
  return new Promise(resolve => {
    aiApiSlots.waiters.push(() => {
      aiApiSlots.active++;
      let released = false;
      resolve(() => {
        if (released) return;
        released = true;
        aiApiSlots.active = Math.max(0, aiApiSlots.active - 1);
        drainAiApiSlots();
      });
    });
    drainAiApiSlots();
  });
}

function queueTaskStatusText(task) {
  const status = task.status === "waiting" ? "等待发送"
    : task.status === "paused" ? "已暂停"
      : task.status === "submitting" ? "正在提交"
        : task.status === "generating" ? "正在生成"
          : task.status === "downloading" ? "正在下载"
            : task.status === "done" ? (task.warning ? "完成·保存异常" : "已完成")
              : task.status === "failed" ? "失败"
                : "已取消";
  return translateUiString(status);
}

function queueTaskIsUnsent(task) {
  return task.status === "waiting" || task.status === "paused";
}

function queueTaskIsRunning(task) {
  return ["slot-waiting", "submitting", "generating", "downloading"].includes(task.status);
}

function queueTaskIsSettled(task) {
  return ["done", "failed", "cancelled"].includes(task.status);
}

function taskQueueForNode(nodeId) {
  return aiTaskQueue.items.filter(task => task.nodeId === nodeId);
}

// 任务可能属于非激活项目(切换已放开):按 pageId 找回所属页与页内节点
function taskTargetPage(task) {
  return pageById(task.pageId) || null;
}

function nodeFromPageData(page, nodeId) {
  return (page?.data?.nodes || []).find(node => node.id === nodeId) || null;
}

function countForeignUnsettledTasks() {
  return aiTaskQueue.items.filter(task => !queueTaskIsSettled(task) && task.pageId && task.pageId !== state.activePageId).length;
}

function refreshQueuedNodeProgress(nodeId) {
  if (!nodeId) return;
  const node = findNode(nodeId);
  if (!node) return;
  if (node.type === "browser-image") { renderNodes(); return; }
  const tasks = taskQueueForNode(nodeId).filter(task => !node._queueRunId || task.runId === node._queueRunId);
  const pending = tasks.filter(task => !queueTaskIsSettled(task));
  node.generating = pending.some(queueTaskIsRunning);
  if (tasks.length) syncAiNodeTaskProgress(node, tasks);
  else {
    node._aiProgress = null;
    renderNodes();
  }
}

function renderTaskQueue() {
  if (!els.taskQueueList) return;
  let waiting = 0, paused = 0, running = 0;
  for (const task of aiTaskQueue.items) {
    if (task.status === "waiting") waiting++;
    else if (task.status === "paused") paused++;
    else if (queueTaskIsRunning(task)) running++;
  }
  const activeCount = waiting + paused + running;
  els.taskQueueBadge.textContent = String(activeCount);
  els.taskQueueBadge.classList.toggle("hidden", activeCount === 0);
  els.taskQueueBtn.classList.toggle("has-active", running > 0);
  els.taskQueueSummary.textContent = (aiTaskQueue.items.length
    ? (uiLanguage === "en" ? `Running ${running} · Queued ${waiting} · Paused ${paused}` : `运行 ${running} · 等待 ${waiting} · 暂停 ${paused}`)
    : translateUiString("暂无任务")) + (aiQueuePaused && aiTaskQueue.items.length ? (uiLanguage === "en" ? " · Queue paused" : " · 队列已暂停") : "");
  els.taskQueueList.innerHTML = aiTaskQueue.items.length ? aiTaskQueue.items.map((task, index) => {
    const thumbnail = task.thumbnail ? `<img src="${task.thumbnail}" alt="">` : translateUiString("无参考图");
    const canManage = task.kind !== "browser" && queueTaskIsUnsent(task);
    const pauseButton = task.kind === "browser" ? "" : task.status === "waiting" ? `<button data-queue-action="pause" title="${translateUiString("暂停等待任务")}">Ⅱ</button>` : task.status === "paused" ? `<button data-queue-action="resume" title="${translateUiString("继续任务")}">▶</button>` : "";
    const orderButtons = canManage ? `<button data-queue-action="up" title="${translateUiString("向前移动")}">↑</button><button data-queue-action="down" title="${translateUiString("向后移动")}">↓</button><button data-queue-action="remove" title="${translateUiString("删除等待任务")}">×</button>` : "";
    const progress = task.status === "done" ? 100 : Number(task.progress) || 0;
    const runningClass = queueTaskIsRunning(task) ? " is-running" : "";
    const title = task.error || task.warning || task.prompt || "";
    return `<div class="task-queue-item${runningClass}" data-task-id="${task.id}" title="${escapeHtml(title)}">
      <div class="task-queue-thumb">${thumbnail}</div>
      <div class="task-queue-copy">
        <div class="task-queue-title"><span>${escapeHtml(task.label)}</span><span class="task-queue-status">${queueTaskStatusText(task)}</span></div>
        <div class="task-queue-prompt">${escapeHtml(task.prompt || translateUiString("(无文字输入)"))}</div>
        <div class="task-queue-meta">${escapeHtml(task.projectName ? `${task.projectName} · ` : "")}${escapeHtml(task.model)} · ${escapeHtml(task.resolution)} · ${escapeHtml(task.size)}</div>
        ${task.error ? taskQueueErrorMarkup(task.error) : ""}
        <div class="task-queue-mini-progress"><span style="width:${Math.max(0, Math.min(100, progress))}%"></span></div>
      </div>
      <div class="task-queue-actions">${pauseButton}${orderButtons}</div>
    </div>`;
  }).join("") : `<div class="task-queue-empty">${translateUiString("还没有 AI 绘图任务")}</div>`;
}

// 传输层网络错误特征（SSL 被掐/连接被重置/响应中断）——多为本机代理节点或安全软件网络防护所致，
// 命中时在红字报错后追加一条修复建议（2026-11-25 用户要求）
const NETWORK_TRANSPORT_ERROR_RE = /SSL connection|unexpected EOF|transport stream|response ended prematurely|ResponseEnded|远程主机强迫关闭|中止了一个已建立的连接|ECONNRESET|socket hang up|ERR_NETWORK_CHANGED|ERR_INTERNET_DISCONNECTED/i;

function taskQueueErrorMarkup(error) {
  const message = String(error || "");
  const agtokenCheckLink = /AGToken.*(?:HTTP\s*524|任务结果未知)/i.test(message)
    ? `<a class="task-queue-error-link" href="https://agtoken.vip/usage-logs/task" target="_blank" rel="noopener noreferrer">打开 AGToken 任务记录，检查是否已生成</a>`
    : "";
  const repairHint = NETWORK_TRANSPORT_ERROR_RE.test(message)
    ? `<div class="task-error-hint">建议尝试使用杀毒软件的断网修复功能尝试修复网络</div>`
    : "";
  return `<div class="task-queue-error" role="alert"><span>${escapeHtml(message)}</span>${agtokenCheckLink}${repairHint}</div>`;
}

// 一键暂停按钮状态:按钮文字/提示随 aiQueuePaused 切换,状态类供样式高亮
function updateTaskQueuePauseButton() {
  if (!els.taskQueuePauseBtn) return;
  els.taskQueuePauseBtn.textContent = aiQueuePaused ? "继续队列" : "暂停队列";
  els.taskQueuePauseBtn.title = aiQueuePaused ? "继续队列：恢复发送队列中的任务" : "暂停队列：拦截所有未发送任务";
  els.taskQueuePauseBtn.setAttribute("aria-label", aiQueuePaused ? "继续任务队列" : "暂停任务队列");
  els.taskQueuePauseBtn.classList.toggle("is-paused", aiQueuePaused);
}

// 任务实际(或将要)发送的参考图数组:与发送层 taskImages 同源(orderedImages 优先)
function queuedTaskSendImages(task) {
  return task.orderedImages || (task.groupImage ? [...(task.regularImages || []), task.groupImage] : (task.regularImages || []));
}

// 点击任务行查看发送详情:完整文字(可复制)+ 参考图缩略图(按发送顺序,点开灯箱)。
// 等待中任务显示"将发送内容",已提交任务 task.prompt 已被发送层覆写为实际发送的最终文字

function moveQueuedTask(taskId, direction) {
  const index = aiTaskQueue.items.findIndex(task => task.id === taskId);
  if (index < 0) return;
  const targetIndex = index + direction;
  if (targetIndex < 0 || targetIndex >= aiTaskQueue.items.length) return;
  const task = aiTaskQueue.items[index];
  const target = aiTaskQueue.items[targetIndex];
  if (!queueTaskIsUnsent(task) || !queueTaskIsUnsent(target)) return;
  aiTaskQueue.items.splice(index, 1);
  aiTaskQueue.items.splice(targetIndex, 0, task);
  renderTaskQueue();
}

function manageQueuedTask(taskId, action) {
  const task = aiTaskQueue.items.find(item => item.id === taskId);
  if (!task) return;
  if (action === "pause" && task.status === "waiting") task.status = "paused";
  else if (action === "resume" && task.status === "paused") task.status = "waiting";
  else if (action === "remove" && queueTaskIsUnsent(task)) {
    aiTaskQueue.items = aiTaskQueue.items.filter(item => item.id !== taskId);
    refreshQueuedNodeProgress(task.nodeId);
  } else if (action === "up") return moveQueuedTask(taskId, -1);
  else if (action === "down") return moveQueuedTask(taskId, 1);
  renderTaskQueue();
  pumpAiTaskQueue();
}

function queuedGenerationSettings(node) {
  normalizeAiNodeSettings(node);
  return { type: "ai-image", _apiType: node._imageSite || activeApiType(), _model: node._model, _resolution: node._resolution, ...(node._outputPixels === 1600 ? { _outputPixels: 1600 } : {}), _quality: node._quality, _size: node._size, _count: node._count, _mjVersion: node._mjVersion, _mjSpeed: node._mjSpeed, _banana3: node._banana3 ? { ...node._banana3 } : undefined };
}
