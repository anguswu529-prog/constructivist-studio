/**
 * 幾何色塊轉譯引擎（單純轉換色塊・不增減任何元素）
 * 純數學 5 階段計算機視覺與計算幾何管線：
 * 1. 保邊平塗雙邊濾波（CIE Lab Fast Bilateral Filter）+ 可選無框線暗脊吸收（Lineless Ink Absorption）
 * 2. 彩度加權確定性 Lab K-Means++ 色彩量化（保護亮色配件不被大面積背景吞噬）
 * 3. 連通元件標記 + 最長共享邊界碎塊吞併（消除零碎噪點，留下俐落大色塊）
 * 4. 對偶格線拓撲圖（Crack-Grid Junction Graph）+ 正規方向快取 Douglas-Peucker 共享弧線折線化
 *    -> 保證所有相鄰幾何多邊形 100% 密合零縫隙、支援內洞 evenodd 渲染與純向量 SVG 輸出
 */

import { clamp, extractLabAndLuma } from './cv-math.js';

/** 將 CIE Lab 轉回 sRGB [0..255] hex 色碼（可選清透彩度微調） */
function labToHex(L, a, b, vibrance = 1.0) {
  const sa = a * vibrance;
  const sb = b * vibrance;
  const fy = (L + 16) / 116;
  const fx = sa / 500 + fy;
  const fz = fy - sb / 200;

  const xr = fx ** 3 > 0.008856 ? fx ** 3 : (fx - 16 / 116) / 7.787;
  const yr = L > 7.9996 ? fy ** 3 : L / 903.3;
  const zr = fz ** 3 > 0.008856 ? fz ** 3 : (fz - 16 / 116) / 7.787;

  const x = xr * 0.95047;
  const y = yr;
  const z = zr * 1.08883;

  let rl = x * 3.2404542 - y * 1.5371385 - z * 0.4985314;
  let gl = -x * 0.969266 + y * 1.8760108 + z * 0.041556;
  let bl = x * 0.0556434 - y * 0.2040259 + z * 1.0572252;

  const toSrgb = (v) => {
    const c = clamp(v, 0, 1);
    return Math.round((c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055) * 255);
  };

  const hex = (n) => n.toString(16).padStart(2, '0');
  return `#${hex(toSrgb(rl))}${hex(toSrgb(gl))}${hex(toSrgb(bl))}`;
}

/** 十六進位色碼轉 CIE Lab（用於限定色票映射模式） */
function hexToLab(hexStr) {
  const clean = hexStr.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const { L, a, b: lb } = extractLabAndLuma(new Uint8ClampedArray([r, g, b, 255]), 1, 1);
  return [L[0], a[0], lb[0]];
}

/** 快速邊緣保持雙邊濾波（CIE Lab 空間，消除柔和漸層同時維持刀切般物體邊界） */
function bilateralSmoothLab(L, a, b, width, height, passes, sigmaRange = 14) {
  if (passes <= 0) return { L: new Float32Array(L), a: new Float32Array(a), b: new Float32Array(b) };
  let curL = new Float32Array(L);
  let curA = new Float32Array(a);
  let curB = new Float32Array(b);
  const n = width * height;
  const invTwoRangeSq = 1 / (2 * sigmaRange * sigmaRange);
  const radius = 2;
  const spatial = [1, 0.85, 0.55];

  for (let pass = 0; pass < passes; pass++) {
    const nextL = new Float32Array(n);
    const nextA = new Float32Array(n);
    const nextB = new Float32Array(n);

    for (let y = 0; y < height; y++) {
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(height - 1, y + radius);
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        const cL = curL[idx];
        const cA = curA[idx];
        const cB = curB[idx];

        let wSum = 0;
        let sL = 0;
        let sA = 0;
        let sB = 0;
        const x0 = Math.max(0, x - radius);
        const x1 = Math.min(width - 1, x + radius);

        for (let yy = y0; yy <= y1; yy++) {
          const ro = yy * width;
          const wy = spatial[Math.abs(yy - y)];
          for (let xx = x0; xx <= x1; xx++) {
            const j = ro + xx;
            const dL = curL[j] - cL;
            const dA = curA[j] - cA;
            const dB = curB[j] - cB;
            const rangeW = Math.exp(-(dL * dL + dA * dA + dB * dB) * invTwoRangeSq);
            const w = wy * spatial[Math.abs(xx - x)] * rangeW;
            wSum += w;
            sL += curL[j] * w;
            sA += curA[j] * w;
            sB += curB[j] * w;
          }
        }
        nextL[idx] = sL / wSum;
        nextA[idx] = sA / wSum;
        nextB[idx] = sB / wSum;
      }
    }
    curL = nextL;
    curA = nextA;
    curB = nextB;
  }

  return { L: curL, a: curA, b: curB };
}

