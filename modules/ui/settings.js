function applySettings() {
  els.app.className = `app theme-${state.settings.theme} mode-ai`;
  document.documentElement.style.colorScheme = state.settings.theme;
  applyUiColors();
  if (!["grid", "cross", "dots"].includes(state.settings.canvasBackground)) state.settings.canvasBackground = "grid";
  els.viewport.classList.toggle("bg-cross", state.settings.canvasBackground === "cross");
  els.viewport.classList.toggle("bg-dots", state.settings.canvasBackground === "dots");
  if (window.chrome?.webview && lastDesktopTheme !== state.settings.theme) {
    try {
      window.chrome.webview.postMessage({ type: "theme-change", theme: state.settings.theme });
      lastDesktopTheme = state.settings.theme;
      console.log(`[主题] 已同步桌面标题栏：${state.settings.theme}`);
    } catch (error) {
      console.error("[主题] 同步桌面标题栏失败", error);
    }
  }
  updateViewportGrid();
  $("themeBtn").innerHTML = state.settings.theme === "light"
    ? `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`
    : `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>`;
  const darkThemeToggle = $("darkThemeToggle");
  if (darkThemeToggle) darkThemeToggle.checked = state.settings.theme === "dark";
}

function syncSettingsPanel() {
  for (const box of els.settings.querySelectorAll("[data-multi-site]")) box.checked = !!state.settings[box.dataset.multiSite];
  els.gridSize.value = state.settings.gridSize;
  els.canvasBg.value = state.settings.canvasBackground || "grid";
  syncCanvasPreferences();
  if (els.browserExtensionEnabled) els.browserExtensionEnabled.checked = state.settings.browserExtensionEnabled !== false;
  if (els.browserPromptOptimization) els.browserPromptOptimization.checked = state.settings.browserPromptOptimizationEnabled === true;
  if (els.browserPromptPageUrl) {
    if (document.activeElement !== els.browserPromptPageUrl) els.browserPromptPageUrl.value = state.settings.browserPromptPageUrl || "";
    els.browserPromptPageUrl.disabled = state.settings.browserExtensionEnabled === false || state.settings.browserPromptOptimizationEnabled !== true;
  }
  if (els.browserPromptPageUrlSave) els.browserPromptPageUrlSave.disabled = state.settings.browserExtensionEnabled === false || state.settings.browserPromptOptimizationEnabled !== true;

  const darkThemeToggle = $("darkThemeToggle");
  if (darkThemeToggle) darkThemeToggle.checked = state.settings.theme === "dark";
  state.settings.exportFolderLabel = resolvedExportFolderLabel(state.settings.exportFolderLabel);
  state.settings.projectFolderLabel = resolvedProjectFolderLabel(state.settings.projectFolderLabel) || runtimeProjectFolder;
  els.projectFolder.textContent = state.settings.projectFolderLabel;
  els.apiKeyInput.value = activeApiKey();
  els.defaultImageModelSelect.value = state.settings.defaultImageModel || "gpt-image-2.5-flare";
  if (els.generationConcurrencyInput) els.generationConcurrencyInput.value = aiGenerationConcurrency();
  applyApiTypeSettingsUi();
  if (els.settings.querySelector('.settings-tab-btn.active[data-tab="aivideo"]')) renderVideoSettings();
  renderMenuManager();
  syncCustomMaterialsList();
  renderVariableDefinitions();
}

function setAppTheme(theme) {
  if (state.settings.theme === theme) return;
  state.settings.theme = theme;
  pushHistory();
  render();
  if (!els.settings.classList.contains("hidden")) syncUiColorInputs();
  scheduleOnboardingLayout();
}

function switchSettingsTab(name) {
  var btns = els.settings.querySelectorAll(".settings-tab-btn");
  for (var i = 0; i < btns.length; i++) {
    btns[i].classList.toggle("active", btns[i].getAttribute("data-tab") === name);
  }
  var pages = els.settings.querySelectorAll(".tab-page");
  for (var j = 0; j < pages.length; j++) {
    pages[j].classList.toggle("hidden", pages[j].getAttribute("data-tab") !== name);
  }
  if (name === "extensions") {
    renderExtensionsPage();
    refreshMcpStatus();
  }
  if (name === "appearance") syncUiColorInputs();
  if (name === "aichat") renderChatSettingsTab();
  if (name === "aivideo") renderVideoSettings();
  if (name === "ai") renderImageModelManageList();
  if (name === "extensions") window.LocalSD?.syncSettings?.();
}

