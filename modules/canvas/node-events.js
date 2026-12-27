// 文字内容变化后就地同步该节点的变量下拉条(不动 textarea,避免打断输入/IME);变量集合没变就不动 DOM
let textVariableStripSyncTimer = 0;

// 文字节点滚动边缘渐隐:预览区或编辑区还有未显示的内容时,在节点内容区上/下缘显示渐隐层,
// 提示存在被裁剪的文字。纯视觉层:渐隐层 pointer-events:none,不拦截滚动/输入/选择;
// 测量目标 = 当前可见的滚动元素(编辑态 textarea,预览态 .text-inline-preview),两者均为原生滚动容器。
// 浏览器本身按帧合并 scroll 事件,这里不再包 rAF(后台标签 rAF 会被节流,直接同步更稳)。

function bindCanvasNodeEvents() {
  bindNodeInputs();

  // 预览区/编辑区滚动不冒泡,用捕获阶段统一接住(scroll 事件由浏览器按帧合并,直接同步即可);
  // 单次滚动只改变一个节点的滚动状态,按节点过滤同步,避免大画布上每个滚动事件全量扫描
  els.nodes.addEventListener("scroll", ev => {
    if (!(ev.target instanceof Element) || !ev.target.matches('textarea[data-role="text"], .text-inline-preview')) return;
    const nodeEl = ev.target.closest(".node");
    if (nodeEl) syncTextNodeScrollEdges(nodeEl.dataset.id);
  }, { capture: true, passive: true });

  // 对话正文回车即发送(Shift+Enter 换行);IME 组合中的回车是选字确认,不发送
  els.nodes.addEventListener("keydown", ev => {
    if (ev.target.dataset?.role !== "chat-text") return;
    if (ev.key !== "Enter" || ev.shiftKey) return;
    if (ev.isComposing || ev.keyCode === 229) return;
    ev.preventDefault();
    const nodeEl = ev.target.closest(".node");
    const node = nodeEl ? findNode(nodeEl.dataset.id) : null;
    if (!node || node.type !== "chat" || node._chatBusy) return;
    sendChatNodeMessage(node.id);
  });

  els.nodes.addEventListener("pointerdown", ev => {
    const select = ev.target.closest?.(".node select");
    if (!select) return;
    els.nodes.querySelectorAll(".node.select-menu-open").forEach(node => {
      if (node !== select.closest(".node")) node.classList.remove("select-menu-open");
    });
    select.closest(".node")?.classList.add("select-menu-open");
  });

  els.nodes.addEventListener("focusin", ev => {
    if (ev.target.dataset.role !== "text") return;
    ev.target.closest(".node")?.classList.add("is-text-editing");
    syncTextNodeScrollEdges(ev.target.closest(".node")?.dataset.id);
    const value = ev.target.value.trim();
    if (value !== "请输入文字内容" && value !== "Enter text") return;
    const nodeEl = ev.target.closest(".node");
    const node = nodeEl ? findNode(nodeEl.dataset.id) : null;
    ev.target.value = "";
    if (!node) return;
    node.text = "";
    markDirty();
    pushHistory();
  });

  els.nodes.addEventListener("focusout", ev => {
    if (ev.target.dataset?.role === "text") {
      ev.target.closest(".node")?.classList.remove("is-text-editing");
      // 失焦时立即把变量下拉条刷到最新（输入期间的 250ms 定时器可能被后台节流推迟）
      const node = findNode(ev.target.closest(".node")?.dataset.id);
      if (node) {
        window.clearTimeout(textVariableStripSyncTimer);
        syncTextNodeVariableStrip(node);
      }
    }
    const isNodeTextEditor = ev.target.dataset?.role === "text" || ev.target.dataset?.role === "chat-text";
    if (!isNodeTextEditor || !pendingNodeRenderAfterTextEdit) return;
    // 焦点仍移向画布节点内部的控件(按钮/下拉等)时不立即强制重建:
    // 否则按钮元素会在命中与派发之间被整体替换,吞掉这次点击(见已知问题"异步全量重渲染吞掉节点按钮的第一次点击"),
    // 挂起的渲染留待下一次 render() 自然处理
    if (ev.relatedTarget && els.nodes.contains(ev.relatedTarget)) return;
    window.queueMicrotask(() => {
      if (!activeNodeTextEditor() && pendingNodeRenderAfterTextEdit) {
        renderNodes({ force: true });
        renderEdges();
        renderMinimap();
      }
    });
  });

  els.nodes.addEventListener("focusout", ev => {
    if (!ev.target.matches?.(".node select")) return;
    releaseNodeSelectLock(ev.target);
  });

  bindNodeChanges();

  // 对话节点动作分发:画布节点点击与对话工作区点击共用（工作区不在 .node 内,紧凑卡上也没有这些控件,不能走中继点击）

  bindNodeClicks();

  els.nodes.addEventListener("load", ev => {
    const imageElement = ev.target.closest?.(".node.image .image-preview img, .node.ai-image .image-preview img");
    if (!imageElement) return;
    const nodeElement = imageElement.closest(".node");
    const node = nodeElement ? findNode(nodeElement.dataset.id) : null;
    if (!fitImageNodeToNaturalSize(node, imageElement)) return;
    render();
    saveCurrentPage();
    persistPages();
  }, true);

  els.nodes.addEventListener("click", ev => {
    const button = ev.target.closest(".node-group-rename");
    if (!button) return;
    ev.stopPropagation();
    beginCanvasGroupRename(button.closest(".node-group-frame")?.dataset.groupId);
  });

  els.nodes.addEventListener("dblclick", ev => {
    const title = ev.target.closest(".node-group-label");
    if (title) {
      ev.preventDefault();
      ev.stopPropagation();
      beginCanvasGroupRename(title.closest(".node-group-frame")?.dataset.groupId);
    }
  });

  els.nodes.addEventListener("dblclick", async ev => {
    const vectorPreview = ev.target.closest('[data-role="tool-preview"]');
    if (vectorPreview) {
      ev.preventDefault(); ev.stopPropagation();
      const nodeElement = vectorPreview.closest(".node");
      if (nodeElement) openVectorPreviewEditor(nodeElement.dataset.id);
      return;
    }
    const promptEl = ev.target.closest('[data-role="angle-prompt"]');
    if (promptEl) {
      ev.preventDefault();
      ev.stopPropagation();
      promptEl.dataset.originalText = promptEl.textContent;
      promptEl.contentEditable = "true";
      promptEl.classList.add("is-editing");
      promptEl.focus();
      const range = document.createRange();
      range.selectNodeContents(promptEl);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      return;
    }
    if (ev.target.closest(".image-preview") || ev.target.closest(".ai-preview") || ev.target.closest(".group-preview")) {
      ev.preventDefault();
      ev.stopPropagation();
      const nodeEl = ev.target.closest(".node");
      if (!nodeEl) return;
      const node = findNode(nodeEl.dataset.id);
      if (!node) return;
      if (state.settings.editOnOverlap === false && nodeImageReference(node) && imageNodeOverlapsOthers(node)) return;
      if ((node.type === "group" || node.type === "folder") && node.images && node.images.length) {
        await showNodeLightbox(node);
      } else if (node.type === "group" && node.items) {
        await showNodeLightbox(node);
      } else {
        await showNodeLightbox(node);
        if (!els.lightbox.classList.contains("hidden") && lightboxImages.length === 1 && lightboxSourceNodeId) {
          await startLightboxPaint();
        }
      }
    }
  });

  els.nodes.addEventListener("focusout", ev => {
    const promptEl = ev.target.closest?.('[data-role="angle-prompt"][contenteditable="true"]');
    if (!promptEl) return;
    const nodeEl = promptEl.closest(".node");
    const node = nodeEl ? findNode(nodeEl.dataset.id) : null;
    if (node?.type === "angle-image") {
      node.anglePromptCustom = promptEl.textContent.trim();
      node.prompt = resolvedAnglePrompt(node);
      console.log("[角度变化] 关键词已编辑", { nodeId: node.id, length: node.prompt.length });
      pushHistory();
    }
    promptEl.contentEditable = "false";
    promptEl.classList.remove("is-editing");
    render();
  });

  els.nodes.addEventListener("keydown", ev => {
    const promptEl = ev.target.closest?.('[data-role="angle-prompt"][contenteditable="true"]');
    if (!promptEl) return;
    if (ev.key === "Escape") {
      ev.preventDefault();
      promptEl.textContent = promptEl.dataset.originalText || "";
      promptEl.blur();
    } else if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey)) {
      ev.preventDefault();
      promptEl.blur();
    }
  });
}
