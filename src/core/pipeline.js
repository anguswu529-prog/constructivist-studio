/**
 * 構成主義演算法管線總控（Single Source of Truth）
 * 兩階段快取設計：
 *   階段一（影像分析）：Lab 色彩、Scharr 梯度、顯著性遮罩、結構張量、霍夫骨架、負空間距離場
 *   階段二（構成合成）：幾何力學佈局 + 全向量主體半調/版畫轉譯 -> 產出標準 ConstructivistScene IR
 */

import { PALETTES } from './palettes.js';
import {
  extractLabAndLuma,
  computeScharrGradients,
  computeStructureTensor,
} from './cv-math.js';
import { computeSubjectSaliency } from './saliency.js';
import {
  detectStructuralLines,
  findNegativeSpaceFoci,
  solveConstructivistLayout,
} from './hough-geometry.js';
import { buildVectorSubject } from './halftone-subject.js';
import { buildFacetColorBlockScene } from './facet-colorblock.js';

/** 階段一：純數學影像結構分析（工作解析度上限約 320px 保持毫秒級速度） */
export function analyzeImage(rgba, width, height, options = {}) {
  const t0 = performance.now();
  const lab = extractLabAndLuma(rgba, width, height);
  const gradients = computeScharrGradients(lab.luma, width, height);
  const saliency = computeSubjectSaliency(lab, gradients.mag, width, height, {
    cutoutMode: options.cutoutMode ?? 'auto',
    saliencyBias: options.saliencyBias ?? 0,
  });

  const tensor = computeStructureTensor(
    gradients.gx,
    gradients.gy,
    saliency.saliencyMap,
    width,
    height
  );

  const houghLines = detectStructuralLines(
    gradients.gx,
    gradients.gy,
    gradients.mag,
    saliency.mask,
    width,
    height,
    7
  );

  const voids = findNegativeSpaceFoci(saliency.binaryMask, width, height);
  const analyzeMs = performance.now() - t0;

  return {
    width,
    height,
    lab,
    gradients,
    saliency,
    tensor,
    houghLines,
    voids,
    analyzeMs,
  };
}

/** 階段二：依分析結果與使用者參數組裝完整構成主義場景 IR */
export function synthesizeScene(analysis, config, outWidth, outHeight) {
  const t0 = performance.now();
  const palette = PALETTES[config.paletteId] || PALETTES.rodchenko;
  const activeAngleDeg =
    config.angleOverride === 'manual'
      ? Number(config.manualAngle ?? -28)
      : analysis.tensor.dynamicAngleDeg;

  const layout = solveConstructivistLayout({
    width: outWidth,
    height: outHeight,
    centroid: analysis.saliency.centroid,
    bbox: analysis.saliency.bbox,
    voids: analysis.voids,
    angleDeg: activeAngleDeg,
    houghLines: analysis.houghLines,
    config,
    palette,
  });

  const subject = buildVectorSubject({
    luma: analysis.lab.luma,
    gx: analysis.gradients.gx,
    gy: analysis.gradients.gy,
    gradMag: analysis.gradients.mag,
    mask: analysis.saliency.mask,
    width: analysis.width,
    height: analysis.height,
    outW: outWidth,
    outH: outHeight,
    angleDeg: activeAngleDeg,
    config,
    palette,
  });

  const synthMs = performance.now() - t0;
  const primitiveCount =
    layout.backShapes.length +
    layout.frontShapes.length +
    layout.frameShapes.length +
    subject.silhouettes.length +
    subject.circles.length +
    subject.polygons.length +
    subject.rects.length +
    subject.edgePolylines.length * 2;

  return {
    kind: 'poster',
    width: outWidth,
    height: outHeight,
    palette,
    angleDeg: activeAngleDeg,
    layout,
    subject,
    paperGrain: config.paperGrain ?? 0.45,
    metrics: {
      analyzeMs: analysis.analyzeMs,
      synthMs,
      totalMs: analysis.analyzeMs + synthMs,
      detectedAngleDeg: analysis.tensor.rawTangentDeg,
      appliedAngleDeg: activeAngleDeg,
      coherency: analysis.tensor.coherency,
      coverage: analysis.saliency.coverage,
      houghCount: analysis.houghLines.length,
      primitiveCount,
    },
  };
}

/** 幾何色塊模式（單純轉換色塊・不增減構圖）入口 */
export function synthesizeFacetScene(rgba, width, height, config, outWidth, outHeight) {
  const palette = PALETTES[config.paletteId] || PALETTES.rodchenko;
  return buildFacetColorBlockScene({
    rgba,
    width,
    height,
    outW: outWidth,
    outH: outHeight,
    config,
    palette,
  });
}
