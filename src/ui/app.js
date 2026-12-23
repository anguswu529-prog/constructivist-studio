/**
 * 構成主義影像工坊前端雙模式互動控制器
 * 支援兩種一級引擎模式：
 *   1. facet（幾何色塊・單純轉換色塊、不增減構圖）
 *   2. poster（構成海報・羅德琴科／利西茨基先鋒海報）
 */

import { PALETTES, PRESETS, FACET_PRESETS, createDefaultConfig } from '../core/palettes.js';
import { analyzeImage, synthesizeScene, synthesizeFacetScene } from '../core/pipeline.js';
import { renderConstructivistScene, renderDiagnosticView } from '../render/canvas-renderer.js';
import { exportSceneToSvg } from '../render/svg-exporter.js';
import { SAMPLE_LIST, generateSampleCanvas } from './sample-images.js';

const state = {
  config: createDefaultConfig(),
  sourceImage: null,
  sourceName: 'starlight',
  posterRgba: null,
  posterW: 0,
  posterH: 0,
  facetRgba: null,
  facetW: 0,
  facetH: 0,
  analysisKey: '',
  analysis: null,
  scene: null,
  rafPending: false,
};

const el = {
  canvas: document.getElementById('preview-canvas'),
  dropZone: document.getElementById('drop-zone'),
  fileInput: document.getElementById('file-input'),
  tabFinal: document.getElementById('tab-final'),
  facetControls: document.getElementById('facet-controls'),
  posterControls: document.getElementById('poster-controls'),
  facetPresetGrid: document.getElementById('facet-preset-grid'),
  facetColorMode: document.getElementById('facet-color-mode'),
  facetPaletteWrap: document.getElementById('facet-palette-wrap'),
  facetPaletteGrid: document.getElementById('facet-palette-grid'),
  facetColors: document.getElementById('facet-colors'),
  valFacetColors: document.getElementById('val-facet-colors'),
  facetSmoothness: document.getElementById('facet-smoothness'),
  valFacetSmoothness: document.getElementById('val-facet-smoothness'),
  chkFacetLineless: document.getElementById('chk-facet-lineless'),
  facetAngularity: document.getElementById('facet-angularity'),
  valFacetAngularity: document.getElementById('val-facet-angularity'),
  facetSimplify: document.getElementById('facet-simplify'),
  valFacetSimplify: document.getElementById('val-facet-simplify'),
  facetGrain: document.getElementById('facet-grain'),
  valFacetGrain: document.getElementById('val-facet-grain'),
  presetGrid: document.getElementById('preset-grid'),
  paletteGrid: document.getElementById('palette-grid'),
  cutoutMode: document.getElementById('cutout-mode'),
  saliencyBias: document.getElementById('saliency-bias'),
  valSaliencyBias: document.getElementById('val-saliency-bias'),
  angleMode: document.getElementById('angle-mode'),
  manualAngleWrap: document.getElementById('manual-angle-wrap'),
  manualAngle: document.getElementById('manual-angle'),
  valManualAngle: document.getElementById('val-manual-angle'),
  subjectMode: document.getElementById('subject-mode'),
  halftoneScale: document.getElementById('halftone-scale'),
  valHalftoneScale: document.getElementById('val-halftone-scale'),
  contrastBoost: document.getElementById('contrast-boost'),
  valContrastBoost: document.getElementById('val-contrast-boost'),
  redOffset: document.getElementById('red-offset'),
  valRedOffset: document.getElementById('val-red-offset'),
  geometryDensity: document.getElementById('geometry-density'),
  valGeometryDensity: document.getElementById('val-geometry-density'),
  paperGrain: document.getElementById('paper-grain'),
  valPaperGrain: document.getElementById('val-paper-grain'),
  chkSunburst: document.getElementById('chk-sunburst'),
  chkWedge: document.getElementById('chk-wedge'),
  chkHough: document.getElementById('chk-hough'),
  chkRibbon: document.getElementById('chk-ribbon'),
  inputHeadline: document.getElementById('input-headline'),
  inputSubline: document.getElementById('input-subline'),
  exportStatus: document.getElementById('export-status'),
  btnExportPng: document.getElementById('btn-export-png'),
  btnExportSvg: document.getElementById('btn-export-svg'),
  lM1: document.getElementById('l-m1'),
  lM2: document.getElementById('l-m2'),
  lM3: document.getElementById('l-m3'),
  lM4: document.getElementById('l-m4'),
  lM5: document.getElementById('l-m5'),
  m1: document.getElementById('m-1'),
  m2: document.getElementById('m-2'),
  m3: document.getElementById('m-3'),
  m4: document.getElementById('m-4'),
  m5: document.getElementById('m-5'),
};

