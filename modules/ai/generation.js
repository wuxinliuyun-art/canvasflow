function updateQueuedTask(task, status, progress) {
  task.status = status;
  if (progress !== undefined) task.progress = progress;
  refreshQueuedNodeProgress(task.nodeId);
  renderTaskQueue();
  if (task.source === "screenshot" && status !== "slot-waiting") notifyScreenshotTask(task);
}

async function runQueuedGeneration(task, submit, poll) {
  updateQueuedTask(task, "slot-waiting");
  const release = task.localMatting ? null : await acquireAiApiSlot(task.label || task.id);
  let result;
  try {
    updateQueuedTask(task, "submitting", 0);
    result = await submit(task);
    if (!task.localMatting) {
      updateQueuedTask(task, "generating");
      result = await poll(progress => updateQueuedTask(task, task.status, progress));
    }
  } finally {
    release?.();
  }
  updateQueuedTask(task, "downloading", 96);
  return result;
}

async function submitQueuedImage(task) {
  const taskImages = task.orderedImages || (task.groupImage ? [...task.regularImages, task.groupImage] : task.regularImages);
  console.debug("[AI队列] 提交参考图顺序", {
    taskId: task.id,
    images: taskImages.map(image => image?.fileName || image?.assetId || "未命名图片"),
  });
  if (task.localMatting) return runLocalRegionMatting(task);
  // PR-5 图片批注：发送前合成定位图与提示词。原图序号不变、定位图统一追加到尾部；
  // taskImages（任务原始参考图）永不改动，每次尝试都从它重新推导，定位图天然不会重复插入；
  // 提示词每次尝试都从固定来源 _annotationPromptSource（首次捕获的原始 prompt）重算，
  // 与当轮实际发送数组严格一致（定位图成败、超限、未知上限等降级都会如实反映到编号说明中）。
  let sendImages = taskImages;
  let sendPrompt = task.prompt;
  let annotationApplied = false;
  const annotationModule = window.CanvasFlowImageAnnotations;
  if (annotationModule?.hasAnnotatedReference(taskImages)) {
    if (task._annotationPromptSource === undefined) task._annotationPromptSource = task.prompt ?? ""; // 原始 prompt 来源，只捕获一次
    const locatorLimit = annotationModelImageLimit(task.generationSettings);
    const prepared = await annotationModule.prepareSubmission(task._annotationPromptSource, taskImages, async (reference, refs) => {
      try {
        const original = await materializeReferenceImage(reference);
        const locator = await annotationModule.createLocatorImage(original, refs);
        return { image: locator, assetId: "", fileName: `${reference.fileName || "image"}-批注定位图.png`, mime: "image/png", _annotationLocator: true };
      } catch (error) {
        console.warn("[图片批注] 定位图创建失败，该图仅按坐标说明提交", error);
        return null;
      }
    }, locatorLimit);
    sendImages = prepared.references;
    sendPrompt = prepared.prompt;
    annotationApplied = true;
    if (prepared.annotatedCount && !prepared.locatorAllowed) {
      console.warn(locatorLimit
        ? `[图片批注] 参考图 ${taskImages.length} 张 + 定位图 ${prepared.annotatedCount} 张超出模型上限 ${locatorLimit}，本次仅按坐标说明提交（不删原图）`
        : `[图片批注] 模型 ${task.generationSettings?._model || "?"} 未声明参考图上限，保守跳过定位图，仅按坐标说明提交（不删原图）`);
    }
    if (sendImages !== taskImages) {
      console.debug("[图片批注] 最终发送数组", { taskId: task.id, images: sendImages.map(image => image?.fileName || "未命名图片") });
    }
  }
  // 带配色标注箭头的参考图:按本次实际发送的图片顺序内置颜色修改提示词;子句文本只计算一次
  // （序号基于最终数组 sendImages 计算；尾部追加规则下原图序号跨尝试稳定，重试复用同一子句文本是安全的）
  if (task._arrowNoteClause === undefined) {
    const colorArrowIndexes = sendImages.map((image, index) => image?.hasColorArrowNotes ? index + 1 : 0).filter(Boolean);
    task._arrowNoteClause = colorArrowIndexes.length ? `根据第${colorArrowIndexes.join("、")}张图标注要求进行颜色修改，未标注部分不要改动，生成结果中不要带选框、箭头、标注` : "";
  }
  if (task._arrowNoteClause) {
    if (annotationApplied) {
      // 批注任务：sendPrompt 每轮从固定来源整体重算，此处拼接不会跨轮累积
      sendPrompt = sendPrompt ? `${sendPrompt}，${task._arrowNoteClause}` : task._arrowNoteClause;
    } else if (task._arrowNoteAppended !== true) {
      // 非批注任务：保持上游"子句只拼接一次"语义
      sendPrompt = sendPrompt ? `${sendPrompt}，${task._arrowNoteClause}` : task._arrowNoteClause;
      task._arrowNoteAppended = true;
    }
  }
  // Persist the same fallback text sent to the API, including image-only requests.
  if (!sendPrompt && taskImages.length) sendPrompt = "generate an image";
  task.prompt = sendPrompt; // 与本次实际发送一致（导出 PNG 的 generationPrompt 取此值）
  task.taskId = await submitGeneration(task.prompt, sendImages, task.generationSettings);
  if (task.generationSettings?._agtokenRoutedModel) {
    // 2K 固定走官渠是常态规则：任务面板如实显示实际提交的模型，节点模型保持用户所选不变
    task.model = task.generationSettings._agtokenRoutedModel;
  }
  if (task.generationSettings?._agtokenFallbackFrom) {
    // 官渠兜底已在提交层触发：任务面板改显官渠模型，并把仍是触发前模型的活节点一并切过去
    // （活节点若已被用户中途手动换模型则不覆盖）
    task.model = task.generationSettings._model;
    const fallbackLiveNode = findNode(task.nodeId);
    if (fallbackLiveNode && fallbackLiveNode._model === task.generationSettings._agtokenFallbackFrom) {
      fallbackLiveNode._model = task.generationSettings._model;
      renderNodes();
    }
  }
}

