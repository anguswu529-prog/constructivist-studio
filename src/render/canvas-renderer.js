/**
 * 構成主義海報 Canvas 2D 高解析渲染器與演算法診斷視圖繪製器
 * 支援四種檢視：final（成品）/ saliency（顯著性遮罩）/ analysis（張力場與霍夫骨架）/ original（原圖）
 */

function drawShape(ctx, shape) {
  ctx.save();
  if (shape.opacity !== undefined) ctx.globalAlpha = shape.opacity;

  if (shape.type === 'polygon') {
    ctx.beginPath();
    const pts = shape.points;
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    ctx.fillStyle = shape.fill;
    ctx.fill();
  } else if (shape.type === 'circle') {
    ctx.beginPath();
    ctx.arc(shape.cx, shape.cy, shape.r, 0, Math.PI * 2);
    ctx.fillStyle = shape.fill;
    ctx.fill();
  } else if (shape.type === 'arc') {
    ctx.beginPath();
    ctx.arc(shape.cx, shape.cy, shape.r, shape.startAngle, shape.endAngle);
    ctx.strokeStyle = shape.stroke;
    ctx.lineWidth = shape.strokeWidth;
    ctx.lineCap = 'butt';
    ctx.stroke();
  } else if (shape.type === 'line') {
    ctx.beginPath();
    ctx.moveTo(shape.x1, shape.y1);
    ctx.lineTo(shape.x2, shape.y2);
    ctx.strokeStyle = shape.stroke;
    ctx.lineWidth = shape.strokeWidth;
    ctx.lineCap = 'butt';
    ctx.stroke();
  } else if (shape.type === 'rectStroke') {
    ctx.strokeStyle = shape.stroke;
    ctx.lineWidth = shape.strokeWidth;
    ctx.strokeRect(shape.x, shape.y, shape.w, shape.h);
  }

  ctx.restore();
}

function drawPolyline(ctx, pts) {
  if (pts.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.stroke();
}

function drawRibbonText(ctx, ribbon, width, height) {
  if (!ribbon) return;
  const minDim = Math.min(width, height);
  ctx.save();
  ctx.translate(ribbon.cx, ribbon.cy);
  ctx.rotate((ribbon.angleDeg * Math.PI) / 180);

  if (ribbon.headline) {
    const fontSize = Math.round(ribbon.bandH * 0.58);
    ctx.font = `900 ${fontSize}px "Noto Sans TC", "Microsoft JhengHei", "Arial Black", sans-serif`;
    ctx.fillStyle = ribbon.textColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const maxW = width * 0.86;
    ctx.fillText(ribbon.headline, 0, ribbon.subline ? -ribbon.bandH * 0.1 : 0, maxW);
  }

  if (ribbon.subline) {
    const subSize = Math.max(10, Math.round(ribbon.bandH * 0.21));
    ctx.font = `700 ${subSize}px "JetBrains Mono", "Consolas", monospace`;
    const metrics = ctx.measureText(ribbon.subline);
    const padX = minDim * 0.02;
    const tagW = Math.min(width * 0.72, metrics.width + padX * 2);
    const tagH = subSize * 1.5;
    const tagY = ribbon.headline ? ribbon.bandH * 0.58 : 0;
    const tagX = width * 0.12;

    ctx.fillStyle = ribbon.subBgColor;
    ctx.fillRect(tagX - tagW * 0.5, tagY - tagH * 0.5, tagW, tagH);
    ctx.strokeStyle = ribbon.subStrokeColor;
    ctx.lineWidth = Math.max(1.8, minDim * 0.003);
    ctx.strokeRect(tagX - tagW * 0.5, tagY - tagH * 0.5, tagW, tagH);

    ctx.fillStyle = ribbon.subTextColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ribbon.subline, tagX, tagY + 0.5, tagW - padX);
  }

  ctx.restore();
}

/** 確定性 PRNG（Mulberry32）產生舊紙張凸版油墨微紋理與柔和紙緣暖色暗角 */
function applyLetterpressGrain(ctx, width, height, intensity) {
  if (intensity <= 0.02) return;
  const tileSize = 256;
  const tile = document.createElement('canvas');
  tile.width = tileSize;
  tile.height = tileSize;
  const tctx = tile.getContext('2d');
  const img = tctx.createImageData(tileSize, tileSize);
  const d = img.data;

  let seed = 19240519;
  const rand = () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  for (let i = 0; i < d.length; i += 4) {
    const r = rand();
    const isSpeck = r > 0.968 ? 1 : r < 0.028 ? -1 : 0;
    const base = isSpeck > 0 ? 255 : isSpeck < 0 ? 18 : Math.floor(115 + (r - 0.5) * 85);
    d[i] = base;
    d[i + 1] = Math.max(0, base - 4);
    d[i + 2] = Math.max(0, base - 12);
    d[i + 3] = Math.round((isSpeck !== 0 ? 40 : 22) * intensity);
  }
  tctx.putImageData(img, 0, 0);

  tctx.strokeStyle = `rgba(38, 30, 22, ${0.085 * intensity})`;
  tctx.lineWidth = 0.7;
  for (let i = 0; i < 64; i++) {
    const x = rand() * tileSize;
    const y = rand() * tileSize;
    const ang = rand() * Math.PI * 2;
    const len = 5 + rand() * 16;
    tctx.beginPath();
    tctx.moveTo(x, y);
    tctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    tctx.stroke();
  }

  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  const pattern = ctx.createPattern(tile, 'repeat');
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, width, height);

  // 極細微紙張邊緣泛黃暗角
  const radGrad = ctx.createRadialGradient(
    width * 0.5,
    height * 0.5,
    Math.min(width, height) * 0.36,
    width * 0.5,
    height * 0.5,
    Math.hypot(width, height) * 0.62
  );
  radGrad.addColorStop(0, 'rgba(255,255,255,0)');
  radGrad.addColorStop(1, `rgba(92,72,44,${0.14 * intensity})`);
  ctx.fillStyle = radGrad;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

