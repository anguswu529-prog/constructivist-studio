/**
 * 流場水彩 × 金繕描金 WebGL2 GPU 多通道實體媒材引擎（零依賴、全本機純數學）
 * 管線：
 * 1. Alpha 淨化與外擴去污（透明 PNG 零黑框、零幽靈白點、輪廓零黑齒）
 * 2. Scharr 結構張量＋雙向高斯平滑（抽取髮絲／衣褶流場方向與各向異性）
 * 3. 8 扇區各向異性桑原濾波（Anisotropic Kuwahara × 2，產生順流場水彩筆觸）
 * 4. 水彩物理成膜（邊緣顏料沉澱 Backrun ＋ 冷壓和紙顆粒 ＋ 法線方向 FDoG 金繕脊線抽取＋人臉保護）
 * 5. 即時 60 FPS 24K 金箔光影合成（滑鼠移動即掃過真實金屬反光，支援原圖透明匯出）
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
  float a = c.a;
  vec3 rgb = c.rgb;

  // 若為半透明暗邊或透明區，向外搜尋最近高不透明度實心像素避免濾波黑邊滲色
  if (a < 0.92) {
    vec3 bestRgb = rgb;
    float bestA = a;
    for (int r = 1; r <= 4; r++) {
      float fr = float(r);
      vec2 offs[8] = vec2[8](
        vec2(fr, 0.0), vec2(-fr, 0.0), vec2(0.0, fr), vec2(0.0, -fr),
        vec2(fr, fr), vec2(-fr, fr), vec2(fr, -fr), vec2(-fr, -fr)
      );
      for (int k = 0; k < 8; k++) {
        vec4 s = texture(uSrc, clamp(vUv + offs[k] * uTexel, 0.0, 1.0));
        if (s.a > bestA + 0.06) {
          bestA = s.a;
          bestRgb = s.rgb;
        }
      }
      if (bestA > 0.94) break;
    }
    if (a < 0.62 || bestA > a + 0.15) rgb = bestRgb;
  }

  // 水彩清透預校色：微微提亮死黑暗部成為透亮群青／普魯士藍基調，保留膚色通透感
  float luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
  vec3 lifted = mix(vec3(0.06, 0.07, 0.11), vec3(1.0), pow(clamp(rgb, 0.0, 1.0), vec3(0.95)));
  vec3 sat = mix(vec3(luma), lifted, 1.12);
  float cleanA = smoothstep(0.56, 0.74, a);
  oCol = vec4(clamp(sat, 0.0, 1.0), cleanA);
}`;

const FS_TENSOR = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uTexel;
out vec4 oCol;

vec3 smp(float dx, float dy) {
  return texture(uTex, clamp(vUv + vec2(dx, dy) * uTexel, 0.0, 1.0)).rgb;
}

void main() {
  vec3 gx = (3.0 * smp(1.0, -1.0) + 10.0 * smp(1.0, 0.0) + 3.0 * smp(1.0, 1.0)
           - 3.0 * smp(-1.0, -1.0) - 10.0 * smp(-1.0, 0.0) - 3.0 * smp(-1.0, 1.0)) * 0.0625;
  vec3 gy = (3.0 * smp(-1.0, 1.0) + 10.0 * smp(0.0, 1.0) + 3.0 * smp(1.0, 1.0)
           - 3.0 * smp(-1.0, -1.0) - 10.0 * smp(0.0, -1.0) - 3.0 * smp(1.0, -1.0)) * 0.0625;
  float jxx = dot(gx, gx);
  float jyy = dot(gy, gy);
  float jxy = dot(gx, gy);
  oCol = vec4(jxx, jxy, jyy, 1.0);
}`;

const FS_BLUR = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uDir;
out vec4 oCol;

void main() {
  const float w[5] = float[5](0.227027, 0.1945946, 0.1216216, 0.054054, 0.016216);
  vec4 acc = texture(uTex, vUv) * w[0];
  for (int i = 1; i < 5; i++) {
    vec2 off = uDir * float(i);
    acc += (texture(uTex, clamp(vUv + off, 0.0, 1.0)) + texture(uTex, clamp(vUv - off, 0.0, 1.0))) * w[i];
  }
  oCol = acc;
}`;

const FS_KUWAHARA = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform sampler2D uTensor;
uniform vec2 uTexel;
uniform float uRadius;
out vec4 oCol;

void main() {
  vec4 t = texture(uTensor, vUv);
  float jxx = t.x, jxy = t.y, jyy = t.z;
  float trace = jxx + jyy;
  float diff = jxx - jyy;
  float disc = sqrt(max(0.0, diff * diff + 4.0 * jxy * jxy));
  float l1 = 0.5 * (trace + disc);
  float l2 = 0.5 * (trace - disc);
  float aniso = (l1 + l2 > 1e-6) ? clamp((l1 - l2) / (l1 + l2), 0.0, 1.0) : 0.0;
  float phi = 0.5 * atan(2.0 * jxy, diff) + 1.5707963;
  float c = cos(phi), s = sin(phi);

  // 沿流場方向拉伸取樣橢圓，形成順髮流與衣褶的水彩刷痕
  float alpha = 1.0;
  float aAxis = uRadius * (alpha + aniso) / alpha;
  float bAxis = uRadius * alpha / (alpha + aniso);
  mat2 SR = mat2(c / aAxis, -s / bAxis, s / aAxis, c / bAxis);

  vec4 m[8];
  vec3 sq[8];
  for (int k = 0; k < 8; k++) { m[k] = vec4(0.0); sq[k] = vec3(0.0); }

  int maxR = int(ceil(uRadius * 1.45));
  const float zeta = 2.0 / 3.0;
  const float zeroCross = 0.58;
  const float sinZero = sin(zeroCross);
  const float eta = (zeta + cos(zeroCross)) / (sinZero * sinZero);

  for (int j = -8; j <= 8; j++) {
    if (abs(j) > maxR) continue;
    for (int i = -8; i <= 8; i++) {
      if (abs(i) > maxR) continue;
      vec2 v = SR * vec2(float(i), float(j));
      float d2 = dot(v, v);
      if (d2 > 1.0) continue;

      vec3 col = texture(uTex, clamp(vUv + vec2(float(i), float(j)) * uTexel, 0.0, 1.0)).rgb;
      float w[8];
      float z, vxx = zeta - eta * v.x * v.x, vyy = zeta - eta * v.y * v.y;
      z = max(0.0, v.y + vxx);  w[0] = z * z;
      z = max(0.0, -v.x + vyy); w[2] = z * z;
      z = max(0.0, -v.y + vxx); w[4] = z * z;
      z = max(0.0, v.x + vyy);  w[6] = z * z;

      vec2 vr = 0.70710678 * vec2(v.x - v.y, v.x + v.y);
      vxx = zeta - eta * vr.x * vr.x; vyy = zeta - eta * vr.y * vr.y;
      z = max(0.0, vr.y + vxx);  w[1] = z * z;
      z = max(0.0, -vr.x + vyy); w[3] = z * z;
      z = max(0.0, -vr.y + vxx); w[5] = z * z;
      z = max(0.0, vr.x + vyy);  w[7] = z * z;

      float g = exp(-3.125 * d2);
      for (int k = 0; k < 8; k++) {
        float wk = w[k] * g;
        m[k] += vec4(col * wk, wk);
        sq[k] += col * col * wk;
      }
    }
  }

  vec3 outRgb = vec3(0.0);
  float wSum = 0.0;
  for (int k = 0; k < 8; k++) {
    float wk = max(m[k].w, 1e-6);
    vec3 mean = m[k].rgb / wk;
    vec3 var = max(vec3(0.0), sq[k] / wk - mean * mean);
    float sigma2 = var.r + var.g + var.b;
    float weight = 1.0 / (1.0 + pow(280.0 * sigma2, 4.0));
    outRgb += mean * weight;
    wSum += weight;
  }

  float origA = texture(uTex, vUv).a;
  oCol = vec4(outRgb / max(wSum, 1e-5), origA);
}`;

const FS_WATERCOLOR_GOLD = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uWash;
uniform sampler2D uWashBlur;
uniform sampler2D uOrig;
uniform sampler2D uTensor;
uniform vec2 uTexel;
uniform vec2 uRes;
layout(location = 0) out vec4 oWash;
layout(location = 1) out vec4 oGold;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i), b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0)), d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float washiPaper(vec2 p) {
  // 越前／美濃冷壓和紙多頻紋理＋雙向交錯楮皮纖維（解析度無關）
  float n1 = vnoise(p * 0.13);
  float n2 = vnoise(p * 0.38);
  float fiberA = vnoise(vec2(p.x * 0.08 + p.y * 0.03, p.y * 0.44));
  float fiberB = vnoise(vec2(p.x * 0.42, p.y * 0.09 - p.x * 0.04));
  return n1 * 0.46 + n2 * 0.26 + fiberA * 0.16 + fiberB * 0.12;
}

float skinMask(vec3 rgb) {
  float maxC = max(rgb.r, max(rgb.g, rgb.b));
  float minC = min(rgb.r, min(rgb.g, rgb.b));
  float sat = maxC - minC;
  return smoothstep(0.60, 0.78, rgb.r)
       * smoothstep(0.46, 0.65, rgb.g)
       * smoothstep(0.02, 0.08, rgb.r - rgb.b)
       * (1.0 - smoothstep(0.24, 0.42, sat));
}

void main() {
  vec4 wC = texture(uWash, vUv);
  vec3 bC = texture(uWashBlur, vUv).rgb;
  vec4 oC = texture(uOrig, vUv);
  float alpha = wC.a;

  // 1. 水彩物理邊緣顏料沉澱（Edge Darkening / Backrun）：水分推擠顏料堆積於色塊交界
  vec3 diff = wC.rgb - bC;
  float edgePool = clamp(length(diff) * 2.4, 0.0, 1.0);
  vec3 pigment = mix(wC.rgb, wC.rgb * (0.86 + 0.14 * wC.rgb), edgePool * 0.55);

  // 2. 冷壓和紙顆粒與礦物顏料沉澱（1100px 基準正規化，各種尺寸一致細膩）
  float refScale = 1100.0 / max(max(uRes.x, uRes.y), 1.0);
  vec2 px = vUv * uRes * refScale;
  float paper = washiPaper(px);
  float tooth = (paper - 0.5) * 0.105;
  float luma = dot(pigment, vec3(0.2126, 0.7152, 0.0722));
  // 紙凹槽積色（中深色處顆粒感更顯著，亮膚色保持柔滑）
  float skin = skinMask(pigment);
  float gran = tooth * (1.0 - skin * 0.72) * (0.38 + 0.82 * (1.0 - luma));
  vec3 watercolor = clamp(pigment - vec3(gran, gran * 0.96, gran * 0.85), 0.0, 1.0);

  // 微微引入暖米和紙透底感（僅讓亮白微帶溫潤紙韻）
  watercolor = mix(watercolor, watercolor * vec3(1.01, 0.995, 0.97), 0.35);

  // 3. 流場法線方向 FDoG 抽取連續優雅的金繕描金脊線（徹底取代雜亂 Sobel）
  vec4 t = texture(uTensor, vUv);
  float jxx = t.x, jxy = t.y, jyy = t.z;
  float td = jxx - jyy;
  float disc = sqrt(max(0.0, td * td + 4.0 * jxy * jxy));
  float aniso = (jxx + jyy > 1e-6) ? clamp(disc / (jxx + jyy), 0.0, 1.0) : 0.0;
  float phi = 0.5 * atan(2.0 * jxy, td); // 梯度法線角（垂直於輪廓邊）
  vec2 nDir = vec2(cos(phi), sin(phi)) * uTexel;

  float gSmall = 0.0, gLarge = 0.0, wS = 0.0, wL = 0.0;
  for (int k = -4; k <= 4; k++) {
    float fk = float(k);
    vec3 sCol = texture(uOrig, clamp(vUv + nDir * fk, 0.0, 1.0)).rgb;
    float sl = dot(sCol, vec3(0.2126, 0.7152, 0.0722));
    float ws = exp(-0.5 * (fk * fk) / 1.15);
    float wl = exp(-0.5 * (fk * fk) / 4.8);
    gSmall += sl * ws; wS += ws;
    gLarge += sl * wl; wL += wl;
  }
  // 暗脊線（原畫主要結構線／衣褶／扇骨／外輪廓）轉化為漸細描金線
  float dog = (gLarge / wL) - (gSmall / wS);

  // 同步加入主體色彩跳躍邊緣（讓無黑線之深淺衣料交界也泛起精緻金線）
  vec3 cPlus = texture(uWash, clamp(vUv + nDir * 1.4, 0.0, 1.0)).rgb;
  vec3 cMinus = texture(uWash, clamp(vUv - nDir * 1.4, 0.0, 1.0)).rgb;
  float colJump = length(cPlus - cMinus);

  // 強化結構張量各向異性門檻，使金線僅沿長程流場脊線生成並自然收尖
  float rawRidge = max(dog * 2.45, colJump * 0.26) * (0.24 + 0.76 * aniso);
  float faceSuppress = 1.0 - skin * 0.82;
  float goldMask = smoothstep(0.135, 0.265, rawRidge * faceSuppress) * alpha;

  // 透明外輪廓邊緣柔細描金勾邊（增加工藝鑲嵌質感）
  float aP = texture(uWash, clamp(vUv + nDir * 1.2, 0.0, 1.0)).a;
  float aM = texture(uWash, clamp(vUv - nDir * 1.2, 0.0, 1.0)).a;
  float silEdge = smoothstep(0.22, 0.75, abs(aP - aM)) * alpha * (1.0 - skin * 0.55) * 0.72;
  goldMask = clamp(max(goldMask, silEdge), 0.0, 1.0);

  oWash = vec4(watercolor, alpha);
  oGold = vec4(goldMask, nDir.x / max(uTexel.x, 1e-6) * 0.5 + 0.5, nDir.y / max(uTexel.y, 1e-6) * 0.5 + 0.5, paper);
}`;

const FS_COMPOSITE = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uWash;
uniform sampler2D uGold;
uniform vec2 uLightPos;
uniform vec2 uRes;
out vec4 oCol;

float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

void main() {
  vec4 w = texture(uWash, vUv);
  vec4 g = texture(uGold, vUv);
  float alpha = w.a;
  if (alpha < 0.01) {
    oCol = vec4(0.0);
    return;
  }

  float goldMask = g.r;
  vec2 n2 = normalize((g.gb * 2.0 - 1.0) + vec2(1e-5));
  float paper = g.a;

  // 連續平滑鍛打金箔微起伏（消除數位方塊雜訊，呈現 24K 真金高動態反光與生漆浮雕凹緣）
  vec2 fp = vUv * min(uRes.x, uRes.y) * 0.18;
  vec2 fi = floor(fp), ff = fract(fp);
  ff = ff * ff * (3.0 - 2.0 * ff);
  float foilSmooth = mix(
    mix(hash21(fi), hash21(fi + vec2(1.0, 0.0)), ff.x),
    mix(hash21(fi + vec2(0.0, 1.0)), hash21(fi + vec2(1.0, 1.0)), ff.x),
    ff.y
  );
  float foilMicro = foilSmooth * 0.45 + paper * 0.55;

  vec3 N = normalize(vec3(
    n2.x * 0.62 + (foilMicro - 0.5) * 0.24,
    n2.y * 0.62 + (paper - 0.5) * 0.24,
    0.82
  ));
  vec3 L = normalize(vec3((uLightPos.x - vUv.x) * 1.85, (uLightPos.y - vUv.y) * 1.85, 0.85));
  vec3 V = vec3(0.0, 0.0, 1.0);
  vec3 H = normalize(L + V);

  float ndl = clamp(dot(N, L), 0.0, 1.0);
  float ndh = clamp(dot(N, H), 0.0, 1.0);
  float sheen = pow(ndh, 9.0);
  float glint = pow(ndh, 46.0);

  vec3 goldShadow = vec3(0.34, 0.20, 0.04);
  vec3 goldMid    = vec3(0.86, 0.65, 0.19);
  vec3 goldSpec   = vec3(1.00, 0.94, 0.72);
  vec3 goldCol = mix(goldShadow, goldMid, 0.28 + 0.72 * pow(ndl, 0.85));
  goldCol = mix(goldCol, goldSpec, clamp(sheen * 0.24 + glint * 0.92, 0.0, 1.0));

  // 金繕生漆底邊微浮雕壓暗（只在過渡帶形成極細深漆凹緣）
  float urushiRim = smoothstep(0.05, 0.28, goldMask) * (1.0 - smoothstep(0.32, 0.68, goldMask));
  vec3 base = mix(w.rgb, w.rgb * vec3(0.46, 0.36, 0.24), urushiRim * 0.58);
  float goldCore = smoothstep(0.18, 0.62, goldMask);
  vec3 finalRgb = mix(base, goldCol, goldCore * 0.94);
  oCol = vec4(finalRgb, alpha);
}`;

function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const err = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`Shader compile error: ${err}`);
  }
  return sh;
}

function linkProgram(gl, vsSrc, fsSrc) {
  const prog = gl.createProgram();
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const err = gl.getProgramInfoLog(prog);
    gl.deleteProgram(prog);
    throw new Error(`Program link error: ${err}`);
  }
  return prog;
}

function makeTarget(gl, w, h, internalFmt = gl.RGBA8, type = gl.UNSIGNED_BYTE) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, internalFmt, w, h, 0, gl.RGBA, type, null);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { tex, fbo, w, h };
}

export class WatercolorKintsugiGPU {
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
    });
    if (!this.gl) throw new Error('WebGL2 unavailable');

    const gl = this.gl;
    this.hasFloat = Boolean(gl.getExtension('EXT_color_buffer_float'));
    this.vao = gl.createVertexArray();
    this.progs = {
      prep: linkProgram(gl, VS, FS_PREP),
      tensor: linkProgram(gl, VS, FS_TENSOR),
      blur: linkProgram(gl, VS, FS_BLUR),
      kuwahara: linkProgram(gl, VS, FS_KUWAHARA),
      wcGold: linkProgram(gl, VS, FS_WATERCOLOR_GOLD),
      comp: linkProgram(gl, VS, FS_COMPOSITE),
    };
    this.srcTex = gl.createTexture();
    this.targets = null;
    this.width = 0;
    this.height = 0;
    this.lightPos = [0.32, 0.72];
    this.hasBaked = false;
  }

  _ensureTargets(w, h) {
    if (this.targets && this.width === w && this.height === h) return;
    const gl = this.gl;
    if (this.targets) {
      for (const t of Object.values(this.targets)) {
        if (t.tex) gl.deleteTexture(t.tex);
        if (t.fbo) gl.deleteFramebuffer(t.fbo);
      }
    }
    const fFmt = this.hasFloat ? gl.RGBA16F : gl.RGBA8;
    const fType = this.hasFloat ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    const prep = makeTarget(gl, w, h);
    const tA = makeTarget(gl, w, h, fFmt, fType);
    const tB = makeTarget(gl, w, h, fFmt, fType);
    const kA = makeTarget(gl, w, h);
    const kB = makeTarget(gl, w, h);
    const wash = makeTarget(gl, w, h);
    const gold = makeTarget(gl, w, h);

    // 多重輸出 FBO（同時寫入 wash 與 gold）
    const mrtFbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, mrtFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, wash.tex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, gold.tex, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    this.targets = { prep, tA, tB, kA, kB, wash, gold, mrt: { fbo: mrtFbo } };
    this.width = w;
    this.height = h;
  }

  _draw(prog, targetFbo, w, h) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo);
    gl.viewport(0, 0, w, h);
    gl.useProgram(prog);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  bake(imageSource, outW, outH) {
    const t0 = performance.now();
    const gl = this.gl;
    if (this.canvas.width !== outW || this.canvas.height !== outH) {
      this.canvas.width = outW;
      this.canvas.height = outH;
    }
    this._ensureTargets(outW, outH);

    // 上傳來源影像（不啟用預乘以維持正確 Alpha 淨化）
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, imageSource);

    const tx = 1 / outW, ty = 1 / outH;
    const { prep, tA, tB, kA, kB, mrt } = this.targets;

    // Pass 1: Alpha 淨化外擴＋水彩預校色
    gl.useProgram(this.progs.prep);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.uniform1i(gl.getUniformLocation(this.progs.prep, 'uSrc'), 0);
    gl.uniform2f(gl.getUniformLocation(this.progs.prep, 'uTexel'), tx, ty);
    this._draw(this.progs.prep, prep.fbo, outW, outH);

    // Pass 2: 結構張量 + 雙向高斯平滑
    gl.useProgram(this.progs.tensor);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, prep.tex);
    gl.uniform1i(gl.getUniformLocation(this.progs.tensor, 'uTex'), 0);
    gl.uniform2f(gl.getUniformLocation(this.progs.tensor, 'uTexel'), tx, ty);
    this._draw(this.progs.tensor, tA.fbo, outW, outH);

    gl.useProgram(this.progs.blur);
    gl.uniform1i(gl.getUniformLocation(this.progs.blur, 'uTex'), 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tA.tex);
    gl.uniform2f(gl.getUniformLocation(this.progs.blur, 'uDir'), tx * 1.4, 0);
    this._draw(this.progs.blur, tB.fbo, outW, outH);
    gl.bindTexture(gl.TEXTURE_2D, tB.tex);
    gl.uniform2f(gl.getUniformLocation(this.progs.blur, 'uDir'), 0, ty * 1.4);
    this._draw(this.progs.blur, tA.fbo, outW, outH);

    // Pass 3: 各向異性桑原濾波 × 2 輪（流場順向水彩筆觸）
    const baseR = Math.max(3.6, Math.min(6.2, Math.min(outW, outH) * 0.0052));
    gl.useProgram(this.progs.kuwahara);
    gl.uniform1i(gl.getUniformLocation(this.progs.kuwahara, 'uTex'), 0);
    gl.uniform1i(gl.getUniformLocation(this.progs.kuwahara, 'uTensor'), 1);
    gl.uniform2f(gl.getUniformLocation(this.progs.kuwahara, 'uTexel'), tx, ty);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, tA.tex);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, prep.tex);
    gl.uniform1f(gl.getUniformLocation(this.progs.kuwahara, 'uRadius'), baseR);
    this._draw(this.progs.kuwahara, kA.fbo, outW, outH);

    gl.bindTexture(gl.TEXTURE_2D, kA.tex);
    gl.uniform1f(gl.getUniformLocation(this.progs.kuwahara, 'uRadius'), baseR * 0.78);
    this._draw(this.progs.kuwahara, kB.fbo, outW, outH);

    // Wash 低頻模糊（供水彩邊緣顏料沉澱計算）
    gl.useProgram(this.progs.blur);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, kB.tex);
    gl.uniform2f(gl.getUniformLocation(this.progs.blur, 'uDir'), tx * 2.2, 0);
    this._draw(this.progs.blur, kA.fbo, outW, outH);
    gl.bindTexture(gl.TEXTURE_2D, kA.tex);
    gl.uniform2f(gl.getUniformLocation(this.progs.blur, 'uDir'), 0, ty * 2.2);
    this._draw(this.progs.blur, tB.fbo, outW, outH);

    // Pass 4: 水彩顏料沉澱＋和紙顆粒＋法線方向 FDoG 金繕脊線抽取
    gl.useProgram(this.progs.wcGold);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, kB.tex);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tB.tex);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, prep.tex);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, tA.tex);
    gl.uniform1i(gl.getUniformLocation(this.progs.wcGold, 'uWash'), 0);
    gl.uniform1i(gl.getUniformLocation(this.progs.wcGold, 'uWashBlur'), 1);
    gl.uniform1i(gl.getUniformLocation(this.progs.wcGold, 'uOrig'), 2);
    gl.uniform1i(gl.getUniformLocation(this.progs.wcGold, 'uTensor'), 3);
    gl.uniform2f(gl.getUniformLocation(this.progs.wcGold, 'uTexel'), tx, ty);
    gl.uniform2f(gl.getUniformLocation(this.progs.wcGold, 'uRes'), outW, outH);
    this._draw(this.progs.wcGold, mrt.fbo, outW, outH);

    this.hasBaked = true;
    this.renderComposite(this.lightPos[0], this.lightPos[1]);
    return { totalMs: performance.now() - t0, width: outW, height: outH };
  }

  renderComposite(lx = 0.32, ly = 0.72) {
    if (!this.hasBaked || !this.targets) return;
    this.lightPos = [lx, ly];
    const gl = this.gl;
    const { wash, gold } = this.targets;
    gl.useProgram(this.progs.comp);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, wash.tex);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, gold.tex);
    gl.uniform1i(gl.getUniformLocation(this.progs.comp, 'uWash'), 0);
    gl.uniform1i(gl.getUniformLocation(this.progs.comp, 'uGold'), 1);
    gl.uniform2f(gl.getUniformLocation(this.progs.comp, 'uLightPos'), lx, ly);
    gl.uniform2f(gl.getUniformLocation(this.progs.comp, 'uRes'), this.width, this.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.width, this.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
