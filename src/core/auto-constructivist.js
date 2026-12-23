/**
 * 零參數自動構成主義幾何色塊引擎 — Round 4
 * 核心升級：
 * 1. 精準 OKLab 膚色色相錐（涵蓋冷紫光冷粉臉與暖膚臉，嚴格排除金髮／黃橘氣球誤殺）
 * 2. 多輪保邊導向平塗 + 1px 細描邊銳利收縮（清除漸層雜訊，鎖住手指、皇冠、格子裙與鋼架銳邊）
 * 3. 區域鄰接圖迭代無臉化（保護所有頭髮與大配件，精準消除雙眼、瞳孔、嘴巴、腮紅與耳麥）
 * 4. 共享弧線固定端點 Laplacian 平滑 -> 弧長自適應 Douglas-Peucker 折線化（消滅像素樓梯，呈現鋼筆直切向量質感）
 */

import {
  clamp,
  extractOklabAndLuma,
  oklabToHex,
  guidedFilter3Ch,
  boxBlur1Ch,
  dpSimplify,
} from './cv-math.js';

/** 嚴格 OKLab 動漫膚色判定（涵蓋冷粉肌、奶油白肌、暖粉肌，徹底排除金髮、黃橘飾品與純白布料） */
function isSkinColor(L, a, b) {
  if (L < 67 || L > 97.5) return false;
  if (a < 1.2 || a > 11.5) return false;
  if (b < -1.2 || b > 9.6) return false;
  const c = Math.hypot(a, b);
  if (c < 1.8 || c > 11.8) return false;
  // 金髮／橘黃氣球特徵為 b 明顯大於 a；真實膚色黃度不超過紅度 1.28 倍
  return b <= a * 1.28 + 1.4;
}

/** 0. 透明背景邊緣色彩外擴（避免後續濾波將透明空值滲色為黑邊或白邊） */
function bleedOpaqueIntoTransparent(L, a, b, opaqueMask, w, h, passes = 6) {
  const n = w * h;
  let filled = Uint8Array.from(opaqueMask);
  let sumL = 0, sumA = 0, sumB = 0, cnt = 0;
  for (let i = 0; i < n; i++) {
    if (filled[i]) { sumL += L[i]; sumA += a[i]; sumB += b[i]; cnt++; }
  }
  const avgL = cnt ? sumL / cnt : 50;
  const avgA = cnt ? sumA / cnt : 0;
  const avgB = cnt ? sumB / cnt : 0;

  let nextFilled = new Uint8Array(n);
  for (let p = 0; p < passes; p++) {
    nextFilled.set(filled);
    let any = false;
    for (let y = 0; y < h; y++) {
      const ro = y * w;
      for (let x = 0; x < w; x++) {
        const i = ro + x;
        if (filled[i]) continue;
        let sL = 0, sA = 0, sB = 0, k = 0;
        if (x > 0 && filled[i - 1]) { sL += L[i - 1]; sA += a[i - 1]; sB += b[i - 1]; k++; }
        if (x + 1 < w && filled[i + 1]) { sL += L[i + 1]; sA += a[i + 1]; sB += b[i + 1]; k++; }
        if (y > 0 && filled[i - w]) { sL += L[i - w]; sA += a[i - w]; sB += b[i - w]; k++; }
        if (y + 1 < h && filled[i + w]) { sL += L[i + w]; sA += a[i + w]; sB += b[i + w]; k++; }
        if (k > 0) {
          L[i] = sL / k; a[i] = sA / k; b[i] = sB / k;
          nextFilled[i] = 1; any = true;
        }
      }
    }
    const swap = filled; filled = nextFilled; nextFilled = swap;
    if (!any) break;
  }
  for (let i = 0; i < n; i++) {
    if (!filled[i]) { L[i] = avgL; a[i] = avgA; b[i] = avgB; }
  }
}

