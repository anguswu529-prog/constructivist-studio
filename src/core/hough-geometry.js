/**
 * 梯度導向霍夫直線偵測與構成主義幾何力學佈局求解器（精簡無冗餘版）
 */

import { clamp, distanceTransform2D } from './cv-math.js';

const COS180 = Float32Array.from({ length: 180 }, (_, t) => Math.cos((t * Math.PI) / 180));
const SIN180 = Float32Array.from({ length: 180 }, (_, t) => Math.sin((t * Math.PI) / 180));

export function detectStructuralLines(gx, gy, mag, mask, width, height, maxLines = 7) {
  const n = width * height;
  const nms = new Float32Array(n);
  let maxMag = 0;

  for (let y = 1; y < height - 1; y++) {
    const ro = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = ro + x, m = mag[idx];
      if (m < 1e-4) continue;
      let a = (Math.atan2(gy[idx], gx[idx]) * 180) / Math.PI;
      if (a < 0) a += 180;
      const [o1, o2] = a < 22.5 || a >= 157.5 ? [-1, 1] : a < 67.5 ? [-width + 1, width - 1] : a < 112.5 ? [-width, width] : [-width - 1, width + 1];
      if (m >= mag[idx + o1] && m >= mag[idx + o2]) { nms[idx] = m; if (m > maxMag) maxMag = m; }
    }
  }
  if (maxMag < 1e-4) return [];

  const diag = Math.ceil(Math.hypot(width, height));
  const rhoBins = diag + 1;
  const acc = new Float32Array(180 * rhoBins);
  const edgeT = maxMag * 0.14;

  for (let y = 2; y < height - 2; y++) {
    const ro = y * width;
    for (let x = 2; x < width - 2; x++) {
      const idx = ro + x, m = nms[idx];
      if (m < edgeT) continue;
      const deg = ((Math.round((Math.atan2(gy[idx], gx[idx]) * 180) / Math.PI) % 180) + 180) % 180;
      const w = (m / maxMag) * (0.45 + 0.55 * (mask ? mask[idx] : 1));
      for (let dt = -3; dt <= 3; dt++) {
        const t = (deg + dt + 180) % 180;
        const rb = Math.round((x * COS180[t] + y * SIN180[t] + diag) * 0.5);
        if (rb >= 0 && rb < rhoBins) acc[t * rhoBins + rb] += w * (dt === 0 ? 1 : 0.65);
      }
    }
  }

  const minV = Math.max(4.5, Math.min(width, height) * 0.032);
  const cands = [];
  for (let t = 0; t < 180; t++) {
    for (let r = 0; r < rhoBins; r++) {
      const val = acc[t * rhoBins + r];
      if (val >= minV) cands.push({ t, r, val });
    }
  }
  cands.sort((a, b) => b.val - a.val);

  const sel = [];
  const minRhoSep = Math.min(width, height) * 0.075;
  for (const c of cands) {
    if (sel.length >= maxLines) break;
    if (!sel.some((s) => Math.min(Math.abs(c.t - s.t), 180 - Math.abs(c.t - s.t)) < 10 && Math.abs(c.r - s.r) * 2 < minRhoSep)) sel.push(c);
  }

  const lines = [];
  for (const s of sel) {
    const cos = COS180[s.t], sin = SIN180[s.t], rho = s.r * 2 - diag;
    const pts = [];
    if (Math.abs(sin) > 1e-4) {
      for (const x of [0, width]) {
        const y = (rho - x * cos) / sin;
        if (y >= -height * 0.1 && y <= height * 1.1) pts.push([x, y]);
      }
    }
    if (Math.abs(cos) > 1e-4) {
      for (const y of [0, height]) {
        const x = (rho - y * sin) / cos;
        if (x >= -width * 0.1 && x <= width * 1.1) pts.push([x, y]);
      }
    }
    if (pts.length >= 2) {
      let best = [pts[0], pts[1]], bd = -1;
      for (let i = 0; i < pts.length; i++) {
        for (let j = i + 1; j < pts.length; j++) {
          const d = Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]);
          if (d > bd) { bd = d; best = [pts[i], pts[j]]; }
        }
      }
      lines.push({ x1: best[0][0] / width, y1: best[0][1] / height, x2: best[1][0] / width, y2: best[1][1] / height, strength: s.val / (sel[0].val || 1) });
    }
  }
  return lines;
}

