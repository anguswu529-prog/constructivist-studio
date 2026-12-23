/**
 * 梯度導向霍夫直線偵測與構成主義幾何力學佈局引擎
 * 輸出純幾何 Scene Graph IR（含內框裁切區域、互斥紅楔與標語帶、背景霍夫支撐梁）
 */

import { clamp, distanceTransform2D } from './cv-math.js';

/** Canny 風格 4-方向梯度非極大值抑制 */
function nonMaxSuppression(gx, gy, mag, width, height) {
  const nms = new Float32Array(width * height);
  let maxMag = 0;

  for (let y = 1; y < height - 1; y++) {
    const ro = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = ro + x;
      const m = mag[idx];
      if (m < 1e-4) continue;

      let angle = (Math.atan2(gy[idx], gx[idx]) * 180) / Math.PI;
      if (angle < 0) angle += 180;

      let m1 = 0;
      let m2 = 0;
      if (angle < 22.5 || angle >= 157.5) {
        m1 = mag[idx - 1];
        m2 = mag[idx + 1];
      } else if (angle < 67.5) {
        m1 = mag[idx - width + 1];
        m2 = mag[idx + width - 1];
      } else if (angle < 112.5) {
        m1 = mag[idx - width];
        m2 = mag[idx + width];
      } else {
        m1 = mag[idx - width - 1];
        m2 = mag[idx + width + 1];
      }

      if (m >= m1 && m >= m2) {
        nms[idx] = m;
        if (m > maxMag) maxMag = m;
      }
    }
  }
  return { nms, maxMag };
}

/** 梯度導向霍夫直線變換：抽取影像真實結構骨架線段（正規化至 [0,1] 座標） */
export function detectStructuralLines(gx, gy, mag, mask, width, height, maxLines = 7) {
  const { nms, maxMag } = nonMaxSuppression(gx, gy, mag, width, height);
  if (maxMag < 1e-4) return [];

  const edgeThresh = maxMag * 0.14;
  const thetaBins = 180;
  const diag = Math.ceil(Math.hypot(width, height));
  const rhoStep = 2;
  const rhoBins = Math.ceil((2 * diag) / rhoStep) + 1;
  const acc = new Float32Array(thetaBins * rhoBins);

  const cosTable = new Float32Array(thetaBins);
  const sinTable = new Float32Array(thetaBins);
  for (let t = 0; t < thetaBins; t++) {
    const rad = (t * Math.PI) / 180;
    cosTable[t] = Math.cos(rad);
    sinTable[t] = Math.sin(rad);
  }

  for (let y = 2; y < height - 2; y++) {
    const ro = y * width;
    for (let x = 2; x < width - 2; x++) {
      const idx = ro + x;
      const m = nms[idx];
      if (m < edgeThresh) continue;

      let deg = Math.round((Math.atan2(gy[idx], gx[idx]) * 180) / Math.PI);
      deg = ((deg % 180) + 180) % 180;
      const w = (m / maxMag) * (0.45 + 0.55 * (mask ? mask[idx] : 1));

      for (let dt = -3; dt <= 3; dt++) {
        const t = (deg + dt + 180) % 180;
        const rho = x * cosTable[t] + y * sinTable[t];
        const rBin = Math.round((rho + diag) / rhoStep);
        if (rBin >= 0 && rBin < rhoBins) {
          acc[t * rhoBins + rBin] += w * (dt === 0 ? 1.0 : 0.65);
        }
      }
    }
  }

  const minVotes = Math.max(4.5, Math.min(width, height) * 0.032);
  const candidates = [];
  for (let t = 0; t < thetaBins; t++) {
    for (let r = 0; r < rhoBins; r++) {
      const val = acc[t * rhoBins + r];
      if (val >= minVotes) candidates.push({ t, r, val });
    }
  }
  candidates.sort((a, b) => b.val - a.val);

  const selected = [];
  for (const cand of candidates) {
    if (selected.length >= maxLines) break;
    let tooClose = false;
    for (const s of selected) {
      const dTheta = Math.min(Math.abs(cand.t - s.t), 180 - Math.abs(cand.t - s.t));
      const dRho = Math.abs(cand.r - s.r) * rhoStep;
      if (dTheta < 10 && dRho < Math.min(width, height) * 0.075) {
        tooClose = true;
        break;
      }
    }
    if (!tooClose) selected.push(cand);
  }

  const lines = [];
  for (const s of selected) {
    const rad = (s.t * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const rho = s.r * rhoStep - diag;

    const pts = [];
    if (Math.abs(sin) > 1e-4) {
      const y0 = rho / sin;
      if (y0 >= -height * 0.1 && y0 <= height * 1.1) pts.push([0, y0]);
      const y1 = (rho - width * cos) / sin;
      if (y1 >= -height * 0.1 && y1 <= height * 1.1) pts.push([width, y1]);
    }
    if (Math.abs(cos) > 1e-4) {
      const x0 = rho / cos;
      if (x0 >= -width * 0.1 && x0 <= width * 1.1) pts.push([x0, 0]);
      const x1 = (rho - height * sin) / cos;
      if (x1 >= -width * 0.1 && x1 <= width * 1.1) pts.push([x1, height]);
    }

    if (pts.length >= 2) {
      let bestPair = [pts[0], pts[1]];
      let bestDist = -1;
      for (let i = 0; i < pts.length; i++) {
        for (let j = i + 1; j < pts.length; j++) {
          const d = Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]);
          if (d > bestDist) {
            bestDist = d;
            bestPair = [pts[i], pts[j]];
          }
        }
      }
      lines.push({
        x1: bestPair[0][0] / width,
        y1: bestPair[0][1] / height,
        x2: bestPair[1][0] / width,
        y2: bestPair[1][1] / height,
        strength: s.val / (selected[0].val || 1),
        angleDeg: (s.t + 90) % 180,
      });
    }
  }

  return lines;
}

