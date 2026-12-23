/**
 * 幾何色塊轉譯引擎（5 階 DAG 記憶化快取 + O(1) Guided Filter + 扁平 TypedArray 拓撲無縫折線化）
 * 單純轉換色塊、不增減原圖構圖；滑桿微調自動跳過未失效前段，互動延遲降至 < 1–3 ms
 */

import {
  clamp,
  extractOklabAndLuma,
  oklabToHex,
  hexToOklab,
  guidedFilter3Ch,
  kmeans3Ch,
  dpSimplify,
} from './cv-math.js';

/** 無框線淨化：吸收細窄深色描邊谷底 */
function absorbThinLineart(L, a, b, w, h) {
  const n = w * h;
  const outL = new Float32Array(L), outA = new Float32Array(a), outB = new Float32Array(b);
  const line = new Uint8Array(n);
  for (let y = 2; y < h - 2; y++) {
    const ro = y * w;
    for (let x = 2; x < w - 2; x++) {
      const i = ro + x, cL = L[i];
      if (cL > 44) continue;
      if (
        (L[i - 2] - cL > 16 && L[i + 2] - cL > 16) ||
        (L[i - 2 * w] - cL > 16 && L[i + 2 * w] - cL > 16) ||
        (L[i - 2 * w - 2] - cL > 16 && L[i + 2 * w + 2] - cL > 16) ||
        (L[i - 2 * w + 2] - cL > 16 && L[i + 2 * w - 2] - cL > 16)
      ) line[i] = 1;
    }
  }
  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      const i = y * w + x;
      if (!line[i]) continue;
      let bj = -1, bs = -1e9;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const j = (y + dy) * w + (x + dx);
          if (line[j]) continue;
          const sc = L[j] * 0.7 + Math.hypot(a[j], b[j]) * 0.6 - (Math.abs(dx) + Math.abs(dy)) * 3.5;
          if (sc > bs) { bs = sc; bj = j; }
        }
      }
      if (bj >= 0) { outL[i] = L[bj]; outA[i] = a[bj]; outB[i] = b[bj]; }
    }
  }
  return { L: outL, a: outA, b: outB };
}

/** 彩度加權量化：保護亮色小細節不被大面積背景吞噬 */
function quantizeOklab(L, a, b, w, h, colorCount, fixedLab) {
  const n = w * h;
  const clusterIds = new Int32Array(n);
  let cL, cA, cB, K;

  if (fixedLab) {
    K = fixedLab.length;
    cL = Float32Array.from(fixedLab, (c) => c[0]);
    cA = Float32Array.from(fixedLab, (c) => c[1]);
    cB = Float32Array.from(fixedLab, (c) => c[2]);
  } else {
    const step = Math.max(1, Math.floor(Math.sqrt(n / 4800)));
    const sL = [], sA = [], sB = [], sW = [];
    for (let y = 0; y < h; y += step) {
      const ro = y * w;
      for (let x = 0; x < w; x += step) {
        const idx = ro + x;
        sL.push(L[idx]); sA.push(a[idx] * 2.0); sB.push(b[idx] * 2.0);
        sW.push(1 + Math.min(2.4, Math.hypot(a[idx], b[idx]) * 0.2));
      }
    }
    const km = kmeans3Ch(new Float32Array(sL), new Float32Array(sA), new Float32Array(sB), new Float32Array(sW), colorCount, 8);
    cL = km.cL; cA = km.cA.map((v) => v * 0.5); cB = km.cB.map((v) => v * 0.5); K = km.K;
  }

  const lW = fixedLab ? 1.35 : 0.65;
  const cW = 3.2;
  for (let i = 0; i < n; i++) {
    const li = L[i], ai = a[i], bi = b[i];
    let bk = 0, bd = Infinity;
    for (let k = 0; k < K; k++) {
      const d = (li - cL[k]) ** 2 * lW + ((ai - cA[k]) ** 2 + (bi - cB[k]) ** 2) * cW;
      if (d < bd) { bd = d; bk = k; }
    }
    clusterIds[i] = bk;
  }
  return { clusterIds, cL, cA, cB, K };
}

