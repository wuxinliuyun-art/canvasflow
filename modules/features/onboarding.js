const ONBOARDING_VERSION = 2;

const onboardingState = { active: false, step: 0, manual: false, settingsWasOpen: false, settingsTab: "general", layoutFrame: 0 };

function onboardingCopy(zh, en) {
  return uiLanguage === "en" ? en : zh;
}

function onboardingIcon(selector, fallback = "•") {
  const source = document.querySelector(selector);
  const svg = source?.querySelector("svg");
  return svg ? svg.outerHTML : `<span class="onboarding-text-icon">${fallback}</span>`;
}

function onboardingSteps() {
  return [
    {
      selector: ".canvas-help-dock",
      demo: true,
      title: onboardingCopy("在画布上添加 AI 绘图节点", "Add an AI Image Node"),
      description: onboardingCopy("观看自动演示：右键添加文字、图片和 AI 绘图节点，然后把它们串联起来。", "Watch the canvas add and connect text, image, and AI image nodes."),
    },
    {
      selector: ".project-shell",
      title: onboardingCopy("项目入口", "Projects"),
      description: onboardingCopy("从这里管理当前画板。单击项目名称可以切换项目，双击可以重命名。", "Manage the current canvas here. Click the project name to switch projects, or double-click it to rename."),
      items: [
        [onboardingIcon("#projectNameBtn", "P"), onboardingCopy("项目", "Projects"), onboardingCopy("切换、重命名和管理项目", "Switch, rename, and manage projects")],
        [onboardingIcon("#newCanvasBtn", "+"), onboardingCopy("新建项目", "New Project"), onboardingCopy("创建一个新的 AI 绘图画板", "Create a new AI image canvas")],
      ],
    },
    {
      selector: ".composer-dock",
      title: onboardingCopy("底部操作区", "Bottom Controls"),
      description: onboardingCopy("在这里快速创建内容、整理连接并查看正在执行的任务。", "Quickly create content, organize connections, and review active tasks here."),
      items: [
        [`<span class="onboarding-text-icon">T</span>`, onboardingCopy("文字与图片", "Text & Images"), onboardingCopy("输入文字创建文字节点，或上传图片", "Enter text to create a text node, or upload images")],
        [onboardingIcon("#composerSubmitBtn", "+"), onboardingCopy("创建", "Create"), onboardingCopy("把当前输入添加到画布", "Add the current input to the canvas")],
        [onboardingIcon("#autoOutputBtn", "↗"), onboardingCopy("一键连接", "Connect in Sequence"), onboardingCopy("按顺序连接框选的节点", "Connect selected nodes in sequence")],
        [onboardingIcon("#taskQueueBtn", "≡"), onboardingCopy("任务队列", "Task Queue"), onboardingCopy("查看等待、运行和已完成的任务", "Review queued, running, and completed tasks")],
      ],
    },
    {
      selector: ".top-utility-track",
      title: onboardingCopy("右上工具", "Top-right Tools"),
      description: onboardingCopy("这些图标用于管理项目文件和应用界面。", "Use these icons to manage project files and the application interface."),
      items: [
        [onboardingIcon("#saveJsonBtn", "S"), onboardingCopy("保存项目", "Save Project"), onboardingCopy("将当前项目保存为可携带的项目文件", "Save the current work as a portable project file")],
        [onboardingIcon("#loadJsonBtn", "O"), onboardingCopy("打开项目", "Open Project"), onboardingCopy("打开之前保存的项目文件", "Open a previously saved project file")],
        [onboardingIcon("#themeBtn", "◐"), onboardingCopy("主题切换", "Theme"), onboardingCopy("切换明亮或深色界面", "Switch between light and dark themes")],
        [onboardingIcon("#settingsBtn", "⚙"), onboardingCopy("设置", "Settings"), onboardingCopy("配置画布、素材、API 和导出", "Configure the canvas, assets, API, and export")],
      ],
    },
    {
      selector: "#apiSettingsCard",
      api: true,
      title: onboardingCopy("设置 API Key", "Set Up Your API Key"),
      description: onboardingCopy("AI 绘图需要 API Key。你可以现在完成设置，也可以选择稍后设置。", "AI image generation requires an API Key. Set it up now, or choose to do it later."),
      items: [
        [`<span class="onboarding-text-icon">1</span>`, onboardingCopy("注册获取", "Register"), onboardingCopy("点击“注册获取 API Key”打开注册页面", "Open the registration page to get an API Key")],
        [`<span class="onboarding-text-icon">2</span>`, onboardingCopy("输入并验证", "Enter & Verify"), onboardingCopy("粘贴 API Key 后点击“验证”", "Paste the API Key, then select Verify")],
        [`<span class="onboarding-text-icon">3</span>`, onboardingCopy("安全保存", "Save Securely"), onboardingCopy("点击“保存”，桌面版会使用 Windows 加密存储", "Select Save; the desktop app encrypts it with Windows")],
      ],
    },
  ];
}