async function runQueuedAiTask(task) {
  // 切换项目已放开:任务节点可能不在当前页,按 pageId 从页数据兜底解析
  let node = findNode(task.nodeId) || nodeFromPageData(taskTargetPage(task), task.nodeId);
  if (!node && task.source !== "screenshot") throw new Error("对应的 AI 绘图节点已被删除");
  const imageUrls = await runQueuedGeneration(task, submitQueuedImage, progress => {
    const model = task.generationSettings?._model;
    return pollTask(task.taskId, progress, isImage25ExtModel(model) || model === "midjourney", model === "midjourney" ? 600 : 120);
  });
  const urls = Array.isArray(imageUrls) ? imageUrls : [imageUrls];
  // 落位前必须按 id 重新解析节点:任务运行期间用户可能切走又切回、撤销重做或新建项目,
  // saveCurrentPage/restoreData 的深克隆会替换全部节点对象,启动时捕获的 node 会失联——
  // 只在"任务属于其他项目"时重解析不够,同项目切回后也要落到当前画布的活节点上,
  // 否则 node-preview 结果写进失联对象,任务显示已完成而画布无图
  const liveNode = findNode(task.nodeId);
  node = liveNode || nodeFromPageData(taskTargetPage(task), task.nodeId) || node;
  if (task.groupRunId && canvasGroupRuns.get(node?.canvasGroupId)?.id === task.groupRunId && canvasGroupRuns.get(node.canvasGroupId).stopped) {
    task.status = "cancelled";
    if (node) node.generating = false;
    return;
  }
  if (!liveNode && node) {
    // 离页节点没人清理进度状态,切回时会卡"生成中",这里直接清掉(同节点其余任务的进度回调会重建)
    node.generating = false;
    delete node._aiProgress;
  }
  const expectedCount = isImage25ExtModel(task.generationSettings?._model)
    ? Math.max(1, Math.min(4, Number(task.generationSettings?._count) || 1))
    : 1;
  if (urls.length < expectedCount) console.warn("[生成结果] 返回图片数量少于请求数量", { taskId: task.id, expectedCount, actualCount: urls.length });
  const baseOrder = Math.max(0, Number(task.resultOrder) || 0);
  // 预览模式：第一张留在节点预览，其余图片节点从 baseOrder 起紧凑排布（单图任务两者等价）
  const firstResultStaysInNode = task.resultMode === "node-preview";
  const externalResultCount = Math.max(0, urls.length - (firstResultStaysInNode ? 1 : 0));
  const totalResults = firstResultStaysInNode
    ? baseOrder + externalResultCount
    : Math.max(Number(task.resultCount) || 0, baseOrder + externalResultCount);
  task.outputPaths = [];
  for (let index = 0; index < urls.length; index++) {
    let dataUrl;
    try {
      dataUrl = await fetchGeneratedImage(urls[index], task.generationSettings?._outputPixels);
    } catch (downloadError) {
      // 任务在服务端已生成并计费，把未下载的结果链接暂存到节点，避免网络抖动导致整单损失
      recordNodePendingResults(node, task, urls.slice(index));
      console.error("[生成结果] 下载失败，已在节点保留重新下载入口", { taskId: task.id, nodeId: node?.id || "", url: urls[index], message: downloadError.message });
      throw new Error(`任务已完成，但结果图片下载失败（${downloadError.message}）。已生成的结果链接约24小时内有效，可在节点上点击“重新下载结果”取回`);
    }
    if (task.source === "screenshot") {
      await applyScreenshotQueuedResult(task, dataUrl);
      if (task.outputPath) task.outputPaths.push(task.outputPath);
      continue;
    }
    const resultTask = index === 0 ? task : {
      ...task,
      id: `${task.id}-${index + 1}`,
      resultMode: "image-node",
      resultOrder: baseOrder + index - (firstResultStaysInNode ? 1 : 0),
      resultCount: totalResults,
      resultImageIndex: index,
      outputPath: "",
    };
    if (index === 0) {
      resultTask.resultOrder = baseOrder;
      resultTask.resultCount = totalResults;
    }
    await applyQueuedResult(resultTask, node, dataUrl);
    if (resultTask.outputPath) task.outputPaths.push(resultTask.outputPath);
  }
  task.outputPath = task.outputPaths[0] || task.outputPath || "";
  clearNodePendingResults(node, task);
  task.status = "done";
  task.progress = 100;
  notifyScreenshotTask(task);
  const landedPage = taskTargetPage(task);
  if (landedPage && landedPage.id !== state.activePageId && task.source !== "screenshot") {
    toast(`结果已落回项目「${landedPage.name || "未命名"}」`);
  }
}