function setShortcutPopover(open) {
  if (open) setExamplesPanelOpen(false);
  els.shortcutPopover.classList.toggle("hidden", !open);
  els.shortcutHelpBtn.classList.toggle("active", open);
  els.shortcutHelpBtn.setAttribute("aria-expanded", String(open));
}

function changeInterfaceLanguage(language) {
  setUiLanguage(language);
  render();
  renderTaskQueue();
  syncSettingsPanel();
  renderCheckedUpdateStatus();
  if (lastMcpStatus) renderMcpStatus(lastMcpStatus);
  if (onboardingState.active) showOnboardingStep(onboardingState.step);
}

const SIDEBAR_PAIR_MIN_WIDTH = 1800;

function syncSidebarLayoutClasses() {
  const settingsOpen = !els.settings.classList.contains("hidden");
  const queueOpen = !els.taskQueuePanel.classList.contains("hidden");
  const examplesOpen = !els.examplesPanel.classList.contains("hidden");
  document.body.classList.toggle("settings-sidebar-open", settingsOpen);
  document.body.classList.toggle("queue-sidebar-open", queueOpen);
  document.body.classList.toggle("examples-sidebar-open", examplesOpen);
  $("settingsBtn").classList.toggle("active", settingsOpen);
  els.taskQueueBtn.classList.toggle("active", queueOpen);
  els.examplesBtn.classList.toggle("active", examplesOpen);
}

function setSettingsSidebarOpen(open) {
  if (open && window.innerWidth < SIDEBAR_PAIR_MIN_WIDTH && !els.taskQueuePanel.classList.contains("hidden")) {
    setTaskQueueOpen(false);
  }
  if (open) setExamplesPanelOpen(false);
  els.settings.classList.toggle("hidden", !open);
  if (open) { syncSettingsPanel(); fetchBalance(); }
  syncSidebarLayoutClasses();
}

function setTaskQueueOpen(open) {
  if (open && window.innerWidth < SIDEBAR_PAIR_MIN_WIDTH && !els.settings.classList.contains("hidden")) {
    setSettingsSidebarOpen(false);
  }
  if (open) setExamplesPanelOpen(false);
  els.taskQueuePanel.classList.toggle("hidden", !open);
  syncSidebarLayoutClasses();
}

// 案例面板：与设置/任务队列独占（打开时关闭对方），不参与两者宽屏并存的组合
function setExamplesPanelOpen(open) {
  if (open) {
    if (!els.settings.classList.contains("hidden")) setSettingsSidebarOpen(false);
    if (!els.taskQueuePanel.classList.contains("hidden")) setTaskQueueOpen(false);
    setShortcutPopover(false);
    renderExamplesPanel();
  }
  els.examplesPanel.classList.toggle("hidden", !open);
  syncSidebarLayoutClasses();
}

// 普通表单项共享写回和历史记录。密钥、文件选择和异步保存保留专用处理。
function bindSetting(input, key, { read = el => el.value, beforeSave, afterSave } = {}) {
  if (!input) return;
  input.onchange = () => {
    const value = updateSetting(key, read(input));
    beforeSave?.(input, value);
    pushHistory();
    afterSave?.();
  };
}

const canvasPreferences = { snap: null, smoothEdges: false, autoAlign: true, editOnOverlap: true,
  textMergeOnOverlap: true, combineParallelInputs: false, aiResultAsImageNode: false,
  zipExport: false, projectExportFolder: false };
function preferenceInput(key) {
  return els[key === "zipExport" || key === "projectExportFolder" ? key + "Toggle" : key];
}
function syncCanvasPreferences() {
  for (const [key, fallback] of Object.entries(canvasPreferences)) {
    const input = preferenceInput(key);
    if (!input) continue;
    const value = state.settings[key];
    input.checked = fallback === null ? Boolean(value) : fallback ? value !== false : value === true;
  }
}
function bindCanvasPreferences() {
  for (const key of Object.keys(canvasPreferences)) {
    bindSetting(preferenceInput(key), key, { read: el => el.checked,
      afterSave: key === "snap" ? applySettings : key === "smoothEdges" ? render : null });
  }
}

