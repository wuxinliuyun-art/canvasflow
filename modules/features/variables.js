function variableDefinitionById(id) {
  return visibleVariables().find(item => item.id === id) || null;
}

function variableScopeButtons(item) {
  const shared = !projectVariables().includes(item);
  return `<button type="button" class="variable-scope" role="switch" aria-checked="${shared}" data-variable-action="${shared ? "local" : "global"}" aria-label="${escHtml(item.name)} · ${translateUiString("全局")}">
    <span>全局</span><span class="text-variable-toggle" aria-hidden="true"><span class="text-variable-toggle-knob"></span></span>
  </button>`;
}

function variableNameAvailable(name, existing, shared) {
  const conflicts = v => v !== existing && v.name.toLocaleLowerCase() === name.toLocaleLowerCase();
  if (globalLibrary.variableDefinitions.some(conflicts) || projectVariables().some(conflicts)) {
    toast("同名变量已存在，请更换名称后再保存");
    return false;
  }
  if (shared && state.pages.some(page => page.id !== state.activePageId && page.data?.projectVariables?.some(conflicts))) {
    toast("其他项目中有同名变量，请先改名再设为全局");
    return false;
  }
  return true;
}

function changeVariableScope(item, shared) {
  const local = projectVariables();
  const global = globalLibrary.variableDefinitions;
  const source = shared ? local : global;
  const index = source.indexOf(item);
  if (index < 0 || !variableNameAvailable(item.name, item, shared)) return;
  if (!shared && !confirm(translateUiString("改为当前项目后，其他项目将无法继续引用此全局变量。确定修改？"))) return;
  source.splice(index, 1);
  // 保留对象与选项 ID；两组交界处插入，避免移动其余变量的相对顺序。
  if (shared) global.unshift(item);
  else local.push(item);
  persistLibraries();
  markDirty();
  renderVariableDefinitions();
  render();
  const row = [...els.variableDefinitionsList.querySelectorAll(".variable-definition-item")].find(entry => entry.dataset.id === item.id);
  row?.querySelector('.variable-scope')?.focus({ preventScroll: true });
  row?.scrollIntoView({ block: "nearest" });
}

function renderVariableDefinitions() {
  if (!els.variableDefinitionsList) return;
  const editor = els.variableDefinitionEditor;
  const editing = !editor.classList.contains("hidden");
  if (els.variableDefinitionsList.contains(editor)) els.variableDefinitionsList.after(editor);
  const items = visibleVariables();
  els.variableDefinitionsList.innerHTML = items.length ? items.map(item => `<div style="--variable-color:${variableColor(item)}" class="variable-definition-item material-item" data-kind="variable" data-id="${escHtml(item.id)}">
    <button class="material-drag-handle" type="button" title="拖动排序" aria-label="拖动排序">⋮⋮</button>
    <div><strong>${escHtml(item.name)}</strong><p>${escHtml(item.options.map(option => option.label).join("、") || "暂无可选值")}</p></div>
    <div class="variable-definition-actions">${variableScopeButtons(item)}<button data-variable-action="edit" title="编辑" aria-label="编辑变量">✎</button><button data-variable-action="delete" title="删除" aria-label="删除变量">×</button></div>
  </div>`).join("") : '<div class="setting-desc variable-definition-empty">还没有变量，请新建变量。</div>';
  bindLibraryDragSort("variable", els.variableDefinitionsList);
  if (editing) {
    const item = variableDefinitionById(editingVariableDefinitionId);
    if (item || !editingVariableDefinitionId) placeVariableEditor(item);
    else closeVariableDefinitionEditor();
  }
}

function variableColor(item) {
  return `var(--region-${visibleVariables().indexOf(item) % 6 + 1})`;
}

function placeVariableEditor(item) {
  const editor = els.variableDefinitionEditor;
  const list = els.variableDefinitionsList;
  const rows = [...list.querySelectorAll(".variable-definition-item")];
  const row = rows.find(entry => entry.dataset.id === item?.id);
  for (const entry of rows) entry.classList.toggle("hidden", entry === row);
  if (row) {
    row.after(editor);
    editor.style.setProperty("--variable-color", variableColor(item));
  } else {
    list.before(editor);
    editor.style.removeProperty("--variable-color");
  }
}

