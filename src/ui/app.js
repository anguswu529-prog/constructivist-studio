/**
 * 構成主義影像工坊：使用者人因導向控制器
 * 核心動線：載圖／範例 -> 切雙模式 -> 一屏核心調整 + 漸進式進階折疊 -> 長按對比原圖 / 復原重設 -> 下載 PNG / SVG / 複製圖片
 */

import { PALETTES, PRESETS, FACET_PRESETS, createDefaultConfig } from '../core/palettes.js';
import { analyzeImage, synthesizeScene, synthesizeFacetScene } from '../core/pipeline.js';
import { renderConstructivistScene, renderDiagnosticView } from '../render/canvas-renderer.js';
import { exportSceneToSvg } from '../render/svg-exporter.js';
import { WebGLPreviewEngine } from '../render/webgl-preview.js';
import { SAMPLE_LIST, generateSampleCanvas } from './sample-images.js';

const gpu = new WebGLPreviewEngine();

const SCHEMA = {
  facet: [
    { idx: '01', title: '風格預設', items: [{ type: 'presets', map: FACET_PRESETS, key: 'facetPresetId' }] },
    {
      idx: '02', title: '核心調整',
      items: [
        { type: 'select', key: 'facetColorMode', label: '色彩風格', opts: [['vivid', '清透原色（推薦）'], ['original', '忠實原圖色調'], ['palette', '套用構成主義色票']] },
        { type: 'palettes', showIf: (c) => c.facetColorMode === 'palette', subLabel: '套用印刷色票（不增減原圖元素）' },
        { type: 'range', key: 'facetColors', label: '色彩數量', min: 6, max: 34, step: 1, fmt: (v) => `${v} 色`, gpuDrag: true },
        { type: 'range', key: 'facetAngularity', label: '切角銳利度', min: 0.08, max: 1, step: 0.02, fmt: (v) => `${Math.round(v * 100)}%` },
        { type: 'range', key: 'facetSimplify', label: '畫面簡潔度', min: 0.05, max: 1, step: 0.02, fmt: (v) => `${Math.round(v * 100)}%` },
        { type: 'check', key: 'facetLineless', label: '去除黑色描邊', full: true },
      ],
    },
    {
      advanced: true, title: '進階微調（平滑降噪、紙張紋理）',
      items: [
        { type: 'range', key: 'facetSmoothness', label: '平滑降噪', min: 0, max: 5, step: 1, fmt: (v) => `${v} 階`, gpuDrag: true },
        { type: 'range', key: 'facetPaperGrain', label: '微細紙質紋理', min: 0, max: 0.8, step: 0.05, fmt: (v) => `${Math.round(v * 100)}%`, gpuDrag: true },
      ],
    },
  ],
  poster: [
    { idx: '01', title: '海報風格與色票', items: [{ type: 'presets', map: PRESETS, key: 'id' }, { type: 'palettes', subLabel: '印刷色票' }] },
    {
      idx: '02', title: '主體筆觸與標語',
      items: [
        { type: 'select', key: 'subjectMode', label: '主體筆觸風格', opts: [['duotone-halftone', '旋轉半調網點'], ['diagonal-linecut', '定向斜線木刻'], ['poster-blocks', '高反差色塊構成']] },
        { type: 'textPair', left: { key: 'headline', label: '主標語', max: 24, ph: '留空隱藏' }, right: { key: 'subline', label: '副標語', max: 36, ph: 'VANGUARD // 1924' } },
        { type: 'range', key: 'contrastBoost', label: '畫面反差強度', min: 0.1, max: 1, step: 0.05, fmt: (v) => `${Math.round(v * 100)}%` },
        { type: 'range', key: 'geometryDensity', label: '裝飾幾何密度', min: 0.2, max: 1, step: 0.02, fmt: (v) => `${Math.round(v * 100)}%` },
      ],
    },
    {
      advanced: true, title: '進階去背、斜角與裝飾元件',
      items: [
        { type: 'select', key: 'cutoutMode', label: '去背模式', opts: [['auto', '自動去背'], ['full', '保留全圖（不去背）'], ['invert', '反轉前景與背景']] },
        { type: 'range', key: 'saliencyBias', label: '去背範圍微調', min: -0.5, max: 0.5, step: 0.02, fmt: (v) => Number(v).toFixed(2) },
        { type: 'select', key: 'angleOverride', label: '構圖斜角', opts: [['auto', '自動分析最佳斜角'], ['manual', '手動指定斜角']] },
        { type: 'range', key: 'manualAngle', label: '手動斜角角度', min: -55, max: 55, step: 1, fmt: (v) => `${v}°`, disabledIf: (c) => c.angleOverride !== 'manual' },
        { type: 'range', key: 'halftoneScale', label: '網點／刻線間距', min: 0.6, max: 1.8, step: 0.05, fmt: (v) => `${Number(v).toFixed(2)}×` },
        { type: 'range', key: 'redOffset', label: '雙色錯位印刷', min: 0, max: 1.4, step: 0.05, fmt: (v) => `${Math.round(v * 100)}%` },
        { type: 'range', key: 'paperGrain', label: '仿舊紙張紋理', min: 0, max: 1, step: 0.05, fmt: (v) => `${Math.round(v * 100)}%` },
        { type: 'checkGrid', items: [['sunburstRays', '放射光束'], ['redWedge', '朱紅楔形'], ['houghBeams', '結構線條'], ['showRibbon', '傾斜標語帶']] },
      ],
    },
  ],
};

