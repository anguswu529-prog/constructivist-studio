/**
 * 流場水彩 × 24K 金繕描金 WebGL2 多尺度 O(r) 極速引擎（零依賴、5 張 Ping-Pong FBO ~14 MB VRAM）
 * 管線：H2(1/2) Alpha 淨化 -> Q4(1/4) 結構張量＋雙線性模糊 -> H2 O(r) 可分離法線/切線水彩筆觸
 *      -> Q4 水痕基線 -> H2 平滑層 FDoG＋切線 LIC 金線 -> Full 全解析和紙肌理與 24K 鍛金合成
 */

const VS = `#version 300 es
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
  vec3 lifted = mix(vec3(0.09, 0.11, 0.17), vec3(1.0), pow(clamp(rgb, 0.0, 1.0), vec3(0.88)));
  oCol = vec4(clamp(mix(vec3(luma), lifted, 1.24), 0.0, 1.0), smoothstep(0.56, 0.74, a));
}`;

const FS_TENSOR = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uTexel;
out vec4 oCol;
vec3 smp(float x, float y) { return texture(uTex, clamp(vUv + vec2(x, y) * uTexel, 0.0, 1.0)).rgb; }
void main() {
  vec3 gx = (3.0 * smp(1.0, -1.0) + 10.0 * smp(1.0, 0.0) + 3.0 * smp(1.0, 1.0)
           - 3.0 * smp(-1.0, -1.0) - 10.0 * smp(-1.0, 0.0) - 3.0 * smp(-1.0, 1.0)) * 0.0625;
  vec3 gy = (3.0 * smp(-1.0, 1.0) + 10.0 * smp(0.0, 1.0) + 3.0 * smp(1.0, 1.0)
           - 3.0 * smp(-1.0, -1.0) - 10.0 * smp(0.0, -1.0) - 3.0 * smp(1.0, -1.0)) * 0.0625;
  oCol = vec4(dot(gx, gx), dot(gx, gy), dot(gy, gy), 1.0);
}`;

// 硬體雙線性 5-tap 等價 9-tap 高斯模糊
const FS_BLUR = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uDir;
out vec4 oCol;
void main() {
  vec4 c = texture(uTex, vUv) * 0.227027;
  c += (texture(uTex, clamp(vUv + uDir * 1.3846, 0.0, 1.0)) + texture(uTex, clamp(vUv - uDir * 1.3846, 0.0, 1.0))) * 0.316216;
  c += (texture(uTex, clamp(vUv + uDir * 3.2308, 0.0, 1.0)) + texture(uTex, clamp(vUv - uDir * 3.2308, 0.0, 1.0))) * 0.070270;
  oCol = c;
}`;

