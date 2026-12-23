/**
 * 前景主體構成主義全向量轉譯引擎
 * 實作：
 * 1. Marching Squares 主體向量剪影輪廓抽取 + Douglas-Peucker 多邊形簡化
 * 2. 前景局部自適應對比拉伸 + Unsharp Mask 銳化
 * 3. 三種 100% 純向量半調／版畫渲染（先鋒點陣半調、定向變寬斜線木刻、高反差色塊構成）
 * 4. 梯度追蹤式朱紅／炭黑雙層錯位版畫輪廓線（Misregistration Edge Cuts）
 */

import { clamp, separableGaussianBlur } from './cv-math.js';

/** 雙線性插值取樣 Float32Array */
function sampleBilinear(field, w, h, x, y) {
  const fx = clamp(x, 0, w - 1.001);
  const fy = clamp(y, 0, h - 1.001);
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const dx = fx - x0;
  const dy = fy - y0;
  const i00 = y0 * w + x0;
  const i10 = i00 + 1;
  const i01 = i00 + w;
  const i11 = i01 + 1;
  const top = field[i00] * (1 - dx) + field[i10] * dx;
  const bot = field[i01] * (1 - dx) + field[i11] * dx;
  return top * (1 - dy) + bot * dy;
}

/** 前景自適應高反差亮度調校（Unsharp Mask + Percentile Stretch + S-Curve） */
function enhanceSubjectLuma(luma, mask, width, height, contrastBoost) {
  const n = width * height;
  const blurred = separableGaussianBlur(luma, width, height, 1.8);
  const sharp = new Float32Array(n);
  const samples = [];

  for (let i = 0; i < n; i++) {
    const v = clamp(luma[i] + 0.55 * (luma[i] - blurred[i]), 0, 1);
    sharp[i] = v;
    if (mask[i] > 0.35 && (i & 3) === 0) samples.push(v);
  }

  if (samples.length < 16) {
    for (let i = 0; i < n; i += 8) samples.push(sharp[i]);
  }
  samples.sort((a, b) => a - b);
  const lo = samples[Math.floor(samples.length * 0.04)] ?? 0.05;
  const hi = samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.96))] ?? 0.95;
  const span = Math.max(0.08, hi - lo);

  // S 型對比曲線強度由 contrastBoost [0, 1] 控制
  const gain = 2.6 + contrastBoost * 4.8;
  const sig0 = 1 / (1 + Math.exp(gain * 0.5));
  const sig1 = 1 / (1 + Math.exp(-gain * 0.5));
  const sigSpan = sig1 - sig0;

  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = clamp((sharp[i] - lo) / span, 0, 1);
    const s = (1 / (1 + Math.exp(-gain * (t - 0.5))) - sig0) / sigSpan;
    out[i] = clamp(s, 0, 1);
  }
  return out;
}

/** Douglas-Peucker 閉合折線簡化 */
function simplifyPolyline(points, epsilon) {
  if (points.length <= 3) return points;
  let maxDist = 0;
  let maxIdx = 0;
  const [x1, y1] = points[0];
  const [x2, y2] = points[points.length - 1];
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;

  for (let i = 1; i < points.length - 1; i++) {
    const [px, py] = points[i];
    let dist;
    if (lenSq < 1e-8) {
      dist = Math.hypot(px - x1, py - y1);
    } else {
      const t = clamp(((px - x1) * dx + (py - y1) * dy) / lenSq, 0, 1);
      dist = Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
    }
    if (dist > maxDist) {
      maxDist = dist;
      maxIdx = i;
    }
  }

  if (maxDist > epsilon) {
    const left = simplifyPolyline(points.slice(0, maxIdx + 1), epsilon);
    const right = simplifyPolyline(points.slice(maxIdx), epsilon);
    return left.slice(0, -1).concat(right);
  }
  return [points[0], points[points.length - 1]];
}

/**
 * Marching Squares 邊界等值線追蹤：將前景遮罩轉為純向量剪影多邊形
 * 使前景主體能像真正羅德琴科剪貼海報般，不透明地疊於紅光束之上
 */
