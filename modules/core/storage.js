// 序列化之前剔除撤销栈与凭据，避免复制历史中的图片。只修改副本。
function projectSnapshot(extra) {
  const pages = state.pages.map(({ _history, _future, ...page }) => {
    if (page.data?.settings) {
      const { chatCustomKeys, ...settings } = page.data.settings;
      settings.apiKey = settings.agtokenApiKey = "";
      page.data = { ...page.data, settings };
    }
    return page;
  });
  return { pages, groups: state.groups, activePageId: state.activePageId, ...extra };
}

function sessionSnapshot() {
  return projectSnapshot({ nextPageNum: state.nextPageNum, uiLanguage, onboardingSeenVersion });
}

function persistPages() {
  const snapshot = sessionSnapshot();
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // Large base64 images can exceed local storage; JSON save still works.
  }
  if (desktop) {
    if (desktopStateTimer) clearTimeout(desktopStateTimer);
    desktopStateTimer = window.setTimeout(() => { desktopStateTimer = null; persistDesktopStateNow().catch(error => console.error("[项目状态] 保存失败", error)); }, 300);
  }
  scheduleAutoBackup();
}

async function persistDesktopStateNow() {
  saveCurrentPage();
  const snapshot = desktopStateSnapshot();
  const response = await apiFetch("/api/app-state", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(snapshot) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.success) throw new Error(result.error || `HTTP ${response.status}`);
  return true;
}

function desktopStateSnapshot() {
  return { ...sessionSnapshot(), updatedAt: Date.now() };
}

function autoBackupContent() {
  saveCurrentPage();
  return JSON.stringify(projectSnapshot({ globalLibrary }), null, 2);
}

async function writeAutoBackup(reason = "change") {
  if (!autoBackupReady) return false;
  const started = Date.now();
  const fileName = autoBackupFileName();
  try {
    const content = autoBackupContent();
    const resp = await apiFetch("/api/auto-backup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: fileName, content }),
    });
    const result = await resp.json().catch(() => ({}));
    if (!resp.ok || !result.success) throw new Error(result.error || `HTTP ${resp.status}`);
    console.info("[自动备份] 保存完成", { reason, file: fileName, bytes: content.length, elapsedMs: Date.now() - started });
    return true;
  } catch (err) {
    console.error("[自动备份] 保存失败", { reason, file: fileName, message: err.message, elapsedMs: Date.now() - started });
    return false;
  }
}

function scheduleAutoBackup() {
  if (!autoBackupReady) return;
  if (autoBackupTimer) clearTimeout(autoBackupTimer);
  autoBackupTimer = window.setTimeout(() => {
    autoBackupTimer = null;
    writeAutoBackup("change");
  }, 2000);
}

function loadPagesFromStorage(savedState = null) {
  try {
    const raw = savedState ? null : localStorage.getItem(STORAGE_KEY);
    if (!savedState && !raw) return false;
    const saved = savedState || JSON.parse(raw);
    if (!Array.isArray(saved.pages) || !saved.pages.length) return false;
    state.pages = saved.pages.map(page => ({ ...page, mode: "ai" }));
    normalizeGroups(saved.groups);
    state.activePageId = saved.activePageId || state.pages[0].id;
    state.nextPageNum = saved.nextPageNum || (state.pages.length + 1);
    const page = currentPage() || state.pages[0];
    state.activePageId = page.id;
    restoreData(page.data);
    if (saved.uiLanguage) uiLanguage = saved.uiLanguage;
    onboardingSeenVersion = Number.isFinite(Number(saved.onboardingSeenVersion)) ? Number(saved.onboardingSeenVersion) : ONBOARDING_VERSION;
    return true;
  } catch {
    return false;
  }
}

async function loadDesktopState() {
  if (!desktop) return null;
  try {
    const response = await apiFetch("/api/app-state", { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const saved = (await response.json()).state || null;
    if (!saved || !Number.isFinite(Number(saved.updatedAt))) {
      console.info("[项目状态] 旧版状态缺少更新时间，优先使用WebView2中的较新项目并重新建立桌面状态");
      return null;
    }
    return saved;
  } catch (error) {
    console.error("[项目状态] 无法读取本地文件", error);
    toast("本地项目状态读取失败：将尝试浏览器备份；请检查程序目录写入权限");
    return null;
  }
}
