/**
 * 雙模式 Canvas 2D 精簡渲染器（快取凸版紙紋 Tile + 零冗餘繪圖原語 + 演算法診斷視圖）
 */

const grainCache = new Map();

function drawShape(ctx, s) {
  ctx.save();
  if (s.opacity !== undefined) ctx.globalAlpha = s.opacity;
  if (s.type === 'polygon') {
    ctx.beginPath();
    ctx.moveTo(s.points[0][0], s.points[0][1]);
    for (let i = 1; i < s.points.length; i++) ctx.lineTo(s.points[i][0], s.points[i][1]);
    ctx.closePath();
    ctx.fillStyle = s.fill;
    ctx.fill();
  } else if (s.type === 'circle') {
    ctx.beginPath();
    ctx.arc(s.cx, s.cy, s.r, 0, Math.PI * 2);
    ctx.fillStyle = s.fill;
    ctx.fill();
  } else if (s.type === 'arc') {
    ctx.beginPath();
    ctx.arc(s.cx, s.cy, s.r, s.startAngle, s.endAngle);
    ctx.strokeStyle = s.stroke; ctx.lineWidth = s.strokeWidth; ctx.lineCap = 'butt';
    ctx.stroke();
  } else if (s.type === 'line') {
    ctx.beginPath();
    ctx.moveTo(s.x1, s.y1); ctx.lineTo(s.x2, s.y2);
    ctx.strokeStyle = s.stroke; ctx.lineWidth = s.strokeWidth; ctx.lineCap = 'butt';
    ctx.stroke();
  } else if (s.type === 'rectStroke') {
    ctx.strokeStyle = s.stroke; ctx.lineWidth = s.strokeWidth;
    ctx.strokeRect(s.x, s.y, s.w, s.h);
  }
  ctx.restore();
}

function drawRibbon(ctx, r, w, h) {
  if (!r) return;
  const minD = Math.min(w, h);
  ctx.save();
  ctx.translate(r.cx, r.cy);
  ctx.rotate((r.angleDeg * Math.PI) / 180);
  if (r.headline) {
    ctx.font = `900 ${Math.round(r.bandH * 0.58)}px "Noto Sans TC","Microsoft JhengHei",sans-serif`;
    ctx.fillStyle = r.textColor; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(r.headline, 0, r.subline ? -r.bandH * 0.1 : 0, w * 0.86);
  }
  if (r.subline) {
    const subSz = Math.max(10, Math.round(r.bandH * 0.21));
    ctx.font = `700 ${subSz}px "JetBrains Mono","Consolas",monospace`;
    const padX = minD * 0.02, tw = Math.min(w * 0.72, ctx.measureText(r.subline).width + padX * 2);
    const th = subSz * 1.5, ty = r.headline ? r.bandH * 0.58 : 0, tx = w * 0.12;
    ctx.fillStyle = r.subBgColor; ctx.fillRect(tx - tw * 0.5, ty - th * 0.5, tw, th);
    ctx.strokeStyle = r.subStrokeColor; ctx.lineWidth = Math.max(1.8, minD * 0.003);
    ctx.strokeRect(tx - tw * 0.5, ty - th * 0.5, tw, th);
    ctx.fillStyle = r.subTextColor; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(r.subline, tx, ty + 0.5, tw - padX);
  }
  ctx.restore();
}

