/**
 * 流場水彩 × 金繕描金 CPU 純數學備援與驗證引擎（零依賴，供非 WebGL2 環境與單元測試使用）
 */

import { clamp, extractOklabAndLuma, boxBlur1Ch, guidedFilter3Ch, oklabToHex } from './cv-math.js';

function hash2(x, y) {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

/** 執行純數學流場水彩＋顏料邊緣沉澱＋和紙顆粒＋金繕描金合成，回傳 RGBA Uint8ClampedArray */
export function runWatercolorKintsugiCPU(rgba, width, height, lx = 0.32, ly = 0.72) {
  const t0 = performance.now();
  const n = width * height;
  const out = new Uint8ClampedArray(n * 4);

  const ALPHA_CUT = 150;
  let transparentCount = 0;
  const opaque = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (rgba[(i << 2) + 3] >= ALPHA_CUT) opaque[i] = 1;
    else transparentCount++;
  }
  const hasTransparency = transparentCount > 0;

  const { L, a, b } = extractOklabAndLuma(rgba, width, height);
  // 透明外緣實色外擴（避免濾波黑邊滲色）
  if (hasTransparency) {
    let filled = Uint8Array.from(opaque);
    let next = new Uint8Array(n);
    for (let p = 0; p < 5; p++) {
      next.set(filled);
      for (let y = 0; y < height; y++) {
        const ro = y * width;
        for (let x = 0; x < width; x++) {
          const i = ro + x;
          if (filled[i]) continue;
          let sL = 0, sA = 0, sB = 0, k = 0;
          if (x > 0 && filled[i - 1]) { sL += L[i - 1]; sA += a[i - 1]; sB += b[i - 1]; k++; }
          if (x + 1 < width && filled[i + 1]) { sL += L[i + 1]; sA += a[i + 1]; sB += b[i + 1]; k++; }
          if (y > 0 && filled[i - width]) { sL += L[i - width]; sA += a[i - width]; sB += b[i - width]; k++; }
          if (y + 1 < height && filled[i + width]) { sL += L[i + width]; sA += a[i + width]; sB += b[i + width]; k++; }
          if (k) { L[i] = sL / k; a[i] = sA / k; b[i] = sB / k; next[i] = 1; }
        }
      }
      const sw = filled; filled = next; next = sw;
    }
  }

  // 水彩筆觸保邊平塗 + 低頻顏料沉澱基線
  const wash = guidedFilter3Ch(L, a, b, width, height, 3, 3, 24);
  const blurL = boxBlur1Ch(wash.L, width, height, 4);
  const fineL = boxBlur1Ch(L, width, height, 1);
  const wideL = boxBlur1Ch(L, width, height, 3);

  let goldPixels = 0;
  for (let y = 0; y < height; y++) {
    const ro = y * width;
    for (let x = 0; x < width; x++) {
      const i = ro + x;
      const p = i << 2;
      if (!opaque[i]) {
        out[p] = out[p + 1] = out[p + 2] = out[p + 3] = 0;
        continue;
      }

      // 1. 水彩顏料邊緣沉澱（Backrun）＋ 冷壓和紙顆粒
      const backrun = clamp(Math.abs(wash.L[i] - blurL[i]) * 0.045, 0, 0.35);
      const paper = (hash2(x >> 1, y >> 1) - 0.5) * 4.2;
      const isSkin = wash.L[i] > 68 && wash.a[i] > 1.2 && wash.a[i] < 11.5 && wash.b[i] > -1 && wash.b[i] < 9.5;
      const nL = clamp(wash.L[i] * (1 - backrun * 0.25) - paper * (isSkin ? 0.3 : 1.0), 6, 99);
      const hex = oklabToHex(nL, wash.a[i] * 1.12, wash.b[i] * 1.12, 1);
      let r = parseInt(hex.slice(1, 3), 16);
      let g = parseInt(hex.slice(3, 5), 16);
      let bl = parseInt(hex.slice(5, 7), 16);

      // 2. 金繕描金脊線（DoG 暗脊線 + 人臉保護）
      const dog = (wideL[i] - fineL[i]) * (isSkin ? 0.25 : 1.0);
      const gold = clamp((dog - 3.6) / 6.5, 0, 1);
      if (gold > 0.05) {
        goldPixels++;
        const dx = lx - x / width, dy = ly - (1 - y / height);
        const sheen = clamp(1 - Math.hypot(dx, dy) * 1.35, 0, 1);
        const gr = 178 + sheen * 77;
        const gg = 132 + sheen * 105;
        const gb = 42 + sheen * 125;
        const m = gold * 0.9;
        r = Math.round(r * (1 - m) + gr * m);
        g = Math.round(g * (1 - m) + gg * m);
        bl = Math.round(bl * (1 - m) + gb * m);
      }

      out[p] = r;
      out[p + 1] = g;
      out[p + 2] = bl;
      out[p + 3] = 255;
    }
  }

  return {
    rgba: out,
    width,
    height,
    hasTransparency,
    metrics: {
      totalMs: performance.now() - t0,
      goldRatio: goldPixels / Math.max(1, n - transparentCount),
    },
  };
}
