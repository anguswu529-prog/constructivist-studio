/**
 * 純向量 SVG 1.1 匯出器（零點陣圖嵌入）
 * 嚴格依據 ConstructivistScene IR 生成可無限縮放、可印刷編輯之標準向量檔案
 */

function fmt(n) {
  return Number(n).toFixed(1).replace(/\.0$/, '');
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function pointsToAttr(points) {
  return points.map(([x, y]) => `${fmt(x)},${fmt(y)}`).join(' ');
}

function arcToPath(cx, cy, r, startAngle, endAngle) {
  const x1 = cx + Math.cos(startAngle) * r;
  const y1 = cy + Math.sin(startAngle) * r;
  const x2 = cx + Math.cos(endAngle) * r;
  const y2 = cy + Math.sin(endAngle) * r;
  let delta = endAngle - startAngle;
  while (delta < 0) delta += Math.PI * 2;
  const largeArc = delta > Math.PI ? 1 : 0;
  return `M ${fmt(x1)} ${fmt(y1)} A ${fmt(r)} ${fmt(r)} 0 ${largeArc} 1 ${fmt(x2)} ${fmt(y2)}`;
}

function serializeShape(shape) {
  const op = shape.opacity !== undefined && shape.opacity < 0.99 ? ` opacity="${fmt(shape.opacity)}"` : '';
  if (shape.type === 'polygon') {
    return `<polygon points="${pointsToAttr(shape.points)}" fill="${shape.fill}"${op}/>`;
  }
  if (shape.type === 'circle') {
    return `<circle cx="${fmt(shape.cx)}" cy="${fmt(shape.cy)}" r="${fmt(shape.r)}" fill="${shape.fill}"${op}/>`;
  }
  if (shape.type === 'arc') {
    return `<path d="${arcToPath(shape.cx, shape.cy, shape.r, shape.startAngle, shape.endAngle)}" fill="none" stroke="${shape.stroke}" stroke-width="${fmt(shape.strokeWidth)}" stroke-linecap="butt"${op}/>`;
  }
  if (shape.type === 'line') {
    return `<line x1="${fmt(shape.x1)}" y1="${fmt(shape.y1)}" x2="${fmt(shape.x2)}" y2="${fmt(shape.y2)}" stroke="${shape.stroke}" stroke-width="${fmt(shape.strokeWidth)}" stroke-linecap="butt"${op}/>`;
  }
  if (shape.type === 'rectStroke') {
    return `<rect x="${fmt(shape.x)}" y="${fmt(shape.y)}" width="${fmt(shape.w)}" height="${fmt(shape.h)}" fill="none" stroke="${shape.stroke}" stroke-width="${fmt(shape.strokeWidth)}"${op}/>`;
  }
  return '';
}

function serializeRibbon(ribbon, width, height) {
  if (!ribbon) return '';
  const minDim = Math.min(width, height);
  const parts = [];
  parts.push(`<g transform="translate(${fmt(ribbon.cx)} ${fmt(ribbon.cy)}) rotate(${fmt(ribbon.angleDeg)})">`);

  if (ribbon.headline) {
    const fontSize = Math.round(ribbon.bandH * 0.58);
    const yPos = ribbon.subline ? -ribbon.bandH * 0.1 : 0;
    parts.push(
      `<text x="0" y="${fmt(yPos)}" fill="${ribbon.textColor}" font-family="'Noto Sans TC','Microsoft JhengHei','Arial Black',sans-serif" font-weight="900" font-size="${fontSize}" text-anchor="middle" dominant-baseline="central">${escapeXml(ribbon.headline)}</text>`
    );
  }

  if (ribbon.subline) {
    const subSize = Math.max(10, Math.round(ribbon.bandH * 0.21));
    const estW = Math.min(width * 0.72, ribbon.subline.length * subSize * 0.68 + minDim * 0.04);
    const tagH = subSize * 1.5;
    const tagY = ribbon.headline ? ribbon.bandH * 0.58 : 0;
    const tagX = width * 0.12;
    const sw = Math.max(1.8, minDim * 0.003);
    parts.push(
      `<rect x="${fmt(tagX - estW * 0.5)}" y="${fmt(tagY - tagH * 0.5)}" width="${fmt(estW)}" height="${fmt(tagH)}" fill="${ribbon.subBgColor}" stroke="${ribbon.subStrokeColor}" stroke-width="${fmt(sw)}"/>`
    );
    parts.push(
      `<text x="${fmt(tagX)}" y="${fmt(tagY)}" fill="${ribbon.subTextColor}" font-family="'JetBrains Mono','Consolas',monospace" font-weight="700" font-size="${subSize}" text-anchor="middle" dominant-baseline="central">${escapeXml(ribbon.subline)}</text>`
    );
  }

  parts.push('</g>');
  return parts.join('\n    ');
}

function subpathsToD(subpaths) {
  return subpaths
    .filter((ring) => ring.length >= 3)
    .map((ring) => `M ${fmt(ring[0][0])} ${fmt(ring[0][1])} ` + ring.slice(1).map(([x, y]) => `L ${fmt(x)} ${fmt(y)}`).join(' ') + ' Z')
    .join(' ');
}

/** 匯出純向量幾何色塊 SVG（零點陣、無縫密合多邊形） */
function exportFacetSceneToSvg(scene) {
  const { width, height, bgColor, shapes, paperGrain } = scene;
  const out = [];
  out.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" shape-rendering="geometricPrecision">`
  );
  if (paperGrain > 0.05) {
    out.push(`  <defs>`);
    out.push(`    <filter id="letterpress-grain" x="0" y="0" width="100%" height="100%">`);
    out.push(`      <feTurbulence type="fractalNoise" baseFrequency="0.72" numOctaves="3" seed="1924" result="noise"/>`);
    out.push(`      <feColorMatrix type="saturate" values="0" in="noise" result="mono"/>`);
    out.push(`      <feComponentTransfer in="mono"><feFuncA type="linear" slope="${fmt(paperGrain * 0.14)}"/></feComponentTransfer>`);
    out.push(`    </filter>`);
    out.push(`  </defs>`);
  }
  out.push(`  <rect x="0" y="0" width="${width}" height="${height}" fill="${bgColor}"/>`);
  out.push(`  <g id="layer-color-facets" stroke-linejoin="miter">`);
  for (const shape of shapes) {
    const d = subpathsToD(shape.subpaths);
    if (!d) continue;
    out.push(
      `    <path d="${d}" fill="${shape.fill}" stroke="${shape.fill}" stroke-width="0.45" fill-rule="evenodd"/>`
    );
  }
  out.push(`  </g>`);
  if (paperGrain > 0.05) {
    out.push(`  <rect x="0" y="0" width="${width}" height="${height}" fill="#1E1812" filter="url(#letterpress-grain)" style="mix-blend-mode:multiply"/>`);
  }
  out.push(`</svg>`);
  return out.join('\n');
}

