// Standalone 3D Object Preview Renderer for Exoplane's Object Viewer.
// Renders ONLY the selected MeshHandle (plus an optional subtle y=0 reference plane)
// using Exoplane's exact vertex layout, in-place animations, bioluminescent lighting,
// HDR bloom, and ACES filmic tonemapping. WebGPU-first with an identical WebGL2 fallback.

import { mat4PerspectiveZO, mat4LookAt, mat4Mul } from '../math.js';
import { ANIM_MODE } from '../world/mesh-handle.js';

// ---------------- Shared WGSL Shaders (WebGPU) ----------------

const VIEWER_WGSL = /* wgsl */ `
struct ViewerUniforms {
  viewProj: mat4x4<f32>,
  cameraPos: vec4<f32>,      // xyz = eye, w = time
  objectColor: vec4<f32>,    // rgb = linear tint, w = glowStrength
  sunDirAndNight: vec4<f32>, // xyz = dir to key light, w = nightFactor (0=day, 1=night)
  skyAmbient: vec4<f32>,     // rgb = ambientSky, w = animMode (f32)
  groundAmbient: vec4<f32>,  // rgb = ambientGround, w = flapFast (0 or 1)
  backdropA: vec4<f32>,      // rgb = studio center tint, w = groundRadius
  backdropB: vec4<f32>,      // rgb = studio edge tint, w = refPlaneY
};

@group(0) @binding(0) var<uniform> u: ViewerUniforms;

// 1. Studio Backdrop
struct BgVSOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs_bg(@builtin(vertex_index) vid: u32) -> BgVSOut {
  let verts = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>( 3.0, -1.0),
    vec2<f32>(-1.0,  3.0)
  );
  let p = verts[vid];
  var out: BgVSOut;
  out.pos = vec4<f32>(p, 0.9999, 1.0);
  out.uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  return out;
}

@fragment
fn fs_bg(in: BgVSOut) -> @location(0) vec4<f32> {
  let centered = (in.uv - vec2<f32>(0.5, 0.48)) * vec2<f32>(1.45, 1.45);
  let r = clamp(length(centered), 0.0, 1.2);
  let grad = smoothstep(0.0, 1.15, r);
  var col = mix(u.backdropA.rgb, u.backdropB.rgb, grad);
  // Subtle horizon lift in lower third
  let low = smoothstep(0.55, 1.0, in.uv.y) * 0.08;
  col = col + u.backdropA.rgb * low;
  return vec4<f32>(col, 1.0);
}

// 2. Subtle Reference Ground / Waterline Disc at y = refPlaneY
struct GridVSOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) localXZ: vec2<f32>,
};

@vertex
fn vs_ground(@builtin(vertex_index) vid: u32) -> GridVSOut {
  let corners = array<vec2<f32>, 6>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>( 1.0, -1.0),
    vec2<f32>( 1.0,  1.0),
    vec2<f32>(-1.0, -1.0),
    vec2<f32>( 1.0,  1.0),
    vec2<f32>(-1.0,  1.0)
  );
  let c = corners[vid];
  let rad = u.backdropA.w;
  let wx = c.x * rad;
  let wz = c.y * rad;
  let wy = u.backdropB.w;
  var out: GridVSOut;
  out.pos = u.viewProj * vec4<f32>(wx, wy, wz, 1.0);
  out.localXZ = vec2<f32>(wx, wz);
  return out;
}

@fragment
fn fs_ground(in: GridVSOut) -> @location(0) vec4<f32> {
  let rad = max(u.backdropA.w, 0.5);
  let d = length(in.localXZ);
  if (d > rad) {
    discard;
  }
  let normD = d / rad;
  let edgeFade = 1.0 - smoothstep(0.42, 1.0, normD);

  // Subtle radial rings + axes
  let ringFreq = 3.0;
  let ringPhase = fract(normD * ringFreq);
  let ringDist = min(ringPhase, 1.0 - ringPhase);
  let ringLine = 1.0 - smoothstep(0.0, 0.045, ringDist);

  let axisWidth = rad * 0.008;
  let axisX = 1.0 - smoothstep(0.0, axisWidth, abs(in.localXZ.x));
  let axisZ = 1.0 - smoothstep(0.0, axisWidth, abs(in.localXZ.y));
  let axisLine = max(axisX, axisZ) * 0.55;

  let lineMask = max(ringLine * 0.65, axisLine);
  let baseTint = mix(vec3<f32>(0.16, 0.30, 0.42), vec3<f32>(0.08, 0.22, 0.30), u.sunDirAndNight.w);
  let lineTint = mix(vec3<f32>(0.36, 0.85, 0.82), vec3<f32>(0.22, 0.72, 0.74), u.sunDirAndNight.w);
  let col = mix(baseTint, lineTint, lineMask);
  let alpha = (0.09 + lineMask * 0.28) * edgeFade;
  return vec4<f32>(col, alpha);
}

// 3. Exoplane Object Mesh Shader (matches src/shaders/instances.wgsl.js)
struct MeshVSIn {
  @location(0) pos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) glowAnim: vec2<f32>,
};

struct MeshVSOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) glowInfo: vec3<f32>, // x = glowMask, y = glowStrength, z = rootAO
};

@vertex
fn vs_mesh(v: MeshVSIn) -> MeshVSOut {
  let t = u.cameraPos.w;
  let animMode = u32(u.skyAmbient.w + 0.5);
  let aw = v.glowAnim.y;
  var localP = v.pos;
  var localN = v.normal;

  // In-place animation mirrors src/shaders/instances.wgsl.js without translating out of frame
  if (animMode == 1u) {
    // WIND_SWAY
    localP.x = localP.x + sin(t * 1.9) * 0.18 * aw;
    localP.z = localP.z + cos(t * 1.4) * 0.14 * aw;
  } else if (animMode == 2u) {
    // CEILING_SWAY
    localP.x = localP.x + sin(t * 1.35) * 0.24 * aw;
    localP.z = localP.z + cos(t * 1.05) * 0.18 * aw;
  } else if (animMode == 3u || animMode == 7u) {
    // HOVER_PULSE / STATEFUL_FLOAT
    let pulse = sin(t * 2.5);
    localP.x = localP.x * (1.0 + pulse * 0.14 * aw);
    localP.z = localP.z * (1.0 + pulse * 0.14 * aw);
    localP.y = localP.y * (1.0 - pulse * 0.07 * aw) + sin(t * 1.5) * 0.10;
  } else if (animMode == 4u || animMode == 6u) {
    // ORBIT_FLAP / STATEFUL_WING
    let flapFreq = select(5.2, 15.0, u.groundAmbient.w > 0.5);
    localP.y = localP.y + sin(t * flapFreq) * 0.38 * aw + sin(t * 1.8) * 0.06;
  } else if (animMode == 5u) {
    // SPORE_DRIFT
    localP.x = localP.x + sin(t * 1.3) * 0.12;
    localP.y = localP.y + sin(t * 1.9) * 0.16;
    localP.z = localP.z + cos(t * 1.1) * 0.12;
  } else if (animMode == 8u || animMode == 9u) {
    // SWIM_ORBIT / STATEFUL_SWIM
    localP.x = localP.x + sin(t * 5.8 - localP.z * 2.1) * 0.26 * aw;
  } else if (animMode == 10u) {
    // SURFACE_PULSE
    let p1 = sin(t * 2.4);
    localP.x = localP.x * (1.0 + p1 * 0.11 * aw);
    localP.z = localP.z * (1.0 + p1 * 0.11 * aw);
    localP.y = localP.y * (1.0 + p1 * 0.09 * aw);
  } else if (animMode == 11u) {
    // WIND_STREAK
    localP.z = localP.z + sin(t * 6.5) * 0.22 * aw;
    localP.x = localP.x + sin(t * 4.2 + localP.z * 1.4) * 0.08 * aw;
  } else if (animMode == 12u) {
    // GRAV_FLOAT
    localP.y = localP.y + sin(t * 1.65) * 0.22 * aw;
    let tilt = sin(t * 0.9) * 0.14 * aw;
    let cx = localP.x * cos(tilt) - localP.y * sin(tilt);
    let cy = localP.x * sin(tilt) + localP.y * cos(tilt);
    localP.x = cx;
    localP.y = cy;
  } else if (animMode == 13u) {
    // EMBER_FALL
    localP.y = localP.y + sin(t * 2.1) * 0.18;
    localP.x = localP.x + cos(t * 1.7) * 0.12;
    localP.z = localP.z + sin(t * 1.4) * 0.12;
  } else if (animMode == 14u) {
    // ASTRAL_DRIFT
    let bob = sin(t * 1.35) * 0.18;
    if (aw > 0.30 && aw < 0.62) {
      let spin = t * 0.90;
      let cs = cos(spin);
      let sn = sin(spin);
      localP = vec3<f32>(localP.x * cs + localP.z * sn, localP.y + bob * 0.40, -localP.x * sn + localP.z * cs);
      localN = vec3<f32>(localN.x * cs + localN.z * sn, localN.y, -localN.x * sn + localN.z * cs);
    } else if (aw >= 0.62 && aw < 0.88) {
      let spin = -t * 0.55;
      let cs = cos(spin);
      let sn = sin(spin);
      let tilt = sin(t * 0.85) * 0.12;
      let ct = cos(tilt);
      let st = sin(tilt);
      let rp = vec3<f32>(localP.x * cs + localP.z * sn, localP.y, -localP.x * sn + localP.z * cs);
      let rn = vec3<f32>(localN.x * cs + localN.z * sn, localN.y, -localN.x * sn + localN.z * cs);
      localP = vec3<f32>(rp.x, rp.y * ct - rp.z * st + bob * 0.55, rp.y * st + rp.z * ct);
      localN = vec3<f32>(rn.x, rn.y * ct - rn.z * st, rn.y * st + rn.z * ct);
    } else if (aw >= 0.88) {
      let breath = sin(t * 1.85 + localP.y * 0.32);
      localP.x = localP.x * (1.0 + breath * 0.09);
      localP.z = localP.z * (1.0 + breath * 0.09);
      localP.y = localP.y + breath * 0.18 + bob;
    } else {
      localP.y = localP.y + bob * 0.72;
    }
  } else if (animMode == 15u) {
    // VOLTAIC_ARC
    if (aw > 0.02) {
      let snapT = floor(t * 24.0);
      let jx = sin(snapT * 19.7 + localP.y * 3.8) * 0.14 * aw;
      let jz = cos(snapT * 23.3 + localP.y * 4.3) * 0.14 * aw;
      let arcW = 0.80 + 0.36 * abs(sin(snapT * 11.3));
      localP.x = localP.x * arcW + jx;
      localP.z = localP.z * arcW + jz;
    }
  }

  let rootShade = clamp(abs(v.pos.y) * 0.55 + 0.28, 0.22, 1.0);
  var out: MeshVSOut;
  out.clipPos = u.viewProj * vec4<f32>(localP, 1.0);
  out.worldPos = localP;
  out.normal = normalize(localN);
  out.glowInfo = vec3<f32>(v.glowAnim.x, u.objectColor.w, rootShade);
  return out;
}

@fragment
fn fs_mesh(in: MeshVSOut, @builtin(front_facing) isFront: bool) -> @location(0) vec4<f32> {
  let nrm = normalize(select(-in.normal, in.normal, isFront));
  let toCam = u.cameraPos.xyz - in.worldPos;
  let dist = length(toCam);
  let viewDir = -toCam / max(dist, 0.001);

  let night = u.sunDirAndNight.w;
  let sunDir = normalize(u.sunDirAndNight.xyz);
  let fillDir = normalize(vec3<f32>(-sunDir.x * 0.8, 0.35, -sunDir.z * 0.8));

  let wrap = max(0.0, (dot(nrm, sunDir) + 0.38) / 1.38);
  let fillWrap = max(0.0, (dot(nrm, fillDir) + 0.35) / 1.35);
  let backlit = pow(max(1e-5, dot(viewDir, sunDir)), 3.2) * 0.34;

  let hvRaw = sunDir - viewDir;
  let halfVec = hvRaw / max(length(hvRaw), 1e-4);
  let spec = pow(max(1e-5, dot(nrm, halfVec)), 44.0) * 0.58 * mix(1.0, 0.32, night);

  let objColor = u.objectColor.rgb;
  let fresnel = pow(max(1e-5, 1.0 - abs(dot(nrm, -viewDir))), 2.8);
  let rimTint = mix(objColor * 0.55 + vec3<f32>(0.22, 0.44, 0.56) * 0.45, objColor * 0.72 + vec3<f32>(0.08, 0.20, 0.34) * 0.28, night);
  let rim = rimTint * fresnel * 0.44;

  let hemiT = nrm.y * 0.5 + 0.5;
  let ambient = mix(u.groundAmbient.rgb * 1.15, u.skyAmbient.rgb, hemiT) * 0.76;

  let rootAO = in.glowInfo.z;
  let baseAlbedo = objColor * (0.34 + 0.66 * rootAO);

  let sunTint = mix(vec3<f32>(0.96, 0.97, 1.0), vec3<f32>(0.26, 0.36, 0.56), night);
  let fillTint = mix(vec3<f32>(0.34, 0.48, 0.62), vec3<f32>(0.10, 0.16, 0.28), night);
  let directTerm = sunTint * (wrap * mix(1.28, 0.42, night) + backlit * mix(1.0, 0.3, night))
                 + fillTint * (fillWrap * 0.36);

  let baseLit = baseAlbedo * (directTerm + ambient) + sunTint * spec + rim;

  // Saturated hue-preserving bioluminescent glow (exact match to instances.wgsl.js)
  let glowMask = pow(max(1e-5, in.glowInfo.x), 2.15);
  let pulse = 0.88 + 0.12 * sin(u.cameraPos.w * 2.0 + in.worldPos.x * 0.35);
  let nightLift = 1.0 + night * 0.42;
  let glowIntensity = min(in.glowInfo.y, 2.6) * 0.66 * nightLift;
  let vividTint = pow(max(objColor, vec3<f32>(0.02)), vec3<f32>(1.18));
  let emissive = vividTint * (glowMask * glowIntensity * pulse);

  let color = baseLit * (1.0 - glowMask * 0.36) + emissive;
  return vec4<f32>(color, 1.0);
}
`;