const state = {
  config: createDefaultConfig(),
  history: [],
  holdingCompare: false,
  sourceImage: null, sourceName: 'starlight',
  posterBuf: null, facetBuf: null, analysisKey: '', analysis: null, scene: null,
  raf: false, refineTimer: 0, useGpuFrame: false,
};

const $ = (id) => document.getElementById(id);
const dom = {
  canvas: $('preview-canvas'), dropZone: $('drop-zone'), fileInput: $('file-input'),
  sampleSelect: $('sample-select'), tabFinal: $('tab-final'), status: $('export-status'),
  summary: $('stage-summary'), scroll: $('control-scroll'), btnCompare: $('btn-compare'),
  compareBadge: $('compare-badge'), btnUndo: $('btn-undo'), btnReset: $('btn-reset'),
  bindings: [], panels: {},
};

const dimsOf = (img, max) => {
  const r = Math.min(1, max / Math.max(img.width, img.height));
  return { w: Math.max(64, Math.round(img.width * r)), h: Math.max(64, Math.round(img.height * r)) };
};

const extractBuf = (img, max) => {
  const { w, h } = dimsOf(img, max);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0, w, h);
  return { rgba: x.getImageData(0, 0, w, h).data, w, h };
};

function pushHistory() {
  state.history.push({ ...state.config });
  if (state.history.length > 30) state.history.shift();
  dom.btnUndo.disabled = state.history.length === 0;
}

function undoHistory() {
  if (!state.history.length) return;
  state.config = state.history.pop();
  dom.btnUndo.disabled = state.history.length === 0;
  dom.status.textContent = '已復原上一步設定';
  syncUI();
  schedule(false);
}

function resetCurrentMode() {
  pushHistory();
  const def = createDefaultConfig();
  if (state.config.engineMode === 'facet') {
    Object.assign(state.config, FACET_PRESETS.cleanFacet, { facetPresetId: 'cleanFacet' });
  } else {
    Object.assign(state.config, PRESETS.agitprop, { id: 'agitprop', headline: def.headline, subline: def.subline });
  }
  dom.status.textContent = '已重設為預設值';
  syncUI();
  schedule(false);
}

function setCompareHold(active) {
  if (state.holdingCompare === active) return;
  state.holdingCompare = active;
  dom.btnCompare.classList.toggle('is-holding', active);
  dom.compareBadge.classList.toggle('is-hidden', !active);
  schedule(false);
}

function schedule(gpuFast = false) {
  if (gpuFast && gpu.available && !state.holdingCompare && state.config.engineMode === 'facet' && state.config.viewMode === 'final') {
    state.useGpuFrame = true;
    clearTimeout(state.refineTimer);
    state.refineTimer = setTimeout(() => { state.useGpuFrame = false; schedule(false); }, 95);
  } else {
    state.useGpuFrame = false;
  }
  if (state.raf) return;
  state.raf = true;
  requestAnimationFrame(renderFrame);
}

