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

  // 水彩清透預校色：大幅提亮死黑暗部為透明水彩群青／靛藍基調，強化水彩顏料彩度
  float luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
  vec3 lifted = mix(vec3(0.09, 0.11, 0.17), vec3(1.0), pow(clamp(rgb, 0.0, 1.0), vec3(0.88)));
  vec3 sat = mix(vec3(luma), lifted, 1.24);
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
uniform float uStep;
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

  // 沿流場方向大幅拉伸水彩筆觸橢圓（隨解析度自適應步距，高解析圖依然呈現飽滿揮灑筆觸）
  float alpha = 0.75;
  float aAxis = uRadius * (alpha + aniso) / alpha;
  float bAxis = uRadius * alpha / (alpha + aniso);
  mat2 SR = mat2(c / aAxis, -s / bAxis, s / aAxis, c / bAxis);

  vec4 m[8];
  vec3 sq[8];
  for (int k = 0; k < 8; k++) { m[k] = vec4(0.0); sq[k] = vec3(0.0); }

  int maxR = int(ceil(uRadius * 1.55));
  const float zeta = 2.0 / 3.0;
  const float zeroCross = 0.58;
  const float sinZero = sin(zeroCross);
  const float eta = (zeta + cos(zeroCross)) / (sinZero * sinZero);
  vec2 stepUv = uTexel * uStep;

  for (int j = -8; j <= 8; j++) {
    if (abs(j) > maxR) continue;
    for (int i = -8; i <= 8; i++) {
      if (abs(i) > maxR) continue;
      vec2 v = SR * vec2(float(i), float(j));
      float d2 = dot(v, v);
      if (d2 > 1.0) continue;

      vec3 col = texture(uTex, clamp(vUv + vec2(float(i), float(j)) * stepUv, 0.0, 1.0)).rgb;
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
uniform float uStep;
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
  // 0. 濕畫法紙面微暈染擾動（讓數位銳直線轉為手繪水彩滲紙微弧）
  float refScale = 860.0 / max(max(uRes.x, uRes.y), 1.0);
  vec2 px = vUv * uRes * refScale;
  float paper = washiPaper(px);
  float paperDx = washiPaper(px + vec2(2.0, 0.0)) - paper;
  float paperDy = washiPaper(px + vec2(0.0, 2.0)) - paper;
  vec2 wetUv = clamp(vUv + vec2(paperDx, paperDy) * uTexel * (3.2 * uStep), 0.0, 1.0);

  vec4 wC = texture(uWash, wetUv);
  vec3 bC = texture(uWashBlur, wetUv).rgb;
  float alpha = texture(uWash, vUv).a;
  float skin = skinMask(wC.rgb);

  // 1. 水彩層次柔化＋顯著邊緣顏料沉澱（Coffee-Ring Backrun：色塊交界自然積聚濃彩水痕）
  vec3 diff = wC.rgb - bC;
  float edgePool = clamp(length(diff) * 4.2, 0.0, 1.0);
  vec3 deepEdge = pow(clamp(wC.rgb, 0.0, 1.0), vec3(1.38)) * 0.82;
  vec3 pigment = mix(wC.rgb, deepEdge, edgePool * (0.72 - skin * 0.35));

  // 2. 300gsm 冷壓和紙明顯凹凸肌理＋礦物顏料沉澱（Granulation）
  float tooth = (paper - 0.5) * 0.22;
  float luma = dot(pigment, vec3(0.2126, 0.7152, 0.0722));
  float gran = tooth * (1.0 - skin * 0.62) * (0.42 + 0.85 * (1.0 - luma));
  vec3 watercolor = clamp(pigment - vec3(gran, gran * 0.94, gran * 0.80), 0.0, 1.0);
  // 亮部透出暖米棉紙底色，呈現真正透明水彩「留白借紙」感
  vec3 paperTint = vec3(0.985, 0.968, 0.925);
  watercolor = mix(watercolor, watercolor * paperTint, 0.45 + 0.35 * smoothstep(0.65, 0.98, luma));

  // 3. 僅於「水彩平滑層 uWash」執行法線方向 FDoG（徹底根除原圖噪點、碎繡與雜亂短線！）
  vec4 t = texture(uTensor, wetUv);
  float jxx = t.x, jxy = t.y, jyy = t.z;
  float td = jxx - jyy;
  float disc = sqrt(max(0.0, td * td + 4.0 * jxy * jxy));
  float aniso = (jxx + jyy > 1e-6) ? clamp(disc / (jxx + jyy), 0.0, 1.0) : 0.0;
  float phi = 0.5 * atan(2.0 * jxy, td); // 梯度法線角
  vec2 nDir = vec2(cos(phi), sin(phi)) * uTexel * (1.25 * uStep);

  float gSmall = 0.0, gLarge = 0.0, wS = 0.0, wL = 0.0;
  for (int k = -4; k <= 4; k++) {
    float fk = float(k);
    vec3 sCol = texture(uWash, clamp(wetUv + nDir * fk, 0.0, 1.0)).rgb;
    float sl = dot(sCol, vec3(0.2126, 0.7152, 0.0722));
    float ws = exp(-0.5 * (fk * fk) / 1.35);
    float wl = exp(-0.5 * (fk * fk) / 5.2);
    gSmall += sl * ws; wS += ws;
    gLarge += sl * wl; wL += wl;
  }
  float dog = max(0.0, (gLarge / wL) - (gSmall / wS));

  // 主色塊大結構交界（只保留強烈主結構跳躍，濾除碎微紋理）
  vec3 cPlus = texture(uWash, clamp(wetUv + nDir * 1.5, 0.0, 1.0)).rgb;
  vec3 cMinus = texture(uWash, clamp(wetUv - nDir * 1.5, 0.0, 1.0)).rgb;
  float colJump = smoothstep(0.16, 0.45, length(cPlus - cMinus));

  // 嚴格各向異性門檻（只沿長程連貫流場起筆，杜絕短亂線）
  float flowGate = smoothstep(0.28, 0.72, aniso);
  float rawRidge = max(dog * 3.4, colJump * 0.48) * flowGate;
  float faceSuppress = 1.0 - skin * 0.85;
  float goldRaw = smoothstep(0.12, 0.30, rawRidge * faceSuppress) * alpha;

  // 角色透明外輪廓俐落單線描金
  float aP = texture(uWash, clamp(vUv + nDir * 1.3, 0.0, 1.0)).a;
  float aM = texture(uWash, clamp(vUv - nDir * 1.3, 0.0, 1.0)).a;
  float silEdge = smoothstep(0.20, 0.75, abs(aP - aM)) * alpha * (1.0 - skin * 0.45) * 0.90;

  oWash = vec4(watercolor, alpha);
  oGold = vec4(clamp(max(goldRaw, silEdge), 0.0, 1.0), cos(phi) * 0.5 + 0.5, sin(phi) * 0.5 + 0.5, paper);
}`;

const FS_GOLD_FLOW = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uGold;
uniform vec2 uTexel;
uniform float uStep;
out vec4 oCol;

void main() {
  // Kang et al. 切線流場積分（Flow-Aligned LIC）：沿筆觸切線平滑串接金線、自動消滅孤立雜點與毛躁碎線
  vec4 c0 = texture(uGold, vUv);
  vec2 nDir = normalize((c0.gb * 2.0 - 1.0) + vec2(1e-5));
  vec2 tDir = vec2(-nDir.y, nDir.x) * uTexel * (1.45 * uStep);

  float acc = 0.0, wSum = 0.0;
  for (int k = -5; k <= 5; k++) {
    float fk = float(k);
    float w = exp(-0.5 * (fk * fk) / 6.5);
    vec4 s = texture(uGold, clamp(vUv + tDir * fk, 0.0, 1.0));
    // 僅與方向一致之鄰近脊線串接，防止垂直雜線互相污染
    vec2 sn = normalize((s.gb * 2.0 - 1.0) + vec2(1e-5));
    float align = abs(dot(nDir, sn));
    float wk = w * smoothstep(0.45, 0.85, align);
    acc += s.r * wk;
    wSum += wk;
  }
  float flowVal = acc / max(wSum, 1e-5);
  // 俐落收邊：長連貫主金線飽滿浮現，短斷雜訊自動歸零
  float cleanGold = smoothstep(0.24, 0.48, flowVal);
  oCol = vec4(cleanGold, c0.g, c0.b, c0.a);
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
      goldFlow: linkProgram(gl, VS, FS_GOLD_FLOW),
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
    const goldClean = makeTarget(gl, w, h);

    // 多重輸出 FBO（同時寫入 wash 與 gold）
    const mrtFbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, mrtFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, wash.tex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, gold.tex, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    this.targets = { prep, tA, tB, kA, kB, wash, gold, goldClean, mrt: { fbo: mrtFbo } };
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
    const { prep, tA, tB, kA, kB, gold, goldClean, mrt } = this.targets;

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

    // 隨解析度自適應物理筆刷尺度（確保 1800px 高解析成圖依然擁有飽滿水彩筆觸與醒目描金線）
    const scaleStep = Math.max(1.0, Math.min(outW, outH) / 560.0);

    // Pass 3: 各向異性桑原濾波 × 3 輪（大幅強化流場水彩揮灑感，徹底脫離原圖數位噪點）
    gl.useProgram(this.progs.kuwahara);
    gl.uniform1i(gl.getUniformLocation(this.progs.kuwahara, 'uTex'), 0);
    gl.uniform1i(gl.getUniformLocation(this.progs.kuwahara, 'uTensor'), 1);
    gl.uniform2f(gl.getUniformLocation(this.progs.kuwahara, 'uTexel'), tx, ty);
    gl.uniform1f(gl.getUniformLocation(this.progs.kuwahara, 'uStep'), scaleStep);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, tA.tex);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, prep.tex);
    gl.uniform1f(gl.getUniformLocation(this.progs.kuwahara, 'uRadius'), 6.0);
    this._draw(this.progs.kuwahara, kA.fbo, outW, outH);

    gl.bindTexture(gl.TEXTURE_2D, kA.tex);
    gl.uniform1f(gl.getUniformLocation(this.progs.kuwahara, 'uRadius'), 5.2);
    this._draw(this.progs.kuwahara, kB.fbo, outW, outH);

    gl.bindTexture(gl.TEXTURE_2D, kB.tex);
    gl.uniform1f(gl.getUniformLocation(this.progs.kuwahara, 'uRadius'), 4.2);
    this._draw(this.progs.kuwahara, kA.fbo, outW, outH);

    // Wash 寬距模糊（產生肉眼清晰可見的水彩邊緣濃彩積色 Backrun）
    gl.useProgram(this.progs.blur);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, kA.tex);
    gl.uniform2f(gl.getUniformLocation(this.progs.blur, 'uDir'), tx * 3.8 * scaleStep, 0);
    this._draw(this.progs.blur, kB.fbo, outW, outH);
    gl.bindTexture(gl.TEXTURE_2D, kB.tex);
    gl.uniform2f(gl.getUniformLocation(this.progs.blur, 'uDir'), 0, ty * 3.8 * scaleStep);
    this._draw(this.progs.blur, tB.fbo, outW, outH);

    // Pass 4: 水彩顏料沉澱＋300gsm 冷壓和紙顆粒＋自適應寬距 FDoG 金繕脊線＋金箔砂子
    gl.useProgram(this.progs.wcGold);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, kA.tex);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tB.tex);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, prep.tex);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, tA.tex);
    gl.uniform1i(gl.getUniformLocation(this.progs.wcGold, 'uWash'), 0);
    gl.uniform1i(gl.getUniformLocation(this.progs.wcGold, 'uWashBlur'), 1);
    gl.uniform1i(gl.getUniformLocation(this.progs.wcGold, 'uOrig'), 2);
    gl.uniform1i(gl.getUniformLocation(this.progs.wcGold, 'uTensor'), 3);
    gl.uniform2f(gl.getUniformLocation(this.progs.wcGold, 'uTexel'), tx, ty);
    gl.uniform2f(gl.getUniformLocation(this.progs.wcGold, 'uRes'), outW, outH);
    gl.uniform1f(gl.getUniformLocation(this.progs.wcGold, 'uStep'), scaleStep);
    this._draw(this.progs.wcGold, mrt.fbo, outW, outH);

    // Pass 4.5: 切線流場積分清洗金線（消除毛躁碎點，串接成俐落連續的書法描金筆觸）
    gl.useProgram(this.progs.goldFlow);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, gold.tex);
    gl.uniform1i(gl.getUniformLocation(this.progs.goldFlow, 'uGold'), 0);
    gl.uniform2f(gl.getUniformLocation(this.progs.goldFlow, 'uTexel'), tx, ty);
    gl.uniform1f(gl.getUniformLocation(this.progs.goldFlow, 'uStep'), scaleStep);
    this._draw(this.progs.goldFlow, goldClean.fbo, outW, outH);

    this.hasBaked = true;
    this.renderComposite(this.lightPos[0], this.lightPos[1]);
    return { totalMs: performance.now() - t0, width: outW, height: outH };
  }

  renderComposite(lx = 0.32, ly = 0.72) {
    if (!this.hasBaked || !this.targets) return;
    this.lightPos = [lx, ly];
    const gl = this.gl;
    const { wash, goldClean } = this.targets;
    gl.useProgram(this.progs.comp);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, wash.tex);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, goldClean.tex);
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