/**
 * 無框線淨化（Lineless Ink Absorption）
 * 偵測細窄深色描邊線（比兩側鄰域明顯更暗之細線），以鄰近較亮主色取代，實現純色塊無黑線美學
 */
function absorbThinLineart(L, a, b, width, height) {
  const n = width * height;
  const outL = new Float32Array(L);
  const outA = new Float32Array(a);
  const outB = new Float32Array(b);
  const isLine = new Uint8Array(n);

  for (let y = 2; y < height - 2; y++) {
    const ro = y * width;
    for (let x = 2; x < width - 2; x++) {
      const idx = ro + x;
      const cL = L[idx];
      if (cL > 42) continue; // 僅針對深色描邊線

      // 檢查水平或垂直兩側 2px 是否皆明顯更亮（符合細窄線條谷底特徵）
      const hBright = L[idx - 2] - cL > 18 && L[idx + 2] - cL > 18;
      const vBright = L[idx - 2 * width] - cL > 18 && L[idx + 2 * width] - cL > 18;
      const d1Bright = L[idx - 2 * width - 2] - cL > 18 && L[idx + 2 * width + 2] - cL > 18;
      const d2Bright = L[idx - 2 * width + 2] - cL > 18 && L[idx + 2 * width - 2] - cL > 18;
      if (hBright || vBright || d1Bright || d2Bright) {
        isLine[idx] = 1;
      }
    }
  }

  for (let y = 2; y < height - 2; y++) {
    const ro = y * width;
    for (let x = 2; x < width - 2; x++) {
      const idx = ro + x;
      if (!isLine[idx]) continue;
      // 尋找 5x5 鄰域內最亮且非線條的色塊像素（保留色彩純淨度）
      let bestJ = -1;
      let bestScore = -1;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const j = (y + dy) * width + (x + dx);
          if (isLine[j]) continue;
          const chroma = Math.hypot(a[j], b[j]);
          const score = L[j] * 0.7 + chroma * 0.6 - Math.hypot(dx, dy) * 4;
          if (score > bestScore) {
            bestScore = score;
            bestJ = j;
          }
        }
      }
      if (bestJ >= 0) {
        outL[idx] = L[bestJ];
        outA[idx] = a[bestJ];
        outB[idx] = b[bestJ];
      }
    }
  }

  return { L: outL, a: outA, b: outB };
}

