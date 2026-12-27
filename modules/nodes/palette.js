registerNodeTypes({
  "palette": {
    title: "调色盘", height: 780, width: 340, minHeight: 200, minWidth: 220,
    render: node => paletteMarkup(node),
  }
});
