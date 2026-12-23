/**
 * 雙模式純向量 SVG 1.1 匯出器（零點陣嵌入、XML 安全跳脫、高精度座標壓縮）
 */

const fmt = (n) => Number(n).toFixed(1).replace(/\.0$/, '');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const pts = (arr) => arr.map(([x, y]) => `${fmt(x)},${fmt(y)}`).join(' ');

const grainFilter = (g) =>
  g > 0.05
    ? `<filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.72" numOctaves="3" seed="1924" result="n"/><feColorMatrix type="saturate" values="0" in="n" result="m"/><feComponentTransfer in="m"><feFuncA type="linear" slope="${fmt(g * 0.15)}"/></feComponentTransfer></filter>`
    : '';

function serShape(s) {
  const op = s.opacity !== undefined && s.opacity < 0.99 ? ` opacity="${fmt(s.opacity)}"` : '';
  if (s.type === 'polygon') return `<polygon points="${pts(s.points)}" fill="${s.fill}"${op}/>`;
  if (s.type === 'circle') return `<circle cx="${fmt(s.cx)}" cy="${fmt(s.cy)}" r="${fmt(s.r)}" fill="${s.fill}"${op}/>`;
  if (s.type === 'line') return `<line x1="${fmt(s.x1)}" y1="${fmt(s.y1)}" x2="${fmt(s.x2)}" y2="${fmt(s.y2)}" stroke="${s.stroke}" stroke-width="${fmt(s.strokeWidth)}"${op}/>`;
  if (s.type === 'rectStroke') return `<rect x="${fmt(s.x)}" y="${fmt(s.y)}" width="${fmt(s.w)}" height="${fmt(s.h)}" fill="none" stroke="${s.stroke}" stroke-width="${fmt(s.strokeWidth)}"${op}/>`;
  if (s.type === 'arc') {
    const x1 = s.cx + Math.cos(s.startAngle) * s.r, y1 = s.cy + Math.sin(s.startAngle) * s.r;
    const x2 = s.cx + Math.cos(s.endAngle) * s.r, y2 = s.cy + Math.sin(s.endAngle) * s.r;
    const la = ((s.endAngle - s.startAngle + Math.PI * 4) % (Math.PI * 2)) > Math.PI ? 1 : 0;
    return `<path d="M ${fmt(x1)} ${fmt(y1)} A ${fmt(s.r)} ${fmt(s.r)} 0 ${la} 1 ${fmt(x2)} ${fmt(y2)}" fill="none" stroke="${s.stroke}" stroke-width="${fmt(s.strokeWidth)}"${op}/>`;
  }
  return '';
}