function syncSliderTrack(input, textVal) {
  input.style.setProperty('--attr-min', input.min || '0');
  input.style.setProperty('--attr-max', input.max || '100');
  input.style.setProperty('--control-value', input.value);
  input.setAttribute('aria-valuetext', textVal);
}

function computeDims(imgW, imgH, maxLongSide) {
  const ratio = Math.min(1, maxLongSide / Math.max(imgW, imgH));
  return {
    w: Math.max(64, Math.round(imgW * ratio)),
    h: Math.max(64, Math.round(imgH * ratio)),
  };
}

function extractPixelsAt(img, maxSide) {
  const dims = computeDims(img.width, img.height, maxSide);
  const off = document.createElement('canvas');
  off.width = dims.w;
  off.height = dims.h;
  const octx = off.getContext('2d', { willReadFrequently: true });
  octx.drawImage(img, 0, 0, dims.w, dims.h);
  return { rgba: octx.getImageData(0, 0, dims.w, dims.h).data, w: dims.w, h: dims.h };
}

function prepareSourceImage(img, name) {
  state.sourceImage = img;
  state.sourceName = name || 'artwork';

  const pData = extractPixelsAt(img, 280);
  state.posterRgba = pData.rgba;
  state.posterW = pData.w;
  state.posterH = pData.h;

  // 幾何色塊模式採較高工作解析度（340px）保留髮絲、飾品與衣領折角細節
  const fData = extractPixelsAt(img, 340);
  state.facetRgba = fData.rgba;
  state.facetW = fData.w;
  state.facetH = fData.h;

  state.analysisKey = '';
  scheduleRender();
}

function runPipelineAndRender() {
  state.rafPending = false;
  if (!state.sourceImage) return;

  const cfg = state.config;
  const outDims = computeDims(state.sourceImage.width, state.sourceImage.height, 1080);

  if (cfg.engineMode === 'facet') {
    state.scene = synthesizeFacetScene(
      state.facetRgba,
      state.facetW,
      state.facetH,
      cfg,
      outDims.w,
      outDims.h
    );

    if (cfg.viewMode === 'final') {
      renderConstructivistScene(el.canvas, state.scene);
    } else {
      renderDiagnosticView(el.canvas, cfg.viewMode, state.sourceImage, null, state.scene);
    }

    const m = state.scene.metrics;
    el.lM1.textContent = '幾何色塊數';
    el.lM2.textContent = '色彩階數';
    el.lM3.textContent = '拓撲頂點數';
    el.lM4.textContent = '平均邊數';
    el.lM5.textContent = '運算耗時';
    el.m1.textContent = `${m.regionCount.toLocaleString('zh-Hant-TW')} 塊`;
    el.m2.textContent = `${m.colorCount} 色`;
    el.m3.textContent = m.vertexCount.toLocaleString('zh-Hant-TW');
    el.m4.textContent = `${m.avgVertsPerPoly.toFixed(1)} 邊`;
    el.m5.textContent = `${m.totalMs.toFixed(1)} ms`;
    return;
  }

  // 構成主義海報模式
  const needKey = `${cfg.cutoutMode}|${cfg.saliencyBias.toFixed(2)}`;
  if (state.analysisKey !== needKey || !state.analysis) {
    state.analysis = analyzeImage(state.posterRgba, state.posterW, state.posterH, {
      cutoutMode: cfg.cutoutMode,
      saliencyBias: cfg.saliencyBias,
    });
    state.analysisKey = needKey;
  }

  state.scene = synthesizeScene(state.analysis, cfg, outDims.w, outDims.h);
  if (cfg.viewMode === 'final') {
    renderConstructivistScene(el.canvas, state.scene);
  } else {
    renderDiagnosticView(el.canvas, cfg.viewMode, state.sourceImage, state.analysis, state.scene);
  }

  const m = state.scene.metrics;
  el.lM1.textContent = '主導力學斜角';
  el.lM2.textContent = '張量連貫度';
  el.lM3.textContent = '霍夫結構梁';
  el.lM4.textContent = '向量圖元數';
  el.lM5.textContent = '運算耗時';
  el.m1.textContent = `${m.appliedAngleDeg.toFixed(1)}°`;
  el.m2.textContent = `${Math.round(m.coherency * 100)}%`;
  el.m3.textContent = `${m.houghCount} 條`;
  el.m4.textContent = m.primitiveCount.toLocaleString('zh-Hant-TW');
  el.m5.textContent = `${m.totalMs.toFixed(1)} ms`;
}

