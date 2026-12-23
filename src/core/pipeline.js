/**
 * 構成主義與幾何色塊雙引擎總控（含海報分析 L1 快取）
 */

import { PALETTES } from './palettes.js';
import { extractOklabAndLuma, computeScharrGradients, computeStructureTensor } from './cv-math.js';
import { computeSubjectSaliency } from './saliency.js';
import { detectStructuralLines, findNegativeSpaceFoci, solveConstructivistLayout } from './hough-geometry.js';
import { buildVectorSubject } from './halftone-subject.js';
import { buildFacetColorBlockScene, computeFacetLabelsStage } from './facet-colorblock.js';

const posterBase = { rgba: null, w: 0, h: 0, lab: null, gradients: null };

export function analyzeImage(rgba, width, height, options = {}) {
  const t0 = performance.now();
  if (posterBase.rgba !== rgba || posterBase.w !== width || posterBase.h !== height) {
    posterBase.rgba = rgba;
    posterBase.w = width;
    posterBase.h = height;
    posterBase.lab = extractOklabAndLuma(rgba, width, height);
    posterBase.gradients = computeScharrGradients(posterBase.lab.luma, width, height);
  }
  const { lab, gradients } = posterBase;
  const saliency = computeSubjectSaliency(lab, gradients.mag, width, height, {
    cutoutMode: options.cutoutMode ?? 'auto',
    saliencyBias: options.saliencyBias ?? 0,
  });
  const tensor = computeStructureTensor(gradients.gx, gradients.gy, saliency.saliencyMap, width, height);
  const houghLines = detectStructuralLines(gradients.gx, gradients.gy, gradients.mag, saliency.mask, width, height, 7);
  const voids = findNegativeSpaceFoci(saliency.binaryMask, width, height);

  return { width, height, lab, gradients, saliency, tensor, houghLines, voids, analyzeMs: performance.now() - t0 };
}

export function synthesizeScene(analysis, config, outWidth, outHeight) {
  const t0 = performance.now();
  const palette = PALETTES[config.paletteId] || PALETTES.rodchenko;
  const angleDeg = config.angleOverride === 'manual' ? Number(config.manualAngle ?? -28) : analysis.tensor.dynamicAngleDeg;
  const layout = solveConstructivistLayout({
    width: outWidth, height: outHeight, centroid: analysis.saliency.centroid,
    voids: analysis.voids, angleDeg, houghLines: analysis.houghLines, config, palette,
  });
  const subject = buildVectorSubject({
    luma: analysis.lab.luma, gx: analysis.gradients.gx, gy: analysis.gradients.gy, gradMag: analysis.gradients.mag,
    mask: analysis.saliency.mask, width: analysis.width, height: analysis.height,
    outW: outWidth, outH: outHeight, angleDeg, config, palette,
  });
  const synthMs = performance.now() - t0;
  const primitiveCount =
    layout.backShapes.length + layout.frontShapes.length + layout.frameShapes.length +
    subject.silhouettes.length + subject.circles.length + subject.polygons.length +
    subject.rects.length + subject.edgePolylines.length * 2;

  return {
    kind: 'poster', width: outWidth, height: outHeight, palette, angleDeg, layout, subject,
    paperGrain: config.paperGrain ?? 0.45,
    metrics: {
      analyzeMs: analysis.analyzeMs, synthMs, totalMs: analysis.analyzeMs + synthMs,
      detectedAngleDeg: analysis.tensor.rawTangentDeg, appliedAngleDeg: angleDeg,
      coherency: analysis.tensor.coherency, coverage: analysis.saliency.coverage,
      houghCount: analysis.houghLines.length, primitiveCount,
    },
  };
}

export function synthesizeFacetScene(rgba, width, height, config, outWidth, outHeight) {
  const palette = PALETTES[config.paletteId] || PALETTES.rodchenko;
  return buildFacetColorBlockScene({ rgba, width, height, outW: outWidth, outH: outHeight, config, palette });
}

export { computeFacetLabelsStage };