export function applyLetterpressGrain(ctx, w, h, intensity) {
  if (intensity <= 0.02) return;
  const key = Math.round(intensity * 20);
  let tile = grainCache.get(key);
  if (!tile) {
    const sz = 256;
    tile = document.createElement('canvas'); tile.width = sz; tile.height = sz;
    const tctx = tile.getContext('2d'), img = tctx.createImageData(sz, sz), d = img.data;
    let seed = 19240519;
    const rand = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    for (let i = 0; i < d.length; i += 4) {
      const r = rand(), sp = r > 0.968 ? 1 : r < 0.028 ? -1 : 0;
      const base = sp > 0 ? 255 : sp < 0 ? 18 : (115 + (r - 0.5) * 85) | 0;
      d[i] = base; d[i + 1] = Math.max(0, base - 4); d[i + 2] = Math.max(0, base - 12);
      d[i + 3] = Math.round((sp ? 40 : 22) * intensity);
    }
    tctx.putImageData(img, 0, 0);
    tctx.strokeStyle = `rgba(38,30,22,${0.085 * intensity})`; tctx.lineWidth = 0.7;
    for (let i = 0; i < 64; i++) {
      const x = rand() * sz, y = rand() * sz, a = rand() * Math.PI * 2, l = 5 + rand() * 16;
      tctx.beginPath(); tctx.moveTo(x, y); tctx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); tctx.stroke();
    }
    grainCache.set(key, tile);
  }
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = ctx.createPattern(tile, 'repeat');
  ctx.fillRect(0, 0, w, h);
  const g = ctx.createRadialGradient(w * 0.5, h * 0.5, Math.min(w, h) * 0.36, w * 0.5, h * 0.5, Math.hypot(w, h) * 0.62);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(1, `rgba(92,72,44,${0.14 * intensity})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

export function renderFacetScene(canvas, scene, wireframe = false) {
  const { width: w, height: h, bgColor, shapes, paperGrain } = scene;
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.clearRect(0, 0, w, h);
  if (bgColor && bgColor !== 'transparent') {
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.lineJoin = 'miter';
  ctx.miterLimit = 2.5;
  const wireW = Math.max(1, Math.min(w, h) * 0.0014);
  for (const s of shapes) {
    ctx.beginPath();
    for (const ring of s.subpaths) {
      if (ring.length < 3) continue;
      ctx.moveTo(ring[0][0], ring[0][1]);
      for (let i = 1; i < ring.length; i++) ctx.lineTo(ring[i][0], ring[i][1]);
      ctx.closePath();
    }
    ctx.fillStyle = s.fill; ctx.fill('evenodd');
    ctx.strokeStyle = wireframe ? 'rgba(20,19,18,0.72)' : s.fill;
    ctx.lineWidth = wireframe ? wireW : 0.65;
    ctx.stroke();
  }
  if (!wireframe) applyLetterpressGrain(ctx, w, h, paperGrain);
  ctx.restore();
}

export function renderConstructivistScene(canvas, scene) {
  if (scene.kind === 'facet') return renderFacetScene(canvas, scene, false);
  const { width: w, height: h, palette, layout, subject, paperGrain } = scene;
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.fillStyle = palette.paper; ctx.fillRect(0, 0, w, h);

  ctx.save();
  if (layout.innerFrame) { const f = layout.innerFrame; ctx.beginPath(); ctx.rect(f.x, f.y, f.w, f.h); ctx.clip(); }
  for (const s of layout.backShapes) drawShape(ctx, s);

  if (subject.silhouettes.length) {
    ctx.fillStyle = palette.paper;
    for (const p of subject.silhouettes) {
      ctx.beginPath(); ctx.moveTo(p[0][0], p[0][1]);
      for (let i = 1; i < p.length; i++) ctx.lineTo(p[i][0], p[i][1]);
      ctx.closePath(); ctx.fill();
    }
  }
  for (const r of subject.rects) { ctx.fillStyle = r.fill; ctx.fillRect(r.x, r.y, r.w, r.h); }
  for (const p of subject.polygons) {
    ctx.beginPath(); ctx.moveTo(p.points[0][0], p.points[0][1]);
    for (let i = 1; i < p.points.length; i++) ctx.lineTo(p.points[i][0], p.points[i][1]);
    ctx.closePath(); ctx.fillStyle = p.fill; ctx.fill();
  }
  for (const c of subject.circles) { ctx.beginPath(); ctx.arc(c.cx, c.cy, c.r, 0, Math.PI * 2); ctx.fillStyle = c.fill; ctx.fill(); }

  if (subject.edgePolylines.length) {
    const strokeLines = () => {
      ctx.beginPath();
      for (const pl of subject.edgePolylines) {
        ctx.moveTo(pl[0][0], pl[0][1]);
        for (let i = 1; i < pl.length; i++) ctx.lineTo(pl[i][0], pl[i][1]);
      }
      ctx.stroke();
    };
    ctx.save();
    ctx.lineCap = 'square'; ctx.lineJoin = 'miter'; ctx.lineWidth = subject.edgeStrokeWidth;
    if (Math.hypot(subject.redOffset.dx, subject.redOffset.dy) > 0.3) {
      ctx.save(); ctx.translate(subject.redOffset.dx, subject.redOffset.dy);
      ctx.strokeStyle = palette.accent; ctx.globalAlpha = 0.85; strokeLines(); ctx.restore();
    }
    ctx.strokeStyle = palette.ink; ctx.globalAlpha = 0.92; strokeLines();
    ctx.restore();
  }

  for (const s of layout.frontShapes) drawShape(ctx, s);
  drawRibbon(ctx, layout.ribbon, w, h);
  ctx.restore();

  for (const s of layout.frameShapes || []) drawShape(ctx, s);
  applyLetterpressGrain(ctx, w, h, paperGrain);
  ctx.restore();
}

export function renderDiagnosticView(canvas, viewMode, sourceImage, analysis, scene) {
  const { width: w, height: h } = scene;
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const ctx = canvas.getContext('2d');
  if (viewMode === 'original') { ctx.drawImage(sourceImage, 0, 0, w, h); return; }
  if (scene.kind === 'facet' && viewMode === 'wireframe') { renderFacetScene(canvas, scene, true); return; }

  if (viewMode === 'saliency') {
    const { width: aw, height: ah, saliency: { saliencyMap, binaryMask } } = analysis;
    const tmp = document.createElement('canvas'); tmp.width = aw; tmp.height = ah;
    const tctx = tmp.getContext('2d'), img = tctx.createImageData(aw, ah);
    for (let i = 0; i < aw * ah; i++) {
      const s = saliencyMap[i], fg = binaryMask[i], p = i << 2;
      img.data[p] = fg ? 205 + s * 45 : 26 + s * 115;
      img.data[p + 1] = fg ? 42 + s * 58 : 25 + s * 105;
      img.data[p + 2] = fg ? 32 + s * 35 : 24 + s * 86;
      img.data[p + 3] = 255;
    }
    tctx.putImageData(img, 0, 0);
    ctx.drawImage(tmp, 0, 0, w, h);
    ctx.strokeStyle = '#F5EFE2'; ctx.lineWidth = Math.max(2, Math.min(w, h) * 0.004);
    for (const p of scene.subject.silhouettes) {
      ctx.beginPath(); ctx.moveTo(p[0][0], p[0][1]);
      for (let i = 1; i < p.length; i++) ctx.lineTo(p[i][0], p[i][1]);
      ctx.closePath(); ctx.stroke();
    }
    return;
  }

  ctx.save();
  ctx.filter = 'grayscale(100%) contrast(115%) brightness(70%)';
  ctx.drawImage(sourceImage, 0, 0, w, h);
  ctx.restore();
  analysis.houghLines.forEach((l, i) => {
    ctx.strokeStyle = i < 2 ? '#D92B2B' : '#F0C646'; ctx.lineWidth = i < 2 ? 3.5 : 2;
    ctx.beginPath(); ctx.moveTo(l.x1 * w, l.y1 * h); ctx.lineTo(l.x2 * w, l.y2 * h); ctx.stroke();
  });
  const minD = Math.min(w, h);
  for (const [v, col, lb] of [[analysis.voids.primary, '#F4EDE0', 'VOID-1'], [analysis.voids.secondary, '#D4A027', 'VOID-2']]) {
    ctx.save(); ctx.strokeStyle = col; ctx.lineWidth = 2.5; ctx.setLineDash([8, 6]);
    ctx.beginPath(); ctx.arc(v.x * w, v.y * h, Math.max(18, v.r * minD), 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = col; ctx.font = '700 13px "JetBrains Mono",monospace'; ctx.fillText(lb, v.x * w - 28, v.y * h + 4);
    ctx.restore();
  }
  const cx = analysis.saliency.centroid.x * w, cy = analysis.saliency.centroid.y * h, rad = (scene.angleDeg * Math.PI) / 180, len = minD * 0.34;
  ctx.strokeStyle = '#FF3B30'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(cx - Math.cos(rad) * len, cy - Math.sin(rad) * len); ctx.lineTo(cx + Math.cos(rad) * len, cy + Math.sin(rad) * len); ctx.stroke();
  ctx.fillStyle = '#FF3B30'; ctx.beginPath(); ctx.arc(cx, cy, 8, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#FFF'; ctx.lineWidth = 2; ctx.stroke();
}
