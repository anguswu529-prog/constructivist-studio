/**
 * 方案 B：主軸旋轉空間分割構成（Oriented BSP / Anisotropic Geometric Mosaic）
 * 純計算幾何引擎（零依賴、Canvas 2D + 100% 純向量 SVG 雙匯出）：
 * 1. 於每個凸多邊形區塊計算結構張量主方向角 θ 與色彩梯度重心 (cx, cy)
 * 2. 以 Sutherland-Hodgman 半平面裁切沿真實物體斜邊遞迴分裂（平坦處大色面、細節處順斜度細切）
 * 3. 以最大變異數優先佇列分配幾何拼片預算，不挑題材且支援透明去背 PNG
 */

/** Sutherland-Hodgman 凸多邊形半平面裁切：依直線 (p - origin)·normal >= 0 分成左右兩個凸多邊形 */
function clipPolygon(poly, ox, oy, nx, ny) {
  const pos = [], neg = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n];
    const da = (a[0] - ox) * nx + (a[1] - oy) * ny;
    const db = (b[0] - ox) * nx + (b[1] - oy) * ny;
    if (da >= 0) pos.push(a);
    if (da <= 0) neg.push(a);
    if ((da > 0 && db < 0) || (da < 0 && db > 0)) {
      const t = da / (da - db);
      const ix = a[0] + (b[0] - a[0]) * t;
      const iy = a[1] + (b[1] - a[1]) * t;
      pos.push([ix, iy]);
      neg.push([ix, iy]);
    }
  }
  return [pos, neg];
}

function polyArea(poly) {
  let a = 0;
  for (let i = 0, n = poly.length; i < n; i++) {
    const p = poly[i], q = poly[(i + 1) % n];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a) * 0.5;
}

/** 計算凸多邊形內部像素之平均色、變異數、結構張量主方向與梯度加權重心 */
function analyzePoly(poly, rgba, gx, gy, w, h) {
  let minX = w, minY = h, maxX = 0, maxY = 0;
  for (const [x, y] of poly) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  const x0 = Math.max(0, Math.floor(minX)), x1 = Math.min(w - 1, Math.ceil(maxX));
  const y0 = Math.max(0, Math.floor(minY)), y1 = Math.min(h - 1, Math.ceil(maxY));
  const area = polyArea(poly);
  const step = area > 3200 ? 3 : area > 800 ? 2 : 1;

  // 預計算凸多邊形邊向量（假設順／逆時針一致，採點在多邊形內快速判斷）
  const n = poly.length;
  let signed = 0;
  for (let i = 0; i < n; i++) signed += poly[i][0] * poly[(i + 1) % n][1] - poly[(i + 1) % n][0] * poly[i][1];
  const sgn = signed >= 0 ? 1 : -1;

  let sr = 0, sg = 0, sb = 0, sa = 0, sr2 = 0, sg2 = 0, sb2 = 0, cnt = 0;
  let jxx = 0, jxy = 0, jyy = 0, wcx = 0, wcy = 0, wSum = 0;
  let cxSum = 0, cySum = 0;

  for (let y = y0; y <= y1; y += step) {
    const py = y + 0.5, ro = y * w;
    for (let x = x0; x <= x1; x += step) {
      const px = x + 0.5;
      let inside = true;
      for (let i = 0; i < n; i++) {
        const a = poly[i], b = poly[(i + 1) % n];
        if (((b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0])) * sgn < -1e-4) { inside = false; break; }
      }
      if (!inside) continue;
      const idx = ro + x, p = idx << 2;
      const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2], al = rgba[p + 3];
      sr += r; sg += g; sb += b; sa += al;
      sr2 += r * r; sg2 += g * g; sb2 += b * b;
      cxSum += px; cySum += py; cnt++;
      const dx = gx[idx], dy = gy[idx], mag = Math.hypot(dx, dy);
      jxx += dx * dx; jxy += dx * dy; jyy += dy * dy;
      const gw = 0.08 + mag;
      wcx += px * gw; wcy += py * gw; wSum += gw;
    }
  }

  if (!cnt) return { cnt: 0, area, meanA: 0, variance: 0, score: 0, fill: '#000000', stroke: '#000000', ox: (x0 + x1) * 0.5, oy: (y0 + y1) * 0.5, nx: 1, ny: 0 };
  const mr = sr / cnt, mg = sg / cnt, mb = sb / cnt, ma = sa / cnt;
  const vr = Math.max(0, sr2 / cnt - mr * mr);
  const vg = Math.max(0, sg2 / cnt - mg * mg);
  const vb = Math.max(0, sb2 / cnt - mb * mb);
  const variance = (vr * 0.30 + vg * 0.59 + vb * 0.11);

  // 結構張量主邊緣法線（切線方向沿邊緣，故裁切法線取最大特徵向量方向！）
  const diff = jxx - jyy;
  const phi = 0.5 * Math.atan2(2 * jxy, diff);
  const nx = Math.cos(phi), ny = Math.sin(phi);
  const ox = wSum > 1e-4 ? wcx / wSum : cxSum / cnt;
  const oy = wSum > 1e-4 ? wcy / wSum : cySum / cnt;

  const toHex = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  const fill = `#${toHex(mr)}${toHex(mg)}${toHex(mb)}`;
  const stroke = `#${toHex(mr * 0.82)}${toHex(mg * 0.82)}${toHex(mb * 0.84)}`;
  return {
    cnt, area, meanA: ma, variance,
    score: Math.pow(area, 0.72) * variance,
    fill, stroke, ox, oy, nx, ny,
    bw: x1 - x0, bh: y1 - y0,
    gcx: cxSum / cnt, gcy: cySum / cnt,
  };
}

