/**
 * 純數學藝術工坊 GLSL ES 3.00 著色器集合
 * 抽離自 TriGpuEngine 以維持單模組 300 行內之高內聚架構
 */

export const VS_QUAD = `#version 300 es
out vec2 vUv;
void main() {
  const vec2 p[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
  vUv = p[gl_VertexID] * 0.5 + 0.5;
  gl_Position = vec4(p[gl_VertexID], 0.0, 1.0);
}`;

export const FS_PREP = `#version 300 es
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

export const FS_DIFFUSE = `#version 300 es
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

export const FS_ISOPOSTER = `#version 300 es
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

export const FS_LENTICULAR = `#version 300 es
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

export const VS_BSP = `#version 300 es
layout(location = 0) in vec2 aPos;
layout(location = 1) in vec3 aCol;
uniform vec2 uRes;
out vec3 vCol;
void main() {
  vec2 ndc = (aPos / uRes) * 2.0 - 1.0;
  gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);
  vCol = aCol;
}`;

export const FS_BSP = `#version 300 es
precision mediump float;
in vec3 vCol;
out vec4 oCol;
void main() { oCol = vec4(vCol, 1.0); }`;