function fitVariableOptions() {
  if (CSS.supports("field-sizing", "content")) return;
  const field = els.variableDefinitionOptions;
  field.style.height = "auto";
  const border = field.offsetHeight - field.clientHeight;
  field.style.height = `${field.scrollHeight + border}px`;
}

function openVariableDefinitionEditor(id = "") {
  editingVariableDefinitionId = id;
  const item = id ? variableDefinitionById(id) : null;
  $("variableIsGlobal").closest("label").classList.toggle("hidden", !!item);
  $("variableIsGlobal").checked = false;
  els.variableDefinitionName.value = item?.name || "";
  els.variableDefinitionOptions.value = item?.options.map(option => option.label).join("\n") || "";
  placeVariableEditor(item);
  els.variableDefinitionSaveBtn.textContent = item ? "保存修改" : "保存变量";
  els.variableDefinitionEditor.classList.remove("hidden");
  fitVariableOptions();
  els.variableDefinitionName.focus({ preventScroll: true });
  els.variableDefinitionName.scrollIntoView({ block: "nearest" });
}

function closeVariableDefinitionEditor() {
  for (const row of els.variableDefinitionsList.querySelectorAll(".variable-definition-item.hidden")) row.classList.remove("hidden");
  editingVariableDefinitionId = "";
  els.variableDefinitionEditor.classList.add("hidden");
  els.variableDefinitionName.value = "";
  els.variableDefinitionOptions.value = "";
}

function saveVariableDefinition() {
  const name = els.variableDefinitionName.value.trim();
  const labels = els.variableDefinitionOptions.value.split(/\r?\n/).map(value => value.trim()).filter(Boolean);
  if (!name) return toast("请输入变量名");
  if (!labels.length) return toast("请至少输入一个可选值");
  const folded = labels.map(value => value.toLocaleLowerCase());
  if (new Set(folded).size !== folded.length) return toast("同一变量内的可选值不能重名");
  const existing = variableDefinitionById(editingVariableDefinitionId);
  const shared = existing ? !projectVariables().includes(existing) : $("variableIsGlobal").checked;
  const destination = shared ? globalLibrary.variableDefinitions : projectVariables();
  if (!variableNameAvailable(name, existing, shared)) return;
  if (existing) {
    const oldByLabel = new Map(existing.options.map(option => [option.label.toLocaleLowerCase(), option]));
    const usedOptionIds = new Set();
    existing.name = name;
    existing.options = labels.map((label, index) => {
      const exact = oldByLabel.get(label.toLocaleLowerCase());
      const positional = existing.options[index];
      const option = exact || (positional && !usedOptionIds.has(positional.id) ? positional : null) || { id: uid("opt"), label };
      usedOptionIds.add(option.id);
      return option;
    });
    existing.options.forEach((option, index) => { option.label = labels[index]; });
    existing.revision = (existing.revision || 1) + 1;
  } else {
    destination.push(normalizeVariableDefinition({ id: "var-"+crypto.randomUUID(), name, options: labels.map(label => ({ id: uid("opt"), label })) }));
  }
  persistLibraries(); markDirty();
  closeVariableDefinitionEditor();
  renderVariableDefinitions();
  render();
  toast(existing ? "变量已更新" : "变量已创建");
}

function bindVariables() {
  els.newVariableDefinitionBtn.onclick = () => openVariableDefinitionEditor();
  els.variableDefinitionCancelBtn.onclick = closeVariableDefinitionEditor;
  els.variableDefinitionOptions.addEventListener("input", fitVariableOptions);
  els.variableDefinitionSaveBtn.onclick = saveVariableDefinition;
  els.variableDefinitionsList.onclick = event => {
    const row = event.target.closest(".variable-definition-item");
    if (!row) return;
    const store=projectVariables().some(v=>v.id===row.dataset.id)?projectVariables():globalLibrary.variableDefinitions;
    const index = store.findIndex(item => item.id === row.dataset.id);
    if (index < 0) return;
    const action = event.target.closest("[data-variable-action]")?.dataset.variableAction;
    if (action === "local" || action === "global") return changeVariableScope(store[index], action === "global");
    if (action === "edit") return openVariableDefinitionEditor(row.dataset.id);
    if (action === "delete") {
      const item = store[index];
      if (!confirm(translateUiString(`删除变量“${item.name}”？已有节点会保留快照并标记为失效。`))) return;
      store.splice(index, 1); markDirty();
    } else return;
    persistLibraries(); renderVariableDefinitions(); render();
  };
}