const VIEWER_POST_WGSL = /* wgsl */ `
struct PostParams {
  stepAndThresh: vec4<f32>, // xy = texel step, z = bright threshold, w = bloom strength
};

@group(0) @binding(0) var<uniform> post: PostParams;
@group(0) @binding(1) var srcTex: texture_2d<f32>;
@group(0) @binding(2) var bloomTex: texture_2d<f32>;
@group(0) @binding(3) var linSampler: sampler;

struct PostVSOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs_post(@builtin(vertex_index) vid: u32) -> PostVSOut {
  let verts = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>( 3.0, -1.0),
    vec2<f32>(-1.0,  3.0)
  );
  let p = verts[vid];
  var out: PostVSOut;
  out.pos = vec4<f32>(p, 0.0, 1.0);
  out.uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  return out;
}

@fragment
fn fs_bright(in: PostVSOut) -> @location(0) vec4<f32> {
  let c = textureSample(srcTex, linSampler, in.uv).rgb;
  let lum = dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
  let thresh = post.stepAndThresh.z;
  let soft = clamp((lum - thresh + 0.30) / 0.65, 0.0, 1.0);
  let contrib = max(0.0, lum - thresh) + soft * soft * 0.16;
  let outCol = c * (contrib / max(lum, 0.001));
  return vec4<f32>(min(outCol, vec3<f32>(5.0)), 1.0);
}

@fragment
fn fs_blur(in: PostVSOut) -> @location(0) vec4<f32> {
  let step = post.stepAndThresh.xy;
  let weights = array<f32, 5>(0.227027, 0.1945946, 0.1216216, 0.054054, 0.016216);
  var acc = textureSample(srcTex, linSampler, in.uv).rgb * weights[0];
  for (var i: i32 = 1; i < 5; i = i + 1) {
    let off = step * f32(i);
    acc = acc + textureSample(srcTex, linSampler, in.uv + off).rgb * weights[i];
    acc = acc + textureSample(srcTex, linSampler, in.uv - off).rgb * weights[i];
  }
  return vec4<f32>(acc, 1.0);
}

fn acesFilm(x: vec3<f32>) -> vec3<f32> {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

@fragment
fn fs_composite(in: PostVSOut) -> @location(0) vec4<f32> {
  var hdr = textureSample(srcTex, linSampler, in.uv).rgb;
  let bloom = textureSample(bloomTex, linSampler, in.uv).rgb;
  hdr = hdr + bloom * post.stepAndThresh.w;
  hdr = hdr * 1.08;
  var mapped = acesFilm(hdr);
  mapped = pow(max(mapped, vec3<f32>(1e-5)), vec3<f32>(1.0 / 2.2));
  let dither = (fract(sin(dot(in.pos.xy, vec2<f32>(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  return vec4<f32>(clamp(mapped + dither, vec3<f32>(0.0), vec3<f32>(1.0)), 1.0);
}
`;

