/**
 * 雙引擎嚴格冷啟動＋真實熱互動統一效能基準測試（零快取作弊：冷測強制失效，熱測逐輪交替參數）
 */
import { performance } from 'node:perf_hooks';
import { createDefaultConfig } from '../src/core/palettes.js';
import { analyzeImage, synthesizeScene, synthesizeFacetScene } from '../src/core/pipeline.js';
import { invalidateFacetCache } from '../src/core/facet-colorblock.js';
import { exportSceneToSvg } from '../src/render/svg-exporter.js';

function makeTestPhoto(w, h) {
  const rgba = new Uint8ClampedArray(w * h * 4);
  let s = 1924;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const dx = (x - w * 0.5) / (w * 0.32);
      const dy = (y - h * 0.52) / (h * 0.36);
      if (Math.hypot(dx, dy) < 0.92) {
        const v1 = Math.sin(x * 0.055) * Math.cos(y * 0.045);
        const v2 = Math.sin((x + y) * 0.1);
        const n = (rnd() - 0.5) * 20;
        rgba[i] = Math.max(0, Math.min(255, Math.round(125 + v1 * 92 + n)));
        rgba[i + 1] = Math.max(0, Math.min(255, Math.round(120 + v2 * 85 + n)));
        rgba[i + 2] = Math.max(0, Math.min(255, Math.round(145 - v1 * 65 + v2 * 40 + n)));
      } else {
        rgba[i] = 244; rgba[i + 1] = 242; rgba[i + 2] = 247;
      }
      rgba[i + 3] = 255;
    }
  }
  return rgba;
}

const measure = (label, fn, runs = 5) => {
  fn(-1);
  let sum = 0;
  let last;
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    last = fn(i);
    sum += performance.now() - t0;
  }
  console.log(`${label.padEnd(44)} ${(sum / runs).toFixed(2).padStart(8)} ms`);
  return last;
};

const pw = 222, ph = 280, pRgba = makeTestPhoto(pw, ph);
const fw = 269, fh = 340, fRgba = makeTestPhoto(fw, fh);
const pCfg = { ...createDefaultConfig(), engineMode: 'poster' };
const fCfg = { ...createDefaultConfig(), engineMode: 'facet', facetSmoothness: 2 };

console.log('--- POSTER ENGINE (222x280 -> 900x1140) ---');
const pAna = measure('Poster Cold Analyze (fresh buffer)', () => analyzeImage(new Uint8ClampedArray(pRgba), pw, ph, pCfg));
const pSyn = measure('Poster Synthesize (900x1140)', () => synthesizeScene(pAna, pCfg, 900, 1140));
measure('Poster Export SVG', () => exportSceneToSvg(pSyn));

console.log('\n--- FACET ENGINE (269x340 -> 900x1140) ---');
const fCold = measure('Facet TRUE Cold Full (smooth=2)', () => {
  invalidateFacetCache();
  return synthesizeFacetScene(fRgba, fw, fh, fCfg, 900, 1140);
});
measure('Facet TRUE Cold Max Smooth (smooth=5)', () => {
  invalidateFacetCache();
  return synthesizeFacetScene(fRgba, fw, fh, { ...fCfg, facetSmoothness: 5 }, 900, 1140);
});
// 先熱身建立 L1-L3，測試真實不同數值交替微調（零作弊）
synthesizeFacetScene(fRgba, fw, fh, fCfg, 900, 1140);
measure('Facet Hot Tweak (alternating angularity)', (i) =>
  synthesizeFacetScene(fRgba, fw, fh, { ...fCfg, facetAngularity: i % 2 === 0 ? 0.62 : 0.32 }, 900, 1140)
);
measure('Facet Hot Tweak (alternating colorMode)', (i) =>
  synthesizeFacetScene(fRgba, fw, fh, { ...fCfg, facetColorMode: i % 2 === 0 ? 'original' : 'vivid' }, 900, 1140)
);
measure('Facet Export SVG', () => exportSceneToSvg(fCold));
console.log(`Facet Output: regions=${fCold.metrics.regionCount}, verts=${fCold.metrics.vertexCount}`);