function runQueuedTask(task) {
  return task.kind === "video" ? runQueuedVideoTask(task) : runQueuedAiTask(task);
}

// 并发任务错峰提交：同步接口(如 agtoken)对同一密钥的瞬时并发提交可能被上游拒绝。
// 以"最近一次提交时间"为基准保证任意两次任务启动至少间隔 AI_TASK_SUBMIT_STAGGER_MS，
// 无论触发来源是入队、错峰定时器还是任务完成补位(补位不会被瞬时完成的任务绕过)。
// 多任务批量任务(groupImage 非空)单独用更长的组间隔 AI_GROUP_TASK_STAGGER_MS：
// 十几连发 500ms 一发太密，组与组之间留 2 秒缓冲，降低触发上游风控/限流的概率。
const AI_TASK_SUBMIT_STAGGER_MS = 500;
const AI_GROUP_TASK_STAGGER_MS = 2000;
let aiQueueStaggerTimer = null;
let aiQueueLastSubmitAt = 0;
// 任务队列一键暂停:暂停后 pump 不再启动任何未发送任务(等待中/新入队都被拦截),
// 已在生成中的任务无法中途撤回,继续跑完;状态仅存内存,刷新页面自动复位
let aiQueuePaused = false;

function pumpAiTaskQueue() {
  if (aiQueueStaggerTimer) { clearTimeout(aiQueueStaggerTimer); aiQueueStaggerTimer = null; }
  if (aiQueuePaused) { renderTaskQueue(); return; }

  // 本地抠图拥有独立的单任务通道，不等待远程 AI 槽位，也不参与远程提交错峰。
  if (aiTaskQueue.localRunning < 1) {
    const localTask = aiTaskQueue.items.find(item => item.kind !== "browser" && item.localMatting && item.status === "waiting");
    if (localTask) {
      aiTaskQueue.localRunning++;
      runQueuedTask(localTask).catch(error => {
        localTask.status = "failed";
        localTask.error = error.message;
        console.error("[本地抠图队列] 任务执行失败", { taskId: localTask.id, nodeId: localTask.nodeId, message: error.message });
      }).finally(() => {
        aiTaskQueue.localRunning--;
        refreshQueuedNodeProgress(localTask.nodeId);
        renderTaskQueue();
        pumpAiTaskQueue();
      });
    }
  }

  while (aiTaskQueue.running < aiGenerationConcurrency()) {
    // 批量任务(组图/批量参考图,groupImage 非空)单独限流:达到批量上限时跳过它
    // 继续找普通任务,避免批量批次占满全部远程槽位;前方没有可启动任务时自然等补位
    const task = aiTaskQueue.items.find(item => item.kind !== "browser" && !item.localMatting && item.status === "waiting"
      && (!item.groupImage || aiTaskQueue.groupRunning < AI_GROUP_TASK_CONCURRENT));
    if (!task) break;
    // 批量任务用更长的组间隔(2 秒),普通任务维持 500ms 错峰
    const requiredGap = task.groupImage ? AI_GROUP_TASK_STAGGER_MS : AI_TASK_SUBMIT_STAGGER_MS;
    const sinceLastSubmit = Date.now() - aiQueueLastSubmitAt;
    if (sinceLastSubmit < requiredGap) {
      aiQueueStaggerTimer = setTimeout(() => { aiQueueStaggerTimer = null; pumpAiTaskQueue(); }, requiredGap - sinceLastSubmit);
      break;
    }
    aiQueueLastSubmitAt = Date.now();
    aiTaskQueue.running++;
    if (task.groupImage) aiTaskQueue.groupRunning++;
    runQueuedTask(task).catch(error => {
      task.status = "failed";
      task.error = error.message;
      notifyScreenshotTask(task, error.message);
      console.error("[任务队列] 任务执行失败", { taskId: task.id, nodeId: task.nodeId, message: error.message });
    }).finally(() => {
      aiTaskQueue.running--;
      if (task.groupImage) aiTaskQueue.groupRunning--;
      refreshQueuedNodeProgress(task.nodeId);
      renderTaskQueue();
      pumpAiTaskQueue();
    });
  }
  renderTaskQueue();
}