export function exportSceneToSvg(scene) {
  const { width: w, height: h, paperGrain } = scene;
  const gDef = grainFilter(paperGrain);
  const gRect = gDef ? `<rect width="${w}" height="${h}" fill="#1E1812" filter="url(#grain)" style="mix-blend-mode:multiply"/>` : '';

  if (scene.kind === 'facet') {
    const paths = scene.shapes
      .map((s) => {
        const d = s.subpaths.filter((r) => r.length >= 3).map((r) => `M ${fmt(r[0][0])} ${fmt(r[0][1])} ${r.slice(1).map(([x, y]) => `L ${fmt(x)} ${fmt(y)}`).join(' ')} Z`).join(' ');
        return d ? `<path d="${d}" fill="${s.fill}" stroke="${s.fill}" stroke-width="0.45" fill-rule="evenodd"/>` : '';
      })
      .filter(Boolean)
      .join('\n    ');
    const bgRect = scene.bgColor && scene.bgColor !== 'transparent' ? `\n  <rect width="${w}" height="${h}" fill="${scene.bgColor}"/>` : '';
    return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" shape-rendering="geometricPrecision">\n  ${gDef ? `<defs>${gDef}</defs>` : ''}${bgRect}\n  <g id="layer-color-facets" stroke-linejoin="miter">\n    ${paths}\n  </g>\n  ${gRect}\n</svg>`;
  }

  const { palette, layout, subject } = scene;
  const f = layout.innerFrame || { x: 0, y: 0, w, h };
  const minD = Math.min(w, h);
  const r = layout.ribbon;
  let ribSvg = '';
  if (r) {
    const parts = [];
    if (r.headline) parts.push(`<text x="0" y="${fmt(r.subline ? -r.bandH * 0.1 : 0)}" fill="${r.textColor}" font-family="'Noto Sans TC','Microsoft JhengHei',sans-serif" font-weight="900" font-size="${Math.round(r.bandH * 0.58)}" text-anchor="middle" dominant-baseline="central">${esc(r.headline)}</text>`);
    if (r.subline) {
      const sz = Math.max(10, Math.round(r.bandH * 0.21)), tw = Math.min(w * 0.72, r.subline.length * sz * 0.68 + minD * 0.04);
      const th = sz * 1.5, ty = r.headline ? r.bandH * 0.58 : 0, tx = w * 0.12;
      parts.push(`<rect x="${fmt(tx - tw * 0.5)}" y="${fmt(ty - th * 0.5)}" width="${fmt(tw)}" height="${fmt(th)}" fill="${r.subBgColor}" stroke="${r.subStrokeColor}" stroke-width="${fmt(Math.max(1.8, minD * 0.003))}"/>`);
      parts.push(`<text x="${fmt(tx)}" y="${fmt(ty)}" fill="${r.subTextColor}" font-family="'JetBrains Mono','Consolas',monospace" font-weight="700" font-size="${sz}" text-anchor="middle" dominant-baseline="central">${esc(r.subline)}</text>`);
    }
    ribSvg = `<g id="layer-typography" transform="translate(${fmt(r.cx)} ${fmt(r.cy)}) rotate(${fmt(r.angleDeg)})">${parts.join('')}</g>`;
  }

  const edgeD = subject.edgePolylines.map((pl) => `M ${pl.map(([x, y]) => `${fmt(x)} ${fmt(y)}`).join(' L ')}`).join(' ');
  const edgeSvg = edgeD
    ? `<g id="layer-edges" fill="none" stroke-linecap="square" stroke-linejoin="miter" stroke-width="${fmt(subject.edgeStrokeWidth)}">${
        Math.hypot(subject.redOffset.dx, subject.redOffset.dy) > 0.3
          ? `<path d="${edgeD}" stroke="${palette.accent}" opacity="0.85" transform="translate(${fmt(subject.redOffset.dx)} ${fmt(subject.redOffset.dy)})"/>`
          : ''
      }<path d="${edgeD}" stroke="${palette.ink}" opacity="0.92"/></g>`
    : '';

  const subjParts = [
    ...subject.rects.map((x) => `<rect x="${fmt(x.x)}" y="${fmt(x.y)}" width="${fmt(x.w)}" height="${fmt(x.h)}" fill="${x.fill}"/>`),
    ...subject.polygons.map((p) => `<polygon points="${pts(p.points)}" fill="${p.fill}"/>`),
    ...subject.circles.map((c) => `<circle cx="${fmt(c.cx)}" cy="${fmt(c.cy)}" r="${fmt(c.r)}" fill="${c.fill}"/>`),
  ].join('\n      ');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" shape-rendering="geometricPrecision">
  <defs>
    <clipPath id="pc"><rect width="${w}" height="${h}"/></clipPath>
    <clipPath id="fc"><rect x="${fmt(f.x)}" y="${fmt(f.y)}" width="${fmt(f.w)}" height="${fmt(f.h)}"/></clipPath>
    ${gDef}
  </defs>
  <g clip-path="url(#pc)">
    <rect width="${w}" height="${h}" fill="${palette.paper}"/>
    <g clip-path="url(#fc)">
      <g id="layer-back">${layout.backShapes.map(serShape).join('')}</g>
      ${subject.silhouettes.length ? `<g id="layer-sil" fill="${palette.paper}">${subject.silhouettes.map((p) => `<polygon points="${pts(p)}"/>`).join('')}</g>` : ''}
      <g id="layer-subject">${subjParts}</g>
      ${edgeSvg}
      <g id="layer-front">${layout.frontShapes.map(serShape).join('')}</g>
      ${ribSvg}
    </g>
    <g id="layer-frame">${(layout.frameShapes || []).map(serShape).join('')}</g>
    ${gRect}
  </g>
</svg>`;
}
