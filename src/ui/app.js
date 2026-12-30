/**
 * 三引擎純數學藝術工坊控制器（單一 WebGL2 共享紋理架構）
 * 資安與邊界防護：檔名清理、30 MB 檔案上限、零尺寸保護、Blob URL 嚴格釋放、Context Lost 自動復原、空白鍵無障礙隔離
 */
import { TriGpuEngine, probeImage } from '../render/tri-gpu-engine.js';
import { runOrientedBSP, exportBSPToSvg } from '../render/oriented-bsp.js';

const MAX_FILE_BYTES = 30 * 1024 * 1024;
const $ = (id) => document.getElementById(id);
const dom = {
  dropZone: $('drop-zone'), fileInput: $('file-input'), uploadLabel: $('upload-label'),
  emptyState: $('empty-state'), resultWrap: $('result-wrap'), frame: $('canvas-frame'),
  canvas: $('canvas-stage'), tabs: [...document.querySelectorAll('.mode-tab')],
  compareImg: $('compare-img'), compareBadge: $('compare-badge'), btnCompare: $('btn-compare'),
  busy: $('busy-overlay'), status: $('status-text'), actions: $('export-actions'), btnSvg: $('btn-export-svg'),
};
const state = {
  mode: 'a', img: null, name: 'artwork', url: '', w: 0, h: 0, alpha: false, lumaRange: [0.04, 0.96],
  compare: false, busy: false, gpu: null, bspScene: null, tilt: 0.22, raf: 0,
};

try {
  state.gpu = new TriGpuEngine(dom.canvas, {
    onContextLost: () => { dom.status.textContent = 'WebGL 繪圖環境暫時中斷，正等待瀏覽器自動恢復…'; },
    onContextRestored: () => {
      if (!state.img || !state.gpu) return;
      state.gpu.uploadSource(state.img, state.w, state.h, state.lumaRange);
      if (state.bspScene) state.gpu.uploadBSP(state.bspScene);
      renderActiveMode();
    },
  });
} catch { state.gpu = null; }