function buildAiQueueTasks(node, upstream, resultMode, runId) {
  const generationSettings = queuedGenerationSettings(node);
  const nativeBatch = isImage25ExtModel(generationSettings._model);
  const count = Math.max(1, Math.min(4, Number(generationSettings._count) || 1));
  // gpt-image-2.5 系单个任务带 n=1-4；其余模型把“生成张数”拆成多个独立任务，每个任务生成 1 张
  const imagesPerRequest = nativeBatch ? count : 1;
  const tasksPerRequest = nativeBatch ? 1 : count;
  const groupImages = upstream.groupImages || [];
  const groupTexts = upstream.groupTexts || [];
  // 纯文字组(组内 ≥2 个非空文字节点、无组图):每个文字节点拆一个任务、各自成提示词,上游参考图进入每个任务;
  // 有组图时维持“每组图一任务”,组内文字共享到全部任务。branchTexts 由 enqueueAiNode 传入(所在分支文字,不含组文字)。
  const textTaskSplit = !groupImages.length && groupTexts.length > 1;
  const branchTexts = Array.isArray(upstream.branchTexts) ? upstream.branchTexts : [];
  const taskSources = groupImages.length ? groupImages : (textTaskSplit ? groupTexts : [null]);
  const page = currentPage();
  const existingResultCount = state.nodes.filter(item => item.type === "image" && item.aiSourceNodeId === node.id).length;
  const tasks = taskSources.map((source, index) => {
    const groupImage = typeof source === "string" ? null : (source ? { ...source } : null);
    return {
    id: `q${aiTaskQueue.nextId++}`,
    nodeId: node.id,
    pageId: state.activePageId,
    runId,
    projectName: page?.name || "项目",
    exportFolder: state.settings.exportFolderLabel || "export",
    label: `${node.seq ? `AI #${node.seq}` : "AI 绘图"}${taskSources.length > 1 ? ` · ${index + 1}/${taskSources.length}` : ""}`,
    prompt: textTaskSplit ? [...branchTexts, source].join("，") : [...branchTexts, ...groupTexts].join("，"),
    regularImages: upstream.images.map(image => ({ ...image })),
    groupImage,
    orderedImages: (groupImage ? [...(upstream.orderedRefs || []), groupImage] : (upstream.orderedRefs || []))
      .slice()
      .sort((a, b) => (a._x || 0) - (b._x || 0))
      .map(image => ({ ...image })),
    groupIndex: groupImage ? index : -1,
    referenceName: groupImage?.fileName || upstream.images[0]?.fileName || "生成结果",
    thumbnail: groupImage?.image || upstream.images[0]?.image || "",
    generationSettings: { ...generationSettings },
    model: generationSettings._model,
    resolution: generationSettings._resolution,
    size: generationSettings._size,
    resultMode: groupImages.length || textTaskSplit ? "image-node" : resultMode,
    resultOrder: existingResultCount + index * imagesPerRequest,
    resultCount: existingResultCount + taskSources.length * imagesPerRequest,
    status: "waiting",
    progress: 0,
    created: Date.now() + index,
  };
  });
  if (tasksPerRequest <= 1) return tasks;
  const split = [];
  for (const task of tasks) {
    split.push(task);
    for (let k = 1; k < tasksPerRequest; k++) {
      split.push({
        ...task,
        id: `q${aiTaskQueue.nextId++}`,
        regularImages: task.regularImages.map(image => ({ ...image })),
        orderedImages: task.orderedImages.map(image => ({ ...image })),
        groupImage: task.groupImage ? { ...task.groupImage } : null,
        created: task.created + k,
      });
    }
  }
  return split;
}

