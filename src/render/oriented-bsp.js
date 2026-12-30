/**
 * 方案 B：主軸旋轉空間分割構成（Oriented BSP）極限優化版
 * 核心演算法升級：
 * 1. 預計算交錯結構張量 Float32Array(N*4) -> 消滅內層重複 Math.hypot 開根號
 * 2. 原地像素桶分區（Int32Array [start, end)）-> 徹底消除 BBox 重掃與點在多邊形內測試（O(1) 像素歸屬）
 * 3. 雙向誤差單輪抽樣挑選 ＋ 父節點差值快算（Subtraction Trick，僅累加較小子節點）
 * 4. 延遲字串化（僅於最終葉節點輸出 hex，並保留數值 RGB 供 WebGL2 單次 Draw Call 零解析繪製）
 */

function clipPolygon(poly, ox, oy, nx, ny) {
  const pos = [], neg = [];
  for (let i = 0, n = poly.length; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n];
    const da = (a[0] - ox) * nx + (a[1] - oy) * ny;
    const db = (b[0] - ox) * nx + (b[1] - oy) * ny;
    if (da >= 0) pos.push(a);
    if (da <= 0) neg.push(a);
    if ((da > 0 && db < 0) || (da < 0 && db > 0)) {
      const t = da / (da - db);
      const pt = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      pos.push(pt); neg.push(pt);
    }
  }
  return [pos, neg];
}

function polyArea(poly) {
  let a = 0;
  for (let i = 0, n = poly.length; i < n; i++) {
    const p = poly[i], q = poly[(i + 1) % n];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a) * 0.5;
}

class MaxHeap {
  constructor() { this.h = []; }
  get size() { return this.h.length; }
  push(v) {
    const h = this.h; h.push(v);
    for (let i = h.length - 1; i > 0;) {
      const p = (i - 1) >> 1;
      if (h[p].score >= h[i].score) break;
      const t = h[p]; h[p] = h[i]; h[i] = t; i = p;
    }
  }
  pop() {
    const h = this.h;
    if (!h.length) return null;
    const top = h[0], last = h.pop();
    if (h.length) {
      h[0] = last;
      for (let i = 0, n = h.length; ;) {
        let l = (i << 1) + 1, r = l + 1, m = i;
        if (l < n && h[l].score > h[m].score) m = l;
        if (r < n && h[r].score > h[m].score) m = r;
        if (m === i) break;
        const t = h[i]; h[i] = h[m]; h[m] = t; i = m;
      }
    }
    return top;
  }
}

const toHex = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');