/** 確定性彩度加權 Lab K-Means++ 色彩聚類（保護小面積高彩度亮點配件） */
function quantizeLabColors(L, a, b, width, height, colorCount, fixedPaletteLab = null) {
  const n = width * height;
  const clusterIds = new Int32Array(n);

  // 若使用限定構成主義歷史色票（不增減構圖，僅轉色塊色調）
  if (fixedPaletteLab && fixedPaletteLab.length >= 2) {
    const centers = fixedPaletteLab;
    for (let i = 0; i < n; i++) {
      let bestK = 0;
      let bestD = Infinity;
      const li = L[i];
      const ai = a[i];
      const bi = b[i];
      for (let k = 0; k < centers.length; k++) {
        const c = centers[k];
        // 亮度權重略高以保留明暗立體結構
        const d = (li - c[0]) ** 2 * 1.35 + (ai - c[1]) ** 2 * 0.75 + (bi - c[2]) ** 2 * 0.75;
        if (d < bestD) {
          bestD = d;
          bestK = k;
        }
      }
      clusterIds[i] = bestK;
    }
    return { clusterIds, centers };
  }

  // 等步距採樣以保持毫秒級聚類速度
  const sampleStep = Math.max(1, Math.floor(Math.sqrt(n / 6000)));
  const samples = [];
  const sampleWeights = [];
  for (let y = 0; y < height; y += sampleStep) {
    const ro = y * width;
    for (let x = 0; x < width; x += sampleStep) {
      const idx = ro + x;
      const chroma = Math.hypot(a[idx], b[idx]);
      // 高彩度配件獲得更高權重，防止被純白背景稀釋
      samples.push([L[idx], a[idx], b[idx]]);
      sampleWeights.push(1 + Math.min(2.2, chroma / 28));
    }
  }

  const K = clamp(Math.round(colorCount), 4, Math.min(40, samples.length));
  const centers = [];

  // 確定性最遠點採樣（Farthest-Point Initialization，零隨機性且自動涵蓋所有鮮明跳色）
  // 第一點取最接近中位亮度的像素
  let firstIdx = 0;
  let maxLum = -1;
  for (let i = 0; i < samples.length; i++) {
    if (samples[i][0] > maxLum) {
      maxLum = samples[i][0];
      firstIdx = i;
    }
  }
  centers.push(samples[firstIdx].slice());

  const minDistSq = new Float32Array(samples.length).fill(Infinity);
  for (let k = 1; k < K; k++) {
    const last = centers[k - 1];
    let bestI = 0;
    let bestScore = -1;
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      const d = (s[0] - last[0]) ** 2 + (s[1] - last[1]) ** 2 + (s[2] - last[2]) ** 2;
      if (d < minDistSq[i]) minDistSq[i] = d;
      const score = minDistSq[i] * sampleWeights[i];
      if (score > bestScore) {
        bestScore = score;
        bestI = i;
      }
    }
    centers.push(samples[bestI].slice());
  }

  // 10 輪 Lloyd 迭代精煉質心
  const sumL = new Float64Array(K);
  const sumA = new Float64Array(K);
  const sumB = new Float64Array(K);
  const sumW = new Float64Array(K);

  for (let iter = 0; iter < 10; iter++) {
    sumL.fill(0);
    sumA.fill(0);
    sumB.fill(0);
    sumW.fill(0);
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      let bestK = 0;
      let bestD = Infinity;
      for (let k = 0; k < K; k++) {
        const c = centers[k];
        const d = (s[0] - c[0]) ** 2 + (s[1] - c[1]) ** 2 + (s[2] - c[2]) ** 2;
        if (d < bestD) {
          bestD = d;
          bestK = k;
        }
      }
      const w = sampleWeights[i];
      sumL[bestK] += s[0] * w;
      sumA[bestK] += s[1] * w;
      sumB[bestK] += s[2] * w;
      sumW[bestK] += w;
    }
    for (let k = 0; k < K; k++) {
      if (sumW[k] > 0) {
        centers[k][0] = sumL[k] / sumW[k];
        centers[k][1] = sumA[k] / sumW[k];
        centers[k][2] = sumB[k] / sumW[k];
      }
    }
  }

  // 全像素分配至最近質心
  for (let i = 0; i < n; i++) {
    const li = L[i];
    const ai = a[i];
    const bi = b[i];
    let bestK = 0;
    let bestD = Infinity;
    for (let k = 0; k < K; k++) {
      const c = centers[k];
      const d = (li - c[0]) ** 2 + (ai - c[1]) ** 2 + (bi - c[2]) ** 2;
      if (d < bestD) {
        bestD = d;
        bestK = k;
      }
    }
    clusterIds[i] = bestK;
  }

  return { clusterIds, centers };
}