/** 渲染幾何色塊場景（單純轉換色塊・不增減構圖） */
export function renderFacetScene(canvas, scene, showWireframe = false) {
  const { width, height, bgColor, shapes, paperGrain } = scene;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, width, height);

  ctx.lineJoin = 'miter';
  for (const shape of shapes) {
    ctx.beginPath();
    for (const ring of shape.subpaths) {
      if (ring.length < 3) continue;
      ctx.moveTo(ring[0][0], ring[0][1]);
      for (let i = 1; i < ring.length; i++) {
        ctx.lineTo(ring[i][0], ring[i][1]);
      }
      ctx.closePath();
    }
    ctx.fillStyle = shape.fill;
    ctx.fill('evenodd');

    // 極細同色描邊消除瀏覽器次像素抗鋸齒細縫；線框診斷模式則以炭黑細線呈現純拓撲切面
    ctx.strokeStyle = showWireframe ? 'rgba(20, 19, 18, 0.72)' : shape.fill;
    ctx.lineWidth = showWireframe ? Math.max(1, Math.min(width, height) * 0.0014) : 0.65;
    ctx.stroke();
  }

  if (!showWireframe && paperGrain > 0.02) {
    applyLetterpressGrain(ctx, width, height, paperGrain);
  }
  ctx.restore();
}

/** 渲染最終構成主義海報場景或幾何色塊場景到 Canvas */
export function renderConstructivistScene(canvas, scene) {
  if (scene.kind === 'facet') {
    renderFacetScene(canvas, scene, false);
    return;
  }
  const { width, height, palette, layout, subject, paperGrain } = scene;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }

  const ctx = canvas.getContext('2d');
  ctx.save();

  // 1. 紙張底色
  ctx.fillStyle = palette.paper;
  ctx.fillRect(0, 0, width, height);

  // 2. 內框出血裁切區域（確保幾何、光束、紅楔與標語帶整齊收束於印刷內框）
  ctx.save();
  if (layout.innerFrame) {
    const f = layout.innerFrame;
    ctx.beginPath();
    ctx.rect(f.x, f.y, f.w, f.h);
    ctx.clip();
  }

  for (const shape of layout.backShapes) {
    drawShape(ctx, shape);
  }

  // 3. 前景純向量紙底剪影（遮擋背景光束，重現拼貼層次）
  if (subject.silhouettes.length > 0) {
    ctx.save();
    ctx.fillStyle = palette.paper;
    for (const poly of subject.silhouettes) {
      ctx.beginPath();
      ctx.moveTo(poly[0][0], poly[0][1]);
      for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i][0], poly[i][1]);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  // 4. 前景全向量色塊／變寬斜線／旋轉半調網點
  for (const r of subject.rects) {
    ctx.fillStyle = r.fill;
    ctx.fillRect(r.x, r.y, r.w, r.h);
  }
  for (const poly of subject.polygons) {
    ctx.beginPath();
    ctx.moveTo(poly.points[0][0], poly.points[0][1]);
    for (let i = 1; i < poly.points.length; i++) {
      ctx.lineTo(poly.points[i][0], poly.points[i][1]);
    }
    ctx.closePath();
    ctx.fillStyle = poly.fill;
    ctx.fill();
  }
  for (const c of subject.circles) {
    ctx.beginPath();
    ctx.arc(c.cx, c.cy, c.r, 0, Math.PI * 2);
    ctx.fillStyle = c.fill;
    ctx.fill();
  }

  // 5. 朱紅與炭黑雙層錯位版畫輪廓線
  if (subject.edgePolylines.length > 0) {
    ctx.save();
    ctx.lineCap = 'square';
    ctx.lineJoin = 'miter';
    ctx.lineWidth = subject.edgeStrokeWidth;

    if (Math.hypot(subject.redOffset.dx, subject.redOffset.dy) > 0.3) {
      ctx.save();
      ctx.translate(subject.redOffset.dx, subject.redOffset.dy);
      ctx.strokeStyle = palette.accent;
      ctx.globalAlpha = 0.85;
      for (const pl of subject.edgePolylines) drawPolyline(ctx, pl);
      ctx.restore();
    }

    ctx.strokeStyle = palette.ink;
    ctx.globalAlpha = 0.92;
    for (const pl of subject.edgePolylines) drawPolyline(ctx, pl);
    ctx.restore();
  }

  // 6. 前景紅楔、十字定位標記與標語帶
  for (const shape of layout.frontShapes) {
    drawShape(ctx, shape);
  }
  drawRibbonText(ctx, layout.ribbon, width, height);
  ctx.restore();

  // 7. 最外層雙層海報裁切框與四角套準標記
  for (const shape of layout.frameShapes || []) {
    drawShape(ctx, shape);
  }

  // 8. 凸版印刷舊紙張質感
  applyLetterpressGrain(ctx, width, height, paperGrain);
  ctx.restore();
}