function enqueueAiNode(nodeId, resultMode = "node-preview") {
  const planned=findNode(nodeId);
  if (planned?.folioReferencePair) {
    const branches=collectUpstreamForAI(nodeId).branches;
    const imgs=branches[0]?.images || [];
    if(branches.length!==1 || imgs.length!==2 || findNode(imgs[0]._nodeId)?.type!=="ai-image" || findNode(imgs[1]._nodeId)?.type!=="image"){
      toast("请先完成上游参考图，并保持第一张为上游成图、第二张为白底图。");
      return 0;
    }
  }
  if (planned?.bookRow) {
    const upstream=collectUpstreamForAI(nodeId);
    const inputs=planned.bookRow.slice(0,-1).map(findNode);
    const incoming=buildIncomingIndex();
    const broken=[...planned.bookRow,nodeId].some((id,i)=>{
      const edges=incoming.get(id)||[];
      return i===0 ? edges.length!==0 : edges.length!==1 || edges[0].from.node!==planned.bookRow[i-1];
    });
    const images=upstream.branches[0]?.images || [];
    if (broken || upstream.branches.length!==1 || images.length!==inputs.length || upstream.groupImages.length ||
        inputs.some((n,i)=>!n || images[i]?._nodeId!==n.id || (n.bookSlot && !state.bookPins?.[n.bookSlot]))) {
      toast("请先确认所需的作品集参考图，并保持单行串联顺序。");
      return 0;
    }
    resultMode="image-node";
  }
  const splitIds = splitMultiInputAiNode(nodeId);
  if (splitIds.length > 1) {
    notifyParallelImageTasks();
    pushHistory();
  }
  let added = 0;
  for (const id of splitIds) {
    const node = findNode(id);
    if (!node || node.disabled) continue;
    if (taskQueueForNode(id).some(task => !queueTaskIsSettled(task))) {
      toast("该 AI 节点已有等待或运行中的任务");
      continue;
    }
    refreshAiPrompt(id);
    const upstream = collectUpstreamForAI(id);
    const branches = upstream.branches?.length ? upstream.branches : [{ texts: [], images: [] }];
    const hasInputs = upstream.texts.length || upstream.groupImages.length || branches.some(branch => branch.images.length);
    if (!hasInputs) continue;
    const runId = `run-${Date.now()}-${aiTaskQueue.nextId}`;
    node._queueRunId = runId;
    // 扇入(图片线或文字/变量线并列)时按线拆任务;多任务结果各自生成图片节点
    if (branches.length > 1) notifyParallelImageTasks();
    const effectiveResultMode = branches.length > 1 || state.settings.aiResultAsImageNode === true ? "image-node" : resultMode;
    const generationSettings = queuedGenerationSettings(node);
    const imagesPerRequest = isImage25ExtModel(generationSettings._model) ? Math.max(1, Math.min(4, Number(generationSettings._count) || 1)) : 1;
    const existingResultCount = state.nodes.filter(item => item.type === "image" && item.aiSourceNodeId === node.id).length;
    const baseLabel = node.seq ? `AI #${node.seq}` : "AI 绘图";
    const tasks = [];
    for (const branch of branches) {
      tasks.push(...buildAiQueueTasks(node, {
        ...upstream,
        texts: [...(branch.texts || []), ...upstream.groupTexts],
        branchTexts: branch.texts || [],
        images: branch.images,
        orderedRefs: branch.images,
      }, effectiveResultMode, runId));
    }
    tasks.forEach((task, index) => {
      task.resultOrder = existingResultCount + index * imagesPerRequest;
      task.resultCount = existingResultCount + tasks.length * imagesPerRequest;
      task.label = `${baseLabel}${tasks.length > 1 ? ` · ${index + 1}/${tasks.length}` : ""}`;
    });
    // 按“生成张数”拆出的任务(单支线、无组图、预览模式)：第一张仍留在节点预览，其余各自生成图片节点
    if (effectiveResultMode === "node-preview" && tasks.length > 1 && tasks[0].resultMode === "node-preview") {
      tasks.forEach((task, index) => {
        if (!index) return;
        task.resultMode = "image-node";
        task.resultOrder = existingResultCount + index - 1;
        task.resultCount = existingResultCount + tasks.length - 1;
      });
    }
    if (effectiveResultMode === "node-preview") {
      node.generatedImage = null;
      delete node.generationPrompt;
      delete node.generatedAssetId;
      node.outputPath = "";
    }
    delete node._pendingResults;
    aiTaskQueue.items.push(...tasks);
    added += tasks.length;
    refreshQueuedNodeProgress(id);
  }
  if (added) {
    render();
    renderTaskQueue();
    pumpAiTaskQueue();
    toast(`已加入任务队列：${added} 个任务`);
  }
  return added;
}

async function generateAiImage(nodeId) {
  const node = findNode(nodeId);
  if (!node || node.type !== "ai-image") return;
  if (!activeApiKey(state.settings.imageMultiSite ? node._imageSite : undefined)) {
    toast("请先在设置中填入 API Key");
    return;
  }
  enqueueAiNode(nodeId, "node-preview");
}
