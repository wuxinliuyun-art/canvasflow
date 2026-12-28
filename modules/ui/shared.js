function stripDataUrl(value) { return String(value || "").replace(/^data:[^,]+,/, ""); }

function nextPaint() {
  return new Promise(resolve => requestAnimationFrame(() => resolve()));
}

function toast(text) {
  const el = document.createElement("div");
  el.className = "toast-msg";
  el.textContent = text;
  document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add("show"));
  window.setTimeout(() => {
    el.classList.remove("show");
    window.setTimeout(() => el.remove(), 300);
  }, 2400);
}

async function decodeHtmlImage(src) {
  const image = new Image();
  image.src = src;
  await image.decode();
  return image;
}

function loadHtmlImage(src, failure = "图片解码失败") {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(failure));
    image.src = src;
  });
}

function groupedModelOptions(models, selected) {
  const groups = new Map();
  for (const model of models) {
    const site = model.apiType === "custom" ? "custom:" + model.siteId : model.apiType;
    if (!groups.has(site)) groups.set(site, []);
    groups.get(site).push(model);
  }
  return Array.from(groups, ([site, entries]) => {
    const title = site === "agtoken" ? "AGToken" : site === "apimart" ? "APIMart"
      : chatCustomSiteById(entries[0].siteId)?.name || "自定义站点";
    const options = entries.map(m => `<option value="${escapeHtml(m.id)}" ${m.id === selected ? "selected" : ""}>${escapeHtml(m.label)}</option>`).join("");
    return `<optgroup label="${escapeHtml(title)}">${options}</optgroup>`;
  }).join("<hr>");
}

function selectOptions(options, selected) {
  return options.map(([value, label]) => `<option value="${value}" ${value === selected ? "selected" : ""}>${label}</option>`).join("");
}

function dataUrlToBytes(dataUrl) {
  const body = String(dataUrl).split(",")[1] || "";
  const bin = atob(body);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function bytesToDataUrl(bytes, mime = "image/png") {
  let bin = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
  return `data:${mime};base64,${btoa(bin)}`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]));
}

function chooseNodeImages(multiple, onSelect) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/jpeg,image/png,image/gif,image/webp";
  input.multiple = multiple;
  input.onchange = () => { if (input.files?.length) return onSelect(Array.from(input.files)); };
  input.click();
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function isSupportedImageFile(file) {
  return !!file && (/^image\/(?:jpeg|png|webp|gif)$/i.test(String(file.type || "")) || /\.(png|jpe?g|webp|gif)$/i.test(file.name || ""));
}

function parentFolderPath(folderPath) {
  const normalized = String(folderPath || "").trim().replace(/[\\/]+$/, "");
  const parent = normalized.replace(/[\\/][^\\/]+$/, "");
  return parent && parent !== normalized ? parent : normalized;
}

async function fileToThumbnailDataUrl(file, maxSize = 420) {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { alpha: true });
    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise((resolve, reject) => canvas.toBlob(
      value => value ? resolve(value) : reject(new Error("缩略图编码失败")),
      "image/webp",
      .76,
    ));
    return fileToDataUrl(blob);
  } finally {
    bitmap.close();
  }
}

async function dataUrlToThumbnailDataUrl(dataUrl, maxSize = 420) {
  const response = await fetch(dataUrl);
  if (!response.ok) throw new Error(`缩略图读取失败：HTTP ${response.status}`);
  return fileToThumbnailDataUrl(await response.blob(), maxSize);
}
