// Alien Sky Dome + HDR Bloom + Screen-Space Volumetric Sun Shafts + ACES Filmic Tonemapping.

import { COMMON_WGSL } from './common.wgsl.js';

export const SKY_AND_POST_WGSL = /* wgsl */ `
${COMMON_WGSL}

// ---------------- 1. PROCEDURAL ALIEN SKY DOME ----------------

@group(0) @binding(0) var<uniform> u: GlobalUniforms;

struct SkyVSOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs_fullscreen(@builtin(vertex_index) vid: u32) -> SkyVSOut {
  // Full-screen triangle
  let verts = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>( 3.0, -1.0),
    vec2<f32>(-1.0,  3.0)
  );
  let p = verts[vid];
  var out: SkyVSOut;
  out.pos = vec4<f32>(p, 0.99999, 1.0);
  out.uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  return out;
}

// Procedural icy ring optical density with fine ringlets & Cassini/Encke divisions
fn evalRingDensity(rr: f32) -> f32 {
  if (rr <= 1.30 || rr >= 2.34) {
    return 0.0;
  }
  let ringlets = sin(rr * 34.0) * 0.28 + sin(rr * 78.0 + 1.2) * 0.16 + sin(rr * 145.0) * 0.08 + 0.58;
  let cassini = smoothstep(0.025, 0.075, abs(rr - 1.84));
  let encke = 0.35 + 0.65 * smoothstep(0.012, 0.035, abs(rr - 2.15));
  let innerBand = smoothstep(1.30, 1.38, rr);
  let outerFade = 1.0 - smoothstep(2.22, 2.34, rr);
  return clamp(ringlets * cassini * encke * innerBand * outerFade * 0.82, 0.0, 0.85);
}

@fragment
fn fs_sky(in: SkyVSOut) -> @location(0) vec4<f32> {
  // Reconstruct world-space view ray from NDC
  let ndc = vec2<f32>(in.uv.x * 2.0 - 1.0, 1.0 - in.uv.y * 2.0);
  let pNear = u.invViewProj * vec4<f32>(ndc, 0.0, 1.0);
  let pFar  = u.invViewProj * vec4<f32>(ndc, 1.0, 1.0);
  let dir = normalize(pFar.xyz / pFar.w - pNear.xyz / pNear.w);

  // Smooth Rayleigh-like zenith-to-horizon alien sky gradient
  let h = clamp(dir.y, -0.25, 1.0);
  let horizonCurve = pow(max(1e-5, 1.0 - clamp(h, 0.0, 1.0)), 3.2);
  var baseSky = mix(u.skyZenith.rgb, u.skyHorizon.rgb, horizonCurve);

  // Subtle below-horizon ground haze
  if (dir.y < 0.0) {
    baseSky = mix(u.skyHorizon.rgb, u.fogColor.rgb * 0.78, smoothstep(0.0, -0.25, dir.y));
  }

  // Alien Sun + Mie atmospheric halo
  let sunDir = normalize(u.sunDir.xyz);
  let sunDot = max(1e-5, dot(dir, sunDir));
  let mieWide = pow(sunDot, 6.0) * 0.24;
  let mieTight = pow(sunDot, 56.0) * 0.72;
  let sunDisc = smoothstep(0.9985, 0.9994, sunDot) * 5.8;
  baseSky = baseSky + u.sunTint.rgb * (mieWide + mieTight + sunDisc);

  // Faint upper-atmosphere alien nebula band & crisp circular pinpoint stars
  let zenithVis = smoothstep(0.10, 0.58, dir.y);
  var starGlow = vec3<f32>(0.0);
  if (zenithVis > 0.001) {
    let neb = fbm3D(dir.x * 2.6, dir.y * 2.6, dir.z * 2.6, u.worldParams.x ^ 0x55AAu, 3);
    let nebBand = smoothstep(0.05, 0.55, neb) * zenithVis * 0.14;
    baseSky = baseSky + mix(u.skyHorizon.rgb, vec3<f32>(0.62, 0.44, 0.92), 0.5) * nebBand;

    // Smooth sub-cell jittered circular stars (eliminates blocky square pixel artifacts)
    let grid = dir * 190.0;
    let cell = floor(grid);
    let frac = grid - cell;
    let sh = hash3i(i32(cell.x), i32(cell.y), i32(cell.z), u.worldParams.x ^ 0x9911u);
    let sr = hashToFloat01(sh);
    if (sr > 0.968) {
      let jx = 0.25 + 0.50 * hashToFloat01(pcg32(sh ^ 0x11u));
      let jy = 0.25 + 0.50 * hashToFloat01(pcg32(sh ^ 0x22u));
      let jz = 0.25 + 0.50 * hashToFloat01(pcg32(sh ^ 0x33u));
      let sd = length(frac - vec3<f32>(jx, jy, jz));
      let dotFalloff = smoothstep(0.20, 0.03, sd);
      let twinkle = 0.65 + 0.35 * sin(u.cameraLocal.w * 2.2 + sr * 400.0);
      let starTint = mix(vec3<f32>(0.78, 0.88, 1.0), vec3<f32>(1.0, 0.90, 0.78), hashToFloat01(pcg32(sh ^ 0x44u)));
      starGlow = starTint * (dotFalloff * ((sr - 0.968) / 0.032) * 1.30 * zenithVis * twinkle);
    }
  }

  // Physically Ray-Traced Giant Ringed Gas Planet behind the alien atmosphere
  // Framed cleanly in the upper sky so the full sphere + both ring ansae are visible.
  let planetDir = normalize(vec3<f32>(-0.54, 0.26, -0.80));
  let planetAngR: f32 = 0.115;
  let pRight = normalize(cross(vec3<f32>(0.0, 1.0, 0.0), planetDir));
  let pUp = cross(planetDir, pRight);

  // Tilt ring plane so the LOWER arc crosses IN FRONT of the planet and the UPPER arc passes BEHIND it
  let ringNormal = normalize(pUp * 0.86 + pRight * 0.28 - planetDir * 0.42);
  let ringCenterDist: f32 = 1.0 / planetAngR;
  let planetPos = planetDir * ringCenterDist;

  // Ray-sphere intersection (unit sphere centered at planetPos)
  let bDot = dot(dir, planetPos);
  let cVal = dot(planetPos, planetPos) - 1.0;
  let disc = bDot * bDot - cVal;
  var hitPlanet = false;
  var tPlanet: f32 = 1e9;
  var planetCov: f32 = 0.0;
  var planetLit = vec3<f32>(0.0);
  if (disc > 0.0 && bDot > 0.0) {
    let sDisc = sqrt(disc);
    tPlanet = bDot - sDisc;
    hitPlanet = true;
    // Silky anti-aliased limb mask
    planetCov = smoothstep(0.0, 0.085, sDisc);

    let hitP = dir * tPlanet - planetPos;
    let pn = normalize(hitP);
    let bandY = dot(pn, ringNormal);
    let turb = fbm3D(pn.x * 3.8, pn.y * 5.2, pn.z * 3.8, 123u, 3);
    let storm = sin(bandY * 19.0 + turb * 2.4) * 0.5 + 0.5;
    let eqBand = sin(bandY * 7.5 - turb * 1.1) * 0.5 + 0.5;
    let pCol = mix(
      mix(vec3<f32>(0.36, 0.30, 0.48), vec3<f32>(0.76, 0.58, 0.46), storm),
      vec3<f32>(0.92, 0.82, 0.68),
      eqBand * 0.42
    );

    // Cast accurate ring shadow (with Cassini gap!) onto the gas giant's sunlit cloud tops
    var planetRingShadow: f32 = 1.0;
    let sunRingDenom = dot(sunDir, ringNormal);
    if (abs(sunRingDenom) > 0.001) {
      let srT = -dot(hitP, ringNormal) / sunRingDenom;
      if (srT > 0.0) {
        let srHit = hitP + sunDir * srT;
        let srDens = evalRingDensity(length(srHit));
        planetRingShadow = 1.0 - srDens * 0.84;
      }
    }

    let sunFacing = dot(pn, sunDir);
    let lit = smoothstep(-0.08, 0.32, sunFacing) * planetRingShadow;
    let ringShine = (1.0 - abs(bandY)) * 0.045;
    let rim = pow(max(1e-5, 1.0 - max(0.0, dot(pn, -dir))), 3.4) * smoothstep(-0.18, 0.35, sunFacing) * 0.38;
    planetLit = pCol * (ringShine + lit * 1.12) + u.sunTint.rgb * rim;
  }

  // Ray-plane intersection for the planetary ring system
  var ringOpacity: f32 = 0.0;
  var ringLit = vec3<f32>(0.0);
  var tRing: f32 = 1e9;
  let denom = dot(dir, ringNormal);
  if (abs(denom) > 0.001) {
    let tr = dot(planetPos, ringNormal) / denom;
    if (tr > 0.0) {
      let hitR = dir * tr - planetPos;
      let rr = length(hitR);
      let dens = evalRingDensity(rr);
      if (dens > 0.001) {
        tRing = tr;
        ringOpacity = dens;
        // Exact cylindrical umbra shadow cast by the planet sphere onto its rings
        let proj = dot(hitR, sunDir);
        let perpSq = max(0.0, dot(hitR, hitR) - proj * proj);
        let ringSunVis = select(1.0, smoothstep(0.96, 1.03, sqrt(perpSq)), proj < 0.0);
        // Subtle radial color shift (icy cream inner -> dusty rose/gold outer)
        let rFrac = clamp((rr - 1.30) / 1.04, 0.0, 1.0);
        let ringAlbedo = mix(vec3<f32>(0.96, 0.88, 0.76), vec3<f32>(0.76, 0.68, 0.64), rFrac);
        // Shadowed rings drop cleanly to ~0 reflected light so they vanish naturally into daytime sky
        ringLit = ringAlbedo * (0.01 + 1.12 * ringSunVis);
      }
    }
  }

  // Composite space radiance strictly back-to-front BEFORE adding foreground atmosphere:
  // 1) Stars -> 2) Back Ring -> 3) Opaque Planet (100% occludes back ring & stars!) -> 4) Front Ring
  var spaceCol = starGlow;
  if (ringOpacity > 0.001 && (!hitPlanet || tRing > tPlanet)) {
    spaceCol = spaceCol * (1.0 - ringOpacity) + ringLit * ringOpacity;
  }
  if (hitPlanet) {
    spaceCol = mix(spaceCol, planetLit, planetCov);
  }
  if (ringOpacity > 0.001 && hitPlanet && tRing < tPlanet) {
    spaceCol = spaceCol * (1.0 - ringOpacity) + ringLit * ringOpacity;
  }

  // Physical daytime atmospheric transmission: sky in-scattering sits in front of spaceCol
  // (night side & shadowed rings match baseSky with zero bleed-through or dark grey smudges!)
  let atmTrans = smoothstep(-0.02, 0.25, dir.y) * 0.86;
  var sky = baseSky + spaceCol * atmTrans;

  // Wispy high-altitude domain-warped alien cirrus clouds (in front of sky & distant planet)
  if (dir.y > 0.04) {
    let baseUV = dir.xz / (dir.y + 0.22) * 1.45 + vec2<f32>(u.cameraLocal.w * 0.004, -u.cameraLocal.w * 0.002);
    let w1 = fbm2D(baseUV.x * 0.65, baseUV.y * 0.65, u.worldParams.x ^ 0x1144u, 2);
    let cloudUV = baseUV + vec2<f32>(w1 * 0.55, -w1 * 0.35);
    let cn = fbm2D(cloudUV.x, cloudUV.y, u.worldParams.x ^ 0x3377u, 4);
    let cloudMask = smoothstep(0.14, 0.56, cn) * smoothstep(0.04, 0.20, dir.y) * (1.0 - smoothstep(0.58, 0.96, dir.y));
    let silverLining = pow(sunDot, 4.0) * 0.55;
    let cloudCol = mix(u.skyHorizon.rgb * 1.05, u.sunTint.rgb * 1.18, clamp(0.42 + silverLining, 0.0, 1.0));
    sky = mix(sky, cloudCol, cloudMask * 0.26);
  }

  return vec4<f32>(sky, 1.0);
}
`;

