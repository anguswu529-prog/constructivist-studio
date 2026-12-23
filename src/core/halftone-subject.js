/**
 * 前景主體構成主義全向量轉譯引擎（共用 dpSimplify 與 O(1) 濾波原語）
 */

import { clamp, separableGaussianBlur, dpSimplify } from './cv-math.js';

function sampleBilinear(f, w, h, x, y) {
  const fx = clamp(x, 0, w - 1.001), fy = clamp(y, 0, h - 1.001);
  const x0 = fx | 0, y0 = fy | 0, dx = fx - x0, dy = fy - y0, i = y0 * w + x0;
  return (f[i] * (1 - dx) + f[i + 1] * dx) * (1 - dy) + (f[i + w] * (1 - dx) + f[i + w + 1] * dx) * dy;
}

function enhanceSubjectLuma(luma, mask, w, h, boost) {
  const n = w * h;
  const blur = separableGaussianBlur(luma, w, h, 1.8);
  const sharp = new Float32Array(n);
  const samples = [];
  for (let i = 0; i < n; i++) {
    const v = clamp(luma[i] + 0.55 * (luma[i] - blur[i]), 0, 1);
    sharp[i] = v;
    if (mask[i] > 0.35 && (i & 3) === 0) samples.push(v);
  }
  if (samples.length < 16) for (let i = 0; i < n; i += 8) samples.push(sharp[i]);
  samples.sort((a, b) => a - b);
  const lo = samples[(samples.length * 0.04) | 0] ?? 0.05;
  const span = Math.max(0.08, (samples[(samples.length * 0.96) | 0] ?? 0.95) - lo);
  const gain = 2.6 + boost * 4.8;
  const s0 = 1 / (1 + Math.exp(gain * 0.5)), sSpan = 1 / (1 + Math.exp(-gain * 0.5)) - s0;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = clamp((sharp[i] - lo) / span, 0, 1);
    out[i] = clamp((1 / (1 + Math.exp(-gain * (t - 0.5))) - s0) / sSpan, 0, 1);
  }
  return out;
}

const MS_TABLE = [[], [[3, 2]], [[2, 1]], [[3, 1]], [[0, 1]], [[3, 0], [2, 1]], [[0, 2]], [[3, 0]], [[0, 3]], [[0, 2]], [[0, 1], [2, 3]], [[0, 1]], [[1, 3]], [[1, 2]], [[2, 3]], []];

export function extractSilhouettePolygons(mask, w, h, outW, outH, iso = 0.45) {
  const step = Math.max(2, Math.round(Math.min(w, h) / 110));
  const gw = ((w - 1) / step) | 0, gh = ((h - 1) / step) | 0;
  const segs = [], sx = outW / (gw * step), sy = outH / (gh * step);
  const val = (x, y) => (x <= 0 || y <= 0 || x >= gw || y >= gh ? 0 : mask[y * step * w + x * step]);
  const itp = (a, b) => (Math.abs(b - a) < 1e-5 ? 0.5 : clamp((iso - a) / (b - a), 0, 1));

  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      const tl = val(gx, gy), tr = val(gx + 1, gy), br = val(gx + 1, gy + 1), bl = val(gx, gy + 1);
      const edges = MS_TABLE[(tl >= iso ? 8 : 0) | (tr >= iso ? 4 : 0) | (br >= iso ? 2 : 0) | (bl >= iso ? 1 : 0)];
      if (!edges.length) continue;
      const pt = (e) =>
        e === 0 ? [(gx + itp(tl, tr)) * step * sx, gy * step * sy] :
        e === 1 ? [(gx + 1) * step * sx, (gy + itp(tr, br)) * step * sy] :
        e === 2 ? [(gx + itp(bl, br)) * step * sx, (gy + 1) * step * sy] :
        [gx * step * sx, (gy + itp(tl, bl)) * step * sy];
      for (const [e1, e2] of edges) segs.push([pt(e1), pt(e2)]);
    }
  }

  const key = (p) => ((Math.round(p[0] * 2) + 8192) << 15) | (Math.round(p[1] * 2) + 8192);
  const adj = new Map();
  for (let i = 0; i < segs.length; i++) {
    const ka = key(segs[i][0]), kb = key(segs[i][1]);
    if (!adj.has(ka)) adj.set(ka, []);
    if (!adj.has(kb)) adj.set(kb, []);
    adj.get(ka).push([i, segs[i][1], kb]);
    adj.get(kb).push([i, segs[i][0], ka]);
  }
  const used = new Uint8Array(segs.length), polys = [], eps = Math.max(1.5, Math.min(outW, outH) * 0.0028);
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const poly = [segs[i][0], segs[i][1]];
    let cur = key(segs[i][1]);
    for (let g = 0; g < 2000; g++) {
      const next = adj.get(cur)?.find((x) => !used[x[0]]);
      if (!next) break;
      used[next[0]] = 1;
      poly.push(next[1]);
      cur = next[2];
    }
    if (poly.length >= 6) {
      const s = dpSimplify(poly, eps);
      if (s.length >= 4) polys.push(s);
    }
  }
  return polys;
}