export function findNegativeSpaceFoci(binaryMask, width, height) {
  const obs = new Uint8Array(width * height);
  const px = Math.max(2, (width * 0.045) | 0), py = Math.max(2, (height * 0.045) | 0);
  for (let y = 0; y < height; y++) {
    const ey = y < py || y >= height - py, ro = y * width;
    for (let x = 0; x < width; x++) obs[ro + x] = ey || x < px || x >= width - px || binaryMask[ro + x] ? 1 : 0;
  }
  const dt = distanceTransform2D(obs, width, height);
  const minD = Math.min(width, height);
  let p1 = { x: 0.2, y: 0.22, r: 0.12 }, m1 = -1;
  for (let y = py; y < height - py; y += 2) {
    for (let x = px; x < width - px; x += 2) {
      const d = dt[y * width + x];
      if (d > m1) { m1 = d; p1 = { x: x / width, y: y / height, r: d / minD }; }
    }
  }
  let p2 = { x: 1 - p1.x, y: 1 - p1.y, r: 0.1 }, m2 = -1;
  for (let y = py; y < height - py; y += 3) {
    for (let x = px; x < width - px; x += 3) {
      const sep = Math.hypot(x / width - p1.x, y / height - p1.y);
      if (sep < 0.34) continue;
      const sc = dt[y * width + x] * (0.6 + sep);
      if (sc > m2) { m2 = sc; p2 = { x: x / width, y: y / height, r: dt[y * width + x] / minD }; }
    }
  }
  return { primary: p1, secondary: p2 };
}

const rotRect = (cx, cy, w, h, rad) => {
  const c = Math.cos(rad), s = Math.sin(rad), hw = w * 0.5, hh = h * 0.5;
  return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([x, y]) => [cx + x * c - y * s, cy + x * s + y * c]);
};

