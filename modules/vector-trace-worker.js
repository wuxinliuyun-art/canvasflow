/* Dedicated worker: both tracing and local curve fitting stay off the UI thread. */
importScripts("./vector-trace-core.js?v=20261202-vector11");
let engine;
self.onmessage = async ({ data: message }) => {
  try {
    const core = self.CanvasFlowVectorCore;
    if (message.type === "edit") {
      const document = core.applyEdits(message.document, message.edits);
      document.layerGroups = core.groupLayerObjects(document);
      self.postMessage({ id: message.id, document, svg: core.serialize(document) });
      return;
    }
    engine ||= import("../assets/vendor/vtracer/vtracer-wasm.js").then(async m => { await m.initVTracerWasm(); return m; });
    const wasm = await engine;
    if (message.encoded) {
      const bitmap = await createImageBitmap(new Blob([message.encoded], { type: message.mime }));
      const scale = message.fast ? Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height)) : 1;
      message.width = Math.max(1, Math.round(bitmap.width * scale));
      message.height = Math.max(1, Math.round(bitmap.height * scale));
      if (message.width * message.height > 16777216) { bitmap.close(); throw new Error("图片超过 1600 万像素，请先缩小图片或关闭高清放大。"); }
      const canvas = new OffscreenCanvas(message.width, message.height);
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(bitmap, 0, 0, message.width, message.height); bitmap.close();
      message.pixels = context.getImageData(0, 0, message.width, message.height).data.buffer;
    }
    const opts = core.options({ ...message.values, inputScale: message.width / (message.originalWidth || message.width) });
    const pixels = core.preprocess(new Uint8Array(message.pixels), message.width, message.height, opts);
    const svg = wasm.vectorize_rgba(pixels, message.width, message.height, core.wasmOptions(opts));
    const base = core.buildDocument(svg, message.width, message.height, message.values, pixels);
    base.outputWidth = message.originalWidth || message.width;
    base.outputHeight = message.originalHeight || message.height;
    base.fillHiddenRegions = message.values.fillHiddenRegions !== false;
    const document = core.applyEdits(base, message.values.vectorEdits || []);
    document.layerGroups = core.groupLayerObjects(document);
    self.postMessage({ id: message.id, base, document, svg: core.serialize(document) });
  } catch (error) { self.postMessage({ id: message.id, error: error.message || String(error) }); }
};