function extractEdgePolylines(gx, gy, mag, mask, w, h, outW, outH) {
  let maxM = 0;
  for (let i = 0; i < mag.length; i++) if (mask[i] > 0.35 && mag[i] > maxM) maxM = mag[i];
  if (maxM < 1e-4) return [];
  const t = maxM * 0.34, vis = new Uint8Array(w * h), sx = outW / w, sy = outH / h, lines = [];
  const dirs = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const eps = Math.max(2.0, Math.min(outW, outH) * 0.0036);

  for (let y = 2; y < h - 2; y += 2) {
    for (let x = 2; x < w - 2; x += 2) {
      const si = y * w + x;
      if (vis[si] || mask[si] < 0.35 || mag[si] < t) continue;
      const chain = [[x * sx, y * sy]];
      vis[si] = 1;
      let cx = x, cy = y;
      for (let step = 0; step < 64; step++) {
        const ci = cy * w + cx, tl = Math.hypot(gy[ci], gx[ci]) || 1, ux = -gy[ci] / tl, uy = gx[ci] / tl;
        let bs = -1, bx = -1, by = -1;
        for (const [dx, dy] of dirs) {
          const nx = cx + dx, ny = cy + dy;
          if (nx < 1 || ny < 1 || nx >= w - 1 || ny >= h - 1) continue;
          const ni = ny * w + nx;
          if (vis[ni] || mask[ni] < 0.3 || mag[ni] < t * 0.72) continue;
          const sc = mag[ni] * (0.4 + 0.6 * Math.abs((dx * ux + dy * uy) / Math.hypot(dx, dy)));
          if (sc > bs) { bs = sc; bx = nx; by = ny; }
        }
        if (bx < 0) break;
        vis[by * w + bx] = 1; cx = bx; cy = by;
        chain.push([cx * sx, cy * sy]);
      }
      if (chain.length >= 10) {
        const s = dpSimplify(chain, eps);
        if (s.length >= 3) { lines.push(s); if (lines.length >= 95) return lines; }
      }
    }
  }
  return lines;
}

