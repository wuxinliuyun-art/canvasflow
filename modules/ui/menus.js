function drawSelectedNodes() {
  for (const node of state.nodes.filter(n => state.selected.has(n.id) && n.type !== "output" && n.type !== "screenshot-input")) {
    addAiImageNode(node.x + 290, node.y, [node.id]);
  }
}

function bindCanvasContextMenu() {
  els.viewport.addEventListener("contextmenu", async ev => {
    ev.preventDefault();
    // 编组外框右键专属菜单：选中整组并提供 重命名/取消 编组（外框不是 .node，不拦截会落到空白画布菜单）
    const frameEl = ev.target.closest(".node-group-frame");
    if (frameEl) {
      const groupId = frameEl.dataset.groupId;
      const members = canvasGroupMembers(groupId);
      if (members.length >= 2) {
        if (!members.every(node => state.selected.has(node.id))) {
          state.selected = new Set(members.map(node => node.id));
        }
        state.selectedCanvasGroupId = state.selected.size === members.length ? groupId : "";
        showMenu(ev.clientX, ev.clientY, [
          ...imageLinkActions(),
          [canvasGroupIsCollapsed(groupId) ? "展开编组" : "收纳编组", () => toggleCanvasGroupCollapse(groupId, !canvasGroupIsCollapsed(groupId))],
          ["重命名编组", () => beginCanvasGroupRename(groupId)],
          ["取消编组", () => {
            state.selected = new Set(members.map(node => node.id));
            ungroupCanvasSelection();
          }],
        ]);
        renderNodes();
      }
      return;
    }
    const nodeEl = ev.target.closest(".node");
    const p = screenToWorld(ev.clientX, ev.clientY);
    if (nodeEl) {
      const id = nodeEl.dataset.id;
      if (!state.selected.has(id)) state.selected = new Set([id]);
      const selectedNode = findNode(id);
      const isGroupWithItems = selectedNode?.type === "group" && (selectedNode?.items || (selectedNode?.images && selectedNode?.images.length));
      const extensionSources = state.nodes.filter(node => state.selected.has(node.id) && (
        (node.type === "image" && (node.image || node.imageAssetId)) ||
        ((node.type === "ai-image" || node.type === "angle-image") && (node.generatedImage || node.generatedAssetId))
      ));

      const vectorizeAction = () => {
        if (!extensionSources.length) return;
        const right = Math.max(...extensionSources.map(source => source.x + (source.w || NODE_WIDTH)));
        const top = Math.min(...extensionSources.map(source => source.y));
        addBuiltinVectorizeNode(right + 40, top, extensionSources.map(source => source.id));
      };
      const addConnectedBuiltinTool = meta => {
        if (!extensionSources.length) return;
        const right = Math.max(...extensionSources.map(source => source.x + (source.w || NODE_WIDTH)));
        const top = Math.min(...extensionSources.map(source => source.y));
        addBuiltinToolNode(meta, right + 40, top, extensionSources.map(source => source.id));
      };
      const hasSelectedConnections = state.edges.some(edge => state.selected.has(edge.from.node) || state.selected.has(edge.to.node));
      const selectionActions = [
        ...imageLinkActions(),
        ...(state.selected.size > 1 ? [["创建编组", () => groupCanvasSelection()], ["多任务", () => groupSelection()]] : []),
        ...(state.selected.size > 1 ? [["依次连接", () => connectSelectionInSequence()]] : []),
        ...(state.selected.size > 1 ? [["对齐所选节点", () => tidyNodes()]] : []),
        ...(state.selected.size > 1 ? [["保存为自定义组件", () => saveSelectionAsMultiNodeTemplate()]] : []),
      ];
      const imageActions = [
        ...((selectedNode?.outputPath || selectedNode?.generatedImage || selectedNode?.generatedAssetId || selectedNode?.image || selectedNode?.imageAssetId || selectedNode?.aiSourceNodeId || selectedNode?.angleSourceNodeId) ? [["复制图片", () => copyGeneratedImage(selectedNode)]] : []),
        ...((selectedNode?.outputPath || selectedNode?.generatedImage || selectedNode?.generatedAssetId || selectedNode?.image || selectedNode?.imageAssetId) ? [["另存为", () => saveGeneratedImageAs(selectedNode)]] : []),
        ...(window.canvasflowDesktop?.launchInPs && selectedNode?.type === "image" && (selectedNode?.imageAssetId || selectedNode?.outputPath || selectedNode?.fileName) ? [["在 PS 中编辑", () => editNodeInPs(selectedNode)]] : []),
        ...(window.canvasflowDesktop?.launchInPs && (selectedNode?.type === "ai-image" || selectedNode?.type === "angle-image") && (selectedNode?.generatedAssetId || selectedNode?.outputPath) ? [["在 PS 中编辑", () => editNodeInPs(selectedNode)]] : []),
        // 「打开生成图片所在文件夹」在「在 PS 中编辑」之后一位(2026-11-20 用户要求向下挪一位)
        ...(selectedNode?.outputPath ? [["打开生成图片所在文件夹", () => openGeneratedFileLocation(selectedNode)]] : []),
        ...(state.selected.size === 1 && selectedNode?.type === "image" && selectedNode?.imageAssetId && window.canvasflowDesktop?.openAssetLocation ? [["打开所在文件夹", () => openImageNodeLocation(selectedNode)]] : []),
        ...(selectedNode?.videoFile && selectedNode?.outputPath ? [["打开视频所在文件夹", () => openGeneratedFileLocation(selectedNode)]] : []),
        ...(selectedNode?.type === "tool-node" && (selectedNode?.toolOutputFiles || []).length ? [["打开文件所在文件夹", () => openToolNodeFileLocation(selectedNode)]] : []),
        ...(state.selected.size === 1 && selectedNode?.type === "image" && (selectedNode?.image || selectedNode?.imageAssetId) ? [["编辑图片批注", () => startImageAnnotationEditor(selectedNode)]] : []),
      ];
      const creationActions = [
        ...(state.selected.size === 1 && selectedNode?.type === "text" && String(selectedNode.text || "").split(/\r?\n/).map(line => line.trim()).filter(Boolean).length > 1 ? [["按换行拆分为文字节点", () => splitTextNodeByLines(selectedNode)]] : []),
        ...(selectedNode?.type === "chat" ? [["对话批量修改当前项目", () => editCanvasBatch(state.nodes.filter(node => node.type==="text" || node.type==="ai-image"),selectedNode)]] : []),
        ["AI绘图", drawSelectedNodes],
        ...(extensionSources.length ? [["拓展", [
          ["图片矢量化", vectorizeAction],
          ["图片置入ppt", () => addConnectedBuiltinTool(BUILTIN_PPT_TOOL)],
          ["自动抠图", () => addConnectedBuiltinTool(BUILTIN_MATTING_TOOL)],
          ...(state.selected.size === 1 ? [["角度变化", () => {
            extensionSources.forEach(source => addAngleImageNode(source.x + 290, source.y, [source.id]));
          }]] : []),
        ]]] : []),
      ];
      const workflowActions = [
        ...generationKeywordMenuItems(selectedNode),
        ...generationWorkflowMenuItems(selectedNode),
        ...(state.selected.size === 1 && (selectedNode?.type === "text" || selectedNode?.type === "image" || (selectedNode?.type === "ai-image" && (selectedNode.generatedImage || selectedNode.generatedAssetId))) ? [[selectedNode.type === "text" ? "保存为自定义文字" : "保存为自定义图片", () => saveNodeAsTemplate(selectedNode)]] : []),
      ];
      const nodeActions = [
        ["复制节点", () => copySelection()],
        // 编组中的节点右键只保留取消编组(2026-11-20 用户要求):收纳/重命名走编组外框头部按钮与外框右键
        ...(state.nodes.some(node => state.selected.has(node.id) && node.canvasGroupId) ? [["取消编组", () => ungroupCanvasSelection()]] : []),
        ...(isGroupWithItems ? [["取消多任务", () => ungroupNode(id)]] : []),
        ...(hasSelectedConnections ? [["切换启用/停用", () => toggleDisabled(state.selected)]] : []),
        ...(hasSelectedConnections ? [["断开连接", () => disconnectEdges(state.selected)]] : []),
      ];
      const sections = [selectionActions, imageActions, creationActions, workflowActions, nodeActions, [
        ["删除节点", () => deleteNodes(state.selected)],
      ]];
      showMenu(ev.clientX, ev.clientY, sections, { grouped: true });
      renderNodes();
    } else if (state.selected.size > 1) {
      const items = [];
      items.push(["粘贴节点、文字或图片", () => { void pasteCurrentClipboard(p); }]);
      const canvasMenuGroupIds = [...new Set(state.nodes.filter(node => state.selected.has(node.id) && node.canvasGroupId).map(node => node.canvasGroupId))];
      if (canvasMenuGroupIds.length === 1) items.push(["重命名编组", () => beginCanvasGroupRename(canvasMenuGroupIds[0])], ["取消编组", () => ungroupCanvasSelection()]);
      const hasSelectionConnections = state.edges.some(edge => state.selected.has(edge.from.node) || state.selected.has(edge.to.node));
      items.push(
        ["保存为自定义组件", () => saveSelectionAsMultiNodeTemplate()],
        ...imageLinkActions(),
        ["创建编组", () => groupCanvasSelection()],
        ["多任务", () => groupSelection()],
        ["依次连接", () => connectSelectionInSequence()],
        ["对齐所选节点", () => tidyNodes()],
        ["AI绘图", drawSelectedNodes],
        ...(hasSelectionConnections ? [["批量停用", () => toggleDisabled(state.selected, true)], ["批量启用", () => toggleDisabled(state.selected, false)]] : []),
        ...(hasSelectionConnections ? [["断开连接", () => disconnectEdges(state.selected)]] : []),
        ["批量删除", () => deleteNodes(state.selected)],
      );
      showMenu(ev.clientX, ev.clientY, items);
    } else {
      showMenu(ev.clientX, ev.clientY, blankCanvasMenuItems(p));
    }
  });
}