/** 1. 保膚清透校色 + 溫和邊緣階躍銳化 */
function gradeAndSharpen(L, a, b, w, h, opaqueMask = null) {
  const n = w * h;
  const step = Math.max(1, (n / 4096) | 0);
  const sL = [];
  let sumC = 0, cnt = 0;
  for (let i = 0; i < n; i += step) {
    if (opaqueMask && !opaqueMask[i]) continue;
    sL.push(L[i]);
    sumC += Math.hypot(a[i], b[i]);
    cnt++;
  }
  if (!cnt) {
    for (let i = 0; i < n; i++) {
      if (opaqueMask && !opaqueMask[i]) continue;
      sL.push(L[i]);
      sumC += Math.hypot(a[i], b[i]);
      cnt++;
    }
  }
  sL.sort((x, y) => x - y);
  const p02 = sL[(sL.length * 0.02) | 0] ?? 8;
  const p50 = sL[(sL.length * 0.5) | 0] ?? 62;
  const p99 = sL[Math.min(sL.length - 1, (sL.length * 0.99) | 0)] ?? 98;
  const meanC = sumC / Math.max(1, cnt);

  const darkCut = p02 > 14 ? (p02 - 10) * 0.52 : 0;
  const invSpan = 100 / Math.max(45, p99 - darkCut);
  const chromaBoost = clamp(1.16 + (11.5 - meanC) * 0.022, 1.1, 1.34);
  const midCurve = p50 > 72 ? 0.2 : 0.12;

  const blurL = boxBlur1Ch(L, w, h, 2);
  const oL = new Float32Array(n), oA = new Float32Array(n), oB = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const sharpL = clamp(L[i] + 0.32 * (L[i] - blurL[i]), 0, 100);
    let nl = clamp((sharpL - darkCut) * invSpan, 0, 100);
    const t = nl * 0.01;
    nl = clamp((t * t * (3 - 2 * t) * midCurve + t * (1 - midCurve)) * 100, 0, 100);

    const ai = a[i], bi = b[i], c = Math.hypot(ai, bi);
    if (isSkinColor(nl, ai, bi)) {
      oL[i] = clamp(nl + (94.5 - nl) * 0.22, 0, 97.5);
      oA[i] = ai * 0.82;
      oB[i] = Math.max(1.2, bi * 0.85 + 0.6);
    } else {
      const wg = nl > 92 && c < 3.6 ? 0.45 : 1.0;
      const g = 1 + (chromaBoost - 1) * wg;
      oL[i] = nl;
      oA[i] = clamp(ai * g, -36, 36);
      oB[i] = clamp(bi * g, -36, 36);
    }
  }
  return { L: oL, a: oA, b: oB };
}

/** 2. 極細 1px 描邊銳利收縮 */
function collapseMicroOutline(L, a, b, w, h, opaqueMask = null) {
  const n = w * h;
  const oL = new Float32Array(L), oA = new Float32Array(a), oB = new Float32Array(b);
  for (let y = 1; y < h - 1; y++) {
    const ro = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = ro + x;
      if (opaqueMask && !opaqueMask[i]) continue;
      const cL = L[i];
      if (cL > 50) continue;
      let bestP = -1, bestDrop = 16;
      for (const [p1, p2] of [[i - 1, i + 1], [i - w, i + w], [i - w - 1, i + w + 1], [i - w + 1, i + w - 1]]) {
        if (opaqueMask && (!opaqueMask[p1] || !opaqueMask[p2])) continue;
        const drop = Math.min(L[p1], L[p2]) - cL;
        if (drop > bestDrop) { bestDrop = drop; bestP = L[p1] >= L[p2] ? p1 : p2; }
      }
      if (bestP >= 0) { oL[i] = L[bestP]; oA[i] = a[bestP]; oB[i] = b[bestP]; }
    }
  }
  return { L: oL, a: oA, b: oB };
}

