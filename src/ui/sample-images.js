/**
 * 內建零外部依賴示範測試圖產生器
 * 提供三種高對比建築、雕塑人像與工業機械範例，開啟網頁即可立即實測演算法
 */

export const SAMPLE_LIST = [
  { id: 'starlight', name: '星光角色立繪', headline: '星辰構成', subline: 'FACET // 2026' },
  { id: 'tower', name: '先鋒鋼鐵高塔', headline: '向上建構', subline: 'TOWER // 1925' },
  { id: 'portrait', name: '光影雕塑側面像', headline: '思想先鋒', subline: 'VANGUARD // 1924' },
  { id: 'locomotive', name: '工業蒸汽機車', headline: '全速前進', subline: 'DYNAMO // 1929' },
];

export function generateSampleCanvas(sampleId) {
  const c = document.createElement('canvas');
  c.width = 760;
  c.height = 960;
  const ctx = c.getContext('2d');

  if (sampleId === 'starlight') {
    // 清爽微紫白背景 + 帶柔和漸層與細描邊的動漫風星光角色，最適合測試無框線幾何色塊轉譯
    ctx.fillStyle = '#F5F4F8';
    ctx.fillRect(0, 0, 760, 960);

    // 後髮藍紫漸層飄逸髮束（故意使用平滑貝茲曲線與柔和漸層，檢驗演算法能否切出硬直幾何面）
    const hairGrad = ctx.createLinearGradient(180, 220, 580, 740);
    hairGrad.addColorStop(0, '#4460D4');
    hairGrad.addColorStop(0.55, '#7A56D6');
    hairGrad.addColorStop(1, '#F25A98');
    ctx.fillStyle = hairGrad;
    ctx.beginPath();
    ctx.moveTo(220, 280);
    ctx.bezierCurveTo(100, 420, 75, 580, 128, 705);
    ctx.bezierCurveTo(185, 620, 215, 645, 210, 735);
    ctx.bezierCurveTo(275, 675, 315, 680, 380, 710);
    ctx.bezierCurveTo(455, 680, 515, 695, 558, 742);
    ctx.bezierCurveTo(568, 645, 610, 625, 648, 700);
    ctx.bezierCurveTo(685, 560, 650, 405, 540, 280);
    ctx.closePath();
    ctx.fill();

    // 貓耳與桃紅內耳
    const drawEar = (flip) => {
      ctx.save();
      ctx.translate(380, 220);
      ctx.scale(flip, 1);
      ctx.fillStyle = '#5368D8';
      ctx.beginPath();
      ctx.moveTo(35, -35);
      ctx.quadraticCurveTo(110, -140, 138, -110);
      ctx.quadraticCurveTo(148, -20, 102, 42);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#F06A9E';
      ctx.beginPath();
      ctx.moveTo(58, -28);
      ctx.quadraticCurveTo(106, -98, 120, -82);
      ctx.quadraticCurveTo(122, -25, 92, 18);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };
    drawEar(1);
    drawEar(-1);

    // 雙腿與短靴
    ctx.fillStyle = '#FDECE3';
    ctx.fillRect(300, 595, 56, 215);
    ctx.fillRect(404, 595, 56, 215);
    ctx.fillStyle = '#F3C5C4';
    ctx.beginPath();
    ctx.arc(328, 705, 14, 0, Math.PI * 2);
    ctx.arc(432, 705, 14, 0, Math.PI * 2);
    ctx.fill();

    // 深海軍藍與青藍幾何靴
    for (const bx of [292, 396]) {
      ctx.fillStyle = '#1E213D';
      ctx.fillRect(bx, 792, 72, 92);
      ctx.fillStyle = '#47C6E6';
      ctx.fillRect(bx + 14, 804, 44, 42);
      ctx.fillStyle = '#F4F6FA';
      ctx.fillRect(bx + 12, 854, 48, 22);
    }

    // 上衣短外套與短褲
    ctx.fillStyle = '#20223E';
    ctx.beginPath();
    ctx.roundRect(272, 518, 216, 102, 18);
    ctx.fill();
    ctx.fillStyle = '#F2F4F9';
    ctx.beginPath();
    ctx.roundRect(315, 396, 130, 126, 16);
    ctx.fill();
    // 胸前菱形星飾
    ctx.fillStyle = '#4CC7E8';
    ctx.beginPath();
    ctx.moveTo(380, 418);
    ctx.lineTo(398, 452);
    ctx.lineTo(380, 486);
    ctx.lineTo(362, 452);
    ctx.closePath();
    ctx.fill();

    // 外套雙袖
    ctx.fillStyle = '#1E203B';
    ctx.beginPath();
    ctx.moveTo(295, 392);
    ctx.lineTo(205, 520);
    ctx.lineTo(255, 558);
    ctx.lineTo(322, 452);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(465, 392);
    ctx.lineTo(555, 520);
    ctx.lineTo(505, 558);
    ctx.lineTo(438, 452);
    ctx.closePath();
    ctx.fill();

    // 頸部與柔和圓潤臉部（帶淡膚色陰影）
    ctx.fillStyle = '#F5D2C6';
    ctx.fillRect(356, 355, 48, 45);
    const faceGrad = ctx.createRadialGradient(380, 295, 18, 380, 305, 96);
    faceGrad.addColorStop(0, '#FFF1E8');
    faceGrad.addColorStop(1, '#F8DFD3');
    ctx.fillStyle = faceGrad;
    ctx.beginPath();
    ctx.ellipse(380, 296, 86, 88, 0, 0, Math.PI * 2);
    ctx.fill();

    // 瀏海與護目鏡（故意加細黑描邊以測試無框線淨化演算法）
    const bangGrad = ctx.createLinearGradient(280, 175, 480, 325);
    bangGrad.addColorStop(0, '#4662D6');
    bangGrad.addColorStop(1, '#8459DC');
    ctx.fillStyle = bangGrad;
    ctx.beginPath();
    ctx.moveTo(276, 285);
    ctx.quadraticCurveTo(285, 165, 380, 162);
    ctx.quadraticCurveTo(475, 165, 484, 285);
    ctx.lineTo(454, 308);
    ctx.lineTo(426, 250);
    ctx.lineTo(396, 315);
    ctx.lineTo(372, 258);
    ctx.lineTo(335, 312);
    ctx.lineTo(312, 254);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#1E1D2B';
    ctx.lineWidth = 3;
    ctx.stroke();

    // 頭頂科技護目鏡與四角星髮飾
    ctx.fillStyle = '#1E213C';
    ctx.beginPath();
    ctx.roundRect(306, 176, 148, 56, 22);
    ctx.fill();
    ctx.fillStyle = '#8F73F0';
    ctx.beginPath();
    ctx.roundRect(320, 188, 120, 32, 12);
    ctx.fill();
    ctx.fillStyle = '#5AD4F0';
    ctx.beginPath();
    ctx.moveTo(392, 188);
    ctx.lineTo(440, 188);
    ctx.lineTo(440, 220);
    ctx.lineTo(368, 220);
    ctx.closePath();
    ctx.fill();

    // 右側高彩度四角星髮飾
    ctx.fillStyle = '#F4629B';
    ctx.beginPath();
    ctx.moveTo(476, 188);
    ctx.lineTo(492, 228);
    ctx.lineTo(532, 242);
    ctx.lineTo(492, 256);
    ctx.lineTo(476, 296);
    ctx.lineTo(460, 256);
    ctx.lineTo(420, 242);
    ctx.lineTo(460, 228);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#54D2EF';
    ctx.beginPath();
    ctx.moveTo(476, 188);
    ctx.lineTo(476, 242);
    ctx.lineTo(420, 242);
    ctx.lineTo(460, 228);
    ctx.closePath();
    ctx.fill();
    return c;
  }

  if (sampleId === 'portrait') {
    // 淺暖灰攝影棚背景
    const bg = ctx.createLinearGradient(0, 0, 760, 960);
    bg.addColorStop(0, '#DFDBD3');
    bg.addColorStop(1, '#CBC5BA');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 760, 960);

    // 雕塑般側光肖像剪影與立體受光面
    ctx.save();
    // 肩部與大衣領
    ctx.fillStyle = '#1F2024';
    ctx.beginPath();
    ctx.moveTo(110, 960);
    ctx.quadraticCurveTo(175, 690, 325, 645);
    ctx.lineTo(475, 645);
    ctx.quadraticCurveTo(610, 695, 665, 960);
    ctx.closePath();
    ctx.fill();

    // 領口高光切面
    ctx.fillStyle = '#52545C';
    ctx.beginPath();
    ctx.moveTo(290, 665);
    ctx.lineTo(390, 845);
    ctx.lineTo(320, 880);
    ctx.lineTo(220, 730);
    ctx.closePath();
    ctx.fill();

    // 頸部與陰影
    const neckGrad = ctx.createLinearGradient(320, 520, 460, 660);
    neckGrad.addColorStop(0, '#C7B8A6');
    neckGrad.addColorStop(0.55, '#6C6156');
    neckGrad.addColorStop(1, '#26221F');
    ctx.fillStyle = neckGrad;
    ctx.fillRect(322, 510, 128, 175);

    // 頭部立體輪廓
    const headGrad = ctx.createRadialGradient(325, 365, 35, 395, 405, 225);
    headGrad.addColorStop(0, '#F5EFE6');
    headGrad.addColorStop(0.42, '#C8B8A4');
    headGrad.addColorStop(0.74, '#4C443D');
    headGrad.addColorStop(1, '#1B1918');
    ctx.fillStyle = headGrad;
    ctx.beginPath();
    ctx.moveTo(272, 345);
    ctx.bezierCurveTo(266, 210, 488, 195, 514, 342);
    ctx.bezierCurveTo(532, 448, 494, 540, 424, 575);
    ctx.bezierCurveTo(356, 608, 286, 560, 274, 486);
    ctx.lineTo(246, 464);
    ctx.lineTo(272, 426);
    ctx.lineTo(248, 392);
    ctx.closePath();
    ctx.fill();

    // 幾何感厚實髮帽與深影眉眼
    ctx.fillStyle = '#18181A';
    ctx.beginPath();
    ctx.moveTo(268, 315);
    ctx.bezierCurveTo(265, 190, 505, 178, 528, 326);
    ctx.lineTo(506, 405);
    ctx.lineTo(445, 312);
    ctx.lineTo(315, 295);
    ctx.closePath();
    ctx.fill();

    // 銳利眼鏡與眼窩陰影
    ctx.strokeStyle = '#121212';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(328, 394, 34, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#2B2826';
    ctx.beginPath();
    ctx.arc(322, 394, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(362, 392);
    ctx.lineTo(448, 378);
    ctx.stroke();

    // 嘴部與下顎立體暗影
    ctx.fillStyle = '#2A2420';
    ctx.beginPath();
    ctx.ellipse(322, 502, 28, 9, -0.06, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return c;
  }

  if (sampleId === 'locomotive') {
    // 工業灰白天空
    const sky = ctx.createLinearGradient(0, 0, 0, 960);
    sky.addColorStop(0, '#EAE6DC');
    sky.addColorStop(0.75, '#D7D1C5');
    sky.addColorStop(1, '#C5BEB0');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 760, 960);

    // 斜向蒸汽煙柱
    const steam = ctx.createLinearGradient(240, 120, 680, 420);
    steam.addColorStop(0, '#4E4D4A');
    steam.addColorStop(0.55, '#8A8780');
    steam.addColorStop(1, '#DDD8CC');
    ctx.fillStyle = steam;
    ctx.beginPath();
    ctx.moveTo(225, 330);
    ctx.bezierCurveTo(210, 175, 420, 95, 700, 115);
    ctx.bezierCurveTo(640, 240, 470, 290, 290, 355);
    ctx.closePath();
    ctx.fill();

    // 車頭鍋爐圓筒（強明暗圓柱漸層）
    const boiler = ctx.createLinearGradient(160, 360, 560, 680);
    boiler.addColorStop(0, '#F0ECE3');
    boiler.addColorStop(0.28, '#6B6D72');
    boiler.addColorStop(0.68, '#1E1F22');
    boiler.addColorStop(1, '#0F1012');
    ctx.fillStyle = boiler;
    ctx.beginPath();
    ctx.moveTo(145, 445);
    ctx.lineTo(540, 365);
    ctx.lineTo(620, 650);
    ctx.lineTo(145, 725);
    ctx.closePath();
    ctx.fill();

    // 車頭圓形前臉與高光大燈
    ctx.fillStyle = '#25262B';
    ctx.beginPath();
    ctx.ellipse(225, 575, 118, 138, -0.08, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#DCD6CA';
    ctx.lineWidth = 8;
    ctx.stroke();

    ctx.fillStyle = '#F6F1E6';
    ctx.beginPath();
    ctx.arc(222, 462, 34, 0, Math.PI * 2);
    ctx.fill();

    // 煙囪與排障器
    ctx.fillStyle = '#18181A';
    ctx.fillRect(218, 290, 58, 145);
    ctx.beginPath();
    ctx.moveTo(95, 765);
    ctx.lineTo(275, 705);
    ctx.lineTo(310, 815);
    ctx.lineTo(65, 845);
    ctx.closePath();
    ctx.fill();

    // 大型動輪與連動連桿
    const wheels = [
      [375, 765, 74],
      [518, 728, 66],
      [632, 700, 54],
    ];
    for (const [wx, wy, wr] of wheels) {
      ctx.fillStyle = '#151517';
      ctx.beginPath();
      ctx.arc(wx, wy, wr, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#C9C3B8';
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.arc(wx, wy, wr * 0.65, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.strokeStyle = '#E8E3D8';
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.moveTo(315, 780);
    ctx.lineTo(648, 694);
    ctx.stroke();
    return c;
  }

  // 預設：tower（先鋒派舒霍夫雙曲面鋼鐵無線電高塔）
  const sky = ctx.createLinearGradient(0, 0, 760, 960);
  sky.addColorStop(0, '#E9E5DB');
  sky.addColorStop(1, '#CFC8B9');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 760, 960);

  // 仰角斜向塔身
  ctx.save();
  ctx.translate(405, 520);
  ctx.rotate(-0.24);

  // 塔身底座與立體受光錐面
  const bodyGrad = ctx.createLinearGradient(-150, 0, 150, 0);
  bodyGrad.addColorStop(0, '#141518');
  bodyGrad.addColorStop(0.45, '#3E4147');
  bodyGrad.addColorStop(0.72, '#D8D2C6');
  bodyGrad.addColorStop(1, '#26282C');
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.moveTo(-175, 420);
  ctx.lineTo(-42, -370);
  ctx.lineTo(42, -370);
  ctx.lineTo(175, 420);
  ctx.closePath();
  ctx.fill();

  // 鏤空鋼架對角網格
  ctx.strokeStyle = '#EFECE2';
  ctx.lineWidth = 10;
  for (let y = -300; y <= 340; y += 95) {
    const t = (y + 370) / 790;
    const hw = 42 + t * 128;
    ctx.beginPath();
    ctx.moveTo(-hw, y);
    ctx.lineTo(hw, y);
    ctx.stroke();
  }

  ctx.strokeStyle = '#121316';
  ctx.lineWidth = 13;
  for (let i = -3; i <= 3; i++) {
    ctx.beginPath();
    ctx.moveTo(i * 42, 410);
    ctx.lineTo(-i * 12, -365);
    ctx.stroke();
  }

  // 塔頂發射圓環與天線針
  ctx.strokeStyle = '#161618';
  ctx.lineWidth = 16;
  ctx.beginPath();
  ctx.ellipse(0, -345, 76, 22, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(0, -365);
  ctx.lineTo(0, -490);
  ctx.stroke();

  // 側邊飛扶壁斜撐
  ctx.fillStyle = '#1D1E22';
  ctx.beginPath();
  ctx.moveTo(-250, 420);
  ctx.lineTo(-96, 120);
  ctx.lineTo(-65, 138);
  ctx.lineTo(-185, 420);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  return c;
}