function blankCanvasMenuItems(p) {
  const items = [];
  items.push(["粘贴节点、文字或图片", () => { void pasteCurrentClipboard(p); }]);
  const textTemplates = libraryItems("text");
  const imageTemplates = libraryItems("image");
  const multiTemplates = libraryItems("multi");
  items.push(["添加文字节点", () => addNode("text", p.x, p.y)], ["添加调色盘", () => addNode("palette", p.x, p.y)]);
  items.push(
    ["添加图片节点", () => addNode("image", p.x, p.y)],
    ["添加AI绘图节点", () => addAiImageNode(p.x, p.y, [])],
  );
  items.push(["添加AI视频节点", () => addAiVideoNode(p.x, p.y, [])], ["添加参考视频节点", () => addVideoRefNode(p.x, p.y)], ["添加对话节点", () => addNode("chat", p.x, p.y)]);
  if (state.settings.showBrowserNodeMenu !== false) items.push(["添加浏览器生图节点", () => addNode("browser-image", p.x, p.y)]);
  if (state.settings.showLocalSdNodeMenu !== false) items.push(["添加本地 SD 节点", () => addNode("local-sd", p.x, p.y, true, { width: 340, height: 430 })]);
  items.push(
    ["自定义节点", [
      ["自定义文字", textTemplates.length ? textTemplates.map(template => [template.name, () => createNodeFromTemplate("text", template, p.x, p.y)]) : [["暂无素材", null]]],
      ["自定义图片", imageTemplates.length ? imageTemplates.map(template => [template.name, () => createNodeFromTemplate("image", template, p.x, p.y)]) : [["暂无素材", null]]],
      ["自定义组件", multiTemplates.length ? multiTemplates.map(template => [template.name, () => createNodesFromMultiTemplate(template, p.x, p.y)]) : [["暂无素材", null]]],
    ]],
    ["拓展", [
      ["添加矢量化节点", () => addBuiltinVectorizeNode(p.x, p.y)],
      ["添加图片置入ppt节点", () => addBuiltinToolNode(BUILTIN_PPT_TOOL, p.x, p.y)],
      ["添加自动抠图节点", () => addBuiltinToolNode(BUILTIN_MATTING_TOOL, p.x, p.y)],
      ["角度变化", () => addAngleImageNode(p.x, p.y, [])],
      ...toolMenuItems(p),
    ]],
    ...(state.settings.showScreenshotNodeMenu !== false ? [["添加截图功能节点", () => addNode("screenshot-input", p.x, p.y)]] : []),
    ["节点对齐", () => tidyNodes()],
  );
  return items;
}

