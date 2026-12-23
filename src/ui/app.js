/**
 * 金繕水彩極簡控制器（零拷貝 <img> 原圖對照、JPG 0ms 透明短路、60 FPS 即時金箔反光）
 */
import { WatercolorKintsugiGPU } from '../render/watercolor-kintsugi-gpu.js';

const $ = (id) => document.getElementById(id);
const dom = {
  dropZone: $('drop-zone'), fileInput: $('file-input'), uploadLabel: $('upload-label'),
  emptyState: $('empty-state'), resultWrap: $('result-wrap'), frame: $('canvas-frame'),
  canvas: $('preview-canvas'), compareImg: $('compare-img'), compareBadge: $('compare-badge'),
  btnCompare: $('btn-compare'), busy: $('busy-overlay'), status: $('status-text'), actions: $('export-actions'),
};
const state = { img: null, name: 'kintsugi', url: '', w: 0, h: 0, compare: false, busy: false, gpu: null, lx: 0.32, ly: 0.72, raf: 0 };

try { state.gpu = new WatercolorKintsugiGPU(dom.canvas); } catch { state.gpu = null; }

const fit = (img, max) => {
  const r = Math.min(1, max / Math.max(img.width, img.height));
  return { w: Math.max(64, Math.round(img.width * r)), h: Math.max(64, Math.round(img.height * r)) };
};

// JPG 永遠不透明直接 0ms 短路；PNG 僅探測 64x64（比原 256x256 快 16 倍）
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
  state.busy = true; state.img = img; state.name = name || 'kintsugi';
  dom.busy.classList.remove('is-hidden');
  dom.status.textContent = `正在繪製金繕水彩：${state.name}…`;

  requestAnimationFrame(() => {
    try {
      const { w, h } = fit(img, 1800), alpha = hasAlpha(img, mime);
      state.w = w; state.h = h; state.compare = false;
      dom.frame.style.aspectRatio = dom.canvas.style.aspectRatio = `${w} / ${h}`;
      dom.frame.classList.toggle('is-transparent', alpha);
      dom.compareImg.src = srcUrl;
      const { totalMs } = state.gpu.bake(img, w, h);

      dom.compareImg.classList.add('is-hidden');
      dom.compareBadge.classList.add('is-hidden');
      dom.btnCompare.classList.remove('is-holding', 'is-hidden');
      dom.emptyState.classList.add('is-hidden');
      dom.resultWrap.classList.remove('is-hidden');
      dom.actions.classList.remove('is-hidden');
      dom.uploadLabel.textContent = '換一張圖';
      dom.status.textContent = `繪製完成：${w}×${h} ・ WebGL2 O(r) ${totalMs.toFixed(1)} ms${alpha ? ' ・ 保留透明去背' : ''} ・ 移動滑鼠可即時掃過金箔反光`;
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

function makeSample() {
  const c = document.createElement('canvas'); c.width = 760; c.height = 960;
  const x = c.getContext('2d'), g = x.createLinearGradient(0, 0, 760, 960);
  g.addColorStop(0, '#eef1fa'); g.addColorStop(1, '#c9d2ee');
  x.fillStyle = g; x.fillRect(0, 0, 760, 960);
  x.fillStyle = '#2d478f'; x.beginPath(); x.arc(380, 390, 220, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#fde9df'; x.beginPath(); x.arc(380, 340, 110, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#4e79d6'; x.beginPath(); x.moveTo(220, 360); x.quadraticCurveTo(380, 140, 540, 360); x.lineTo(480, 270); x.lineTo(380, 330); x.lineTo(280, 270); x.closePath(); x.fill();
  x.fillStyle = '#1f2859'; x.beginPath(); x.moveTo(260, 470); x.lineTo(500, 470); x.lineTo(610, 880); x.lineTo(150, 880); x.closePath(); x.fill();
  x.fillStyle = '#f6f4ee'; x.beginPath(); x.moveTo(310, 500); x.lineTo(450, 500); x.lineTo(500, 790); x.lineTo(260, 790); x.closePath(); x.fill();
  processImage(c, 'sample-kintsugi', c.toDataURL('image/png'), 'image/png');
}

const saveBlob = (blob, name) => {
  const u = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 1500);
};
function exportPng() {
  if (!state.img) return;
  state.gpu.renderComposite(state.lx, state.ly);
  dom.canvas.toBlob((b) => { if (b) { saveBlob(b, `${state.name}-kintsugi.png`); dom.status.textContent = `已下載 PNG (${state.w}×${state.h})`; } }, 'image/png');
}
async function copyImg() {
  if (!state.img || !navigator.clipboard?.write || typeof ClipboardItem === 'undefined') { dom.status.textContent = '目前瀏覽器不支援直接複製圖片，請改用「下載 PNG」'; return; }
  try {
    state.gpu.renderComposite(state.lx, state.ly);
    const b = await new Promise((r) => dom.canvas.toBlob(r, 'image/png'));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': b })]);
    dom.status.textContent = '已複製成品圖片至剪貼簿';
  } catch { dom.status.textContent = '剪貼簿權限受限，請改用「下載 PNG」'; }
}

dom.canvas.addEventListener('pointermove', (e) => {
  if (!state.gpu?.hasBaked || state.compare) return;
  const r = dom.canvas.getBoundingClientRect();
  if (!r.width || !r.height) return;
  state.lx = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
  state.ly = Math.max(0, Math.min(1, 1 - (e.clientY - r.top) / r.height));
  if (!state.raf) state.raf = requestAnimationFrame(() => { state.raf = 0; state.gpu.renderComposite(state.lx, state.ly); });
});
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