/** 連通元件標記並將細碎微區依最長共享邊界與色彩近似度吞併至相鄰大色塊 */
function segmentAndMergeRegions(clusterIds, L, a, b, width, height, minAreaPx) {
  const n = width * height;
  const labels = new Int32Array(n).fill(-1);
  const queue = new Int32Array(n);
  const regions = [];

  for (let i = 0; i < n; i++) {
    if (labels[i] !== -1) continue;
    const rid = regions.length;
    const targetCluster = clusterIds[i];
    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    labels[i] = rid;

    let area = 0;
    let sL = 0;
    let sA = 0;
    let sB = 0;
    const pixels = [];

    while (head < tail) {
      const cur = queue[head++];
      pixels.push(cur);
      area++;
      sL += L[cur];
      sA += a[cur];
      sB += b[cur];

      const cx = cur % width;
      const cy = (cur - cx) / width;
      if (cx > 0 && labels[cur - 1] === -1 && clusterIds[cur - 1] === targetCluster) {
        labels[cur - 1] = rid;
        queue[tail++] = cur - 1;
      }
      if (cx + 1 < width && labels[cur + 1] === -1 && clusterIds[cur + 1] === targetCluster) {
        labels[cur + 1] = rid;
        queue[tail++] = cur + 1;
      }
      if (cy > 0 && labels[cur - width] === -1 && clusterIds[cur - width] === targetCluster) {
        labels[cur - width] = rid;
        queue[tail++] = cur - width;
      }
      if (cy + 1 < height && labels[cur + width] === -1 && clusterIds[cur + width] === targetCluster) {
        labels[cur + width] = rid;
        queue[tail++] = cur + width;
      }
    }

    regions.push({
      id: rid,
      area,
      L: sL / area,
      a: sA / area,
      b: sB / area,
      pixels,
      mergedInto: -1,
    });
  }

  // 依面積由小到大吞併碎塊
  const smallIds = regions
    .filter((r) => r.area < minAreaPx)
    .sort((x, y) => x.area - y.area)
    .map((r) => r.id);

  const resolve = (id) => {
    let cur = id;
    while (regions[cur].mergedInto !== -1) cur = regions[cur].mergedInto;
    return cur;
  };

  for (const rid of smallIds) {
    const reg = regions[rid];
    if (reg.mergedInto !== -1 || reg.area >= minAreaPx) continue;

    // 統計鄰居共享邊界長度
    const neighborTouch = new Map();
    for (const p of reg.pixels) {
      const cx = p % width;
      const cy = (p - cx) / width;
      const checkN = (np) => {
        const nid = resolve(labels[np]);
        if (nid !== rid) {
          neighborTouch.set(nid, (neighborTouch.get(nid) || 0) + 1);
        }
      };
      if (cx > 0) checkN(p - 1);
      if (cx + 1 < width) checkN(p + 1);
      if (cy > 0) checkN(p - width);
      if (cy + 1 < height) checkN(p + width);
    }

    if (neighborTouch.size === 0) continue;
    let bestN = -1;
    let bestScore = -Infinity;
    for (const [nid, touch] of neighborTouch.entries()) {
      const nb = regions[nid];
      const colorDist = Math.hypot(reg.L - nb.L, reg.a - nb.a, reg.b - nb.b);
      const score = touch * 2.2 - colorDist * 0.45;
      if (score > bestScore) {
        bestScore = score;
        bestN = nid;
      }
    }

    if (bestN >= 0) {
      const target = regions[bestN];
      const totalArea = target.area + reg.area;
      target.L = (target.L * target.area + reg.L * reg.area) / totalArea;
      target.a = (target.a * target.area + reg.a * reg.area) / totalArea;
      target.b = (target.b * target.area + reg.b * reg.area) / totalArea;
      target.area = totalArea;
      for (const p of reg.pixels) {
        labels[p] = bestN;
        target.pixels.push(p);
      }
      reg.mergedInto = bestN;
      reg.pixels = [];
    }
  }

  // 重新編號為緊密 ID [0..M-1]
  const remap = new Map();
  const finalRegions = [];
  for (let i = 0; i < n; i++) {
    const root = resolve(labels[i]);
    if (!remap.has(root)) {
      const newId = finalRegions.length;
      remap.set(root, newId);
      const r = regions[root];
      finalRegions.push({ id: newId, area: r.area, L: r.L, a: r.a, b: r.b });
    }
    labels[i] = remap.get(root);
  }

  return { labels, regions: finalRegions };
}

