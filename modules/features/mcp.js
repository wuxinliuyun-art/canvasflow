let lastMcpStatus = null;

function mcpCopy(zh, en) {
  return uiLanguage === "en" ? en : zh;
}

function mcpLaunchCommand(status = lastMcpStatus || {}) {
  const directory = status.directory || "CanvasFlow安装目录\\app\\mcp";
  const executable = `${directory}\\CanvasFlow.Mcp.exe`;
  const project = `${directory}\\CanvasFlow.Mcp.csproj`;
  return status.mode === "source"
    ? `dotnet run --project "${project}"`
    : `"${executable}"`;
}

function renderMcpStatus(status) {
  if (!els.mcpStatusBadge) return;
  lastMcpStatus = status || {};
  let stateName = "ready";
  let badge = mcpCopy("服务可用", "Service ready");
  let description = mcpCopy("MCP 服务文件已就绪。", "MCP service files are ready.");
  if (!desktop?.getMcpStatus) {
    stateName = "unavailable";
    badge = mcpCopy("仅桌面版", "Desktop only");
    description = mcpCopy("浏览器模式不能检测本机 MCP 文件或客户端连接；请使用 Windows 桌面版查看准确状态。", "Browser mode cannot inspect local MCP files or client connections. Use the Windows desktop app for an accurate status.");
  } else if (!status?.filesAvailable) {
    stateName = "unavailable";
    badge = mcpCopy("缺少文件", "Files missing");
    description = mcpCopy("当前 CanvasFlow 安装包不含 MCP 文件，请安装最新完整版本。", "This CanvasFlow build does not include the MCP files. Install the latest full version.");
  } else if (status?.registered) {
    description = mcpCopy("MCP 服务文件已就绪；Codex 已连接。其他客户端也可以使用下方启动命令。", "MCP service files are ready and Codex is connected. Other clients can also use the launch command below.");
  } else if (status?.codexAvailable) {
    description = mcpCopy("MCP 服务文件已就绪；Codex 尚未连接，可用快捷按钮连接。其他客户端请使用下方启动命令。", "MCP service files are ready. Codex is not connected yet; use the shortcut button. Other clients can use the launch command below.");
  } else {
    description = mcpCopy("MCP 服务文件已就绪；未检测到 Codex CLI。其他客户端仍可使用下方启动命令。", "MCP service files are ready. Codex CLI was not detected, but other clients can still use the launch command below.");
  }
  els.mcpStatusBadge.dataset.state = stateName;
  els.mcpStatusBadge.textContent = badge;
  els.mcpStatusText.textContent = description;
  const directory = status?.directory || "";
  els.mcpLocation.hidden = !directory;
  els.mcpLocation.textContent = directory ? `${mcpCopy("MCP 位置", "MCP location")}: ${directory}` : "";
  els.mcpInstallBtn.disabled = !desktop?.installMcp || !status?.codexAvailable || !status?.filesAvailable;
  els.mcpUninstallBtn.disabled = !desktop?.uninstallMcp || !status?.registered;
  els.mcpOpenFolderBtn.disabled = !desktop?.openOutputFolder || !directory || !status?.filesAvailable;
  els.mcpLaunchCommand.value = mcpLaunchCommand(status);
  if (els.mcpApiSiteSelect) els.mcpApiSiteSelect.value = status?.apiSite === "agtoken" ? "agtoken" : "apimart";
  if (els.browserExtensionStatus) {
    const available = Boolean(status?.browserExtensionDirectory && desktop?.openOutputFolder);
    els.browserExtensionStatus.dataset.state = available ? "ready" : "unavailable";
    els.browserExtensionStatus.textContent = available ? mcpCopy("文件可用", "Files ready") : mcpCopy("不可用", "Unavailable");
    els.browserExtensionStatus.title = available
      ? mcpCopy("插件文件可用；不代表浏览器已经加载或连接", "Extension files are available; this does not mean the browser has loaded or connected it")
      : mcpCopy("当前运行方式无法定位浏览器插件文件", "The extension files cannot be located in this mode");
  }
}

async function refreshMcpStatus() {
  if (!els.mcpStatusBadge) return;
  els.mcpStatusBadge.dataset.state = "checking";
  els.mcpStatusBadge.textContent = mcpCopy("检查中", "Checking");
  els.mcpStatusText.textContent = mcpCopy("正在检查 MCP 服务文件与客户端连接…", "Checking MCP service files and client connections…");
  if (!desktop?.getMcpStatus) return renderMcpStatus({});
  try {
    renderMcpStatus(await desktop.getMcpStatus());
  } catch (error) {
    renderMcpStatus({ codexAvailable: false, filesAvailable: false });
    els.mcpStatusText.textContent = `${mcpCopy("检查失败", "Check failed")}: ${error.message}`;
  }
}

