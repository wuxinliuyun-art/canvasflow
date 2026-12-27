const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = require("./canvas-source.cjs");
const script = fs.readFileSync(path.join(__dirname, '../modules/region-hue.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../styles.css'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');

function hideContext() {
  const context = {
    lightboxPainting: true, lightboxEditUndoStack: [], lightboxEditRedoStack: [],
    lightboxImages: ['a'], lightboxIdx: 0, lightboxSourceNodeId: 'n1',
    els: { lightbox: { classList: { add: value => context.hidden.add(value) } }, lightboxImg: {} },
    hidden: new Set(),
    saveLightboxEditsToNode: text => { context.saved = text; },
    cancelLightboxPaint: () => { context.cancelled = true; },
    flushLightboxAnnotationDraft: () => { context.flushed = true; },
    exitLightboxAnnotation: () => { context.exited = true; },
  };
  const start = app.indexOf('function lightboxEditorHasEdits()');
  const end = app.indexOf('async function saveLightboxEditsToNode', start);
  vm.runInNewContext(app.slice(start, end), context);
  return context;
}

test('编辑过再退出：自动落图，不再走丢弃清理', () => {
  const context = hideContext();
  context.lightboxEditUndoStack.push(() => {});
  context.hideLightbox();
  assert.equal(context.saved, '未点确认，已自动保存为图片节点');
  assert.ok(!context.cancelled, '不应直接丢弃编辑会话');
  assert.ok(!context.hidden.has('hidden'), '自动保存路径里灯箱由保存流程负责关闭');
});

test('重做栈里还有内容也算编辑过；没动过笔则原样关闭', () => {
  const context = hideContext();
  context.lightboxEditUndoStack = [];
  context.lightboxEditRedoStack.push({ undoAction: () => {} });
  context.hideLightbox();
  assert.equal(context.saved, '未点确认，已自动保存为图片节点');

  const clean = hideContext();
  clean.hideLightbox();
  assert.ok(!clean.saved);
  assert.ok(clean.cancelled && clean.flushed && clean.exited);
  assert.ok(clean.hidden.has('hidden'));
  assert.equal(clean.els.lightboxImg.src, '');
});

test('确认与自动保存共用同一落图流程；保存后清空编辑痕迹防二次落图', () => {
  assert.match(app, /els\.lightboxPaintConfirm\.onclick = \(\) => saveLightboxEditsToNode\("已生成局部修改图片节点"\)/);
  assert.match(app, /els\.lightboxPaintCancel\.onclick = hideLightbox;/);
  const saveBody = app.slice(app.indexOf('async function saveLightboxEditsToNode'), app.indexOf('async function startLightboxPaint'));
  assert.match(saveBody, /lightboxEditUndoStack = \[\];/, 'hideLightbox 前必须清空撤销栈');
  assert.match(saveBody, /lightboxEditRedoStack = \[\];/);
  assert.ok(saveBody.indexOf('lightboxEditUndoStack = []') < saveBody.indexOf('hideLightbox();'), '清空必须发生在 hideLightbox 之前');
});

test('调色面板保留工具栏，切换工具前提交有效调整', () => {
  assert.ok(script.includes('button.closest("#lightboxMainTools,#lightboxPaletteTools")'));
  assert.match(script, /if \(selection.count && hasAdjustments\(\)\) await action\("save"\).onclick\(\);\s*else dialog.close\(\);\s*if \(closed && lightboxPainting\) button.click\(\);/);
  assert.ok(!script.includes('document.getElementById("editorPalette")'), '不得再隐藏调色盘');
  assert.match(script, /els\.lightbox\.append\(dialog\);/);
  assert.ok(!script.includes('getElementById("lightboxLeftTools").append(dialog)'), '面板不再挂左侧列');
  assert.match(script, /els\.lightboxPaintColor\.addEventListener\("input", \(\) => \{ field\("paint-color"\)\.value = els\.lightboxPaintColor\.value; \}/);
  assert.match(app, /els\.lightboxPaintColor\.dispatchEvent\(new Event\("input"\)\);/, '调色盘点色要派发 input 同步面板颜色');
});

test('面板右侧定位样式：绝对定位在镜像工具条左侧，移动端贴边', () => {
  const rule = css.split('\n').find(entry => entry.startsWith('.region-hue-inline {'));
  assert.ok(rule && rule.includes('position: absolute') && rule.includes('right: 112px') && rule.includes('top: 50%') && rule.includes('transform: translateY(-50%)'), '宽屏挂在画布右侧');
  const mobile = css.slice(css.indexOf('@media (max-width: 767px)'));
  assert.match(mobile, /\.region-hue-inline \{ right: 16px; top: 50%; width: 192px; max-height: calc\(100vh - 256px\); \}/);
  assert.match(html, /id="editorPalette"/);
});

test('仅有选区操作时，撤销与重做记录都不触发自动出图', () => {
  const context = hideContext();
  context.lightboxEditUndoStack.push({ selectionOnly: true });
  context.lightboxEditRedoStack.push({ undoAction: { selectionOnly: true } });
  context.hideLightbox();
  assert.ok(!context.saved && context.hidden.has('hidden'));
});

test("编辑器可单独交付 PNG，写入失败保留撤销记录", async () => {
  const ctx = {
    lightboxPainting: true, lightboxCropRect: null, lightboxSourceNodeId: "",
    lightboxEditUndoStack: [{}], lightboxEditRedoStack: [], clearLightboxCrop() {},
    renderLightboxPaintComposite() {}, toast() {}, hideLightbox() { ctx.closed = true; },
    els: { lightboxPaintCanvas: { toDataURL: type => "data:" + type } },
    lightboxSave: async () => { throw Error("write failed"); }
  };
  vm.runInNewContext(require("./canvas-fixtures.cjs").functions("saveLightboxEditsToNode"), ctx);
  await ctx.saveLightboxEditsToNode();
  assert.equal(ctx.lightboxEditUndoStack.length, 1);
  assert.ok(!ctx.closed);
  ctx.lightboxSave = image => { ctx.saved = image; };
  await ctx.saveLightboxEditsToNode();
  assert.equal(ctx.saved, "data:image/png");
  assert.ok(ctx.closed);
});