export function buildVectorSubject({ luma, gx, gy, gradMag, mask, width, height, outW, outH, angleDeg, config, palette }) {
  const enh = enhanceSubjectLuma(luma, mask, width, height, config.contrastBoost ?? 0.62);
  const minOut = Math.min(outW, outH), scale = clamp(config.halftoneScale ?? 1, 0.55, 2), mode = config.subjectMode || 'duotone-halftone';
  const silhouettes = config.cutoutMode === 'full' ? [] : extractSilhouettePolygons(mask, width, height, outW, outH, 0.45);
  const circles = [], polygons = [], rects = [];
  const rot = (((angleDeg ?? -28) + 15) * Math.PI) / 180, cos = Math.cos(rot), sin = Math.sin(rot);
  const halfD = Math.hypot(outW, outH) * 0.55, mx = outW * 0.5, my = outH * 0.5;

  if (mode === 'duotone-halftone') {
    const pitch = Math.max(5.5, minOut * 0.0115 * scale), maxR = pitch * 0.58, hs = pitch * 0.53;
    for (let v = -halfD; v <= halfD; v += pitch) {
      for (let u = -halfD; u <= halfD; u += pitch) {
        const px = mx + u * cos - v * sin, py = my + u * sin + v * cos;
        if (px < -pitch || py < -pitch || px > outW + pitch || py > outH + pitch) continue;
        const sx = (px / outW) * (width - 1), sy = (py / outH) * (height - 1), m = sampleBilinear(mask, width, height, sx, sy);
        if (m < 0.35) continue;
        const d = (1 - sampleBilinear(enh, width, height, sx, sy)) * m;
        if (d < 0.13) continue;
        if (d > 0.76) {
          polygons.push({ fill: palette.ink, points: [[-hs, -hs], [hs, -hs], [hs, hs], [-hs, hs]].map(([x, y]) => [px + x * cos - y * sin, py + x * sin + y * cos]) });
        } else {
          const r = maxR * Math.sqrt(clamp((d - 0.1) / 0.72, 0.04, 1));
          if (r >= 0.75) circles.push({ cx: px, cy: py, r, fill: palette.ink });
        }
      }
    }
  } else if (mode === 'diagonal-linecut') {
    const pitch = Math.max(5.2, minOut * 0.0112 * scale), stepU = Math.max(4.5, minOut * 0.0095), maxHW = pitch * 0.48;
    for (let v = -halfD; v <= halfD; v += pitch) {
      let top = [], bot = [];
      const flush = () => { if (top.length >= 2) polygons.push({ points: top.concat(bot.reverse()), fill: palette.ink }); top = []; bot = []; };
      for (let u = -halfD; u <= halfD; u += stepU) {
        const px = mx + u * cos - v * sin, py = my + u * sin + v * cos;
        if (px < 0 || py < 0 || px > outW || py > outH) { flush(); continue; }
        const sx = (px / outW) * (width - 1), sy = (py / outH) * (height - 1), m = sampleBilinear(mask, width, height, sx, sy);
        if (m < 0.35) { flush(); continue; }
        const d = (1 - sampleBilinear(enh, width, height, sx, sy)) * m;
        if (d < 0.08) { flush(); continue; }
        const hw = maxHW * Math.pow(clamp((d - 0.05) / 0.95, 0.06, 1), 0.85);
        top.push([px - sin * hw, py + cos * hw]);
        bot.push([px + sin * hw, py - cos * hw]);
      }
      flush();
    }
  } else {
    const cell = Math.max(4.5, minOut * 0.0085 * scale), cols = Math.ceil(outW / cell), rows = Math.ceil(outH / cell);
    for (let ry = 0; ry < rows; ry++) {
      let runT = 0, runS = 0;
      const commit = (ec) => { if (runT && ec > runS) rects.push({ x: runS * cell, y: ry * cell, w: (ec - runS) * cell + 0.5, h: cell + 0.5, fill: runT === 3 ? palette.ink : runT === 2 ? palette.midtone : palette.accent }); };
      for (let cx = 0; cx <= cols; cx++) {
        let tone = 0;
        if (cx < cols) {
          const sx = ((cx + 0.5) * cell / outW) * (width - 1), sy = ((ry + 0.5) * cell / outH) * (height - 1);
          if (sampleBilinear(mask, width, height, sx, sy) >= 0.4) {
            const d = 1 - sampleBilinear(enh, width, height, sx, sy);
            tone = d > 0.68 ? 3 : d > 0.44 ? 2 : d > 0.3 && (cx + ry) % 2 === 0 ? 1 : 0;
          }
        }
        if (tone !== runT) { commit(cx); runT = tone; runS = cx; }
      }
    }
  }

  const redPx = minOut * 0.0085 * clamp(config.redOffset ?? 0.5, 0, 1.5);
  return {
    silhouettes, circles, polygons, rects,
    edgePolylines: extractEdgePolylines(gx, gy, gradMag, mask, width, height, outW, outH),
    redOffset: { dx: cos * redPx, dy: sin * redPx },
    edgeStrokeWidth: Math.max(1.2, minOut * 0.0026),
  };
}