export function extractSilhouettePolygons(mask, width, height, outW, outH, iso = 0.48) {
  const step = Math.max(2, Math.round(Math.min(width, height) / 110));
  const gw = Math.floor((width - 1) / step);
  const gh = Math.floor((height - 1) / step);
  const segments = [];

  const getVal = (gx, gy) => {
    if (gx <= 0 || gy <= 0 || gx >= gw || gy >= gh) return 0;
    return mask[gy * step * width + gx * step];
  };

  const interp = (v1, v2) => {
    const d = v2 - v1;
    return Math.abs(d) < 1e-5 ? 0.5 : clamp((iso - v1) / d, 0, 1);
  };

  // Marching Squares 16 種拓撲查表（邊索引：0=上, 1=右, 2=下, 3=左）
  const TABLE = [
    [],
    [[3, 2]],
    [[2, 1]],
    [[3, 1]],
    [[0, 1]],
    [[3, 0], [2, 1]],
    [[0, 2]],
    [[3, 0]],
    [[0, 3]],
    [[0, 2]],
    [[0, 1], [2, 3]],
    [[0, 1]],
    [[1, 3]],
    [[1, 2]],
    [[2, 3]],
    [],
  ];

  const sx = outW / (gw * step);
  const sy = outH / (gh * step);

  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      const tl = getVal(gx, gy);
      const tr = getVal(gx + 1, gy);
      const br = getVal(gx + 1, gy + 1);
      const bl = getVal(gx, gy + 1);

      const code =
        (tl >= iso ? 8 : 0) |
        (tr >= iso ? 4 : 0) |
        (br >= iso ? 2 : 0) |
        (bl >= iso ? 1 : 0);
      const edges = TABLE[code];
      if (!edges.length) continue;

      const ptOnEdge = (e) => {
        if (e === 0) return [(gx + interp(tl, tr)) * step * sx, gy * step * sy];
        if (e === 1) return [(gx + 1) * step * sx, (gy + interp(tr, br)) * step * sy];
        if (e === 2) return [(gx + interp(bl, br)) * step * sx, (gy + 1) * step * sy];
        return [gx * step * sx, (gy + interp(tl, bl)) * step * sy];
      };

      for (const [e1, e2] of edges) {
        segments.push([ptOnEdge(e1), ptOnEdge(e2)]);
      }
    }
  }

  // 將相鄰端點串接為閉合多邊形
  const keyOf = (pt) => `${Math.round(pt[0] * 2)},${Math.round(pt[1] * 2)}`;
  const adj = new Map();
  for (let i = 0; i < segments.length; i++) {
    const [a, b] = segments[i];
    const ka = keyOf(a);
    const kb = keyOf(b);
    if (!adj.has(ka)) adj.set(ka, []);
    if (!adj.has(kb)) adj.set(kb, []);
    adj.get(ka).push({ idx: i, to: b, toKey: kb });
    adj.get(kb).push({ idx: i, to: a, toKey: ka });
  }

  const used = new Uint8Array(segments.length);
  const polygons = [];

  for (let i = 0; i < segments.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const poly = [segments[i][0], segments[i][1]];
    let curKey = keyOf(segments[i][1]);

    for (let guard = 0; guard < 2000; guard++) {
      const nextList = adj.get(curKey);
      if (!nextList) break;
      let found = null;
      for (const item of nextList) {
        if (!used[item.idx]) {
          used[item.idx] = 1;
          found = item;
          break;
        }
      }
      if (!found) break;
      poly.push(found.to);
      curKey = found.toKey;
    }

    if (poly.length >= 6) {
      const simplified = simplifyPolyline(poly, Math.max(1.5, Math.min(outW, outH) * 0.0028));
      if (simplified.length >= 4) polygons.push(simplified);
    }
  }

  return polygons;
}