/** 3. Felzenszwalb-Style 圖論區域平塗分割（O(E) 計數排序 + 鄰接色面整併 + 透明遮罩隔離） */
function graphBasedFlatSegment(L, a, b, w, h, kThreshold, minArea, mergeDelta, opaqueMask = null) {
  const n = w * h;
  const maxEdges = (w - 1) * h + w * (h - 1);
  const BUCKETS = 512;
  const uArr = new Int32Array(maxEdges), vArr = new Int32Array(maxEdges), wArr = new Uint16Array(maxEdges);
  const counts = new Int32Array(BUCKETS);

  let ei = 0;
  const pushEdge = (u, v) => {
    const dist = Math.hypot(L[u] - L[v], (a[u] - a[v]) * 2.5, (b[u] - b[v]) * 2.5);
    const bi = clamp((dist * 6.0) | 0, 0, BUCKETS - 1);
    uArr[ei] = u; vArr[ei] = v; wArr[ei] = bi;
    counts[bi]++; ei++;
  };
  for (let y = 0; y < h; y++) {
    const ro = y * w;
    for (let x = 0; x < w; x++) {
      const i = ro + x;
      if (opaqueMask && !opaqueMask[i]) continue;
      if (x + 1 < w && (!opaqueMask || opaqueMask[i + 1])) pushEdge(i, i + 1);
      if (y + 1 < h && (!opaqueMask || opaqueMask[i + w])) pushEdge(i, i + w);
    }
  }
  const edgeCount = ei;

  const offsets = new Int32Array(BUCKETS);
  let acc = 0;
  for (let i = 0; i < BUCKETS; i++) { offsets[i] = acc; acc += counts[i]; }
  const order = new Int32Array(edgeCount);
  const cur = new Int32Array(offsets);
  for (let i = 0; i < edgeCount; i++) order[cur[wArr[i]]++] = i;

  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const size = new Int32Array(n).fill(1);
  const thresh = new Float32Array(n).fill(kThreshold);
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };

  for (let k = 0; k < edgeCount; k++) {
    const idx = order[k], ru = find(uArr[idx]), rv = find(vArr[idx]);
    if (ru === rv) continue;
    const wv = wArr[idx] / 6.0;
    if (wv <= thresh[ru] && wv <= thresh[rv]) {
      const [big, sm] = size[ru] >= size[rv] ? [ru, rv] : [rv, ru];
      parent[sm] = big; size[big] += size[sm]; thresh[big] = wv + kThreshold / size[big];
    }
  }
  for (let k = 0; k < edgeCount; k++) {
    const idx = order[k], ru = find(uArr[idx]), rv = find(vArr[idx]);
    if (ru !== rv && (size[ru] < minArea || size[rv] < minArea)) {
      const [big, sm] = size[ru] >= size[rv] ? [ru, rv] : [rv, ru];
      parent[sm] = big; size[big] += size[sm];
    }
  }

  const remap = new Int32Array(n).fill(-1);
  const sL = [], sA = [], sB = [], rArea = [];
  const labels = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    if (opaqueMask && !opaqueMask[i]) continue;
    const r = find(i);
    if (opaqueMask && size[r] < minArea) continue; // 濾除漂浮在透明背景中的微塵噪點
    let id = remap[r];
    if (id === -1) { id = rArea.length; remap[r] = id; sL.push(0); sA.push(0); sB.push(0); rArea.push(0); }
    labels[i] = id; sL[id] += L[i]; sA[id] += a[i]; sB[id] += b[i]; rArea[id]++;
  }

  const m = rArea.length;
  const rL = new Float32Array(m), rA = new Float32Array(m), rB = new Float32Array(m);
  for (let i = 0; i < m; i++) { rL[i] = sL[i] / rArea[i]; rA[i] = sA[i] / rArea[i]; rB[i] = sB[i] / rArea[i]; }

  const rPar = Int32Array.from({ length: m }, (_, i) => i);
  const rSz = Int32Array.from(rArea);
  const rFind = (x) => { while (rPar[x] !== x) { rPar[x] = rPar[rPar[x]]; x = rPar[x]; } return x; };

  for (let y = 0; y < h; y++) {
    const ro = y * w;
    for (let x = 0; x < w; x++) {
      const i = ro + x;
      if (labels[i] < 0) continue;
      const a0 = rFind(labels[i]);
      const tryM = (j) => {
        if (labels[j] < 0) return;
        const b0 = rFind(labels[j]);
        if (a0 === b0) return;
        const d = Math.hypot(rL[a0] - rL[b0], (rA[a0] - rA[b0]) * 2.5, (rB[a0] - rB[b0]) * 2.5);
        if (d < mergeDelta) {
          const [big, sm] = rSz[a0] >= rSz[b0] ? [a0, b0] : [b0, a0];
          const tot = rSz[big] + rSz[sm];
          rL[big] = (rL[big] * rSz[big] + rL[sm] * rSz[sm]) / tot;
          rA[big] = (rA[big] * rSz[big] + rA[sm] * rSz[sm]) / tot;
          rB[big] = (rB[big] * rSz[big] + rB[sm] * rSz[sm]) / tot;
          rSz[big] = tot; rPar[sm] = big;
        }
      };
      if (x + 1 < w) tryM(i + 1);
      if (y + 1 < h) tryM(i + w);
    }
  }

  const fMap = new Int32Array(m).fill(-1);
  const regions = [];
  for (let i = 0; i < n; i++) {
    if (labels[i] < 0) continue;
    const root = rFind(labels[i]);
    let nid = fMap[root];
    if (nid === -1) { nid = regions.length; fMap[root] = nid; regions.push({ id: nid, area: rSz[root], L: rL[root], a: rA[root], b: rB[root] }); }
    labels[i] = nid;
  }
  return { labels, regions };
}

