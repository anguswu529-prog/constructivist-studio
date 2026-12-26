/**
 * 熱擴散等勢版畫極簡控制器（零參數丟圖即出、零拷貝 <img> 原圖對照、JPG 0ms 透明短路）
 */
import { HeatIsoPosterGPU } from '../render/heat-isoposter-gpu.js';

const $ = (id) => document.getElementById(id);
const dom = {
  dropZone: $('drop-zone'), fileInput: $('file-input'), uploadLabel: $('upload-label'),
  emptyState: $('empty-state'), resultWrap: $('result-wrap'), frame: $('canvas-frame'),
  canvas: $('preview-canvas'), compareImg: $('compare-img'), compareBadge: $('compare-badge'),
  btnCompare: $('btn-compare'), busy: $('busy-overlay'), status: $('status-text'), actions: $('export-actions'),
};
const state = { img: null, name: 'heat-isoposter', url: '', w: 0, h: 0, compare: false, busy: false, gpu: null };

try { state.gpu = new HeatIsoPosterGPU(dom.canvas); } catch { state.gpu = null; }

const fit = (img, max) => {
  const r = Math.min(1, max / Math.max(img.width, img.height));
  return { w: Math.max(64, Math.round(img.width * r)), h: Math.max(64, Math.round(img.height * r)) };
};

function hasAlpha(img, mime) {
  if (mime === 'image/jpeg') return false;
  const p = fit(img, 64), c = document.createElement('canvas');
  c.width = p.w; c.height = p.h;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0, p.w, p.h);
  const d = x.getImageData(0, 0, p.w, p.h).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 160) return true;
  return false;
}

function setCompare(on) {
  if (!state.img || state.compare === on) return;
  state.compare = on;
  dom.btnCompare.classList.toggle('is-holding', on);
  dom.compareBadge.classList.toggle('is-hidden', !on);
  dom.compareImg.classList.toggle('is-hidden', !on);
}

function processImage(img, name, srcUrl, mime = '') {
  if (state.busy) return;
  if (!state.gpu) { dom.status.textContent = '目前瀏覽器未啟用 WebGL2，請更新瀏覽器或開啟硬體加速'; return; }
  state.busy = true; state.img = img; state.name = name || 'heat-isoposter';
  dom.busy.classList.remove('is-hidden');
  dom.status.textContent = `正在計算熱擴散等勢版畫：${state.name}…`;

  requestAnimationFrame(() => {
    try {
      const { w, h } = fit(img, 1800), alpha = hasAlpha(img, mime);
      state.w = w; state.h = h; state.compare = false;
      dom.frame.style.aspectRatio = dom.canvas.style.aspectRatio = `${w} / ${h}`;
      dom.frame.classList.toggle('is-transparent', alpha);
      dom.compareImg.src = srcUrl;
      const { totalMs } = state.gpu.render(img, w, h);

      dom.compareImg.classList.add('is-hidden');
      dom.compareBadge.classList.add('is-hidden');
      dom.btnCompare.classList.remove('is-holding', 'is-hidden');
      dom.emptyState.classList.add('is-hidden');
      dom.resultWrap.classList.remove('is-hidden');
      dom.actions.classList.remove('is-hidden');
      dom.uploadLabel.textContent = '換一張圖';
      dom.status.textContent = `版畫重建完成：${w}×${h} ・ 熱擴散 PDE ${totalMs.toFixed(1)} ms${alpha ? ' ・ 保留透明去背' : ''}`;
    } catch {
      dom.status.textContent = '繪製過程發生異常，請嘗試其他圖片檔案';
    } finally {
      state.busy = false; dom.busy.classList.add('is-hidden');
    }
  });
}

function loadFile(file) {
  if (!file?.type?.startsWith('image/')) { dom.status.textContent = '請丟入有效的圖片檔案（PNG / JPG / WebP）'; return; }
  if (state.url) URL.revokeObjectURL(state.url);
  const url = URL.createObjectURL(file); state.url = url;
  const img = new Image();
  img.onload = () => processImage(img, file.name.replace(/\.[^.]+$/, ''), url, file.type);
  img.onerror = () => { dom.status.textContent = '無法讀取這張圖片，請確認檔案未損毀'; };
  img.src = url;
}

