/**
 * 統一單一 WebGL2 三引擎渲染核心（TriGpuEngine）
 * 第一性原理極限整合：
 * 1. 全站單一 WebGL2 Context ＋ 單一共享 srcTex（模式 A / C 共用，切換零重新上傳、VRAM 減半）
 * 2. 所有 Uniform Location 於建構期一次性快取（60 FPS 渲染期零字串查詢）
 * 3. 模式 A 改採 4-Pass À-Trous 大步長保邊擴散（step = 1, 2, 4, 2），紋理取樣與 FBO 切換砍 3 倍
 * 4. 模式 B 以單次 WebGL2 Draw Call（TRIANGLES ＋ 細邊 LINES）取代 6,800 次 Canvas 2D 路徑光柵化
 * 5. 單次 64×64 256-bin 直方圖探針同步求出透明狀態與 2%~98% 明度區間（O(K) 零排序）
 */

const VS_QUAD = `#version 300 es
out vec2 vUv;
void main() {
  const vec2 p[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
  vUv = p[gl_VertexID] * 0.5 + 0.5;
  gl_Position = vec4(p[gl_VertexID], 0.0, 1.0);
}`;

const FS_PREP = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSrc;
uniform vec2 uTexel;
out vec4 oCol;
void main() {
  vec4 c = texture(uSrc, vUv);
  vec3 rgb = c.rgb;
  float a = c.a;
  if (a < 0.92) {
    float bestA = a;
    for (int r = 1; r <= 3; r++) {
      float fr = float(r) * 1.5;
      vec2 offs[4] = vec2[4](vec2(fr, 0.0), vec2(-fr, 0.0), vec2(0.0, fr), vec2(0.0, -fr));
      for (int k = 0; k < 4; k++) {
        vec4 s = texture(uSrc, clamp(vUv + offs[k] * uTexel, 0.0, 1.0));
        if (s.a > bestA + 0.08) { bestA = s.a; rgb = s.rgb; }
      }
      if (bestA > 0.94) break;
    }
  }
  float luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
  vec3 vivid = mix(vec3(luma), clamp(rgb, 0.0, 1.0), 1.12);
  oCol = vec4(clamp(vivid, 0.0, 1.0), smoothstep(0.56, 0.74, a));
}`;

// À-Trous 大步長保邊各向異性熱擴散（4 Pass 等效 12 Pass 感受野）
const FS_DIFFUSE = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uTexel;
uniform float uKappa2;
uniform float uStep;
out vec4 oCol;

vec3 flux(vec3 c, vec3 n, float w) {
  vec3 d = n - c;
  return d * (w / (1.0 + dot(d, d) / uKappa2));
}

void main() {
  vec4 c0 = texture(uTex, vUv);
  vec3 c = c0.rgb;
  vec2 tx = vec2(uTexel.x * uStep, 0.0), ty = vec2(0.0, uTexel.y * uStep);
  vec3 div = vec3(0.0);
  div += flux(c, texture(uTex, clamp(vUv + tx, 0.0, 1.0)).rgb, 1.0);
  div += flux(c, texture(uTex, clamp(vUv - tx, 0.0, 1.0)).rgb, 1.0);
  div += flux(c, texture(uTex, clamp(vUv + ty, 0.0, 1.0)).rgb, 1.0);
  div += flux(c, texture(uTex, clamp(vUv - ty, 0.0, 1.0)).rgb, 1.0);
  div += flux(c, texture(uTex, clamp(vUv + tx + ty, 0.0, 1.0)).rgb, 0.5);
  div += flux(c, texture(uTex, clamp(vUv - tx + ty, 0.0, 1.0)).rgb, 0.5);
  div += flux(c, texture(uTex, clamp(vUv + tx - ty, 0.0, 1.0)).rgb, 0.5);
  div += flux(c, texture(uTex, clamp(vUv - tx - ty, 0.0, 1.0)).rgb, 0.5);
  oCol = vec4(clamp(c + div * 0.16, 0.0, 1.0), c0.a);
}`;

const FS_ISOPOSTER = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uField;
uniform sampler2D uSrc;
uniform vec2 uRes;
uniform vec2 uLumaRange;
out vec4 oCol;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
             mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
}

