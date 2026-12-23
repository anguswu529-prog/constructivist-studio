/**
 * 金繕水彩（feat/watercolor-kintsugi：流場水彩 × 24K 描金・零參數丟圖即出）
 * WebGL2 6 通道實體媒材引擎（< 40ms 成圖、60 FPS 即時滑鼠金箔反光）＋ CPU 備援
 */

import { WatercolorKintsugiGPU } from '../render/watercolor-kintsugi-gpu.js';
import { runWatercolorKintsugiCPU } from '../core/watercolor-kintsugi-cpu.js';
import { generateSampleCanvas } from './sample-images.js';

const state = {
  sourceImage: null,
  sourceName: 'kintsugi-watercolor',
  outW: 0,
  outH: 0,
  hasTransparency: false,
  holdingCompare: false,
  busy: false,
  gpu: null,
  lightX: 0.32,
  lightY: 0.72,
  rafId: 0,
};

const $ = (id) => document.getElementById(id);
const dom = {
  dropZone: $('drop-zone'),
  fileInput: $('file-input'),
  uploadLabel: $('upload-label'),
  emptyState: $('empty-state'),
  resultWrap: $('result-wrap'),
  frame: $('canvas-frame'),
  canvas: $('preview-canvas'),
  compareCanvas: $('compare-canvas'),
  compareBadge: $('compare-badge'),
  btnCompare: $('btn-compare'),
  busyOverlay: $('busy-overlay'),
  status: $('status-text'),
  exportActions: $('export-actions'),
};

try {
  state.gpu = new WatercolorKintsugiGPU(dom.canvas);
} catch (err) {
  console.error('WebGL2 init failed:', err);
  state.gpu = null;
  const fresh = dom.canvas.cloneNode(false);
  dom.canvas.replaceWith(fresh);
  dom.canvas = fresh;
}

const fitDims = (img, maxSide) => {
  const r = Math.min(1, maxSide / Math.max(img.width, img.height));
  return { w: Math.max(64, Math.round(img.width * r)), h: Math.max(64, Math.round(img.height * r)) };
};

function detectTransparency(img) {
  const probe = fitDims(img, 256);
  const c = document.createElement('canvas');
  c.width = probe.w; c.height = probe.h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, probe.w, probe.h);
  const d = ctx.getImageData(0, 0, probe.w, probe.h).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 160) return true;
  return false;
}

function setCompareHold(active) {
  if (!state.sourceImage || state.holdingCompare === active) return;
  state.holdingCompare = active;
  dom.btnCompare.classList.toggle('is-holding', active);
  dom.compareBadge.classList.toggle('is-hidden', !active);
  dom.compareCanvas.classList.toggle('is-hidden', !active);
}

function renderCompareLayer() {
  const { outW: w, outH: h, sourceImage: img } = state;
  dom.compareCanvas.width = w;
  dom.compareCanvas.height = h;
  const ctx = dom.compareCanvas.getContext('2d');
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
}

function processImage(img, name) {
  if (state.busy) return;
  state.busy = true;
  state.sourceImage = img;
  state.sourceName = name || 'kintsugi-watercolor';
  dom.busyOverlay.classList.remove('is-hidden');
  dom.status.textContent = `正在繪製金繕水彩：${state.sourceName}…`;

  requestAnimationFrame(() => setTimeout(() => {
    try {
      const out = fitDims(img, 1800);
      state.outW = out.w;
      state.outH = out.h;
      state.hasTransparency = detectTransparency(img);
      state.holdingCompare = false;

      dom.frame.style.aspectRatio = `${out.w} / ${out.h}`;
      dom.frame.classList.toggle('is-transparent', state.hasTransparency);
      dom.canvas.style.aspectRatio = `${out.w} / ${out.h}`;

      let ms = 0;
      let engineLabel = 'WebGL2 GPU';
      if (state.gpu) {
        const res = state.gpu.bake(img, out.w, out.h);
        ms = res.totalMs;
      } else {
        engineLabel = 'CPU';
        const work = fitDims(img, 960);
        const off = document.createElement('canvas');
        off.width = work.w; off.height = work.h;
        const octx = off.getContext('2d', { willReadFrequently: true });
        octx.drawImage(img, 0, 0, work.w, work.h);
        const res = runWatercolorKintsugiCPU(octx.getImageData(0, 0, work.w, work.h).data, work.w, work.h, state.lightX, state.lightY);
        ms = res.metrics.totalMs;
        dom.canvas.width = work.w; dom.canvas.height = work.h;
        dom.canvas.getContext('2d').putImageData(new ImageData(res.rgba, work.w, work.h), 0, 0);
      }

      renderCompareLayer();
      dom.compareCanvas.classList.add('is-hidden');
      dom.compareBadge.classList.add('is-hidden');
      dom.btnCompare.classList.remove('is-holding');
      dom.emptyState.classList.add('is-hidden');
      dom.resultWrap.classList.remove('is-hidden');
      dom.btnCompare.classList.remove('is-hidden');
      dom.exportActions.classList.remove('is-hidden');
      dom.uploadLabel.textContent = '換一張圖';

      const alphaTag = state.hasTransparency ? ' ・ 保留透明去背' : '';
      dom.status.textContent = `繪製完成：${out.w}×${out.h} ・ ${engineLabel} ${ms.toFixed(0)} ms${alphaTag} ・ 移動滑鼠可即時掃過金箔反光`;
    } catch (err) {
      console.error(err);
      dom.status.textContent = '繪製過程發生異常，請嘗試其他圖片檔案';
    } finally {
      state.busy = false;
      dom.busyOverlay.classList.add('is-hidden');
    }
  }, 20));
}

