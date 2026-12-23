/**
 * 純數學電腦視覺基礎算子庫（零外部依賴）
 * 實作：CIE Lab 色彩空間轉換、可分離高斯濾波、Scharr 梯度、結構張量特徵分解、
 * Otsu 最大類間方差門檻、形態學濾波、Felzenszwalb-Huttenlocher O(WH) 精確距離變換
 */

export function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/** 將 RGBA Uint8ClampedArray 轉為 CIE Lab (L, a, b) 與感知亮度 luma [0, 1] */
export function extractLabAndLuma(rgba, width, height) {
  const n = width * height;
  const L = new Float32Array(n);
  const a = new Float32Array(n);
  const b = new Float32Array(n);
  const luma = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const idx = i * 4;
    const sr = rgba[idx] / 255;
    const sg = rgba[idx + 1] / 255;
    const sb = rgba[idx + 2] / 255;

    // BT.709 感知亮度
    luma[i] = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;

    // sRGB -> Linear RGB
    const r = sr <= 0.04045 ? sr / 12.92 : ((sr + 0.055) / 1.055) ** 2.4;
    const g = sg <= 0.04045 ? sg / 12.92 : ((sg + 0.055) / 1.055) ** 2.4;
    const bl = sb <= 0.04045 ? sb / 12.92 : ((sb + 0.055) / 1.055) ** 2.4;

    // Linear RGB -> XYZ (D65 標準光源)
    const x = (r * 0.4124564 + g * 0.3575761 + bl * 0.1804375) / 0.95047;
    const y = r * 0.2126729 + g * 0.7151522 + bl * 0.072175;
    const z = (r * 0.0193339 + g * 0.119192 + bl * 0.9503041) / 1.08883;

    const fx = x > 0.008856 ? Math.cbrt(x) : 7.787 * x + 16 / 116;
    const fy = y > 0.008856 ? Math.cbrt(y) : 7.787 * y + 16 / 116;
    const fz = z > 0.008856 ? Math.cbrt(z) : 7.787 * z + 16 / 116;

    L[i] = 116 * fy - 16;
    a[i] = 500 * (fx - fy);
    b[i] = 200 * (fy - fz);
  }

  return { L, a, b, luma };
}

/** 建立正規化一維高斯核 */
function buildGaussianKernel(sigma) {
  const radius = Math.max(1, Math.ceil(sigma * 2.5));
  const size = radius * 2 + 1;
  const kernel = new Float32Array(size);
  const invTwoSigmaSq = 1 / (2 * sigma * sigma);
  let sum = 0;

  for (let i = -radius; i <= radius; i++) {
    const val = Math.exp(-i * i * invTwoSigmaSq);
    kernel[i + radius] = val;
    sum += val;
  }
  for (let i = 0; i < size; i++) {
    kernel[i] /= sum;
  }
  return { kernel, radius };
}

/** 可分離二維高斯濾波（邊界鏡像夾鉗） */
export function separableGaussianBlur(src, width, height, sigma) {
  if (sigma < 0.35) return new Float32Array(src);
  const { kernel, radius } = buildGaussianKernel(sigma);
  const tmp = new Float32Array(width * height);
  const dst = new Float32Array(width * height);

  // 水平卷積
  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        const sx = clamp(x + k, 0, width - 1);
        acc += src[rowOffset + sx] * kernel[k + radius];
      }
      tmp[rowOffset + x] = acc;
    }
  }

  // 垂直卷積
  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        const sy = clamp(y + k, 0, height - 1);
        acc += tmp[sy * width + x] * kernel[k + radius];
      }
      dst[rowOffset + x] = acc;
    }
  }

  return dst;
}