/** 渲染診斷視圖（顯著性熱圖 / 張力與霍夫分析圖 / 原圖） */
export function renderDiagnosticView(canvas, viewMode, sourceImage, analysis, scene) {
  const { width, height } = scene;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, width, height);

  if (viewMode === 'original') {
    ctx.drawImage(sourceImage, 0, 0, width, height);
    return;
  }

  if (scene.kind === 'facet' && viewMode === 'wireframe') {
    renderFacetScene(canvas, scene, true);
    return;
  }

  if (viewMode === 'saliency') {
    const aw = analysis.width;
    const ah = analysis.height;
    const tmp = document.createElement('canvas');
    tmp.width = aw;
    tmp.height = ah;
    const tctx = tmp.getContext('2d');
    const img = tctx.createImageData(aw, ah);
    const { saliencyMap, binaryMask } = analysis.saliency;

    for (let i = 0; i < aw * ah; i++) {
      const s = saliencyMap[i];
      const fg = binaryMask[i];
      const p = i * 4;
      // 構成主義風格熱圖：背景炭灰、中段米黃、前景高亮朱紅
      img.data[p] = Math.round(fg ? 205 + s * 45 : 26 + s * 115);
      img.data[p + 1] = Math.round(fg ? 42 + s * 58 : 25 + s * 105);
      img.data[p + 2] = Math.round(fg ? 32 + s * 35 : 24 + s * 86);
      img.data[p + 3] = 255;
    }
    tctx.putImageData(img, 0, 0);
    ctx.drawImage(tmp, 0, 0, width, height);

    // 繪製主體向量剪影輪廓確認去背品質
    ctx.save();
    ctx.strokeStyle = '#F5EFE2';
    ctx.lineWidth = Math.max(2, Math.min(width, height) * 0.004);
    for (const poly of scene.subject.silhouettes) {
      ctx.beginPath();
      ctx.moveTo(poly[0][0], poly[0][1]);
      for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i][0], poly[i][1]);
      ctx.closePath();
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  // analysis 視圖：原圖低飽和底 + 霍夫結構線 + 結構張量軸線 + 距離變換負空間圓
  ctx.save();
  ctx.filter = 'grayscale(100%) contrast(115%) brightness(70%)';
  ctx.drawImage(sourceImage, 0, 0, width, height);
  ctx.restore();

  // 霍夫偵測直線
  ctx.save();
  for (let i = 0; i < analysis.houghLines.length; i++) {
    const ln = analysis.houghLines[i];
    ctx.strokeStyle = i < 2 ? '#D92B2B' : '#F0C646';
    ctx.lineWidth = i < 2 ? 3.5 : 2;
    ctx.beginPath();
    ctx.moveTo(ln.x1 * width, ln.y1 * height);
    ctx.lineTo(ln.x2 * width, ln.y2 * height);
    ctx.stroke();
  }

  // 距離變換最大負空間圓
  const minDim = Math.min(width, height);
  const drawVoidCircle = (v, color, label) => {
    const vx = v.x * width;
    const vy = v.y * height;
    const vr = Math.max(18, v.r * minDim);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.5;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.arc(vx, vy, vr, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = color;
    ctx.font = '700 13px "JetBrains Mono", monospace';
    ctx.fillText(label, vx - 30, vy + 4);
  };
  drawVoidCircle(analysis.voids.primary, '#F4EDE0', 'VOID-1');
  drawVoidCircle(analysis.voids.secondary, '#D4A027', 'VOID-2');

  // 主體質心與結構張量主導力學斜軸
  const cx = analysis.saliency.centroid.x * width;
  const cy = analysis.saliency.centroid.y * height;
  const rad = (scene.angleDeg * Math.PI) / 180;
  const axisLen = minDim * 0.34;
  ctx.strokeStyle = '#FF3B30';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(cx - Math.cos(rad) * axisLen, cy - Math.sin(rad) * axisLen);
  ctx.lineTo(cx + Math.cos(rad) * axisLen, cy + Math.sin(rad) * axisLen);
  ctx.stroke();

  ctx.fillStyle = '#FF3B30';
  ctx.beginPath();
  ctx.arc(cx, cy, 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
}