function renderFrame() {
  state.raf = false;
  if (!state.sourceImage) return;
  const cfg = state.config;
  const out = dimsOf(state.sourceImage, 1080);

  if (state.holdingCompare) {
    renderDiagnosticView(dom.canvas, 'original', state.sourceImage, null, { width: out.w, height: out.h });
    return;
  }

  if (cfg.engineMode === 'facet') {
    if (state.useGpuFrame && cfg.viewMode === 'final') {
      const pal = PALETTES[cfg.paletteId] || PALETTES.rodchenko;
      const ms = gpu.renderFacetPreview(dom.canvas, state.sourceImage, out.w, out.h, cfg, pal);
      if (ms !== null) {
        dom.summary.textContent = `快速預覽中 ・ ${cfg.facetColors} 色`;
        return;
      }
    }
    state.scene = synthesizeFacetScene(state.facetBuf.rgba, state.facetBuf.w, state.facetBuf.h, cfg, out.w, out.h);
    if (cfg.viewMode === 'final') renderConstructivistScene(dom.canvas, state.scene);
    else renderDiagnosticView(dom.canvas, cfg.viewMode, state.sourceImage, null, state.scene);
    const m = state.scene.metrics;
    dom.summary.textContent = `幾何色塊 ・ ${m.regionCount} 塊 ・ ${m.colorCount} 色`;
    return;
  }

  const ak = `${cfg.cutoutMode}|${cfg.saliencyBias.toFixed(2)}`;
  if (state.analysisKey !== ak || !state.analysis) {
    state.analysis = analyzeImage(state.posterBuf.rgba, state.posterBuf.w, state.posterBuf.h, { cutoutMode: cfg.cutoutMode, saliencyBias: cfg.saliencyBias });
    state.analysisKey = ak;
  }
  state.scene = synthesizeScene(state.analysis, cfg, out.w, out.h);
  if (cfg.viewMode === 'final') renderConstructivistScene(dom.canvas, state.scene);
  else renderDiagnosticView(dom.canvas, cfg.viewMode, state.sourceImage, state.analysis, state.scene);
  const m = state.scene.metrics;
  dom.summary.textContent = `構成海報 ・ 斜角 ${m.appliedAngleDeg.toFixed(1)}° ・ ${m.primitiveCount.toLocaleString('zh-Hant-TW')} 個幾何元素`;
}

function syncUI() {
  const c = state.config, isFacet = c.engineMode === 'facet';
  dom.panels.facet.classList.toggle('is-hidden', !isFacet);
  dom.panels.poster.classList.toggle('is-hidden', isFacet);

  document.querySelectorAll('.mode-btn').forEach((b) => {
    const a = b.dataset.engine === c.engineMode;
    b.classList.toggle('is-active', a); b.setAttribute('aria-pressed', String(a));
  });
  document.querySelectorAll('.tab-btn[data-mode]').forEach((b) => b.classList.toggle('is-hidden', b.dataset.mode !== c.engineMode));
  const valid = isFacet ? ['final', 'wireframe'] : ['final', 'saliency', 'analysis'];
  if (!valid.includes(c.viewMode)) c.viewMode = 'final';
  document.querySelectorAll('.tab-btn').forEach((b) => {
    const a = b.dataset.view === c.viewMode;
    b.classList.toggle('is-active', a); b.setAttribute('aria-selected', String(a)); b.tabIndex = a ? 0 : -1;
  });
  for (const sync of dom.bindings) sync(c);
}