function renderOnboardingItems(items) {
  els.onboardingItems.innerHTML = items.map(([icon, title, description]) => `<div class="onboarding-item"><span class="onboarding-item-icon">${icon}</span><span class="onboarding-item-copy"><strong>${title}</strong><span>${description}</span></span></div>`).join("");
}

let parallelImageTaskHintShown = false;
function parallelImageTaskDiagrams() {
  const text = number => onboardingCopy(`文字 ${number}`, `Text ${number}`);
  const image = number => onboardingCopy(`图片 ${number}`, `Image ${number}`);
  const draw = onboardingCopy("AI 绘图", "AI Image");
  const box = (x, y, label) => `<g><rect x="${x}" y="${y}" width="88" height="32" rx="8"/><text x="${x + 44}" y="${y + 16}">${label}</text></g>`;
  const row = (y, number) => [text(number), image(1), image(2), draw].map((label, index) => box(88 + index * 112, y, label)).join("");
  return `<div class="parallel-task-diagrams">
    <figure><figcaption>${onboardingCopy("画布上的连线", "Canvas connections")}</figcaption>
      <svg viewBox="0 0 520 88" role="img" aria-label="${onboardingCopy("文字 1 和文字 2 汇入图片 1，再串接图片 2 和 AI 绘图", "Text 1 and Text 2 converge at Image 1, then continue to Image 2 and AI Image")}">
        <path d="M 104 20 C 144 20 144 44 176 44 M 104 68 C 144 68 144 44 176 44 M 264 44 H 288 M 376 44 H 400"/>
        ${box(16, 4, text(1))}${box(16, 52, text(2))}${box(176, 28, image(1))}${box(288, 28, image(2))}${box(400, 28, draw)}
      </svg>
    </figure>
    <label class="check-row parallel-task-preview-toggle"><input type="checkbox"><span>${onboardingCopy("预览：并联输入合并为一个任务", "Preview: Combine parallel inputs into one task")}</span></label>
    <figure><figcaption>${onboardingCopy("默认拆成两个独立任务", "Two separate tasks by default")}</figcaption>
      <svg viewBox="0 0 520 88" role="img" aria-label="${onboardingCopy("两条任务各用自己的文字，都使用图片 1 和图片 2", "Each task uses its own text and both images")}">
        <path d="M 176 20 H 200 M 288 20 H 312 M 400 20 H 424 M 176 68 H 200 M 288 68 H 312 M 400 68 H 424"/>
        <text x="44" y="20">${onboardingCopy("任务 1", "Task 1")}</text><text x="44" y="68">${onboardingCopy("任务 2", "Task 2")}</text>
        ${row(4, 1)}${row(52, 2)}
      </svg>
    </figure>
    <figure class="parallel-task-merged"><figcaption>${onboardingCopy("合并为一个任务", "Combined into one task")}</figcaption>
      <svg viewBox="0 0 520 88" role="img" aria-label="${onboardingCopy("一个任务同时使用两段文字和两张图片", "One task uses both texts and both images")}">
        <path d="M 152 44 H 176 M 264 44 H 288 M 376 44 H 400"/>
        <g><rect x="8" y="20" width="144" height="48" rx="8"/><text x="80" y="44">${text(1)} + ${text(2)}</text></g>
        ${box(176, 28, image(1))}${box(288, 28, image(2))}${box(400, 28, draw)}
      </svg>
    </figure>
  </div>`;
}