function bindGeneralSettings() {
  bindCanvasPreferences();
  bindSetting(els.canvasBg, "canvasBackground", { afterSave: applySettings });
  bindSetting(els.gridSize, "gridSize", {
    read: el => Math.min(200, Math.max(10, Math.round(Number(el.value) || 40))),
    afterSave() { applySettings(); syncSettingsPanel(); }
  });
  bindSetting(els.customApiBaseUrlInput, "customApiBaseUrl", {
    read: el => el.value.trim().replace(/\/+$/, ""),
    beforeSave(el, value) { el.value = value; }
  });
  bindSetting(els.customApiHeadersInput, "customApiHeaders");
  bindSetting(els.defaultResolutionSelect, "defaultResolution");
  bindSetting(els.defaultBananaMediaSelect, "defaultBananaMedia");
  bindSetting(els.defaultSizeSelect, "defaultSize");
  bindSetting(els.defaultImageModelSelect, "defaultImageModel", {
    beforeSave() {
      syncDefaultParameterOptions();
      console.info("[默认绘图模型] 已更新", { model: state.settings.defaultImageModel });
    }
  });
  bindSetting(els.generationConcurrencyInput, "generationConcurrency", {
    read: el => Math.max(1, Math.min(5, Math.trunc(Number(el.value)) || 5)),
    beforeSave(el, value) { el.value = value; drainAiApiSlots(); pumpAiTaskQueue(); }
  });


  if (els.browserExtensionEnabled) els.browserExtensionEnabled.onchange = () => {
    const enabled = els.browserExtensionEnabled.checked;
    state.settings.browserExtensionEnabled = enabled;
    state.settings.showBrowserNodeMenu = enabled;
    if (!enabled) state.settings.browserPromptOptimizationEnabled = false;
    syncSettingsPanel();
    pushHistory();
    toast(enabled ? "浏览器插件功能已启用，浏览器生图节点入口已恢复" : "浏览器插件功能已关闭，相关任务与节点入口不可用");
  };

  if (els.browserPromptOptimization) els.browserPromptOptimization.onchange = () => {
    if (state.settings.browserExtensionEnabled === false) {
      els.browserPromptOptimization.checked = false;
      return;
    }
    state.settings.browserPromptOptimizationEnabled = els.browserPromptOptimization.checked;
    syncSettingsPanel();
    pushHistory();
  };
}

function saveBrowserPromptPageUrl() {
  const value = String(els.browserPromptPageUrl.value || "").trim();
  if (value) {
    try {
      const url = new URL(value);
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error();
    } catch {
      toast("请输入以 http:// 或 https:// 开头的 AI 对话页面网址");
      els.browserPromptPageUrl.value = state.settings.browserPromptPageUrl || "";
      return;
    }
  }
  state.settings.browserPromptPageUrl = value;
  els.browserPromptPageUrl.value = value;
  pushHistory();
  toast(value ? "AI 对话页面网址已保存" : "AI 对话页面网址已清空");
}

function bindMenuSettings() {
  if (els.browserPromptPageUrlSave) els.browserPromptPageUrlSave.onclick = saveBrowserPromptPageUrl;
  if (els.browserPromptPageUrl) els.browserPromptPageUrl.addEventListener("keydown", event => {
    if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    saveBrowserPromptPageUrl();
  });

  // 外观页统一管理画布右键菜单。
  $("menuManagerList").addEventListener("change", event => {
    const input = event.target.closest("input[data-menu-manager-item]");
    if (!input) return;
    for (const label of input.dataset.menuManagerItem.split("|")) {
      const flag = CONTEXT_MENU_FLAG_ITEMS[label];
      if (flag) {
        setMenuFlag(flag, input.checked);
      } else {
        const hidden = state.settings.hiddenMenuItems || (state.settings.hiddenMenuItems = []);
        state.settings.hiddenMenuItems = input.checked
          ? hidden.filter(name => name !== label)
          : (hidden.includes(label) ? hidden : [...hidden, label]);
      }
    }
    renderMenuManager();
    pushHistory();
  });

  $("menuManagerResetBtn").onclick = () => {
    state.settings.hiddenMenuItems = [];
    for (const flag of Object.values(CONTEXT_MENU_FLAG_ITEMS)) setMenuFlag(flag, true);
    renderMenuManager();
    pushHistory();
    toast("右键菜单选项已全部恢复显示");
  };
}