// O(r) 可分離各向異性流場水彩筆觸（uMode=0 沿法線保邊平滑，uMode=1 沿切線拉出流場刷痕）
const FS_FLOW_WASH = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform sampler2D uTensor;
uniform vec2 uTexel;
uniform float uStep;
uniform int uMode;
out vec4 oCol;
void main() {
  vec4 c0 = texture(uTex, vUv);
  vec4 t = texture(uTensor, vUv);
  float diff = t.x - t.z;
  float disc = sqrt(max(0.0, diff * diff + 4.0 * t.y * t.y));
  float aniso = (t.x + t.z > 1e-6) ? clamp(disc / (t.x + t.z), 0.0, 1.0) : 0.0;
  float phi = 0.5 * atan(2.0 * t.y, diff);
  vec2 dir = (uMode == 0 ? vec2(cos(phi), sin(phi)) : vec2(-sin(phi), cos(phi))) * uTexel * uStep;
  float stretch = (uMode == 0) ? (1.0 - 0.35 * aniso) : (0.95 + 0.85 * aniso);
  float invSigR = (uMode == 0) ? 28.0 : 14.0;
  vec3 sum = c0.rgb;
  float wSum = 1.0;
  for (int k = 1; k <= 4; k++) {
    float fk = float(k) * stretch;
    float ws = exp(-0.5 * float(k * k) / 6.0);
    for (int sgn = -1; sgn <= 1; sgn += 2) {
      vec3 sc = texture(uTex, clamp(vUv + dir * (fk * float(sgn)), 0.0, 1.0)).rgb;
      vec3 dc = sc - c0.rgb;
      float w = ws * exp(-dot(dc, dc) * invSigR);
      sum += sc * w;
      wSum += w;
    }
  }
  oCol = vec4(sum / wSum, c0.a);
}`;

// H2 平滑層法線 FDoG 抽取乾淨金繕脊線（零原圖噪點）
const FS_GOLD_RAW = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uWash;
uniform sampler2D uTensor;
uniform vec2 uTexel;
uniform float uStep;
out vec4 oCol;
float skinMask(vec3 rgb) {
  float hi = max(rgb.r, max(rgb.g, rgb.b)), lo = min(rgb.r, min(rgb.g, rgb.b));
  return smoothstep(0.60, 0.78, rgb.r) * smoothstep(0.46, 0.65, rgb.g)
       * smoothstep(0.02, 0.08, rgb.r - rgb.b) * (1.0 - smoothstep(0.24, 0.42, hi - lo));
}
void main() {
  vec4 w0 = texture(uWash, vUv);
  vec4 t = texture(uTensor, vUv);
  float td = t.x - t.z;
  float disc = sqrt(max(0.0, td * td + 4.0 * t.y * t.y));
  float aniso = (t.x + t.z > 1e-6) ? clamp(disc / (t.x + t.z), 0.0, 1.0) : 0.0;
  float phi = 0.5 * atan(2.0 * t.y, td);
  vec2 nDir = vec2(cos(phi), sin(phi)) * uTexel * (1.25 * uStep);

  float gS = 0.0, gL = 0.0, wS = 0.0, wL = 0.0;
  for (int k = -3; k <= 3; k++) {
    float fk = float(k);
    float sl = dot(texture(uWash, clamp(vUv + nDir * fk, 0.0, 1.0)).rgb, vec3(0.2126, 0.7152, 0.0722));
    float ws = exp(-0.5 * fk * fk / 1.1), wl = exp(-0.5 * fk * fk / 4.2);
    gS += sl * ws; wS += ws; gL += sl * wl; wL += wl;
  }
  float dog = max(0.0, gL / wL - gS / wS);
  vec3 cP = texture(uWash, clamp(vUv + nDir * 1.4, 0.0, 1.0)).rgb;
  vec3 cM = texture(uWash, clamp(vUv - nDir * 1.4, 0.0, 1.0)).rgb;
  float jump = smoothstep(0.15, 0.44, length(cP - cM));
  float skin = skinMask(w0.rgb);
  float ridge = max(dog * 3.5, jump * 0.50) * smoothstep(0.26, 0.70, aniso) * (1.0 - skin * 0.85);
  float goldRaw = smoothstep(0.11, 0.29, ridge) * w0.a;

  float aP = texture(uWash, clamp(vUv + nDir * 1.2, 0.0, 1.0)).a;
  float aM = texture(uWash, clamp(vUv - nDir * 1.2, 0.0, 1.0)).a;
  float sil = smoothstep(0.20, 0.74, abs(aP - aM)) * w0.a * (1.0 - skin * 0.45) * 0.90;
  oCol = vec4(clamp(max(goldRaw, sil), 0.0, 1.0), cos(phi) * 0.5 + 0.5, sin(phi) * 0.5 + 0.5, skin);
}`;