// ---------------- 2. HDR BLOOM + VOLUMETRIC SUN SHAFTS + ACES TONEMAP ----------------

export const POST_WGSL = /* wgsl */ `
${COMMON_WGSL}

struct PostParams {
  dirAndStep: vec4<f32>, // xy = blur direction texel step, z = threshold / intensity, w = passMode
  sunScreen: vec4<f32>,  // xy = projected sun UV, z = sunVisibility (0..1), w = shaftSteps
};

@group(0) @binding(0) var<uniform> u: GlobalUniforms;
@group(0) @binding(1) var<uniform> post: PostParams;
@group(0) @binding(2) var srcTex: texture_2d<f32>;
@group(0) @binding(3) var bloomTex: texture_2d<f32>;
@group(0) @binding(4) var depthTex: texture_depth_2d;
@group(0) @binding(5) var linSampler: sampler;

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

// Pass A: Bright-pass extraction for HDR bloom
@fragment
fn fs_bright(in: PostVSOut) -> @location(0) vec4<f32> {
  let c = textureSample(srcTex, linSampler, in.uv).rgb;
  let lum = dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
  let thresh = post.dirAndStep.z;
  let soft = clamp((lum - thresh + 0.35) / 0.70, 0.0, 1.0);
  let contrib = max(0.0, lum - thresh) + soft * soft * 0.18;
  let outCol = c * (contrib / max(lum, 0.001));
  return vec4<f32>(min(outCol, vec3<f32>(6.0)), 1.0);
}

// Pass B: Separable 9-tap Gaussian blur
@fragment
fn fs_blur(in: PostVSOut) -> @location(0) vec4<f32> {
  let step = post.dirAndStep.xy;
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

// Pass C: Final Composite (HDR scene + bloom + screen-space volumetric sun shafts + ACES + dithering)
@fragment
fn fs_composite(in: PostVSOut) -> @location(0) vec4<f32> {
  var hdr = textureSample(srcTex, linSampler, in.uv).rgb;
  let bloom = textureSample(bloomTex, linSampler, in.uv).rgb;
  hdr = hdr + bloom * u.sunTint.w;

  // Screen-space radial volumetric light shafts streaming past rock arches & spires
  let sunVis = post.sunScreen.z * (1.0 - u.skyZenith.w * 0.75);
  let steps = i32(post.sunScreen.w);
  if (sunVis > 0.01 && steps > 0) {
    let sunUV = post.sunScreen.xy;
    let delta = (sunUV - in.uv) / f32(steps);
    let depthDims = vec2<f32>(textureDimensions(depthTex));
    var uv = in.uv;
    var illum: f32 = 0.0;
    var decay: f32 = 1.0;
    // Slight per-pixel jitter hides radial banding
    let j = fract(sin(dot(in.pos.xy, vec2<f32>(12.9898, 78.233))) * 43758.5453);
    uv = uv + delta * j;
    for (var i: i32 = 0; i < 16; i = i + 1) {
      if (i >= steps) { break; }
      uv = uv + delta;
      if (uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0) {
        let px = vec2<i32>(clamp(uv * depthDims, vec2<f32>(0.0), depthDims - vec2<f32>(1.0)));
        let d = textureLoad(depthTex, px, 0);
        // Sky pixels sit at depth >= 0.9995
        if (d >= 0.9994) {
          illum = illum + decay;
        }
      }
      decay = decay * 0.91;
    }
    let shaftDistFade = 1.0 - smoothstep(0.15, 1.05, length(in.uv - sunUV));
    let shaft = (illum / f32(steps)) * sunVis * shaftDistFade * 0.42;
    hdr = hdr + u.sunTint.rgb * shaft;
  }

  // Exposure + ACES Filmic Tonemapping + subtle vignette
  hdr = hdr * u.ambientSky.w;
  var mapped = acesFilm(hdr);

  // Convert linear to sRGB (swapchain is bgra8unorm / rgba8unorm)
  mapped = pow(max(mapped, vec3<f32>(1e-5)), vec3<f32>(1.0 / 2.2));

  // Subtle dithering prevents sky gradient banding
  let dither = (fract(sin(dot(in.pos.xy, vec2<f32>(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  return vec4<f32>(clamp(mapped + dither, vec3<f32>(0.0), vec3<f32>(1.0)), 1.0);
}
`;