const sanitizeName = (raw) =>
  (raw || '')
    .replace(/\.[^.]+$/, '')
    .replace(/[\\/:*?"<>|\x00-\x1f\u202a-\u202e]/g, '_')
    .replace(/^\.+|\.+$/g, '')
    .trim()
    .slice(0, 64) || 'artwork';

const fit = (iw, ih, max) => {
  const r = Math.min(1, max / Math.max(iw, ih));
  return { w: Math.max(64, Math.round(iw * r)), h: Math.max(64, Math.round(ih * r)) };
};

function revokeUrl() {
  if (state.url) { URL.revokeObjectURL(state.url); state.url = ''; }
}

function setCompare(on) {
  if (!state.img || state.compare === on) return;
  state.compare = on;
  dom.btnCompare.classList.toggle('is-holding', on);
  dom.compareBadge.classList.toggle('is-hidden', !on);
  dom.compareImg.classList.toggle('is-hidden', !on);
}

function syncModeTabs() {
  for (const t of dom.tabs) {
    const on = t.dataset.mode === state.mode;
    t.classList.toggle('is-active', on);
    t.setAttribute('aria-selected', String(on));
  }
  dom.btnSvg.classList.toggle('is-hidden', state.mode !== 'b');
}

function renderActiveMode() {
  if (!state.img) return;
  const { mode, img, w, h, alpha, gpu } = state;
  const alphaTag = alpha ? ' ・ 保留透明去背' : '';
  syncModeTabs();

  if (!gpu || gpu.lost) { dom.status.textContent = '目前瀏覽器未啟用 WebGL2 或正在恢復中'; return; }

  if (mode === 'a') {
    const { totalMs } = gpu.renderModeA();
    dom.status.textContent = `A 熱擴散版畫完成：${w}×${h} ・ GPU ${totalMs.toFixed(1)} ms${alphaTag}`;
  } else if (mode === 'b') {
    if (!state.bspScene) {
      state.busy = true;
      dom.busy.classList.remove('is-hidden');
      dom.status.textContent = '正在計算主軸旋轉幾何分割…';
      requestAnimationFrame(() => {
        try {
          state.bspScene = runOrientedBSP(img, w, h, 3400);
          gpu.uploadBSP(state.bspScene);
          const { totalMs: drawMs } = gpu.renderModeB();
          dom.status.textContent = `B 旋轉幾何分割：${w}×${h} ・ ${state.bspScene.shapes.length} 個拼片（運算 ${state.bspScene.totalMs.toFixed(0)} ms / 繪製 ${drawMs.toFixed(1)} ms）${alphaTag}`;
        } finally {
          state.busy = false;
          dom.busy.classList.add('is-hidden');
        }
      });
      return;
    }
    const { totalMs: drawMs } = gpu.renderModeB();
    dom.status.textContent = `B 旋轉幾何分割：${w}×${h} ・ ${state.bspScene.shapes.length} 個拼片（繪製 ${drawMs.toFixed(1)} ms）${alphaTag}`;
  } else if (mode === 'c') {
    const { totalMs } = gpu.renderModeC(state.tilt);
    dom.status.textContent = `C 光柵視差雕刻完成：${w}×${h} ・ GPU ${totalMs.toFixed(1)} ms${alphaTag} ・ 左右移動滑鼠體驗傾斜視差`;
  }
}

function processImage(img, name, srcUrl, mime = '', objectUrl = '') {
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  if (!(iw > 0 && ih > 0)) {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    dom.status.textContent = '圖片尺寸無效（寬或高為 0），請選擇其他圖片';
    return;
  }
  if (state.busy) {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    return;
  }
  revokeUrl();
  state.url = objectUrl;
  state.busy = true; state.img = img; state.name = name || 'artwork';
  dom.busy.classList.remove('is-hidden');
  dom.status.textContent = `正在重建畫面：${state.name}…`;

  requestAnimationFrame(() => {
    try {
      const maxDim = Math.min(1800, state.gpu?.maxTexSize || 1800);
      const { w, h } = fit(iw, ih, maxDim);
      const { hasAlpha, lumaRange } = probeImage(img, mime);
      state.w = w; state.h = h; state.alpha = hasAlpha; state.lumaRange = lumaRange;
      state.compare = false; state.bspScene = null;
      dom.frame.style.aspectRatio = `${w} / ${h}`;
      dom.frame.classList.toggle('is-transparent', hasAlpha);
      dom.canvas.style.aspectRatio = `${w} / ${h}`;
      dom.compareImg.src = srcUrl;

      if (state.gpu) state.gpu.uploadSource(img, w, h, lumaRange);

      dom.compareImg.classList.add('is-hidden');
      dom.compareBadge.classList.add('is-hidden');
      dom.btnCompare.classList.remove('is-holding', 'is-hidden');
      dom.emptyState.classList.add('is-hidden');
      dom.resultWrap.classList.remove('is-hidden');
      dom.actions.classList.remove('is-hidden');
      dom.uploadLabel.textContent = '換一張圖';

      state.busy = false;
      dom.busy.classList.add('is-hidden');
      renderActiveMode();
    } catch {
      state.busy = false;
      dom.busy.classList.add('is-hidden');
      dom.status.textContent = '繪製過程發生異常，請嘗試其他圖片檔案';
    }
  });
}

function loadFile(file) {
  if (state.busy) return;
  if (!file?.type?.startsWith('image/')) { dom.status.textContent = '請丟入有效的圖片檔案（PNG / JPG / WebP）'; return; }
  if (file.size > MAX_FILE_BYTES) { dom.status.textContent = '圖片檔案超過 30 MB 上限，請壓縮後再上傳'; return; }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => processImage(img, sanitizeName(file.name), url, file.type, url);
  img.onerror = () => { URL.revokeObjectURL(url); dom.status.textContent = '無法讀取這張圖片，請確認檔案未損毀'; };
  img.src = url;
}

function makeSample() {
  if (state.busy) return;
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
  processImage(c, 'sunset-sample', c.toDataURL('image/png'), 'image/png', '');
}

const saveBlob = (blob, name) => {
  const u = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 1500);
};
function exportPng() {
  if (!state.img) return;
  dom.canvas.toBlob((b) => {
    if (b) { saveBlob(b, `${state.name}-${state.mode}.png`); dom.status.textContent = `已下載 PNG (${state.w}×${state.h})`; }
  }, 'image/png');
}
function exportSvg() {
  if (state.mode !== 'b' || !state.bspScene) return;
  const blob = new Blob([exportBSPToSvg(state.bspScene)], { type: 'image/svg+xml;charset=utf-8' });
  saveBlob(blob, `${state.name}-oriented-bsp.svg`);
  dom.status.textContent = `已下載純向量 SVG (${(blob.size / 1024).toFixed(1)} KB)`;
}
async function copyImg() {
  if (!state.img || !navigator.clipboard?.write || typeof ClipboardItem === 'undefined') { dom.status.textContent = '目前瀏覽器不支援直接複製圖片，請改用「下載 PNG」'; return; }
  try {
    const b = await new Promise((r) => dom.canvas.toBlob(r, 'image/png'));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': b })]);
    dom.status.textContent = '已複製成品圖片至剪貼簿';
  } catch { dom.status.textContent = '剪貼簿權限受限，請改用「下載 PNG」'; }
}

for (const tab of dom.tabs) {
  tab.addEventListener('click', () => {
    if (state.busy) return;
    const m = tab.dataset.mode;
    if (state.mode === m) return;
    state.mode = m;
    syncModeTabs();
    if (state.img) renderActiveMode();
  });
}

dom.canvas.addEventListener('pointermove', (e) => {
  if (state.mode !== 'c' || !state.gpu?.hasImage || state.gpu.lost || state.compare) return;
  const r = dom.canvas.getBoundingClientRect();
  if (!r.width) return;
  state.tilt = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width) * 2 - 1));
  if (!state.raf) state.raf = requestAnimationFrame(() => { state.raf = 0; state.gpu.renderModeC(state.tilt); });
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
  if (e.code === 'Space' && !e.repeat && state.img) {
    if (e.target?.closest?.('button, a, input, label, [role="tab"]')) return;
    e.preventDefault(); setCompare(true);
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && state.img) {
    e.preventDefault(); exportPng();
  }
});
window.addEventListener('keyup', (e) => { if (e.code === 'Space') { e.preventDefault(); setCompare(false); } });
window.addEventListener('blur', () => setCompare(false));
window.addEventListener('pagehide', () => { revokeUrl(); state.gpu?.destroy(); });
$('btn-export-png').addEventListener('click', exportPng);
$('btn-export-svg').addEventListener('click', exportSvg);
$('btn-copy-img').addEventListener('click', copyImg);