/** 抽取主體強邊緣向量折線（用於構成主義朱紅／炭黑雙層錯位版畫輪廓） */
function extractEdgePolylines(gx, gy, mag, mask, width, height, outW, outH) {
  let maxM = 0;
  for (let i = 0; i < mag.length; i++) {
    if (mask[i] > 0.35 && mag[i] > maxM) maxM = mag[i];
  }
  if (maxM < 1e-4) return [];

  const thresh = maxM * 0.34;
  const visited = new Uint8Array(width * height);
  const sx = outW / width;
  const sy = outH / height;
  const polylines = [];

  // 8-鄰域偏移
  const dirs = [
    [1, 0], [1, 1], [0, 1], [-1, 1],
    [-1, 0], [-1, -1], [0, -1], [1, -1],
  ];

  for (let y = 2; y < height - 2; y += 2) {
    for (let x = 2; x < width - 2; x += 2) {
      const startIdx = y * width + x;
      if (visited[startIdx] || mask[startIdx] < 0.35 || mag[startIdx] < thresh) continue;

      const chain = [[x * sx, y * sy]];
      visited[startIdx] = 1;
      let cx = x;
      let cy = y;

      for (let step = 0; step < 64; step++) {
        const curIdx = cy * width + cx;
        // 邊緣切線方向垂直於梯度
        const tx = -gy[curIdx];
        const ty = gx[curIdx];
        const tLen = Math.hypot(tx, ty) || 1;
        const ux = tx / tLen;
        const uy = ty / tLen;

        let bestScore = -1;
        let nxBest = -1;
        let nyBest = -1;

        for (const [dx, dy] of dirs) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 1 || ny < 1 || nx >= width - 1 || ny >= height - 1) continue;
          const nIdx = ny * width + nx;
          if (visited[nIdx] || mask[nIdx] < 0.3 || mag[nIdx] < thresh * 0.72) continue;
          const align = Math.abs((dx * ux + dy * uy) / Math.hypot(dx, dy));
          const score = mag[nIdx] * (0.4 + 0.6 * align);
          if (score > bestScore) {
            bestScore = score;
            nxBest = nx;
            nyBest = ny;
          }
        }

        if (nxBest < 0) break;
        visited[nyBest * width + nxBest] = 1;
        cx = nxBest;
        cy = nyBest;
        chain.push([cx * sx, cy * sy]);
      }

      if (chain.length >= 10) {
        const simplified = simplifyPolyline(chain, Math.max(2.0, Math.min(outW, outH) * 0.0036));
        if (simplified.length >= 3) {
          polylines.push(simplified);
          if (polylines.length >= 95) return polylines;
        }
      }
    }
  }

  return polylines;
}

