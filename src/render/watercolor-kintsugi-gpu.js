/**
 * 純演算法流場透明水彩 WebGL2 多尺度 O(r) 引擎（零依賴、5 張 Ping-Pong FBO ~12.7 MB VRAM）
 * 管線：H2(1/2) Alpha 淨化＋透亮水彩預校色 -> Q4(1/4) 結構張量＋雙線性模糊
 *      -> H2 O(r) 可分離法線/切線流場水彩筆觸 -> Q4 水痕低頻基線
 *      -> Full 全解析 300gsm 冷壓棉紙肌理、礦物顏料沉澱、濕畫法微暈染與濃彩水痕邊緣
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
  // 透明水彩顏料光學預校色：將死黑暗部提亮為透亮群青／普魯士藍基調，保留明亮水彩通透度
  float luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
  vec3 lifted = mix(vec3(0.08, 0.10, 0.17), vec3(1.0), pow(clamp(rgb, 0.0, 1.0), vec3(0.86)));
  vec3 vivid = mix(vec3(luma), lifted, 1.22);
  oCol = vec4(clamp(vivid, 0.0, 1.0), smoothstep(0.56, 0.74, a));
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

// O(r) 可分離各向異性流場水彩筆觸（uMode=0 法線保邊柔平，uMode=1 切線揮灑水彩筆痕）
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
  float stretch = (uMode == 0) ? (1.0 - 0.38 * aniso) : (0.88 + 0.78 * aniso);
  float invSigR = (uMode == 0) ? 58.0 : 32.0;
  vec3 sum = c0.rgb;
  float wSum = 1.0;
  for (int k = 1; k <= 4; k++) {
    float fk = float(k) * stretch;
    float ws = exp(-0.5 * float(k * k) / 6.5);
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

// Full 全解析度純透明水彩成膜：濕畫法滲紙微弧＋毛細管濃彩水痕＋300gsm 冷壓棉紙肌理＋透明疊染
const FS_WATERCOLOR = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uWash;
uniform sampler2D uWashBlur;
uniform sampler2D uSrc;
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
float cottonPaper(vec2 p) {
  // 300gsm 冷壓水彩紙多頻凹凸＋雙向細微棉纖維
  return vnoise(p * 0.11) * 0.44 + vnoise(p * 0.34) * 0.28
       + vnoise(vec2(p.x * 0.08 + p.y * 0.03, p.y * 0.42)) * 0.16
       + vnoise(vec2(p.x * 0.40, p.y * 0.09 - p.x * 0.04)) * 0.12;
}
float skinMask(vec3 rgb) {
  float hi = max(rgb.r, max(rgb.g, rgb.b)), lo = min(rgb.r, min(rgb.g, rgb.b));
  return smoothstep(0.60, 0.78, rgb.r) * smoothstep(0.46, 0.65, rgb.g)
       * smoothstep(0.02, 0.08, rgb.r - rgb.b) * (1.0 - smoothstep(0.24, 0.42, hi - lo));
}

void main() {
  vec4 srcFull = texture(uSrc, vUv);
  float alpha = smoothstep(0.56, 0.74, srcFull.a);
  if (alpha < 0.01) { oCol = vec4(0.0); return; }

  // 1. 濕畫法毛細滲紙微偏移（高對比細節區自動收斂偏移，保護眼睛、手指與飾品銳利度）
  float refScale = 860.0 / max(max(uRes.x, uRes.y), 1.0);
  vec2 px = vUv * uRes * refScale;
  float paper = cottonPaper(px);
  vec2 pGrad = vec2(cottonPaper(px + vec2(2.0, 0.0)) - paper, cottonPaper(px + vec2(0.0, 2.0)) - paper);
  vec3 wash0 = texture(uWash, vUv).rgb;
  float detailAmt = clamp(length(srcFull.rgb - wash0) * 3.5, 0.0, 1.0);
  vec2 wetUv = clamp(vUv + pGrad * uTexel * (2.2 * uStep * (1.0 - detailAmt * 0.75)), 0.0, 1.0);

  vec3 wash = texture(uWash, wetUv).rgb;
  vec3 blur = texture(uWashBlur, wetUv).rgb;
  float skin = skinMask(wash);

  // 2. 水彩細筆提神（從全解析原圖抽取高頻細節結構疊回水彩底，保留眼睛、髮絲、皇冠與衣褶清晰度）
  float srcL = dot(srcFull.rgb, vec3(0.2126, 0.7152, 0.0722));
  float washL = dot(wash, vec3(0.2126, 0.7152, 0.0722));
  float fineDark = clamp((washL - srcL) * 1.45, 0.0, 0.45);
  vec3 detailed = mix(wash, srcFull.rgb, detailAmt * 0.38);
  detailed *= (1.0 - fineDark * 0.42);

  // 3. 水彩顏料邊緣沉澱（Coffee-Ring Backrun）：色塊交界形成自然濃彩水痕
  float edgeDiff = length(wash - blur);
  float edgePool = smoothstep(0.035, 0.28, edgeDiff);
  vec3 richEdge = pow(clamp(detailed, 0.0, 1.0), vec3(1.36)) * 0.86;
  vec3 pigment = mix(detailed, richEdge, edgePool * (0.64 - skin * 0.38));

  // 4. 冷壓棉紙凹凸與礦物顏料沉澱（Granulation：中深色處在紙凹槽自然積色，臉部與細部維持清透）
  float luma = dot(pigment, vec3(0.2126, 0.7152, 0.0722));
  float gran = (paper - 0.5) * 0.20 * (1.0 - skin * 0.65) * (1.0 - detailAmt * 0.45) * (0.38 + 0.85 * (1.0 - luma));
  vec3 wc = clamp(pigment - vec3(gran, gran * 0.94, gran * 0.82), 0.0, 1.0);

  // 5. 亮部「留白借紙」暖白棉紙透底韻味
  vec3 paperWhite = vec3(0.992, 0.978, 0.948);
  wc = mix(wc, wc * paperWhite, 0.36 + 0.38 * smoothstep(0.64, 0.98, luma));

  oCol = vec4(wc, alpha);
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

export class WatercolorGPU {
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
      wash: mkProg(gl, FS_FLOW_WASH), watercolor: mkProg(gl, FS_WATERCOLOR),
    };
    this.t = null; this.w = 0; this.h = 0;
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
      hA: mkFbo(gl, hw, hh), hB: mkFbo(gl, hw, hh),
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

    const { qA, qB, qBlur, hA, hB } = this.t;
    const hTx = [1 / hA.w, 1 / hA.h], qTx = [1 / qA.w, 1 / qA.h];
    const hStep = Math.max(0.8, Math.min(hA.w, hA.h) / 560);

    // 1) H2 Alpha 淨化預校色 -> hA
    this._pass(this.p.prep, hA, [['uSrc', this.srcTex]], { uTexel: [1 / w, 1 / h] });
    // 2) Q4 結構張量＋雙線性 5-tap 模糊 -> qA
    this._pass(this.p.tensor, qA, [['uTex', hA.tex]], { uTexel: qTx });
    this._pass(this.p.blur, qB, [['uTex', qA.tex]], { uDir: [qTx[0], 0] });
    this._pass(this.p.blur, qA, [['uTex', qB.tex]], { uDir: [0, qTx[1]] });
    // 3) H2 O(r) 可分離法線/切線流場水彩筆觸（2 輪 ping-pong -> hA）
    for (const [m, st, src, dst] of [
      [0, hStep, hA, hB], [1, hStep * 1.4, hB, hA],
      [0, hStep * 0.9, hA, hB], [1, hStep * 1.2, hB, hA],
    ]) this._pass(this.p.wash, dst, [['uTex', src.tex], ['uTensor', qA.tex]], { uTexel: hTx, uStep: st, uMode: { i: m } });
    // 4) Q4 水痕低頻基線 -> qBlur
    this._pass(this.p.blur, qB, [['uTex', hA.tex]], { uDir: [qTx[0] * 1.6, 0] });
    this._pass(this.p.blur, qBlur, [['uTex', qB.tex]], { uDir: [0, qTx[1] * 1.6] });
    // 5) Full 全解析冷壓棉紙＋濃彩水痕＋透明水彩成膜
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    this._pass(this.p.watercolor, null, [
      ['uWash', hA.tex], ['uWashBlur', qBlur.tex], ['uSrc', this.srcTex],
    ], { uRes: [w, h], uTexel: [1 / w, 1 / h], uStep: Math.max(1, Math.min(w, h) / 560) });

    return { totalMs: performance.now() - t0, width: w, height: h };
  }
}
