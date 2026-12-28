function collectUpstreamForAI(nodeId, incoming) {
  incoming = incoming || buildIncomingIndex();
  const result = { texts: [], images: [], groupImages: [], groupTexts: [], orderedRefs: [], branches: [] };
  const aiNode = findNode(nodeId);
  const keepCombined = aiNode?.type !== "tool-node" && (aiNode?.keepCombinedInputs === true
    // Seedance 参考图和可灵首尾帧可能来自独立连线，入队前统一汇总、去重并按横坐标排序。
    || (aiNode?.type === "ai-video" && (/seedance/i.test(aiNode._model)
      || videoCatalogEntry(aiNode._model)?.imageMode === "start_end"))
    || (aiNode?.type === "ai-image" && state.settings.combineParallelInputs === true));
  const groupsSeen = new Set();

  function imageRef(n, image, assetId) {
    // PR-5 图片批注：仅当节点带批注字段时附加规范化 annotations（发送准备阶段只读；无批注节点结构不变）
    const annotationModule = window.CanvasFlowImageAnnotations;
    const annotations = annotationModule && (Array.isArray(n.imageAnnotations) || Array.isArray(n.comments)) ? annotationModule.readNodeAnnotations(n) : null;
    return { image, assetId: assetId || "", fileName: n.fileName, mime: n.mime, _x: n.x, _y: n.y, _nodeId: n.id, hasColorArrowNotes: !!n.hasColorArrowNotes, ...(annotations ? { annotations } : {}) };
  }

  // 深度优先展开上游,返回该子图的分支列表;每个分支是 { texts, images }。
  // 一个节点同时接多条线(扇入)时按线拆分支:图片线携带路径上的图片,
  // 文字/变量线携带该线文字;每条线独立成任务,与汇聚节点自身图片融合。
  // 文字/变量节点沿所在支线向上游透传(串联文字按路径顺序合并);只有 AI/角度节点是语义边界。
  function visit(id, pathVisited) {
    if (pathVisited.has(id)) return [];
    const nextVisited = new Set(pathVisited);
    nextVisited.add(id);
    const n = findNode(id);
    if (!n || n.disabled) return [];
    if (isLinkedUpscaleNode(n) || isAutoMattingTool(n)) {
      // 放大/自动抠图等链式工具节点:取其运行产出的结果图片节点作为参考,不再向上追溯
      const images = linkedToolOutputs(n).map(output => imageRef(output, output.image, output.imageAssetId));
      return images.length ? [{ texts: [], images }] : [];
    }
    if (n.type === "ai-image" || n.type === "angle-image" || n.type === "browser-image" || n.type === "local-sd") {
      // AI/角度/浏览器生图节点截断:取其已生成图片作为参考,不再向上追溯
      if (n.generatedImage) return [{ texts: [], images: [imageRef(n, n.generatedImage, n.generatedAssetId)] }];
      return [];
    }
    if (n.type === "chat") {
      // 对话节点是语义边界:框内保留「关键词+分隔线+最新结果」,下游只取最新结果;生成期间读最近一条回复;不向上追溯
      const chatOutput = chatNodeOutputText(n).trim();
      return chatOutput ? [{ texts: [chatOutput], images: [] }] : [];
    }
    const upstream = () => (incoming.get(id) || []).flatMap(edge => visit(edge.from.node, nextVisited));
    if (n.type === "text" || n.type === "variable") {
      // 串联组合:文字/变量节点继续向上游收集,线内文字按路径顺序合并,自身文字排最下游
      const ownText = n.type === "text" ? String(expandTextNodeVariables(n) || "").trim() : String(variableNodeOutput(n) || "").trim();
      const upBranches = upstream();
      if (!upBranches.length) return ownText ? [{ texts: [ownText], images: [] }] : [];
      return upBranches.map(branch => ({
        texts: ownText ? [...branch.texts, ownText] : branch.texts,
        images: branch.images,
      }));
    }
    if (n.type === "group") {
      // 组节点维持现有批量语义:全部条目进 groupImages/groupTexts,由任务构建按组拆任务
      if (groupsSeen.has(n.id)) return [];
      groupsSeen.add(n.id);
      if (n.items) {
        for (const item of n.items) {
          if (item.type === "text" && item.text && item.text.trim()) result.groupTexts.push(item.text.trim());
          if (item.type === "image" && (item.image || item.imageAssetId)) result.groupImages.push(imageRef({ ...n, fileName: item.fileName, mime: item.mime }, item.image, item.imageAssetId));
          if (item.type === "ai-image" && item.generatedImage) result.groupImages.push(imageRef({ ...n, fileName: item.fileName, mime: item.mime }, item.generatedImage, item.generatedAssetId));
        }
      }
      if (n.images && n.images.length) {
        for (const gImg of n.images) result.groupImages.push(imageRef({ ...n, fileName: gImg.fileName, mime: gImg.mime }, gImg.image, gImg.assetId));
      }
      // 组节点不是语义边界:沿入线继续向上游收集分支(汇聚节点语义)。
      // 文字节点→图片节点→多任务节点→AI 时,文字与上游参考图(如样式图)随每条分支到达任务,
      // 组图仍走 groupImages 与分支图片融合;组节点无入线时行为不变(返回空,任务只有组图)。
      return upstream().map(({ texts, images }) => ({ texts, images }));
    }
    // 图片节点等:自身图片加入每条经过它的分支
    const own = n.type === "image" && n.image ? [imageRef(n, n.image, n.imageAssetId)] : [];
    const branches = upstream();
    if (!branches.length) return own.length ? [{ texts: [], images: own }] : [];
    return branches.map(branch => ({ texts: branch.texts, images: [...branch.images, ...own] }));
  }

  const branchLists = [];
  for (const edge of incoming.get(nodeId) || []) {
    for (const branch of visit(edge.from.node, new Set([nodeId]))) branchLists.push(branch);
  }
  for (const branch of branchLists) {
    branch.images.sort((a, b) => (a._x || 0) - (b._x || 0));
  }
  // 分支文字按首次出现顺序去重。组共享文字只参与最终汇总。
  const texts = new Set();
  for (const branch of branchLists) {
    for (const text of branch.texts) texts.add(text);
  }
  if (keepCombined) {
    // 合并输入模式:全部分支打平为单个分支(文字并集 + 图片按节点去重,与旧行为一致)
    const flat = [];
    const seenRefs = new Set();
    for (const branch of branchLists) {
      for (const ref of branch.images) {
        const key = ref._nodeId || ref.assetId || ref.image;
        if (key && seenRefs.has(key)) continue;
        if (key) seenRefs.add(key);
        flat.push(ref);
      }
    }
    branchLists.length = 0;
    flat.sort((a, b) => (a._x || 0) - (b._x || 0));
    branchLists.push({ texts: [...texts], images: flat });
  }
  result.branches = branchLists;
  result.images = branchLists[0]?.images || [];
  result.orderedRefs = branchLists[0]?.images || [];
  for (const text of result.groupTexts) texts.add(text);
  result.texts = [...texts];
  return result;
}

function collectVideoRefInputs(nodeId) {
  const incoming = buildIncomingIndex();
  const visited = new Set([nodeId]);
  const refs = [];
  const seen = new Set();
  function visit(id) {
    if (visited.has(id)) return;
    visited.add(id);
    const n = findNode(id);
    if (!n || n.disabled) return;
    if (n.type === "video-ref") {
      normalizeVideoRefNode(n);
      if ((n.videoPath || n.videoUrl) && !seen.has(n.id)) { seen.add(n.id); refs.push(n); }
      return;
    }
    if (n.type === "ai-image" || n.type === "angle-image" || n.type === "browser-image" || n.type === "local-sd" || n.type === "chat" || n.type === "ai-video") return;
    if (isLinkedUpscaleNode(n) || isAutoMattingTool(n)) return;
    for (const edge of incoming.get(id) || []) visit(edge.from.node);
  }
  for (const edge of incoming.get(nodeId) || []) visit(edge.from.node);
  refs.sort((a, b) => (a.x || 0) - (b.x || 0));
  return refs;
}
