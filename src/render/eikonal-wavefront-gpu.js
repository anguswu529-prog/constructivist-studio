/**
 * 色散程函波前干涉畫（Chromatic Eikonal Wavefront Interference）WebGL2 原創引擎
 * 數學核心：
 * 1. 將影像轉化為非均勻光學折射率介質場 n(x,y) = n0 + aL*(1-L) + aS*S + aE*|∇I|
 * 2. 雙尺度（Coarse 144px -> Fine 1/2）Godunov 迎風差分並行求解雙波源程函方程式 |∇T_k| = n(x,y)
 * 3. 以到達時間場 (T1, T2) 產生真實繞射彎折、雙波干涉焦散（Interference Moiré）與薄膜色散虹彩重建全彩畫面
 * 4. 點擊畫面任意位置即刻重置波源，於毫秒級重解整幅偏微分方程式光場
 */

const VS = `#version 300 es
out vec2 vUv;
void main() {
  const vec2 p[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
  vUv = p[gl_VertexID] * 0.5 + 0.5;
  gl_Position = vec4(p[gl_VertexID], 0.0, 1.0);
}`;

// Pass 1: 由原圖計算平滑折射率場 n(x,y) 與輪廓梯度（暗部、高彩與強輪廓處折射率高，光波走得慢並自然繞射彎折）
const FS_INDEX = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSrc;
uniform vec2 uTexel;
out vec4 oCol;

vec3 smp(float x, float y) {
  return texture(uSrc, clamp(vUv + vec2(x, y) * uTexel, 0.0, 1.0)).rgb;
}
void main() {
  vec4 c = texture(uSrc, vUv);
  float luma = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
  float sat = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
  vec3 gx = (3.0 * smp(1.0, -1.0) + 10.0 * smp(1.0, 0.0) + 3.0 * smp(1.0, 1.0)
           - 3.0 * smp(-1.0, -1.0) - 10.0 * smp(-1.0, 0.0) - 3.0 * smp(-1.0, 1.0)) * 0.0625;
  vec3 gy = (3.0 * smp(-1.0, 1.0) + 10.0 * smp(0.0, 1.0) + 3.0 * smp(1.0, 1.0)
           - 3.0 * smp(-1.0, -1.0) - 10.0 * smp(0.0, -1.0) - 3.0 * smp(1.0, -1.0)) * 0.0625;
  float edge = clamp(sqrt(dot(gx, gx) + dot(gy, gy)) * 1.85, 0.0, 1.0);
  // 折射率 n ∈ [1.0, 4.6]：透明背景維持真空速 n=1.0，角色暗部與輪廓高折射率拉彎波前
  float solid = smoothstep(0.45, 0.75, c.a);
  float nVal = 1.0 + solid * ((1.0 - luma) * 1.45 + sat * 0.85 + edge * 1.35);
  oCol = vec4(nVal, edge, luma, c.a);
}`;

// Pass 2a: 初始化程函時間場 (T1, T2)（波源處 T=0，其餘設為大值或承接粗網格解）
const FS_INIT = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uCoarse;
uniform vec2 uSrc1;
uniform vec2 uSrc2;
uniform vec2 uAspect;
uniform int uUseCoarse;
out vec4 oCol;
void main() {
  float d1 = length((vUv - uSrc1) * uAspect);
  float d2 = length((vUv - uSrc2) * uAspect);
  vec2 tInit = (uUseCoarse == 1) ? texture(uCoarse, vUv).rg : vec2(9.0);
  float t1 = (d1 < 0.014) ? d1 : tInit.x;
  float t2 = (d2 < 0.014) ? d2 : tInit.y;
  oCol = vec4(t1, t2, 0.0, 1.0);
}`;

// Pass 2b: 精確 Godunov 迎風差分程函方程式求解器（同步求解雙波源 T1 與 T2：|∇T| = n(x,y)）
const FS_EIKONAL = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTime;
uniform sampler2D uIdx;
uniform vec2 uTexel;
uniform vec2 uStepLen;
out vec4 oCol;