async function runMcpAction(kind) {
  const installing = kind === "install";
  const confirmation = installing
    ? mcpCopy("将把 CanvasFlow MCP 连接到 Codex；已有同名 Codex 注册会被替换。继续吗？", "Connect CanvasFlow MCP to Codex? An existing Codex registration with the same name will be replaced.")
    : mcpCopy("从 Codex 中移除 CanvasFlow MCP？这不会删除 CanvasFlow、项目、密钥或图片。", "Remove CanvasFlow MCP from Codex? This will not delete CanvasFlow, projects, keys, or images.");
  if (!window.confirm(confirmation)) return;
  const buttons = [els.mcpInstallBtn, els.mcpUninstallBtn, els.mcpOpenFolderBtn, els.mcpRefreshBtn, els.mcpCopyLaunchCommandBtn].filter(Boolean);
  buttons.forEach(button => { button.disabled = true; });
  els.mcpStatusBadge.dataset.state = "checking";
  els.mcpStatusBadge.textContent = installing ? mcpCopy("连接中", "Connecting") : mcpCopy("移除中", "Removing");
  try {
    const result = installing ? await desktop.installMcp() : await desktop.uninstallMcp();
    renderMcpStatus(result);
    toast(installing ? mcpCopy("CanvasFlow MCP 已连接到 Codex，请重启 Codex 或新建任务", "CanvasFlow MCP connected to Codex. Restart Codex or start a new task") : mcpCopy("CanvasFlow MCP 已从 Codex 移除", "CanvasFlow MCP removed from Codex"));
  } catch (error) {
    toast(`${installing ? mcpCopy("连接失败", "Connection failed") : mcpCopy("移除失败", "Removal failed")}: ${error.message}`);
    await refreshMcpStatus();
  } finally {
    if (!lastMcpStatus) buttons.forEach(button => { button.disabled = false; });
  }
}

function bindMcpSettings() {
  if (els.mcpRefreshBtn) els.mcpRefreshBtn.onclick = refreshMcpStatus;
  if (els.mcpInstallBtn) els.mcpInstallBtn.onclick = () => runMcpAction("install");
  if (els.mcpUninstallBtn) els.mcpUninstallBtn.onclick = () => runMcpAction("uninstall");
  if (els.mcpOpenFolderBtn) els.mcpOpenFolderBtn.onclick = async () => {
    const directory = lastMcpStatus?.directory || "";
    if (!directory || !desktop?.openOutputFolder) return;
    try { await desktop.openOutputFolder(directory); }
    catch (error) { toast(`${mcpCopy("打开文件夹失败", "Could not open folder")}: ${error.message}`); }
  };
  if (els.mcpCopyLaunchCommandBtn) els.mcpCopyLaunchCommandBtn.onclick = async () => {
    try {
      await copyTextValue(els.mcpLaunchCommand.value || mcpLaunchCommand());
      toast(mcpCopy("MCP 启动命令已复制", "MCP launch command copied"));
    } catch (error) {
      toast(`${mcpCopy("复制失败", "Copy failed")}: ${error.message}`);
    }
  };
  if (els.mcpExtensionSection) els.mcpExtensionSection.addEventListener("toggle", () => {
    if (els.mcpExtensionSection.open) refreshMcpStatus();
  });
  if (els.mcpApiSiteSelect) els.mcpApiSiteSelect.onchange = async () => {
    if (!desktop?.saveMcpSettings) {
      els.mcpApiSiteSelect.value = lastMcpStatus?.apiSite === "agtoken" ? "agtoken" : "apimart";
      return toast(mcpCopy("MCP 默认站点仅支持在 Windows 桌面版保存", "The MCP default site can only be saved in the Windows desktop app"));
    }
    els.mcpApiSiteSelect.disabled = true;
    try {
      const result = await desktop.saveMcpSettings(els.mcpApiSiteSelect.value);
      lastMcpStatus = { ...(lastMcpStatus || {}), apiSite: result.apiSite };
      toast(mcpCopy(`MCP 默认绘图站点已设为 ${result.apiSite === "agtoken" ? "AGToken" : "APIMart"}`, `MCP default image site set to ${result.apiSite === "agtoken" ? "AGToken" : "APIMart"}`));
    } catch (error) {
      toast(`${mcpCopy("保存 MCP 默认站点失败", "Could not save the MCP default site")}: ${error.message}`);
      els.mcpApiSiteSelect.value = lastMcpStatus?.apiSite === "agtoken" ? "agtoken" : "apimart";
    } finally { els.mcpApiSiteSelect.disabled = false; }
  };
}