function toolMenuItems(p) {
  if (Date.now() - toolExtensionCache.at > 30000) {
    fetchToolExtensions().then(() => renderNodes());
  }
  const items = enabledToolExtensions().map(ext => [ext.name || ext.id, () => addToolNode(ext, p.x, p.y)]);
  if (!items.length) {
    return [["拓展服务未启动或暂无拓展", null]];
  }
  return items;
}

// 右键菜单管理（设置 → 外观）：只管理画布空白处右键的显隐清单；选中节点时的右键项不在设置中管理。
// 保留旧项目中三个节点的独立显隐字段。
// 基础入口常驻：不进管理清单、isMenuItemHidden 短路，任何设置（含历史 hiddenMenuItems 残留）都隐藏不了。
const RESIDENT_CONTEXT_MENU_ITEMS = new Set([
  "粘贴节点", "添加文字节点", "添加图片节点", "添加AI绘图节点", "拓展",
]);
const CONTEXT_MENU_MANAGER_GROUPS = [
  { title: "画布空白处", items: [
    "添加调色盘", "添加AI视频节点", "添加参考视频节点", "添加对话节点", "添加浏览器生图节点",
    "添加矢量化节点", "添加图片置入ppt节点", "添加自动抠图节点",
    "添加本地 SD 节点", "添加截图功能节点", "自定义节点", "角度变化", "节点对齐",
  ] },
];
const CONTEXT_MENU_FLAG_ITEMS = {
  "添加浏览器生图节点": "showBrowserNodeMenu",
  "添加本地 SD 节点": "showLocalSdNodeMenu",
  "添加截图功能节点": "showScreenshotNodeMenu",
};
function setMenuFlag(flag, checked) {
  const enabled = flag !== "showBrowserNodeMenu" || state.settings.browserExtensionEnabled !== false;
  state.settings[flag] = enabled && checked;
}