void main() {
  vec4 src = texture(uSrc, vUv);
  float alpha = smoothstep(0.54, 0.74, src.a);
  if (alpha < 0.01) { oCol = vec4(0.0); return; }

  vec3 u = texture(uField, vUv).rgb;
  float L = dot(u, vec3(0.2126, 0.7152, 0.0722));
  float sat = max(u.r, max(u.g, u.b)) - min(u.r, min(u.g, u.b));

  float lo = uLumaRange.x, hi = max(lo + 0.18, uLumaRange.y);
  float Ln = clamp((L - lo) / (hi - lo), 0.0, 1.0);
  const float BANDS = 10.0;
  float sL = Ln * BANDS;
  float fw = max(fwidth(sL), 0.018);
  float f = fract(sL);
  float smoothBand = floor(sL) + smoothstep(0.5 - fw * 1.15, 0.5 + fw * 1.15, f);
  float Lq = mix(lo, hi, clamp(smoothBand / BANDS, 0.0, 1.0));

  vec3 banded = clamp(vec3(Lq) + (u - vec3(L)) * 1.04, 0.0, 1.0);
  float srcL = dot(src.rgb, vec3(0.2126, 0.7152, 0.0722));
  float detailGate = smoothstep(0.055, 0.22, length(src.rgb - u));
  vec3 col = mix(banded, src.rgb, detailGate * 0.42);
  col *= (1.0 - smoothstep(0.07, 0.24, L - srcL) * 0.36);

  float isoLine = 1.0 - smoothstep(fw * 0.45, fw * 1.30, abs(f - 0.5));
  float gradMag = length(vec2(dFdx(sL), dFdy(sL)));
  float isBlank = smoothstep(0.88, 0.97, L) * (1.0 - smoothstep(0.03, 0.12, sat));
  float lineMask = isoLine * smoothstep(0.022, 0.095, gradMag) * (1.0 - isBlank) * (1.0 - detailGate * 0.65);
  col = mix(col, col * vec3(0.56, 0.54, 0.60), lineMask * 0.42);

  float refScale = 1000.0 / max(max(uRes.x, uRes.y), 1.0);
  float grain = (vnoise(vUv * uRes * refScale * 0.45) - 0.5) * 0.026;
  col = clamp(col + vec3(grain, grain * 0.96, grain * 0.88), 0.0, 1.0);
  oCol = vec4(col, alpha);
}`;

const FS_LENTICULAR = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSrc;
uniform vec2 uRes;
uniform float uTilt;
out vec4 oCol;

void main() {
  vec4 raw = texture(uSrc, vUv);
  float alpha = smoothstep(0.54, 0.74, raw.a);
  if (alpha < 0.01) { oCol = vec4(0.0); return; }

  float slats = clamp(uRes.x / 16.0, 76.0, 118.0);
  float slatCoord = vUv.x * slats;
  float slatId = floor(slatCoord);
  float lensPhase = fract(slatCoord);
  float lensU = (lensPhase - 0.5) * 2.0;
  float slatCenterX = (slatId + 0.5) / slats;

  vec3 cCenter = texture(uSrc, vec2(slatCenterX, vUv.y)).rgb;
  float lumaC = dot(cCenter, vec3(0.2126, 0.7152, 0.0722));
  float satC = max(cCenter.r, max(cCenter.g, cCenter.b)) - min(cCenter.r, min(cCenter.g, cCenter.b));
  float depth = clamp(lumaC * 0.65 + satC * 0.35, 0.0, 1.0);

  float refractX = uTilt * (depth - 0.45) * 0.013 + lensU * (0.34 / slats);
  float baseX = clamp(vUv.x * 0.55 + (slatCenterX + refractX) * 0.45, 0.0, 1.0);
  float dx = 0.18 / slats;
  vec3 col = texture(uSrc, vec2(baseX, vUv.y)).rgb * 0.50
           + texture(uSrc, vec2(clamp(baseX - dx, 0.0, 1.0), vUv.y)).rgb * 0.25
           + texture(uSrc, vec2(clamp(baseX + dx, 0.0, 1.0), vUv.y)).rgb * 0.25;
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));

  float halfBar = mix(0.37, 0.485, pow(luma, 0.65));
  float fw = max(fwidth(slatCoord) * 0.85, 0.015);
  float barMask = 1.0 - smoothstep(halfBar - fw, halfBar + fw, abs(lensPhase - 0.5));

  float nx = lensU * 0.76;
  float nz = sqrt(max(0.06, 1.0 - nx * nx));
  vec3 N = normalize(vec3(nx, 0.0, nz));
  vec3 L = normalize(vec3(uTilt * 0.95 + 0.25, 0.22, 0.90));
  vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));
  float diff = clamp(dot(N, L), 0.0, 1.0);
  float spec = pow(clamp(dot(N, H), 0.0, 1.0), 30.0);

  vec3 grooveCol = col * vec3(0.62, 0.63, 0.67);
  vec3 barCol = col * (0.91 + 0.16 * diff) + vec3(0.97, 0.98, 1.0) * (spec * 0.18);
  vec3 finalRgb = mix(grooveCol, barCol, barMask);

  float seam = 1.0 - smoothstep(0.0, fw * 1.35, min(lensPhase, 1.0 - lensPhase));
  oCol = vec4(clamp(finalRgb * (1.0 - seam * 0.16), 0.0, 1.0), alpha);
}`;

