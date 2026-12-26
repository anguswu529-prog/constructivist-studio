/**
 * 各向異性熱擴散等勢版畫（Anisotropic Heat-Diffusion Iso-Poster）WebGL2 原創引擎
 * 核心數學：
 * 1. H2(1/2) Alpha 淨化與版畫色彩校準 -> 消除透明 PNG 黑齒與灰霧
 * 2. Perona-Malik 各向異性熱擴散 PDE（∂u/∂t = ∇·(g(|∇u|²)∇u) × 14 輪）：
 *    在平坦區域將色彩擴散為 C^∞ 無窮光滑的連續勢能場，於真實物體輪廓處自動阻斷擴散鎖定銳邊
 * 3. Full 全解析 fwidth 反鋸齒等勢面套色重建（9 層絲網版畫色帶＋自適應細緻等高線＋微紙紋）
 *    不挑題材（風景／建築／靜物／人像／動漫通用），零噪點、零浮雕塑膠感、零波紋污染
 */

const VS = `#version 300 es
out vec2 vUv;
void main() {
  const vec2 p[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
  vUv = p[gl_VertexID] * 0.5 + 0.5;
  gl_Position = vec4(p[gl_VertexID], 0.0, 1.0);
}`;

// Pass 1: Alpha 外擴去污＋清透版畫色彩基調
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
  vec3 vivid = mix(vec3(luma), clamp(rgb, 0.0, 1.0), 1.16);
  oCol = vec4(clamp(vivid, 0.0, 1.0), smoothstep(0.56, 0.74, a));
}`;

// Pass 2: Perona-Malik 各向異性熱擴散 PDE（8 鄰域顯式通量散度，保邊平滑零尖刺）
const FS_DIFFUSE = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uTexel;
uniform float uKappa2;
out vec4 oCol;

vec3 flux(vec3 c, vec3 n, float w) {
  vec3 d = n - c;
  float g = 1.0 / (1.0 + dot(d, d) / uKappa2);
  return d * (g * w);
}

void main() {
  vec4 c0 = texture(uTex, vUv);
  vec3 c = c0.rgb;
  vec2 tx = vec2(uTexel.x, 0.0), ty = vec2(0.0, uTexel.y);

  vec3 div = vec3(0.0);
  div += flux(c, texture(uTex, clamp(vUv + tx, 0.0, 1.0)).rgb, 1.0);
  div += flux(c, texture(uTex, clamp(vUv - tx, 0.0, 1.0)).rgb, 1.0);
  div += flux(c, texture(uTex, clamp(vUv + ty, 0.0, 1.0)).rgb, 1.0);
  div += flux(c, texture(uTex, clamp(vUv - ty, 0.0, 1.0)).rgb, 1.0);
  div += flux(c, texture(uTex, clamp(vUv + tx + ty, 0.0, 1.0)).rgb, 0.5);
  div += flux(c, texture(uTex, clamp(vUv - tx + ty, 0.0, 1.0)).rgb, 0.5);
  div += flux(c, texture(uTex, clamp(vUv + tx - ty, 0.0, 1.0)).rgb, 0.5);
  div += flux(c, texture(uTex, clamp(vUv - tx - ty, 0.0, 1.0)).rgb, 0.5);

  // dt = 0.14 嚴格滿足 8 鄰域顯式熱擴散 CFL 穩定條件
  oCol = vec4(clamp(c + div * 0.14, 0.0, 1.0), c0.a);
}`;