/** 透過精確歐氏距離變換搜尋最大與次大負空間焦點 */
export function findNegativeSpaceFoci(binaryMask, width, height) {
  const obstacles = new Uint8Array(width * height);
  const padX = Math.max(2, Math.floor(width * 0.045));
  const padY = Math.max(2, Math.floor(height * 0.045));

  for (let y = 0; y < height; y++) {
    const ro = y * width;
    const isEdgeY = y < padY || y >= height - padY;
    for (let x = 0; x < width; x++) {
      const isEdgeX = x < padX || x >= width - padX;
      obstacles[ro + x] = isEdgeX || isEdgeY || binaryMask[ro + x] === 1 ? 1 : 0;
    }
  }

  const distMap = distanceTransform2D(obstacles, width, height);
  const minDim = Math.min(width, height);

  let best1 = { x: 0.2, y: 0.22, r: 0.12 };
  let maxD1 = -1;
  for (let y = padY; y < height - padY; y += 2) {
    const ro = y * width;
    for (let x = padX; x < width - padX; x += 2) {
      const d = distMap[ro + x];
      if (d > maxD1) {
        maxD1 = d;
        best1 = { x: x / width, y: y / height, r: d / minDim };
      }
    }
  }

  let best2 = { x: 1 - best1.x, y: 1 - best1.y, r: 0.1 };
  let maxScore2 = -1;
  for (let y = padY; y < height - padY; y += 3) {
    const ro = y * width;
    for (let x = padX; x < width - padX; x += 3) {
      const nx = x / width;
      const ny = y / height;
      const sep = Math.hypot(nx - best1.x, ny - best1.y);
      if (sep < 0.34) continue;
      const score = distMap[ro + x] * (0.6 + sep);
      if (score > maxScore2) {
        maxScore2 = score;
        best2 = { x: nx, y: ny, r: distMap[ro + x] / minDim };
      }
    }
  }

  return { primary: best1, secondary: best2 };
}

function makeRotatedRect(cx, cy, w, h, angleRad) {
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  const hw = w / 2;
  const hh = h / 2;
  return [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ].map(([lx, ly]) => [cx + lx * cos - ly * sin, cy + lx * sin + ly * cos]);
}