function renderControlItems(container, items) {
  for (const it of items) {
    if (it.type === 'presets') {
      const g = document.createElement('div'); g.className = 'preset-grid';
      for (const p of Object.values(it.map)) {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'preset-btn'; b.textContent = p.name;
        b.addEventListener('click', () => { pushHistory(); state.config = { ...state.config, ...p, [it.key]: p.id }; syncUI(); schedule(); });
        dom.bindings.push((c) => b.classList.toggle('is-active', c[it.key] === p.id));
        g.appendChild(b);
      }
      container.appendChild(g);
    } else if (it.type === 'palettes') {
      const wrap = document.createElement('div');
      if (it.subLabel) wrap.innerHTML = `<div class="sub-label">${it.subLabel}</div>`;
      const g = document.createElement('div'); g.className = 'palette-grid';
      for (const pal of Object.values(PALETTES)) {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'palette-swatch'; b.title = `${pal.name}：${pal.subtitle}`;
        b.innerHTML = `<span class="swatch-bars"><span style="background:${pal.paper}"></span><span style="background:${pal.accent}"></span><span style="background:${pal.ink}"></span></span><span class="swatch-name">${pal.shortName}</span>`;
        b.addEventListener('click', () => { pushHistory(); state.config.paletteId = pal.id; syncUI(); schedule(); });
        dom.bindings.push((c) => b.classList.toggle('is-active', c.paletteId === pal.id));
        g.appendChild(b);
      }
      wrap.appendChild(g);
      if (it.showIf) dom.bindings.push((c) => wrap.classList.toggle('is-hidden', !it.showIf(c)));
      container.appendChild(wrap);
    } else if (it.type === 'select') {
      const row = document.createElement('div'); row.className = 'field-row';
      const id = `ctrl-${it.key}`;
      row.innerHTML = `<label for="${id}">${it.label}</label>`;
      const sel = document.createElement('select'); sel.id = id; sel.className = 'select-input';
      for (const [v, t] of it.opts) sel.add(new Option(t, v));
      sel.addEventListener('change', () => { pushHistory(); state.config[it.key] = sel.value; syncUI(); schedule(); });
      dom.bindings.push((c) => { sel.value = c[it.key]; });
      row.appendChild(sel); container.appendChild(row);
    } else if (it.type === 'range') {
      const w = document.createElement('div'); w.className = 'slider-field';
      const id = `ctrl-${it.key}`;
      w.innerHTML = `<div class="slider-head"><label for="${id}">${it.label}</label><output for="${id}"></output></div>`;
      const out = w.querySelector('output'), inp = document.createElement('input');
      Object.assign(inp, { type: 'range', id, min: String(it.min), max: String(it.max), step: String(it.step) });
      let dragSaved = false;
      inp.addEventListener('pointerdown', () => { dragSaved = false; });
      inp.addEventListener('input', () => {
        if (!dragSaved) { pushHistory(); dragSaved = true; }
        state.config[it.key] = Number(inp.value); syncUI(); schedule(Boolean(it.gpuDrag));
      });
      dom.bindings.push((c) => {
        const v = c[it.key], txt = it.fmt(v);
        inp.value = String(v); out.textContent = txt;
        inp.style.setProperty('--attr-min', inp.min); inp.style.setProperty('--attr-max', inp.max);
        inp.style.setProperty('--control-value', inp.value); inp.setAttribute('aria-valuetext', txt);
        if (it.disabledIf) { const dis = it.disabledIf(c); w.classList.toggle('is-disabled', dis); inp.disabled = dis; }
      });
      w.appendChild(inp); container.appendChild(w);
    } else if (it.type === 'check' || it.type === 'checkGrid') {
      const makeChk = (k, lbl, full) => {
        const l = document.createElement('label'); l.className = `check-item${full ? ' check-full' : ''}`;
        const cb = document.createElement('input'); cb.type = 'checkbox'; cb.id = `ctrl-${k}`;
        cb.addEventListener('change', () => { pushHistory(); state.config[k] = cb.checked; schedule(); });
        dom.bindings.push((c) => { cb.checked = Boolean(c[k]); });
        const sp = document.createElement('span'); sp.textContent = lbl;
        l.append(cb, sp); return l;
      };
      if (it.type === 'check') container.appendChild(makeChk(it.key, it.label, it.full));
      else { const g = document.createElement('div'); g.className = 'check-grid'; for (const [k, l] of it.items) g.appendChild(makeChk(k, l, false)); container.appendChild(g); }
    } else if (it.type === 'textPair') {
      const pair = document.createElement('div'); pair.className = 'field-row-2';
      for (const spec of [it.left, it.right]) {
        const row = document.createElement('div'); row.className = 'field-row';
        const id = `ctrl-${spec.key}`;
        row.innerHTML = `<label for="${id}">${spec.label}</label>`;
        const inp = document.createElement('input');
        Object.assign(inp, { type: 'text', id, className: 'text-input', maxLength: spec.max, placeholder: spec.ph });
        inp.addEventListener('input', () => { state.config[spec.key] = inp.value; schedule(); });
        dom.bindings.push((c) => { if (inp.value !== c[spec.key]) inp.value = c[spec.key]; });
        row.appendChild(inp); pair.appendChild(row);
      }
      container.appendChild(pair);
    }
  }
}