/** Douglas-Peucker 折線簡化（保持起終點完全不變，確保相鄰多邊形密合） */
function dpSimplify(points, epsilon) {
  if (points.length <= 2) return points;
  const [x1, y1] = points[0];
  const [x2, y2] = points[points.length - 1];
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;

  let maxD = 0;
  let maxIdx = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const [px, py] = points[i];
    let d;
    if (lenSq < 1e-9) {
      d = Math.hypot(px - x1, py - y1);
    } else {
      const t = clamp(((px - x1) * dx + (py - y1) * dy) / lenSq, 0, 1);
      d = Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
    }
    if (d > maxD) {
      maxD = d;
      maxIdx = i;
    }
  }

  if (maxD > epsilon) {
    const left = dpSimplify(points.slice(0, maxIdx + 1), epsilon);
    const right = dpSimplify(points.slice(maxIdx), epsilon);
    return left.slice(0, -1).concat(right);
  }
  return [points[0], points[points.length - 1]];
}

/**
 * 對偶格線拓撲多邊形重建（Planar Straight-Line Graph）
 * 透過共享弧線正規化快取，讓相鄰色塊邊界 100% 密合無裂縫
 */
function buildSeamlessPolygons(labels, regionCount, width, height, outW, outH, epsilonGrid) {
  const gw = width + 1;
  const gh = height + 1;
  const vKey = (x, y) => y * gw + x;

  const getPixel = (x, y) => (x < 0 || y < 0 || x >= width || y >= height ? -1 : labels[y * width + x]);

  // 1. 找出所有拓撲交點（接觸 >= 3 種區域，或畫布四角）
  const isJunction = new Uint8Array(gw * gh);
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const a = getPixel(x - 1, y - 1);
      const b = getPixel(x, y - 1);
      const c = getPixel(x - 1, y);
      const d = getPixel(x, y);
      // 計算 4 像素中不同 ID 數量
      let uniq = 1;
      if (b !== a) uniq++;
      if (c !== a && c !== b) uniq++;
      if (d !== a && d !== b && d !== c) uniq++;
      const isCorner = (x === 0 || x === width) && (y === 0 || y === height);
      if (uniq >= 3 || isCorner) {
        isJunction[vKey(x, y)] = 1;
      }
    }
  }

  // 2. 為每個區域收集有向邊界裂縫邊（順時針外環 / 逆時針內洞）
  const regionEdges = Array.from({ length: regionCount }, () => new Map());
  const addEdge = (rid, x1, y1, x2, y2) => {
    const k1 = vKey(x1, y1);
    const k2 = vKey(x2, y2);
    const map = regionEdges[rid];
    if (!map.has(k1)) map.set(k1, []);
    map.get(k1).push(k2);
  };

  for (let y = 0; y < height; y++) {
    const ro = y * width;
    for (let x = 0; x < width; x++) {
      const c = labels[ro + x];
      if (getPixel(x, y - 1) !== c) addEdge(c, x, y, x + 1, y);
      if (getPixel(x + 1, y) !== c) addEdge(c, x + 1, y, x + 1, y + 1);
      if (getPixel(x, y + 1) !== c) addEdge(c, x + 1, y + 1, x, y + 1);
      if (getPixel(x - 1, y) !== c) addEdge(c, x, y + 1, x, y);
    }
  }

  // 3. 共享弧線正規化簡化快取（保證 A->B 與 B->A 折線頂點完全互逆）
  const arcCache = new Map();
  const sx = outW / width;
  const sy = outH / height;

  const simplifySharedArc = (keySeq) => {
    const first = keySeq[0];
    const last = keySeq[keySeq.length - 1];
    const mid = keySeq[Math.floor(keySeq.length / 2)];
    const reversed = first > last || (first === last && keySeq[1] > keySeq[keySeq.length - 2]);
    const canonKeys = reversed ? keySeq.slice().reverse() : keySeq;
    const cacheId = `${canonKeys[0]}_${canonKeys[canonKeys.length - 1]}_${canonKeys.length}_${mid}`;

    let simplified = arcCache.get(cacheId);
    if (!simplified) {
      const pts = canonKeys.map((k) => [k % gw, Math.floor(k / gw)]);
      const simpGrid = dpSimplify(pts, epsilonGrid);
      simplified = simpGrid.map(([gx, gy]) => [gx * sx, gy * sy]);
      arcCache.set(cacheId, simplified);
    }
    return reversed ? simplified.slice().reverse() : simplified;
  };

  // 4. 追蹤每個區域的所有封閉環，切分為共享弧線並重建無縫多邊形
  const regionSubpaths = Array.from({ length: regionCount }, () => []);

  for (let rid = 0; rid < regionCount; rid++) {
    const adj = regionEdges[rid];
    for (const [startK, outs] of adj.entries()) {
      while (outs.length > 0) {
        const ring = [startK];
        let cur = outs.pop();
        let prev = startK;

        let guard = 0;
        while (cur !== startK && guard < 20000) {
          ring.push(cur);
          const nextList = adj.get(cur);
          if (!nextList || nextList.length === 0) break;

          // 若交點處有多條出邊，選最右轉（維持簡單無交叉環）
          let pickIdx = 0;
          if (nextList.length > 1) {
            const px = prev % gw;
            const py = Math.floor(prev / gw);
            const cx = cur % gw;
            const cy = Math.floor(cur / gw);
            const inDx = cx - px;
            const inDy = cy - py;
            let bestTurn = -Infinity;
            for (let i = 0; i < nextList.length; i++) {
              const nx = nextList[i] % gw;
              const ny = Math.floor(nextList[i] / gw);
              const outDx = nx - cx;
              const outDy = ny - cy;
              // 順時針右轉優先評分
              const cross = inDx * outDy - inDy * outDx;
              const dot = inDx * outDx + inDy * outDy;
              const score = cross < 0 ? 3 : dot > 0 ? 2 : cross > 0 ? 1 : 0;
              if (score > bestTurn) {
                bestTurn = score;
                pickIdx = i;
              }
            }
          }
          prev = cur;
          cur = nextList.splice(pickIdx, 1)[0];
          guard++;
        }

        if (ring.length < 4) continue;

        // 找出環上的所有 Junction 索引
        const jIndices = [];
        for (let i = 0; i < ring.length; i++) {
          if (isJunction[ring[i]]) jIndices.push(i);
        }

        let finalRingPts = [];
        if (jIndices.length >= 2) {
          for (let j = 0; j < jIndices.length; j++) {
            const aIdx = jIndices[j];
            const bIdx = jIndices[(j + 1) % jIndices.length];
            const arcKeys = [];
            let idx = aIdx;
            while (idx !== bIdx) {
              arcKeys.push(ring[idx]);
              idx = (idx + 1) % ring.length;
            }
            arcKeys.push(ring[bIdx]);
            const simpArc = simplifySharedArc(arcKeys);
            for (let p = 0; p < simpArc.length - 1; p++) {
              finalRingPts.push(simpArc[p]);
            }
          }
        } else {
          // 孤立封閉環（無 3-way 交點）：以最小頂點 key 與其對蹠點切分兩條確定性共享弧線
          let minIdx = 0;
          for (let i = 1; i < ring.length; i++) {
            if (ring[i] < ring[minIdx]) minIdx = i;
          }
          const oppIdx = (minIdx + Math.floor(ring.length / 2)) % ring.length;
          const arc1 = [];
          let idx = minIdx;
          while (idx !== oppIdx) {
            arc1.push(ring[idx]);
            idx = (idx + 1) % ring.length;
          }
          arc1.push(ring[oppIdx]);

          const arc2 = [];
          idx = oppIdx;
          while (idx !== minIdx) {
            arc2.push(ring[idx]);
            idx = (idx + 1) % ring.length;
          }
          arc2.push(ring[minIdx]);

          const s1 = simplifySharedArc(arc1);
          const s2 = simplifySharedArc(arc2);
          finalRingPts = s1.slice(0, -1).concat(s2.slice(0, -1));
        }

        if (finalRingPts.length >= 3) {
          regionSubpaths[rid].push(finalRingPts);
        }
      }
    }
  }

  return regionSubpaths;
}