/** 主函式：產生全向量化構成主義前景圖元 */
export function buildVectorSubject({
  luma,
  gx,
  gy,
  gradMag,
  mask,
  width,
  height,
  outW,
  outH,
  angleDeg,
  config,
  palette,
}) {
  const enhanced = enhanceSubjectLuma(luma, mask, width, height, config.contrastBoost ?? 0.65);
  const minOut = Math.min(outW, outH);
  const scale = clamp(config.halftoneScale ?? 1.0, 0.55, 2.0);
  const mode = config.subjectMode || 'duotone-halftone';

  // 若非全圖模式，先抽取純向量主體不透明剪影（紙色底）
  const silhouettes =
    config.cutoutMode === 'full'
      ? []
      : extractSilhouettePolygons(mask, width, height, outW, outH, 0.45);

  const circles = [];
  const polygons = [];
  const rects = [];

  const rotRad = (((angleDeg ?? -28) + 15) * Math.PI) / 180;
  const cos = Math.cos(rotRad);
  const sin = Math.sin(rotRad);
  const halfDiag = Math.hypot(outW, outH) * 0.55;
  const midX = outW * 0.5;
  const midY = outH * 0.5;

  if (mode === 'duotone-halftone') {
    const pitch = Math.max(5.5, minOut * 0.0115 * scale);
    const maxR = pitch * 0.58;

    for (let v = -halfDiag; v <= halfDiag; v += pitch) {
      for (let u = -halfDiag; u <= halfDiag; u += pitch) {
        const px = midX + u * cos - v * sin;
        const py = midY + u * sin + v * cos;
        if (px < -pitch || py < -pitch || px > outW + pitch || py > outH + pitch) continue;

        const sx = (px / outW) * (width - 1);
        const sy = (py / outH) * (height - 1);
        const m = sampleBilinear(mask, width, height, sx, sy);
        if (m < 0.35) continue;

        const darkness = (1 - sampleBilinear(enhanced, width, height, sx, sy)) * m;
        if (darkness < 0.13) continue;

        if (darkness > 0.76) {
          // 極暗部採旋轉實心方塊互相銜接形成濃厚炭黑陰影塊
          const side = pitch * 1.06;
          const hs = side * 0.5;
          polygons.push({
            points: [
              [px + (-hs * cos - -hs * sin), py + (-hs * sin + -hs * cos)],
              [px + (hs * cos - -hs * sin), py + (hs * sin + -hs * cos)],
              [px + (hs * cos - hs * sin), py + (hs * sin + hs * cos)],
              [px + (-hs * cos - hs * sin), py + (-hs * sin + hs * cos)],
            ],
            fill: palette.ink,
          });
        } else {
          const r = maxR * Math.sqrt(clamp((darkness - 0.1) / 0.72, 0.04, 1));
          if (r >= 0.75) {
            circles.push({ cx: px, cy: py, r, fill: palette.ink });
          }
        }
      }
    }
  } else if (mode === 'diagonal-linecut') {
    // 定向動態變寬斜線木刻版畫（保留中階纖細刻線，強化雕塑立體過渡）
    const linePitch = Math.max(5.2, minOut * 0.0112 * scale);
    const stepU = Math.max(4.5, minOut * 0.0095);
    const maxHalfW = linePitch * 0.48;

    for (let v = -halfDiag; v <= halfDiag; v += linePitch) {
      let topPts = [];
      let botPts = [];

      const flushRibbon = () => {
        if (topPts.length >= 2) {
          polygons.push({
            points: topPts.concat(botPts.reverse()),
            fill: palette.ink,
          });
        }
        topPts = [];
        botPts = [];
      };

      for (let u = -halfDiag; u <= halfDiag; u += stepU) {
        const px = midX + u * cos - v * sin;
        const py = midY + u * sin + v * cos;
        if (px < 0 || py < 0 || px > outW || py > outH) {
          flushRibbon();
          continue;
        }
        const sx = (px / outW) * (width - 1);
        const sy = (py / outH) * (height - 1);
        const m = sampleBilinear(mask, width, height, sx, sy);
        if (m < 0.35) {
          flushRibbon();
          continue;
        }
        const darkness = (1 - sampleBilinear(enhanced, width, height, sx, sy)) * m;
        if (darkness < 0.08) {
          flushRibbon();
          continue;
        }
        const hw = maxHalfW * Math.pow(clamp((darkness - 0.05) / 0.95, 0.06, 1), 0.85);
        topPts.push([px - sin * hw, py + cos * hw]);
        botPts.push([px + sin * hw, py - cos * hw]);
      }
      flushRibbon();
    }
  } else {
    // poster-blocks：三階構成高反差平塗色塊（行程合併壓縮向量數）
    const cell = Math.max(4.5, minOut * 0.0085 * scale);
    const cols = Math.ceil(outW / cell);
    const rows = Math.ceil(outH / cell);

    for (let ry = 0; ry < rows; ry++) {
      let runTone = 0;
      let runStart = 0;

      const commitRun = (endCol) => {
        if (runTone === 0 || endCol <= runStart) return;
        const fill =
          runTone === 3 ? palette.ink : runTone === 2 ? palette.midtone : palette.accent;
        rects.push({
          x: runStart * cell,
          y: ry * cell,
          w: (endCol - runStart) * cell + 0.5,
          h: cell + 0.5,
          fill,
        });
      };

      for (let cx = 0; cx <= cols; cx++) {
        let tone = 0;
        if (cx < cols) {
          const px = (cx + 0.5) * cell;
          const py = (ry + 0.5) * cell;
          const sx = (px / outW) * (width - 1);
          const sy = (py / outH) * (height - 1);
          const m = sampleBilinear(mask, width, height, sx, sy);
          if (m >= 0.4) {
            const d = 1 - sampleBilinear(enhanced, width, height, sx, sy);
            if (d > 0.68) tone = 3;
            else if (d > 0.44) tone = 2;
            else if (d > 0.3 && (cx + ry) % 2 === 0) tone = 1;
          }
        }
        if (tone !== runTone) {
          commitRun(cx);
          runTone = tone;
          runStart = cx;
        }
      }
    }
  }

  // 梯度追蹤雙層錯位版畫輪廓線
  const edgePolylines = extractEdgePolylines(gx, gy, gradMag, mask, width, height, outW, outH);
  const redOffsetPx = minOut * 0.0085 * clamp(config.redOffset ?? 0.55, 0, 1.5);

  return {
    silhouettes,
    circles,
    polygons,
    rects,
    edgePolylines,
    redOffset: {
      dx: Math.cos(rotRad) * redOffsetPx,
      dy: Math.sin(rotRad) * redOffsetPx,
    },
    edgeStrokeWidth: Math.max(1.2, minOut * 0.0026),
  };
}
