/**
 * 統一單一 WebGL2 三引擎渲染核心（TriGpuEngine）
 * 1. 單一 WebGL2 Context ＋ 共享 srcTex（超尺寸預縮防 MAX_TEXTURE_SIZE 溢位）
 * 2. Uniform 快取 ＋ 雙獨立 VAO（模式 B 零重複狀態切換）
 * 3. FBO 完整性檢查（自動降級 RGBA8）、Context Lost/Restored 自動復原與 destroy() 釋放
 * 4. 單次 64×64 256-bin 直方圖探針（同步求透明旗標與 2%~98% 明度動態範圍）
 */
import { VS_QUAD, FS_PREP, FS_DIFFUSE, FS_ISOPOSTER, FS_LENTICULAR, VS_BSP, FS_BSP } from './shaders.js';

const mkShader = (gl, type, src) => {
  const s = gl.createShader(type);
  gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
};
const mkProg = (gl, vs, fs, uNames) => {
  const p = gl.createProgram(), v = mkShader(gl, gl.VERTEX_SHADER, vs), f = mkShader(gl, gl.FRAGMENT_SHADER, fs);
  gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p);
  gl.deleteShader(v); gl.deleteShader(f);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {};
  for (const name of uNames) u[name] = gl.getUniformLocation(p, name);
  return { p, u };
};
const mkFbo = (gl, w, h, wantFloat) => {
  const create = (fmt, type) => {
    const tex = gl.createTexture(), fbo = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, fmt, w, h, 0, gl.RGBA, type, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!ok) { gl.deleteTexture(tex); gl.deleteFramebuffer(fbo); return null; }
    return { tex, fbo, w, h };
  };
  if (wantFloat) {
    const fp = create(gl.RGBA16F, gl.HALF_FLOAT);
    if (fp) return fp;
  }
  const u8 = create(gl.RGBA8, gl.UNSIGNED_BYTE);
  if (!u8) throw new Error('WebGL2 FBO allocation failed');
  return u8;
};

/** 單次 64×64 256-bin 直方圖探針：同步計算透明去背旗標與 2%~98% 真實明度區間（O(K) 零排序） */
export function probeImage(img, mime = '') {
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  if (!(iw > 0 && ih > 0)) return { hasAlpha: false, lumaRange: [0.04, 0.96] };
  const r = Math.min(1, 64 / Math.max(iw, ih));
  const w = Math.max(8, Math.round(iw * r)), h = Math.max(8, Math.round(ih * r));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data;
  const hist = new Uint32Array(256);
  let hasAlpha = false, opaqueCount = 0;
  const checkAlpha = mime !== 'image/jpeg';
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3];
    if (checkAlpha && a < 160) hasAlpha = true;
    if (a < 140) continue;
    const bin = Math.min(255, (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2] + 0.5) | 0);
    hist[bin]++; opaqueCount++;
  }
  if (opaqueCount < 16) return { hasAlpha, lumaRange: [0.04, 0.96] };
  const tLo = (opaqueCount * 0.02) | 0, tHi = (opaqueCount * 0.98) | 0;
  let acc = 0, lo = 10, hi = 245, gotLo = false;
  for (let b = 0; b < 256; b++) {
    acc += hist[b];
    if (!gotLo && acc >= tLo) { lo = b; gotLo = true; }
    if (acc >= tHi) { hi = b; break; }
  }
  return { hasAlpha, lumaRange: [lo / 255, hi / 255] };
}