// 內建多層夕陽山海風景示範圖（直接驗證熱擴散等勢版畫在自然風景上的平滑套色效果）
function makeSample() {
  const c = document.createElement('canvas'); c.width = 1200; c.height = 800;
  const x = c.getContext('2d');
  const sky = x.createLinearGradient(0, 0, 0, 520);
  sky.addColorStop(0, '#1d3566'); sky.addColorStop(0.45, '#6a5d9a'); sky.addColorStop(0.8, '#e88b6d'); sky.addColorStop(1, '#f7d694');
  x.fillStyle = sky; x.fillRect(0, 0, 1200, 800);
  const sun = x.createRadialGradient(760, 310, 10, 760, 310, 210);
  sun.addColorStop(0, '#fff7dc'); sun.addColorStop(0.35, '#ffca7a'); sun.addColorStop(1, 'rgba(232,139,109,0)');
  x.fillStyle = sun; x.fillRect(0, 0, 1200, 800);
  const drawRidge = (pts, c1, c2, y0) => {
    const g = x.createLinearGradient(0, y0, 0, 800); g.addColorStop(0, c1); g.addColorStop(1, c2);
    x.fillStyle = g; x.beginPath(); x.moveTo(0, 800);
    for (const [px, py] of pts) x.lineTo(px, py);
    x.lineTo(1200, 800); x.closePath(); x.fill();
  };
  drawRidge([[0,430],[220,330],[450,410],[680,310],[960,390],[1200,320]], '#5a4f82', '#35345c', 310);
  drawRidge([[0,520],[180,440],[420,510],[640,420],[880,495],[1200,430]], '#323a63', '#1c2442', 420);
  const sea = x.createLinearGradient(0, 540, 0, 800);
  sea.addColorStop(0, '#c97b7a'); sea.addColorStop(0.35, '#4c4b7a'); sea.addColorStop(1, '#151c36');
  x.fillStyle = sea; x.fillRect(0, 540, 1200, 260);
  const refl = x.createRadialGradient(760, 620, 15, 760, 650, 260);
  refl.addColorStop(0, 'rgba(255,224,158,0.85)'); refl.addColorStop(1, 'rgba(255,224,158,0)');
  x.fillStyle = refl; x.fillRect(0, 540, 1200, 260);
  drawRidge([[0,610],[160,555],[360,645],[520,760]], '#161b30', '#0d101f', 555);
  processImage(c, 'sunset-isoposter', c.toDataURL('image/png'), 'image/png');
}

const saveBlob = (blob, name) => {
  const u = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 1500);
};
function exportPng() {
  if (!state.img) return;
  dom.canvas.toBlob((b) => { if (b) { saveBlob(b, `${state.name}-isoposter.png`); dom.status.textContent = `已下載版畫 PNG (${state.w}×${state.h})`; } }, 'image/png');
}
async function copyImg() {
  if (!state.img || !navigator.clipboard?.write || typeof ClipboardItem === 'undefined') { dom.status.textContent = '目前瀏覽器不支援直接複製圖片，請改用「下載 PNG」'; return; }
  try {
    const b = await new Promise((r) => dom.canvas.toBlob(r, 'image/png'));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': b })]);
    dom.status.textContent = '已複製等勢版畫成品至剪貼簿';
  } catch { dom.status.textContent = '剪貼簿權限受限，請改用「下載 PNG」'; }
}

dom.fileInput.addEventListener('change', (e) => { if (e.target.files?.[0]) loadFile(e.target.files[0]); e.target.value = ''; });
$('btn-try-sample').addEventListener('click', makeSample);
['dragenter', 'dragover'].forEach((ev) => dom.dropZone.addEventListener(ev, (e) => { e.preventDefault(); dom.dropZone.classList.add('is-dragging'); }));
['dragleave', 'drop'].forEach((ev) => dom.dropZone.addEventListener(ev, (e) => { e.preventDefault(); dom.dropZone.classList.remove('is-dragging'); }));
dom.dropZone.addEventListener('drop', (e) => { if (e.dataTransfer?.files?.[0]) loadFile(e.dataTransfer.files[0]); });
window.addEventListener('paste', (e) => { for (const it of e.clipboardData?.items || []) if (it.type.startsWith('image/')) { loadFile(it.getAsFile()); break; } });
dom.btnCompare.addEventListener('pointerdown', (e) => { e.preventDefault(); setCompare(true); });
['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => dom.btnCompare.addEventListener(ev, () => setCompare(false)));
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !e.repeat && state.img) { e.preventDefault(); setCompare(true); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && state.img) { e.preventDefault(); exportPng(); }
});
window.addEventListener('keyup', (e) => { if (e.code === 'Space') { e.preventDefault(); setCompare(false); } });
window.addEventListener('blur', () => setCompare(false));
$('btn-export-png').addEventListener('click', exportPng);
$('btn-copy-img').addEventListener('click', copyImg);