const VS_BSP = `#version 300 es
layout(location = 0) in vec2 aPos;
layout(location = 1) in vec3 aCol;
uniform vec2 uRes;
out vec3 vCol;
void main() {
  vec2 ndc = (aPos / uRes) * 2.0 - 1.0;
  gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);
  vCol = aCol;
}`;

const FS_BSP = `#version 300 es
precision mediump float;
in vec3 vCol;
out vec4 oCol;
void main() { oCol = vec4(vCol, 1.0); }`;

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
const mkFbo = (gl, w, h, fmt, type) => {
  const tex = gl.createTexture(), fbo = gl.createFramebuffer();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, fmt, w, h, 0, gl.RGBA, type, null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { tex, fbo, w, h };
};

/** 單次 64×64 256-bin 直方圖探針：同步計算透明去背旗標與 2%~98% 真實明度區間（O(K) 零排序） */
export function probeImage(img, mime = '') {
  const r = Math.min(1, 64 / Math.max(img.width, img.height));
  const w = Math.max(8, Math.round(img.width * r)), h = Math.max(8, Math.round(img.height * r));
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
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = canvas.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: false, preserveDrawingBuffer: true });
    if (!this.gl) throw new Error('WebGL2 unavailable');
    const gl = this.gl;
    this.hasFloat = Boolean(gl.getExtension('EXT_color_buffer_float'));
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

    // 模式 B 單次 Draw Call VAO/VBO
    this.bspVao = gl.createVertexArray();
    this.bspTriVbo = gl.createBuffer();
    this.bspLineVbo = gl.createBuffer();
    this.bspTriVerts = 0;
    this.bspLineVerts = 0;

    this.t = null; this.w = 0; this.h = 0;
    this.lumaRange = [0.04, 0.96];
    this.hasImage = false;
    this.fieldReady = false;
    this.tilt = 0.22;
  }

  _ensureFbo(w, h) {
    if (this.t && this.w === w && this.h === h) return;
    const gl = this.gl;
    if (this.t) {
      gl.deleteTexture(this.t.a.tex); gl.deleteFramebuffer(this.t.a.fbo);
      gl.deleteTexture(this.t.b.tex); gl.deleteFramebuffer(this.t.b.fbo);
    }
    const hw = Math.max(96, (w + 1) >> 1), hh = Math.max(96, (h + 1) >> 1);
    const fmt = this.hasFloat ? gl.RGBA16F : gl.RGBA8, type = this.hasFloat ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    this.t = { a: mkFbo(gl, hw, hh, fmt, type), b: mkFbo(gl, hw, hh, fmt, type) };
    this.w = w; this.h = h;
  }

  /** 載入新圖時僅上傳 1 次 srcTex，A / C 共用同一份 VRAM 紋理 */
  uploadSource(img, w, h, lumaRange) {
    const gl = this.gl;
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    this._ensureFbo(w, h);
    this.lumaRange = lumaRange;
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    this.hasImage = true;
    this.fieldReady = false;
    this.bspTriVerts = 0;
    this.bspLineVerts = 0;
  }

  renderModeA() {
    if (!this.hasImage) return { totalMs: 0 };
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

      // 4-Pass À-Trous 保邊熱擴散（step = 1, 2, 4, 2 -> 3× 少取樣、同等平滑半徑）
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
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bspTriVbo);
    gl.bufferData(gl.ARRAY_BUFFER, triData, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bspLineVbo);
    gl.bufferData(gl.ARRAY_BUFFER, lineData, gl.STATIC_DRAW);
    this.bspTriVerts = triCount * 3;
    this.bspLineVerts = edgeCount * 2;
  }

  renderModeB() {
    if (!this.bspTriVerts) return { totalMs: 0 };
    const t0 = performance.now(), gl = this.gl;
    const { bsp } = this.p;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.w, this.h);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(bsp.p);
    gl.uniform2f(bsp.u.uRes, this.w, this.h);
    gl.bindVertexArray(this.bspVao);

    const drawBuf = (vbo, mode, count) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 20, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 20, 8);
      gl.drawArrays(mode, 0, count);
    };
    drawBuf(this.bspTriVbo, gl.TRIANGLES, this.bspTriVerts);
    drawBuf(this.bspLineVbo, gl.LINES, this.bspLineVerts);
    return { totalMs: performance.now() - t0 };
  }

  renderModeC(tilt = this.tilt) {
    if (!this.hasImage) return { totalMs: 0 };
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
}