/** 執行主軸旋轉二元空間分割（Oriented BSP），回傳純幾何凸多邊形集合 */
export function runOrientedBSP(img, outW, outH, maxPolys = 680) {
  const t0 = performance.now();
  const r = Math.min(1, 460 / Math.max(img.width, img.height));
  const w = Math.max(64, Math.round(img.width * r));
  const h = Math.max(64, Math.round(img.height * r));

  const off = document.createElement('canvas');
  off.width = w; off.height = h;
  const octx = off.getContext('2d', { willReadFrequently: true });
  octx.drawImage(img, 0, 0, w, h);
  const rgba = octx.getImageData(0, 0, w, h).data;

  // 預計算 Scharr 亮度梯度
  const luma = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const p = i << 2;
    luma[i] = (0.2126 * rgba[p] + 0.7152 * rgba[p + 1] + 0.0722 * rgba[p + 2]) * (1 / 255);
  }
  const gx = new Float32Array(w * h), gy = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    const rm = (y - 1) * w, r0 = y * w, rp = (y + 1) * w;
    for (let x = 1; x < w - 1; x++) {
      gx[r0 + x] = (3 * luma[rm + x + 1] + 10 * luma[r0 + x + 1] + 3 * luma[rp + x + 1]
                  - 3 * luma[rm + x - 1] - 10 * luma[r0 + x - 1] - 3 * luma[rp + x - 1]) * 0.0625;
      gy[r0 + x] = (3 * luma[rp + x - 1] + 10 * luma[rp + x] + 3 * luma[rp + x + 1]
                  - 3 * luma[rm + x - 1] - 10 * luma[rm + x] - 3 * luma[rm + x + 1]) * 0.0625;
    }
  }

  const rootPoly = [[0, 0], [w, 0], [w, h], [0, h]];
  const nodes = [{ poly: rootPoly, depth: 0, ...analyzePoly(rootPoly, rgba, gx, gy, w, h) }];
  const minArea = Math.max(18, (w * h) * 0.00014);

  while (nodes.length < maxPolys) {
    // 挑選分數（面積^0.72 × 色彩變異數）最高之可分裂區塊
    let bestI = -1, bestS = 14;
    for (let i = 0; i < nodes.length; i++) {
      const nd = nodes[i];
      if (nd.done || nd.area < minArea * 2.2 || nd.variance < 32 || nd.depth >= 14) continue;
      if (nd.score > bestS) { bestS = nd.score; bestI = i; }
    }
    if (bestI < 0) break;

    const cur = nodes[bestI];
    let [p1, p2] = clipPolygon(cur.poly, cur.ox, cur.oy, cur.nx, cur.ny);
    let a1 = p1.length >= 3 ? polyArea(p1) : 0;
    let a2 = p2.length >= 3 ? polyArea(p2) : 0;

    // 若旋轉切線造成極端細條，改以區塊長軸中線正交切分確保幾何俐落度
    if (a1 < cur.area * 0.14 || a2 < cur.area * 0.14) {
      const altNx = cur.bw >= cur.bh ? 1 : 0;
      const altNy = cur.bw >= cur.bh ? 0 : 1;
      [p1, p2] = clipPolygon(cur.poly, cur.gcx, cur.gcy, altNx, altNy);
      a1 = p1.length >= 3 ? polyArea(p1) : 0;
      a2 = p2.length >= 3 ? polyArea(p2) : 0;
    }
    if (a1 < minArea || a2 < minArea) { cur.done = true; continue; }

    const n1 = { poly: p1, depth: cur.depth + 1, ...analyzePoly(p1, rgba, gx, gy, w, h) };
    const n2 = { poly: p2, depth: cur.depth + 1, ...analyzePoly(p2, rgba, gx, gy, w, h) };
    nodes.splice(bestI, 1, n1, n2);
  }

  const sx = outW / w, sy = outH / h;
  const shapes = [];
  for (const nd of nodes) {
    if (nd.meanA < 115 || nd.poly.length < 3) continue;
    shapes.push({
      fill: nd.fill,
      stroke: nd.stroke,
      points: nd.poly.map(([x, y]) => [+(x * sx).toFixed(1), +(y * sy).toFixed(1)]),
    });
  }
  return { width: outW, height: outH, shapes, totalMs: performance.now() - t0 };
}

export function renderOrientedBSP(canvas, scene) {
  const { width: w, height: h, shapes } = scene;
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, w, h);
  ctx.lineJoin = 'miter';
  ctx.miterLimit = 2.5;
  ctx.lineWidth = Math.max(0.7, Math.min(w, h) * 0.00085);
  for (const s of shapes) {
    ctx.beginPath();
    ctx.moveTo(s.points[0][0], s.points[0][1]);
    for (let i = 1; i < s.points.length; i++) ctx.lineTo(s.points[i][0], s.points[i][1]);
    ctx.closePath();
    ctx.fillStyle = s.fill;
    ctx.fill();
    ctx.strokeStyle = s.stroke;
    ctx.stroke();
  }
}

export function exportBSPToSvg(scene) {
  const { width: w, height: h, shapes } = scene;
  const sw = Math.max(0.6, Math.min(w, h) * 0.0007).toFixed(2);
  const polys = shapes
    .map((s) => `<polygon points="${s.points.map(([x, y]) => `${x},${y}`).join(' ')}" fill="${s.fill}" stroke="${s.stroke}" stroke-width="${sw}"/>`)
    .join('\n  ');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" shape-rendering="geometricPrecision">\n  ${polys}\n</svg>`;
}
