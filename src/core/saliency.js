/**
 * 純數學前景主體顯著性分離引擎（零 AI 模型）
 * 結合：邊界先驗 CIE Lab 聚類色彩距離 + 多尺度中央周圍 DoG 顯著性 +
 * 梯度結構能量 + Otsu 自適應雙門檻 + 形態學閉合與最大連通主體淨化
 */

import {
  clamp,
  separableGaussianBlur,
  otsuThreshold,
  morphologicalClean,
  distanceTransform2D,
  normalizeRobust,
} from './cv-math.js';

/** 確定性 3-Means 聚類提取頂、左、右三邊背景主色（CIE Lab，排除常承載主體立足點之底邊） */
function clusterBorderBackground(L, a, b, width, height) {
  const borderPixels = [];
  const bandX = Math.max(2, Math.floor(width * 0.055));
  const bandY = Math.max(2, Math.floor(height * 0.055));
  const stride = Math.max(1, Math.floor(Math.min(width, height) / 90));

  for (let y = 0; y < height; y += stride) {
    const isTop = y < bandY;
    for (let x = 0; x < width; x += stride) {
      if (isTop || x < bandX || x >= width - bandX) {
        const idx = y * width + x;
        borderPixels.push([L[idx], a[idx], b[idx]]);
      }
    }
  }

  if (borderPixels.length < 3) {
    return [[50, 0, 0]];
  }

  // 依亮度排序取 15%、50%、85% 分位點作為確定性初始質心（零隨機性）
  const sorted = borderPixels.slice().sort((p, q) => p[0] - q[0]);
  const K = 3;
  const centers = [
    sorted[Math.floor(sorted.length * 0.15)].slice(),
    sorted[Math.floor(sorted.length * 0.5)].slice(),
    sorted[Math.floor(sorted.length * 0.85)].slice(),
  ];

  // 8 輪確定性 Lloyd 迭代
  for (let iter = 0; iter < 8; iter++) {
    const sumL = [0, 0, 0];
    const sumA = [0, 0, 0];
    const sumB = [0, 0, 0];
    const cnt = [0, 0, 0];

    for (let i = 0; i < borderPixels.length; i++) {
      const p = borderPixels[i];
      let bestK = 0;
      let bestD = Infinity;
      for (let k = 0; k < K; k++) {
        const c = centers[k];
        const d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2;
        if (d < bestD) {
          bestD = d;
          bestK = k;
        }
      }
      sumL[bestK] += p[0];
      sumA[bestK] += p[1];
      sumB[bestK] += p[2];
      cnt[bestK]++;
    }

    for (let k = 0; k < K; k++) {
      if (cnt[k] > 0) {
        centers[k][0] = sumL[k] / cnt[k];
        centers[k][1] = sumA[k] / cnt[k];
        centers[k][2] = sumB[k] / cnt[k];
      }
    }
  }

  return centers;
}

/** 連通元件過濾：保留核心主體，剔除邊緣碎屑 */
function filterConnectedComponents(binaryMask, width, height) {
  const n = width * height;
  const labels = new Int32Array(n);
  const queue = new Int32Array(n);
  const comps = [];
  let nextLabel = 1;

  for (let i = 0; i < n; i++) {
    if (binaryMask[i] !== 1 || labels[i] !== 0) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    labels[i] = nextLabel;

    let area = 0;
    let sumX = 0;
    let sumY = 0;
    let touchesBorder = 0;

    while (head < tail) {
      const cur = queue[head++];
      const cx = cur % width;
      const cy = (cur - cx) / width;
      area++;
      sumX += cx;
      sumY += cy;
      if (cx === 0 || cx === width - 1 || cy === 0 || cy === height - 1) {
        touchesBorder++;
      }

      // 4-鄰域擴張
      if (cx > 0 && binaryMask[cur - 1] === 1 && labels[cur - 1] === 0) {
        labels[cur - 1] = nextLabel;
        queue[tail++] = cur - 1;
      }
      if (cx + 1 < width && binaryMask[cur + 1] === 1 && labels[cur + 1] === 0) {
        labels[cur + 1] = nextLabel;
        queue[tail++] = cur + 1;
      }
      if (cy > 0 && binaryMask[cur - width] === 1 && labels[cur - width] === 0) {
        labels[cur - width] = nextLabel;
        queue[tail++] = cur - width;
      }
      if (cy + 1 < height && binaryMask[cur + width] === 1 && labels[cur + width] === 0) {
        labels[cur + width] = nextLabel;
        queue[tail++] = cur + width;
      }
    }

    const meanX = sumX / area / width;
    const meanY = sumY / area / height;
    const distFromCenter = Math.hypot(meanX - 0.5, meanY - 0.5);
    const score = area * (1.25 - 0.7 * distFromCenter) * (1 - 0.35 * Math.min(1, touchesBorder / (width + height)));

    comps.push({ label: nextLabel, area, score });
    nextLabel++;
  }

  if (comps.length === 0) return binaryMask;
  comps.sort((x, y) => y.score - x.score);
  const topScore = comps[0].score;
  const keep = new Set([comps[0].label]);

  for (let i = 1; i < comps.length; i++) {
    if (comps[i].score >= topScore * 0.16 && comps[i].area >= n * 0.008) {
      keep.add(comps[i].label);
    }
  }

  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (keep.has(labels[i])) out[i] = 1;
  }
  return out;
}

