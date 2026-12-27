function pageId() {
  return `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

function uniqueImportedProjectName(name, usedNames) {
  const requested = String(name || "未命名项目").trim() || "未命名项目";
  if (!usedNames.has(requested)) {
    usedNames.add(requested);
    return requested;
  }
  const suffixMatch = requested.match(/^(.*)（(\d+)）$/);
  const base = suffixMatch?.[1]?.trim() || requested;
  let sequence = suffixMatch ? Number(suffixMatch[2]) + 1 : 1;
  let candidate = `${base}（${sequence}）`;
  while (usedNames.has(candidate)) candidate = `${base}（${++sequence}）`;
  usedNames.add(candidate);
  return candidate;
}

function prepareImportedProjects(data, fallbackName) {
  const sourcePages = Array.isArray(data.pages)
    ? data.pages
    : [{ name: fallbackName, mode: data.mode, data }];
  const usedNames = new Set(state.pages.map(page => String(page.name || "未命名项目")));
  const importedGroups = Array.isArray(data.groups) ? data.groups : [];
  const groupIdMap = new Map();
  const groups = importedGroups
    .filter(group => group && typeof group.name === "string" && group.name.trim())
    .map(group => {
      const id = createGroupId();
      if (typeof group.id === "string" && group.id) groupIdMap.set(group.id, id);
      return { id, name: group.name.trim() };
    });
  const sourceActiveId = data.activePageId;
  let activePageId = "";
  const pages = sourcePages.map(sourcePage => {
    const imported = JSON.parse(JSON.stringify(sourcePage || {}));
    const originalId = imported.id;
    imported.id = pageId();
    imported.name = uniqueImportedProjectName(imported.name || fallbackName, usedNames);
    imported.mode = "ai";
    imported.groupId = groupIdMap.get(imported.groupId) || UNGROUPED_GROUP_ID;
    imported.data = imported.data && typeof imported.data === "object" ? imported.data : blankPage(imported.name, imported.mode).data;
    imported._history = [];
    imported._future = [];
    if (originalId === sourceActiveId) activePageId = imported.id;
    return imported;
  });
  return { pages, groups, activePageId: activePageId || pages[0]?.id || "" };
}

function blankPage(name = "未命名", mode = "ai") {
  return {
    id: pageId(),
    name,
    mode: "ai",
    data: {
      nodes: [],
      edges: [],
      annotations: [],
      settings: { ...state.settings },
      customLibrary: { textTemplates: [], imageMaterials: [], multiNodeTemplates: [], variableDefinitions: [] },
      view: { x: 120, y: 90, scale: 1 },
      nextNode: 1,
      nextEdge: 1,
    },
    _history: [],
    _future: [],
  };
}

function projectModeName(mode) {
  return "AI 绘图";
}

function projectButtonMarkup(page) {
  const name = page?.name || "未命名项目";
  return `<span class="project-name-text">${escapeHtml(name)}</span>`;
}

const UNGROUPED_GROUP_ID = "__ungrouped__";

// 悬停预览：临时把画布切换到悬停的项目；peek 记录原始页面，离开面板时切回
let projectPeek = null;
// 重命名输入期间必须冻结悬停预览：peek 会 switchPage 并整体重建面板 DOM，
// 正在编辑的重命名输入框会被销毁，表现为“打第一个字就中断输入”。
let projectPanelEditingName = false;

function peekProjectPage(target) {
  if (projectPanelEditingName) return;
  if (!target || target.id === state.activePageId) return;
  // 切换已放开,悬停预览不再受任务队列限制
  if (!projectPeek) projectPeek = { originalId: state.activePageId };
  switchPage(target.id);
}

function endProjectPeek(revert) {
  const peek = projectPeek;
  projectPeek = null;
  if (peek && revert && peek.originalId !== state.activePageId) switchPage(peek.originalId);
}

function normalizeGroups(rawGroups = null) {
  if (rawGroups !== null) state.groups = Array.isArray(rawGroups) ? rawGroups : [];
  if (!Array.isArray(state.groups)) state.groups = [];
  const seen = new Set();
  state.groups = state.groups.filter(group => {
    if (!group || typeof group.id !== "string" || !group.id || group.id === UNGROUPED_GROUP_ID) return false;
    if (typeof group.name !== "string" || !group.name.trim()) return false;
    if (seen.has(group.id)) return false;
    seen.add(group.id);
    return true;
  }).map(group => ({ id: group.id, name: group.name }));
  for (const page of state.pages) {
    if (!page.groupId || !seen.has(page.groupId)) page.groupId = UNGROUPED_GROUP_ID;
  }
}

function createGroupId() {
  return "grp_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function projectGroupId(page) {
  return page && page.groupId && state.groups.some(group => group.id === page.groupId) ? page.groupId : UNGROUPED_GROUP_ID;
}

function renderPageTabs() {
  const page = currentPage();
  els.projectNameBtn.innerHTML = projectButtonMarkup(page);
  els.projectNameBtn.title = page ? page.name + " · " + projectModeName(page.mode) + "（点击打开项目管理器）" : "未命名项目";
  const menu = els.projectMenu;
  if (menu.classList.contains("hidden")) return;
  normalizeGroups();
  menu.innerHTML = "";

  const head = document.createElement("div");
  head.className = "project-panel-head";
  const title = document.createElement("span");
  title.className = "project-panel-title";
  title.textContent = "项目管理器";
  head.appendChild(title);
  const addGroupBtn = document.createElement("button");
  addGroupBtn.type = "button";
  addGroupBtn.className = "project-panel-mini-btn";
  addGroupBtn.textContent = "＋ 新建分组";
  addGroupBtn.onclick = () => {
    state.groups.push({ id: createGroupId(), name: "分组" + (state.groups.length + 1) });
    markDirty(true);
    renderPageTabs();
  };
  head.appendChild(addGroupBtn);
  menu.appendChild(head);
  const groups = [...state.groups, { id: UNGROUPED_GROUP_ID, name: "未分组" }];
  const pagesByGroup = indexProjectPages(groups, state.pages);
  for (const group of groups) {
    menu.appendChild(projectPanelGroupSection(group, pagesByGroup.get(group.id), page?.groupId));
  }
  const footer = document.createElement("div");
  footer.className = "project-panel-footer";
  footer.textContent = "点击切换项目 · 悬停 0.5 秒预览";
  menu.appendChild(footer);
}

// normalizeGroups 已将失效的分组归入未分组。保留项目原顺序以及空组。
function indexProjectPages(groups, pages) {
  const byGroup = new Map(groups.map(group => [group.id, []]));
  for (const page of pages) byGroup.get(page.groupId).push(page);
  return byGroup;
}

function projectPanelVisiblePages(groupId) {
  return state.pages.filter(page => projectGroupId(page) === groupId);
}

function projectPanelIconBtn(className, title, svgPath, onclick) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = className;
  btn.title = title;
  btn.setAttribute("aria-label", title);
  btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + svgPath + "</svg>";
  btn.onclick = onclick;
  return btn;
}

function projectDropBefore(element, event) {
  const rect = element.getBoundingClientRect();
  return event.clientY < rect.top + rect.height / 2;
}

function bindProjectDrag(element, kind, id, isUngrouped = false) {
  const type = `text/canvasflow-${kind}`;
  element.addEventListener("dragstart", ev => {
    if (isUngrouped) return ev.preventDefault();
    ev.dataTransfer.setData(type, id);
    ev.dataTransfer.effectAllowed = "move";
  });
  element.addEventListener("dragend", () => {
    document.querySelectorAll(".drop-above, .drop-below").forEach(el => el.classList.remove("drop-above", "drop-below"));
  });
  element.addEventListener("dragover", ev => {
    const types = Array.from(ev.dataTransfer.types);
    const reorder = !isUngrouped && types.includes(type);
    // 项目可放入任意组，但只有同级排序才显示上下插入线。
    if (!reorder && !(kind === "group" && types.includes("text/canvasflow-page"))) return;
    ev.preventDefault();
    ev.dataTransfer.dropEffect = "move";
    if (!reorder) return;
    const before = projectDropBefore(element, ev);
    element.classList.toggle("drop-above", before);
    element.classList.toggle("drop-below", !before);
  });
  element.addEventListener("dragleave", () => element.classList.remove("drop-above", "drop-below"));
}

function projectPanelPageRow(page) {
  const row = document.createElement("div");
  row.className = "project-panel-row";
  row.dataset.pageId = page.id;
  row.draggable = true;

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = page.id === state.activePageId ? "active" : "";
  btn.innerHTML = projectButtonMarkup(page);
  btn.onclick = () => {
    if (page.id !== state.activePageId) switchPage(page.id);
    projectPeek = null; // 点击 = 正式切换，悬停预览结束
    els.projectMenu.classList.add("hidden");
  };
  btn.ondblclick = ev => {
    ev.preventDefault();
    ev.stopPropagation();
    beginProjectPanelRename(page, btn);
  };
  row.appendChild(btn);

  const actions = document.createElement("div");
  actions.className = "project-panel-row-actions";
  actions.appendChild(projectPanelIconBtn("project-panel-icon-btn", "重命名项目",
    '<path d="M4 20l4.5-1L20 7.5a2.1 2.1 0 0 0-3-3L5.5 16 4 20z"/><path d="M13.5 6l3 3"/>',
    ev => {
      ev.stopPropagation();
      beginProjectPanelRename(page, btn);
    }));
  actions.appendChild(projectPanelIconBtn("project-panel-icon-btn danger", "删除项目",
    '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/>',
    ev => {
      ev.stopPropagation();
      requestDeletePage(page.id);
    }));
  row.appendChild(actions);

  bindProjectDrag(row, "page", page.id);
  row.addEventListener("drop", ev => {
    ev.preventDefault();
    ev.stopPropagation();
    row.classList.remove("drop-above", "drop-below");
    const pageId = ev.dataTransfer.getData("text/canvasflow-page");
    if (!pageId || pageId === page.id) return;
    const before = projectDropBefore(row, ev);
    const groupId = projectGroupId(page);
    let beforePageId = page.id;
    if (!before) {
      const groupPages = projectPanelVisiblePages(groupId);
      const pos = groupPages.findIndex(item => item.id === page.id);
      const next = groupPages[pos + 1];
      beforePageId = next ? next.id : null;
    }
    moveProjectPage(pageId, groupId, beforePageId);
  });
  return row;
}

function moveProjectPage(pageId, groupId, beforePageId) {
  const fromIdx = state.pages.findIndex(item => item.id === pageId);
  if (fromIdx === -1) return;
  const moved = state.pages.splice(fromIdx, 1)[0];
  moved.groupId = groupId;
  let insertIdx = state.pages.length;
  if (beforePageId) {
    const targetIdx = state.pages.findIndex(item => item.id === beforePageId);
    if (targetIdx !== -1) insertIdx = targetIdx;
  } else {
    const groupPages = state.pages.filter(item => projectGroupId(item) === groupId);
    if (groupPages.length) insertIdx = state.pages.findIndex(item => item.id === groupPages[groupPages.length - 1].id) + 1;
  }
  state.pages.splice(insertIdx, 0, moved);
  normalizeGroups();
  markDirty(true);
  renderPageTabs();
}

function projectPanelGroupSection(group, groupPages, activeGroupId) {
  const isUngrouped = group.id === UNGROUPED_GROUP_ID;
  const section = document.createElement("div");
  section.className = "project-panel-group";
  section.dataset.groupId = group.id;
  if (activeGroupId === group.id) section.classList.add("current-group");

  const head = document.createElement("div");
  head.className = "project-panel-group-head";
  if (!isUngrouped) head.draggable = true;

  const icon = document.createElement("span");
  icon.className = "project-panel-group-icon";
  icon.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/></svg>';
  head.appendChild(icon);

  const name = document.createElement("span");
  name.className = "project-panel-group-name";
  name.textContent = group.name;
  name.title = isUngrouped ? "默认分组（固定在最后，不可删除）" : "双击重命名分组；拖动可排序";
  if (!isUngrouped) {
    name.ondblclick = ev => {
      ev.preventDefault();
      ev.stopPropagation();
      beginProjectPanelRename(group, name, () => state.groups.find(item => item.id === group.id));
    };
  }
  head.appendChild(name);

  const addBtn = document.createElement("button");
  addBtn.type = "button";
  addBtn.className = "project-panel-mini-btn fixed";
  addBtn.textContent = "＋";
  addBtn.title = "在此分组新建项目";
  addBtn.onclick = ev => {
    ev.stopPropagation();
    newPage(isUngrouped ? null : group.id);
  };
  head.appendChild(addBtn);

  if (!isUngrouped) {
    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "project-panel-mini-btn danger fixed";
    delBtn.textContent = "×";
    delBtn.title = "删除分组（组内项目移入未分组）";
    delBtn.onclick = ev => {
      ev.stopPropagation();
      const inside = state.pages.filter(item => projectGroupId(item) === group.id).length;
      const text = inside
        ? "分组“" + group.name + "”包含 " + inside + " 个项目，删除分组后这些项目将移入“未分组”。确定删除该分组吗？"
        : "确定删除空分组“" + group.name + "”吗？";
      if (!window.confirm(translateUiString(text))) return;
      for (const item of state.pages) {
        if (projectGroupId(item) === group.id) item.groupId = UNGROUPED_GROUP_ID;
      }
      state.groups = state.groups.filter(item => item.id !== group.id);
      markDirty(true);
      renderPageTabs();
      toast("已删除分组");
    };
    head.appendChild(delBtn);
  }

  bindProjectDrag(head, "group", group.id, isUngrouped);
  head.addEventListener("drop", ev => {
    head.classList.remove("drop-above", "drop-below");
    const types = Array.from(ev.dataTransfer.types);
    if (types.includes("text/canvasflow-page")) {
      ev.preventDefault();
      const pageId = ev.dataTransfer.getData("text/canvasflow-page");
      if (pageId) moveProjectPage(pageId, group.id, null);
      return;
    }
    if (isUngrouped) return;
    ev.preventDefault();
    ev.stopPropagation();
    const groupId = ev.dataTransfer.getData("text/canvasflow-group");
    if (!groupId || groupId === group.id) return;
    const from = state.groups.findIndex(item => item.id === groupId);
    if (from === -1) return;
    const before = projectDropBefore(head, ev);
    const moved = state.groups.splice(from, 1)[0];
    let to = state.groups.findIndex(item => item.id === group.id);
    if (to === -1) to = state.groups.length;
    state.groups.splice(before ? to : to + 1, 0, moved);
    markDirty(true);
    renderPageTabs();
  });

  section.appendChild(head);

  const list = document.createElement("div");
  list.className = "project-panel-list";
  list.addEventListener("dragover", ev => {
    if (!Array.from(ev.dataTransfer.types).includes("text/canvasflow-page")) return;
    ev.preventDefault();
    ev.dataTransfer.dropEffect = "move";
    section.classList.add("drop-target");
  });
  list.addEventListener("dragleave", () => section.classList.remove("drop-target"));
  list.addEventListener("drop", ev => {
    section.classList.remove("drop-target");
    const pageId = ev.dataTransfer.getData("text/canvasflow-page");
    if (!Array.from(ev.dataTransfer.types).includes("text/canvasflow-page") || !pageId) return;
    ev.preventDefault();
    ev.stopPropagation();
    moveProjectPage(pageId, group.id, null);
  });
  for (const item of groupPages) list.appendChild(projectPanelPageRow(item));
  const empty = document.createElement("div");
  empty.className = "project-panel-empty";
  empty.textContent = groupPages.length ? "" : "暂无项目，点“＋”新建";
  list.appendChild(empty);
  section.appendChild(list);
  return section;
}

// 重命名输入框的统一事件绑定：中文输入法组合期间（选字、确认候选）的 Enter/Escape
// 不代表完成重命名，必须忽略，否则第一个字还没上屏输入框就被重渲染替换掉。
function attachProjectRenameInputEvents(input, finish) {
  let composing = false;
  let done = false;
  const finishAndClear = save => {
    if (done) return;
    done = true;
    projectPanelEditingName = false;
    finish(save);
  };
  projectPanelEditingName = true;
  input.addEventListener("compositionstart", () => { composing = true; });
  input.addEventListener("compositionend", () => { composing = false; });
  input.addEventListener("keydown", ev => {
    if (composing || ev.isComposing || ev.keyCode === 229) return;
    if (ev.key === "Enter") finishAndClear(true);
    if (ev.key === "Escape") finishAndClear(false);
  });
  input.addEventListener("blur", () => finishAndClear(true), { once: true });
}

function beginProjectPanelRename(item, button, resolve = () => item) {
  const input = document.createElement("input");
  input.className = "project-menu-name-input";
  input.value = item.name;
  button.replaceWith(input);
  input.focus();
  input.select();
  attachProjectRenameInputEvents(input, save => {
    const name = input.value.trim();
    const target = resolve();
    if (save && name && target) {
      target.name = name;
      markDirty(true);
    }
    renderPageTabs();
  });
}

function createNewPage(mode = "ai", groupId = null) {
  saveCurrentPage();
  savePageHistory();
  resetGraphNavigation();
  const page = blankPage(`项目${state.nextPageNum++}`, mode);
  page.groupId = groupId || UNGROUPED_GROUP_ID;
  state.pages.push(page);
  state.activePageId = page.id;
  state._deletedPage = null;
  restoreData(page.data);
  resetHistory();
  markDirty();
  render();
  toast("已新建 AI 绘图项目");
  const foreign = countForeignUnsettledTasks();
  if (foreign) toast(`其他项目仍有 ${foreign} 个任务运行中，完成后结果会自动落回原项目`);
}

function newPage(groupId = null) {
  // 任务不再阻止新建项目:运行中的任务完成后自动落回原项目(pageId 定位)
  createNewPage("ai", groupId);
}

function canDeletePage(id) {
  if (aiTaskQueue.items.some(task => task.pageId === id && !queueTaskIsSettled(task))) {
    toast("该项目仍有未完成任务，请等任务完成或先取消再删除");
  } else if (state.pages.length <= 1) {
    toast("至少保留一个项目");
  } else return true;
  return false;
}

function requestDeletePage(id) {
  // 删除前先切到该项目画布让用户看清内容，再弹窗确认；明显删不了的直接提示，不做切换
  const page = pageById(id);
  if (!page) return;
  if (!canDeletePage(id)) return;
  if (id !== state.activePageId) switchPage(id);
  projectPeek = null; // 悬停预览结束：停在要删的项目上，不回跳原项目
  els.projectMenu.classList.add("hidden");
  const text = "确定删除项目“" + page.name + "”吗？删除后可按 Ctrl+Z 撤回。";
  if (!window.confirm(translateUiString(text))) return;
  deletePage(id);
}

function deletePage(id) {
  if (!canDeletePage(id)) return;
  const idx = state.pages.findIndex(p => p.id === id);
  if (idx === -1) return;
  saveCurrentPage();
  savePageHistory();
  const removed = state.pages.splice(idx, 1)[0];
  state._deletedPage = { page: removed, index: idx };
  if (state.activePageId === id) {
    resetGraphNavigation();
    const fallbackPages = state.pages;
    state.activePageId = (fallbackPages[Math.min(idx, fallbackPages.length - 1)] || fallbackPages[0]).id;
    const page = currentPage();
    if (page) restoreData(page.data);
    loadPageHistory();
  }
  updateUndoRedo();
  markDirty();
  render();
  toast("已删除项目（Ctrl+Z 可撤回）");
}

function switchPage(id) {
  if (id === state.activePageId) return;
  // 任务运行中允许切换:非激活页的任务完成后由 pageId 定位落回原项目
  const targetPage = pageById(id);
  if (!targetPage) return;
  saveCurrentPage();
  savePageHistory();
  resetGraphNavigation();
  state.activePageId = id;
  state._deletedPage = null;
  const page = currentPage();
  restoreData(page.data);
  loadPageHistory();
  updateUndoRedo();
}

function renamePage() {
  const page = currentPage();
  if (!page) return;
  const input = document.createElement("input");
  input.className = "project-name-input";
  input.value = page.name;
  els.projectNameBtn.replaceWith(input);
  input.focus();
  input.select();
  const finish = save => {
    if (save) {
      const name = input.value.trim();
      if (name) page.name = name;
      markDirty();
    }
    input.replaceWith(els.projectNameBtn);
    renderPageTabs();
  };
  attachProjectRenameInputEvents(input, finish);
}

function bindProjectPanel() {
  // 菜单容器跨重绘复用，悬停监听只注册一次。
  const menu = els.projectMenu;
  let previewTimer, pendingRow;
  function clearPreviewTimer() {
    clearTimeout(previewTimer);
    pendingRow = null;
  }
  menu.addEventListener("mouseover", ev => {
    const row = ev.target.closest(".project-panel-row");
    if (projectPanelEditingName || !row || row.dataset.pageId === state.activePageId) return clearPreviewTimer();
    if (row === pendingRow) return;
    clearPreviewTimer();
    pendingRow = row;
    previewTimer = setTimeout(() => {
      pendingRow = null;
      if (!menu.classList.contains("hidden") && menu.contains(row)) peekProjectPage(pageById(row.dataset.pageId));
    }, 500);
  });
  menu.addEventListener("mouseleave", () => {
    clearPreviewTimer();
    if (!projectPanelEditingName) endProjectPeek(true);
  });
  els.projectNameBtn.onclick = () => {
    const hiding = !els.projectMenu.classList.contains("hidden");
    if (hiding) endProjectPeek(true); // 收起面板时取消悬停预览，恢复原项目
    els.projectMenu.classList.toggle("hidden");
    renderPageTabs();
  };
  document.addEventListener("mousedown", ev => {
    if (els.projectMenu.classList.contains("hidden")) return;
    if (els.projectMenu.contains(ev.target) || els.projectNameBtn.contains(ev.target)) return;
    endProjectPeek(true);
    els.projectMenu.classList.add("hidden");
  });
  document.addEventListener("keydown", ev => {
    if (ev.key === "Escape" && !els.projectMenu.classList.contains("hidden")) {
      endProjectPeek(true);
      els.projectMenu.classList.add("hidden");
    }
  });
  els.projectNameBtn.ondblclick = ev => {
    ev.preventDefault();
    els.projectMenu.classList.add("hidden");
    renamePage();
  };
}
