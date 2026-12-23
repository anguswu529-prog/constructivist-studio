/**
 * 純數學前景主體顯著性分離引擎（O(1) 降採樣 DoG + 共用三邊聚類 + 圓盤閉合 + 底撐感知拓撲孔洞填充）
 */

import {
  clamp,
  boxBlur1Ch,
  separableGaussianBlur,
  otsuThreshold,
  distanceTransform2D,
  kmeans3Ch,
  normalizeRobust,
} from './cv-math.js';

function clusterTopLeftRightBg(L, a, b, width, height) {
  const bx = Math.max(2, (width * 0.055) | 0);
  const by = Math.max(2, (height * 0.055) | 0);
  const stride = Math.max(1, (Math.min(width, height) / 80) | 0);
  const sL = [], sA = [], sB = [];
  for (let y = 0; y < height; y += stride) {
    const isTop = y < by;
    for (let x = 0; x < width; x += stride) {
      if (isTop || x < bx || x >= width - bx) {
        const idx = y * width + x;
        sL.push(L[idx]); sA.push(a[idx]); sB.push(b[idx]);
      }
    }
  }
  return kmeans3Ch(new Float32Array(sL), new Float32Array(sA), new Float32Array(sB), null, 3, 7);
}

function diskClose(binaryMask, width, height, radius) {
  const n = width * height;
  const dFg = distanceTransform2D(binaryMask, width, height);
  const inv = new Uint8Array(n);
  for (let i = 0; i < n; i++) inv[i] = dFg[i] <= radius ? 0 : 1;
  const dBg = distanceTransform2D(inv, width, height);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = dBg[i] > radius ? 1 : 0;
  return out;
}

function filterAndFillComponents(binaryMask, width, height, fillHoles) {
  const n = width * height;
  const labels = new Int32Array(n);
  const queue = new Int32Array(n);
  const comps = [];
  let nextId = 1;

  for (let i = 0; i < n; i++) {
    if (binaryMask[i] !== 1 || labels[i]) continue;
    let head = 0, tail = 0, area = 0, sx = 0, sy = 0, border = 0;
    queue[tail++] = i;
    labels[i] = nextId;
    while (head < tail) {
      const cur = queue[head++];
      const cx = cur % width, cy = (cur - cx) / width;
      area++; sx += cx; sy += cy;
      if (cx === 0 || cx === width - 1 || cy === 0 || cy === height - 1) border++;
      if (cx > 0 && binaryMask[cur - 1] === 1 && !labels[cur - 1]) { labels[cur - 1] = nextId; queue[tail++] = cur - 1; }
      if (cx + 1 < width && binaryMask[cur + 1] === 1 && !labels[cur + 1]) { labels[cur + 1] = nextId; queue[tail++] = cur + 1; }
      if (cy > 0 && binaryMask[cur - width] === 1 && !labels[cur - width]) { labels[cur - width] = nextId; queue[tail++] = cur - width; }
      if (cy + 1 < height && binaryMask[cur + width] === 1 && !labels[cur + width]) { labels[cur + width] = nextId; queue[tail++] = cur + width; }
    }
    const distC = Math.hypot(sx / area / width - 0.5, sy / area / height - 0.5);
    comps.push({ id: nextId++, area, score: area * (1.25 - 0.7 * distC) * (1 - 0.35 * Math.min(1, border / (width + height))) });
  }

  const kept = new Uint8Array(n);
  if (comps.length) {
    comps.sort((x, y) => y.score - x.score);
    const top = comps[0].score;
    const valid = new Uint8Array(nextId);
    valid[comps[0].id] = 1;
    for (let i = 1; i < comps.length; i++) {
      if (comps[i].score >= top * 0.16 && comps[i].area >= n * 0.008) valid[comps[i].id] = 1;
    }
    for (let i = 0; i < n; i++) if (valid[labels[i]]) kept[i] = 1;
  }
  if (!fillHoles) return kept;

  const closed = diskClose(kept, width, height, Math.max(5, Math.round(Math.min(width, height) * 0.048)));
  const ext = new Uint8Array(n);
  let head = 0, tail = 0;
  const push = (idx) => { if (closed[idx] === 0 && !ext[idx]) { ext[idx] = 1; queue[tail++] = idx; } };

  const botRow = (height - 1) * width;
  let bMin = width, bMax = -1;
  for (let x = 0; x < width; x++) if (closed[botRow + x] === 1) { if (x < bMin) bMin = x; if (x > bMax) bMax = x; }
  const hasBase = bMax - bMin > width * 0.22;

  for (let x = 0; x < width; x++) {
    push(x);
    if (!hasBase || x < bMin || x > bMax) push(botRow + x);
  }
  for (let y = 1; y < height - 1; y++) { push(y * width); push(y * width + width - 1); }

  while (head < tail) {
    const cur = queue[head++];
    const cx = cur % width, cy = (cur - cx) / width;
    if (cx > 0) push(cur - 1);
    if (cx + 1 < width) push(cur + 1);
    if (cy > 0) push(cur - width);
    if (cy + 1 < height) push(cur + width);
  }
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = ext[i] ? 0 : 1;
  return out;
}