/** 4. 區域鄰接圖精準無臉化（嚴格膚色錐 + 6 輪迭代吸收眼／嘴／腮紅／耳麥，絕不碰金髮與服裝） */
function absorbFaceOnRegionGraph(labels, regions, w, h) {
  const n = w * h;
  const m = regions.length;
  const isSkin = new Uint8Array(m);

  for (let i = 0; i < m; i++) {
    const r = regions[i];
    if (isSkinColor(r.L, r.a, r.b)) isSkin[i] = 1;
  }

  const adj = Array.from({ length: m }, () => new Map());
  const perim = new Int32Array(m);
  const minX = new Int32Array(m).fill(w), maxX = new Int32Array(m);
  const minY = new Int32Array(m).fill(h), maxY = new Int32Array(m);

  const addAdj = (u, v) => {
    adj[u].set(v, (adj[u].get(v) || 0) + 1);
    adj[v].set(u, (adj[v].get(u) || 0) + 1);
  };
  for (let y = 0; y < h; y++) {
    const ro = y * w;
    for (let x = 0; x < w; x++) {
      const i = ro + x, c = labels[i];
      if (c < 0) continue;
      if (x < minX[c]) minX[c] = x; if (x > maxX[c]) maxX[c] = x;
      if (y < minY[c]) minY[c] = y; if (y > maxY[c]) maxY[c] = y;
      if (x + 1 < w) {
        const r = labels[i + 1];
        if (r !== c) { if (r >= 0) { addAdj(c, r); perim[r]++; } perim[c]++; }
      } else perim[c]++;
      if (y + 1 < h) {
        const d = labels[i + w];
        if (d !== c) { if (d >= 0) { addAdj(c, d); perim[d]++; } perim[c]++; }
      } else perim[c]++;
      if (x === 0 || labels[i - 1] < 0) perim[c]++;
      if (y === 0 || labels[i - w] < 0) perim[c]++;
    }
  }

  const sPar = Int32Array.from({ length: m }, (_, i) => i);
  const sArea = Int32Array.from(regions, (r) => r.area);
  const sFind = (x) => { while (sPar[x] !== x) { sPar[x] = sPar[sPar[x]]; x = sPar[x]; } return x; };

  for (let u = 0; u < m; u++) {
    if (!isSkin[u]) continue;
    for (const v of adj[u].keys()) {
      if (!isSkin[v]) continue;
      // 僅合併色差溫和之相鄰膚色塊（避免跨過極深陰影誤併他物）
      if (Math.abs(regions[u].L - regions[v].L) > 18) continue;
      const ru = sFind(u), rv = sFind(v);
      if (ru !== rv) {
        const [big, sm] = sArea[ru] >= sArea[rv] ? [ru, rv] : [rv, ru];
        sPar[sm] = big; sArea[big] += sArea[sm];
      }
    }
  }

  const hostColor = new Map();
  for (let i = 0; i < m; i++) {
    if (!isSkin[i]) continue;
    const root = sFind(i);
    if (!hostColor.has(root)) hostColor.set(root, { sumW: 0, L: 0, a: 0, b: 0, minX: w, maxX: 0, minY: h, maxY: 0 });
    const hc = hostColor.get(root);
    const r = regions[i];
    const wgt = r.area * (r.L > 80 ? 2.4 : 0.7);
    hc.sumW += wgt; hc.L += r.L * wgt; hc.a += r.a * wgt; hc.b += r.b * wgt;
    if (minX[i] < hc.minX) hc.minX = minX[i]; if (maxX[i] > hc.maxX) hc.maxX = maxX[i];
    if (minY[i] < hc.minY) hc.minY = minY[i]; if (maxY[i] > hc.maxY) hc.maxY = maxY[i];
  }
  for (const hc of hostColor.values()) {
    hc.L = clamp(hc.L / hc.sumW + 4.0, 85, 97.4);
    hc.a = clamp((hc.a / hc.sumW) * 0.65, 1.0, 4.8);
    hc.b = clamp((hc.b / hc.sumW) * 0.72 + 1.0, 2.2, 6.2);
  }

  // 鎖定初始真實膚色面積，防止多輪迭代滾雪球誤吞粉紅洋裝／金髮（最多 3 跳：膚色 -> 眼白/眼線 -> 虹膜 -> 瞳孔）
  const origSkinArea = Int32Array.from(sArea);
  const absorbedBy = new Int32Array(m).fill(-1);
  const absDepth = new Uint8Array(m);
  const hasAbsorbed = new Uint8Array(m);
  const skinOrAbs = (id) => isSkin[id] === 1 || absorbedBy[id] !== -1;
  const hostOf = (id) => (isSkin[id] ? sFind(id) : absorbedBy[id]);

  for (let iter = 1; iter <= 4; iter++) {
    let changed = false;
    const toAbsorb = [];
    for (let u = 0; u < m; u++) {
      if (skinOrAbs(u)) continue;
      if (regions[u].area > n * 0.014) continue;

      let skinTouch = 0;
      let directRealSkinTouch = 0;
      const hostTouch = new Map();
      for (const [v, len] of adj[u].entries()) {
        if (skinOrAbs(v) && absDepth[v] < iter) {
          skinTouch += len;
          if (isSkin[v]) directRealSkinTouch += len;
          const hr = hostOf(v);
          hostTouch.set(hr, (hostTouch.get(hr) || 0) + len);
        }
      }
      if (!skinTouch) continue;

      let domHost = -1, bestT = 0;
      for (const [hr, len] of hostTouch.entries()) if (len > bestT) { bestT = len; domHost = hr; }
      const hc = hostColor.get(domHost);
      const baseArea = origSkinArea[domHost];
      if (!hc || baseArea < Math.max(120, n * 0.00045)) continue;

      const pad = 8;
      const insideBox =
        minX[u] >= hc.minX - pad && maxX[u] <= hc.maxX + pad &&
        minY[u] >= hc.minY - pad && maxY[u] <= hc.maxY + pad;
      const enc = skinTouch / Math.max(1, perim[u]);
      const relArea = regions[u].area / baseArea;

      const validDepth = iter === 1 ? directRealSkinTouch > 0 : enc >= 0.45;
      if (validDepth && relArea < 0.34 && ((insideBox && enc >= 0.4) || enc >= 0.6)) {
        toAbsorb.push([u, domHost]);
      }
    }
    for (const [u, domHost] of toAbsorb) {
      absorbedBy[u] = domHost;
      absDepth[u] = iter;
      hasAbsorbed[domHost] = 1;
      changed = true;
    }
    if (!changed) break;
  }

  // 關鍵保護：僅對「確實吸收了五官之臉龐超區域」統一平塗為奶油純膚面；手掌、手指縫、鎖骨、雙腿完全保留立體光影分面！
  const finalMap = new Int32Array(m);
  for (let i = 0; i < m; i++) {
    if (absorbedBy[i] !== -1) {
      finalMap[i] = absorbedBy[i];
    } else if (isSkin[i]) {
      const hr = sFind(i), hc = hostColor.get(hr);
      finalMap[i] = hasAbsorbed[hr] && hc && Math.abs(regions[i].L - hc.L) < 14 ? hr : i;
    } else {
      finalMap[i] = i;
    }
  }

  const remap = new Int32Array(m).fill(-1);
  const newRegions = [];
  for (let i = 0; i < n; i++) {
    if (labels[i] < 0) continue;
    const target = finalMap[labels[i]];
    let nid = remap[target];
    if (nid === -1) {
      nid = newRegions.length;
      remap[target] = nid;
      const hc = hostColor.get(target);
      if (hc && isSkin[target] && hasAbsorbed[target]) {
        newRegions.push({ id: nid, area: 0, L: hc.L, a: hc.a, b: hc.b });
      } else {
        const r = regions[target];
        newRegions.push({ id: nid, area: 0, L: r.L, a: r.a, b: r.b });
      }
    }
    labels[i] = nid;
    newRegions[nid].area++;
  }
  return { labels, regions: newRegions };
}

