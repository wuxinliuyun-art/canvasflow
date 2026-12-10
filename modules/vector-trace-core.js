/* Shared by the tracing worker and node tests. No DOM or application state. */
(function (root) {
  "use strict";
  const PRESETS = Object.freeze({
    logo: { label: "标志 / 几何", colors: 6, speckle: 2, merge: 24, geometry: true },
    illustration: { label: "扁平插画", colors: 12, speckle: 3, merge: 16 },
    silhouette: { label: "黑白剪影", colors: 2, speckle: 3, merge: 0, binary: true },
    lineart: { label: "线稿轮廓", colors: 2, speckle: 3, merge: 0, binary: true, line: true },
    poster: { label: "海报化", colors: 8, speckle: 6, merge: 32, poster: true },
    detailed: { label: "高保真彩色", colors: 48, speckle: 1, merge: 4 },
  });
  const num = (v, fallback, min, max) => Number.isFinite(Number(v)) ? Math.max(min, Math.min(max, Number(v))) : fallback;
  function options(values = {}) {
    const presetKey = PRESETS[values.tracePreset] ? values.tracePreset : Object.keys(PRESETS).find(key => PRESETS[key].label === values.tracePreset) || "illustration";
    const preset = PRESETS[presetKey];
    return {
      tracePreset: presetKey,
      colors: Math.round(num(values.maxColors, preset.colors, 2, 64)),
      speckle: Math.round(num(values.filterSpeckle, preset.speckle, 0, 32)),
      merge: num(values.layerDifference, preset.merge, 0, 128),
      smooth: values.fitOutline === true,
      strength: num(values.smoothStrength, 50, 1, 100),
      tolerance: num(values.fitTolerance, 1.5, 0.2, 8),
      corners: values.preserveCorners !== false,
      geometry: values.geometryFit !== false && !!preset.geometry,
      threshold: num(values.bwThreshold, 160, 0, 255),
      texture: Math.round(num(values.textureSuppression, 1, 0, 4)),
      inputScale: num(values.inputScale, 1, .1, 16),
      invert: values.invert === true,
      background: values.ignoreBackground === true,
      preset,
    };
  }
  function preprocess(data, width, height, opts) {
    const out = new Uint8Array(data);
    let gray;
    if (opts.preset.binary) {
      gray = new Float32Array(width * height);
      for (let i = 0; i < gray.length; i++) gray[i] = data[i * 4] * .2126 + data[i * 4 + 1] * .7152 + data[i * 4 + 2] * .0722;
      if (opts.texture) {
        const scratch = new Float32Array(gray.length), stride = Math.max(1, Math.round(opts.inputScale));
        for (let pass = 0; pass < opts.texture; pass++) {
          for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
            const index = y * width + x;
            scratch[index] = (gray[y * width + Math.max(0, x - stride)] + 2 * gray[index] + gray[y * width + Math.min(width - 1, x + stride)]) / 4;
          }
          for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
            const index = y * width + x;
            gray[index] = (scratch[Math.max(0, y - stride) * width + x] + 2 * scratch[index] + scratch[Math.min(height - 1, y + stride) * width + x]) / 4;
          }
        }
      }
    }
    let integral;
    if (opts.preset.line) {
      integral = new Float64Array((width + 1) * (height + 1));
      for (let y = 0; y < height; y++) {
        let row = 0;
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          row += gray[y * width + x];
          integral[(y + 1) * (width + 1) + x + 1] = integral[y * (width + 1) + x + 1] + row;
        }
      }
    }
    // Black/white is a real pixel operation, not an unsupported WASM colormode.
    for (let i = 0; i < out.length; i += 4) {
      if (opts.preset.binary) {
        const luma = gray[i / 4];
        let threshold = opts.threshold;
        if (integral) {
          const index = i / 4, x = index % width, y = Math.floor(index / width), radius = Math.max(2, Math.round(12 * opts.inputScale));
          const left = Math.max(0, x - radius), top = Math.max(0, y - radius), right = Math.min(width, x + radius + 1), bottom = Math.min(height, y + radius + 1), stride = width + 1;
          const mean = (integral[bottom * stride + right] - integral[top * stride + right] - integral[bottom * stride + left] + integral[top * stride + left]) / ((right - left) * (bottom - top));
          threshold = Math.min(opts.threshold, mean - (255 - opts.threshold) * .15);
        }
        const value = (luma >= threshold) !== opts.invert ? 255 : 0;
        out[i] = out[i + 1] = out[i + 2] = value;
      } else if (opts.preset.poster) {
        const levels = Math.max(2, Math.round(Math.cbrt(opts.colors) * 2));
        for (let c = 0; c < 3; c++) out[i + c] = Math.round(data[i + c] / 255 * (levels - 1)) * 255 / (levels - 1);
      }
    }
    return out;
  }
  function wasmOptions(opts) {
    return { preset: "poster", mode: "spline", hierarchical: "cutout",
      // The WASM palette reducer can average black into gray at maxColors=2
      // on detailed binary images. Reserve a third internal slot; input still
      // contains exactly black/white and the SVG retains those exact colors.
      maxColors: opts.preset.binary ? 3 : opts.colors, filterSpeckle: opts.speckle,
      layerDifference: opts.merge, simplify: 0, optimize: 1 };
  }
  function localSmoothingSettings(value, document = {}, redraw = false) {
    const strength = num(value, 50, 0, 100);
    const logicalTolerance = strength === 0 ? 0 : redraw ? .5 + 31.5 * (strength / 100) ** 1.5 : .25 + 11.75 * (strength / 100) ** 2;
    const scale = document.outputWidth ? document.width / document.outputWidth : 1;
    return { strength, tolerance: logicalTolerance * scale, logicalTolerance };
  }
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const mix = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const fmt = x => String(Math.round(x * 1000) / 1000);
  const xy = p => `${fmt(p.x)},${fmt(p.y)}`;
  function cubic(p, a, b, q, t) {
    const u = 1 - t;
    return { x: u ** 3 * p.x + 3 * u * u * t * a.x + 3 * u * t * t * b.x + t ** 3 * q.x,
      y: u ** 3 * p.y + 3 * u * u * t * a.y + 3 * u * t * t * b.y + t ** 3 * q.y };
  }
  // VTracer emits M/L/C/Z (including relative coordinates). Reject unexpected
  // commands instead of silently corrupting a path from a future engine.
  function parsePath(d) {
    const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:e[-+]?\d+)?/gi) || [];
    let i = 0, command = "", at = { x: 0, y: 0 }, start, contour;
    const contours = [];
    while (i < tokens.length) {
      if (/^[a-z]$/i.test(tokens[i])) command = tokens[i++];
      const upper = command.toUpperCase(), relative = command !== upper;
      if (upper === "Z") {
        if (contour && distance(at, start) > .0001) contour.segments.push({ p: at, q: start });
        if (contour) contour.closed = true;
        at = start; command = ""; continue;
      }
      if (!["M", "L", "C"].includes(upper)) throw new Error(`不支持的矢量命令：${command}`);
      const count = upper === "C" ? 6 : 2;
      if (i + count > tokens.length || tokens.slice(i, i + count).some(t => /^[a-z]$/i.test(t))) throw new Error("矢量路径数据不完整");
      const n = tokens.slice(i, i += count).map(Number);
      const point = k => ({ x: n[k] + (relative ? at.x : 0), y: n[k + 1] + (relative ? at.y : 0) });
      if (upper === "M") {
        at = point(0); start = at; contour = { start, segments: [], closed: false }; contours.push(contour);
        command = relative ? "l" : "L";
      } else {
        if (!contour) throw new Error("矢量路径缺少起点");
        const q = point(upper === "C" ? 4 : 0);
        contour.segments.push(upper === "C" ? { p: at, a: point(0), b: point(2), q } : { p: at, q }); at = q;
      }
    }
    return contours;
  }
  function samples(contour, spacing = 2) {
    const out = [];
    for (const s of contour.segments) {
      const length = s.a ? distance(s.p, s.a) + distance(s.a, s.b) + distance(s.b, s.q) : distance(s.p, s.q);
      const steps = Math.max(1, Math.min(256, Math.ceil(length / spacing)));
      for (let j = 0; j < steps; j++) out.push(s.a ? cubic(s.p, s.a, s.b, s.q, j / steps) : mix(s.p, s.q, j / steps));
    }
    return out;
  }
  function area(points) {
    return points.reduce((sum, p, i) => { const q = points[(i + 1) % points.length]; return sum + p.x * q.y - q.x * p.y; }, 0) / 2;
  }
  function bounds(points) {
    let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity;
    for (const p of points) { x = Math.min(x, p.x); y = Math.min(y, p.y); right = Math.max(right, p.x); bottom = Math.max(bottom, p.y); }
    return { x, y, width: right - x, height: bottom - y };
  }
  function contourD(contour) {
    return `M${xy(contour.start)}` + contour.segments.map(s => s.a ? `C${xy(s.a)} ${xy(s.b)} ${xy(s.q)}` : `L${xy(s.q)}`).join("") + (contour.closed ? "Z" : "");
  }
  function lineDistance(p, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    return distance(p, { x: a.x + t * dx, y: a.y + t * dy });
  }
  function simplify(points, tolerance) {
    if (points.length <= 2) return points;
    // Iterative RDP avoids deep recursion on noisy high-resolution contours.
    const keep = new Set([0, points.length - 1]), stack = [[0, points.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop(); let max = tolerance, index = -1;
      for (let i = a + 1; i < b; i++) { const d = lineDistance(points[i], points[a], points[b]); if (d > max) { max = d; index = i; } }
      if (index >= 0) { keep.add(index); stack.push([a, index], [index, b]); }
    }
    return [...keep].sort((a, b) => a - b).map(i => points[i]);
  }
  function isCorner(points, index) {
    const n = points.length, p = points[index], a = points[(index - 2 + n) % n], b = points[(index + 2) % n];
    const ax = p.x - a.x, ay = p.y - a.y, bx = b.x - p.x, by = b.y - p.y;
    return (ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by) || 1) < .55;
  }
  function ellipseD(points, tolerance) {
    if (points.length < 16) return null;
    const box = bounds(points), rx = box.width / 2, ry = box.height / 2;
    if (rx < 3 || ry < 3) return null;
    const cx = box.x + rx, cy = box.y + ry;
    // Bound maximum radial error; a square or partial arc must not become a circle.
    const bins = new Set(); let max = 0;
    for (const p of points) {
      const nx = (p.x - cx) / rx, ny = (p.y - cy) / ry;
      max = Math.max(max, Math.abs(Math.hypot(nx, ny) - 1) * Math.max(rx, ry));
      bins.add(Math.floor((Math.atan2(ny, nx) + Math.PI) / (Math.PI * 2) * 16) % 16);
    }
    if (max > tolerance || bins.size < 15) return null;
    const k = .5522847498307936;
    return `M${fmt(cx + rx)},${fmt(cy)}C${fmt(cx + rx)},${fmt(cy + ry * k)} ${fmt(cx + rx * k)},${fmt(cy + ry)} ${fmt(cx)},${fmt(cy + ry)}C${fmt(cx - rx * k)},${fmt(cy + ry)} ${fmt(cx - rx)},${fmt(cy + ry * k)} ${fmt(cx - rx)},${fmt(cy)}C${fmt(cx - rx)},${fmt(cy - ry * k)} ${fmt(cx - rx * k)},${fmt(cy - ry)} ${fmt(cx)},${fmt(cy - ry)}C${fmt(cx + rx * k)},${fmt(cy - ry)} ${fmt(cx + rx)},${fmt(cy - ry * k)} ${fmt(cx + rx)},${fmt(cy)}Z`;
  }
  function circularArc(points, tolerance) {
    if (points.length < 5) return null;
    const mean = points.reduce((a, p) => ({ x: a.x + p.x / points.length, y: a.y + p.y / points.length }), { x: 0, y: 0 });
    let xx = 0, yy = 0, xySum = 0, xr = 0, yr = 0;
    for (const p of points) { const x = p.x - mean.x, y = p.y - mean.y, r2 = x * x + y * y; xx += x * x; yy += y * y; xySum += x * y; xr += x * r2; yr += y * r2; }
    const determinant = xx * yy - xySum * xySum;
    if (determinant < 1e-8) return null;
    const cx = mean.x + (xr * yy - yr * xySum) / (2 * determinant), cy = mean.y + (yr * xx - xr * xySum) / (2 * determinant);
    const radius = points.reduce((a, p) => a + Math.hypot(p.x - cx, p.y - cy) / points.length, 0);
    if (!Number.isFinite(radius) || radius < 2 || points.some(p => Math.abs(Math.hypot(p.x - cx, p.y - cy) - radius) > tolerance * .65)) return null;
    const angles = points.map(p => Math.atan2(p.y - cy, p.x - cx));
    let sweep = 0;
    const increments = [];
    for (let i = 1; i < angles.length; i++) { let delta = angles[i] - angles[i - 1]; while (delta > Math.PI) delta -= Math.PI * 2; while (delta < -Math.PI) delta += Math.PI * 2; increments.push(delta); sweep += delta; }
    if (Math.abs(sweep) < .3 || Math.abs(sweep) > Math.PI * 1.95 || increments.some(delta => delta * Math.sign(sweep) < -.04)) return null;
    const pieces = Math.ceil(Math.abs(sweep) / (Math.PI / 2)); let d = "";
    for (let i = 0; i < pieces; i++) {
      const start = angles[0] + sweep * i / pieces, end = angles[0] + sweep * (i + 1) / pieces, k = 4 / 3 * Math.tan((end - start) / 4);
      const p = i === 0 ? points[0] : { x: cx + radius * Math.cos(start), y: cy + radius * Math.sin(start) };
      const q = i === pieces - 1 ? points[points.length - 1] : { x: cx + radius * Math.cos(end), y: cy + radius * Math.sin(end) };
      const a = { x: p.x - radius * Math.sin(start) * k, y: p.y + radius * Math.cos(start) * k };
      const b = { x: q.x + radius * Math.sin(end) * k, y: q.y - radius * Math.cos(end) * k };
      d += `C${xy(a)} ${xy(b)} ${xy(q)}`;
    }
    return d;
  }
  const vector = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
  const dot = (a, b) => a.x * b.x + a.y * b.y;
  function unit(v) { const length = Math.hypot(v.x, v.y) || 1; return { x: v.x / length, y: v.y / length }; }
  function fitCubicRun(points, error, left, right, depth = 0) {
    const first = points[0], last = points[points.length - 1];
    if (points.length === 2 || depth > 24) {
      const length = distance(first, last) / 3;
      return [{ p: first, a: { x: first.x + left.x * length, y: first.y + left.y * length }, b: { x: last.x + right.x * length, y: last.y + right.y * length }, q: last }];
    }
    let parameters = [0];
    for (let i = 1; i < points.length; i++) parameters.push(parameters[i - 1] + distance(points[i], points[i - 1]));
    const total = parameters[parameters.length - 1] || 1;
    parameters = parameters.map(value => value / total);
    function generate() {
      let c00 = 0, c01 = 0, c11 = 0, x0 = 0, x1 = 0;
      for (let i = 0; i < points.length; i++) {
        const t = parameters[i], u = 1 - t, b0 = u ** 3, b1 = 3 * u * u * t, b2 = 3 * u * t * t, b3 = t ** 3;
        const a = { x: left.x * b1, y: left.y * b1 }, b = { x: right.x * b2, y: right.y * b2 };
        const residual = { x: points[i].x - first.x * (b0 + b1) - last.x * (b2 + b3), y: points[i].y - first.y * (b0 + b1) - last.y * (b2 + b3) };
        c00 += dot(a, a); c01 += dot(a, b); c11 += dot(b, b); x0 += dot(a, residual); x1 += dot(b, residual);
      }
      const determinant = c00 * c11 - c01 * c01, chord = distance(first, last);
      let alpha = determinant > 1e-12 ? (x0 * c11 - x1 * c01) / determinant : 0;
      let beta = determinant > 1e-12 ? (c00 * x1 - c01 * x0) / determinant : 0;
      if (alpha < chord * 1e-5 || beta < chord * 1e-5 || alpha > total * 2 || beta > total * 2) alpha = beta = chord / 3;
      return { p: first, a: { x: first.x + left.x * alpha, y: first.y + left.y * alpha }, b: { x: last.x + right.x * beta, y: last.y + right.y * beta }, q: last };
    }
    let split = Math.floor(points.length / 2), curve;
    for (let attempt = 0; attempt < 5; attempt++) {
      curve = generate(); let maximum = 0;
      for (let i = 1; i < points.length - 1; i++) {
        const delta = vector(cubic(curve.p, curve.a, curve.b, curve.q, parameters[i]), points[i]), value = dot(delta, delta);
        if (value > maximum) { maximum = value; split = i; }
      }
      if (maximum <= error * error) return [curve];
      if (maximum > error * error * 16 || attempt === 4) break;
      const updated = parameters.map((t, i) => {
        if (i === 0 || i === points.length - 1) return t;
        const u = 1 - t, q = cubic(curve.p, curve.a, curve.b, curve.q, t), residual = vector(q, points[i]);
        const derivative = { x: 3 * ((curve.a.x - curve.p.x) * u * u + 2 * (curve.b.x - curve.a.x) * u * t + (curve.q.x - curve.b.x) * t * t), y: 3 * ((curve.a.y - curve.p.y) * u * u + 2 * (curve.b.y - curve.a.y) * u * t + (curve.q.y - curve.b.y) * t * t) };
        const second = { x: 6 * ((curve.b.x - 2 * curve.a.x + curve.p.x) * u + (curve.q.x - 2 * curve.b.x + curve.a.x) * t), y: 6 * ((curve.b.y - 2 * curve.a.y + curve.p.y) * u + (curve.q.y - 2 * curve.b.y + curve.a.y) * t) };
        const denominator = dot(derivative, derivative) + dot(residual, second);
        return Math.max(0, Math.min(1, denominator ? t - dot(residual, derivative) / denominator : t));
      });
      if (updated.some((value, i) => i && value <= updated[i - 1])) break;
      parameters = updated;
    }
    const tangent = unit(vector(points[split + 1], points[split - 1]));
    return [...fitCubicRun(points.slice(0, split + 1), error, left, { x: -tangent.x, y: -tangent.y }, depth + 1), ...fitCubicRun(points.slice(split), error, tangent, right, depth + 1)];
  }
  function fitBezierOutline(input, opts, closed, tangents) {
    const original = closed ? [...input, input[0]] : input;
    let points = simplify(original, Math.max(.1, opts.tolerance * .15));
    points = points.filter((p, i) => !i || distance(p, points[i - 1]) > 1e-6);
    if (closed && distance(points[0], points[points.length - 1]) < 1e-6) points.pop();
    if (points.length < (closed ? 3 : 2)) return fitPolyline(input, { ...opts, geometry: false }, closed);
    const n = points.length, cornerIndices = [];
    if (opts.corners) for (let i = 0; i < n; i++) {
      if (!closed && (i === 0 || i === n - 1)) continue;
      const before = unit(vector(points[i], points[(i + n - 1) % n])), after = unit(vector(points[(i + 1) % n], points[i]));
      if (dot(before, after) < .6) cornerIndices.push(i);
    }
    if (closed && cornerIndices.length) {
      const offset = cornerIndices[0]; points = [...points.slice(offset), ...points.slice(0, offset)];
      for (let i = 0; i < cornerIndices.length; i++) cornerIndices[i] = (cornerIndices[i] - offset + n) % n;
      cornerIndices.sort((a, b) => a - b);
    }
    const source = closed ? [...points, points[0]] : points;
    const breaks = closed ? [...new Set([0, ...(cornerIndices.length ? cornerIndices : [Math.floor(n / 2)]), n])].sort((a, b) => a - b) : [0, ...cornerIndices, n - 1];
    const error = Math.max(.1, opts.tolerance * .45), segments = [];
    for (let i = 1; i < breaks.length; i++) {
      const start = breaks[i - 1], end = breaks[i], run = source.slice(start, end + 1);
      if (run.length < 2) continue;
      const left = !closed && start === 0 && tangents?.left ? tangents.left : cornerIndices.includes(start) || (!closed && start === 0) ? unit(vector(run[1], run[0])) : unit(vector(source[(start + 1) % n], source[(start + n - 1) % n]));
      const right = !closed && end === n - 1 && tangents?.right ? tangents.right : cornerIndices.includes(end % n) || (!closed && end === n - 1) ? unit(vector(run[run.length - 2], run[run.length - 1])) : unit(vector(source[(end + n - 1) % n], source[(end + 1) % n]));
      if (opts.corners && run.length === 2) segments.push({ p: run[0], q: run[1] });
      else segments.push(...fitCubicRun(run, error, left, right));
    }
    return contourD({ start: source[0], segments, closed });
  }
  function smoothContour(contour, opts, region) {
    if (!contour.segments.length) return contourD(contour);
    const spacing = opts.local ? Math.max(.5, Math.min(2, opts.tolerance * .25)) : Math.max(.5, opts.tolerance * .7);
    let points = samples(contour, spacing);
    if (points.length < 5 || points.length > 50000) return contourD(contour);
    if (opts.geometry && !region && !opts.lockedSegments?.size && !(opts.corners && points.some((_, i) => isCorner(points, i)))) { const ellipse = ellipseD(points, opts.tolerance); if (ellipse) return ellipse; }
    const inside = p => !region || (p.x >= region.x && p.y >= region.y && p.x <= region.x + region.width && p.y <= region.y + region.height);
    const smoothPoints = (input, closed = contour.closed) => {
      let out = input.map(p => ({ ...p }));
      const locked = input.map((_, i) => opts.corners && isCorner(input, i));
      const radius = opts.local ? Math.max(1, Math.min(8, Math.round(opts.tolerance * .7))) : 1;
      for (let pass = 0; pass < Math.ceil(opts.strength / 12); pass++) {
        out = out.map((p, i) => {
          if (locked[i] || !inside(input[i]) || (!closed && (i === 0 || i === input.length - 1))) return p;
          const before = closed ? (i + out.length - radius % out.length) % out.length : Math.max(0, i - radius);
          const after = closed ? (i + radius) % out.length : Math.min(out.length - 1, i + radius);
          const a = out[before], b = out[after];
          const next = mix(p, mix(a, b, .5), .45), original = input[i];
          const d = distance(next, original);
          return d > opts.tolerance * .5 ? mix(original, next, opts.tolerance * .5 / d) : next;
        });
        if (opts.local) {
          // A compensating pass prevents high strength from merely shrinking
          // curved objects while still suppressing short contour oscillations.
          out = out.map((p, i) => {
            if (locked[i] || !inside(input[i]) || (!closed && (i === 0 || i === input.length - 1))) return p;
            const before = closed ? (i + out.length - radius % out.length) % out.length : Math.max(0, i - radius);
            const after = closed ? (i + radius) % out.length : Math.min(out.length - 1, i + radius);
            const next = mix(p, mix(out[before], out[after], .5), -.47), original = input[i], d = distance(next, original);
            return d > opts.tolerance * .5 ? mix(original, next, opts.tolerance * .5 / d) : next;
          });
        }
      }
      return out;
    };
    if (region || opts.lockedSegments?.size) {
      // Subdivide crossing Béziers exactly; neighboring untouched curves keep
      // their original geometry. Fit contiguous selected runs, not each tiny
      // segment independently (which would leave a jagged polyline jagged).
      const pieces = [];
      const split = (s, depth = 0) => {
        const probe = s.a ? [s.p, s.a, s.b, s.q] : [s.p, s.q];
        const box = bounds(probe);
        if (probe.every(inside)) { pieces.push({ s, selected: true }); return; }
        if (depth >= 10 || box.x > region.x + region.width || box.y > region.y + region.height || box.x + box.width < region.x || box.y + box.height < region.y) { pieces.push({ s, selected: false }); return; }
        if (s.a) {
          const pa = mix(s.p, s.a, .5), ab = mix(s.a, s.b, .5), bq = mix(s.b, s.q, .5), left = mix(pa, ab, .5), right = mix(ab, bq, .5), mid = mix(left, right, .5);
          split({ p: s.p, a: pa, b: left, q: mid }, depth + 1); split({ p: mid, a: right, b: bq, q: s.q }, depth + 1);
        } else { const mid = mix(s.p, s.q, .5); split({ p: s.p, q: mid }, depth + 1); split({ p: mid, q: s.q }, depth + 1); }
      };
      for (let index = 0; index < contour.segments.length; index++) {
        const s = contour.segments[index];
        if (opts.lockedSegments?.has(index)) pieces.push({ s, selected: false });
        else split(s);
      }
      let d = `M${xy(contour.start)}`;
      for (let index = 0; index < pieces.length; index++) {
        const { s, selected } = pieces[index];
        if (!selected) { d += s.a ? `C${xy(s.a)} ${xy(s.b)} ${xy(s.q)}` : `L${xy(s.q)}`; continue; }
        const segments = [s];
        while (pieces[index + 1]?.selected) segments.push(pieces[++index].s);
        const last = segments[segments.length - 1];
        const run = [...samples({ segments }, spacing), last.q];
        if (run.length < 4) { for (const part of segments) d += part.a ? `C${xy(part.a)} ${xy(part.b)} ${xy(part.q)}` : `L${xy(part.q)}`; continue; }
        const changed = opts.redraw ? run : smoothPoints(run, false);
        const tangents = { left: unit(vector(s.a || s.q, s.p)), right: unit(vector(last.b || last.p, last.q)) };
        const fitted = parsePath(opts.redraw ? fitBezierOutline(changed, opts, false, tangents) : fitPolyline(changed, opts, false))[0];
        // Preserve boundary tangent directions so the selection does not create
        // a kink at its join with the unchanged source contour.
        const firstFit = fitted.segments[0], lastFit = fitted.segments[fitted.segments.length - 1];
        if (!opts.redraw && firstFit?.a) {
          const tangent = s.a || s.q, length = distance(s.p, tangent);
          firstFit.a = mix(s.p, tangent, Math.min(1, distance(firstFit.p, firstFit.q) / 3 / (length || 1)));
        }
        if (!opts.redraw && lastFit?.b) {
          const tangent = last.b || last.p, length = distance(last.q, tangent);
          lastFit.b = mix(last.q, tangent, Math.min(1, distance(lastFit.p, lastFit.q) / 3 / (length || 1)));
        }
        for (const part of fitted.segments) for (const key of ["a", "b"]) if (region && part[key]) {
          part[key].x = Math.max(region.x, Math.min(region.x + region.width, part[key].x));
          part[key].y = Math.max(region.y, Math.min(region.y + region.height, part[key].y));
        }
        d += contourD(fitted).replace(/^M[-\d.,]+/, "");
      }
      return d + (contour.closed ? "Z" : "");
    }
    if (!opts.redraw) points = smoothPoints(points);
    return opts.redraw ? fitBezierOutline(points, opts, contour.closed) : fitPolyline(points, opts, contour.closed);
  }
  function fitPolyline(input, opts, closed) {
    if (!closed && opts.geometry) {
      const arc = circularArc(input, opts.tolerance);
      if (arc) return `M${xy(input[0])}${arc}`;
    }
    const source = closed ? [...input, input[0]] : input;
    let points = simplify(source, Math.max(.04, opts.tolerance * .2));
    if (closed) points = points.slice(0, -1);
    if (points.length < 3) return `M${xy(source[0])}` + source.slice(1).map(p => `L${xy(p)}`).join("") + (closed ? "Z" : "");
    const corner = i => {
      if (!closed && (i === 0 || i === points.length - 1)) return true;
      const n = points.length, a = points[(i - 1 + n) % n], p = points[i], b = points[(i + 1) % n];
      return opts.corners && ((p.x - a.x) * (b.x - p.x) + (p.y - a.y) * (b.y - p.y)) / (distance(a, p) * distance(p, b) || 1) < .6;
    };
    const n = points.length;
    if (closed && opts.geometry) {
      const firstCorner = points.findIndex((_, i) => corner(i));
      if (firstCorner > 0) points = [...points.slice(firstCorner), ...points.slice(0, firstCorner)];
    }
    let d = `M${xy(points[0])}`;
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      if (opts.geometry && corner(i)) {
        let end = i + 1;
        while (end < (closed ? n : n - 1) && !corner(end % n)) end++;
        const run = Array.from({ length: end - i + 1 }, (_, j) => points[(i + j) % n]);
        const arc = circularArc(run, opts.tolerance);
        if (arc) { d += arc; i = end - 1; continue; }
      }
      const p = points[i], q = points[(i + 1) % n], before = points[(i - 1 + n) % n], after = points[(i + 2) % n];
      if (corner(i) && corner((i + 1) % n)) { d += `L${xy(q)}`; continue; }
      const scale = .16;
      let a = corner(i) ? mix(p, q, 1 / 3) : { x: p.x + (q.x - before.x) * scale, y: p.y + (q.y - before.y) * scale };
      let b = corner((i + 1) % n) ? mix(p, q, 2 / 3) : { x: q.x - (after.x - p.x) * scale, y: q.y - (after.y - p.y) * scale };
      // Clamp overshoot against the simplified segment, including concave corners.
      for (let attempt = 0; attempt < 8; attempt++) {
        if ([.2, .4, .6, .8].every(t => lineDistance(cubic(p, a, b, q, t), p, q) <= opts.tolerance * .2)) break;
        a = mix(a, mix(p, q, 1 / 3), .5); b = mix(b, mix(p, q, 2 / 3), .5);
      }
      d += `C${xy(a)} ${xy(b)} ${xy(q)}`;
    }
    return d + (closed ? "Z" : "");
  }
  function decodeAttr(s, name) { return (s.match(new RegExp(`\\b${name}="([^"]*)"`)) || [])[1]; }
  function hash(text) { let h = 2166136261; for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619); return (h >>> 0).toString(36); }
  function boundaryProtection(shapes, width, height) {
    if (shapes.length < 2) return () => new Set();
    const spacing = Math.max(1, Math.max(width, height) / 2048), cell = spacing, grid = new Map();
    for (const shape of shapes) {
      for (const contour of parsePath(shape.d)) for (const p of samples(contour, spacing)) {
        const key = `${Math.floor(p.x / cell)},${Math.floor(p.y / cell)}`;
        const bucket = grid.get(key) || []; bucket.push({ ...p, id: shape.id }); grid.set(key, bucket);
      }
    }
    return (id, contour) => {
      const shared = p => {
        const x = Math.floor(p.x / cell), y = Math.floor(p.y / cell);
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
          if ((grid.get(`${x + dx},${y + dy}`) || []).some(other => other.id !== id && distance(p, other) <= spacing * .65)) return true;
        }
        return false;
      };
      const locked = new Set();
      contour.segments.forEach((s, index) => {
        const probes = [.2, .5, .8].map(t => s.a ? cubic(s.p, s.a, s.b, s.q, t) : mix(s.p, s.q, t));
        if (probes.filter(shared).length >= 2) locked.add(index);
      });
      return locked;
    };
  }
  function pointInside(point, polygon) {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const a = polygon[i], b = polygon[j];
      if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  }
  function transparentInterior(hole, pixels, width, height) {
    let tested = 0;
    const polygon = hole.points;
    const top = Math.max(0, Math.ceil(hole.bounds.y - .5)), bottom = Math.min(height - 1, Math.floor(hole.bounds.y + hole.bounds.height - .5));
    for (let y = top; y <= bottom; y++) {
      const scanY = y + .5, intersections = [];
      for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const a = polygon[i], b = polygon[j];
        if ((a.y > scanY) !== (b.y > scanY)) intersections.push(a.x + (scanY - a.y) * (b.x - a.x) / (b.y - a.y));
      }
      intersections.sort((a, b) => a - b);
      for (let i = 0; i + 1 < intersections.length; i += 2) {
        const left = Math.max(0, Math.ceil(intersections[i] - .5)), right = Math.min(width - 1, Math.floor(intersections[i + 1] - .5));
        for (let x = left; x <= right; x++) { if (pixels[(y * width + x) * 4 + 3] > 8) return false; tested++; }
      }
    }
    return tested > 0;
  }
  function buildDocument(svg, width, height, values = {}, sourcePixels = null) {
    const opts = options(values), shapes = [], holes = [], warnings = [];
    for (const match of svg.matchAll(/<path\b[^>]*\/?\s*>/g)) {
      const d = decodeAttr(match[0], "d");
      let fill = decodeAttr(match[0], "fill");
      if (!d || !/^#[\da-f]{6}$/i.test(fill || "")) continue;
      if (opts.preset.binary) {
        const luma = .2126 * parseInt(fill.slice(1, 3), 16) + .7152 * parseInt(fill.slice(3, 5), 16) + .0722 * parseInt(fill.slice(5, 7), 16);
        fill = luma < 128 ? "#000000" : "#ffffff";
      }
      const contours = parsePath(d).filter(c => c.closed && c.segments.length);
      const measured = contours.map(c => { const pts = samples(c, Math.max(1, Math.max(width, height) / 2048)); return { c, pts, area: area(pts) }; });
      if (!measured.length) continue;
      const largest = measured.reduce((a, b) => Math.abs(a.area) >= Math.abs(b.area) ? a : b);
      // cutout output is used deliberately: keep the outer contours of each
      // colored region, discard its hole contours, then paint the contained
      // region above it. Unlike VTracer stacked, no compound cutout remains.
      for (const item of measured) {
        if (Math.abs(item.area) < .05) continue;
        const box = bounds(item.pts);
        if (Math.sign(item.area) !== Math.sign(largest.area)) { holes.push({ contour: item.c, points: item.pts, area: Math.abs(item.area), bounds: box }); continue; }
        const exterior = box.x <= .5 && box.y <= .5 && box.width >= width - 1 && box.height >= height - 1 && Math.abs(item.area) >= width * height * .98;
        if (opts.background && exterior) continue;
        const baseD = contourD(item.c), id = `shape-${hash(fill + baseD)}`;
        shapes.push({ id, fill, d: baseD, baseD, area: Math.abs(item.area), bounds: box });
      }
    }
    // A transparent interior has no colored outer region in cutout output.
    // The requested editable-layer model represents it as a separate white
    // covering object, while leaving the transparent exterior untouched.
    let transparentHoles = 0;
    // A contour can enclose a UNION of several opaque colors. Failing to find
    // one matching outer contour is not evidence of transparency.
    const alphaAvailable = sourcePixels?.length === width * height * 4;
    let hasTransparency = false;
    if (alphaAvailable) for (let i = 3; i < sourcePixels.length; i += 4) if (sourcePixels[i] <= 8) { hasTransparency = true; break; }
    for (const hole of holes) {
      if (!hasTransparency) break;
      const represented = shapes.some(shape => Math.abs(shape.area - hole.area) <= Math.max(1, hole.area * .025) && ["x", "y", "width", "height"].every(key => Math.abs(shape.bounds[key] - hole.bounds[key]) <= 1.5));
      if (represented) continue;
      let transparentSamples = 0, opaqueSamples = 0;
      for (let y = 0; y < 9; y++) for (let x = 0; x < 9; x++) {
        const p = { x: hole.bounds.x + hole.bounds.width * (x + .5) / 9, y: hole.bounds.y + hole.bounds.height * (y + .5) / 9 };
        if (!pointInside(p, hole.points)) continue;
        const px = Math.max(0, Math.min(width - 1, Math.floor(p.x))), py = Math.max(0, Math.min(height - 1, Math.floor(p.y)));
        if (sourcePixels[(py * width + px) * 4 + 3] <= 8) transparentSamples++;
        else opaqueSamples++;
      }
      if (!transparentSamples || opaqueSamples || !transparentInterior(hole, sourcePixels, width, height)) continue;
      const baseD = contourD(hole.contour);
      shapes.push({ id: `shape-${hash("transparent-hole" + baseD)}`, fill: "#ffffff", d: baseD, baseD, area: hole.area, bounds: hole.bounds });
      transparentHoles++;
    }
    if (transparentHoles) warnings.push(`${transparentHoles} 个透明内孔已转为白色独立上层对象，可在对象面板改色。`);
    shapes.sort((a, b) => b.area - a.area);
    if (opts.smooth) {
      const protect = boundaryProtection(shapes, width, height);
      let protectedCount = 0;
      for (const shape of shapes) shape.d = parsePath(shape.d).map(contour => {
        const lockedSegments = protect(shape.id, contour); protectedCount += lockedSegments.size;
        return smoothContour(contour, { ...opts, lockedSegments });
      }).join("");
      if (protectedCount) warnings.push("相邻色块的共用内边界已保护，避免各自平滑后露白缝；这些内边界不会单独改形。");
    }
    if (!shapes.length) warnings.push("没有可描摹对象，请检查透明度、阈值或去除小色块参数。");
    if (shapes.length > 6000) warnings.push("对象较多，建议减少颜色或提高去噪参数。");
    return { version: 2, width, height, shapes, warnings, signature: hash(shapes.map(s => s.id).join("|")) };
  }
  function applyEdits(document, edits = []) {
    const result = { ...document, shapes: document.shapes.map(s => ({ ...s })), warnings: [...document.warnings] };
    const redrawCounts = new Map();
    let protect;
    for (const edit of Array.isArray(edits) ? edits : []) {
      if (!edit || typeof edit !== "object") continue;
      if (edit.signature !== document.signature) continue;
      const index = result.shapes.findIndex(s => s.id === edit.id);
      if (index < 0) continue;
      const s = result.shapes[index];
      if (edit.type === "smooth") {
        if (Number(edit.strength) === 0) continue;
        const opts = options({ fitOutline: true, smoothStrength: edit.strength, fitTolerance: edit.tolerance, preserveCorners: edit.corners, tracePreset: edit.geometry ? "logo" : "illustration" });
        if (edit.localStrengthVersion >= 2) { opts.local = true; opts.tolerance = num(edit.tolerance, 1.5, .05, 128); }
        if (edit.localStrengthVersion >= 3) opts.redraw = true;
        protect ||= boundaryProtection(document.shapes, document.width, document.height);
        const region = edit.region && { x: edit.region.x * document.width, y: edit.region.y * document.height, width: edit.region.width * document.width, height: edit.region.height * document.height };
        const before = parsePath(s.d).reduce((sum, contour) => sum + contour.segments.length, 0);
        s.d = parsePath(s.d).map(c => {
          const lockedSegments = protect(s.id, c);
          if (lockedSegments.size && !result.warnings.some(message => message.includes("共用内边界"))) result.warnings.push("相邻色块的共用内边界已保护，避免单独平滑后露白缝。");
          return smoothContour(c, { ...opts, lockedSegments }, region);
        }).join("");
        const afterContours = parsePath(s.d), outline = afterContours.flatMap(contour => samples(contour, Math.max(1, Math.max(document.width, document.height) / 2048)));
        if (outline.length) { s.bounds = bounds(outline); s.area = afterContours.reduce((sum, contour) => sum + Math.abs(area(samples(contour, 1))), 0); }
        if (opts.redraw) {
          redrawCounts.set(s.id, { before: redrawCounts.get(s.id)?.before ?? before, after: afterContours.reduce((sum, contour) => sum + contour.segments.length, 0) });
          result.redrawSummary = [...redrawCounts.values()].reduce((total, counts) => ({ before: total.before + counts.before, after: total.after + counts.after }), { before: 0, after: 0 });
        }
      } else if (edit.type === "fill" && /^#[\da-f]{6}$/i.test(edit.fill)) s.fill = edit.fill;
      else if (edit.type === "hidden") s.hidden = edit.hidden;
      else if (edit.type === "move") {
        const target = Math.max(0, Math.min(result.shapes.length - 1, index + edit.delta));
        result.shapes.splice(index, 1); result.shapes.splice(target, 0, s);
      }
    }
    if (document.fillHiddenRegions) result.fillRepairs = repairHiddenRegions(result);
    else delete result.fillRepairs;
    return result;
  }
  function repairHiddenRegions(document) {
    if (!document.shapes.some(shape => shape.hidden)) return [];
    const spacing = Math.max(1, Math.max(document.width, document.height) / 2048), grid = new Map();
    const records = document.shapes.map((shape, index) => {
      const contours = parsePath(shape.d), points = contours.flatMap(contour => samples(contour, spacing)), box = shape.bounds || bounds(points);
      const fullBackground = box.x <= .5 && box.y <= .5 && box.width >= document.width - 1 && box.height >= document.height - 1 && (shape.area || Math.abs(area(points))) >= document.width * document.height * .98;
      return { shape, index, points, box, fullBackground, lab: colorLab(shape.fill), neighbors: new Map() };
    });
    for (const record of records) for (const point of record.points) {
      const key = `${Math.floor(point.x / spacing)},${Math.floor(point.y / spacing)}`;
      const bucket = grid.get(key) || []; bucket.push({ ...point, index: record.index }); grid.set(key, bucket);
    }
    // Only actual touching contours count as neighbors. Bounding-box overlap
    // alone would confuse a large background with a real supporting layer.
    for (const record of records.filter(record => record.shape.hidden)) for (const point of record.points) {
      const x = Math.floor(point.x / spacing), y = Math.floor(point.y / spacing), seen = new Set();
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        for (const other of grid.get(`${x + dx},${y + dy}`) || []) {
          if (other.index === record.index || seen.has(other.index) || distance(point, other) > spacing * .8) continue;
          seen.add(other.index);
          record.neighbors.set(other.index, (record.neighbors.get(other.index) || 0) + spacing);
        }
      }
    }
    const excluded = new Set(), exteriorQueue = [];
    for (const record of records) if (record.shape.hidden && (record.fullBackground || record.box.x <= .5 || record.box.y <= .5 || record.box.x + record.box.width >= document.width - .5 || record.box.y + record.box.height >= document.height - .5)) { excluded.add(record.index); exteriorQueue.push(record.index); }
    // Removing a connected background must still reveal transparency, rather
    // than flood the whole image with the color of a foreground object.
    for (let i = 0; i < exteriorQueue.length; i++) for (const neighbor of records[exteriorQueue[i]].neighbors.keys()) {
      if (records[neighbor].shape.hidden && !excluded.has(neighbor)) { excluded.add(neighbor); exteriorQueue.push(neighbor); }
    }
    const resolved = new Map(), alreadyCovered = new Set();
    for (const record of records.filter(record => record.shape.hidden && !excluded.has(record.index))) {
      for (let i = record.index - 1; i >= 0; i--) {
        const parent = records[i]; if (parent.shape.hidden || parent.fullBackground) continue;
        if (parent.box.x > record.box.x || parent.box.y > record.box.y || parent.box.x + parent.box.width < record.box.x + record.box.width || parent.box.y + parent.box.height < record.box.y + record.box.height) continue;
        const probes = record.points.filter((_, index) => index % Math.max(1, Math.floor(record.points.length / 64)) === 0);
        if (probes.every(point => pointInside(point, parent.points))) { resolved.set(record.index, { donor: i, depth: 0 }); alreadyCovered.add(record.index); break; }
      }
    }
    for (let pass = 0; pass < records.length; pass++) {
      const pending = [];
      for (const record of records) {
        if (!record.shape.hidden || excluded.has(record.index) || resolved.has(record.index)) continue;
        const scores = new Map();
        for (const [index, sharedLength] of record.neighbors) {
          const adjacent = records[index], origin = adjacent.shape.hidden ? resolved.get(index) : { donor: index, depth: 0 };
          if (!origin || records[origin.donor].fullBackground) continue;
          const donor = records[origin.donor], delta = Math.hypot(record.lab.l - donor.lab.l, record.lab.a - donor.lab.a, record.lab.b - donor.lab.b);
          const size = 1 + .12 * Math.log1p((donor.shape.area || 1) / Math.max(1, record.shape.area || 1));
          const score = sharedLength * size / (1 + delta / 60) / (1 + origin.depth * .3);
          const previous = scores.get(origin.donor) || { score: 0, depth: origin.depth + 1 };
          previous.score += score; previous.depth = Math.min(previous.depth, origin.depth + 1); scores.set(origin.donor, previous);
        }
        const best = [...scores.entries()].sort((a, b) => b[1].score - a[1].score || a[0] - b[0])[0];
        if (best) pending.push([record.index, { donor: best[0], depth: best[1].depth }]);
      }
      if (!pending.length) break;
      for (const [index, donor] of pending) resolved.set(index, donor);
    }
    return [...resolved].filter(([index]) => !alreadyCovered.has(index)).map(([index, origin]) => ({ sourceId: records[index].shape.id, donorId: records[origin.donor].shape.id, d: records[index].shape.d, fill: records[origin.donor].shape.fill }));
  }
  function renderableShapes(document) {
    const repairs = new Map((document.fillRepairs || []).map(repair => [repair.sourceId, repair]));
    return document.shapes.flatMap(shape => !shape.hidden ? [shape] : repairs.has(shape.id) ? [{ ...repairs.get(shape.id), id: `repair-${shape.id}`, repair: true }] : []);
  }
  function serialize(document) {
    return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${document.outputWidth || document.width}" height="${document.outputHeight || document.height}" viewBox="0 0 ${document.width} ${document.height}">\n<title>CanvasFlow 可编辑叠层描摹</title>\n` +
      renderableShapes(document).map((s, i) => `<g id="layer-${i + 1}"><path id="${s.id}" fill="${s.fill}" d="${s.d}"/></g>`).join("\n") + "\n</svg>";
  }
  function colorLab(fill) {
    const rgb = [1, 3, 5].map(i => parseInt(fill.slice(i, i + 2), 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
    const [r, g, b] = rgb;
    const f = t => t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116;
    const x = f((.4124564 * r + .3575761 * g + .1804375 * b) / .95047), y = f(.2126729 * r + .7151522 * g + .072175 * b), z = f((.0193339 * r + .119192 * g + .9503041 * b) / 1.08883);
    return { l: 116 * y - 16, a: 500 * (x - y), b: 200 * (y - z) };
  }
  function groupLayerObjects(document) {
    const colorCache = new Map(), families = [];
    const items = document.shapes.map(shape => {
      if (!colorCache.has(shape.fill)) colorCache.set(shape.fill, colorLab(shape.fill));
      return { shape, lab: colorCache.get(shape.fill), box: shape.bounds };
    }).sort((a, b) => b.lab.l - a.lab.l || a.lab.a - b.lab.a || a.lab.b - b.lab.b || a.shape.id.localeCompare(b.shape.id));
    const delta = (a, b) => Math.hypot(a.l - b.l, a.a - b.a, a.b - b.b);
    for (const item of items) {
      // Compare to the fixed family representative to avoid a gray gradient
      // chaining white all the way into black.
      let family = families.find(value => delta(item.lab, value.lab) <= 10);
      if (!family) { family = { lab: item.lab, fill: item.shape.fill, items: [] }; families.push(family); }
      family.items.push(item);
    }
    const groups = [], unit = Math.min(document.width, document.height);
    for (let familyIndex = 0; familyIndex < families.length; familyIndex++) {
      const family = families[familyIndex], members = family.items.sort((a, b) => a.box.x - b.box.x || a.box.y - b.box.y || a.shape.id.localeCompare(b.shape.id));
      const parent = members.map((_, i) => i), root = i => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
      const maximumGap = Math.max(6, unit * .08);
      for (let i = 0; i < members.length; i++) for (let j = i + 1; j < members.length; j++) {
        const a = members[i], b = members[j];
        if (b.box.x > a.box.x + a.box.width + maximumGap) break;
        if (delta(a.lab, b.lab) > 10) continue;
        const areaA = Math.max(1, a.box.width * a.box.height), areaB = Math.max(1, b.box.width * b.box.height);
        if (Math.max(areaA, areaB) > Math.min(areaA, areaB) * 16) continue;
        const aSize = Math.max(1, a.box.width * a.box.height), bSize = Math.max(1, b.box.width * b.box.height);
        // A giant white background must not connect all small white islands.
        if (Math.max(aSize, bSize) / Math.min(aSize, bSize) > 16) continue;
        const dx = Math.max(0, a.box.x - b.box.x - b.box.width, b.box.x - a.box.x - a.box.width), dy = Math.max(0, a.box.y - b.box.y - b.box.height, b.box.y - a.box.y - a.box.height);
        const allowed = Math.min(maximumGap, Math.max(6, unit * .035, Math.min(Math.hypot(a.box.width, a.box.height), Math.hypot(b.box.width, b.box.height)) * .75));
        if (Math.hypot(dx, dy) <= allowed) parent[root(j)] = root(i);
      }
      const clusters = new Map();
      for (let i = 0; i < members.length; i++) { const key = root(i); if (!clusters.has(key)) clusters.set(key, []); clusters.get(key).push(members[i]); }
      let groupIndex = 0;
      for (const cluster of clusters.values()) groups.push({ id: `color-${familyIndex}-region-${groupIndex++}`, family: familyIndex, color: family.fill, ids: cluster.map(item => item.shape.id) });
    }
    return groups;
  }
  const api = { PRESETS, options, preprocess, wasmOptions, localSmoothingSettings, parsePath, samples, area, bounds, contourD, smoothContour, buildDocument, applyEdits, serialize, groupLayerObjects, renderableShapes };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.CanvasFlowVectorCore = api;
})(typeof self !== "undefined" ? self : globalThis);
