/**
 * 色散程函焦散浮雕（Chromatic Eikonal Caustic Relief）WebGL2 原創光學重建引擎
 * 徹底屏棄廉價波紋疊圖，改以真正光學幾何重構影像：
 * 1. 雙程函場同步求解（|∇T_edge| = n 與 |∇T_light| = n）：
 *    - T_edge 從影像主輪廓骨架出發，生成緊貼髮絲、衣褶與剪影的「測地等距浮雕帶」
 *    - T_light 從可點擊光源出發，依 Snell 定律繞過高折射率主體產生真實光線彎折
 * 2. 物理光學焦散（Caustic = max(0, -∇²T_light)）：光線匯聚處自然點燃銳利焦散光絲與 Cauchy 三色色散稜鏡邊
 * 3. 明度調變測地浮雕雕刻：以局域明度控制測地帶寬度（暗部深邃寶石刻槽、亮部留白透光、背景潔淨不雜亂）
 */

const VS = `#version 300 es
out vec2 vUv;
void main() {
  const vec2 p[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
  vUv = p[gl_VertexID] * 0.5 + 0.5;
  gl_Position = vec4(p[gl_VertexID], 0.0, 1.0);
}`;

// Pass 1: 計算折射率介質場 n(x,y) 與主結構輪廓骨架（供 T_edge 播種）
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
  float edge = clamp(sqrt(dot(gx, gx) + dot(gy, gy)) * 2.1, 0.0, 1.0);
  // 偵測透明外輪廓邊緣一併納入骨架種子
  float aGrad = abs(texture(uSrc, clamp(vUv + vec2(uTexel.x, 0.0), 0.0, 1.0)).a - texture(uSrc, clamp(vUv - vec2(uTexel.x, 0.0), 0.0, 1.0)).a)
              + abs(texture(uSrc, clamp(vUv + vec2(0.0, uTexel.y), 0.0, 1.0)).a - texture(uSrc, clamp(vUv - vec2(0.0, uTexel.y), 0.0, 1.0)).a);
  float contour = clamp(max(edge, aGrad * 1.4), 0.0, 1.0);
  float solid = smoothstep(0.45, 0.75, c.a);
  // 折射率 n ∈ [1.0, 4.4]：高彩與暗色物質折射率高，強制光線彎折聚焦
  float nVal = 1.0 + solid * ((1.0 - luma) * 1.65 + sat * 1.15 + contour * 0.65);
  oCol = vec4(nVal, contour, luma, c.a);
}`;

// Pass 2a: 初始化雙程函場（R = T_edge 從主輪廓出發；G = T_light 從可互動光源出發）
const FS_INIT = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uCoarse;
uniform sampler2D uIdx;
uniform vec2 uLight;
uniform vec2 uAspect;
uniform int uUseCoarse;
out vec4 oCol;
void main() {
  vec4 idx = texture(uIdx, vUv);
  vec2 prev = (uUseCoarse == 1) ? texture(uCoarse, vUv).rg : vec2(9.0);
  // T_edge 在所有顯著輪廓線上為 0，向色塊內部與外部自然長出測地等距浮雕帶
  float tEdge = (idx.g > 0.24) ? 0.0 : prev.x;
  float dLight = length((vUv - uLight) * uAspect);
  float tLight = (dLight < 0.015) ? dLight : prev.y;
  oCol = vec4(tEdge, tLight, idx.r, 1.0);
}`;

// Pass 2b: 精確 Godunov 迎風差分程函求解器（同步求解 T_edge 與 T_light）
const FS_EIKONAL = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTime;
uniform sampler2D uIdx;
uniform vec2 uTexel;
uniform vec2 uStepLen;
out vec4 oCol;