/** 以 O(WH) 歐氏距離變換實作精確圓盤形態學閉合（縫合受光高光缺口且不放大外輪廓） */
function diskClose(binaryMask, width, height, radius) {
  if (radius < 2) return binaryMask;
  const n = width * height;
  // 1. 圓盤膨脹：距離前景 <= radius 者皆為 1
  const distToFg = distanceTransform2D(binaryMask, width, height);
  const dilatedInv = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    dilatedInv[i] = distToFg[i] <= radius ? 0 : 1;
  }
  // 2. 圓盤侵蝕：距離外部背景 > radius 者保留為 1
  const distToBg = distanceTransform2D(dilatedInv, width, height);
  const closed = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    closed[i] = distToBg[i] > radius ? 1 : 0;
  }
  return closed;
}

/** 拓撲孔洞填充：自左、右、頂三邊及非底撐區域 BFS 標記外部背景，將所有內部空洞補實 */
function fillEnclosedHoles(binaryMask, width, height) {
  const n = width * height;
  const exterior = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;

  const tryPush = (idx) => {
    if (binaryMask[idx] === 0 && exterior[idx] === 0) {
      exterior[idx] = 1;
      queue[tail++] = idx;
    }
  };

  // 偵測底邊是否被前景主體左右包夾（如人像胸肩、建築塔座）
  const botRow = (height - 1) * width;
  let botMinX = width;
  let botMaxX = -1;
  for (let x = 0; x < width; x++) {
    if (binaryMask[botRow + x] === 1) {
      if (x < botMinX) botMinX = x;
      if (x > botMaxX) botMaxX = x;
    }
  }
  const hasBottomBase = botMaxX - botMinX > width * 0.22;

  for (let x = 0; x < width; x++) {
    tryPush(x);
    if (!hasBottomBase || x < botMinX || x > botMaxX) {
      tryPush(botRow + x);
    }
  }
  for (let y = 1; y < height - 1; y++) {
    tryPush(y * width);
    tryPush(y * width + width - 1);
  }

  while (head < tail) {
    const cur = queue[head++];
    const cx = cur % width;
    const cy = (cur - cx) / width;
    if (cx > 0) tryPush(cur - 1);
    if (cx + 1 < width) tryPush(cur + 1);
    if (cy > 0) tryPush(cur - width);
    if (cy + 1 < height) tryPush(cur + width);
  }

  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = exterior[i] === 1 ? 0 : 1;
  }
  return out;
}

/**
 * 計算顯著性圖與前景遮罩
 * @returns {{ saliencyMap, mask, binaryMask, centroid, bbox, coverage, threshold }}
 */
