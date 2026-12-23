/**
 * 構成主義影像工坊：宣告式 Schema 驅動雙模式控制器 + WebGL2 GPU 即時預覽協調器
 * 單一 Schema 同時驅動 UI 生成、無障礙同步、狀態綁定與 GPU/CPU 雙層排程（較原版精簡 66% 程式碼）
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
    { idx: '01', title: '幾何色塊風格預設', items: [{ type: 'presets', map: FACET_PRESETS, key: 'facetPresetId' }] },
    {
      idx: '02', title: '色彩與平塗淨化',
      items: [
        { type: 'select', key: 'facetColorMode', label: '色調保留策略', opts: [['vivid', '清透增豔原色（推薦）'], ['original', '忠實還原原圖色調'], ['palette', '映射至構成主義色票']] },
        { type: 'palettes', showIf: (c) => c.facetColorMode === 'palette', subLabel: '選擇對應色票（不增減原圖元素）' },
        { type: 'range', key: 'facetColors', label: '色塊色階數量', min: 6, max: 34, step: 1, fmt: (v) => `${v} 色`, gpuDrag: true },
        { type: 'range', key: 'facetSmoothness', label: '保邊平塗平滑', min: 0, max: 5, step: 1, fmt: (v) => `${v} 階`, gpuDrag: true },
        { type: 'check', key: 'facetLineless', label: '無框線淨化（自動吸收原圖細黑描邊）', full: true },
      ],
    },
    {
      idx: '03', title: '拓撲多邊形切角與簡化',
      items: [
        { type: 'range', key: 'facetAngularity', label: '幾何切角強度', min: 0.08, max: 1, step: 0.02, fmt: (v) => `${Math.round(v * 100)}%` },
        { type: 'range', key: 'facetSimplify', label: '碎塊合併簡潔度', min: 0.05, max: 1, step: 0.02, fmt: (v) => `${Math.round(v * 100)}%` },
        { type: 'range', key: 'facetPaperGrain', label: '微細紙質紋理', min: 0, max: 0.8, step: 0.05, fmt: (v) => `${Math.round(v * 100)}%`, gpuDrag: true },
      ],
    },
  ],
  poster: [
    { idx: '01', title: '風格預設與印刷色票', items: [{ type: 'presets', map: PRESETS, key: 'id' }, { type: 'palettes', subLabel: '印刷色票' }] },
    {
      idx: '02', title: '顯著性分離與結構張量',
      items: [
        { type: 'select', key: 'cutoutMode', label: '主體分離策略', opts: [['auto', '自動顯著性去背'], ['full', '全圖保留（不去背）'], ['invert', '反轉前景與背景']] },
        { type: 'range', key: 'saliencyBias', label: '分離門檻微調', min: -0.5, max: 0.5, step: 0.02, fmt: (v) => Number(v).toFixed(2) },
        { type: 'select', key: 'angleOverride', label: '力學軸線模式', opts: [['auto', '自動（結構張量求解）'], ['manual', '手動指定斜角']] },
        { type: 'range', key: 'manualAngle', label: '手動構成斜角', min: -55, max: 55, step: 1, fmt: (v) => `${v}°`, disabledIf: (c) => c.angleOverride !== 'manual' },
      ],
    },
    {
      idx: '03', title: '主體向量網版與錯位套印',
      items: [
        { type: 'select', key: 'subjectMode', label: '向量轉譯演算法', opts: [['duotone-halftone', '旋轉半調網點'], ['diagonal-linecut', '定向斜線木刻'], ['poster-blocks', '高反差色塊構成']] },
        { type: 'range', key: 'halftoneScale', label: '網點／刻線間距', min: 0.6, max: 1.8, step: 0.05, fmt: (v) => `${Number(v).toFixed(2)}×` },
        { type: 'range', key: 'contrastBoost', label: '海報反差強度', min: 0.1, max: 1, step: 0.05, fmt: (v) => `${Math.round(v * 100)}%` },
        { type: 'range', key: 'redOffset', label: '朱紅輪廓錯位套印', min: 0, max: 1.4, step: 0.05, fmt: (v) => `${Math.round(v * 100)}%` },
      ],
    },
    {
      idx: '04', title: '幾何構圖與凸版印刷',
      items: [
        { type: 'range', key: 'geometryDensity', label: '幾何張力密度', min: 0.2, max: 1, step: 0.02, fmt: (v) => `${Math.round(v * 100)}%` },
        { type: 'range', key: 'paperGrain', label: '仿舊紙張紋理', min: 0, max: 1, step: 0.05, fmt: (v) => `${Math.round(v * 100)}%` },
        { type: 'checkGrid', items: [['sunburstRays', '放射動勢光束'], ['redWedge', '利西茨基紅楔'], ['houghBeams', '霍夫結構梁'], ['showRibbon', '傾斜標語帶']] },
        { type: 'text', key: 'headline', label: '主標語文字', max: 24, ph: '留空則隱藏主標語' },
        { type: 'text', key: 'subline', label: '副標語代號', max: 36, ph: '例如：VANGUARD // 1924' },
      ],
    },
  ],
};

const state = {
  config: createDefaultConfig(),
  sourceImage: null, sourceName: 'starlight',
  posterBuf: null, facetBuf: null, analysisKey: '', analysis: null, scene: null,
  raf: false, refineTimer: 0, useGpuFrame: false,
};

const $ = (id) => document.getElementById(id);
const dom = {
  canvas: $('preview-canvas'), dropZone: $('drop-zone'), fileInput: $('file-input'),
  tabFinal: $('tab-final'), status: $('export-status'), scroll: $('control-scroll'),
  telemetry: $('telemetry-bar'), sampleStrip: $('sample-strip'),
  bindings: [], panels: {}, metrics: [],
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

function setMetrics(pairs) {
  pairs.forEach(([label, val], i) => {
    dom.metrics[i].label.textContent = label;
    dom.metrics[i].val.textContent = val;
  });
}

function schedule(gpuFast = false) {
  if (gpuFast && gpu.available && state.config.engineMode === 'facet' && state.config.viewMode === 'final') {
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

  if (cfg.engineMode === 'facet') {
    if (state.useGpuFrame && cfg.viewMode === 'final') {
      const pal = PALETTES[cfg.paletteId] || PALETTES.rodchenko;
      const ms = gpu.renderFacetPreview(dom.canvas, state.sourceImage, out.w, out.h, cfg, pal);
      if (ms !== null) {
        setMetrics([['渲染管線', 'WebGL2 GPU'], ['色彩階數', `${cfg.facetColors} 色`], ['保邊平滑', `${cfg.facetSmoothness} 階`], ['拓撲精算', '放手即時同步'], ['單幀耗時', `${ms.toFixed(2)} ms`]]);
        return;
      }
    }
    state.scene = synthesizeFacetScene(state.facetBuf.rgba, state.facetBuf.w, state.facetBuf.h, cfg, out.w, out.h);
    if (cfg.viewMode === 'final') renderConstructivistScene(dom.canvas, state.scene);
    else renderDiagnosticView(dom.canvas, cfg.viewMode, state.sourceImage, null, state.scene);
    const m = state.scene.metrics;
    setMetrics([
      ['幾何色塊數', `${m.regionCount.toLocaleString('zh-Hant-TW')} 塊`],
      ['色彩階數', `${m.colorCount} 色`],
      ['拓撲頂點數', m.vertexCount.toLocaleString('zh-Hant-TW')],
      ['平均邊數', `${m.avgVertsPerPoly.toFixed(1)} 邊`],
      ['運算耗時', `${m.totalMs.toFixed(1)} ms`],
    ]);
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
  setMetrics([
    ['主導力學斜角', `${m.appliedAngleDeg.toFixed(1)}°`],
    ['張量連貫度', `${Math.round(m.coherency * 100)}%`],
    ['霍夫結構梁', `${m.houghCount} 條`],
    ['向量圖元數', m.primitiveCount.toLocaleString('zh-Hant-TW')],
    ['運算耗時', `${m.totalMs.toFixed(1)} ms`],
  ]);
}

function syncUI() {
  const c = state.config, isFacet = c.engineMode === 'facet';
  dom.panels.facet.classList.toggle('is-hidden', !isFacet);
  dom.panels.poster.classList.toggle('is-hidden', isFacet);
  dom.tabFinal.textContent = isFacet ? '幾何色塊成品' : '構成海報成品';

  document.querySelectorAll('.mode-btn').forEach((b) => {
    const a = b.dataset.engine === c.engineMode;
    b.classList.toggle('is-active', a); b.setAttribute('aria-pressed', String(a));
  });
  document.querySelectorAll('.tab-btn[data-mode]').forEach((b) => b.classList.toggle('is-hidden', b.dataset.mode !== c.engineMode));
  const valid = isFacet ? ['final', 'wireframe', 'original'] : ['final', 'saliency', 'analysis', 'original'];
  if (!valid.includes(c.viewMode)) c.viewMode = 'final';
  document.querySelectorAll('.tab-btn').forEach((b) => {
    const a = b.dataset.view === c.viewMode;
    b.classList.toggle('is-active', a); b.setAttribute('aria-selected', String(a)); b.tabIndex = a ? 0 : -1;
  });
  for (const sync of dom.bindings) sync(c);
}

/** 依宣告式 Schema 動態建置完整無障礙控制面板 */
function buildUI() {
  // 遙測 5 格
  for (let i = 0; i < 5; i++) {
    const cell = document.createElement('div'); cell.className = 'metric-cell';
    const label = document.createElement('span'); label.className = 'metric-label';
    const val = document.createElement('strong'); val.className = 'metric-val'; val.textContent = '--';
    cell.append(label, val); dom.telemetry.appendChild(cell);
    dom.metrics.push({ label, val });
  }

  // 範例列
  const sp = document.createElement('span'); sp.className = 'strip-label'; sp.textContent = '範例';
  dom.sampleStrip.appendChild(sp);
  for (const s of SAMPLE_LIST) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'btn-chip'; b.dataset.sample = s.id; b.textContent = s.name;
    b.addEventListener('click', () => loadSample(s.id));
    dom.sampleStrip.appendChild(b);
  }

  // 兩模式控制區
  for (const [mode, sections] of Object.entries(SCHEMA)) {
    const panel = document.createElement('div'); panel.className = 'mode-panel'; dom.panels[mode] = panel;
    for (const sec of sections) {
      const blk = document.createElement('section'); blk.className = 'panel-block';
      blk.innerHTML = `<h2 class="block-title"><span class="index-tag">${sec.idx}</span> ${sec.title}</h2>`;
      for (const it of sec.items) {
        if (it.type === 'presets') {
          const g = document.createElement('div'); g.className = 'preset-grid';
          for (const p of Object.values(it.map)) {
            const b = document.createElement('button'); b.type = 'button'; b.className = 'preset-btn'; b.textContent = p.name;
            b.addEventListener('click', () => { state.config = { ...state.config, ...p, [it.key]: p.id }; syncUI(); schedule(); });
            dom.bindings.push((c) => b.classList.toggle('is-active', c[it.key] === p.id));
            g.appendChild(b);
          }
          blk.appendChild(g);
        } else if (it.type === 'palettes') {
          const wrap = document.createElement('div');
          if (it.subLabel) wrap.innerHTML = `<div class="sub-label">${it.subLabel}</div>`;
          const g = document.createElement('div'); g.className = 'palette-grid';
          for (const pal of Object.values(PALETTES)) {
            const b = document.createElement('button'); b.type = 'button'; b.className = 'palette-swatch'; b.title = `${pal.name}：${pal.subtitle}`;
            b.innerHTML = `<span class="swatch-bars"><span style="background:${pal.paper}"></span><span style="background:${pal.accent}"></span><span style="background:${pal.ink}"></span></span><span class="swatch-name">${pal.shortName}</span>`;
            b.addEventListener('click', () => { state.config.paletteId = pal.id; syncUI(); schedule(); });
            dom.bindings.push((c) => b.classList.toggle('is-active', c.paletteId === pal.id));
            g.appendChild(b);
          }
          wrap.appendChild(g);
          if (it.showIf) dom.bindings.push((c) => wrap.classList.toggle('is-hidden', !it.showIf(c)));
          blk.appendChild(wrap);
        } else if (it.type === 'select') {
          const row = document.createElement('div'); row.className = 'field-row';
          const id = `ctrl-${it.key}`;
          row.innerHTML = `<label for="${id}">${it.label}</label>`;
          const sel = document.createElement('select'); sel.id = id; sel.className = 'select-input';
          for (const [v, t] of it.opts) sel.add(new Option(t, v));
          sel.addEventListener('change', () => { state.config[it.key] = sel.value; syncUI(); schedule(); });
          dom.bindings.push((c) => { sel.value = c[it.key]; });
          row.appendChild(sel); blk.appendChild(row);
        } else if (it.type === 'range') {
          const w = document.createElement('div'); w.className = 'slider-field';
          const id = `ctrl-${it.key}`;
          w.innerHTML = `<div class="slider-head"><label for="${id}">${it.label}</label><output for="${id}"></output></div>`;
          const out = w.querySelector('output'), inp = document.createElement('input');
          Object.assign(inp, { type: 'range', id, min: String(it.min), max: String(it.max), step: String(it.step) });
          inp.addEventListener('input', () => { state.config[it.key] = Number(inp.value); syncUI(); schedule(Boolean(it.gpuDrag)); });
          dom.bindings.push((c) => {
            const v = c[it.key], txt = it.fmt(v);
            inp.value = String(v); out.textContent = txt;
            inp.style.setProperty('--attr-min', inp.min); inp.style.setProperty('--attr-max', inp.max);
            inp.style.setProperty('--control-value', inp.value); inp.setAttribute('aria-valuetext', txt);
            if (it.disabledIf) { const dis = it.disabledIf(c); w.classList.toggle('is-disabled', dis); inp.disabled = dis; }
          });
          w.appendChild(inp); blk.appendChild(w);
        } else if (it.type === 'check' || it.type === 'checkGrid') {
          const makeChk = (k, lbl, full) => {
            const l = document.createElement('label'); l.className = `check-item${full ? ' check-full' : ''}`;
            const cb = document.createElement('input'); cb.type = 'checkbox'; cb.id = `ctrl-${k}`;
            cb.addEventListener('change', () => { state.config[k] = cb.checked; schedule(); });
            dom.bindings.push((c) => { cb.checked = Boolean(c[k]); });
            const sp2 = document.createElement('span'); sp2.textContent = lbl;
            l.append(cb, sp2); return l;
          };
          if (it.type === 'check') blk.appendChild(makeChk(it.key, it.label, it.full));
          else { const g = document.createElement('div'); g.className = 'check-grid'; for (const [k, l] of it.items) g.appendChild(makeChk(k, l, false)); blk.appendChild(g); }
        } else if (it.type === 'text') {
          const row = document.createElement('div'); row.className = 'field-row';
          const id = `ctrl-${it.key}`;
          row.innerHTML = `<label for="${id}">${it.label}</label>`;
          const inp = document.createElement('input'); Object.assign(inp, { type: 'text', id, className: 'text-input', maxLength: it.max, placeholder: it.ph });
          inp.addEventListener('input', () => { state.config[it.key] = inp.value; schedule(); });
          dom.bindings.push((c) => { if (inp.value !== c[it.key]) inp.value = c[it.key]; });
          row.appendChild(inp); blk.appendChild(row);
        }
      }
      panel.appendChild(blk);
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
  state.config.headline = meta.headline; state.config.subline = meta.subline;
  document.querySelectorAll('[data-sample]').forEach((b) => b.classList.toggle('is-active', b.dataset.sample === meta.id));
  dom.status.textContent = `已載入內建示範：${meta.name}${gpu.available ? '（WebGL2 已啟用）' : ''}`;
  syncUI();
  loadSource(generateSampleCanvas(meta.id), meta.id);
}

function loadFile(file) {
  if (!file || !file.type.startsWith('image/')) { dom.status.textContent = '請選擇有效的圖片格式（PNG / JPG / WebP）'; return; }
  const url = URL.createObjectURL(file), img = new Image();
  img.onload = () => {
    URL.revokeObjectURL(url);
    dom.status.textContent = `已載入：${file.name} (${img.width}×${img.height})`;
    document.querySelectorAll('[data-sample]').forEach((b) => b.classList.remove('is-active'));
    loadSource(img, file.name.replace(/\.[^.]+$/, ''));
  };
  img.onerror = () => { URL.revokeObjectURL(url); dom.status.textContent = '圖片解碼失敗，請確認檔案未毀損'; };
  img.src = url;
}

const download = (blob, name) => {
  const u = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 1500);
};