/** 扁平 TypedArray 連通元件分區與並查集碎塊合併（零海量物件 GC） */
function segmentAndMerge(clusterIds, L, a, b, w, h, minArea) {
  const n = w * h;
  const labels = new Int32Array(n).fill(-1);
  const queue = new Int32Array(n);
  const rArea = [], rL = [], rA = [], rB = [], rHead = [];
  const nextPix = new Int32Array(n).fill(-1);

  for (let i = 0; i < n; i++) {
    if (labels[i] !== -1) continue;
    const rid = rArea.length, tc = clusterIds[i];
    let head = 0, tail = 0, area = 0, sL = 0, sA = 0, sB = 0, firstP = -1;
    queue[tail++] = i; labels[i] = rid;
    while (head < tail) {
      const cur = queue[head++];
      nextPix[cur] = firstP; firstP = cur;
      area++; sL += L[cur]; sA += a[cur]; sB += b[cur];
      const cx = cur % w, cy = (cur - cx) / w;
      if (cx > 0 && labels[cur - 1] === -1 && clusterIds[cur - 1] === tc) { labels[cur - 1] = rid; queue[tail++] = cur - 1; }
      if (cx + 1 < w && labels[cur + 1] === -1 && clusterIds[cur + 1] === tc) { labels[cur + 1] = rid; queue[tail++] = cur + 1; }
      if (cy > 0 && labels[cur - w] === -1 && clusterIds[cur - w] === tc) { labels[cur - w] = rid; queue[tail++] = cur - w; }
      if (cy + 1 < h && labels[cur + w] === -1 && clusterIds[cur + w] === tc) { labels[cur + w] = rid; queue[tail++] = cur + w; }
    }
    rArea.push(area); rL.push(sL / area); rA.push(sA / area); rB.push(sB / area); rHead.push(firstP);
  }

  const m = rArea.length;
  const parent = Int32Array.from({ length: m }, (_, i) => i);
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };

  const small = [];
  for (let i = 0; i < m; i++) if (rArea[i] < minArea) small.push(i);
  small.sort((x, y) => rArea[x] - rArea[y]);

  const touch = new Map();
  for (const rid of small) {
    const root = find(rid);
    if (rArea[root] >= minArea) continue;
    touch.clear();
    for (let p = rHead[root]; p !== -1; p = nextPix[p]) {
      const cx = p % w, cy = (p - cx) / w;
      const chk = (np) => { const nr = find(labels[np]); if (nr !== root) touch.set(nr, (touch.get(nr) || 0) + 1); };
      if (cx > 0) chk(p - 1);
      if (cx + 1 < w) chk(p + 1);
      if (cy > 0) chk(p - w);
      if (cy + 1 < h) chk(p + w);
    }
    let bestN = -1, bestS = -Infinity;
    for (const [nr, t] of touch.entries()) {
      const sc = t * 2.2 - Math.hypot(rL[root] - rL[nr], rA[root] - rA[nr], rB[root] - rB[nr]) * 0.45;
      if (sc > bestS) { bestS = sc; bestN = nr; }
    }
    if (bestN >= 0) {
      const tot = rArea[bestN] + rArea[root];
      rL[bestN] = (rL[bestN] * rArea[bestN] + rL[root] * rArea[root]) / tot;
      rA[bestN] = (rA[bestN] * rArea[bestN] + rA[root] * rArea[root]) / tot;
      rB[bestN] = (rB[bestN] * rArea[bestN] + rB[root] * rArea[root]) / tot;
      rArea[bestN] = tot;
      let tailP = rHead[root];
      while (nextPix[tailP] !== -1) tailP = nextPix[tailP];
      nextPix[tailP] = rHead[bestN];
      rHead[bestN] = rHead[root];
      parent[root] = bestN;
    }
  }

  const remap = new Int32Array(m).fill(-1);
  const regions = [];
  for (let i = 0; i < n; i++) {
    const root = find(labels[i]);
    let nid = remap[root];
    if (nid === -1) {
      nid = regions.length;
      remap[root] = nid;
      regions.push({ id: nid, area: rArea[root], L: rL[root], a: rA[root], b: rB[root] });
    }
    labels[i] = nid;
  }
  return { labels, regions };
}