function notifyParallelImageTasks() {
  const key = "canvasflow.parallelImageTaskHintSeen.v4";
  if (parallelImageTaskHintShown || localStorage.getItem(key)) return;
  parallelImageTaskHintShown = true;
  localStorage.setItem(key, "1");
  const dismissed = showCanvasDialog({
    title: onboardingCopy("并联绘图任务", "Parallel Drawing Tasks"),
    message: onboardingCopy(
      "串联输入视为一个绘图任务，两条并联支线默认分成两个任务。可在「设置 → 常规」启用「并联输入合并为一个任务」，之后提交的并联输入将合并。",
      "Serial inputs form one drawing task. Two parallel branches form two tasks by default. Enable Combine Parallel Inputs in Settings → General to combine future submissions."
    ),
    content: parallelImageTaskDiagrams(),
    confirmText: onboardingCopy("知道了", "Got It"),
  });
  const preview = document.querySelector(".canvas-confirm-panel .parallel-task-preview-toggle input");
  if (!preview) return;
  const autoPreview = setTimeout(() => {
    if (preview.isConnected) preview.click();
  }, 2200);
  const cancelAutoPreview = () => clearTimeout(autoPreview);
  preview.addEventListener("change", cancelAutoPreview, { once: true });
  void dismissed.then(cancelAutoPreview);
}

let onboardingPlayback = 0;
let onboardingSavedView = null;

function highlightOnboardingCue(x, y, target) {
  const ring = $("onboardingCueRing");
  const box = target?.getBoundingClientRect();
  const point = !box || target.classList.contains("port");
  const width = point ? 32 : box.width + 8;
  const height = point ? 32 : box.height + 8;
  ring.classList.toggle("is-point", point);
  Object.assign(ring.style, {
    left: (x - width / 2) + "px", top: (y - height / 2) + "px",
    width: width + "px", height: height + "px",
  });
  ring.classList.remove("hidden");
}