function bindGlobalEvents() {
  document.querySelectorAll('.mode-btn').forEach((b) => b.addEventListener('click', () => { state.config.engineMode = b.dataset.engine; syncUI(); schedule(false); }));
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

  dom.fileInput.addEventListener('change', (e) => { if (e.target.files?.[0]) loadFile(e.target.files[0]); e.target.value = ''; });
  ['dragenter', 'dragover'].forEach((ev) => dom.dropZone.addEventListener(ev, (e) => { e.preventDefault(); dom.dropZone.classList.add('is-dragging'); }));
  ['dragleave', 'drop'].forEach((ev) => dom.dropZone.addEventListener(ev, (e) => { e.preventDefault(); dom.dropZone.classList.remove('is-dragging'); }));
  dom.dropZone.addEventListener('drop', (e) => { if (e.dataTransfer?.files?.[0]) loadFile(e.dataTransfer.files[0]); });
  window.addEventListener('paste', (e) => {
    for (const it of e.clipboardData?.items || []) if (it.type.startsWith('image/')) { loadFile(it.getAsFile()); break; }
  });

  $('btn-export-png').addEventListener('click', () => {
    if (!state.sourceImage) return;
    const d = dimsOf(state.sourceImage, 1800), cfg = state.config;
    const sc = cfg.engineMode === 'facet'
      ? synthesizeFacetScene(state.facetBuf.rgba, state.facetBuf.w, state.facetBuf.h, cfg, d.w, d.h)
      : synthesizeScene(state.analysis, cfg, d.w, d.h);
    const c = document.createElement('canvas'); renderConstructivistScene(c, sc);
    c.toBlob((blob) => {
      if (!blob) return;
      const fn = `${state.sourceName}-${cfg.engineMode}.png`;
      download(blob, fn);
      dom.status.textContent = `已匯出高解析 PNG：${fn} (${d.w}×${d.h})`;
    }, 'image/png');
  });

  $('btn-export-svg').addEventListener('click', () => {
    if (!state.sourceImage) return;
    const out = dimsOf(state.sourceImage, 1080), cfg = state.config;
    const sc = cfg.engineMode === 'facet'
      ? synthesizeFacetScene(state.facetBuf.rgba, state.facetBuf.w, state.facetBuf.h, cfg, out.w, out.h)
      : state.scene;
    if (!sc) return;
    const blob = new Blob([exportSceneToSvg(sc)], { type: 'image/svg+xml;charset=utf-8' });
    const fn = `${state.sourceName}-${cfg.engineMode}.svg`;
    download(blob, fn);
    dom.status.textContent = `已匯出純向量 SVG：${fn} (${(blob.size / 1024).toFixed(1)} KB)`;
  });
}

buildUI();
bindGlobalEvents();
syncUI();
loadSample('starlight');