float godunov(float tOld, float tL, float tR, float tD, float tU, float hx, float hy) {
  float ax = min(tL, tR);
  float ay = min(tD, tU);
  float tNew;
  if (ax + hx <= ay) {
    tNew = ax + hx;
  } else if (ay + hy <= ax) {
    tNew = ay + hy;
  } else {
    float invX2 = 1.0 / (hx * hx), invY2 = 1.0 / (hy * hy);
    float A = invX2 + invY2;
    float B = -2.0 * (ax * invX2 + ay * invY2);
    float C = ax * ax * invX2 + ay * ay * invY2 - 1.0;
    float disc = max(0.0, B * B - 4.0 * A * C);
    tNew = (-B + sqrt(disc)) / (2.0 * A);
  }
  return min(tOld, tNew);
}

void main() {
  vec2 c = texture(uTime, vUv).rg;
  vec2 l = texture(uTime, clamp(vUv - vec2(uTexel.x, 0.0), 0.0, 1.0)).rg;
  vec2 r = texture(uTime, clamp(vUv + vec2(uTexel.x, 0.0), 0.0, 1.0)).rg;
  vec2 d = texture(uTime, clamp(vUv - vec2(0.0, uTexel.y), 0.0, 1.0)).rg;
  vec2 u = texture(uTime, clamp(vUv + vec2(0.0, uTexel.y), 0.0, 1.0)).rg;
  float nVal = texture(uIdx, vUv).r;
  float hx = uStepLen.x * nVal;
  float hy = uStepLen.y * nVal;
  float t1 = godunov(c.x, l.x, r.x, d.x, u.x, hx, hy);
  float t2 = godunov(c.y, l.y, r.y, d.y, u.y, hx, hy);
  oCol = vec4(t1, t2, nVal, 1.0);
}`;

// Pass 3: Full 全解析度色散波前干涉與光學重建（等時波紋＋雙波焦散莫列＋薄膜色散虹彩＋人臉清透保護）
const FS_RENDER = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSrc;
uniform sampler2D uTime;
uniform sampler2D uIdx;
uniform vec2 uTexel;
uniform vec2 uSrc1;
uniform vec2 uSrc2;
uniform vec2 uAspect;
out vec4 oCol;

float skinMask(vec3 rgb) {
  float hi = max(rgb.r, max(rgb.g, rgb.b)), lo = min(rgb.r, min(rgb.g, rgb.b));
  return smoothstep(0.60, 0.78, rgb.r) * smoothstep(0.46, 0.65, rgb.g)
       * smoothstep(0.02, 0.08, rgb.r - rgb.b) * (1.0 - smoothstep(0.24, 0.42, hi - lo));
}

void main() {
  vec4 src = texture(uSrc, vUv);
  float alpha = smoothstep(0.54, 0.74, src.a);
  if (alpha < 0.01) { oCol = vec4(0.0); return; }

  vec3 idx = texture(uIdx, vUv).rgb; // r=nVal, g=edge, b=luma
  vec2 T = texture(uTime, vUv).rg;
  float t1 = T.x, t2 = T.y;

  // 計算局域波前梯度（光線前進方向與波紋疏密：高折射率處波紋自動加密形成拓撲明暗）
  vec2 tR = texture(uTime, clamp(vUv + vec2(uTexel.x * 2.0, 0.0), 0.0, 1.0)).rg;
  vec2 tL = texture(uTime, clamp(vUv - vec2(uTexel.x * 2.0, 0.0), 0.0, 1.0)).rg;
  vec2 tU = texture(uTime, clamp(vUv + vec2(0.0, uTexel.y * 2.0), 0.0, 1.0)).rg;
  vec2 tD = texture(uTime, clamp(vUv - vec2(0.0, uTexel.y * 2.0), 0.0, 1.0)).rg;
  vec2 grad1 = vec2(tR.x - tL.x, tU.x - tD.x);
  float bend = clamp(length(grad1) * 140.0, 0.0, 1.0);

  // 1. 雙波前相位等高條紋（主波紋緊貼角色輪廓繞射彎折）
  float omega = 138.0;
  float p1 = cos(t1 * omega);
  float p2 = cos(t2 * omega * 0.88);
  // 銳利光學波峰（像光在水面與玻璃中的焦散細線）
  float crest1 = smoothstep(0.45, 0.96, p1);
  float crest2 = smoothstep(0.55, 0.97, p2);

  // 2. 雙波干涉焦散條紋（T1 - T2 等差雙曲線遇角色折射率劇變時扭曲成形）
  float interf = 0.5 + 0.5 * cos((t1 - t2) * omega * 0.55);
  float caustic = pow(interf, 3.0);

  // 3. 薄膜色散虹彩（Cauchy RGB 三波長相位差：於波前彎折與輪廓處自然綻放珍珠母貝色散光澤）
  vec3 disp = 0.5 + 0.5 * cos(t1 * omega * vec3(1.00, 1.035, 1.075) + vec3(0.0, 0.55, 1.15));
  float prismAmt = clamp(0.18 + idx.g * 0.65 + bend * 0.35, 0.0, 1.0);

  // 4. 色彩重建：保留原圖完整辨識度與臉部清透感，將波前等時線、雙波焦散與珍珠色散融為一體
  float skin = skinMask(src.rgb);
  float luma = dot(src.rgb, vec3(0.2126, 0.7152, 0.0722));
  // 基底色：微提對比與冷暖通透感，使光學干涉條紋層次鮮明
  vec3 base = mix(vec3(luma), src.rgb, 1.12);
  base = mix(base * 0.84, base * 1.12, 0.5 + 0.5 * (p1 * 0.65 + p2 * 0.35) * (1.0 - skin * 0.68));

  // 疊加高對比焦散等時細線（暗區泛起細膩珍珠光波紋，亮區呈現微凹刻痕）
  float lineStr = (1.0 - skin * 0.78);
  vec3 opalTint = mix(vec3(1.0), 0.75 + 0.55 * disp, prismAmt);
  vec3 ridgeCol = mix(base * 1.48 + vec3(0.08, 0.09, 0.12), opalTint * (0.65 + 0.55 * base), 0.58);
  vec3 col = mix(base, ridgeCol, crest1 * 0.44 * lineStr);
  col = mix(col, col * (0.90 + 0.24 * opalTint), crest2 * 0.36 * lineStr);

  // 雙波建設性干涉處微提透明光輝，破壞性干涉處微沉建立景深
  col *= (0.91 + 0.18 * caustic * (1.0 - skin * 0.65));

  // 輪廓折射邊緣微帶色散光暈
  col = mix(col, col * 0.72 + opalTint * 0.34, idx.g * 0.28 * (1.0 - skin * 0.7));

  // 極細微波源光點標記（提示使用者可點擊畫面任意處即時移動波源）
  float s1 = smoothstep(0.011, 0.004, length((vUv - uSrc1) * uAspect));
  float s2 = smoothstep(0.011, 0.004, length((vUv - uSrc2) * uAspect));
  col = mix(col, vec3(1.0, 0.96, 0.84), max(s1, s2) * 0.55);

  oCol = vec4(clamp(col, 0.0, 1.0), alpha);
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

export class EikonalWavefrontGPU {
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = canvas.getContext('webgl2', { alpha: true, antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: true });
    if (!this.gl) throw new Error('WebGL2 unavailable');
    const gl = this.gl;
    if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('EXT_color_buffer_float unavailable');
    this.vao = gl.createVertexArray();
    this.srcTex = gl.createTexture();
    this.p = {
      index: mkProg(gl, FS_INDEX), init: mkProg(gl, FS_INIT),
      eikonal: mkProg(gl, FS_EIKONAL), render: mkProg(gl, FS_RENDER),
    };
    this.t = null; this.w = 0; this.h = 0;
    this.src1 = [0.24, 0.74];
    this.src2 = [0.78, 0.28];
    this.hasImage = false;
  }

  _ensure(w, h) {
    if (this.t && this.w === w && this.h === h) return;
    const gl = this.gl;
    if (this.t) for (const x of Object.values(this.t)) { gl.deleteTexture(x.tex); gl.deleteFramebuffer(x.fbo); }
    const hw = Math.max(96, Math.min(720, (w + 1) >> 1));
    const hh = Math.max(96, Math.round(hw * (h / w)));
    const cw = Math.max(48, Math.min(96, (hw + 3) >> 2));
    const ch = Math.max(48, Math.round(cw * (h / w)));
    this.t = {
      cIdx: mkFbo(gl, cw, ch, gl.RGBA16F, gl.HALF_FLOAT),
      cA: mkFbo(gl, cw, ch, gl.RGBA16F, gl.HALF_FLOAT),
      cB: mkFbo(gl, cw, ch, gl.RGBA16F, gl.HALF_FLOAT),
      fIdx: mkFbo(gl, hw, hh, gl.RGBA16F, gl.HALF_FLOAT),
      fA: mkFbo(gl, hw, hh, gl.RGBA16F, gl.HALF_FLOAT),
      fB: mkFbo(gl, hw, hh, gl.RGBA16F, gl.HALF_FLOAT),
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

  loadImage(img, w, h) {
    const gl = this.gl;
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

    // 預先建立 Coarse 與 Fine 兩層折射率介質場 n(x,y)
    const { cIdx, fIdx } = this.t;
    this._pass(this.p.index, cIdx, [['uSrc', this.srcTex]], { uTexel: [1 / cIdx.w, 1 / cIdx.h] });
    this._pass(this.p.index, fIdx, [['uSrc', this.srcTex]], { uTexel: [1 / fIdx.w, 1 / fIdx.h] });
    this.hasImage = true;
    return this.solveAndRender();
  }

  solveAndRender(s1 = this.src1, s2 = this.src2) {
    if (!this.hasImage || !this.t) return { totalMs: 0 };
    const t0 = performance.now();
    this.src1 = s1; this.src2 = s2;
    const gl = this.gl, { cIdx, cA, cB, fIdx, fA, fB } = this.t;
    const asp = this.w >= this.h ? [this.w / this.h, 1] : [1, this.h / this.w];

    // Stage A: Coarse 96px 網格全域傳播（160 輪 Godunov 迎風求解，保證對角線 100% 貫穿零截斷）
    this._pass(this.p.init, cA, [['uCoarse', cB.tex]], { uSrc1: s1, uSrc2: s2, uAspect: asp, uUseCoarse: { i: 0 } });
    const cStep = [asp[0] / cA.w, asp[1] / cA.h], cTx = [1 / cA.w, 1 / cA.h];
    for (let i = 0; i < 80; i++) {
      this._pass(this.p.eikonal, cB, [['uTime', cA.tex], ['uIdx', cIdx.tex]], { uTexel: cTx, uStepLen: cStep });
      this._pass(this.p.eikonal, cA, [['uTime', cB.tex], ['uIdx', cIdx.tex]], { uTexel: cTx, uStepLen: cStep });
    }

    // Stage B: Fine 網格承接粗解並精修 24 輪，讓波前緊貼髮絲與輪廓精準折射
    this._pass(this.p.init, fA, [['uCoarse', cA.tex]], { uSrc1: s1, uSrc2: s2, uAspect: asp, uUseCoarse: { i: 1 } });
    const fStep = [asp[0] / fA.w, asp[1] / fA.h], fTx = [1 / fA.w, 1 / fA.h];
    for (let i = 0; i < 12; i++) {
      this._pass(this.p.eikonal, fB, [['uTime', fA.tex], ['uIdx', fIdx.tex]], { uTexel: fTx, uStepLen: fStep });
      this._pass(this.p.eikonal, fA, [['uTime', fB.tex], ['uIdx', fIdx.tex]], { uTexel: fTx, uStepLen: fStep });
    }

    // Stage C: Full 全解析度色散干涉合成
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    this._pass(this.p.render, null, [
      ['uSrc', this.srcTex], ['uTime', fA.tex], ['uIdx', fIdx.tex],
    ], { uTexel: [1 / this.w, 1 / this.h], uSrc1: s1, uSrc2: s2, uAspect: asp });

    return { totalMs: performance.now() - t0, width: this.w, height: this.h };
  }
}
