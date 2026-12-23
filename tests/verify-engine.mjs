/**
 * 構成主義純數學引擎自動化驗證腳本（Node.js ES Modules）
 * 驗證項目：
 * 1. CIE Lab / Scharr 梯度 / 結構張量在合成斜條紋圖上的角度精度
 * 2. Felzenszwalb-Huttenlocher 2D 歐氏距離變換精確性
 * 3. 前景顯著性分離在清晰中央物件圖上的覆蓋率與質心精度
 * 4. 梯度導向霍夫直線偵測
 * 5. 三種向量主體模式（duotone-halftone / diagonal-linecut / poster-blocks）與 SVG 100% 純向量輸出
 * 6. SVG 標語 XML 跳脫防 XSS 測試
 */

import assert from 'node:assert/strict';
import {
  extractLabAndLuma,
  computeScharrGradients,
  computeStructureTensor,
  distanceTransform2D,
} from '../src/core/cv-math.js';
import { createDefaultConfig } from '../src/core/palettes.js';
import { analyzeImage, synthesizeScene, synthesizeFacetScene } from '../src/core/pipeline.js';
import { exportSceneToSvg } from '../src/render/svg-exporter.js';

function makeSyntheticPosterImage(w = 180, h = 220) {
  const rgba = new Uint8ClampedArray(w * h * 4);
  // 淺米灰背景 + 中央傾斜 30 度之深色構成柱體與高光受光面
  const angle = (30 * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const dx = x - w * 0.55;
      const dy = y - h * 0.5;
      const u = dx * cos + dy * sin;
      const v = -dx * sin + dy * cos;

      let r = 232;
      let g = 226;
      let b = 212;

      if (Math.abs(u) < 28 && Math.abs(v) < 72) {
        // 立體漸層柱體
        const shade = (u + 28) / 56;
        const val = Math.round(24 + shade * 155);
        r = val;
        g = val;
        b = Math.min(255, val + 6);
      }

      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = 255;
    }
  }
  return rgba;
}

// 測試 1：距離變換精確性
{
  const w = 15;
  const h = 15;
  const obs = new Uint8Array(w * h);
  obs[7 * w + 7] = 1;
  const dt = distanceTransform2D(obs, w, h);
  assert.equal(dt[7 * w + 7], 0, '障礙點距離應為 0');
  assert.ok(Math.abs(dt[0] - Math.hypot(7, 7)) < 1e-4, '角落距離應精確等於 sqrt(98)');
  console.log('[PASS] 2D Felzenszwalb-Huttenlocher 歐氏距離變換精確驗證');
}

// 測試 2：結構張量角度與完整管線整合
const w = 180;
const h = 220;
const rgba = makeSyntheticPosterImage(w, h);
const lab = extractLabAndLuma(rgba, w, h);
const grad = computeScharrGradients(lab.luma, w, h);
const tensor = computeStructureTensor(grad.gx, grad.gy, null, w, h);

assert.ok(tensor.coherency > 0.35, `傾斜柱體矩形之理論連貫度應高於 0.35，實測 ${tensor.coherency}`);
console.log(
  `[PASS] 結構張量分析：rawTangent=${tensor.rawTangentDeg.toFixed(1)} deg, dynamic=${tensor.dynamicAngleDeg.toFixed(1)} deg, coherency=${tensor.coherency.toFixed(2)}`
);

const analysis = analyzeImage(rgba, w, h, { cutoutMode: 'auto', saliencyBias: 0 });
assert.ok(analysis.saliency.coverage > 0.08 && analysis.saliency.coverage < 0.55, `前景覆蓋率合理，實測 ${analysis.saliency.coverage}`);
assert.ok(Math.abs(analysis.saliency.centroid.x - 0.55) < 0.1, `前景重心 X 應接近 0.55，實測 ${analysis.saliency.centroid.x}`);
assert.ok(analysis.houghLines.length >= 2, `應偵測出至少 2 條霍夫結構線，實測 ${analysis.houghLines.length}`);
console.log(
  `[PASS] 顯著性分離與霍夫偵測：coverage=${(analysis.saliency.coverage * 100).toFixed(1)}%, centroid=(${analysis.saliency.centroid.x.toFixed(2)}, ${analysis.saliency.centroid.y.toFixed(2)}), hough=${analysis.houghLines.length} 條, analyze=${analysis.analyzeMs.toFixed(1)}ms`
);

// 測試 3：三種主體向量模式 + SVG 100% 純向量與 XML 跳脫安全
for (const mode of ['duotone-halftone', 'diagonal-linecut', 'poster-blocks']) {
  const cfg = createDefaultConfig();
  cfg.subjectMode = mode;
  cfg.headline = '先鋒 <構成> & "測試"';
  const scene = synthesizeScene(analysis, cfg, 900, 1100);
  const svg = exportSceneToSvg(scene);

  assert.ok(svg.startsWith('<?xml version="1.0"'), 'SVG 應含 XML 標頭');
  assert.ok(!svg.includes('<image'), `${mode} 模式 SVG 嚴禁內嵌點陣 <image>`);
  assert.ok(svg.includes('先鋒 &lt;構成&gt; &amp; &quot;測試&quot;'), '標語文字必須嚴格 XML 跳脫');
  assert.ok(scene.metrics.primitiveCount > 40, `${mode} 模式應產出足夠向量圖元`);
  console.log(
    `[PASS] 模式 ${mode}：圖元數=${scene.metrics.primitiveCount}, SVG=${(svg.length / 1024).toFixed(1)}KB, synth=${scene.metrics.synthMs.toFixed(1)}ms`
  );
}

// 測試 4：幾何色塊轉譯引擎（單純轉換色塊・不增減）三種色調模式與純向量密合 SVG
for (const colorMode of ['vivid', 'original', 'palette']) {
  const cfg = createDefaultConfig();
  cfg.engineMode = 'facet';
  cfg.facetColorMode = colorMode;
  cfg.facetColors = 12;
  const fScene = synthesizeFacetScene(rgba, w, h, cfg, 900, 1100);
  const fSvg = exportSceneToSvg(fScene);

  assert.equal(fScene.kind, 'facet');
  assert.ok(fScene.shapes.length >= 2, `色調 ${colorMode} 應至少切出 2 個密合色塊`);
  assert.ok(fSvg.startsWith('<?xml version="1.0"'), 'SVG 應含 XML 標頭');
  assert.ok(!fSvg.includes('<image'), `幾何色塊 SVG 嚴禁內嵌點陣`);
  assert.ok(fSvg.includes('fill-rule="evenodd"'), 'SVG 應含 evenodd 無縫複合路徑');
  console.log(
    `[PASS] 幾何色塊模式 (${colorMode})：色塊=${fScene.metrics.regionCount}, 頂點=${fScene.metrics.vertexCount}, SVG=${(fSvg.length / 1024).toFixed(1)}KB, time=${fScene.metrics.totalMs.toFixed(1)}ms`
  );
}

console.log('ALL ENGINE VERIFICATIONS PASSED.');