function buildUI() {
  // 範例下拉選單（含隱藏之自訂圖片占位項，載入外部圖片後仍可隨時切回原範例）
  const customOpt = new Option('自訂圖片（切換範例）', '__custom__');
  customOpt.hidden = true;
  dom.sampleSelect.add(customOpt);
  for (const s of SAMPLE_LIST) dom.sampleSelect.add(new Option(s.name, s.id));
  dom.sampleSelect.addEventListener('change', () => {
    if (dom.sampleSelect.value !== '__custom__') loadSample(dom.sampleSelect.value);
  });

  for (const [mode, sections] of Object.entries(SCHEMA)) {
    const panel = document.createElement('div'); panel.className = 'mode-panel'; dom.panels[mode] = panel;
    for (const sec of sections) {
      if (sec.advanced) {
        const det = document.createElement('details'); det.className = 'advanced-block';
        const sum = document.createElement('summary'); sum.textContent = sec.title;
        const body = document.createElement('div'); body.className = 'advanced-body';
        renderControlItems(body, sec.items);
        det.append(sum, body); panel.appendChild(det);
      } else {
        const blk = document.createElement('section'); blk.className = 'panel-block';
        blk.innerHTML = `<h2 class="block-title"><span class="index-tag">${sec.idx}</span> ${sec.title}</h2>`;
        renderControlItems(blk, sec.items);
        panel.appendChild(blk);
      }
    }
    dom.scroll.appendChild(panel);
  }
}

function loadSource(img, name) {
  state.sourceImage = img; state.sourceName = name || 'artwork';
  state.posterBuf = extractBuf(img, 280);
  state.facetBuf = extractBuf(img, 340);
  state.analysisKey = '';
  schedule(false);
}

function loadSample(id) {
  const meta = SAMPLE_LIST.find((s) => s.id === id) || SAMPLE_LIST[0];
  dom.sampleSelect.value = meta.id;
  state.config.headline = meta.headline; state.config.subline = meta.subline;
  dom.status.textContent = `目前圖片：${meta.name}（示範）`;
  syncUI();
  loadSource(generateSampleCanvas(meta.id), meta.id);
}

function loadFile(file) {
  if (!file || !file.type.startsWith('image/')) { dom.status.textContent = '請選擇有效的圖片檔案（PNG / JPG / WebP）'; return; }
  const url = URL.createObjectURL(file), img = new Image();
  img.onload = () => {
    URL.revokeObjectURL(url);
    dom.sampleSelect.value = '__custom__';
    dom.status.textContent = `已開啟：${file.name} (${img.width}×${img.height})`;
    loadSource(img, file.name.replace(/\.[^.]+$/, ''));
  };
  img.onerror = () => { URL.revokeObjectURL(url); dom.status.textContent = '無法讀取這張圖片，請確認檔案未損毀'; };
  img.src = url;
}

const download = (blob, name) => {
  const u = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 1500);
};

function renderHighResCanvas() {
  const d = dimsOf(state.sourceImage, 1800), cfg = state.config;
  const sc = cfg.engineMode === 'facet'
    ? synthesizeFacetScene(state.facetBuf.rgba, state.facetBuf.w, state.facetBuf.h, cfg, d.w, d.h)
    : synthesizeScene(state.analysis, cfg, d.w, d.h);
  const c = document.createElement('canvas'); renderConstructivistScene(c, sc);
  return { canvas: c, dims: d };
}

function exportPng() {
  if (!state.sourceImage) return;
  const { canvas, dims } = renderHighResCanvas();
  canvas.toBlob((blob) => {
    if (!blob) return;
    const fn = `${state.sourceName}-${state.config.engineMode}.png`;
    download(blob, fn);
    dom.status.textContent = `已下載高解析 PNG：${fn} (${dims.w}×${dims.h})`;
  }, 'image/png');
}