float godunov(float tOld, float tL, float tR, float tD, float tU, float hx, float hy) {
  float ax = min(tL, tR), ay = min(tD, tU);
  float tNew;
  if (ax + hx <= ay) tNew = ax + hx;
  else if (ay + hy <= ax) tNew = ay + hy;
  else {
    float ix = 1.0 / (hx * hx), iy = 1.0 / (hy * hy);
    float A = ix + iy, B = -2.0 * (ax * ix + ay * iy), C = ax * ax * ix + ay * ay * iy - 1.0;
    tNew = (-B + sqrt(max(0.0, B * B - 4.0 * A * C))) / (2.0 * A);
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
  // T_edge 以均勻歐氏／輕度折射率擴張形成整齊浮雕階梯；T_light 吃完整折射率場產生強烈光線彎折與焦散
  float tEdge  = godunov(c.x, l.x, r.x, d.x, u.x, uStepLen.x * (0.75 + 0.25 * nVal), uStepLen.y * (0.75 + 0.25 * nVal));
  float tLight = godunov(c.y, l.y, r.y, d.y, u.y, uStepLen.x * nVal, uStepLen.y * nVal);
  oCol = vec4(tEdge, tLight, nVal, 1.0);
}`;

// Pass 3: 全解析度光學焦散浮雕重建（零廉價波紋貼皮：測地浮雕雕刻＋物理焦散聚光＋Cauchy 三色稜鏡折射）
const FS_RENDER = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSrc;
uniform sampler2D uTime;
uniform sampler2D uIdx;
uniform vec2 uTexel;
uniform vec2 uLight;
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

  vec3 idx = texture(uIdx, vUv).rgb; // r=nVal, g=contour, b=luma
  vec2 T = texture(uTime, vUv).rg;   // r=T_edge (距輪廓測地距離), g=T_light (光源程函到達時間)
  float tEdge = T.x, tLight = T.y;

  // 1. 計算程函梯度（光線前進方向 ∇T_light、浮雕法線 ∇T_edge）與物理焦散強度 (-∇²T_light)
  vec2 oX = vec2(uTexel.x * 2.5, 0.0), oY = vec2(0.0, uTexel.y * 2.5);
  vec2 tR = texture(uTime, clamp(vUv + oX, 0.0, 1.0)).rg;
  vec2 tL = texture(uTime, clamp(vUv - oX, 0.0, 1.0)).rg;
  vec2 tU = texture(uTime, clamp(vUv + oY, 0.0, 1.0)).rg;
  vec2 tD = texture(uTime, clamp(vUv - oY, 0.0, 1.0)).rg;

  vec2 gradEdge  = vec2(tR.x - tL.x, tU.x - tD.x);
  vec2 gradLight = vec2(tR.y - tL.y, tU.y - tD.y);
  // 焦散：當相鄰折射光線向內匯聚時，-∇²T_light > 0，形成真實玻璃／水晶聚焦亮絲
  float lapLight = (tR.y + tL.y + tU.y + tD.y - 4.0 * tLight);
  float caustic = smoothstep(0.00025, 0.0024, -lapLight);

  // 2. Cauchy 光學色散折射取樣（RGB 三色沿光線彎折方向微量分離，產生水晶稜鏡質感）
  float skin = skinMask(src.rgb);
  float luma = dot(src.rgb, vec3(0.2126, 0.7152, 0.0722));
  float sat = max(src.r, max(src.g, src.b)) - min(src.r, min(src.g, src.b));
  // 判定是否為空白背景（極亮低彩且遠離輪廓）：背景保持純淨不畫雜紋，僅留輪廓外緣柔和光暈
  float isBlankBg = smoothstep(0.86, 0.96, luma) * (1.0 - smoothstep(0.04, 0.14, sat));
  float subjectMask = 1.0 - isBlankBg * smoothstep(0.035, 0.14, tEdge);

  vec2 refractDir = normalize(gradLight + vec2(1e-6)) * uTexel * (3.2 * (1.0 - skin * 0.85) * subjectMask);
  float dispScale = 0.65 + idx.g * 1.6 + caustic * 1.4;
  vec3 prismRgb = vec3(
    texture(uSrc, clamp(vUv + refractDir * (0.75 * dispScale), 0.0, 1.0)).r,
    texture(uSrc, clamp(vUv, 0.0, 1.0)).g,
    texture(uSrc, clamp(vUv - refractDir * (0.85 * dispScale), 0.0, 1.0)).b
  );

  // 3. 測地浮雕立體打光（把 T_edge 視為真實 3D 雕刻高度場，依光源方向計算浮雕受光面與背光面！）
  //    T_edge 隨離輪廓距離平滑隆起（枕狀浮雕 Pillow Relief），讓每個色塊像精雕琉璃／琺瑯凸起！
  float reliefSlope = exp(-tEdge * 14.0); // 越靠近輪廓斜率越陡，形成立體圓潤倒角
  vec2 n2 = normalize(gradEdge + vec2(1e-6)) * (reliefSlope * 1.35 * subjectMask);
  vec3 N = normalize(vec3(n2.x, n2.y, 0.62));
  vec3 L = normalize(vec3((uLight.x - vUv.x) * uAspect.x * 1.6, (uLight.y - vUv.y) * uAspect.y * 1.6, 0.78));
  vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));
  float diffuse = clamp(dot(N, L), 0.0, 1.0);
  float rimSpec = pow(clamp(dot(N, H), 0.0, 1.0), 26.0) * reliefSlope * (1.0 - skin * 0.65);

  // 4. 明度調變測地等距刻線（只在主體內部、緊貼輪廓形狀平行嵌套，暗部較密、亮部自然隱沒，絕不亂畫圓圈！）
  float bandFreq = 58.0;
  float bandPhase = fract(tEdge * bandFreq);
  // 階梯狀寶石切面光影（每個測地等距帶呈現微小斜面明暗變化）
  float facetShade = (bandPhase - 0.5) * 0.16 * (1.0 - luma * 0.72) * (1.0 - skin * 0.78) * subjectMask;
  // 極細測地刻線（僅於暗中調浮現，亮部與臉龐完全潔淨）
  float groove = smoothstep(0.06, 0.0, min(bandPhase, 1.0 - bandPhase)) * (1.0 - smoothstep(0.32, 0.76, luma)) * (1.0 - skin * 0.85) * subjectMask;

  // 5. 琉璃浮雕＋焦散光絲合成
  vec3 jewel = mix(vec3(luma), prismRgb, 1.18);
  // 浮雕受光面微亮、背光面沉鬱，建立極強立體景深
  vec3 sculpted = jewel * (0.76 + 0.38 * diffuse) + vec3(facetShade);
  // 測地刻線於暗部形成細膩內發光寶石晶紋
  vec3 grooveGlow = mix(jewel * 1.45 + vec3(0.06, 0.08, 0.12), vec3(0.86, 0.93, 1.0), 0.35);
  sculpted = mix(sculpted, grooveGlow, groove * 0.42);
  // 輪廓倒角琉璃高光
  sculpted += vec3(0.95, 0.97, 1.0) * rimSpec * 0.48 * subjectMask;
  // 物理焦散光絲（-∇²T_light 匯聚處點燃暖白＋彩虹稜鏡焦散）
  vec3 causticCol = mix(vec3(1.0, 0.96, 0.88), vec3(0.75, 0.92, 1.0), 0.5 + 0.5 * sin(tLight * 36.0));
  sculpted += causticCol * caustic * (0.42 * (1.0 - skin * 0.72) * subjectMask);

  // 空白背景僅在緊貼角色外緣留一道極淡色散暈光，其餘完全乾淨不雜亂
  float outerAura = exp(-tEdge * 22.0) * isBlankBg;
  vec3 cleanBg = mix(src.rgb, src.rgb * 0.95 + causticCol * 0.06, outerAura);
  vec3 finalCol = mix(cleanBg, sculpted, subjectMask);

  oCol = vec4(clamp(finalCol, 0.0, 1.0), alpha);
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
    this.light = [0.28, 0.78];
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

    const { cIdx, fIdx } = this.t;
    this._pass(this.p.index, cIdx, [['uSrc', this.srcTex]], { uTexel: [1 / cIdx.w, 1 / cIdx.h] });
    this._pass(this.p.index, fIdx, [['uSrc', this.srcTex]], { uTexel: [1 / fIdx.w, 1 / fIdx.h] });
    this.hasImage = true;
    return this.solveAndRender();
  }

  solveAndRender(light = this.light) {
    if (!this.hasImage || !this.t) return { totalMs: 0 };
    const t0 = performance.now();
    this.light = light;
    const gl = this.gl, { cIdx, cA, cB, fIdx, fA, fB } = this.t;
    const asp = this.w >= this.h ? [this.w / this.h, 1] : [1, this.h / this.w];

    // Stage A: Coarse 96px 全域傳播（160 輪 Godunov，雙場 T_edge & T_light 同步貫穿全圖）
    this._pass(this.p.init, cA, [['uCoarse', cB.tex], ['uIdx', cIdx.tex]], { uLight: light, uAspect: asp, uUseCoarse: { i: 0 } });
    const cStep = [asp[0] / cA.w, asp[1] / cA.h], cTx = [1 / cA.w, 1 / cA.h];
    for (let i = 0; i < 80; i++) {
      this._pass(this.p.eikonal, cB, [['uTime', cA.tex], ['uIdx', cIdx.tex]], { uTexel: cTx, uStepLen: cStep });
      this._pass(this.p.eikonal, cA, [['uTime', cB.tex], ['uIdx', cIdx.tex]], { uTexel: cTx, uStepLen: cStep });
    }

    // Stage B: Fine 網格精修 24 輪（鎖定髮絲與衣褶精確輪廓倒角與光學焦散）
    this._pass(this.p.init, fA, [['uCoarse', cA.tex], ['uIdx', fIdx.tex]], { uLight: light, uAspect: asp, uUseCoarse: { i: 1 } });
    const fStep = [asp[0] / fA.w, asp[1] / fA.h], fTx = [1 / fA.w, 1 / fA.h];
    for (let i = 0; i < 12; i++) {
      this._pass(this.p.eikonal, fB, [['uTime', fA.tex], ['uIdx', fIdx.tex]], { uTexel: fTx, uStepLen: fStep });
      this._pass(this.p.eikonal, fA, [['uTime', fB.tex], ['uIdx', fIdx.tex]], { uTexel: fTx, uStepLen: fStep });
    }

    // Stage C: Full 全解析度焦散浮雕與色散稜鏡重建
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    this._pass(this.p.render, null, [
      ['uSrc', this.srcTex], ['uTime', fA.tex], ['uIdx', fIdx.tex],
    ], { uTexel: [1 / this.w, 1 / this.h], uLight: light, uAspect: asp });

    return { totalMs: performance.now() - t0, width: this.w, height: this.h };
  }
}