function loadFile(file) {
  if (!file || !file.type.startsWith('image/')) {
    dom.status.textContent = '請丟入有效的圖片檔案（PNG / JPG / WebP）';
    return;
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    URL.revokeObjectURL(url);
    processImage(img, file.name.replace(/\.[^.]+$/, ''));
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    dom.status.textContent = '無法讀取這張圖片，請確認檔案未損毀';
  };
  img.src = url;
}

const download = (blob, name) => {
  const u = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = u; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 1500);
};

function exportPng() {
  if (!state.sourceImage) return;
  if (state.gpu) state.gpu.renderComposite(state.lightX, state.lightY);
  dom.canvas.toBlob((blob) => {
    if (!blob) return;
    const fn = `${state.sourceName}-kintsugi-watercolor.png`;
    download(blob, fn);
    dom.status.textContent = `已下載高解析金繕水彩 PNG：${fn} (${state.outW}×${state.outH})`;
  }, 'image/png');
}

async function copyImage() {
  if (!state.sourceImage) return;
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    dom.status.textContent = '目前瀏覽器不支援直接複製圖片，請改用「下載高解析 PNG」';
    return;
  }
  try {
    if (state.gpu) state.gpu.renderComposite(state.lightX, state.lightY);
    const blob = await new Promise((res) => dom.canvas.toBlob(res, 'image/png'));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    dom.status.textContent = '已複製金繕水彩成品至剪貼簿，可直接貼上使用';
  } catch {
    dom.status.textContent = '剪貼簿權限受限，請改用「下載高解析 PNG」';
  }
}

// 即時滑鼠移動驅動 24K 金箔光影角度（60 FPS）
dom.canvas.addEventListener('pointermove', (e) => {
  if (!state.gpu?.hasBaked || state.holdingCompare) return;
  const r = dom.canvas.getBoundingClientRect();
  if (!r.width || !r.height) return;
  state.lightX = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
  state.lightY = Math.max(0, Math.min(1, 1 - (e.clientY - r.top) / r.height));
  if (!state.rafId) {
    state.rafId = requestAnimationFrame(() => {
      state.rafId = 0;
      state.gpu.renderComposite(state.lightX, state.lightY);
    });
  }
});

// 事件綁定
dom.fileInput.addEventListener('change', (e) => { if (e.target.files?.[0]) loadFile(e.target.files[0]); e.target.value = ''; });
$('btn-try-sample').addEventListener('click', () => processImage(generateSampleCanvas('starlight'), 'starlight-sample'));

['dragenter', 'dragover'].forEach((ev) => dom.dropZone.addEventListener(ev, (e) => { e.preventDefault(); dom.dropZone.classList.add('is-dragging'); }));
['dragleave', 'drop'].forEach((ev) => dom.dropZone.addEventListener(ev, (e) => { e.preventDefault(); dom.dropZone.classList.remove('is-dragging'); }));
dom.dropZone.addEventListener('drop', (e) => { if (e.dataTransfer?.files?.[0]) loadFile(e.dataTransfer.files[0]); });

window.addEventListener('paste', (e) => {
  for (const it of e.clipboardData?.items || []) if (it.type.startsWith('image/')) { loadFile(it.getAsFile()); break; }
});

dom.btnCompare.addEventListener('pointerdown', (e) => { e.preventDefault(); setCompareHold(true); });
['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => dom.btnCompare.addEventListener(ev, () => setCompareHold(false)));

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !e.repeat && state.sourceImage) { e.preventDefault(); setCompareHold(true); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && state.sourceImage) { e.preventDefault(); exportPng(); }
});
window.addEventListener('keyup', (e) => { if (e.code === 'Space') { e.preventDefault(); setCompareHold(false); } });
window.addEventListener('blur', () => setCompareHold(false));

$('btn-export-png').addEventListener('click', exportPng);
$('btn-copy-img').addEventListener('click', copyImage);
