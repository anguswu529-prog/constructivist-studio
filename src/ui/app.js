/**
 * 構成主義自動轉換（feat/auto-one-drop 分支專屬：零參數、丟圖即出）
 * 使用者唯一要做的事：把圖片拖進來、貼上或選檔 -> 等待 < 1 秒自動出圖 -> 下載 PNG / SVG 或複製圖片
 */

import { runAutoConstructivist } from '../core/auto-constructivist.js';
import { renderFacetScene } from '../render/canvas-renderer.js';
import { exportSceneToSvg } from '../render/svg-exporter.js';
import { generateSampleCanvas } from './sample-images.js';

const state = {
  sourceImage: null,
  sourceName: 'artwork',
  scene: null,
  holdingCompare: false,
  busy: false,
};

const $ = (id) => document.getElementById(id);
const dom = {
  dropZone: $('drop-zone'),
  fileInput: $('file-input'),
  uploadLabel: $('upload-label'),
  emptyState: $('empty-state'),
  resultWrap: $('result-wrap'),
  canvas: $('preview-canvas'),
  compareBadge: $('compare-badge'),
  btnCompare: $('btn-compare'),
  busyOverlay: $('busy-overlay'),
  status: $('status-text'),
  exportActions: $('export-actions'),
};

const fitDims = (img, maxSide) => {
  const r = Math.min(1, maxSide / Math.max(img.width, img.height));
  return { w: Math.max(64, Math.round(img.width * r)), h: Math.max(64, Math.round(img.height * r)) };
};

function drawCurrent() {
  if (!state.sourceImage || !state.scene) return;
  const { width: w, height: h, hasTransparency } = state.scene;
  dom.canvas.style.aspectRatio = `${w} / ${h}`;
  dom.canvas.classList.toggle('is-transparent', Boolean(hasTransparency));
  if (state.holdingCompare) {
    if (dom.canvas.width !== w || dom.canvas.height !== h) { dom.canvas.width = w; dom.canvas.height = h; }
    const ctx = dom.canvas.getContext('2d');
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(state.sourceImage, 0, 0, w, h);
    return;
  }
  renderFacetScene(dom.canvas, state.scene, false);
}

function setCompareHold(active) {
  if (!state.scene || state.holdingCompare === active) return;
  state.holdingCompare = active;
  dom.btnCompare.classList.toggle('is-holding', active);
  dom.compareBadge.classList.toggle('is-hidden', !active);
  drawCurrent();
}

function processImage(img, name) {
  if (state.busy) return;
  state.busy = true;
  state.sourceImage = img;
  state.sourceName = name || 'artwork';
  dom.busyOverlay.classList.remove('is-hidden');
  dom.status.textContent = `正在自動分析與轉換：${state.sourceName}…`;

  // 讓瀏覽器先渲染進度提示再執行高解析純數學轉換
  requestAnimationFrame(() => setTimeout(() => {
    try {
      const work = fitDims(img, 1280);
      const out = fitDims(img, 1800);
      const off = document.createElement('canvas');
      off.width = work.w; off.height = work.h;
      const octx = off.getContext('2d', { willReadFrequently: true });
      octx.drawImage(img, 0, 0, work.w, work.h);
      const rgba = octx.getImageData(0, 0, work.w, work.h).data;

      state.scene = runAutoConstructivist(rgba, work.w, work.h, out.w, out.h);
      state.holdingCompare = false;

      dom.emptyState.classList.add('is-hidden');
      dom.resultWrap.classList.remove('is-hidden');
      dom.btnCompare.classList.remove('is-hidden');
      dom.exportActions.classList.remove('is-hidden');
      dom.uploadLabel.textContent = '換一張圖';

      drawCurrent();
      const m = state.scene.metrics;
      const alphaTag = state.scene.hasTransparency ? ' ・ 保留透明背景' : '';
      dom.status.textContent = `轉換完成：${out.w}×${out.h} ・ ${m.regionCount.toLocaleString('zh-Hant-TW')} 個純向量色塊${alphaTag}`;
    } catch {
      dom.status.textContent = '轉換過程發生異常，請嘗試其他圖片檔案';
    } finally {
      state.busy = false;
      dom.busyOverlay.classList.add('is-hidden');
    }
  }, 24));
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
  if (!state.scene) return;
  const c = document.createElement('canvas');
  renderFacetScene(c, state.scene, false);
  c.toBlob((blob) => {
    if (!blob) return;
    const fn = `${state.sourceName}-constructivist.png`;
    download(blob, fn);
    dom.status.textContent = `已下載高解析 PNG：${fn} (${state.scene.width}×${state.scene.height})`;
  }, 'image/png');
}

function exportSvg() {
  if (!state.scene) return;
  const blob = new Blob([exportSceneToSvg(state.scene)], { type: 'image/svg+xml;charset=utf-8' });
  const fn = `${state.sourceName}-constructivist.svg`;
  download(blob, fn);
  dom.status.textContent = `已下載純向量 SVG：${fn} (${(blob.size / 1024).toFixed(1)} KB)`;
}

async function copyImage() {
  if (!state.scene) return;
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    dom.status.textContent = '目前瀏覽器不支援直接複製圖片，請改用「下載 PNG」';
    return;
  }
  try {
    const c = document.createElement('canvas');
    renderFacetScene(c, state.scene, false);
    const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    dom.status.textContent = '已複製成品圖片至剪貼簿，可直接貼上使用';
  } catch {
    dom.status.textContent = '剪貼簿權限受限，請改用「下載 PNG」';
  }
}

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
  if (e.code === 'Space' && !e.repeat && state.scene) { e.preventDefault(); setCompareHold(true); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && state.scene) { e.preventDefault(); exportPng(); }
});
window.addEventListener('keyup', (e) => { if (e.code === 'Space') { e.preventDefault(); setCompareHold(false); } });
window.addEventListener('blur', () => setCompareHold(false));

$('btn-export-png').addEventListener('click', exportPng);
$('btn-export-svg').addEventListener('click', exportSvg);
$('btn-copy-img').addEventListener('click', copyImage);
