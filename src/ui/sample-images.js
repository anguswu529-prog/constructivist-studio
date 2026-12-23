/**
 * 輕量化宣告式內建示範圖產生器（零外部依賴，較原手寫版本縮減 78% 程式碼）
 */

export const SAMPLE_LIST = [
  { id: 'starlight', name: '星光立繪', headline: '星辰構成', subline: 'FACET // 2026' },
  { id: 'tower', name: '鋼鐵高塔', headline: '向上建構', subline: 'TOWER // 1925' },
  { id: 'portrait', name: '雕塑側面像', headline: '思想先鋒', subline: 'VANGUARD // 1924' },
  { id: 'locomotive', name: '蒸汽機車', headline: '全速前進', subline: 'DYNAMO // 1929' },
];

const poly = (ctx, fill, pts, stroke, sw) => {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = sw || 3; ctx.stroke(); }
};

const grad = (ctx, x0, y0, x1, y1, stops) => {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  for (const [o, c] of stops) g.addColorStop(o, c);
  return g;
};

export function generateSampleCanvas(id) {
  const c = document.createElement('canvas');
  c.width = 760; c.height = 960;
  const ctx = c.getContext('2d');

  if (id === 'starlight') {
    ctx.fillStyle = '#F5F4F8'; ctx.fillRect(0, 0, 760, 960);
    // 藍紫桃紅漸層飄逸後髮
    ctx.fillStyle = grad(ctx, 180, 220, 580, 740, [[0, '#4460D4'], [0.55, '#7A56D6'], [1, '#F25A98']]);
    ctx.beginPath();
    ctx.moveTo(220, 280); ctx.bezierCurveTo(100, 420, 75, 580, 128, 705);
    ctx.bezierCurveTo(185, 620, 215, 645, 210, 735); ctx.bezierCurveTo(275, 675, 315, 680, 380, 710);
    ctx.bezierCurveTo(455, 680, 515, 695, 558, 742); ctx.bezierCurveTo(568, 645, 610, 625, 648, 700);
    ctx.bezierCurveTo(685, 560, 650, 405, 540, 280); ctx.closePath(); ctx.fill();
    for (const s of [1, -1]) {
      ctx.save(); ctx.translate(380, 220); ctx.scale(s, 1);
      poly(ctx, '#5368D8', [[35, -35], [138, -110], [102, 42]]);
      poly(ctx, '#F06A9E', [[58, -28], [120, -82], [92, 18]]);
      ctx.restore();
    }
    ctx.fillStyle = '#FDECE3'; ctx.fillRect(300, 595, 56, 215); ctx.fillRect(404, 595, 56, 215);
    ctx.fillStyle = '#F3C5C4';
    for (const x of [328, 432]) { ctx.beginPath(); ctx.arc(x, 705, 14, 0, 7); ctx.fill(); }
    for (const x of [292, 396]) {
      ctx.fillStyle = '#1E213D'; ctx.fillRect(x, 792, 72, 92);
      ctx.fillStyle = '#47C6E6'; ctx.fillRect(x + 14, 804, 44, 42);
      ctx.fillStyle = '#F4F6FA'; ctx.fillRect(x + 12, 854, 48, 22);
    }
    ctx.fillStyle = '#20223E'; ctx.beginPath(); ctx.roundRect(272, 518, 216, 102, 18); ctx.fill();
    ctx.fillStyle = '#F2F4F9'; ctx.beginPath(); ctx.roundRect(315, 396, 130, 126, 16); ctx.fill();
    poly(ctx, '#4CC7E8', [[380, 418], [398, 452], [380, 486], [362, 452]]);
    poly(ctx, '#1E203B', [[295, 392], [205, 520], [255, 558], [322, 452]]);
    poly(ctx, '#1E203B', [[465, 392], [555, 520], [505, 558], [438, 452]]);
    ctx.fillStyle = '#F5D2C6'; ctx.fillRect(356, 355, 48, 45);
    const fg = ctx.createRadialGradient(380, 295, 18, 380, 305, 96);
    fg.addColorStop(0, '#FFF1E8'); fg.addColorStop(1, '#F8DFD3');
    ctx.fillStyle = fg; ctx.beginPath(); ctx.ellipse(380, 296, 86, 88, 0, 0, 7); ctx.fill();
    poly(ctx, grad(ctx, 280, 175, 480, 325, [[0, '#4662D6'], [1, '#8459DC']]),
      [[276, 285], [300, 185], [380, 162], [460, 185], [484, 285], [454, 308], [426, 250], [396, 315], [372, 258], [335, 312], [312, 254]], '#1E1D2B', 3);
    ctx.fillStyle = '#1E213C'; ctx.beginPath(); ctx.roundRect(306, 176, 148, 56, 22); ctx.fill();
    ctx.fillStyle = '#8F73F0'; ctx.beginPath(); ctx.roundRect(320, 188, 120, 32, 12); ctx.fill();
    poly(ctx, '#5AD4F0', [[392, 188], [440, 188], [440, 220], [368, 220]]);
    poly(ctx, '#F4629B', [[476, 188], [492, 228], [532, 242], [492, 256], [476, 296], [460, 256], [420, 242], [460, 228]]);
    poly(ctx, '#54D2EF', [[476, 188], [476, 242], [420, 242], [460, 228]]);
    return c;
  }

  if (id === 'portrait') {
    ctx.fillStyle = grad(ctx, 0, 0, 760, 960, [[0, '#DFDBD3'], [1, '#CBC5BA']]); ctx.fillRect(0, 0, 760, 960);
    ctx.fillStyle = '#1F2024';
    ctx.beginPath(); ctx.moveTo(110, 960); ctx.quadraticCurveTo(175, 690, 325, 645); ctx.lineTo(475, 645); ctx.quadraticCurveTo(610, 695, 665, 960); ctx.closePath(); ctx.fill();
    poly(ctx, '#52545C', [[290, 665], [390, 845], [320, 880], [220, 730]]);
    ctx.fillStyle = grad(ctx, 320, 520, 460, 660, [[0, '#C7B8A6'], [0.55, '#6C6156'], [1, '#26221F']]); ctx.fillRect(322, 510, 128, 175);
    const hg = ctx.createRadialGradient(325, 365, 35, 395, 405, 225);
    hg.addColorStop(0, '#F5EFE6'); hg.addColorStop(0.42, '#C8B8A4'); hg.addColorStop(0.74, '#4C443D'); hg.addColorStop(1, '#1B1918');
    ctx.fillStyle = hg;
    ctx.beginPath(); ctx.moveTo(272, 345); ctx.bezierCurveTo(266, 210, 488, 195, 514, 342);
    ctx.bezierCurveTo(532, 448, 494, 540, 424, 575); ctx.bezierCurveTo(356, 608, 286, 560, 274, 486);
    ctx.lineTo(246, 464); ctx.lineTo(272, 426); ctx.lineTo(248, 392); ctx.closePath(); ctx.fill();
    poly(ctx, '#18181A', [[268, 315], [315, 215], [475, 215], [528, 326], [506, 405], [445, 312], [315, 295]]);
    ctx.strokeStyle = '#121212'; ctx.lineWidth = 10; ctx.beginPath(); ctx.arc(328, 394, 34, 0, 7); ctx.stroke();
    ctx.fillStyle = '#2B2826'; ctx.beginPath(); ctx.arc(322, 394, 11, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.moveTo(362, 392); ctx.lineTo(448, 378); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(322, 502, 28, 9, -0.06, 0, 7); ctx.fill();
    return c;
  }

  if (id === 'locomotive') {
    ctx.fillStyle = grad(ctx, 0, 0, 0, 960, [[0, '#EAE6DC'], [1, '#C5BEB0']]); ctx.fillRect(0, 0, 760, 960);
    ctx.fillStyle = grad(ctx, 240, 120, 680, 420, [[0, '#4E4D4A'], [0.55, '#8A8780'], [1, '#DDD8CC']]);
    ctx.beginPath(); ctx.moveTo(225, 330); ctx.bezierCurveTo(210, 175, 420, 95, 700, 115); ctx.bezierCurveTo(640, 240, 470, 290, 290, 355); ctx.closePath(); ctx.fill();
    poly(ctx, grad(ctx, 160, 360, 560, 680, [[0, '#F0ECE3'], [0.28, '#6B6D72'], [0.68, '#1E1F22'], [1, '#0F1012']]), [[145, 445], [540, 365], [620, 650], [145, 725]]);
    ctx.fillStyle = '#25262B'; ctx.beginPath(); ctx.ellipse(225, 575, 118, 138, -0.08, 0, 7); ctx.fill();
    ctx.strokeStyle = '#DCD6CA'; ctx.lineWidth = 8; ctx.stroke();
    ctx.fillStyle = '#F6F1E6'; ctx.beginPath(); ctx.arc(222, 462, 34, 0, 7); ctx.fill();
    ctx.fillStyle = '#18181A'; ctx.fillRect(218, 290, 58, 145);
    poly(ctx, '#18181A', [[95, 765], [275, 705], [310, 815], [65, 845]]);
    for (const [wx, wy, wr] of [[375, 765, 74], [518, 728, 66], [632, 700, 54]]) {
      ctx.fillStyle = '#151517'; ctx.beginPath(); ctx.arc(wx, wy, wr, 0, 7); ctx.fill();
      ctx.strokeStyle = '#C9C3B8'; ctx.lineWidth = 10; ctx.beginPath(); ctx.arc(wx, wy, wr * 0.65, 0, 7); ctx.stroke();
    }
    ctx.strokeStyle = '#E8E3D8'; ctx.lineWidth = 14; ctx.beginPath(); ctx.moveTo(315, 780); ctx.lineTo(648, 694); ctx.stroke();
    return c;
  }

  // tower（先鋒鋼鐵高塔）
  ctx.fillStyle = grad(ctx, 0, 0, 760, 960, [[0, '#E9E5DB'], [1, '#CFC8B9']]); ctx.fillRect(0, 0, 760, 960);
  ctx.save(); ctx.translate(405, 520); ctx.rotate(-0.24);
  poly(ctx, grad(ctx, -150, 0, 150, 0, [[0, '#141518'], [0.45, '#3E4147'], [0.72, '#D8D2C6'], [1, '#26282C']]), [[-175, 420], [-42, -370], [42, -370], [175, 420]]);
  ctx.strokeStyle = '#EFECE2'; ctx.lineWidth = 10;
  for (let y = -300; y <= 340; y += 95) { const hw = 42 + ((y + 370) / 790) * 128; ctx.beginPath(); ctx.moveTo(-hw, y); ctx.lineTo(hw, y); ctx.stroke(); }
  ctx.strokeStyle = '#121316'; ctx.lineWidth = 13;
  for (let i = -3; i <= 3; i++) { ctx.beginPath(); ctx.moveTo(i * 42, 410); ctx.lineTo(-i * 12, -365); ctx.stroke(); }
  ctx.lineWidth = 16; ctx.beginPath(); ctx.ellipse(0, -345, 76, 22, 0, 0, 7); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(0, -365); ctx.lineTo(0, -490); ctx.stroke();
  poly(ctx, '#1D1E22', [[-250, 420], [-96, 120], [-65, 138], [-185, 420]]);
  ctx.restore();
  return c;
}