function scheduleRender() {
  if (state.rafPending) return;
  state.rafPending = true;
  requestAnimationFrame(runPipelineAndRender);
}

/** 依目前一級模式切換面板與分頁顯示狀態 */
function syncModeVisibility() {
  const isFacet = state.config.engineMode === 'facet';
  el.facetControls.classList.toggle('is-hidden', !isFacet);
  el.posterControls.classList.toggle('is-hidden', isFacet);
  el.tabFinal.textContent = isFacet ? '幾何色塊成品' : '構成海報成品';

  document.querySelectorAll('.mode-btn').forEach((btn) => {
    const active = btn.dataset.engine === state.config.engineMode;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });

  document.querySelectorAll('.tab-btn[data-mode]').forEach((btn) => {
    const show = btn.dataset.mode === state.config.engineMode;
    btn.classList.toggle('is-hidden', !show);
  });

  // 切換模式時若停留在另一模式專屬分頁，自動切回成品頁
  const validViews = isFacet ? ['final', 'wireframe', 'original'] : ['final', 'saliency', 'analysis', 'original'];
  if (!validViews.includes(state.config.viewMode)) {
    state.config.viewMode = 'final';
  }
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    const active = btn.dataset.view === state.config.viewMode;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
    btn.tabIndex = active ? 0 : -1;
  });
}

function syncControlsFromConfig() {
  const c = state.config;
  syncModeVisibility();

  // 幾何色塊控制同步
  el.facetColorMode.value = c.facetColorMode;
  el.facetPaletteWrap.classList.toggle('is-hidden', c.facetColorMode !== 'palette');
  el.facetColors.value = String(c.facetColors);
  el.valFacetColors.textContent = `${c.facetColors} 色`;
  syncSliderTrack(el.facetColors, el.valFacetColors.textContent);

  el.facetSmoothness.value = String(c.facetSmoothness);
  el.valFacetSmoothness.textContent = `${c.facetSmoothness} 階`;
  syncSliderTrack(el.facetSmoothness, el.valFacetSmoothness.textContent);

  el.chkFacetLineless.checked = Boolean(c.facetLineless);

  el.facetAngularity.value = String(c.facetAngularity);
  el.valFacetAngularity.textContent = `${Math.round(c.facetAngularity * 100)}%`;
  syncSliderTrack(el.facetAngularity, el.valFacetAngularity.textContent);

  el.facetSimplify.value = String(c.facetSimplify);
  el.valFacetSimplify.textContent = `${Math.round(c.facetSimplify * 100)}%`;
  syncSliderTrack(el.facetSimplify, el.valFacetSimplify.textContent);

  el.facetGrain.value = String(c.facetPaperGrain);
  el.valFacetGrain.textContent = `${Math.round(c.facetPaperGrain * 100)}%`;
  syncSliderTrack(el.facetGrain, el.valFacetGrain.textContent);

  document.querySelectorAll('.facet-preset-btn').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.fpreset === c.facetPresetId);
  });

  // 構成海報控制同步
  el.cutoutMode.value = c.cutoutMode;
  el.saliencyBias.value = String(c.saliencyBias);
  el.valSaliencyBias.textContent = c.saliencyBias.toFixed(2);
  syncSliderTrack(el.saliencyBias, el.valSaliencyBias.textContent);

  el.angleMode.value = c.angleOverride;
  const isManualAngle = c.angleOverride === 'manual';
  el.manualAngleWrap.classList.toggle('is-disabled', !isManualAngle);
  el.manualAngle.disabled = !isManualAngle;
  el.manualAngle.value = String(c.manualAngle);
  el.valManualAngle.textContent = `${c.manualAngle}°`;
  syncSliderTrack(el.manualAngle, el.valManualAngle.textContent);

  el.subjectMode.value = c.subjectMode;

  el.halftoneScale.value = String(c.halftoneScale);
  el.valHalftoneScale.textContent = `${c.halftoneScale.toFixed(2)}×`;
  syncSliderTrack(el.halftoneScale, el.valHalftoneScale.textContent);

  el.contrastBoost.value = String(c.contrastBoost);
  el.valContrastBoost.textContent = `${Math.round(c.contrastBoost * 100)}%`;
  syncSliderTrack(el.contrastBoost, el.valContrastBoost.textContent);

  el.redOffset.value = String(c.redOffset);
  el.valRedOffset.textContent = `${Math.round(c.redOffset * 100)}%`;
  syncSliderTrack(el.redOffset, el.valRedOffset.textContent);

  el.geometryDensity.value = String(c.geometryDensity);
  el.valGeometryDensity.textContent = `${Math.round(c.geometryDensity * 100)}%`;
  syncSliderTrack(el.geometryDensity, el.valGeometryDensity.textContent);

  el.paperGrain.value = String(c.paperGrain);
  el.valPaperGrain.textContent = `${Math.round(c.paperGrain * 100)}%`;
  syncSliderTrack(el.paperGrain, el.valPaperGrain.textContent);

  el.chkSunburst.checked = Boolean(c.sunburstRays);
  el.chkWedge.checked = Boolean(c.redWedge);
  el.chkHough.checked = Boolean(c.houghBeams);
  el.chkRibbon.checked = Boolean(c.showRibbon);
  el.inputHeadline.value = c.headline;
  el.inputSubline.value = c.subline;

  document.querySelectorAll('.poster-preset-btn').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.preset === c.id);
  });
  document.querySelectorAll('.palette-swatch').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.palette === c.paletteId);
  });
}