export class TriGpuEngine {
  constructor(canvas, { onContextLost, onContextRestored } = {}) {
    this.canvas = canvas;
    this.gl = canvas.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: false, preserveDrawingBuffer: true });
    if (!this.gl) throw new Error('WebGL2 unavailable');
    this.lost = false;
    this.hasImage = false;
    this.fieldReady = false;
    this.tilt = 0.22;
    this.lumaRange = [0.04, 0.96];
    this.t = null; this.w = 0; this.h = 0;
    this.bspTriVerts = 0; this.bspLineVerts = 0;
    this._initResources();

    this._onLost = (e) => { e.preventDefault(); this.lost = true; this.t = null; onContextLost?.(); };
    this._onRestored = () => { this.lost = false; this._initResources(); this.fieldReady = false; onContextRestored?.(); };
    canvas.addEventListener('webglcontextlost', this._onLost);
    canvas.addEventListener('webglcontextrestored', this._onRestored);
  }

  _initResources() {
    const gl = this.gl;
    this.hasFloat = Boolean(gl.getExtension('EXT_color_buffer_float'));
    this.maxTexSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096;
    this.quadVao = gl.createVertexArray();
    this.srcTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    this.p = {
      prep: mkProg(gl, VS_QUAD, FS_PREP, ['uSrc', 'uTexel']),
      diffuse: mkProg(gl, VS_QUAD, FS_DIFFUSE, ['uTex', 'uTexel', 'uKappa2', 'uStep']),
      poster: mkProg(gl, VS_QUAD, FS_ISOPOSTER, ['uField', 'uSrc', 'uRes', 'uLumaRange']),
      lenticular: mkProg(gl, VS_QUAD, FS_LENTICULAR, ['uSrc', 'uRes', 'uTilt']),
      bsp: mkProg(gl, VS_BSP, FS_BSP, ['uRes']),
    };

    const initBspVao = () => {
      const vao = gl.createVertexArray(), vbo = gl.createBuffer();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 20, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 20, 8);
      gl.bindVertexArray(null);
      return { vao, vbo };
    };
    this.bspTri = initBspVao();
    this.bspLine = initBspVao();
  }

  _ensureFbo(w, h) {
    if (this.t && this.w === w && this.h === h) return;
    const gl = this.gl;
    if (this.t) {
      gl.deleteTexture(this.t.a.tex); gl.deleteFramebuffer(this.t.a.fbo);
      gl.deleteTexture(this.t.b.tex); gl.deleteFramebuffer(this.t.b.fbo);
    }
    const hw = Math.max(96, (w + 1) >> 1), hh = Math.max(96, (h + 1) >> 1);
    this.t = { a: mkFbo(gl, hw, hh, this.hasFloat), b: mkFbo(gl, hw, hh, this.hasFloat) };
    this.w = w; this.h = h;
  }

  /** 載入新圖時僅上傳 1 次 srcTex；超尺寸原圖預先縮至目標解析度，防 MAX_TEXTURE_SIZE 溢位與 VRAM 浪費 */
  uploadSource(img, w, h, lumaRange) {
    if (this.lost) return;
    const gl = this.gl;
    const tw = Math.min(w, this.maxTexSize), th = Math.min(h, this.maxTexSize);
    if (this.canvas.width !== tw || this.canvas.height !== th) { this.canvas.width = tw; this.canvas.height = th; }
    this._ensureFbo(tw, th);
    this.lumaRange = lumaRange;

    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    let source = img;
    if (iw > tw || ih > th) {
      const off = document.createElement('canvas'); off.width = tw; off.height = th;
      off.getContext('2d').drawImage(img, 0, 0, tw, th);
      source = off;
    }

    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    this.hasImage = true;
    this.fieldReady = false;
    this.bspTriVerts = 0; this.bspLineVerts = 0;
  }

  renderModeA() {
    if (!this.hasImage || this.lost) return { totalMs: 0 };
    const t0 = performance.now(), gl = this.gl;
    const { a, b } = this.t, { prep, diffuse, poster } = this.p;
    gl.bindVertexArray(this.quadVao);

    if (!this.fieldReady) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, a.fbo);
      gl.viewport(0, 0, a.w, a.h);
      gl.useProgram(prep.p);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
      gl.uniform1i(prep.u.uSrc, 0); gl.uniform2f(prep.u.uTexel, 1 / this.w, 1 / this.h);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      const schedule = [[1, 0.016], [2, 0.022], [4, 0.028], [2, 0.024]];
      gl.useProgram(diffuse.p);
      gl.uniform1i(diffuse.u.uTex, 0);
      gl.uniform2f(diffuse.u.uTexel, 1 / a.w, 1 / a.h);
      let srcFbo = a, dstFbo = b;
      for (const [step, k2] of schedule) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, dstFbo.fbo);
        gl.bindTexture(gl.TEXTURE_2D, srcFbo.tex);
        gl.uniform1f(diffuse.u.uStep, step);
        gl.uniform1f(diffuse.u.uKappa2, k2);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        const tmp = srcFbo; srcFbo = dstFbo; dstFbo = tmp;
      }
      this.fieldReady = true;
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.w, this.h);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(poster.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, a.tex);
    gl.uniform1i(poster.u.uField, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.uniform1i(poster.u.uSrc, 1);
    gl.uniform2f(poster.u.uRes, this.w, this.h);
    gl.uniform2f(poster.u.uLumaRange, this.lumaRange[0], this.lumaRange[1]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return { totalMs: performance.now() - t0 };
  }

  uploadBSP(scene) {
    if (this.lost) return;
    const gl = this.gl;
    let triCount = 0, edgeCount = 0;
    for (const s of scene.shapes) {
      const n = s.points.length;
      if (n >= 3) { triCount += n - 2; edgeCount += n; }
    }
    const triData = new Float32Array(triCount * 3 * 5);
    const lineData = new Float32Array(edgeCount * 2 * 5);
    let ti = 0, li = 0;
    for (const s of scene.shapes) {
      const pts = s.points, n = pts.length;
      if (n < 3) continue;
      const [r, g, b] = s.rgb;
      const sr = r * 0.92, sg = g * 0.92, sb = b * 0.93;
      const [x0, y0] = pts[0];
      for (let i = 1; i < n - 1; i++) {
        const [x1, y1] = pts[i], [x2, y2] = pts[i + 1];
        triData[ti++] = x0; triData[ti++] = y0; triData[ti++] = r; triData[ti++] = g; triData[ti++] = b;
        triData[ti++] = x1; triData[ti++] = y1; triData[ti++] = r; triData[ti++] = g; triData[ti++] = b;
        triData[ti++] = x2; triData[ti++] = y2; triData[ti++] = r; triData[ti++] = g; triData[ti++] = b;
      }
      for (let i = 0; i < n; i++) {
        const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % n];
        lineData[li++] = ax; lineData[li++] = ay; lineData[li++] = sr; lineData[li++] = sg; lineData[li++] = sb;
        lineData[li++] = bx; lineData[li++] = by; lineData[li++] = sr; lineData[li++] = sg; lineData[li++] = sb;
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bspTri.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, triData, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bspLine.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, lineData, gl.STATIC_DRAW);
    this.bspTriVerts = triCount * 3;
    this.bspLineVerts = edgeCount * 2;
  }

  renderModeB() {
    if (!this.bspTriVerts || this.lost) return { totalMs: 0 };
    const t0 = performance.now(), gl = this.gl;
    const { bsp } = this.p;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.w, this.h);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(bsp.p);
    gl.uniform2f(bsp.u.uRes, this.w, this.h);
    gl.bindVertexArray(this.bspTri.vao);
    gl.drawArrays(gl.TRIANGLES, 0, this.bspTriVerts);
    gl.bindVertexArray(this.bspLine.vao);
    gl.drawArrays(gl.LINES, 0, this.bspLineVerts);
    return { totalMs: performance.now() - t0 };
  }

  renderModeC(tilt = this.tilt) {
    if (!this.hasImage || this.lost) return { totalMs: 0 };
    const t0 = performance.now(), gl = this.gl;
    const { lenticular } = this.p;
    this.tilt = tilt;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.w, this.h);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(lenticular.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.uniform1i(lenticular.u.uSrc, 0);
    gl.uniform2f(lenticular.u.uRes, this.w, this.h);
    gl.uniform1f(lenticular.u.uTilt, tilt);
    gl.bindVertexArray(this.quadVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return { totalMs: performance.now() - t0 };
  }

  destroy() {
    this.canvas.removeEventListener('webglcontextlost', this._onLost);
    this.canvas.removeEventListener('webglcontextrestored', this._onRestored);
    const gl = this.gl;
    if (this.t) {
      gl.deleteTexture(this.t.a.tex); gl.deleteFramebuffer(this.t.a.fbo);
      gl.deleteTexture(this.t.b.tex); gl.deleteFramebuffer(this.t.b.fbo);
    }
    gl.deleteTexture(this.srcTex);
    gl.deleteVertexArray(this.quadVao);
    gl.deleteVertexArray(this.bspTri.vao); gl.deleteBuffer(this.bspTri.vbo);
    gl.deleteVertexArray(this.bspLine.vao); gl.deleteBuffer(this.bspLine.vbo);
    for (const prog of Object.values(this.p)) gl.deleteProgram(prog.p);
  }
}
