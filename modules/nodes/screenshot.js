registerNodeTypes({
  "screenshot-input": {
    restore(node, defaults) { normalizeAiNodeSettings(node, defaults); },
    change: (node, role, ev) => changeScreenshotSetting(node, role, ev.target.value),
    title: "截图功能节点", height: SCREENSHOT_NODE_HEIGHT, legacyMin: SCREENSHOT_NODE_HEIGHT,
    create: () => ({ _count: 1 }),
    render: node => screenshotNodeMarkup(node),
  }
});