function exportSvg() {
  if (!state.sourceImage) return;
  const out = dimsOf(state.sourceImage, 1080), cfg = state.config;
  const sc = cfg.engineMode === 'facet'
    ? synthesizeFacetScene(state.facetBuf.rgba, state.facetBuf.w, state.facetBuf.h, cfg, out.w, out.h)
    : state.scene;
  if (!sc) return;
  const blob = new Blob([exportSceneToSvg(sc)], { type: 'image/svg+xml;charset=utf-8' });
  const fn = `${state.sourceName}-${cfg.engineMode}.svg`;
  download(blob, fn);
  dom.status.textContent = `已下載純向量 SVG：${fn} (${(blob.size / 1024).toFixed(1)} KB)`;
}

async function copyImage() {
  if (!state.sourceImage) return;
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    dom.status.textContent = '目前瀏覽器環境不支援直接複製圖片，請改用「下載 PNG」';
    return;
  }
  try {
    const { canvas } = renderHighResCanvas();
    const blob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    dom.status.textContent = '已複製高解析成品圖片至剪貼簿，可直接貼上使用';
  } catch {
    dom.status.textContent = '剪貼簿權限受限，請改用「下載 PNG」';
  }
}

function bindGlobalEvents() {
  document.querySelectorAll('.mode-btn').forEach((b) => b.addEventListener('click', () => {
    if (state.config.engineMode === b.dataset.engine) return;
    pushHistory(); state.config.engineMode = b.dataset.engine; syncUI(); schedule(false);
  }));

  const tabs = Array.from(document.querySelectorAll('.tab-btn'));
  tabs.forEach((b) => {
    b.addEventListener('click', () => { state.config.viewMode = b.dataset.view; syncUI(); schedule(false); });
    b.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      const vis = tabs.filter((t) => !t.classList.contains('is-hidden'));
      const nx = vis[(vis.indexOf(b) + (e.key === 'ArrowRight' ? 1 : -1) + vis.length) % vis.length];
      state.config.viewMode = nx.dataset.view; syncUI(); schedule(false); nx.focus();
    });
  });

  // 按住對比原圖（支援滑鼠／觸控／鍵盤空白鍵）
  dom.btnCompare.addEventListener('pointerdown', (e) => { e.preventDefault(); setCompareHold(true); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => dom.btnCompare.addEventListener(ev, () => setCompareHold(false)));
  dom.btnUndo.addEventListener('click', undoHistory);
  dom.btnReset.addEventListener('click', resetCurrentMode);

  // 全域創作快捷鍵（輸入框內自動放行不干擾打字）
  const isTyping = (t) => t && (t.tagName === 'INPUT' && t.type === 'text' || t.tagName === 'TEXTAREA');
  window.addEventListener('keydown', (e) => {
    if (isTyping(e.target)) return;
    if (e.code === 'Space' && !e.repeat) { e.preventDefault(); setCompareHold(true); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undoHistory(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); exportPng(); }
    else if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === '1' || e.key === '2')) {
      const target = e.key === '1' ? 'facet' : 'poster';
      if (state.config.engineMode !== target) { pushHistory(); state.config.engineMode = target; syncUI(); schedule(false); }
    }
  });
  window.addEventListener('keyup', (e) => {
    if (isTyping(e.target)) return;
    if (e.code === 'Space') { e.preventDefault(); setCompareHold(false); }
  });
  window.addEventListener('blur', () => setCompareHold(false));

  dom.fileInput.addEventListener('change', (e) => { if (e.target.files?.[0]) loadFile(e.target.files[0]); e.target.value = ''; });
  ['dragenter', 'dragover'].forEach((ev) => dom.dropZone.addEventListener(ev, (e) => { e.preventDefault(); dom.dropZone.classList.add('is-dragging'); }));
  ['dragleave', 'drop'].forEach((ev) => dom.dropZone.addEventListener(ev, (e) => { e.preventDefault(); dom.dropZone.classList.remove('is-dragging'); }));
  dom.dropZone.addEventListener('drop', (e) => { if (e.dataTransfer?.files?.[0]) loadFile(e.dataTransfer.files[0]); });
  window.addEventListener('paste', (e) => {
    for (const it of e.clipboardData?.items || []) if (it.type.startsWith('image/')) { loadFile(it.getAsFile()); break; }
  });

  $('btn-export-png').addEventListener('click', exportPng);
  $('btn-export-svg').addEventListener('click', exportSvg);
  $('btn-copy-img').addEventListener('click', copyImage);
}

buildUI();
bindGlobalEvents();
syncUI();
loadSample('starlight');