/** 固定端點共享弧線 Laplacian 平滑（消除像素樓梯鋸齒，維持 100% 密合零裂縫） */
function smoothSharedArc(pts, passes = 2) {
  if (pts.length <= 3) return pts;
  let cur = pts;
  for (let p = 0; p < passes; p++) {
    const next = new Array(cur.length);
    next[0] = cur[0];
    next[cur.length - 1] = cur[cur.length - 1];
    for (let i = 1; i < cur.length - 1; i++) {
      next[i] = [
        cur[i - 1][0] * 0.25 + cur[i][0] * 0.5 + cur[i + 1][0] * 0.25,
        cur[i - 1][1] * 0.25 + cur[i][1] * 0.5 + cur[i + 1][1] * 0.25,
      ];
    }
    cur = next;
  }
  return cur;
}

/** 5. 弧長自適應無縫多邊形化（先弧線平滑再直切，呈現向量鋼筆俐落幾何邊） */
function buildCrispSeamlessPolygons(labels, count, w, h, outW, outH, baseEps) {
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
      if (c < 0) continue;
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
      const rawPts = ck.map((k) => [k % gw, (k / gw) | 0]);
      const smoothed = smoothSharedArc(rawPts, 2);
      const arcEps = ck.length > 75 ? baseEps * 2.0 : ck.length > 26 ? baseEps * 1.2 : baseEps * 0.62;
      s = dpSimplify(smoothed, arcEps).map(([x, y]) => [x * sx, y * sy]);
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
        while (cur !== startK && guard++ < 50000) {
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
          let mi = ji.length === 1 ? ji[0] : 0;
          if (!ji.length) for (let i = 1; i < ring.length; i++) if (ring[i] < ring[mi]) mi = i;
          const op = (mi + (ring.length >> 1)) % ring.length;
          pts = sliceRing(mi, op).slice(0, -1).concat(sliceRing(op, mi).slice(0, -1));
        }
        if (pts.length >= 3) out[rid].push(pts);
      }
    }
  }
  return out;
}