// Pass 3: Full 全解析度絲網等勢版畫重建（fwidth 向量級反鋸齒色帶＋同色系細等高線＋溫潤版畫紙質）
const FS_ISOPOSTER = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uField;
uniform sampler2D uSrc;
uniform vec2 uRes;
uniform vec2 uTexel;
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

  // 讀取熱擴散後的無窮光滑色彩勢能場 u(x,y)
  vec3 u = texture(uField, vUv).rgb;
  float L = dot(u, vec3(0.2126, 0.7152, 0.0722));
  float sat = max(u.r, max(u.g, u.b)) - min(u.r, min(u.g, u.b));

  // 1. fwidth 向量級反鋸齒等勢面分層（9 層絲網版畫明度色帶，邊界銳利滑順零鋸齒）
  const float BANDS = 9.0;
  float sL = L * BANDS;
  float fw = max(fwidth(sL), 0.02);
  float f = fract(sL);
  float smoothBand = floor(sL) + smoothstep(0.5 - fw * 1.15, 0.5 + fw * 1.15, f);
  float Lq = clamp(smoothBand / BANDS, 0.0, 1.0);

  // 同步對色彩做溫和階躍純化，保持原色和諧不偏色、暗部轉為深邃套色油墨
  vec3 chroma = u - vec3(L);
  vec3 inkDark = vec3(0.09, 0.10, 0.14);
  vec3 paperLight = vec3(0.985, 0.972, 0.945);
  vec3 banded = clamp(mix(inkDark, paperLight, Lq) + chroma * (0.95 + 0.18 * (1.0 - abs(Lq - 0.5) * 1.6)), 0.0, 1.0);

  // 2. 精細同色系等高線（於等勢面交界 f ≈ 0.5 畫出 1px 優雅版畫刻線；極亮純白背景自動隱藏保持潔淨）
  float distToIso = abs(f - 0.5);
  float isoLine = 1.0 - smoothstep(fw * 0.45, fw * 1.35, distToIso);
  // 抑制平坦純白背景與極低梯度雜訊處的等高線
  float gradMag = length(vec2(dFdx(sL), dFdy(sL)));
  float lineMask = isoLine * smoothstep(0.015, 0.08, gradMag) * (1.0 - smoothstep(0.88, 0.97, L) * (1.0 - smoothstep(0.03, 0.12, sat)));

  // 3. 保留細微高對比主結構線（讓建築線、文字、眼睛維持銳利清晰不糊化）
  float srcL = dot(src.rgb, vec3(0.2126, 0.7152, 0.0722));
  float crispInk = smoothstep(0.09, 0.28, L - srcL) * 0.42;

  // 同色系深墨套色線（比純黑更高級和諧）
  vec3 contourInk = banded * vec3(0.52, 0.50, 0.56);
  vec3 col = mix(banded, contourInk, lineMask * 0.48);
  col = mix(col, inkDark, crispInk);

  // 4. 極細版畫紙質顆粒（僅 3% 溫潤棉紙感，絕不顯髒）
  float refScale = 1000.0 / max(max(uRes.x, uRes.y), 1.0);
  float grain = (vnoise(vUv * uRes * refScale * 0.45) - 0.5) * 0.032;
  col = clamp(col + vec3(grain, grain * 0.95, grain * 0.85), 0.0, 1.0);

  oCol = vec4(col, alpha);
}`;

const mkShader = (gl, type, src) => {
  const s = gl.createShader(type);
  gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
};
const mkProg = (gl, fs) => {
  const p = gl.createProgram(), v = mkShader(gl, gl.VERTEX_SHADER, VS), f = mkShader(gl, gl.FRAGMENT_SHADER, fs);
  gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p);
  gl.deleteShader(v); gl.deleteShader(f);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  return p;
};
const mkFbo = (gl, w, h, fmt = gl.RGBA8, type = gl.UNSIGNED_BYTE) => {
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

export class HeatIsoPosterGPU {
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = canvas.getContext('webgl2', { alpha: true, antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: true });
    if (!this.gl) throw new Error('WebGL2 unavailable');
    const gl = this.gl;
    this.hasFloat = Boolean(gl.getExtension('EXT_color_buffer_float'));
    this.vao = gl.createVertexArray();
    this.srcTex = gl.createTexture();
    this.p = { prep: mkProg(gl, FS_PREP), diffuse: mkProg(gl, FS_DIFFUSE), poster: mkProg(gl, FS_ISOPOSTER) };
    this.t = null; this.w = 0; this.h = 0;
  }

  _ensure(w, h) {
    if (this.t && this.w === w && this.h === h) return;
    const gl = this.gl;
    if (this.t) for (const x of Object.values(this.t)) { gl.deleteTexture(x.tex); gl.deleteFramebuffer(x.fbo); }
    const hw = Math.max(96, (w + 1) >> 1), hh = Math.max(96, (h + 1) >> 1);
    const fmt = this.hasFloat ? gl.RGBA16F : gl.RGBA8, type = this.hasFloat ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    this.t = { a: mkFbo(gl, hw, hh, fmt, type), b: mkFbo(gl, hw, hh, fmt, type) };
    this.w = w; this.h = h;
  }

  _pass(prog, dst, texList, uniforms) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst ? dst.fbo : null);
    gl.viewport(0, 0, dst ? dst.w : this.w, dst ? dst.h : this.h);
    gl.useProgram(prog);
    texList.forEach(([name, tex], i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(gl.getUniformLocation(prog, name), i);
    });
    for (const [k, v] of Object.entries(uniforms || {})) {
      const loc = gl.getUniformLocation(prog, k);
      if (typeof v === 'number') gl.uniform1f(loc, v);
      else gl.uniform2f(loc, v[0], v[1]);
    }
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  render(img, w, h) {
    const t0 = performance.now(), gl = this.gl;
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    this._ensure(w, h);
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);

    const { a, b } = this.t;
    const hTx = [1 / a.w, 1 / a.h];

    // 1) Alpha 淨化預處理 -> a
    this._pass(this.p.prep, a, [['uSrc', this.srcTex]], { uTexel: [1 / w, 1 / h] });
    // 2) 14 輪各向異性熱擴散 PDE（由細到粗平滑勢能場，鎖定所有主結構邊界）
    for (let i = 0; i < 7; i++) {
      const k2 = i < 3 ? 0.022 : 0.045;
      this._pass(this.p.diffuse, b, [['uTex', a.tex]], { uTexel: hTx, uKappa2: k2 });
      this._pass(this.p.diffuse, a, [['uTex', b.tex]], { uTexel: hTx, uKappa2: k2 });
    }
    // 3) 全解析度 fwidth 反鋸齒等勢套色版畫輸出
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    this._pass(this.p.poster, null, [['uField', a.tex], ['uSrc', this.srcTex]], { uRes: [w, h], uTexel: [1 / w, 1 / h] });

    return { totalMs: performance.now() - t0, width: w, height: h };
  }
}