async function playOnboardingWorkflow() {
  const run = ++onboardingPlayback;
  const nodes = [];
  const edges = [];
  const active = () => run === onboardingPlayback && onboardingState.active && onboardingSteps()[onboardingState.step]?.demo;
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  function paint() {
    $("onboardingCueRing").classList.add("hidden");
    const original = { nodes: state.nodes, edges: state.edges, selected: state.selected };
    Object.assign(state, { nodes, edges, selected: new Set() });
    try { renderNodes(); renderEdges(); }
    finally { Object.assign(state, original); }
  }
  $("onboardingPointer")?.remove();
  const pointer = document.createElement("span");
  pointer.id = "onboardingPointer";
  pointer.className = "onboarding-pointer";
  pointer.innerHTML = '<svg class="onboarding-pointer-arrow" viewBox="0 0 24 24"><path d="M3 2v17l4.5-4.5 3.5 7 3-1.5-3.5-7H17Z"/></svg><span class="onboarding-pointer-label"></span>';
  const pointerLabel = pointer.lastElementChild;
  pointer.setAttribute("aria-hidden", "true");
  els.onboardingTour.append(pointer);
  function cue(text, english, x, y, target) {
    $("onboardingCueRing").classList.add("hidden");
    const label = onboardingCopy(text, english);
    els.onboardingDescription.textContent = label;
    pointerLabel.textContent = label;
    if (Number.isFinite(x) && Number.isFinite(y)) {
      highlightOnboardingCue(x, y, target);
      const labelWidth = pointer.offsetWidth;
      const offset = x + labelWidth + 12 > innerWidth ? -labelWidth : 0;
      pointer.classList.toggle("is-flipped", offset < 0);
      pointer.style.transform = `translate(${Math.max(0, x + offset)}px, ${Math.max(0, Math.min(y, innerHeight - pointer.offsetHeight))}px)`;
    }
  }
  function pointAt(element) {
    const box = element?.getBoundingClientRect();
    return box ? [box.left + box.width / 2, box.top + box.height / 2, element] : [];
  }
  const rect = els.viewport.getBoundingClientRect();
  const example = window.CANVASFLOW_EXAMPLES?.find(item => item.id === "ex_canvas-group19");
  const referenceImage = example?.nodes.find(node => node.type === "image" && node.image)?.image;
  const prompt = example?.nodes.find(node => node.type === "text" && node.text)?.text;
  const entries = [
    ["text", "添加文字节点"],
    ...(referenceImage && prompt ? [["image", "添加图片节点"]] : []),
    ["ai-image", "添加AI绘图节点"],
  ];
  const gapX = 64;
  const totalWidth = entries.length * NODE_WIDTH + Math.max(0, entries.length - 1) * gapX;
  const maxNodeHeight = Math.max(...entries.map(([type]) => nodeHeightForType(type)));
  const availableWidth = Math.max(1, rect.width - 64);
  const availableHeight = Math.max(1, rect.height - 144);
  const demoScale = Math.min(1.35, availableWidth / totalWidth, availableHeight / maxNodeHeight);
  if (!onboardingSavedView) onboardingSavedView = { ...state.view };
  state.view = {
    x: Math.round((rect.width - totalWidth * demoScale) / 2),
    y: Math.round((rect.height - maxNodeHeight * demoScale) / 2),
    scale: demoScale,
  };
  applyView();
  const start = { x: 0, y: 0 };
  for (const [index, [type, label]] of entries.entries()) {
    if (!active()) return;
    const position = { x: start.x + index * (NODE_WIDTH + gapX), y: start.y };
    paint();
    const x = rect.left + state.view.x + position.x * state.view.scale;
    const y = rect.top + state.view.y + position.y * state.view.scale;
    cue("右键点击画布空白处", "Right-click an empty area", x, y);
    await wait(700);
    if (!active()) return;
    showMenu(x, y, blankCanvasMenuItems(position));
    els.contextMenu.inert = true;
    const choice = [...els.contextMenu.querySelectorAll("button")].find(button => button.textContent === label);

    cue(`左键点击「${label}」`, "Left-click the highlighted menu item", ...pointAt(choice));
    await wait(900);
    if (!active()) return;
    hideMenu();
    const node = buildNodeObject(type, position, NODE_WIDTH, nodeHeightForType(type));
    if (type === "text") node.text = referenceImage && prompt ? prompt : onboardingCopy("一把橙色椅子，白底产品摄影", "An orange chair, white background, product photography");
    if (type === "image") node.image = referenceImage;
    nodes.push(node);
    paint();
    await wait(550);
  }
  for (let index = 1; index < nodes.length && active(); index++) {
    const flowNodes = els.nodes.querySelectorAll(".node");
    cue("按住左键，从输出端拖到下一节点的输入端", "Hold the left mouse button and drag from output to input",
      ...pointAt(flowNodes[index - 1]?.querySelector(".port.out")));
    await wait(450);
    if (!active()) return;
    cue("松开左键，完成连线", "Release the left mouse button to connect",
      ...pointAt(flowNodes[index]?.querySelector(".port.in")));
    await wait(350);
    if (!active()) return;
    edges.push(canvasEdge(nodes[index - 1].id, nodes[index].id));
    paint();
    await wait(650);
  }
  const result = example?.nodes.find(node => node.type === "ai-image")?.generatedImage;
  if (!active() || !result) return;
  cue("左键点击「生成」", "Left-click Generate",
    ...pointAt(els.nodes.querySelector('.ai-image [data-role="ai-generate"]')));
  await wait(950);
  if (!active()) return;
  nodes.at(-1).generatedImage = result;
  paint();
  cue("生成结果示例 · 来自内置案例", "Example result from the built-in workflow");
  pointer.remove();

}

function stopOnboardingWorkflow() {
  $("onboardingCueRing").classList.add("hidden");
  onboardingPlayback++;
  $("onboardingPointer")?.remove();
  els.contextMenu.inert = false;
  hideMenu();
  if (onboardingSavedView) {
    state.view = { ...onboardingSavedView };
    onboardingSavedView = null;
    applyView();
  }
  renderNodes();
  renderEdges();
}

function updateOnboardingApiStatus() {
  if (!onboardingState.active || !onboardingSteps()[onboardingState.step]?.api) return;
  const inputKey = els.apiKeyInput.value.trim();
  const savedKey = String(state.settings.apiKey || "").trim();
  const hasSavedKey = !!savedKey && inputKey === savedKey;
  els.onboardingApiStatus.classList.remove("hidden");
  els.onboardingApiStatus.classList.toggle("is-ready", hasSavedKey);
  els.onboardingApiStatus.textContent = hasSavedKey
    ? onboardingCopy("API Key 已设置（内容已隐藏）", "API Key is set (value hidden)")
    : inputKey
      ? onboardingCopy("API Key 已输入，请验证并保存。", "API Key entered. Verify and save it to finish setup.")
      : onboardingCopy("尚未设置 API Key，不影响先使用画布基础功能。", "No API Key is set yet. You can still use the basic canvas features.");
}