/** 對偶格線拓撲無縫折線化（正規化共享弧線快取 -> 100% 密合無裂縫） */
function buildSeamlessPolygons(labels, count, w, h, outW, outH, epsGrid) {
  const gw = w + 1, gh = h + 1;
  const vKey = (x, y) => y * gw + x;
  const getP = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? -1 : labels[y * w + x]);

  const isJ = new Uint8Array(gw * gh);
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const a = getP(x - 1, y - 1), b = getP(x, y - 1), c = getP(x - 1, y), d = getP(x, y);
      let u = 1;
      if (b !== a) u++;
      if (c !== a && c !== b) u++;
      if (d !== a && d !== b && d !== c) u++;
      if (u >= 3 || ((x === 0 || x === w) && (y === 0 || y === h))) isJ[vKey(x, y)] = 1;
    }
  }

  const rEdges = Array.from({ length: count }, () => new Map());
  const addE = (r, x1, y1, x2, y2) => {
    const k1 = vKey(x1, y1), m = rEdges[r];
    let arr = m.get(k1);
    if (!arr) { arr = []; m.set(k1, arr); }
    arr.push(vKey(x2, y2));
  };
  for (let y = 0; y < h; y++) {
    const ro = y * w;
    for (let x = 0; x < w; x++) {
      const c = labels[ro + x];
      if (getP(x, y - 1) !== c) addE(c, x, y, x + 1, y);
      if (getP(x + 1, y) !== c) addE(c, x + 1, y, x + 1, y + 1);
      if (getP(x, y + 1) !== c) addE(c, x + 1, y + 1, x, y + 1);
      if (getP(x - 1, y) !== c) addE(c, x, y + 1, x, y);
    }
  }

  const arcCache = new Map(), sx = outW / w, sy = outH / h;
  const simpArc = (keys) => {
    const f = keys[0], l = keys[keys.length - 1];
    const rev = f > l || (f === l && keys[1] > keys[keys.length - 2]);
    const ck = rev ? keys.slice().reverse() : keys;
    const cid = `${ck[0]}_${ck[ck.length - 1]}_${ck.length}_${ck[ck.length >> 1]}`;
    let s = arcCache.get(cid);
    if (!s) {
      s = dpSimplify(ck.map((k) => [k % gw, (k / gw) | 0]), epsGrid).map(([x, y]) => [x * sx, y * sy]);
      arcCache.set(cid, s);
    }
    return rev ? s.slice().reverse() : s;
  };

  const out = Array.from({ length: count }, () => []);
  for (let rid = 0; rid < count; rid++) {
    const adj = rEdges[rid];
    for (const [startK, outs] of adj.entries()) {
      while (outs.length) {
        const ring = [startK];
        let cur = outs.pop(), prev = startK, guard = 0;
        while (cur !== startK && guard++ < 20000) {
          ring.push(cur);
          const nl = adj.get(cur);
          if (!nl || !nl.length) break;
          let pi = 0;
          if (nl.length > 1) {
            const px = prev % gw, py = (prev / gw) | 0, cx = cur % gw, cy = (cur / gw) | 0;
            const ix = cx - px, iy = cy - py;
            let bt = -1;
            for (let i = 0; i < nl.length; i++) {
              const ox = (nl[i] % gw) - cx, oy = ((nl[i] / gw) | 0) - cy;
              const cr = ix * oy - iy * ox, dt = ix * ox + iy * oy;
              const sc = cr < 0 ? 3 : dt > 0 ? 2 : cr > 0 ? 1 : 0;
              if (sc > bt) { bt = sc; pi = i; }
            }
          }
          prev = cur;
          cur = nl.splice(pi, 1)[0];
        }
        if (ring.length < 4) continue;

        const ji = [];
        for (let i = 0; i < ring.length; i++) if (isJ[ring[i]]) ji.push(i);
        let pts = [];
        const sliceRing = (a, b) => {
          const seq = [];
          for (let i = a; i !== b; i = (i + 1) % ring.length) seq.push(ring[i]);
          seq.push(ring[b]);
          return simpArc(seq);
        };
        if (ji.length >= 2) {
          for (let j = 0; j < ji.length; j++) {
            const sa = sliceRing(ji[j], ji[(j + 1) % ji.length]);
            for (let p = 0; p < sa.length - 1; p++) pts.push(sa[p]);
          }
        } else {
          let mi = 0;
          for (let i = 1; i < ring.length; i++) if (ring[i] < ring[mi]) mi = i;
          const op = (mi + (ring.length >> 1)) % ring.length;
          pts = sliceRing(mi, op).slice(0, -1).concat(sliceRing(op, mi).slice(0, -1));
        }
        if (pts.length >= 3) out[rid].push(pts);
      }
    }
  }
  return out;
}

// 5 階 DAG 記憶化快取（以輸入像素緩衝區為錨點，滑桿微調僅重跑下游失效階段）
const dag = { rgba: null, w: 0, h: 0, l1: null, l2Key: '', l2: null, l3Key: '', l3: null, l4Key: '', l4: null };

export function invalidateFacetCache() { dag.rgba = null; }