/** Scharr 3x3 旋轉不變梯度算子 */
export function computeScharrGradients(luma, width, height) {
  const n = width * height;
  const gx = new Float32Array(n);
  const gy = new Float32Array(n);
  const mag = new Float32Array(n);
  const invNorm = 1 / 32;

  for (let y = 1; y < height - 1; y++) {
    const rm1 = (y - 1) * width;
    const r0 = y * width;
    const rp1 = (y + 1) * width;
    for (let x = 1; x < width - 1; x++) {
      const tl = luma[rm1 + x - 1];
      const tc = luma[rm1 + x];
      const tr = luma[rm1 + x + 1];
      const ml = luma[r0 + x - 1];
      const mr = luma[r0 + x + 1];
      const bl = luma[rp1 + x - 1];
      const bc = luma[rp1 + x];
      const br = luma[rp1 + x + 1];

      const dx = (3 * tr + 10 * mr + 3 * br - (3 * tl + 10 * ml + 3 * bl)) * invNorm;
      const dy = (3 * bl + 10 * bc + 3 * br - (3 * tl + 10 * tc + 3 * tr)) * invNorm;
      const idx = r0 + x;
      gx[idx] = dx;
      gy[idx] = dy;
      mag[idx] = Math.hypot(dx, dy);
    }
  }

  return { gx, gy, mag };
}

/**
 * 顯著性加權結構張量特徵分解
 * 求取全圖主導力學切線角 dominantAngleDeg 與各向異性連貫度 coherency
 */
export function computeStructureTensor(gx, gy, weight, width, height) {
  let jxx = 0;
  let jxy = 0;
  let jyy = 0;
  const n = width * height;

  for (let i = 0; i < n; i++) {
    const w = weight ? 0.2 + 0.8 * weight[i] : 1;
    const dx = gx[i];
    const dy = gy[i];
    jxx += w * dx * dx;
    jxy += w * dx * dy;
    jyy += w * dy * dy;
  }

  const trace = jxx + jyy;
  const diff = jxx - jyy;
  const disc = Math.hypot(diff, 2 * jxy);
  const lambda1 = 0.5 * (trace + disc);
  const lambda2 = 0.5 * (trace - disc);
  const coherency = trace > 1e-8 ? (lambda1 - lambda2) / (lambda1 + lambda2 + 1e-8) : 0;

  // 梯度主方向角，加 90 度即為主導邊緣切線方向
  const gradAngle = 0.5 * Math.atan2(2 * jxy, diff);
  let tangentDeg = ((gradAngle + Math.PI / 2) * 180) / Math.PI;
  // 正規化至 (-90, 90]
  while (tangentDeg > 90) tangentDeg -= 180;
  while (tangentDeg <= -90) tangentDeg += 180;

  // 構成主義力學角度映射：保留原圖左右傾斜符號，但若過於平緩（< 16 度）則引入張力角
  let dynamicAngleDeg = tangentDeg;
  const absDeg = Math.abs(tangentDeg);
  const sign = tangentDeg >= 0 ? 1 : -1;
  if (absDeg < 16 || absDeg > 74) {
    // 利用張量非對角項符號決定構成主義對角張力方向
    const tensorSign = jxy >= 0 ? -1 : 1;
    dynamicAngleDeg = tensorSign * (24 + Math.min(14, coherency * 22));
  } else if (absDeg > 48) {
    dynamicAngleDeg = sign * (90 - absDeg);
    if (Math.abs(dynamicAngleDeg) < 18) {
      dynamicAngleDeg = sign * 26;
    }
  }

  return {
    rawTangentDeg: tangentDeg,
    dynamicAngleDeg,
    coherency,
    jxx,
    jxy,
    jyy,
  };
}

/** Otsu 最大類間方差自動閾值（輸入值域 [0, 1]） */
export function otsuThreshold(values, bins = 256) {
  const hist = new Uint32Array(bins);
  const n = values.length;
  for (let i = 0; i < n; i++) {
    const b = clamp(Math.floor(values[i] * (bins - 1)), 0, bins - 1);
    hist[b]++;
  }

  let totalMean = 0;
  for (let i = 0; i < bins; i++) {
    totalMean += i * hist[i];
  }

  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let bestBin = Math.floor(bins * 0.5);

  for (let i = 0; i < bins; i++) {
    wB += hist[i];
    if (wB === 0) continue;
    const wF = n - wB;
    if (wF === 0) break;

    sumB += i * hist[i];
    const mB = sumB / wB;
    const mF = (totalMean - sumB) / wF;
    const diff = mB - mF;
    const betweenVar = wB * wF * diff * diff;
    if (betweenVar > maxVar) {
      maxVar = betweenVar;
      bestBin = i;
    }
  }

  return bestBin / (bins - 1);
}