// H2 切線流場 LIC 串接成書法級連續金線
const FS_GOLD_FLOW = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uGold;
uniform vec2 uTexel;
uniform float uStep;
out vec4 oCol;
void main() {
  vec4 c0 = texture(uGold, vUv);
  vec2 nDir = normalize((c0.gb * 2.0 - 1.0) + vec2(1e-5));
  vec2 tDir = vec2(-nDir.y, nDir.x) * uTexel * (1.45 * uStep);
  float acc = 0.0, wSum = 0.0;
  for (int k = -4; k <= 4; k++) {
    float fk = float(k);
    vec4 s = texture(uGold, clamp(vUv + tDir * fk, 0.0, 1.0));
    float align = abs(dot(nDir, normalize((s.gb * 2.0 - 1.0) + vec2(1e-5))));
    float wk = exp(-0.5 * fk * fk / 5.2) * smoothstep(0.45, 0.85, align);
    acc += s.r * wk; wSum += wk;
  }
  oCol = vec4(smoothstep(0.23, 0.47, acc / max(wSum, 1e-5)), c0.g, c0.b, c0.a);
}`;

// Full 全解析度合成：300gsm 冷壓和紙肌理＋濃彩水痕＋生漆凹緣 24K 鍛金即時打光＋全解析透明輪廓
const FS_COMPOSITE = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uWash;
uniform sampler2D uWashBlur;
uniform sampler2D uGold;
uniform sampler2D uSrc;
uniform vec2 uLightPos;
uniform vec2 uRes;
uniform vec2 uTexel;
uniform float uStep;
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
float washi(vec2 p) {
  return vnoise(p * 0.13) * 0.46 + vnoise(p * 0.38) * 0.26
       + vnoise(vec2(p.x * 0.08 + p.y * 0.03, p.y * 0.44)) * 0.16
       + vnoise(vec2(p.x * 0.42, p.y * 0.09 - p.x * 0.04)) * 0.12;
}
void main() {
  float alpha = smoothstep(0.56, 0.74, texture(uSrc, vUv).a);
  if (alpha < 0.01) { oCol = vec4(0.0); return; }

  float refScale = 860.0 / max(max(uRes.x, uRes.y), 1.0);
  vec2 px = vUv * uRes * refScale;
  float paper = washi(px);
  vec2 pGrad = vec2(washi(px + vec2(2.0, 0.0)) - paper, washi(px + vec2(0.0, 2.0)) - paper);
  vec2 wetUv = clamp(vUv + pGrad * uTexel * (3.0 * uStep), 0.0, 1.0);

  vec3 wash = texture(uWash, wetUv).rgb;
  vec3 blur = texture(uWashBlur, wetUv).rgb;
  vec4 g = texture(uGold, wetUv);
  float skin = g.a;

  // 邊緣濃彩水痕沉澱（Coffee-Ring Backrun）＋ 300gsm 冷壓和紙顆粒
  float edgePool = clamp(length(wash - blur) * 4.2, 0.0, 1.0);
  vec3 pig = mix(wash, pow(clamp(wash, 0.0, 1.0), vec3(1.38)) * 0.82, edgePool * (0.70 - skin * 0.35));
  float luma = dot(pig, vec3(0.2126, 0.7152, 0.0722));
  float gran = (paper - 0.5) * 0.21 * (1.0 - skin * 0.62) * (0.42 + 0.85 * (1.0 - luma));
  vec3 wc = clamp(pig - vec3(gran, gran * 0.94, gran * 0.80), 0.0, 1.0);
  wc = mix(wc, wc * vec3(0.985, 0.968, 0.925), 0.42 + 0.35 * smoothstep(0.65, 0.98, luma));

  // 生漆凹緣 ＋ 24K 鍛打金箔即時高光
  float gm = g.r;
  vec2 n2 = normalize((g.gb * 2.0 - 1.0) + vec2(1e-5));
  float foil = vnoise(vUv * min(uRes.x, uRes.y) * 0.18) * 0.45 + paper * 0.55;
  vec3 N = normalize(vec3(n2.x * 0.62 + (foil - 0.5) * 0.24, n2.y * 0.62 + (paper - 0.5) * 0.24, 0.82));
  vec3 L = normalize(vec3((uLightPos.x - vUv.x) * 1.85, (uLightPos.y - vUv.y) * 1.85, 0.85));
  vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));
  float ndl = clamp(dot(N, L), 0.0, 1.0), ndh = clamp(dot(N, H), 0.0, 1.0);
  vec3 gold = mix(vec3(0.34, 0.20, 0.04), vec3(0.86, 0.65, 0.19), 0.28 + 0.72 * pow(ndl, 0.85));
  gold = mix(gold, vec3(1.00, 0.94, 0.72), clamp(pow(ndh, 9.0) * 0.24 + pow(ndh, 46.0) * 0.92, 0.0, 1.0));

  float urushiRim = smoothstep(0.05, 0.28, gm) * (1.0 - smoothstep(0.32, 0.68, gm));
  vec3 base = mix(wc, wc * vec3(0.46, 0.36, 0.24), urushiRim * 0.58);
  oCol = vec4(mix(base, gold, smoothstep(0.18, 0.62, gm) * 0.94), alpha);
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

export class WatercolorKintsugiGPU {
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = canvas.getContext('webgl2', { alpha: true, antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: true });
    if (!this.gl) throw new Error('WebGL2 unavailable');
    const gl = this.gl;
    this.hasFloat = Boolean(gl.getExtension('EXT_color_buffer_float'));
    this.vao = gl.createVertexArray();
    this.srcTex = gl.createTexture();
    this.p = {
      prep: mkProg(gl, FS_PREP), tensor: mkProg(gl, FS_TENSOR), blur: mkProg(gl, FS_BLUR),
      wash: mkProg(gl, FS_FLOW_WASH), goldRaw: mkProg(gl, FS_GOLD_RAW), goldFlow: mkProg(gl, FS_GOLD_FLOW), comp: mkProg(gl, FS_COMPOSITE),
    };
    this.t = null; this.w = 0; this.h = 0; this.light = [0.32, 0.72]; this.hasBaked = false;
  }

  _ensure(w, h) {
    if (this.t && this.w === w && this.h === h) return;
    const gl = this.gl;
    if (this.t) for (const x of Object.values(this.t)) { gl.deleteTexture(x.tex); gl.deleteFramebuffer(x.fbo); }
    const hw = Math.max(64, (w + 1) >> 1), hh = Math.max(64, (h + 1) >> 1);
    const qw = Math.max(32, (hw + 1) >> 1), qh = Math.max(32, (hh + 1) >> 1);
    const fFmt = this.hasFloat ? gl.RGBA16F : gl.RGBA8, fType = this.hasFloat ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    this.t = {
      qA: mkFbo(gl, qw, qh, fFmt, fType), qB: mkFbo(gl, qw, qh, fFmt, fType), qBlur: mkFbo(gl, qw, qh),
      hA: mkFbo(gl, hw, hh), hB: mkFbo(gl, hw, hh), hGold: mkFbo(gl, hw, hh),
    };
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
      else if (v.i !== undefined) gl.uniform1i(loc, v.i);
      else gl.uniform2f(loc, v[0], v[1]);
    }
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  bake(img, w, h) {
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

    const { qA, qB, qBlur, hA, hB, hGold } = this.t;
    const hTx = [1 / hA.w, 1 / hA.h], qTx = [1 / qA.w, 1 / qA.h];
    const hStep = Math.max(0.85, Math.min(hA.w, hA.h) / 480);

    // 1) H2 Alpha 淨化預處理 -> hA
    this._pass(this.p.prep, hA, [['uSrc', this.srcTex]], { uTexel: [1 / w, 1 / h] });
    // 2) Q4 結構張量＋雙線性 5-tap 模糊 -> qA
    this._pass(this.p.tensor, qA, [['uTex', hA.tex]], { uTexel: qTx });
    this._pass(this.p.blur, qB, [['uTex', qA.tex]], { uDir: [qTx[0], 0] });
    this._pass(this.p.blur, qA, [['uTex', qB.tex]], { uDir: [0, qTx[1]] });
    // 3) H2 O(r) 可分離法線/切線流場水彩筆觸（2 輪 ping-pong -> hA）
    for (const [m, st, src, dst] of [
      [0, hStep, hA, hB], [1, hStep * 1.35, hB, hA],
      [0, hStep * 0.85, hA, hB], [1, hStep * 1.15, hB, hA],
    ]) this._pass(this.p.wash, dst, [['uTex', src.tex], ['uTensor', qA.tex]], { uTexel: hTx, uStep: st, uMode: { i: m } });
    // 4) Q4 水痕低頻模糊 -> qBlur
    this._pass(this.p.blur, qB, [['uTex', hA.tex]], { uDir: [qTx[0] * 1.5, 0] });
    this._pass(this.p.blur, qBlur, [['uTex', qB.tex]], { uDir: [0, qTx[1] * 1.5] });
    // 5) H2 平滑層 FDoG＋切線 LIC 連貫描金 -> hGold
    this._pass(this.p.goldRaw, hB, [['uWash', hA.tex], ['uTensor', qA.tex]], { uTexel: hTx, uStep: hStep });
    this._pass(this.p.goldFlow, hGold, [['uGold', hB.tex]], { uTexel: hTx, uStep: hStep });

    this.hasBaked = true;
    this.renderComposite(this.light[0], this.light[1]);
    return { totalMs: performance.now() - t0, width: w, height: h };
  }

  renderComposite(lx = 0.32, ly = 0.72) {
    if (!this.hasBaked || !this.t) return;
    this.light = [lx, ly];
    const gl = this.gl, { hA, qBlur, hGold } = this.t;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    this._pass(this.p.comp, null, [
      ['uWash', hA.tex], ['uWashBlur', qBlur.tex], ['uGold', hGold.tex], ['uSrc', this.srcTex],
    ], { uLightPos: [lx, ly], uRes: [this.w, this.h], uTexel: [1 / this.w, 1 / this.h], uStep: Math.max(1, Math.min(this.w, this.h) / 560) });
  }
}