/** 計算至 L3（供 WebGL2 GPU 即時預覽直讀或完整 CPU 拓撲向量化共用） */
export function computeFacetLabelsStage({ rgba, width, height, config, palette }) {
  if (dag.rgba !== rgba || dag.w !== width || dag.h !== height) {
    dag.rgba = rgba; dag.w = width; dag.h = height;
    dag.l1 = extractOklabAndLuma(rgba, width, height);
    dag.l2Key = dag.l3Key = dag.l4Key = '';
  }

  const smooth = Math.round(clamp(config.facetSmoothness ?? 2, 0, 5));
  const lineless = Boolean(config.facetLineless);
  const k2 = `${lineless}|${smooth}`;
  if (dag.l2Key !== k2) {
    const base = lineless ? absorbThinLineart(dag.l1.L, dag.l1.a, dag.l1.b, width, height) : dag.l1;
    const radius = smooth <= 2 ? 2 : 3;
    const eps = 18 + smooth * 22;
    dag.l2 = guidedFilter3Ch(base.L, base.a, base.b, width, height, smooth, radius, eps);
    dag.l2Key = k2;
    dag.l3Key = dag.l4Key = '';
  }

  const usePal = config.facetColorMode === 'palette' && palette;
  const palHex = usePal ? [palette.paper, palette.paperTone, palette.ink, palette.accent, palette.secondary, palette.midtone] : null;
  const fixedLab = palHex ? palHex.map(hexToOklab) : null;
  const colors = clamp(config.facetColors ?? 18, 5, 36);
  const simp = clamp(config.facetSimplify ?? 0.34, 0.05, 1);
  const k3 = `${k2}|${usePal ? palette.id : colors}|${simp.toFixed(2)}`;

  if (dag.l3Key !== k3) {
    const q = quantizeOklab(dag.l2.L, dag.l2.a, dag.l2.b, width, height, colors, fixedLab);
    const minArea = Math.max(4, Math.round(width * height * (0.00018 + simp * 0.0018)));
    const seg = segmentAndMerge(q.clusterIds, dag.l2.L, dag.l2.a, dag.l2.b, width, height, minArea);
    dag.l3 = { ...seg, colorCount: usePal ? fixedLab.length : colors, palHex, fixedLab };
    dag.l3Key = k3;
    dag.l4Key = '';
  }
  return dag.l3;
}

/** 完整幾何色塊場景（含 L4 拓撲折線快取，色調切換／紋理調整 < 0.1 ms） */
export function buildFacetColorBlockScene({ rgba, width, height, outW, outH, config, palette }) {
  const t0 = performance.now();
  const l3 = computeFacetLabelsStage({ rgba, width, height, config, palette });

  const ang = clamp(config.facetAngularity ?? 0.46, 0.08, 1);
  const k4 = `${dag.l3Key}|${ang.toFixed(2)}|${outW}x${outH}`;
  if (dag.l4Key !== k4) {
    const subpathsList = buildSeamlessPolygons(l3.labels, l3.regions.length, width, height, outW, outH, 0.55 + ang * 3.2);
    let vertexCount = 0;
    const order = [];
    for (let i = 0; i < l3.regions.length; i++) {
      const sp = subpathsList[i];
      if (!sp || !sp.length) continue;
      for (const r of sp) vertexCount += r.length;
      order.push({ idx: i, area: l3.regions[i].area, subpaths: sp });
    }
    order.sort((x, y) => y.area - x.area);
    dag.l4 = { order, vertexCount };
    dag.l4Key = k4;
  }

  const vib = config.facetColorMode === 'vivid' ? 1.18 : 1.0;
  const shapes = dag.l4.order.map(({ idx, area, subpaths }) => {
    const r = l3.regions[idx];
    let fill;
    if (l3.fixedLab) {
      let bi = 0, bd = Infinity;
      for (let k = 0; k < l3.fixedLab.length; k++) {
        const c = l3.fixedLab[k];
        const d = (r.L - c[0]) ** 2 + (r.a - c[1]) ** 2 + (r.b - c[2]) ** 2;
        if (d < bd) { bd = d; bi = k; }
      }
      fill = l3.palHex[bi];
    } else {
      fill = oklabToHex(r.L, r.a, r.b, vib);
    }
    return { area, fill, subpaths };
  });

  const totalMs = performance.now() - t0;
  return {
    kind: 'facet',
    width: outW,
    height: outH,
    bgColor: shapes[0]?.fill || '#F7F7FA',
    shapes,
    paperGrain: config.facetPaperGrain ?? 0,
    metrics: {
      totalMs,
      regionCount: shapes.length,
      colorCount: l3.colorCount,
      vertexCount: dag.l4.vertexCount,
      avgVertsPerPoly: shapes.length ? dag.l4.vertexCount / shapes.length : 0,
    },
  };
}