function renderPaletteGrid(container) {
  container.innerHTML = '';
  for (const pal of Object.values(PALETTES)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'palette-swatch';
    btn.dataset.palette = pal.id;
    btn.title = `${pal.name}：${pal.subtitle}`;
    btn.innerHTML = `
      <span class="swatch-bars">
        <span style="background:${pal.paper}"></span>
        <span style="background:${pal.accent}"></span>
        <span style="background:${pal.ink}"></span>
      </span>
      <span class="swatch-name">${pal.shortName}</span>
    `;
    btn.addEventListener('click', () => {
      state.config.paletteId = pal.id;
      syncControlsFromConfig();
      scheduleRender();
    });
    container.appendChild(btn);
  }
}

function buildDynamicButtons() {
  // 幾何色塊預設按鈕
  el.facetPresetGrid.innerHTML = '';
  for (const fp of Object.values(FACET_PRESETS)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'preset-btn facet-preset-btn';
    btn.dataset.fpreset = fp.id;
    btn.textContent = fp.name;
    btn.addEventListener('click', () => {
      state.config = {
        ...state.config,
        ...fp,
        facetPresetId: fp.id,
      };
      syncControlsFromConfig();
      scheduleRender();
    });
    el.facetPresetGrid.appendChild(btn);
  }

  // 構成海報預設按鈕
  el.presetGrid.innerHTML = '';
  for (const preset of Object.values(PRESETS)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'preset-btn poster-preset-btn';
    btn.dataset.preset = preset.id;
    btn.textContent = preset.name;
    btn.addEventListener('click', () => {
      state.config = {
        ...state.config,
        ...preset,
      };
      syncControlsFromConfig();
      scheduleRender();
    });
    el.presetGrid.appendChild(btn);
  }

  renderPaletteGrid(el.paletteGrid);
  renderPaletteGrid(el.facetPaletteGrid);
}

function loadImageFile(file) {
  if (!file || !file.type.startsWith('image/')) {
    el.exportStatus.textContent = '請選擇有效的圖片格式（PNG / JPG / WebP）';
    return;
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    URL.revokeObjectURL(url);
    const cleanName = (file.name || 'image').replace(/\.[^.]+$/, '');
    el.exportStatus.textContent = `已載入：${file.name} (${img.width}×${img.height})`;
    document.querySelectorAll('[data-sample]').forEach((b) => b.classList.remove('is-active'));
    prepareSourceImage(img, cleanName);
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    el.exportStatus.textContent = '圖片解碼失敗，請確認檔案未毀損';
  };
  img.src = url;
}