function isMenuItemHidden(label) {
  if (RESIDENT_CONTEXT_MENU_ITEMS.has(label)) return false;
  const flag = CONTEXT_MENU_FLAG_ITEMS[label];
  if (flag && state.settings[flag] === false) return true;
  return (state.settings.hiddenMenuItems || []).includes(label);
}

// 递归过滤菜单项：子菜单全部隐藏时连同父项一起隐藏
function filterContextMenuItems(menuItems) {
  return menuItems
    .filter(([label]) => !isMenuItemHidden(label))
    .map(([label, action]) => Array.isArray(action) ? [label, filterContextMenuItems(action)] : [label, action])
    .filter(([, action]) => !(Array.isArray(action) && action.length === 0));
}

function renderMenuManager() {
  const list = $("menuManagerList");
  if (!list) return;
  list.innerHTML = CONTEXT_MENU_MANAGER_GROUPS.map(group => `
    <div class="menu-manager-group">
      <div class="menu-manager-group-title">${escapeHtml(group.title)}</div>
      <div class="menu-manager-items">${group.items.map(display => (
        `<label class="check-row"><input type="checkbox" data-menu-manager-item="${escapeHtml(display)}"${isMenuItemHidden(display) ? "" : " checked"}><span>${escapeHtml(display)}</span></label>`
      )).join("")}</div>
    </div>`).join("");
}