/**
 * 構成主義空間力學佈局求解器
 * 回傳：innerFrame（出血裁切框）、backShapes、frontShapes、frameShapes（最外層印刷框）與 ribbon
 */
export function solveConstructivistLayout({
  width,
  height,
  centroid,
  voids,
  angleDeg,
  houghLines,
  config,
  palette,
}) {
  const backShapes = [];
  const frontShapes = [];
  const frameShapes = [];
  const minDim = Math.min(width, height);
  const rad = (angleDeg * Math.PI) / 180;
  const density = clamp(config.geometryDensity ?? 0.72, 0.15, 1.0);

  const margin = minDim * 0.028;
  const frameStroke = Math.max(3, minDim * 0.0115);
  const innerInset = margin + frameStroke * 0.95;
  const innerFrame = {
    x: innerInset,
    y: innerInset,
    w: width - innerInset * 2,
    h: height - innerInset * 2,
  };

  const cx = centroid.x * width;
  const cy = centroid.y * height;
  const v1x = voids.primary.x * width;
  const v1y = voids.primary.y * height;
  const v2x = voids.secondary.x * width;
  const v2y = voids.secondary.y * height;

  const hasRibbon = Boolean(config.showRibbon && (config.headline?.trim() || config.subline?.trim()));
  const ribbonAtTop = centroid.y > 0.52;

  // 1. 對角雙色張力分割底場
  const splitOffset = (0.12 + 0.12 * (centroid.x - 0.5)) * minDim;
  const dirX = Math.cos(rad);
  const dirY = Math.sin(rad);
  const perpX = -dirY;
  const perpY = dirX;
  const big = Math.hypot(width, height) * 1.4;
  const px = width * 0.5 + perpX * splitOffset;
  const py = height * 0.5 + perpY * splitOffset;

  backShapes.push({
    type: 'polygon',
    points: [
      [px - dirX * big, py - dirY * big],
      [px + dirX * big, py + dirY * big],
      [px + dirX * big + perpX * big, py + dirY * big + perpY * big],
      [px - dirX * big + perpX * big, py - dirY * big + perpY * big],
    ],
    fill: palette.paperTone,
    opacity: 0.78,
  });

  // 2. Rodchenko 放射狀動勢光束
  if (config.sunburstRays) {
    const rayOriginX = clamp(cx + (v1x - cx) * 0.2, width * 0.2, width * 0.8);
    const rayOriginY = clamp(cy + (v1y - cy) * 0.2, height * 0.22, height * 0.78);
    const rayCount = Math.round(7 + density * 6);
    const baseAngle = rad - Math.PI * 0.35;

    for (let i = 0; i < rayCount; i++) {
      const a0 = baseAngle + (i / rayCount) * Math.PI * 2;
      const spread = (Math.PI / rayCount) * (i % 3 === 0 ? 0.56 : 0.34);
      const a1 = a0 + spread;
      const isSecondary = i % 4 === 2 && density > 0.55;
      backShapes.push({
        type: 'polygon',
        points: [
          [rayOriginX, rayOriginY],
          [rayOriginX + Math.cos(a0) * big, rayOriginY + Math.sin(a0) * big],
          [rayOriginX + Math.cos(a1) * big, rayOriginY + Math.sin(a1) * big],
        ],
        fill: isSecondary ? palette.secondary : palette.accent,
        opacity: isSecondary ? 0.38 : 0.84,
      });
    }
  }

  // 3. 主體背後至上主義幾何圓盤與同心軌道弧線
  const diskRadius = minDim * (0.2 + 0.12 * density);
  const diskX = clamp(cx + (v1x > cx ? -0.05 : 0.05) * width, width * 0.24, width * 0.76);
  const diskY = clamp(cy - 0.04 * height, height * 0.25, height * 0.7);

  backShapes.push({
    type: 'circle',
    cx: diskX,
    cy: diskY,
    r: diskRadius,
    fill: config.sunburstRays ? palette.paper : palette.accent,
    opacity: config.sunburstRays ? 0.92 : 0.9,
  });

  if (density > 0.35) {
    backShapes.push({
      type: 'arc',
      cx: diskX + minDim * 0.028,
      cy: diskY - minDim * 0.02,
      r: diskRadius * 1.18,
      startAngle: rad - 1.1,
      endAngle: rad + 1.4,
      stroke: palette.ink,
      strokeWidth: Math.max(2.5, minDim * 0.008),
    });
  }

  // 4. 霍夫真實圖片結構支撐梁（全數歸於主體後方，嚴禁劈開人像或核心主體）
  if (config.houghBeams && houghLines.length > 0) {
    const beamCount = Math.min(houghLines.length, Math.max(2, Math.round(2 + density * 5)));
    for (let i = 0; i < beamCount; i++) {
      const ln = houghLines[i];
      const sw = minDim * (i === 0 ? 0.015 : i < 3 ? 0.0095 : 0.0055) * (0.65 + 0.45 * ln.strength);
      backShapes.push({
        type: 'line',
        x1: ln.x1 * width,
        y1: ln.y1 * height,
        x2: ln.x2 * width,
        y2: ln.y2 * height,
        stroke: i === 1 ? palette.accent : palette.ink,
        strokeWidth: Math.max(2, sw),
        opacity: i === 0 ? 0.86 : 0.74,
      });
    }
  }

  // 5. El Lissitzky 朱紅銳角楔形（與標語帶強制上下互斥，絕不被標語帶遮蓋）
  if (config.redWedge) {
    const wedgeLeft = v1x < width * 0.5;
    const wedgeTop = hasRibbon ? !ribbonAtTop : v1y < height * 0.5;
    const cornerX = wedgeLeft ? -width * 0.03 : width * 1.03;
    const cornerY = wedgeTop ? -height * 0.03 : height * 1.03;

    const targetX = cx + (wedgeLeft ? -minDim * 0.06 : minDim * 0.06);
    const targetY = cy + (wedgeTop ? -minDim * 0.05 : minDim * 0.05);
    const vx = targetX - cornerX;
    const vy = targetY - cornerY;
    const dist = Math.max(1, Math.hypot(vx, vy));
    const ux = vx / dist;
    const uy = vy / dist;
    const nx = -uy;
    const ny = ux;

    const stopRatio = clamp(0.62 - 0.1 * (1 - density), 0.46, 0.66);
    const tipX = cornerX + vx * stopRatio;
    const tipY = cornerY + vy * stopRatio;
    const baseHalfW = minDim * (0.1 + 0.065 * density);

    frontShapes.push({
      type: 'polygon',
      points: [
        [tipX, tipY],
        [cornerX + nx * baseHalfW, cornerY + ny * baseHalfW],
        [cornerX - nx * baseHalfW * 0.72, cornerY - ny * baseHalfW * 0.72],
      ],
      fill: palette.accent,
      opacity: 0.94,
    });

    frontShapes.push({
      type: 'line',
      x1: cornerX + nx * baseHalfW * 0.92,
      y1: cornerY + ny * baseHalfW * 0.92,
      x2: tipX + ux * minDim * 0.055,
      y2: tipY + uy * minDim * 0.055,
      stroke: palette.ink,
      strokeWidth: Math.max(2.5, minDim * 0.008),
      opacity: 0.94,
    });
  }

  // 6. 次負空間非對稱幾何配重塊（遠離主體核心，維持清晰呼吸空間）
  const outVecX = v2x - cx;
  const outVecY = v2y - cy;
  const outLen = Math.hypot(outVecX, outVecY) || 1;
  const safeV2x = clamp(v2x + (outVecX / outLen) * minDim * 0.04, width * 0.14, width * 0.86);
  const safeV2y = clamp(v2y + (outVecY / outLen) * minDim * 0.04, height * 0.22, height * 0.82);

  const barLen = minDim * (0.19 + 0.11 * density);
  const barThick = minDim * (0.022 + 0.014 * density);
  backShapes.push({
    type: 'polygon',
    points: makeRotatedRect(safeV2x, safeV2y, barLen, barThick, rad),
    fill: palette.ink,
    opacity: 0.92,
  });

  if (density > 0.45) {
    const sqSize = minDim * (0.045 + 0.022 * density);
    backShapes.push({
      type: 'polygon',
      points: makeRotatedRect(
        safeV2x + perpX * barThick * 1.55,
        safeV2y + perpY * barThick * 1.55,
        sqSize,
        sqSize,
        rad
      ),
      fill: palette.secondary,
      opacity: 0.9,
    });

    // 印刷十字套準標記
    const crossX = clamp(v1x, width * 0.14, width * 0.86);
    const crossY = clamp(v1y, height * 0.22, height * 0.82);
    const arm = minDim * 0.024;
    const sw = Math.max(2, minDim * 0.0045);
    frontShapes.push(
      { type: 'line', x1: crossX - arm, y1: crossY, x2: crossX + arm, y2: crossY, stroke: palette.ink, strokeWidth: sw, opacity: 0.85 },
      { type: 'line', x1: crossX, y1: crossY - arm, x2: crossX, y2: crossY + arm, stroke: palette.ink, strokeWidth: sw, opacity: 0.85 }
    );
  }

  // 7. 構成主義傾斜粗黑標語帶（收斂傾角 +/- 8 deg、置於內框安全距）
  let ribbon = null;
  if (hasRibbon) {
    const ribAngleDeg = clamp(angleDeg * 0.24, -8, 8) || -6;
    const ribRad = (ribAngleDeg * Math.PI) / 180;
    const ribY = ribbonAtTop ? height * 0.165 : height * 0.835;
    const ribX = width * 0.5;
    const bandH = minDim * 0.112;
    const bandW = Math.hypot(width, height) * 0.98;

    frontShapes.push({
      type: 'polygon',
      points: makeRotatedRect(ribX + minDim * 0.008, ribY + minDim * 0.011, bandW, bandH, ribRad),
      fill: palette.accent,
      opacity: 0.94,
    });

    frontShapes.push({
      type: 'polygon',
      points: makeRotatedRect(ribX, ribY, bandW, bandH, ribRad),
      fill: palette.ink,
      opacity: 0.98,
    });

    ribbon = {
      cx: ribX,
      cy: ribY,
      angleDeg: ribAngleDeg,
      bandH,
      headline: (config.headline || '').trim(),
      subline: (config.subline || '').trim(),
      textColor: palette.paper,
      subBgColor: palette.paper,
      subTextColor: palette.ink,
      subStrokeColor: palette.ink,
    };
  }

  // 8. 最外層雙層海報裁切框與四角印刷套準線（位於裁切區域之外，永遠俐落不被蓋壓）
  frameShapes.push({
    type: 'rectStroke',
    x: margin,
    y: margin,
    w: width - margin * 2,
    h: height - margin * 2,
    stroke: palette.ink,
    strokeWidth: frameStroke,
  });
  frameShapes.push({
    type: 'rectStroke',
    x: innerInset + frameStroke * 0.3,
    y: innerInset + frameStroke * 0.3,
    w: width - (innerInset + frameStroke * 0.3) * 2,
    h: height - (innerInset + frameStroke * 0.3) * 2,
    stroke: palette.accent,
    strokeWidth: Math.max(1.5, frameStroke * 0.3),
  });

  // 四角細印刷裁切標記
  const cropLen = minDim * 0.022;
  const cropSw = Math.max(1.4, minDim * 0.003);
  const cOff = margin * 0.45;
  const corners = [
    [cOff, cOff, 1, 1],
    [width - cOff, cOff, -1, 1],
    [cOff, height - cOff, 1, -1],
    [width - cOff, height - cOff, -1, -1],
  ];
  for (const [x, y, sx, sy] of corners) {
    frameShapes.push(
      { type: 'line', x1: x, y1: y, x2: x + sx * cropLen, y2: y, stroke: palette.ink, strokeWidth: cropSw, opacity: 0.7 },
      { type: 'line', x1: x, y1: y, x2: x, y2: y + sy * cropLen, stroke: palette.ink, strokeWidth: cropSw, opacity: 0.7 }
    );
  }

  return { innerFrame, backShapes, frontShapes, frameShapes, ribbon };
}