/** 將 ConstructivistScene 或 FacetScene 轉換為完整純向量 SVG 字串 */
export function exportSceneToSvg(scene) {
  if (scene.kind === 'facet') {
    return exportFacetSceneToSvg(scene);
  }
  const { width, height, palette, layout, subject, paperGrain } = scene;
  const out = [];

  out.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" shape-rendering="geometricPrecision">`
  );
  const f = layout.innerFrame || { x: 0, y: 0, w: width, h: height };
  out.push(`  <defs>`);
  out.push(`    <clipPath id="poster-clip"><rect x="0" y="0" width="${width}" height="${height}"/></clipPath>`);
  out.push(`    <clipPath id="inner-frame-clip"><rect x="${fmt(f.x)}" y="${fmt(f.y)}" width="${fmt(f.w)}" height="${fmt(f.h)}"/></clipPath>`);
  if (paperGrain > 0.05) {
    out.push(`    <filter id="letterpress-grain" x="0" y="0" width="100%" height="100%">`);
    out.push(`      <feTurbulence type="fractalNoise" baseFrequency="0.72" numOctaves="3" seed="1924" result="noise"/>`);
    out.push(`      <feColorMatrix type="saturate" values="0" in="noise" result="mono"/>`);
    out.push(`      <feComponentTransfer in="mono" result="softNoise">`);
    out.push(`        <feFuncA type="linear" slope="${fmt(paperGrain * 0.16)}"/>`);
    out.push(`      </feComponentTransfer>`);
    out.push(`    </filter>`);
  }
  out.push(`  </defs>`);

  out.push(`  <g clip-path="url(#poster-clip)">`);
  out.push(`    <rect x="0" y="0" width="${width}" height="${height}" fill="${palette.paper}"/>`);
  out.push(`    <g clip-path="url(#inner-frame-clip)">`);

  // 背景構成幾何
  out.push(`    <g id="layer-background">`);
  for (const s of layout.backShapes) {
    const line = serializeShape(s);
    if (line) out.push(`      ${line}`);
  }
  out.push(`    </g>`);

  // 主體不透明剪影底
  if (subject.silhouettes.length > 0) {
    out.push(`    <g id="layer-silhouette" fill="${palette.paper}">`);
    for (const poly of subject.silhouettes) {
      out.push(`      <polygon points="${pointsToAttr(poly)}"/>`);
    }
    out.push(`    </g>`);
  }

  // 主體純向量色塊／變寬斜線／旋轉半調圓點
  out.push(`    <g id="layer-subject-halftone">`);
  for (const r of subject.rects) {
    out.push(
      `      <rect x="${fmt(r.x)}" y="${fmt(r.y)}" width="${fmt(r.w)}" height="${fmt(r.h)}" fill="${r.fill}"/>`
    );
  }
  for (const poly of subject.polygons) {
    out.push(`      <polygon points="${pointsToAttr(poly.points)}" fill="${poly.fill}"/>`);
  }
  for (const c of subject.circles) {
    out.push(`      <circle cx="${fmt(c.cx)}" cy="${fmt(c.cy)}" r="${fmt(c.r)}" fill="${c.fill}"/>`);
  }
  out.push(`    </g>`);

  // 雙層朱紅與炭黑錯位版畫輪廓線
  if (subject.edgePolylines.length > 0) {
    const dStr = subject.edgePolylines
      .map((pl) => `M ${pl.map(([x, y]) => `${fmt(x)} ${fmt(y)}`).join(' L ')}`)
      .join(' ');
    const sw = fmt(subject.edgeStrokeWidth);
    out.push(`    <g id="layer-edge-cuts" fill="none" stroke-linecap="square" stroke-linejoin="miter" stroke-width="${sw}">`);
    if (Math.hypot(subject.redOffset.dx, subject.redOffset.dy) > 0.3) {
      out.push(
        `      <path d="${dStr}" stroke="${palette.accent}" opacity="0.85" transform="translate(${fmt(subject.redOffset.dx)} ${fmt(subject.redOffset.dy)})"/>`
      );
    }
    out.push(`      <path d="${dStr}" stroke="${palette.ink}" opacity="0.92"/>`);
    out.push(`    </g>`);
  }

  // 前景紅楔、配重幾何與邊框
  out.push(`    <g id="layer-foreground">`);
  for (const s of layout.frontShapes) {
    const line = serializeShape(s);
    if (line) out.push(`      ${line}`);
  }
  out.push(`    </g>`);

  // 標語文字帶
  if (layout.ribbon) {
    out.push(`      <g id="layer-typography">`);
    out.push(`        ${serializeRibbon(layout.ribbon, width, height)}`);
    out.push(`      </g>`);
  }
  out.push(`    </g>`);

  // 最外層雙層海報裁切框與四角印刷套準標記
  if (layout.frameShapes?.length) {
    out.push(`    <g id="layer-frame">`);
    for (const s of layout.frameShapes) {
      const line = serializeShape(s);
      if (line) out.push(`      ${line}`);
    }
    out.push(`    </g>`);
  }

  // 向量噪點紋理覆蓋層
  if (paperGrain > 0.05) {
    out.push(`    <rect x="0" y="0" width="${width}" height="${height}" fill="#1E1812" filter="url(#letterpress-grain)" style="mix-blend-mode:multiply"/>`);
  }

  out.push(`  </g>`);
  out.push(`</svg>`);
  return out.join('\n');
}
