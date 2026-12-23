/**
 * 雙引擎冷啟動＋熱互動統一效能基準測試（可重複執行比對每個 Git 版本）
 */
import { performance } from 'node:perf_hooks';
import { createDefaultConfig } from '../src/core/palettes.js';
import { analyzeImage, synthesizeScene, synthesizeFacetScene } from '../src/core/pipeline.js';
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
  fn();
  let sum = 0;
  let last;
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    last = fn();
    sum += performance.now() - t0;
  }
  const avg = sum / runs;
  console.log(`${label.padEnd(40)} ${avg.toFixed(2).padStart(8)} ms`);
  return { avg, last };
};

const pw = 222, ph = 280, pRgba = makeTestPhoto(pw, ph);
const fw = 269, fh = 340, fRgba = makeTestPhoto(fw, fh);
const pCfg = { ...createDefaultConfig(), engineMode: 'poster' };
const fCfg = { ...createDefaultConfig(), engineMode: 'facet', facetSmoothness: 2 };

console.log('--- POSTER ENGINE (222x280 -> 900x1140) ---');
const pAna = measure('Poster Cold Analyze', () => analyzeImage(pRgba, pw, ph, pCfg));
const pSyn = measure('Poster Synthesize (900x1140)', () => synthesizeScene(pAna.last, pCfg, 900, 1140));
measure('Poster Export SVG', () => exportSceneToSvg(pSyn.last));

console.log('\n--- FACET ENGINE (269x340 -> 900x1140) ---');
const fCold = measure('Facet Cold Full (smooth=2)', () => synthesizeFacetScene(fRgba, fw, fh, fCfg, 900, 1140));
measure('Facet Cold Max Smooth (smooth=5)', () => synthesizeFacetScene(fRgba, fw, fh, { ...fCfg, facetSmoothness: 5 }, 900, 1140));
measure('Facet Hot Tweak (angularity change)', () => synthesizeFacetScene(fRgba, fw, fh, { ...fCfg, facetAngularity: 0.62 }, 900, 1140));
measure('Facet Hot Tweak (colorMode change)', () => synthesizeFacetScene(fRgba, fw, fh, { ...fCfg, facetColorMode: 'original' }, 900, 1140));
measure('Facet Export SVG', () => exportSceneToSvg(fCold.last));
console.log(`Facet Output: regions=${fCold.last.metrics.regionCount}, verts=${fCold.last.metrics.vertexCount}`);