/** 零參數一鍵自動構成主義幾何色塊主入口（支援透明 PNG 無損去背保留與幽靈白邊清零） */
export function runAutoConstructivist(rgba, width, height, outW, outH) {
  const t0 = performance.now();
  const n = width * height;
  const ALPHA_CUT = 128;
  let transparentCount = 0;
  for (let i = 0; i < n; i++) if (rgba[(i << 2) + 3] < ALPHA_CUT) transparentCount++;
  const hasTransparency = transparentCount > 0;
  let opaqueMask = null;

  const raw = extractOklabAndLuma(rgba, width, height);
  if (hasTransparency) {
    opaqueMask = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (rgba[(i << 2) + 3] >= ALPHA_CUT) opaqueMask[i] = 1;
    // 將實體邊緣色外擴進透明區，防止濾波產生黑／白暈邊並徹底消滅去背殘留幽靈白點
    bleedOpaqueIntoTransparent(raw.L, raw.a, raw.b, opaqueMask, width, height, 6);
  }

  // 1. 精準保膚清透校色 + 輕量階躍銳化
  const graded = gradeAndSharpen(raw.L, raw.a, raw.b, width, height, opaqueMask);

  // 2. 極細 1px 描邊銳利收縮
  const clean = collapseMicroOutline(graded.L, graded.a, graded.b, width, height, opaqueMask);

  // 3. 兩輪輕量保邊平塗（抹平柔光漸層，保留所有細部銳邊）
  const flat = guidedFilter3Ch(clean.L, clean.a, clean.b, width, height, 2, 2, 13);

  // 4. 圖論區域平塗分割（透明區隔離且過濾漂浮微塵）
  const minArea = Math.max(10, Math.round(width * height * 0.000032));
  const seg = graphBasedFlatSegment(flat.L, flat.a, flat.b, width, height, 98, minArea, 5.8, opaqueMask);

  // 5. 區域鄰接圖精準無臉化（絕不誤殺金髮與氣球）
  const { labels, regions } = absorbFaceOnRegionGraph(seg.labels, seg.regions, width, height);

  // 6. 共享弧線平滑＋弧長自適應直邊多邊形化
  const baseEps = Math.max(0.85, Math.min(width, height) * 0.0017);
  const subpathsList = buildCrispSeamlessPolygons(labels, regions.length, width, height, outW, outH, baseEps);

  let vertexCount = 0;
  const shapes = [];
  for (let i = 0; i < regions.length; i++) {
    const sp = subpathsList[i];
    if (!sp || !sp.length) continue;
    for (const r of sp) vertexCount += r.length;
    const r = regions[i];
    shapes.push({ area: r.area, fill: oklabToHex(r.L, r.a, r.b, 1.03), subpaths: sp });
  }
  shapes.sort((x, y) => y.area - x.area);

  return {
    kind: 'facet',
    width: outW,
    height: outH,
    bgColor: hasTransparency ? 'transparent' : (shapes[0]?.fill || '#F7F7FA'),
    hasTransparency,
    shapes,
    paperGrain: 0,
    metrics: {
      totalMs: performance.now() - t0,
      regionCount: shapes.length,
      colorCount: regions.length,
      vertexCount,
      avgVertsPerPoly: shapes.length ? vertexCount / shapes.length : 0,
    },
  };
}
