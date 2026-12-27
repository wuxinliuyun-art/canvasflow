function bindProjectFolder() {
  els.copyProjectPathBtn.onclick = copyProjectPath;
  els.chooseProjectFolderBtn.onclick = async () => {
    if (!desktop?.chooseProjectFolder) return toast("修改项目文件夹仅支持 .NET 桌面版");
    try {
      const result = await desktop.chooseProjectFolder(els.projectFolder.textContent.trim());
      if (result?.cancelled || !result?.path) return;
      const selectedPath = String(result.path).trim();
      runtimeProjectFolder = selectedPath;
      state.settings.projectFolderLabel = selectedPath;
      els.projectFolder.textContent = selectedPath;
      try { localStorage.setItem(PROJECT_FOLDER_KEY, selectedPath); } catch (_) { /* 桌面状态仍会保存 */ }
      for (const page of state.pages) {
        if (page?.data?.settings) page.data.settings.projectFolderLabel = selectedPath;
      }
      saveCurrentPage();
      persistPages();
      console.info("[项目文件夹] 保存位置已修改", { path: selectedPath });
      toast("项目保存位置已修改");
    } catch (error) {
      console.error("[项目文件夹] 选择失败", error);
      toast(`无法修改项目文件夹：可能是路径权限不足或选择器异常；请换一个普通文件夹后重试。${error.message || ""}`);
    }
  };
  els.openProjectFolderBtn.onclick = async () => {
    const folderPath = els.projectFolder.textContent.trim();
    if (!folderPath) return toast("项目文件夹路径为空，请先修改位置");
    if (!desktop?.openOutputFolder) return toast("打开项目文件夹仅支持 .NET 桌面版");
    try {
      await desktop.openOutputFolder(folderPath);
      toast("已打开项目文件夹");
    } catch (error) {
      console.error("[项目文件夹] 打开失败", error);
      try { await copyTextValue(folderPath); } catch (_) { /* 保留原始错误 */ }
      toast("无法打开项目文件夹：可能被系统或安全软件拦截；路径已复制，可粘贴到资源管理器地址栏");
    }
  };
}

function bindProjectImport() {
  els.loadJson.onchange = async () => {
    const file = els.loadJson.files?.[0];
    if (!file) return;
    try {
    const parsed = JSON.parse(await file.text());
    if (parsed?.type === "library") {
      toast("这是关键词模板备份，请在“设置 → 关键词模板 → 导入素材”中打开");
      els.loadJson.value = "";
      return;
    }
    const data = parsed?.type === "project" ? parsed.project : parsed;
    if (!data || (!Array.isArray(data.pages) && !Array.isArray(data.nodes))) throw new Error("缺少项目数据");
    if (!parsed?.type) await restoreLibrariesFromJson(data);
    saveCurrentPage();
    savePageHistory();
    resetGraphNavigation();
    const fallbackName = file.name.replace(/\.(?:cflow|json)$/i, "");
    const imported = prepareImportedProjects(data, fallbackName);
    if (!imported.pages.length) throw new Error("项目文件中没有可打开的项目");
    state.groups.push(...imported.groups);
    imported.pages.forEach(page => { page.mode = "ai"; });
    state.pages.push(...imported.pages);
    normalizeGroups();
    const page = pageById(imported.activePageId) || imported.pages[0];
    state.activePageId = page.id;
    restoreData(page.data);
    await resolveImageRefs(state.nodes);
    saveCurrentPage();
    for (const page of state.pages) {
      if (page.id !== state.activePageId) await resolveImageRefs(page.data?.nodes || []);
    }
    state._deletedPage = null;
    resetHistory();
    markDirty();
    toast(`已新增 ${imported.pages.length} 个项目`);
    } catch (error) {
      console.error("[项目打开] 失败", { file: file.name, message: error.message });
      toast(`打开失败：${error.message || "文件格式不正确"}；请选择有效的 .cflow 项目或旧版 JSON`);
    }
    els.loadJson.value = "";
  };
}

async function saveJson() {
  try {
    saveCurrentPage();
    normalizeGroups();
    const project = JSON.parse(JSON.stringify({ pages: state.pages, groups: state.groups, activePageId: state.activePageId }));
    for (const page of project.pages || []) { delete page._history; delete page._future; }
    for (const page of project.pages || []) await materializeNodeAssetsForPortableSave(page.data?.nodes || []);
    const payload = { canvasflowVersion: 1, type: "project", savedAt: new Date().toISOString(), project };
    const name = `${safeName(currentPage()?.name || "canvas")}.cflow`;
    const saved = await writeCflowFile(name, payload);
    console.info("[项目保存] 已写入", { path: saved.path || name, pages: project.pages?.length || 0 });
    state.dirty = false;
    toast("项目已保存");
  } catch (error) {
    console.error("[项目保存] 失败", error);
    toast(`保存失败：${error.message || "文件夹权限不足或内容无法读取"}；请检查保存位置后重试`);
  }
}

async function writeCflowFile(name, payload) {
  const content = JSON.stringify(payload, null, 2);
  const blob = new Blob([content], { type: "application/x-canvasflow+json" });
  if (state.exportDirHandle) {
    const handle = await state.exportDirHandle.getFileHandle(name, { create: true });
    const writable = await handle.createWritable();
    await writable.write(blob);
    await writable.close();
    return { path: name };
  }
  if (desktop) {
    const resp = await apiFetch("/api/save-project", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, content, folderPath: state.settings.projectFolderLabel || runtimeProjectFolder }),
    });
    const result = await resp.json().catch(() => ({}));
    if (!resp.ok || !result.success) throw new Error(result.error || `HTTP ${resp.status}`);
    return result;
  }
  downloadBlob(blob, name);
  return { path: name };
}

async function copyProjectPath() {
  const folderPath = els.projectFolder.textContent.trim();
  if (!folderPath) {
    toast("请先设置项目文件夹路径");
    return false;
  }
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(folderPath);
    } else {
      if (!document.execCommand("copy")) throw new Error("copy command failed");
    }
    toast(`已复制项目路径：${folderPath}`);
    return true;
  } catch (err) {
    console.error("[项目文件夹] 复制路径失败", err);
    toast("无法自动复制路径：可能是浏览器权限受限；已为你选中完整路径，请按 Ctrl+C 复制");
    return false;
  }
}