// ---------------- Identical GLSL Shaders (WebGL2 Fallback) ----------------

const GL_BG_VS = `#version 300 es
out vec2 vUv;
void main() {
  vec2 pos[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
  vec2 p = pos[gl_VertexID];
  gl_Position = vec4(p, 0.9999, 1.0);
  vUv = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
}`;

const GL_BG_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform vec3 uBackdropA;
uniform vec3 uBackdropB;
out vec4 fragColor;
vec3 acesFilm(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
void main() {
  vec2 centered = (vUv - vec2(0.5, 0.48)) * 1.45;
  float grad = smoothstep(0.0, 1.15, clamp(length(centered), 0.0, 1.2));
  vec3 col = mix(uBackdropA, uBackdropB, grad);
  col += uBackdropA * smoothstep(0.55, 1.0, vUv.y) * 0.08;
  vec3 mapped = pow(max(acesFilm(col * 1.08), vec3(1e-5)), vec3(1.0 / 2.2));
  fragColor = vec4(mapped, 1.0);
}`;

const GL_GROUND_VS = `#version 300 es
uniform mat4 uViewProj;
uniform float uRadius;
uniform float uPlaneY;
out vec2 vLocalXZ;
void main() {
  vec2 c[6] = vec2[6](
    vec2(-1.0, -1.0), vec2(1.0, -1.0), vec2(1.0, 1.0),
    vec2(-1.0, -1.0), vec2(1.0, 1.0), vec2(-1.0, 1.0)
  );
  vec2 p = c[gl_VertexID] * uRadius;
  vLocalXZ = p;
  gl_Position = uViewProj * vec4(p.x, uPlaneY, p.y, 1.0);
}`;

const GL_GROUND_FS = `#version 300 es
precision highp float;
in vec2 vLocalXZ;
uniform float uRadius;
uniform float uNight;
out vec4 fragColor;
void main() {
  float rad = max(uRadius, 0.5);
  float d = length(vLocalXZ);
  if (d > rad) discard;
  float normD = d / rad;
  float edgeFade = 1.0 - smoothstep(0.42, 1.0, normD);
  float ringPhase = fract(normD * 3.0);
  float ringLine = 1.0 - smoothstep(0.0, 0.045, min(ringPhase, 1.0 - ringPhase));
  float axisW = rad * 0.008;
  float axisLine = max(1.0 - smoothstep(0.0, axisW, abs(vLocalXZ.x)), 1.0 - smoothstep(0.0, axisW, abs(vLocalXZ.y))) * 0.55;
  float lineMask = max(ringLine * 0.65, axisLine);
  vec3 baseTint = mix(vec3(0.16, 0.30, 0.42), vec3(0.08, 0.22, 0.30), uNight);
  vec3 lineTint = mix(vec3(0.36, 0.85, 0.82), vec3(0.22, 0.72, 0.74), uNight);
  vec3 col = pow(max(mix(baseTint, lineTint, lineMask), vec3(1e-5)), vec3(1.0 / 2.2));
  fragColor = vec4(col, (0.09 + lineMask * 0.28) * edgeFade);
}`;

const GL_MESH_VS = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aGlowAnim;
uniform mat4 uViewProj;
uniform float uTime;
uniform int uAnimMode;
uniform float uFlapFast;
uniform float uGlowStrength;
out vec3 vWorldPos;
out vec3 vNormal;
out vec3 vGlowInfo;
void main() {
  vec3 p = aPos;
  vec3 n = aNormal;
  float aw = aGlowAnim.y;
  float t = uTime;
  if (uAnimMode == 1) {
    p.x += sin(t * 1.9) * 0.18 * aw;
    p.z += cos(t * 1.4) * 0.14 * aw;
  } else if (uAnimMode == 2) {
    p.x += sin(t * 1.35) * 0.24 * aw;
    p.z += cos(t * 1.05) * 0.18 * aw;
  } else if (uAnimMode == 3 || uAnimMode == 7) {
    float pulse = sin(t * 2.5);
    p.x *= (1.0 + pulse * 0.14 * aw);
    p.z *= (1.0 + pulse * 0.14 * aw);
    p.y = p.y * (1.0 - pulse * 0.07 * aw) + sin(t * 1.5) * 0.10;
  } else if (uAnimMode == 4 || uAnimMode == 6) {
    float freq = uFlapFast > 0.5 ? 15.0 : 5.2;
    p.y += sin(t * freq) * 0.38 * aw + sin(t * 1.8) * 0.06;
  } else if (uAnimMode == 5) {
    p.x += sin(t * 1.3) * 0.12;
    p.y += sin(t * 1.9) * 0.16;
    p.z += cos(t * 1.1) * 0.12;
  } else if (uAnimMode == 8 || uAnimMode == 9) {
    p.x += sin(t * 5.8 - p.z * 2.1) * 0.26 * aw;
  } else if (uAnimMode == 10) {
    float p1 = sin(t * 2.4);
    p.x *= (1.0 + p1 * 0.11 * aw);
    p.z *= (1.0 + p1 * 0.11 * aw);
    p.y *= (1.0 + p1 * 0.09 * aw);
  } else if (uAnimMode == 11) {
    p.z += sin(t * 6.5) * 0.22 * aw;
    p.x += sin(t * 4.2 + p.z * 1.4) * 0.08 * aw;
  } else if (uAnimMode == 12) {
    p.y += sin(t * 1.65) * 0.22 * aw;
    float tilt = sin(t * 0.9) * 0.14;
    float cx = p.x * cos(tilt) - p.y * sin(tilt);
    float cy = p.x * sin(tilt) + p.y * cos(tilt);
    p.x = cx;
    p.y = cy;
  } else if (uAnimMode == 13) {
    p.y += sin(t * 2.1) * 0.18;
    p.x += cos(t * 1.7) * 0.12;
    p.z += sin(t * 1.4) * 0.12;
  } else if (uAnimMode == 14) {
    float bob = sin(t * 1.35) * 0.18;
    if (aw > 0.30 && aw < 0.62) {
      float spin = t * 0.90;
      float cs = cos(spin);
      float sn = sin(spin);
      p = vec3(p.x * cs + p.z * sn, p.y + bob * 0.40, -p.x * sn + p.z * cs);
      n = vec3(n.x * cs + n.z * sn, n.y, -n.x * sn + n.z * cs);
    } else if (aw >= 0.62 && aw < 0.88) {
      float spin = -t * 0.55;
      float cs = cos(spin);
      float sn = sin(spin);
      float tilt = sin(t * 0.85) * 0.12;
      float ct = cos(tilt);
      float st = sin(tilt);
      vec3 rp = vec3(p.x * cs + p.z * sn, p.y, -p.x * sn + p.z * cs);
      vec3 rn = vec3(n.x * cs + n.z * sn, n.y, -n.x * sn + n.z * cs);
      p = vec3(rp.x, rp.y * ct - rp.z * st + bob * 0.55, rp.y * st + rp.z * ct);
      n = vec3(rn.x, rn.y * ct - rn.z * st, rn.y * st + rn.z * ct);
    } else if (aw >= 0.88) {
      float breath = sin(t * 1.85 + p.y * 0.32);
      p.x *= (1.0 + breath * 0.09);
      p.z *= (1.0 + breath * 0.09);
      p.y += breath * 0.18 + bob;
    } else {
      p.y += bob * 0.72;
    }
  } else if (uAnimMode == 15) {
    if (aw > 0.02) {
      float snapT = floor(t * 24.0);
      float jx = sin(snapT * 19.7 + p.y * 3.8) * 0.14 * aw;
      float jz = cos(snapT * 23.3 + p.y * 4.3) * 0.14 * aw;
      float arcW = 0.80 + 0.36 * abs(sin(snapT * 11.3));
      p.x = p.x * arcW + jx;
      p.z = p.z * arcW + jz;
    }
  }
  float rootShade = clamp(abs(aPos.y) * 0.55 + 0.28, 0.22, 1.0);
  vWorldPos = p;
  vNormal = normalize(n);
  vGlowInfo = vec3(aGlowAnim.x, uGlowStrength, rootShade);
  gl_Position = uViewProj * vec4(p, 1.0);
}`;

const GL_MESH_FS = `#version 300 es
precision highp float;
in vec3 vWorldPos;
in vec3 vNormal;
in vec3 vGlowInfo;
uniform vec3 uCameraPos;
uniform float uTime;
uniform vec3 uObjectColor;
uniform vec3 uSunDir;
uniform float uNight;
uniform vec3 uSkyAmbient;
uniform vec3 uGroundAmbient;
out vec4 fragColor;
vec3 acesFilm(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
void main() {
  vec3 nrm = normalize(gl_FrontFacing ? vNormal : -vNormal);
  vec3 toCam = uCameraPos - vWorldPos;
  float dist = length(toCam);
  vec3 viewDir = -toCam / max(dist, 0.001);
  vec3 sunDir = normalize(uSunDir);
  vec3 fillDir = normalize(vec3(-sunDir.x * 0.8, 0.35, -sunDir.z * 0.8));

  float wrap = max(0.0, (dot(nrm, sunDir) + 0.38) / 1.38);
  float fillWrap = max(0.0, (dot(nrm, fillDir) + 0.35) / 1.35);
  float backlit = pow(max(1e-5, dot(viewDir, sunDir)), 3.2) * 0.34;

  vec3 hvRaw = sunDir - viewDir;
  vec3 halfVec = hvRaw / max(length(hvRaw), 1e-4);
  float spec = pow(max(1e-5, dot(nrm, halfVec)), 44.0) * 0.58 * mix(1.0, 0.32, uNight);

  float fresnel = pow(max(1e-5, 1.0 - abs(dot(nrm, -viewDir))), 2.8);
  vec3 rimTint = mix(uObjectColor * 0.55 + vec3(0.22, 0.44, 0.56) * 0.45, uObjectColor * 0.72 + vec3(0.08, 0.20, 0.34) * 0.28, uNight);
  vec3 rim = rimTint * fresnel * 0.44;

  vec3 ambient = mix(uGroundAmbient * 1.15, uSkyAmbient, nrm.y * 0.5 + 0.5) * 0.76;
  vec3 baseAlbedo = uObjectColor * (0.34 + 0.66 * vGlowInfo.z);

  vec3 sunTint = mix(vec3(0.96, 0.97, 1.0), vec3(0.26, 0.36, 0.56), uNight);
  vec3 fillTint = mix(vec3(0.34, 0.48, 0.62), vec3(0.10, 0.16, 0.28), uNight);
  vec3 directTerm = sunTint * (wrap * mix(1.28, 0.42, uNight) + backlit * mix(1.0, 0.3, uNight))
                  + fillTint * (fillWrap * 0.36);

  vec3 baseLit = baseAlbedo * (directTerm + ambient) + sunTint * spec + rim;

  float glowMask = pow(max(1e-5, vGlowInfo.x), 2.15);
  float pulse = 0.88 + 0.12 * sin(uTime * 2.0 + vWorldPos.x * 0.35);
  float nightLift = 1.0 + uNight * 0.42;
  float glowIntensity = min(vGlowInfo.y, 2.6) * 0.74 * nightLift;
  vec3 vividTint = pow(max(uObjectColor, vec3(0.02)), vec3(1.18));
  vec3 emissive = vividTint * (glowMask * glowIntensity * pulse);

  vec3 color = baseLit * (1.0 - glowMask * 0.36) + emissive;
  vec3 mapped = pow(max(acesFilm(color * 1.08), vec3(1e-5)), vec3(1.0 / 2.2));
  fragColor = vec4(mapped, 1.0);
}`;

function mat4PerspectiveGL(fovY, aspect, near, far) {
  const f = 1.0 / Math.tan(fovY * 0.5);
  const nf = 1.0 / (near - far);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = (far + near) * nf;
  m[11] = -1.0;
  m[14] = 2 * far * near * nf;
  return m;
}

export class ObjectViewerRenderer {
  constructor(canvas, meshRegistry) {
    this.canvas = canvas;
    this.meshRegistry = meshRegistry;
    this.backend = null; // 'webgpu' | 'webgl2'

    this.currentItem = null;
    this.color = [0.22, 0.88, 0.84];
    this.glow = 1.6;
    this.nightMode = false;
    this.animate = true;
    this.autoSpin = true;
    this.showGround = true;
    this.showFullBounds = false;

    // Camera orbit state
    this.azimuth = 0.65;
    this.elevation = 0.32;
    this.distance = 4.0;
    this.target = [0, 0.8, 0];
    this.goalAzimuth = 0.65;
    this.goalElevation = 0.32;
    this.goalDistance = 4.0;
    this.goalTarget = [0, 0.8, 0];
    this.minDistance = 0.5;
    this.maxDistance = 120.0;

    this._dragging = false;
    this._lastPtrX = 0;
    this._lastPtrY = 0;
    this._simTime = 0;
    this._lastTs = 0;
    this._rafId = 0;
    this._width = 1;
    this._height = 1;

    this._bindInteractions();
  }

  async init() {
    if (await this._tryInitWebGPU()) {
      this.backend = 'webgpu';
    } else if (this._tryInitWebGL2()) {
      this.backend = 'webgl2';
    } else {
      throw new Error('Neither WebGPU nor WebGL2 is available in this browser.');
    }

    this._resize();
    this._resizeObserver = new ResizeObserver(() => this._resize());
    this._resizeObserver.observe(this.canvas);
    this._startLoop();
    return this.backend;
  }

  async _tryInitWebGPU() {
    if (!navigator.gpu) return false;
    try {
      let adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (!adapter) adapter = await navigator.gpu.requestAdapter();
      if (!adapter) return false;

      const device = await adapter.requestDevice();
      device.addEventListener('uncapturederror', (e) => {
        console.error('Object Viewer WebGPU error:', e.error?.message || e.error);
      });

      const swapFormat = navigator.gpu.getPreferredCanvasFormat();

      device.pushErrorScope('validation');

      const mod = device.createShaderModule({ label: 'viewer-wgsl', code: VIEWER_WGSL });
      const postMod = device.createShaderModule({ label: 'viewer-post-wgsl', code: VIEWER_POST_WGSL });

      const [modInfo, postInfo] = await Promise.all([
        mod.getCompilationInfo(),
        postMod.getCompilationInfo(),
      ]);
      const shaderErrs = [...modInfo.messages, ...postInfo.messages].filter((m) => m.type === 'error');
      if (shaderErrs.length > 0) {
        await device.popErrorScope();
        console.error('Viewer WGSL compilation errors:', shaderErrs);
        return false;
      }

      const uniformBuffer = device.createBuffer({
        label: 'viewer-uniforms',
        size: 192, // 48 floats (mat4 + 8 vec4)
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });

      const bgl = device.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        ],
      });
      const viewerBG = device.createBindGroup({
        layout: bgl,
        entries: [{ binding: 0, resource: { buffer: uniformBuffer } }],
      });
      const pl = device.createPipelineLayout({ bindGroupLayouts: [bgl] });

      const bgPipeline = device.createRenderPipeline({
        label: 'viewer-bg',
        layout: pl,
        vertex: { module: mod, entryPoint: 'vs_bg' },
        fragment: { module: mod, entryPoint: 'fs_bg', targets: [{ format: 'rgba16float' }] },
        primitive: { topology: 'triangle-list' },
        depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'always' },
      });

      const groundPipeline = device.createRenderPipeline({
        label: 'viewer-ground',
        layout: pl,
        vertex: { module: mod, entryPoint: 'vs_ground' },
        fragment: {
          module: mod,
          entryPoint: 'fs_ground',
          targets: [{
            format: 'rgba16float',
            blend: {
              color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
              alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
            },
          }],
        },
        primitive: { topology: 'triangle-list', cullMode: 'none' },
        depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less-equal' },
      });

      const meshPipeline = device.createRenderPipeline({
        label: 'viewer-mesh',
        layout: pl,
        vertex: {
          module: mod,
          entryPoint: 'vs_mesh',
          buffers: [{
            arrayStride: 32,
            attributes: [
              { shaderLocation: 0, offset: 0,  format: 'float32x3' },
              { shaderLocation: 1, offset: 12, format: 'float32x3' },
              { shaderLocation: 2, offset: 24, format: 'float32x2' },
            ],
          }],
        },
        fragment: { module: mod, entryPoint: 'fs_mesh', targets: [{ format: 'rgba16float' }] },
        primitive: { topology: 'triangle-list', cullMode: 'none' },
        depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
      });

      // Post-processing (Bloom + ACES Composite)
      const postBGL = device.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
          { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
          { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
          { binding: 3, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
        ],
      });
      const postPL = device.createPipelineLayout({ bindGroupLayouts: [postBGL] });
      const linSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });

      // 1x1 read-only dummy texture so unused bloomTex slots never alias an active render attachment
      const dummyTex = device.createTexture({
        label: 'viewer-dummy-tex',
        size: [1, 1],
        format: 'rgba16float',
        usage: GPUTextureUsage.TEXTURE_BINDING,
      });
      const dummyView = dummyTex.createView();

      const brightParamsBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      const blurHParamsBuf  = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      const blurVParamsBuf  = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      const compParamsBuf   = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

      const brightPipeline = device.createRenderPipeline({
        label: 'viewer-bright',
        layout: postPL,
        vertex: { module: postMod, entryPoint: 'vs_post' },
        fragment: { module: postMod, entryPoint: 'fs_bright', targets: [{ format: 'rgba16float' }] },
        primitive: { topology: 'triangle-list' },
      });
      const blurPipeline = device.createRenderPipeline({
        label: 'viewer-blur',
        layout: postPL,
        vertex: { module: postMod, entryPoint: 'vs_post' },
        fragment: { module: postMod, entryPoint: 'fs_blur', targets: [{ format: 'rgba16float' }] },
        primitive: { topology: 'triangle-list' },
      });
      const compositePipeline = device.createRenderPipeline({
        label: 'viewer-composite',
        layout: postPL,
        vertex: { module: postMod, entryPoint: 'vs_post' },
        fragment: { module: postMod, entryPoint: 'fs_composite', targets: [{ format: swapFormat }] },
        primitive: { topology: 'triangle-list' },
      });

      const validationErr = await device.popErrorScope();
      if (validationErr) {
        console.error('Viewer WebGPU pipeline validation error:', validationErr.message);
        return false;
      }

      const context = this.canvas.getContext('webgpu');
      if (!context) return false;

      this.device = device;
      this.context = context;
      this.swapFormat = swapFormat;
      this.uniformBuffer = uniformBuffer;
      this.uniformF32 = new Float32Array(48);
      this.viewerBG = viewerBG;
      this.bgPipeline = bgPipeline;
      this.groundPipeline = groundPipeline;
      this.meshPipeline = meshPipeline;
      this.postBGL = postBGL;
      this.linSampler = linSampler;
      this.dummyTex = dummyTex;
      this.dummyView = dummyView;
      this.brightParamsBuf = brightParamsBuf;
      this.blurHParamsBuf = blurHParamsBuf;
      this.blurVParamsBuf = blurVParamsBuf;
      this.compParamsBuf = compParamsBuf;
      this.brightPipeline = brightPipeline;
      this.blurPipeline = blurPipeline;
      this.compositePipeline = compositePipeline;

      this.meshRegistry.uploadAll(device);
      return true;
    } catch (err) {
      console.warn('WebGPU unavailable for viewer, falling back to WebGL2:', err);
      return false;
    }
  }

  _tryInitWebGL2() {
    const gl = this.canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
    if (!gl) return false;
    this.gl = gl;

    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(sh) || 'GLSL compile failed');
      }
      return sh;
    };
    const link = (vsSrc, fsSrc) => {
      const prog = gl.createProgram();
      gl.attachShader(prog, compile(gl.VERTEX_SHADER, vsSrc));
      gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fsSrc));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        throw new Error(gl.getProgramInfoLog(prog) || 'GLSL link failed');
      }
      return prog;
    };

    this.glBgProg = link(GL_BG_VS, GL_BG_FS);
    this.glGroundProg = link(GL_GROUND_VS, GL_GROUND_FS);
    this.glMeshProg = link(GL_MESH_VS, GL_MESH_FS);
    this.glEmptyVao = gl.createVertexArray();

    // Upload all meshes as VAOs
    this.glMeshes = new Map();
    for (const h of this.meshRegistry.list) {
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const vb = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vb);
      gl.bufferData(gl.ARRAY_BUFFER, h.cpuData.vertices, gl.STATIC_DRAW);
      const ib = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, h.cpuData.indices, gl.STATIC_DRAW);

      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);

      gl.bindVertexArray(null);
      this.glMeshes.set(h.id, { vao, indexCount: h.indexCount });
    }
    return true;
  }

  _resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(64, Math.round(rect.width * dpr));
    const h = Math.max(64, Math.round(rect.height * dpr));
    if (w === this._width && h === this._height && this._targetsReady) return;

    this._width = w;
    this._height = h;
    this.canvas.width = w;
    this.canvas.height = h;

    if (this.backend === 'webgpu') {
      this._createWebGPUTargets(w, h);
    } else if (this.backend === 'webgl2') {
      this.gl.viewport(0, 0, w, h);
    }
    this._targetsReady = true;
  }

  _createWebGPUTargets(w, h) {
    const dev = this.device;
    this.context.configure({ device: dev, format: this.swapFormat, alphaMode: 'opaque' });

    if (this.hdrTex) this.hdrTex.destroy();
    if (this.depthTex) this.depthTex.destroy();
    if (this.bloomTexA) this.bloomTexA.destroy();
    if (this.bloomTexB) this.bloomTexB.destroy();

    const bw = Math.max(32, Math.floor(w / 2));
    const bh = Math.max(32, Math.floor(h / 2));

    this.hdrTex = dev.createTexture({
      size: [w, h],
      format: 'rgba16float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.depthTex = dev.createTexture({
      size: [w, h],
      format: 'depth24plus',
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
    this.bloomTexA = dev.createTexture({
      size: [bw, bh],
      format: 'rgba16float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.bloomTexB = dev.createTexture({
      size: [bw, bh],
      format: 'rgba16float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });

    this.hdrView = this.hdrTex.createView();
    this.depthView = this.depthTex.createView();
    this.bloomViewA = this.bloomTexA.createView();
    this.bloomViewB = this.bloomTexB.createView();

    dev.queue.writeBuffer(this.brightParamsBuf, 0, new Float32Array([0, 0, 0.82, 0]));
    dev.queue.writeBuffer(this.blurHParamsBuf,  0, new Float32Array([1.35 / bw, 0, 0, 0]));
    dev.queue.writeBuffer(this.blurVParamsBuf,  0, new Float32Array([0, 1.35 / bh, 0, 0]));
    dev.queue.writeBuffer(this.compParamsBuf,   0, new Float32Array([0, 0, 0, 0.58]));

    const makePostBG = (buf, src, bloom) => dev.createBindGroup({
      layout: this.postBGL,
      entries: [
        { binding: 0, resource: { buffer: buf } },
        { binding: 1, resource: src },
        { binding: 2, resource: bloom },
        { binding: 3, resource: this.linSampler },
      ],
    });

    // Strictly non-overlapping src/dst bindings (WebGPU forbids binding a pass's color attachment as a texture)
    this.brightBG = makePostBG(this.brightParamsBuf, this.hdrView,    this.dummyView);
    this.blurHBG  = makePostBG(this.blurHParamsBuf,  this.bloomViewA, this.dummyView);
    this.blurVBG  = makePostBG(this.blurVParamsBuf,  this.bloomViewB, this.dummyView);
    this.compBG   = makePostBG(this.compParamsBuf,   this.hdrView,    this.bloomViewA);
  }

  setObject(item, { resetCamera = true } = {}) {
    this.currentItem = item;
    if (resetCamera && item) {
      this.resetCamera(true);
    }
  }

  setAppearance(colorRgb, glow) {
    this.color = [colorRgb[0], colorRgb[1], colorRgb[2]];
    this.glow = glow;
  }

  setNightMode(isNight) {
    this.nightMode = Boolean(isNight);
  }

  setAnimate(enabled) {
    this.animate = Boolean(enabled);
  }

  setAutoSpin(enabled) {
    this.autoSpin = Boolean(enabled);
  }

  setShowGround(enabled) {
    this.showGround = Boolean(enabled);
  }

  setShowFullBounds(enabled) {
    this.showFullBounds = Boolean(enabled);
    if (this.currentItem) {
      this.resetCamera(false);
    }
  }

  resetCamera(snap = false) {
    if (!this.currentItem) return;
    const geom = this.currentItem.geometry;
    const box = this.showFullBounds ? geom.fullBounds : geom.focusBounds;
    const r = Math.max(0.35, box.radius);

    // Frame comfortably within a 42-degree vertical FOV square window with generous breathing room
    const halfSpan = Math.max(r, box.height * 0.56, Math.max(box.width, box.depth) * 0.56);
    const dist = halfSpan * 3.15;
    this.goalTarget = [box.center[0], box.center[1], box.center[2]];
    this.goalDistance = dist;
    this.minDistance = Math.max(0.45, r * 0.85);
    this.maxDistance = Math.max(12.0, r * 8.5);

    // Choose a flattering initial angle per object type
    if (this.currentItem.category === 'entity') {
      this.goalAzimuth = 0.78;
      this.goalElevation = 0.36;
    } else if (this.currentItem.isCeilingMounted) {
      this.goalAzimuth = 0.55;
      this.goalElevation = -0.08;
    } else {
      this.goalAzimuth = 0.62;
      this.goalElevation = 0.28;
    }

    if (snap) {
      this.azimuth = this.goalAzimuth;
      this.elevation = this.goalElevation;
      this.distance = this.goalDistance;
      this.target = [...this.goalTarget];
    }
  }

  _bindInteractions() {
    const el = this.canvas;
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      this._dragging = true;
      this._lastPtrX = e.clientX;
      this._lastPtrY = e.clientY;
      el.setPointerCapture(e.pointerId);
      el.style.cursor = 'grabbing';
    });

    el.addEventListener('pointermove', (e) => {
      if (!this._dragging) return;
      const dx = e.clientX - this._lastPtrX;
      const dy = e.clientY - this._lastPtrY;
      this._lastPtrX = e.clientX;
      this._lastPtrY = e.clientY;
      this.goalAzimuth -= dx * 0.0085;
      this.goalElevation = Math.max(-1.25, Math.min(1.25, this.goalElevation + dy * 0.0085));
    });

    const endDrag = (e) => {
      if (!this._dragging) return;
      this._dragging = false;
      el.style.cursor = 'grab';
      if (e.pointerId !== undefined && el.hasPointerCapture?.(e.pointerId)) {
        el.releasePointerCapture(e.pointerId);
      }
    };
    el.addEventListener('pointerup', endDrag);
    el.addEventListener('pointercancel', endDrag);

    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      const factor = Math.exp(e.deltaY * 0.0012);
      this.goalDistance = Math.max(this.minDistance, Math.min(this.maxDistance, this.goalDistance * factor));
    }, { passive: false });

    el.addEventListener('dblclick', () => {
      this.resetCamera(false);
    });
  }

  _startLoop() {
    const tick = (ts) => {
      this._rafId = requestAnimationFrame(tick);
      if (!this._lastTs) this._lastTs = ts;
      const dt = Math.min(0.05, Math.max(0.0, (ts - this._lastTs) / 1000));
      this._lastTs = ts;

      if (this.animate) {
        this._simTime += dt;
      }
      if (this.autoSpin && !this._dragging) {
        this.goalAzimuth += dt * 0.42;
      }

      // Smooth exponential camera damping
      const lerp = 1.0 - Math.exp(-dt * 11.0);
      this.azimuth += (this.goalAzimuth - this.azimuth) * lerp;
      this.elevation += (this.goalElevation - this.elevation) * lerp;
      this.distance += (this.goalDistance - this.distance) * lerp;
      this.target[0] += (this.goalTarget[0] - this.target[0]) * lerp;
      this.target[1] += (this.goalTarget[1] - this.target[1]) * lerp;
      this.target[2] += (this.goalTarget[2] - this.target[2]) * lerp;

      this._renderFrame();
    };
    this._rafId = requestAnimationFrame(tick);
  }

  _computeFrameState() {
    const cosE = Math.cos(this.elevation);
    const eye = [
      this.target[0] + Math.sin(this.azimuth) * cosE * this.distance,
      this.target[1] + Math.sin(this.elevation) * this.distance,
      this.target[2] + Math.cos(this.azimuth) * cosE * this.distance,
    ];
    const aspect = this._width / Math.max(1, this._height);
    const near = Math.max(0.05, this.distance * 0.02);
    const far = Math.max(200.0, this.distance * 12.0);
    const view = mat4LookAt(eye, this.target, [0, 1, 0]);
    const proj = this.backend === 'webgpu'
      ? mat4PerspectiveZO(0.733, aspect, near, far) // 42 deg
      : mat4PerspectiveGL(0.733, aspect, near, far);
    const viewProj = mat4Mul(proj, view);

    const night = this.nightMode ? 1.0 : 0.0;
    const sunDir = [0.58, 0.72, 0.38];
    const skyAmbient = this.nightMode ? [0.06, 0.11, 0.20] : [0.22, 0.36, 0.46];
    const groundAmbient = this.nightMode ? [0.03, 0.05, 0.10] : [0.08, 0.13, 0.18];
    const backdropA = this.nightMode ? [0.025, 0.042, 0.085] : [0.062, 0.105, 0.165];
    const backdropB = this.nightMode ? [0.008, 0.012, 0.028] : [0.018, 0.028, 0.055];

    const geom = this.currentItem?.geometry;
    const box = geom ? (this.showFullBounds ? geom.fullBounds : geom.focusBounds) : null;
    const groundRadius = box ? Math.max(1.4, Math.max(box.width, box.depth) * 1.15) : 2.5;
    const refPlaneY = this.currentItem?.isCeilingMounted ? 0.0 : 0.0;
    const animMode = this.currentItem ? this.currentItem.previewAnimMode : ANIM_MODE.STATIC;
    const flapFast = (this.currentItem && this.currentItem.geometry.boundsRadius < 1.1) ? 1.0 : 0.0;

    return {
      eye,
      viewProj,
      night,
      sunDir,
      skyAmbient,
      groundAmbient,
      backdropA,
      backdropB,
      groundRadius,
      refPlaneY,
      animMode,
      flapFast,
    };
  }

  _renderFrame() {
    if (!this.currentItem || !this._targetsReady) return;
    const state = this._computeFrameState();

    if (this.backend === 'webgpu') {
      this._renderWebGPU(state);
    } else if (this.backend === 'webgl2') {
      this._renderWebGL2(state);
    }
  }

  _renderWebGPU(s) {
    const dev = this.device;
    const f = this.uniformF32;
    f.set(s.viewProj, 0);
    f[16] = s.eye[0]; f[17] = s.eye[1]; f[18] = s.eye[2]; f[19] = this._simTime;
    f[20] = this.color[0]; f[21] = this.color[1]; f[22] = this.color[2]; f[23] = this.glow;
    f[24] = s.sunDir[0]; f[25] = s.sunDir[1]; f[26] = s.sunDir[2]; f[27] = s.night;
    f[28] = s.skyAmbient[0]; f[29] = s.skyAmbient[1]; f[30] = s.skyAmbient[2]; f[31] = s.animMode;
    f[32] = s.groundAmbient[0]; f[33] = s.groundAmbient[1]; f[34] = s.groundAmbient[2]; f[35] = s.flapFast;
    f[36] = s.backdropA[0]; f[37] = s.backdropA[1]; f[38] = s.backdropA[2]; f[39] = s.groundRadius;
    f[40] = s.backdropB[0]; f[41] = s.backdropB[1]; f[42] = s.backdropB[2]; f[43] = s.refPlaneY;
    dev.queue.writeBuffer(this.uniformBuffer, 0, f);

    const enc = dev.createCommandEncoder();

    // 1. HDR Scene Pass (Backdrop + Mesh + Reference Plane)
    const scenePass = enc.beginRenderPass({
      colorAttachments: [{
        view: this.hdrView,
        loadOp: 'clear',
        storeOp: 'store',
        clearValue: { r: 0.01, g: 0.02, b: 0.04, a: 1.0 },
      }],
      depthStencilAttachment: {
        view: this.depthView,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
        depthClearValue: 1.0,
      },
    });

    scenePass.setBindGroup(0, this.viewerBG);
    scenePass.setPipeline(this.bgPipeline);
    scenePass.draw(3);

    const handle = this.currentItem.handle;
    if (handle && handle.vertexBuffer && handle.indexBuffer && handle.indexCount > 0) {
      scenePass.setPipeline(this.meshPipeline);
      scenePass.setVertexBuffer(0, handle.vertexBuffer);
      scenePass.setIndexBuffer(handle.indexBuffer, 'uint32');
      scenePass.drawIndexed(handle.indexCount);
    }

    if (this.showGround) {
      scenePass.setPipeline(this.groundPipeline);
      scenePass.draw(6);
    }
    scenePass.end();

    // 2. Bloom Bright-Pass -> Blur H -> Blur V
    const runPost = (targetView, pipeline, bg) => {
      const p = enc.beginRenderPass({
        colorAttachments: [{ view: targetView, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } }],
      });
      p.setPipeline(pipeline);
      p.setBindGroup(0, bg);
      p.draw(3);
      p.end();
    };
    runPost(this.bloomViewA, this.brightPipeline, this.brightBG);
    runPost(this.bloomViewB, this.blurPipeline,   this.blurHBG);
    runPost(this.bloomViewA, this.blurPipeline,   this.blurVBG);

    // 3. Final ACES Filmic Composite to Swapchain
    const swapView = this.context.getCurrentTexture().createView();
    runPost(swapView, this.compositePipeline, this.compBG);

    dev.queue.submit([enc.finish()]);
  }

  _renderWebGL2(s) {
    const gl = this.gl;
    gl.viewport(0, 0, this._width, this._height);
    gl.clearColor(0.01, 0.02, 0.04, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // 1. Studio Backdrop
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.useProgram(this.glBgProg);
    gl.uniform3fv(gl.getUniformLocation(this.glBgProg, 'uBackdropA'), s.backdropA);
    gl.uniform3fv(gl.getUniformLocation(this.glBgProg, 'uBackdropB'), s.backdropB);
    gl.bindVertexArray(this.glEmptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 2. Object Mesh
    const meshKey = this.currentItem.handle?.id ?? this.currentItem.id;
    const mesh = this.glMeshes.get(meshKey);
    if (mesh && mesh.indexCount > 0) {
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
      gl.disable(gl.CULL_FACE);
      gl.useProgram(this.glMeshProg);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.glMeshProg, 'uViewProj'), false, s.viewProj);
      gl.uniform1f(gl.getUniformLocation(this.glMeshProg, 'uTime'), this._simTime);
      gl.uniform1i(gl.getUniformLocation(this.glMeshProg, 'uAnimMode'), s.animMode);
      gl.uniform1f(gl.getUniformLocation(this.glMeshProg, 'uFlapFast'), s.flapFast);
      gl.uniform1f(gl.getUniformLocation(this.glMeshProg, 'uGlowStrength'), this.glow);
      gl.uniform3fv(gl.getUniformLocation(this.glMeshProg, 'uCameraPos'), s.eye);
      gl.uniform3fv(gl.getUniformLocation(this.glMeshProg, 'uObjectColor'), this.color);
      gl.uniform3fv(gl.getUniformLocation(this.glMeshProg, 'uSunDir'), s.sunDir);
      gl.uniform1f(gl.getUniformLocation(this.glMeshProg, 'uNight'), s.night);
      gl.uniform3fv(gl.getUniformLocation(this.glMeshProg, 'uSkyAmbient'), s.skyAmbient);
      gl.uniform3fv(gl.getUniformLocation(this.glMeshProg, 'uGroundAmbient'), s.groundAmbient);
      gl.bindVertexArray(mesh.vao);
      gl.drawElements(gl.TRIANGLES, mesh.indexCount, gl.UNSIGNED_INT, 0);
    }

    // 3. Subtle Ground / Waterline Reference Disc
    if (this.showGround) {
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(this.glGroundProg);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.glGroundProg, 'uViewProj'), false, s.viewProj);
      gl.uniform1f(gl.getUniformLocation(this.glGroundProg, 'uRadius'), s.groundRadius);
      gl.uniform1f(gl.getUniformLocation(this.glGroundProg, 'uPlaneY'), s.refPlaneY);
      gl.uniform1f(gl.getUniformLocation(this.glGroundProg, 'uNight'), s.night);
      gl.bindVertexArray(this.glEmptyVao);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }
  }

  destroy() {
    if (this._rafId) cancelAnimationFrame(this._rafId);
    if (this._resizeObserver) this._resizeObserver.disconnect();
  }
}