function loadSample(sampleId) {
  const meta = SAMPLE_LIST.find((s) => s.id === sampleId) || SAMPLE_LIST[0];
  const sampleCanvas = generateSampleCanvas(meta.id);
  state.config.headline = meta.headline;
  state.config.subline = meta.subline;
  syncControlsFromConfig();

  document.querySelectorAll('[data-sample]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.sample === meta.id);
  });
  el.exportStatus.textContent = `已載入內建示範：${meta.name}`;
  prepareSourceImage(sampleCanvas, meta.id);
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function bindEvents() {
  // 一級雙模式切換（幾何色塊 vs 構成海報）
  document.querySelectorAll('.mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.config.engineMode = btn.dataset.engine;
      syncControlsFromConfig();
      scheduleRender();
    });
  });

  // 範例按鈕
  document.querySelectorAll('[data-sample]').forEach((btn) => {
    btn.addEventListener('click', () => loadSample(btn.dataset.sample));
  });

  // 檢視分頁切換（含 ARIA 左右方向鍵鍵盤導航）
  const allTabs = Array.from(document.querySelectorAll('.tab-btn'));
  const activateTab = (btn) => {
    state.config.viewMode = btn.dataset.view;
    syncModeVisibility();
    scheduleRender();
  };
  allTabs.forEach((btn) => {
    btn.addEventListener('click', () => activateTab(btn));
    btn.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      const visible = allTabs.filter((t) => !t.classList.contains('is-hidden'));
      const curIdx = visible.indexOf(btn);
      const next = visible[(curIdx + (e.key === 'ArrowRight' ? 1 : -1) + visible.length) % visible.length];
      activateTab(next);
      next.focus();
    });
  });

  // 檔案上傳、拖放與剪貼簿
  el.fileInput.addEventListener('change', (e) => {
    if (e.target.files?.[0]) loadImageFile(e.target.files[0]);
    e.target.value = '';
  });
  ['dragenter', 'dragover'].forEach((evt) => {
    el.dropZone.addEventListener(evt, (e) => {
      e.preventDefault();
      el.dropZone.classList.add('is-dragging');
    });
  });
  ['dragleave', 'drop'].forEach((evt) => {
    el.dropZone.addEventListener(evt, (e) => {
      e.preventDefault();
      el.dropZone.classList.remove('is-dragging');
    });
  });
  el.dropZone.addEventListener('drop', (e) => {
    const file = e.dataTransfer?.files?.[0];
    if (file) loadImageFile(file);
  });
  window.addEventListener('paste', (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) loadImageFile(file);
        break;
      }
    }
  });

  // 幾何色塊模式控制項
  el.facetColorMode.addEventListener('change', () => {
    state.config.facetColorMode = el.facetColorMode.value;
    syncControlsFromConfig();
    scheduleRender();
  });
  el.facetColors.addEventListener('input', () => {
    state.config.facetColors = Number(el.facetColors.value);
    syncControlsFromConfig();
    scheduleRender();
  });
  el.facetSmoothness.addEventListener('input', () => {
    state.config.facetSmoothness = Number(el.facetSmoothness.value);
    syncControlsFromConfig();
    scheduleRender();
  });
  el.chkFacetLineless.addEventListener('change', () => {
    state.config.facetLineless = el.chkFacetLineless.checked;
    scheduleRender();
  });
  el.facetAngularity.addEventListener('input', () => {
    state.config.facetAngularity = Number(el.facetAngularity.value);
    syncControlsFromConfig();
    scheduleRender();
  });
  el.facetSimplify.addEventListener('input', () => {
    state.config.facetSimplify = Number(el.facetSimplify.value);
    syncControlsFromConfig();
    scheduleRender();
  });
  el.facetGrain.addEventListener('input', () => {
    state.config.facetPaperGrain = Number(el.facetGrain.value);
    syncControlsFromConfig();
    scheduleRender();
  });

  // 構成海報模式控制項
  el.cutoutMode.addEventListener('change', () => {
    state.config.cutoutMode = el.cutoutMode.value;
    scheduleRender();
  });
  el.saliencyBias.addEventListener('input', () => {
    state.config.saliencyBias = Number(el.saliencyBias.value);
    syncControlsFromConfig();
    scheduleRender();
  });
  el.angleMode.addEventListener('change', () => {
    state.config.angleOverride = el.angleMode.value;
    syncControlsFromConfig();
    scheduleRender();
  });
  el.manualAngle.addEventListener('input', () => {
    state.config.manualAngle = Number(el.manualAngle.value);
    syncControlsFromConfig();
    scheduleRender();
  });
  el.subjectMode.addEventListener('change', () => {
    state.config.subjectMode = el.subjectMode.value;
    scheduleRender();
  });
  el.halftoneScale.addEventListener('input', () => {
    state.config.halftoneScale = Number(el.halftoneScale.value);
    syncControlsFromConfig();
    scheduleRender();
  });
  el.contrastBoost.addEventListener('input', () => {
    state.config.contrastBoost = Number(el.contrastBoost.value);
    syncControlsFromConfig();
    scheduleRender();
  });
  el.redOffset.addEventListener('input', () => {
    state.config.redOffset = Number(el.redOffset.value);
    syncControlsFromConfig();
    scheduleRender();
  });
  el.geometryDensity.addEventListener('input', () => {
    state.config.geometryDensity = Number(el.geometryDensity.value);
    syncControlsFromConfig();
    scheduleRender();
  });
  el.paperGrain.addEventListener('input', () => {
    state.config.paperGrain = Number(el.paperGrain.value);
    syncControlsFromConfig();
    scheduleRender();
  });
  el.chkSunburst.addEventListener('change', () => {
    state.config.sunburstRays = el.chkSunburst.checked;
    scheduleRender();
  });
  el.chkWedge.addEventListener('change', () => {
    state.config.redWedge = el.chkWedge.checked;
    scheduleRender();
  });
  el.chkHough.addEventListener('change', () => {
    state.config.houghBeams = el.chkHough.checked;
    scheduleRender();
  });
  el.chkRibbon.addEventListener('change', () => {
    state.config.showRibbon = el.chkRibbon.checked;
    scheduleRender();
  });
  el.inputHeadline.addEventListener('input', () => {
    state.config.headline = el.inputHeadline.value;
    scheduleRender();
  });
  el.inputSubline.addEventListener('input', () => {
    state.config.subline = el.inputSubline.value;
    scheduleRender();
  });

  // 匯出高解析 PNG（雙模式均以 1800px 純向量重繪）
  el.btnExportPng.addEventListener('click', () => {
    if (!state.sourceImage) return;
    const dims = computeDims(state.sourceImage.width, state.sourceImage.height, 1800);
    const hiScene =
      state.config.engineMode === 'facet'
        ? synthesizeFacetScene(state.facetRgba, state.facetW, state.facetH, state.config, dims.w, dims.h)
        : synthesizeScene(state.analysis, state.config, dims.w, dims.h);
    const exportCanvas = document.createElement('canvas');
    renderConstructivistScene(exportCanvas, hiScene);
    exportCanvas.toBlob((blob) => {
      if (!blob) return;
      const suffix = state.config.engineMode === 'facet' ? 'facet' : 'poster';
      const filename = `${state.sourceName}-${suffix}.png`;
      triggerDownload(blob, filename);
      el.exportStatus.textContent = `已匯出高解析 PNG：${filename} (${dims.w}×${dims.h})`;
    }, 'image/png');
  });

  // 匯出 100% 純向量 SVG
  el.btnExportSvg.addEventListener('click', () => {
    if (!state.scene) return;
    const svgText = exportSceneToSvg(state.scene);
    const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
    const suffix = state.config.engineMode === 'facet' ? 'facet' : 'poster';
    const filename = `${state.sourceName}-${suffix}.svg`;
    triggerDownload(blob, filename);
    const kb = (blob.size / 1024).toFixed(1);
    el.exportStatus.textContent = `已匯出純向量 SVG：${filename} (${kb} KB)`;
  });
}

buildDynamicButtons();
bindEvents();
syncControlsFromConfig();
loadSample('starlight');
