'use strict';
/*
 * 模型目录（与 CanvasFlow model-catalog.js 对齐，2026-11-02 版）。
 * UMD：前端挂 window.PORTFOLIO_MODEL_CATALOG，Node（mcp/canvasflow-mcp.js）走 module.exports。
 * 与 CanvasFlow 的差异：ratio 档去掉了 "auto"——作品集每页需要固定画面比例。
 */
(function (root, factory) {
  const CATALOG = factory();
  if (typeof module === 'object' && module.exports) module.exports = CATALOG;
  else root.PORTFOLIO_MODEL_CATALOG = CATALOG;
})(typeof self !== 'undefined' ? self : this, function () {
  const RATIOS_FULL = ['1:1', '3:2', '2:3', '4:3', '3:4', '5:4', '4:5', '16:9', '9:16', '2:1', '1:2', '3:1', '1:3', '21:9', '9:21'];
  const RATIOS_EXT = ['1:1', '3:2', '2:3', '4:3', '3:4', '5:4', '4:5', '16:9', '9:16', '21:9'];
  const NANO_RATIOS = ['1:1', '2:3', '3:2', '4:3', '3:4', '16:9', '9:16'];
  return {
    apimart: [
      { id: 'gpt-image-2', label: 'GPT Image 2', qualities: ['auto', 'low', 'medium', 'high'], resolutions: ['1k', '2k', '4k'], ratios: RATIOS_FULL },
      { id: 'gpt-image-2.5-flare', label: 'GPT Image 2.5 Flare（快速）', qualities: [], resolutions: ['1k', '2k', '4k'], ratios: RATIOS_EXT },
      { id: 'gpt-image-2.5-sunburst', label: 'GPT Image 2.5 Sunburst（质量）', qualities: [], resolutions: ['1k', '2k', '4k'], ratios: RATIOS_EXT },
      { id: 'gemini-3.1-flash-image-preview', label: 'Gemini 3.1 Flash', qualities: [], resolutions: ['1k', '2k', '4k'], ratios: RATIOS_FULL },
      { id: 'gemini-3-pro-image-preview', label: 'Nano Banana Pro', qualities: [], resolutions: ['1k', '2k', '4k'], ratios: RATIOS_EXT },
      { id: 'gemini-3-pro-image-preview-official', label: 'Nano Banana Pro（官方）', qualities: [], resolutions: ['1k', '2k', '4k'], ratios: RATIOS_EXT }
    ],
    agtoken: [
      { id: 'gpt-image-2.5', label: 'GPT Image 2.5', qualities: ['low', 'medium', 'high'], resolutions: ['1k', '2k', '4k'], ratios: RATIOS_FULL },
      { id: 'gpt-image-2.5-flare', label: 'GPT Image 2.5 Flare（快速）', qualities: ['low', 'medium', 'high', 'xhigh', 'max'], resolutions: ['1k', '2k', '4k'], ratios: RATIOS_EXT },
      { id: 'gpt-image-2.5-sunburst', label: 'GPT Image 2.5 Sunburst（质量）', qualities: ['low', 'medium', 'high', 'xhigh', 'max'], resolutions: ['1k', '2k', '4k'], ratios: RATIOS_EXT },
      { id: 'gpt-image-2', label: 'GPT Image 2', qualities: ['low', 'medium', 'high'], resolutions: ['1k', '2k', '4k'], ratios: RATIOS_FULL },
      { id: 'nano-banana-2', label: 'Nano Banana 2', qualities: [], resolutions: ['1k', '2k', '4k'], ratios: NANO_RATIOS },
      { id: 'nano-banana-pro', label: 'Nano Banana Pro', qualities: [], resolutions: ['1k', '2k', '4k'], ratios: NANO_RATIOS }
    ]
  };
});