function showMenu(x, y, items, { grouped = false } = {}) {
  const menu = els.contextMenu;
  menu.innerHTML = "";
  function positionSubmenu(item, submenu) {
    submenu.classList.remove("open-left");
    submenu.style.top = "-8px";
    submenu.style.minWidth = "";
    submenu.style.maxWidth = "";
    const previousDisplay = submenu.style.display;
    const previousVisibility = submenu.style.visibility;
    submenu.style.display = "block";
    submenu.style.visibility = "hidden";

    const itemRect = item.getBoundingClientRect();
    const rightSpace = window.innerWidth - itemRect.right - 12;
    const leftSpace = itemRect.left - 12;
    const preferredWidth = Math.min(submenu.scrollWidth + 2, 420);
    const openLeft = rightSpace < preferredWidth && leftSpace > rightSpace;
    const availableWidth = Math.max(120, openLeft ? leftSpace : rightSpace);
    submenu.classList.toggle("open-left", openLeft);
    submenu.style.minWidth = `${Math.min(190, availableWidth)}px`;
    submenu.style.maxWidth = `${availableWidth}px`;

    const submenuRect = submenu.getBoundingClientRect();
    let top = -8;
    if (submenuRect.bottom > window.innerHeight - 12) top -= submenuRect.bottom - (window.innerHeight - 12);
    if (itemRect.top + top < 12) top = 12 - itemRect.top;
    submenu.style.top = `${top}px`;
    submenu.style.display = previousDisplay;
    submenu.style.visibility = previousVisibility;
  }

  function buildMenu(container, menuItems) {
    menuItems.forEach(([label, action]) => {
      const item = document.createElement("div");
      item.className = "context-menu-item";
      const btn = document.createElement("button");
      btn.textContent = label;
      if (Array.isArray(action)) {
        btn.classList.add("has-submenu");
        const submenu = document.createElement("div");
        submenu.className = "context-submenu";
        if (action.some(entry => Array.isArray(entry?.[1]))) submenu.classList.add("context-submenu-branch");
        buildMenu(submenu, action);
        item.appendChild(btn);
        item.appendChild(submenu);
        item.addEventListener("pointerenter", () => positionSubmenu(item, submenu));
      } else if (typeof action === "function") {
        btn.onclick = () => { hideMenu(); action(); };
        item.appendChild(btn);
      } else {
        btn.disabled = true;
        item.appendChild(btn);
      }
      container.appendChild(item);
    });
  }
  // 先应用菜单管理设置，跳过空组，避免首尾分隔线或连续分隔线。
  const sections = grouped ? items : [items];
  for (const section of sections) {
    const visible = filterContextMenuItems(section);
    if (!visible.length) continue;
    if (menu.childElementCount) {
      const divider = document.createElement("div");
      divider.className = "context-menu-divider";
      divider.setAttribute("role", "separator");
      menu.appendChild(divider);
    }
    buildMenu(menu, visible);
  }
  menu.style.left = `${x}px`;
  menu.style.top = `${y}px`;
  menu.style.bottom = "";
  menu.classList.remove("hidden");
  const menuRect = menu.getBoundingClientRect();
  const safeLeft = Math.max(12, Math.min(x, window.innerWidth - menuRect.width - 12));
  const safeTop = Math.max(12, Math.min(y, window.innerHeight - menuRect.height - 12));
  menu.style.left = `${safeLeft}px`;
  menu.style.top = `${safeTop}px`;
}

function hideMenu() {
  els.contextMenu.classList.add("hidden");
}