/**
 * 幾何色塊模式主入口（不增減原圖任何構圖元素）
 * 回傳標準化 FacetScene IR，直接供 Canvas2D 與 100% 純向量 SVG 匯出共用
 */
export function buildFacetColorBlockScene({
  rgba,
  width,
  height,
  outW,
  outH,
  config,
  palette,
}) {
  const t0 = performance.now();
  const lab = extractLabAndLuma(rgba, width, height);

  // 1. 可選無框線淨化（去除原圖描邊黑線）
  let workLab = config.facetLineless
    ? absorbThinLineart(lab.L, lab.a, lab.b, width, height)
    : { L: lab.L, a: lab.a, b: lab.b };

  // 2. 保邊雙邊平塗平滑
  const smoothPasses = Math.round(clamp(config.facetSmoothness ?? 2, 0, 5));
  const sigmaRange = 10 + smoothPasses * 3.5;
  workLab = bilateralSmoothLab(workLab.L, workLab.a, workLab.b, width, height, smoothPasses, sigmaRange);

  // 3. 決定色彩模式（忠實原色 / 清透增豔 / 套用先鋒色票）
  let fixedPaletteLab = null;
  let vibrance = 1.0;
  if (config.facetColorMode === 'vivid') {
    vibrance = 1.18;
  } else if (config.facetColorMode === 'palette' && palette) {
    fixedPaletteLab = [
      palette.paper,
      palette.paperTone,
      palette.ink,
      palette.accent,
      palette.secondary,
      palette.midtone,
    ].map(hexToLab);
  }

  const colorCount = clamp(config.facetColors ?? 18, 5, 36);
  const { clusterIds } = quantizeLabColors(
    workLab.L,
    workLab.a,
    workLab.b,
    width,
    height,
    colorCount,
    fixedPaletteLab
  );

  // 4. 空間連通分區與細碎微塊吞併
  const simpRatio = clamp(config.facetSimplify ?? 0.35, 0.05, 1.0);
  const minAreaPx = Math.max(4, Math.round(width * height * (0.00018 + simpRatio * 0.0018)));
  const { labels, regions } = segmentAndMergeRegions(
    clusterIds,
    workLab.L,
    workLab.a,
    workLab.b,
    width,
    height,
    minAreaPx
  );

  // 5. 拓撲無縫直邊折線多邊形重建
  const angularity = clamp(config.facetAngularity ?? 0.48, 0.08, 1.0);
  const epsilonGrid = 0.55 + angularity * 3.2;
  const subpathsList = buildSeamlessPolygons(
    labels,
    regions.length,
    width,
    height,
    outW,
    outH,
    epsilonGrid
  );

  // 組裝純向量多邊形色塊（依面積由大至小排列，背景色塊墊底）
  const shapes = [];
  let totalVertices = 0;

  for (let i = 0; i < regions.length; i++) {
    const subpaths = subpathsList[i];
    if (!subpaths || subpaths.length === 0) continue;
    const r = regions[i];
    const fill = fixedPaletteLab
      ? (() => {
          // 限定色票模式直接對應最近原色碼，零偏差
          const hexList = [
            palette.paper,
            palette.paperTone,
            palette.ink,
            palette.accent,
            palette.secondary,
            palette.midtone,
          ];
          let bestIdx = 0;
          let bestD = Infinity;
          for (let k = 0; k < fixedPaletteLab.length; k++) {
            const c = fixedPaletteLab[k];
            const d = (r.L - c[0]) ** 2 + (r.a - c[1]) ** 2 + (r.b - c[2]) ** 2;
            if (d < bestD) {
              bestD = d;
              bestIdx = k;
            }
          }
          return hexList[bestIdx];
        })()
      : labToHex(r.L, r.a, r.b, vibrance);

    for (const ring of subpaths) totalVertices += ring.length;
    shapes.push({
      area: r.area,
      fill,
      subpaths,
    });
  }

  shapes.sort((x, y) => y.area - x.area);
  const bgColor = shapes[0]?.fill || '#F7F7FA';
  const totalMs = performance.now() - t0;

  return {
    kind: 'facet',
    width: outW,
    height: outH,
    bgColor,
    shapes,
    paperGrain: config.facetPaperGrain ?? 0,
    metrics: {
      totalMs,
      regionCount: shapes.length,
      colorCount: fixedPaletteLab ? fixedPaletteLab.length : colorCount,
      vertexCount: totalVertices,
      avgVertsPerPoly: shapes.length ? totalVertices / shapes.length : 0,
    },
  };
}