export function computeSubjectSaliency(lab, gradMag, width, height, { cutoutMode = 'auto', saliencyBias = 0 } = {}) {
  const n = width * height;
  const { L, a, b } = lab;
  const bg = clusterTopLeftRightBg(L, a, b, width, height);

  const bgDist = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const li = L[i], ai = a[i], bi = b[i];
    let md = Infinity;
    for (let k = 0; k < bg.K; k++) {
      // 將 OKLab a/b 放大 2.8 倍以對齊 CIE Lab 彩度感知距離尺度
      const d = Math.hypot(li - bg.cL[k], (ai - bg.cA[k]) * 2.8, (bi - bg.cB[k]) * 2.8);
      if (d < md) md = d;
    }
    bgDist[i] = Math.log1p(md * 0.14);
  }

  const sCoarse = Math.max(8.0, Math.min(width, height) * 0.11);
  const tmpB = new Float32Array(n);
  const Lf = boxBlur1Ch(L, width, height, 1, new Float32Array(n), tmpB);
  const af = boxBlur1Ch(a, width, height, 1, new Float32Array(n), tmpB);
  const bf = boxBlur1Ch(b, width, height, 1, new Float32Array(n), tmpB);
  const Lc = separableGaussianBlur(L, width, height, sCoarse);
  const ac = separableGaussianBlur(a, width, height, sCoarse);
  const bc = separableGaussianBlur(b, width, height, sCoarse);

  const dogSal = new Float32Array(n);
  for (let i = 0; i < n; i++) dogSal[i] = Math.hypot(Lf[i] - Lc[i], (af[i] - ac[i]) * 2.8, (bf[i] - bc[i]) * 2.8);

  const edgeSal = boxBlur1Ch(gradMag, width, height, Math.max(2, (Math.min(width, height) * 0.016) | 0), new Float32Array(n), tmpB);
  const nBg = normalizeRobust(bgDist), nDog = normalizeRobust(dogSal), nEdge = normalizeRobust(edgeSal);

  const rawSal = new Float32Array(n);
  for (let y = 0; y < height; y++) {
    const ny = (y / height - 0.5) * 2;
    const ro = y * width;
    for (let x = 0; x < width; x++) {
      const nx = (x / width - 0.5) * 2;
      const prior = 0.62 + 0.38 * Math.exp(-0.65 * (nx * nx + ny * ny));
      const idx = ro + x;
      rawSal[idx] = (0.54 * nBg[idx] + 0.28 * nDog[idx] + 0.18 * nEdge[idx]) * prior;
    }
  }
  const saliencyMap = normalizeRobust(rawSal);
  const threshold = clamp(otsuThreshold(saliencyMap) + saliencyBias * 0.38, 0.08, 0.92);

  let binaryMask = new Uint8Array(n);
  if (cutoutMode === 'full') {
    binaryMask.fill(1);
  } else {
    for (let i = 0; i < n; i++) binaryMask[i] = (saliencyMap[i] >= threshold ? 1 : 0) ^ (cutoutMode === 'invert' ? 1 : 0);
    binaryMask = filterAndFillComponents(binaryMask, width, height, cutoutMode === 'auto');
  }

  let fgCnt = 0;
  for (let i = 0; i < n; i++) fgCnt += binaryMask[i];
  if (fgCnt < n * 0.03) {
    const ft = Math.max(0.15, threshold * 0.62);
    for (let i = 0; i < n; i++) binaryMask[i] = saliencyMap[i] >= ft ? 1 : 0;
  }

  const maskF = Float32Array.from(binaryMask);
  const mask = cutoutMode === 'full' ? maskF : separableGaussianBlur(maskF, width, height, 1.2);

  let wSum = 0, sx = 0, sy = 0, minX = width, minY = height, maxX = 0, maxY = 0, cov = 0;
  for (let y = 0; y < height; y++) {
    const ro = y * width;
    for (let x = 0; x < width; x++) {
      const m = mask[ro + x];
      if (m > 0.35) {
        cov++;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        const w = m * (0.3 + saliencyMap[ro + x]);
        wSum += w; sx += x * w; sy += y * w;
      }
    }
  }

  return {
    saliencyMap,
    mask,
    binaryMask,
    centroid: wSum > 1e-5 ? { x: sx / wSum / width, y: sy / wSum / height } : { x: 0.5, y: 0.5 },
    bbox: cov > 0 ? { x0: minX / width, y0: minY / height, x1: maxX / width, y1: maxY / height } : { x0: 0.15, y0: 0.15, x1: 0.85, y1: 0.85 },
    coverage: cov / n,
    threshold,
  };
}