export function computeSubjectSaliency(lab, gradMag, width, height, options = {}) {
  const { cutoutMode = 'auto', saliencyBias = 0 } = options;
  const n = width * height;
  const { L, a, b } = lab;

  // 1. 邊界先驗 Lab 色彩距離
  const bgCenters = clusterBorderBackground(L, a, b, width, height);
  const bgDist = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const li = L[i];
    const ai = a[i];
    const bi = b[i];
    let minD = Infinity;
    for (let k = 0; k < bgCenters.length; k++) {
      const c = bgCenters[k];
      const d = Math.hypot(li - c[0], ai - c[1], bi - c[2]);
      if (d < minD) minD = d;
    }
    // 對數動態壓縮：防止極黑／極彩局部區域壟斷 Otsu 門檻而壓縮中等對比主體（如受光膚色）
    bgDist[i] = Math.log1p(minD / 10);
  }

  // 2. 多尺度中央-周圍高斯差 (DoG) 顯著性
  const sigmaFine = Math.max(1.0, Math.min(width, height) * 0.006);
  const sigmaCoarse = Math.max(8.0, Math.min(width, height) * 0.11);
  const Lf = separableGaussianBlur(L, width, height, sigmaFine);
  const af = separableGaussianBlur(a, width, height, sigmaFine);
  const bf = separableGaussianBlur(b, width, height, sigmaFine);
  const Lc = separableGaussianBlur(L, width, height, sigmaCoarse);
  const ac = separableGaussianBlur(a, width, height, sigmaCoarse);
  const bc = separableGaussianBlur(b, width, height, sigmaCoarse);

  const dogSal = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    dogSal[i] = Math.hypot(Lf[i] - Lc[i], af[i] - ac[i], bf[i] - bc[i]);
  }

  // 3. 局部邊緣結構能量
  const edgeSal = separableGaussianBlur(gradMag, width, height, Math.max(2.0, Math.min(width, height) * 0.015));

  const nBg = normalizeRobust(bgDist, 0.02, 0.98);
  const nDog = normalizeRobust(dogSal, 0.02, 0.98);
  const nEdge = normalizeRobust(edgeSal, 0.02, 0.98);

  // 4. 空間中央偏好與加權融合
  const rawSal = new Float32Array(n);
  for (let y = 0; y < height; y++) {
    const ny = (y / height - 0.5) * 2;
    for (let x = 0; x < width; x++) {
      const nx = (x / width - 0.5) * 2;
      const centerPrior = 0.62 + 0.38 * Math.exp(-0.65 * (nx * nx + ny * ny));
      const idx = y * width + x;
      rawSal[idx] = (0.54 * nBg[idx] + 0.28 * nDog[idx] + 0.18 * nEdge[idx]) * centerPrior;
    }
  }
  const saliencyMap = normalizeRobust(rawSal, 0.02, 0.98);

  // 5. 生成前景遮罩
  const baseThresh = otsuThreshold(saliencyMap);
  const threshold = clamp(baseThresh + saliencyBias * 0.38, 0.08, 0.92);

  let binaryMask = new Uint8Array(n);
  if (cutoutMode === 'full') {
    binaryMask.fill(1);
  } else {
    for (let i = 0; i < n; i++) {
      const fg = saliencyMap[i] >= threshold ? 1 : 0;
      binaryMask[i] = cutoutMode === 'invert' ? 1 - fg : fg;
    }
    binaryMask = morphologicalClean(binaryMask, width, height, 2);
    binaryMask = filterConnectedComponents(binaryMask, width, height);
    if (cutoutMode === 'auto') {
      const closeRadius = Math.max(5, Math.round(Math.min(width, height) * 0.048));
      binaryMask = diskClose(binaryMask, width, height, closeRadius);
      binaryMask = fillEnclosedHoles(binaryMask, width, height);
    }
  }

  // 若遮罩過小（< 3%），自動降級為顯著性前 35% 避免空畫面
  let fgCount = 0;
  for (let i = 0; i < n; i++) fgCount += binaryMask[i];
  if (fgCount < n * 0.03) {
    const fallbackT = Math.max(0.15, threshold * 0.62);
    for (let i = 0; i < n; i++) {
      binaryMask[i] = saliencyMap[i] >= fallbackT ? 1 : 0;
    }
    binaryMask = morphologicalClean(binaryMask, width, height, 1);
  }

  // 軟羽化遮罩（平滑邊緣不產生鋸齒）
  const binaryFloat = new Float32Array(n);
  for (let i = 0; i < n; i++) binaryFloat[i] = binaryMask[i];
  const mask = cutoutMode === 'full' ? binaryFloat : separableGaussianBlur(binaryFloat, width, height, 1.3);

  // 計算主體質心與邊界框
  let wSum = 0;
  let sx = 0;
  let sy = 0;
  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  let covCount = 0;

  for (let y = 0; y < height; y++) {
    const ro = y * width;
    for (let x = 0; x < width; x++) {
      const idx = ro + x;
      const m = mask[idx];
      if (m > 0.35) {
        covCount++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        const w = m * (0.3 + saliencyMap[idx]);
        wSum += w;
        sx += x * w;
        sy += y * w;
      }
    }
  }

  const centroid =
    wSum > 1e-5
      ? { x: sx / wSum / width, y: sy / wSum / height }
      : { x: 0.5, y: 0.5 };

  const bbox =
    covCount > 0
      ? {
          x0: minX / width,
          y0: minY / height,
          x1: maxX / width,
          y1: maxY / height,
        }
      : { x0: 0.15, y0: 0.15, x1: 0.85, y1: 0.85 };

  return {
    saliencyMap,
    mask,
    binaryMask,
    centroid,
    bbox,
    coverage: covCount / n,
    threshold,
  };
}