/** 執行高精度 Oriented BSP（支援獨立 rgba 輸入供 Node 基準測試或瀏覽器 img 輸入） */
export function runOrientedBSPFromRgba(rgba, w, h, outW, outH, maxPolys = 3400) {
  const t0 = performance.now();
  const N = w * h;
  const rgba32 = new Uint32Array(rgba.buffer, rgba.byteOffset, N);
  const luma = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const v = rgba32[i];
    luma[i] = (0.2126 * (v & 255) + 0.7152 * ((v >> 8) & 255) + 0.0722 * ((v >> 16) & 255)) * (1 / 255);
  }

  // 交錯結構張量 [jxx, jxy, jyy, gw]（16 Bytes/px，單次快取行載入，零重複開根號）
  const st = new Float32Array(N * 4);
  for (let y = 1; y < h - 1; y++) {
    const rm = (y - 1) * w, r0 = y * w, rp = (y + 1) * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = r0 + x, o = idx << 2;
      const dx = (3 * luma[rm + x + 1] + 10 * luma[r0 + x + 1] + 3 * luma[rp + x + 1]
                - 3 * luma[rm + x - 1] - 10 * luma[r0 + x - 1] - 3 * luma[rp + x - 1]) * 0.0625;
      const dy = (3 * luma[rp + x - 1] + 10 * luma[rp + x] + 3 * luma[rp + x + 1]
                - 3 * luma[rm + x - 1] - 10 * luma[rm + x] - 3 * luma[rm + x + 1]) * 0.0625;
      st[o] = dx * dx; st[o + 1] = dx * dy; st[o + 2] = dy * dy; st[o + 3] = 0.06 + Math.hypot(dx, dy);
    }
  }

  const idxBuf = new Int32Array(N);
  for (let i = 0; i < N; i++) idxBuf[i] = i;

  const makeNode = (poly, start, end, depth, area, S) => {
    const cnt = end - start;
    if (!cnt) return { poly, start, end, depth, cnt: 0, area, S, meanA: 0, variance: 0, score: 0, mr: 0, mg: 0, mb: 0, ox: 0, oy: 0, nx: 1, ny: 0, gcx: 0, gcy: 0 };
    const inv = 1 / cnt;
    const mr = S[0] * inv, mg = S[1] * inv, mb = S[2] * inv;
    const variance = Math.max(0, S[4] * inv - mr * mr) * 0.30
                   + Math.max(0, S[5] * inv - mg * mg) * 0.59
                   + Math.max(0, S[6] * inv - mb * mb) * 0.11;
    const phi = 0.5 * Math.atan2(2 * S[8], S[7] - S[9]);
    return {
      poly, start, end, depth, cnt, area, S,
      meanA: S[3] * inv, variance,
      score: Math.pow(area, 0.92) * variance,
      mr, mg, mb,
      ox: S[12] > 1e-4 ? S[10] / S[12] : S[13] * inv,
      oy: S[12] > 1e-4 ? S[11] / S[12] : S[14] * inv,
      nx: Math.cos(phi), ny: Math.sin(phi),
      gcx: S[13] * inv, gcy: S[14] * inv,
    };
  };

  function sumRange(start, end) {
    let sr = 0, sg = 0, sb = 0, sa = 0, sr2 = 0, sg2 = 0, sb2 = 0;
    let jxx = 0, jxy = 0, jyy = 0, wcx = 0, wcy = 0, wSum = 0, cx = 0, cy = 0;
    for (let k = start; k < end; k++) {
      const idx = idxBuf[k], v = rgba32[idx];
      const r = v & 255, g = (v >> 8) & 255, b = (v >> 16) & 255, a = v >>> 24;
      const y = (idx / w) | 0, x = idx - y * w;
      const px = x + 0.5, py = y + 0.5;
      sr += r; sg += g; sb += b; sa += a;
      sr2 += r * r; sg2 += g * g; sb2 += b * b;
      const o = idx << 2, gw = st[o + 3];
      jxx += st[o]; jxy += st[o + 1]; jyy += st[o + 2];
      wcx += px * gw; wcy += py * gw; wSum += gw; cx += px; cy += py;
    }
    return [sr, sg, sb, sa, sr2, sg2, sb2, jxx, jxy, jyy, wcx, wcy, wSum, cx, cy];
  }

  function pickCut(cur) {
    const { start, end, ox, oy, nx, ny } = cur;
    const cnt = end - start;
    const step = cnt > 256 ? (cnt >> 8) : 1;
    const nx2 = -ny, ny2 = nx;
    let c1p = 0, r1p = 0, g1p = 0, b1p = 0, r21p = 0, g21p = 0, b21p = 0;
    let c1n = 0, r1n = 0, g1n = 0, b1n = 0, r21n = 0, g21n = 0, b21n = 0;
    let c2p = 0, r2p = 0, g2p = 0, b2p = 0, r22p = 0, g22p = 0, b22p = 0;
    let c2n = 0, r2n = 0, g2n = 0, b2n = 0, r22n = 0, g22n = 0, b22n = 0;
    for (let k = start; k < end; k += step) {
      const idx = idxBuf[k];
      const y = (idx / w) | 0, x = idx - y * w;
      const dx = x + 0.5 - ox, dy = y + 0.5 - oy;
      const v = rgba32[idx];
      const r = v & 255, g = (v >> 8) & 255, b = (v >> 16) & 255;
      const rr = r * r, gg = g * g, bb = b * b;
      if (dx * nx + dy * ny >= 0) { c1p++; r1p += r; g1p += g; b1p += b; r21p += rr; g21p += gg; b21p += bb; }
      else { c1n++; r1n += r; g1n += g; b1n += b; r21n += rr; g21n += gg; b21n += bb; }
      if (dx * nx2 + dy * ny2 >= 0) { c2p++; r2p += r; g2p += g; b2p += b; r22p += rr; g22p += gg; b22p += bb; }
      else { c2n++; r2n += r; g2n += g; b2n += b; r22n += rr; g22n += gg; b22n += bb; }
    }
    const sse = (c, s1, s2, s3, q1, q2, q3) => c
      ? (Math.max(0, q1 - s1 * s1 / c) * 0.30 + Math.max(0, q2 - s2 * s2 / c) * 0.59 + Math.max(0, q3 - s3 * s3 / c) * 0.11)
      : 1e18;
    const minC = Math.max(2, (cnt / step) * 0.12);
    const l1 = (c1p >= minC && c1n >= minC) ? sse(c1p, r1p, g1p, b1p, r21p, g21p, b21p) + sse(c1n, r1n, g1n, b1n, r21n, g21n, b21n) : Infinity;
    const l2 = (c2p >= minC && c2n >= minC) ? sse(c2p, r2p, g2p, b2p, r22p, g22p, b22p) + sse(c2n, r2n, g2n, b2n, r22n, g22n, b22n) : Infinity;
    if (l1 === Infinity && l2 === Infinity) return null;
    return l1 <= l2 ? [ox, oy, nx, ny] : [ox, oy, nx2, ny2];
  }

  const minArea = Math.max(5, N * 0.000024);
  const heap = new MaxHeap();
  const leaves = [];
  const rootPoly = [[0, 0], [w, 0], [w, h], [0, h]];
  heap.push(makeNode(rootPoly, 0, N, 0, N, sumRange(0, N)));

  while (heap.size > 0 && heap.size + leaves.length < maxPolys) {
    const cur = heap.pop();
    if (cur.area < minArea * 2.0 || cur.variance < 9 || cur.depth >= 20 || cur.cnt < 6) {
      leaves.push(cur); continue;
    }

    let cut = pickCut(cur);
    let p1, p2, a1 = 0, a2 = 0;
    if (cut) {
      [p1, p2] = clipPolygon(cur.poly, cut[0], cut[1], cut[2], cut[3]);
      a1 = p1.length >= 3 ? polyArea(p1) : 0;
      a2 = p2.length >= 3 ? polyArea(p2) : 0;
    }
    if (!cut || a1 < minArea || a2 < minArea || a1 < cur.area * 0.12 || a2 < cur.area * 0.12) {
      let minX = w, minY = h, maxX = 0, maxY = 0;
      for (const [px, py] of cur.poly) {
        if (px < minX) minX = px; if (px > maxX) maxX = px;
        if (py < minY) minY = py; if (py > maxY) maxY = py;
      }
      cut = [cur.gcx, cur.gcy, (maxX - minX) >= (maxY - minY) ? 1 : 0, (maxX - minX) >= (maxY - minY) ? 0 : 1];
      [p1, p2] = clipPolygon(cur.poly, cut[0], cut[1], cut[2], cut[3]);
      a1 = p1.length >= 3 ? polyArea(p1) : 0;
      a2 = p2.length >= 3 ? polyArea(p2) : 0;
      if (a1 < minArea || a2 < minArea || a1 < cur.area * 0.12 || a2 < cur.area * 0.12) {
        leaves.push(cur); continue;
      }
    }

    const [ox, oy, nx, ny] = cut;
    let i = cur.start, j = cur.end - 1;
    while (i <= j) {
      const idx = idxBuf[i];
      const y = (idx / w) | 0, x = idx - y * w;
      if ((x + 0.5 - ox) * nx + (y + 0.5 - oy) * ny >= 0) i++;
      else { idxBuf[i] = idxBuf[j]; idxBuf[j] = idx; j--; }
    }
    const mid = i;
    // 差值快算：僅累加較小的子集合，另一半由父節點 O(1) 減法求得
    let S1, S2;
    if (mid - cur.start <= cur.end - mid) {
      S1 = sumRange(cur.start, mid);
      S2 = new Array(15);
      for (let k = 0; k < 15; k++) S2[k] = cur.S[k] - S1[k];
    } else {
      S2 = sumRange(mid, cur.end);
      S1 = new Array(15);
      for (let k = 0; k < 15; k++) S1[k] = cur.S[k] - S2[k];
    }
    heap.push(makeNode(p1, cur.start, mid, cur.depth + 1, a1, S1));
    heap.push(makeNode(p2, mid, cur.end, cur.depth + 1, a2, S2));
  }
  while (heap.size > 0) leaves.push(heap.pop());

  const sx = outW / w, sy = outH / h;
  const shapes = [];
  for (const nd of leaves) {
    if (nd.meanA < 115 || nd.poly.length < 3) continue;
    const { mr, mg, mb } = nd;
    shapes.push({
      rgb: [Math.max(0, Math.min(1, mr / 255)), Math.max(0, Math.min(1, mg / 255)), Math.max(0, Math.min(1, mb / 255))],
      fill: `#${toHex(mr)}${toHex(mg)}${toHex(mb)}`,
      stroke: `#${toHex(mr * 0.92)}${toHex(mg * 0.92)}${toHex(mb * 0.93)}`,
      points: nd.poly.map(([x, y]) => [+(x * sx).toFixed(1), +(y * sy).toFixed(1)]),
    });
  }
  return { width: outW, height: outH, shapes, totalMs: performance.now() - t0 };
}

export function runOrientedBSP(img, outW, outH, maxPolys = 3400) {
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  if (!(iw > 0 && ih > 0)) return { width: outW, height: outH, shapes: [], totalMs: 0 };
  const r = Math.min(1, 520 / Math.max(iw, ih));
  const w = Math.max(64, Math.round(iw * r));
  const h = Math.max(64, Math.round(ih * r));
  const off = document.createElement('canvas');
  off.width = w; off.height = h;
  const octx = off.getContext('2d', { willReadFrequently: true });
  octx.drawImage(img, 0, 0, w, h);
  return runOrientedBSPFromRgba(octx.getImageData(0, 0, w, h).data, w, h, outW, outH, maxPolys);
}

export function exportBSPToSvg(scene) {
  const { width: w, height: h, shapes } = scene;
  const sw = Math.max(0.5, Math.min(w, h) * 0.0005).toFixed(2);
  const polys = shapes
    .map((s) => `<polygon points="${s.points.map(([x, y]) => `${x},${y}`).join(' ')}" fill="${s.fill}" stroke="${s.stroke}" stroke-width="${sw}"/>`)
    .join('\n  ');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" shape-rendering="geometricPrecision">\n  ${polys}\n</svg>`;
}