export function solveConstructivistLayout({ width, height, centroid, voids, angleDeg, houghLines, config, palette }) {
  const backShapes = [], frontShapes = [], frameShapes = [];
  const minD = Math.min(width, height), rad = (angleDeg * Math.PI) / 180;
  const density = clamp(config.geometryDensity ?? 0.72, 0.15, 1);
  const margin = minD * 0.028, fSw = Math.max(3, minD * 0.0115), inset = margin + fSw * 0.95;
  const innerFrame = { x: inset, y: inset, w: width - inset * 2, h: height - inset * 2 };

  const cx = centroid.x * width, cy = centroid.y * height;
  const v1x = voids.primary.x * width, v1y = voids.primary.y * height;
  const v2x = voids.secondary.x * width, v2y = voids.secondary.y * height;
  const hasRibbon = Boolean(config.showRibbon && (config.headline?.trim() || config.subline?.trim()));
  const ribbonTop = centroid.y > 0.52;

  const dx = Math.cos(rad), dy = Math.sin(rad), px = -dy, py = dx, big = Math.hypot(width, height) * 1.4;
  const off = (0.12 + 0.12 * (centroid.x - 0.5)) * minD;
  const sx = width * 0.5 + px * off, sy = height * 0.5 + py * off;
  backShapes.push({
    type: 'polygon', fill: palette.paperTone, opacity: 0.78,
    points: [[sx - dx * big, sy - dy * big], [sx + dx * big, sy + dy * big], [sx + dx * big + px * big, sy + dy * big + py * big], [sx - dx * big + px * big, sy - dy * big + py * big]],
  });

  if (config.sunburstRays) {
    const ox = clamp(cx + (v1x - cx) * 0.2, width * 0.2, width * 0.8);
    const oy = clamp(cy + (v1y - cy) * 0.2, height * 0.22, height * 0.78);
    const cnt = Math.round(7 + density * 6);
    for (let i = 0; i < cnt; i++) {
      const a0 = rad - Math.PI * 0.35 + (i / cnt) * Math.PI * 2;
      const a1 = a0 + (Math.PI / cnt) * (i % 3 === 0 ? 0.56 : 0.34);
      const sec = i % 4 === 2 && density > 0.55;
      backShapes.push({ type: 'polygon', fill: sec ? palette.secondary : palette.accent, opacity: sec ? 0.38 : 0.84, points: [[ox, oy], [ox + Math.cos(a0) * big, oy + Math.sin(a0) * big], [ox + Math.cos(a1) * big, oy + Math.sin(a1) * big]] });
    }
  }

  const diskR = minD * (0.2 + 0.12 * density);
  const diskX = clamp(cx + (v1x > cx ? -0.05 : 0.05) * width, width * 0.24, width * 0.76);
  const diskY = clamp(cy - 0.04 * height, height * 0.25, height * 0.7);
  backShapes.push({ type: 'circle', cx: diskX, cy: diskY, r: diskR, fill: config.sunburstRays ? palette.paper : palette.accent, opacity: 0.91 });
  if (density > 0.35) backShapes.push({ type: 'arc', cx: diskX + minD * 0.028, cy: diskY - minD * 0.02, r: diskR * 1.18, startAngle: rad - 1.1, endAngle: rad + 1.4, stroke: palette.ink, strokeWidth: Math.max(2.5, minD * 0.008) });

  if (config.houghBeams) {
    const bc = Math.min(houghLines.length, Math.max(2, Math.round(2 + density * 5)));
    for (let i = 0; i < bc; i++) {
      const l = houghLines[i];
      backShapes.push({ type: 'line', x1: l.x1 * width, y1: l.y1 * height, x2: l.x2 * width, y2: l.y2 * height, stroke: i === 1 ? palette.accent : palette.ink, strokeWidth: Math.max(2, minD * (i === 0 ? 0.015 : i < 3 ? 0.0095 : 0.0055) * (0.65 + 0.45 * l.strength)), opacity: i === 0 ? 0.86 : 0.74 });
    }
  }

  if (config.redWedge) {
    const wl = v1x < width * 0.5, wt = hasRibbon ? !ribbonTop : v1y < height * 0.5;
    const x0 = wl ? -width * 0.03 : width * 1.03, y0 = wt ? -height * 0.03 : height * 1.03;
    const vx = cx + (wl ? -0.06 : 0.06) * minD - x0, vy = cy + (wt ? -0.05 : 0.05) * minD - y0;
    const dist = Math.hypot(vx, vy) || 1, ux = vx / dist, uy = vy / dist, nx = -uy, ny = ux;
    const stop = clamp(0.62 - 0.1 * (1 - density), 0.46, 0.66);
    const tx = x0 + vx * stop, ty = y0 + vy * stop, bw = minD * (0.1 + 0.065 * density);
    frontShapes.push(
      { type: 'polygon', fill: palette.accent, opacity: 0.94, points: [[tx, ty], [x0 + nx * bw, y0 + ny * bw], [x0 - nx * bw * 0.72, y0 - ny * bw * 0.72]] },
      { type: 'line', x1: x0 + nx * bw * 0.92, y1: y0 + ny * bw * 0.92, x2: tx + ux * minD * 0.055, y2: ty + uy * minD * 0.055, stroke: palette.ink, strokeWidth: Math.max(2.5, minD * 0.008), opacity: 0.94 }
    );
  }

  const ovx = v2x - cx, ovy = v2y - cy, olen = Math.hypot(ovx, ovy) || 1;
  const sv2x = clamp(v2x + (ovx / olen) * minD * 0.04, width * 0.14, width * 0.86);
  const sv2y = clamp(v2y + (ovy / olen) * minD * 0.04, height * 0.22, height * 0.82);
  const bt = minD * (0.022 + 0.014 * density);
  backShapes.push({ type: 'polygon', fill: palette.ink, opacity: 0.92, points: rotRect(sv2x, sv2y, minD * (0.19 + 0.11 * density), bt, rad) });

  if (density > 0.45) {
    const sq = minD * (0.045 + 0.022 * density);
    backShapes.push({ type: 'polygon', fill: palette.secondary, opacity: 0.9, points: rotRect(sv2x + px * bt * 1.55, sv2y + py * bt * 1.55, sq, sq, rad) });
    const ax = clamp(v1x, width * 0.14, width * 0.86), ay = clamp(v1y, height * 0.22, height * 0.82), arm = minD * 0.024, sw = Math.max(2, minD * 0.0045);
    frontShapes.push(
      { type: 'line', x1: ax - arm, y1: ay, x2: ax + arm, y2: ay, stroke: palette.ink, strokeWidth: sw, opacity: 0.85 },
      { type: 'line', x1: ax, y1: ay - arm, x2: ax, y2: ay + arm, stroke: palette.ink, strokeWidth: sw, opacity: 0.85 }
    );
  }

  let ribbon = null;
  if (hasRibbon) {
    const rDeg = clamp(angleDeg * 0.24, -8, 8) || -6, rRad = (rDeg * Math.PI) / 180;
    const rx = width * 0.5, ry = ribbonTop ? height * 0.165 : height * 0.835, bh = minD * 0.112, bw = Math.hypot(width, height) * 0.98;
    frontShapes.push(
      { type: 'polygon', fill: palette.accent, opacity: 0.94, points: rotRect(rx + minD * 0.008, ry + minD * 0.011, bw, bh, rRad) },
      { type: 'polygon', fill: palette.ink, opacity: 0.98, points: rotRect(rx, ry, bw, bh, rRad) }
    );
    ribbon = { cx: rx, cy: ry, angleDeg: rDeg, bandH: bh, headline: (config.headline || '').trim(), subline: (config.subline || '').trim(), textColor: palette.paper, subBgColor: palette.paper, subTextColor: palette.ink, subStrokeColor: palette.ink };
  }

  frameShapes.push(
    { type: 'rectStroke', x: margin, y: margin, w: width - margin * 2, h: height - margin * 2, stroke: palette.ink, strokeWidth: fSw },
    { type: 'rectStroke', x: inset + fSw * 0.3, y: inset + fSw * 0.3, w: width - (inset + fSw * 0.3) * 2, h: height - (inset + fSw * 0.3) * 2, stroke: palette.accent, strokeWidth: Math.max(1.5, fSw * 0.3) }
  );
  const cl = minD * 0.022, csw = Math.max(1.4, minD * 0.003), co = margin * 0.45;
  for (const [x, y, sx0, sy0] of [[co, co, 1, 1], [width - co, co, -1, 1], [co, height - co, 1, -1], [width - co, height - co, -1, -1]]) {
    frameShapes.push(
      { type: 'line', x1: x, y1: y, x2: x + sx0 * cl, y2: y, stroke: palette.ink, strokeWidth: csw, opacity: 0.7 },
      { type: 'line', x1: x, y1: y, x2: x, y2: y + sy0 * cl, stroke: palette.ink, strokeWidth: csw, opacity: 0.7 }
    );
  }

  return { innerFrame, backShapes, frontShapes, frameShapes, ribbon };
}