/** 3x3 矩形結構元素形態學膨脹（dilate）或侵蝕（erode） */
export function morphologicalStep(mask, width, height, isDilate) {
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - 1);
    const y1 = Math.min(height - 1, y + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - 1);
      const x1 = Math.min(width - 1, x + 1);
      let acc = isDilate ? 0 : 1;
      for (let yy = y0; yy <= y1; yy++) {
        const ro = yy * width;
        for (let xx = x0; xx <= x1; xx++) {
          const v = mask[ro + xx];
          if (isDilate ? v === 1 : v === 0) {
            acc = v;
            break;
          }
        }
        if (isDilate ? acc === 1 : acc === 0) break;
      }
      out[y * width + x] = acc;
    }
  }
  return out;
}

/** 形態學 Close + Open 組合去噪 */
export function morphologicalClean(binaryMask, width, height, iterations = 2) {
  let cur = binaryMask;
  // Close: 先膨脹後侵蝕，補平主體內部孔洞
  for (let i = 0; i < iterations; i++) cur = morphologicalStep(cur, width, height, true);
  for (let i = 0; i < iterations; i++) cur = morphologicalStep(cur, width, height, false);
  // Open: 先侵蝕後膨脹，去除背景細碎雜訊
  for (let i = 0; i < Math.max(1, iterations - 1); i++) cur = morphologicalStep(cur, width, height, false);
  for (let i = 0; i < Math.max(1, iterations - 1); i++) cur = morphologicalStep(cur, width, height, true);
  return cur;
}

/** 一維拋物線下包絡線（Felzenszwalb-Huttenlocher 精確距離變換核心） */
function distanceTransform1D(f, n, v, z, out) {
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;

  for (let q = 1; q < n; q++) {
    let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (k > 0 && s <= z[k]) {
      k--;
      s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }

  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const d = q - v[k];
    out[q] = d * d + f[v[k]];
  }
}

/**
 * 二維精確歐氏距離變換 O(W*H)
 * obstacleMask[i] === 1 表示障礙物（主體或邊界），回傳每個像素到最近障礙物的歐氏距離
 */
export function distanceTransform2D(obstacleMask, width, height) {
  const INF = 1e12;
  const grid = new Float32Array(width * height);
  for (let i = 0; i < grid.length; i++) {
    grid[i] = obstacleMask[i] ? 0 : INF;
  }

  const maxDim = Math.max(width, height);
  const f = new Float32Array(maxDim);
  const out = new Float32Array(maxDim);
  const v = new Int32Array(maxDim);
  const z = new Float32Array(maxDim + 1);

  // 逐欄變換
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) f[y] = grid[y * width + x];
    distanceTransform1D(f, height, v, z, out);
    for (let y = 0; y < height; y++) grid[y * width + x] = out[y];
  }

  // 逐列變換
  for (let y = 0; y < height; y++) {
    const ro = y * width;
    for (let x = 0; x < width; x++) f[x] = grid[ro + x];
    distanceTransform1D(f, width, v, z, out);
    for (let x = 0; x < width; x++) grid[ro + x] = Math.sqrt(out[x]);
  }

  return grid;
}

/** 將 Float32Array 百分位穩健正規化至 [0, 1] */
export function normalizeRobust(arr, lowPct = 0.02, highPct = 0.98) {
  const n = arr.length;
  const out = new Float32Array(n);
  // 採樣加速分位數估算
  const step = Math.max(1, Math.floor(n / 4096));
  const sample = [];
  for (let i = 0; i < n; i += step) sample.push(arr[i]);
  sample.sort((x, y) => x - y);

  const lo = sample[Math.floor(sample.length * lowPct)] ?? 0;
  const hi = sample[Math.min(sample.length - 1, Math.floor(sample.length * highPct))] ?? 1;
  const span = Math.max(1e-6, hi - lo);

  for (let i = 0; i < n; i++) {
    out[i] = clamp((arr[i] - lo) / span, 0, 1);
  }
  return out;
}