function setOnboardingRect(element) {
  const raw = element?.getBoundingClientRect();
  const margin = 8;
  const left = Math.max(8, (raw?.left ?? innerWidth / 2) - margin);
  const top = Math.max(8, (raw?.top ?? innerHeight / 2) - margin);
  const right = Math.min(innerWidth - 8, (raw?.right ?? innerWidth / 2) + margin);
  const bottom = Math.min(innerHeight - 8, (raw?.bottom ?? innerHeight / 2) + margin);
  const width = Math.max(1, right - left);
  const height = Math.max(1, bottom - top);
  const masks = {
    ".onboarding-mask-top": [0, 0, innerWidth, top],
    ".onboarding-mask-right": [right, top, innerWidth - right, height],
    ".onboarding-mask-bottom": [0, bottom, innerWidth, innerHeight - bottom],
    ".onboarding-mask-left": [0, top, left, height],
  };
  for (const [selector, [x, y, w, h]] of Object.entries(masks)) {
    const mask = els.onboardingTour.querySelector(selector);
    Object.assign(mask.style, { left: `${x}px`, top: `${y}px`, width: `${Math.max(0, w)}px`, height: `${Math.max(0, h)}px` });
  }
  for (const target of [els.onboardingSpotlight, els.onboardingTargetBlocker]) {
    Object.assign(target.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
  }
  return { left, top, right, bottom, width, height };
}

function positionOnboardingCard(targetRect, apiStep) {
  const gap = 16;
  const cardRect = els.onboardingCard.getBoundingClientRect();
  const settingsRect = apiStep ? els.settings.getBoundingClientRect() : null;
  let left;
  let top;
  if (apiStep && settingsRect.left >= cardRect.width + gap + 12) {
    left = settingsRect.left - cardRect.width - gap;
    top = Math.max(12, Math.min(targetRect.top, innerHeight - cardRect.height - 12));
  } else if (targetRect.bottom + gap + cardRect.height <= innerHeight - 12) {
    left = targetRect.left + (targetRect.width - cardRect.width) / 2;
    top = targetRect.bottom + gap;
  } else if (targetRect.top - gap - cardRect.height >= 12) {
    left = targetRect.left + (targetRect.width - cardRect.width) / 2;
    top = targetRect.top - cardRect.height - gap;
  } else {
    left = (innerWidth - cardRect.width) / 2;
    top = Math.max(12, (innerHeight - cardRect.height) / 2);
  }
  left = Math.max(12, Math.min(left, innerWidth - cardRect.width - 12));
  top = Math.max(12, Math.min(top, innerHeight - cardRect.height - 12));
  Object.assign(els.onboardingCard.style, { left: `${left}px`, top: `${top}px` });
}

function scheduleOnboardingLayout() {
  if (!onboardingState.active) return;
  els.onboardingTour.classList.toggle("theme-dark", state.settings.theme === "dark");
  els.onboardingTour.classList.toggle("theme-light", state.settings.theme !== "dark");
  cancelAnimationFrame(onboardingState.layoutFrame);
  onboardingState.layoutFrame = requestAnimationFrame(() => {
    const step = onboardingSteps()[onboardingState.step];
    const target = document.querySelector(step.selector);
    if (!target) return;
    const rect = setOnboardingRect(target);
    els.onboardingTour.classList.toggle("canvas-demo-active", step.demo === true);
    positionOnboardingCard(rect, step.api === true);
  });
}

async function showOnboardingStep(index) {
  const steps = onboardingSteps();
  onboardingState.step = Math.max(0, Math.min(index, steps.length - 1));
  const step = steps[onboardingState.step];
  const apiStep = step.api === true;
  document.body.classList.toggle("onboarding-step-project", step.selector === ".project-shell");
  document.body.classList.toggle("onboarding-api-step", apiStep);
  els.onboardingTour.classList.toggle("api-step", apiStep);
  els.onboardingTargetBlocker.classList.toggle("is-interactive", apiStep);
  if (apiStep) {
    setSettingsSidebarOpen(true);
    switchSettingsTab("ai");
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    els.apiSettingsCard.scrollIntoView({ block: "center" });
  } else {
    setSettingsSidebarOpen(false);
    setTaskQueueOpen(false);
  }
  els.onboardingProgress.textContent = `${onboardingState.step + 1} / ${steps.length}`;
  els.onboardingTitle.textContent = step.title;
  els.onboardingDescription.textContent = step.description;
  renderOnboardingItems(step.items || []);
  if (step.demo) {
    const replay = document.createElement("button");
    replay.type = "button";
    replay.textContent = onboardingCopy("重播演示", "Replay Demo");
    replay.onclick = playOnboardingWorkflow;
    els.onboardingItems.append(replay);
    playOnboardingWorkflow();
  } else if (onboardingPlayback) stopOnboardingWorkflow();
  els.onboardingApiStatus.classList.toggle("hidden", !apiStep);
  els.onboardingApiRequirement.classList.toggle("hidden", !apiStep);
  els.onboardingApiRequirement.textContent = onboardingCopy("需要设置 API Key 后才能正常使用 AI 绘图功能。", "An API Key is required to use AI image generation.");
  els.onboardingBackBtn.classList.toggle("hidden", onboardingState.step === 0);
  els.onboardingNextBtn.textContent = onboardingState.step === steps.length - 1 ? onboardingCopy("完成", "Finish") : onboardingCopy("下一步", "Next");
  els.onboardingSkipBtn.textContent = apiStep ? onboardingCopy("稍后设置", "Set Up Later") : onboardingCopy("跳过", "Skip");
  updateOnboardingApiStatus();
  scheduleOnboardingLayout();
  els.onboardingCard.focus({ preventScroll: true });
}

function startOnboarding({ manual = false } = {}) {
  if (onboardingState.active) return;
  onboardingState.active = true;
  onboardingState.manual = manual;
  onboardingState.settingsWasOpen = !els.settings.classList.contains("hidden");
  // 引导会中途切到 AI 页签，结束时按进入前的页签恢复（新手引导入口在「使用教程」页）
  onboardingState.settingsTab = els.settings.querySelector(".settings-tab-btn.active")?.getAttribute("data-tab") || "general";
  setShortcutPopover(false);
  setExamplesPanelOpen(false);
  els.onboardingTour.classList.remove("hidden");
  showOnboardingStep(0);
  console.info("[新手引导] 已开始", { manual, version: ONBOARDING_VERSION });
}

function finishOnboarding(reason = "complete") {
  if (!onboardingState.active) return;
  const wasManual = onboardingState.manual;
  const completedApiStep = reason === "complete" && onboardingState.step === onboardingSteps().length - 1;
  onboardingState.active = false;
  cancelAnimationFrame(onboardingState.layoutFrame);
  if (onboardingPlayback) stopOnboardingWorkflow();
  onboardingSeenVersion = ONBOARDING_VERSION;
  hideMenu();
  els.onboardingTour.classList.add("hidden");
  els.onboardingTour.classList.remove("api-step", "canvas-demo-active");
  document.body.classList.remove("onboarding-step-project");
  document.body.classList.remove("onboarding-api-step");
  if (completedApiStep) {
    setSettingsSidebarOpen(true);
    switchSettingsTab("ai");
  } else {
    setSettingsSidebarOpen(wasManual && onboardingState.settingsWasOpen);
    if (wasManual && onboardingState.settingsWasOpen) switchSettingsTab(onboardingState.settingsTab || "general");
  }
  persistPages();
  console.info("[新手引导] 已结束", { reason, version: ONBOARDING_VERSION });
}

function bindOnboarding() {
  els.onboardingBackBtn.onclick = () => showOnboardingStep(onboardingState.step - 1);
  els.onboardingNextBtn.onclick = () => onboardingState.step >= onboardingSteps().length - 1 ? finishOnboarding("complete") : showOnboardingStep(onboardingState.step + 1);
  els.onboardingSkipBtn.onclick = () => finishOnboarding(onboardingSteps()[onboardingState.step]?.api ? "api-later" : "skip");
  els.replayOnboardingBtn.onclick = () => startOnboarding({ manual: true });
  $("canvasOnboardingBtn").onclick = () => startOnboarding({ manual: true });
  els.apiKeyInput.addEventListener("input", updateOnboardingApiStatus);
  window.addEventListener("resize", scheduleOnboardingLayout);
  document.addEventListener("keydown", event => {
    if (!onboardingState.active || event.key !== "Escape") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    finishOnboarding("escape");
  }, true);
}
