// Alien Sky Dome + HDR Bloom + Screen-Space Volumetric Sun Shafts + ACES Filmic Tonemapping.

import { COMMON_WGSL } from './common.wgsl.js';

export const SKY_AND_POST_WGSL = /* wgsl */ `
${COMMON_WGSL}

// ---------------- 1. PROCEDURAL ALIEN SKY DOME ----------------

@group(0) @binding(0) var<uniform> u: GlobalUniforms;
@group(0) @binding(1) var<uniform> cel: CelestialUniforms;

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

// Transform a world-space direction into the stationary celestial sphere frame
fn worldToCel(v: vec3<f32>) -> vec3<f32> {
  return normalize(vec3<f32>(
    dot(cel.celInvRow0.xyz, v),
    dot(cel.celInvRow1.xyz, v),
    dot(cel.celInvRow2.xyz, v)
  ));
}

// Smooth sub-cell jittered circular pinpoint stars (zero blocky pixel artifacts)
fn evalStarLayer(dir: vec3<f32>, scale: f32, thresh: f32, salt: u32, time: f32) -> vec3<f32> {
  let grid = dir * scale;
  let cell = floor(grid);
  let frac = grid - cell;
  let sh = hash3i(i32(cell.x), i32(cell.y), i32(cell.z), salt);
  let sr = hashToFloat01(sh);
  if (sr <= thresh) {
    return vec3<f32>(0.0);
  }
  let jx = 0.25 + 0.50 * hashToFloat01(pcg32(sh ^ 0x11u));
  let jy = 0.25 + 0.50 * hashToFloat01(pcg32(sh ^ 0x22u));
  let jz = 0.25 + 0.50 * hashToFloat01(pcg32(sh ^ 0x33u));
  let sd = length(frac - vec3<f32>(jx, jy, jz));
  let dotFalloff = smoothstep(0.20, 0.03, sd);
  let twinkle = 0.65 + 0.35 * sin(time * 2.2 + sr * 400.0);
  let starTint = mix(vec3<f32>(0.76, 0.88, 1.0), vec3<f32>(1.0, 0.90, 0.78), hashToFloat01(pcg32(sh ^ 0x44u)));
  return starTint * (dotFalloff * ((sr - thresh) / (1.0 - thresh)) * twinkle);
}

@fragment
fn fs_sky(in: SkyVSOut) -> @location(0) vec4<f32> {
  // Reconstruct world-space view ray from NDC
  let ndc = vec2<f32>(in.uv.x * 2.0 - 1.0, 1.0 - in.uv.y * 2.0);
  let pNear = u.invViewProj * vec4<f32>(ndc, 0.0, 1.0);
  let pFar  = u.invViewProj * vec4<f32>(ndc, 1.0, 1.0);
  let dir = normalize(pFar.xyz / pFar.w - pNear.xyz / pNear.w);
  let celDir = worldToCel(dir);

  let daylight = cel.env.x;
  let twilight = cel.env.y;
  let nightVis = cel.env.z;

  // Shared Rayleigh sky gradient + dynamic sun Mie halos (exact match to terrain/instance dissolve)
  var baseSky = evalSkyBackdrop(dir, u, cel);

  // Dynamic Alien Sun disc(s) + cloud silver-lining key tracking
  var maxSunDot: f32 = 0.0;
  var cloudKeyColor = u.sunTint.rgb;
  if (MAX_SUNS > 0u) {
    let sunCount = min(cel.counts.x, MAX_SUNS);
    for (var si: u32 = 0u; si < sunCount; si = si + 1u) {
      let sDir = normalize(cel.suns[si].dirAndRadius.xyz);
      let sRad = cel.suns[si].dirAndRadius.w;
      let sRawCol = cel.suns[si].colorAndPower.rgb;
      let sPower = cel.suns[si].colorAndPower.w;

      let lowSun = 1.0 - smoothstep(0.02, 0.34, sDir.y);
      let sCol = mix(sRawCol, vec3<f32>(1.0, 0.54, 0.28), lowSun * 0.58);
      let skyVis = smoothstep(-0.08, 0.04, sDir.y) * sPower;

      let sDot = max(1e-5, dot(dir, sDir));
      if (sDot * skyVis > maxSunDot) {
        maxSunDot = sDot * skyVis;
        cloudKeyColor = sCol;
      }

      let cosInner = cos(sRad * 0.92);
      let cosOuter = cos(sRad * 1.18);
      let sunDisc = smoothstep(cosOuter, cosInner, sDot) * 5.8 * skyVis * smoothstep(-0.03, 0.02, dir.y);
      baseSky = baseSky + sCol * sunDisc;
    }
  }

  // Upper-atmosphere alien nebula band & crisp circular pinpoint stars
  // Evaluated in celestial space (celDir) so stars & nebula rotate rigidly with the sky!
  let starElevMask = mix(smoothstep(0.24, 0.68, dir.y), smoothstep(0.01, 0.26, dir.y), nightVis);
  let sunGlareSuppression = 1.0 - smoothstep(0.45, 0.92, maxSunDot);
  var starGlow = vec3<f32>(0.0);
  if (starElevMask > 0.001) {
    let neb = fbm3D(celDir.x * 2.6, celDir.y * 2.6, celDir.z * 2.6, u.worldParams.x ^ 0x55AAu, 3);
    let nebSoft = smoothstep(0.06, 0.58, neb);
    let nebBand = nebSoft * nebSoft * starElevMask * mix(0.02, 0.045, nightVis) * sunGlareSuppression;
    let nebCol = mix(
      mix(u.skyHorizon.rgb, vec3<f32>(0.62, 0.44, 0.92), 0.5),
      vec3<f32>(0.36, 0.52, 0.92),
      nightVis * 0.55
    );
    baseSky = baseSky + nebCol * nebBand;

    let starIntensity = mix(0.04, 2.25, pow(nightVis, 0.72)) * sunGlareSuppression;
    if (starIntensity > 0.01) {
      let brightStars = evalStarLayer(celDir, 190.0, 0.968, u.worldParams.x ^ 0x9911u, u.cameraLocal.w);
      starGlow = brightStars * (starIntensity * starElevMask);
    }

    // Rich secondary starfield emerges smoothly during dusk & night
    if (nightVis > 0.08) {
      let fineStars = evalStarLayer(celDir, 310.0, 0.974, u.worldParams.x ^ 0x44C3u, u.cameraLocal.w * 0.8);
      starGlow = starGlow + fineStars * (1.10 * nightVis * starElevMask * sunGlareSuppression);
    }
  }

  // Physically Ray-Traced Moon(s) & Ringed Gas Giants (sorted back-to-front on CPU)
  var spaceCol = starGlow;
  if (MAX_MOONS > 0u) {
    let moonCount = min(cel.counts.y, MAX_MOONS);
    for (var mi: u32 = 0u; mi < moonCount; mi = mi + 1u) {
      let mn = cel.moons[mi];
      let planetDir = normalize(mn.dirAndRadius.xyz);
      let planetAngR = max(mn.dirAndRadius.w, 0.005);

      // Subtle atmospheric moonlight halo around visible lit moons (never turns night into day)
      let mDot = max(1e-5, dot(dir, planetDir));
      let mVis = mn.lightAndPhase.w;
      if (mVis > 0.01 && dir.y > -0.05) {
        let moonHalo = pow(mDot, 16.0) * 0.20 + pow(mDot, 64.0) * 0.16;
        let haloTint = mn.lightAndPhase.rgb + vec3<f32>(0.10, 0.14, 0.22) * mVis;
        baseSky = baseSky + haloTint * (moonHalo * (0.12 + 0.88 * nightVis));
      }

      // Fast frustum rejection for rays pointing away from this moon or moons deep below horizon
      // (-0.38 clears max outer ring tip 2.34 * 0.122 rad = 0.285 rad without horizon pop)
      if (planetDir.y < -0.38 || mDot < 0.25) {
        continue;
      }

      let ringNormal = normalize(mn.ringNormalAndOpt.xyz);
      let ringOpt = mn.ringNormalAndOpt.w;
      let colA = mn.colorAAndBand.rgb;
      let bandFreq = mn.colorAAndBand.w;
      let colB = mn.colorBAndStyle.rgb;
      let surfaceStyle = mn.colorBAndStyle.w;
      let ringAlbedoBase = mn.ringColorAndSeed.rgb;
      let mSeed = u32(mn.ringColorAndSeed.w) ^ u.worldParams.x;

      let ringCenterDist = 1.0 / planetAngR;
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
        planetCov = smoothstep(0.0, 0.085, sDisc);

        let hitP = dir * tPlanet - planetPos;
        let pn = normalize(hitP);
        // Evaluate procedural clouds/craters in celestial space so features stay locked to the planet as the sky rotates
        let pnCel = worldToCel(pn);
        let bandY = dot(pn, ringNormal);

        // Procedural surface: smoothly blends rocky cratered moons (style~0) to banded gas giants (style~1)
        let turb = fbm3D(pnCel.x * 3.8, pnCel.y * 5.2, pnCel.z * 3.8, mSeed ^ 123u, 3);
        let storm = sin(bandY * bandFreq + turb * 2.4) * 0.5 + 0.5;
        let eqBand = sin(bandY * (bandFreq * 0.42) - turb * 1.1) * 0.5 + 0.5;
        let gasCol = mix(mix(colA * 0.78, colB * 0.92, storm), mix(colA, colB, 0.85), eqBand * 0.34);

        let maria = smoothstep(-0.22, 0.48, fbm3D(pnCel.x * 2.4, pnCel.y * 2.4, pnCel.z * 2.4, mSeed ^ 733u, 3));
        let craters = 1.0 - smoothstep(0.0, 0.35, abs(noise3D(pnCel.x * 7.5, pnCel.y * 7.5, pnCel.z * 7.5, mSeed ^ 991u)));
        let rockyCol = mix(colA * (0.78 - craters * 0.16), colB * (0.94 - craters * 0.12), maria);
        let pCol = mix(rockyCol, gasCol, surfaceStyle);

        // Sum phase-accurate 3D spherical illumination & ring shadows from all active suns
        var totalLit = vec3<f32>(0.0);
        var totalRim = vec3<f32>(0.0);
        if (MAX_SUNS > 0u && cel.counts.x > 0u) {
          let sunCount = min(cel.counts.x, MAX_SUNS);
          for (var si: u32 = 0u; si < sunCount; si = si + 1u) {
            let sDir = normalize(cel.suns[si].dirAndRadius.xyz);
            let sCol = cel.suns[si].colorAndPower.rgb * min(cel.suns[si].colorAndPower.w, 1.0);

            var planetRingShadow: f32 = 1.0;
            if (ringOpt > 0.01) {
              let sunRingDenom = dot(sDir, ringNormal);
              if (abs(sunRingDenom) > 0.001) {
                let srT = -dot(hitP, ringNormal) / sunRingDenom;
                if (srT > 0.0) {
                  let srHit = hitP + sDir * srT;
                  let srDens = evalRingDensity(length(srHit)) * ringOpt;
                  planetRingShadow = 1.0 - srDens * 0.84;
                }
              }
            }

            let sunFacing = dot(pn, sDir);
            let sphereShade = 0.28 + 0.72 * pow(max(0.0, sunFacing), 0.72);
            let lit = smoothstep(-0.06, 0.24, sunFacing) * sphereShade * planetRingShadow;
            let rim = pow(max(1e-5, 1.0 - max(0.0, dot(pn, -dir))), 3.8) * smoothstep(0.0, 0.42, sunFacing) * 0.16;
            totalLit = totalLit + sCol * lit;
            totalRim = totalRim + sCol * rim;
          }
        } else {
          // Sunless fallback: faint cosmic starlight
          totalLit = vec3<f32>(0.22, 0.28, 0.42);
        }

        // Pure zero radiance on the unlit hemisphere so it occludes stars/back-rings cleanly
        // without creating a pale grey circular cutout against the night or day sky.
        planetLit = pCol * (totalLit * 0.88) + totalRim;
      }

      // Ray-plane intersection for planetary rings (only when this moon has rings)
      var ringOpacity: f32 = 0.0;
      var ringLit = vec3<f32>(0.0);
      var tRing: f32 = 1e9;
      if (ringOpt > 0.01) {
        let denom = dot(dir, ringNormal);
        if (abs(denom) > 0.001) {
          let tr = dot(planetPos, ringNormal) / denom;
          if (tr > 0.0) {
            let hitR = dir * tr - planetPos;
            let rr = length(hitR);
            let dens = evalRingDensity(rr) * ringOpt;
            if (dens > 0.001) {
              tRing = tr;
              ringOpacity = dens;

              let rFrac = clamp((rr - 1.30) / 1.04, 0.0, 1.0);
              let ringAlbedo = mix(ringAlbedoBase, ringAlbedoBase * vec3<f32>(0.80, 0.78, 0.84), rFrac);
              let viewSide = -denom; // dot(-dir, ringNormal)

              // Subtle nighttime-only bounce keeps shadowed ringlets faintly traceable in planet umbra
              // instead of looking erased, while staying 0 in daylight so daytime sky has zero smudge.
              var ringLightSum = vec3<f32>(0.048, 0.052, 0.068) * nightVis;
              if (MAX_SUNS > 0u && cel.counts.x > 0u) {
                let sunCount = min(cel.counts.x, MAX_SUNS);
                for (var si: u32 = 0u; si < sunCount; si = si + 1u) {
                  let sDir = normalize(cel.suns[si].dirAndRadius.xyz);
                  let sCol = cel.suns[si].colorAndPower.rgb * min(cel.suns[si].colorAndPower.w, 1.0);

                  // Cylindrical umbra shadow with soft atmospheric penumbra cast by the planet onto its rings
                  let proj = dot(hitR, sDir);
                  let perpSq = max(0.0, dot(hitR, hitR) - proj * proj);
                  let ringSunVis = select(1.0, smoothstep(0.93, 1.05, sqrt(perpSq)), proj < 0.0);

                  // Smooth solar incidence + front-lit reflection vs. backlit icy scattering + planetshine
                  let sunSide = dot(sDir, ringNormal);
                  let sunInc = 0.24 + 0.76 * smoothstep(0.0, 0.55, abs(sunSide));
                  let phaseLit = clamp(0.5 * (1.0 - dot(planetDir, sDir)), 0.0, 1.0);
                  let sideAlign = smoothstep(-0.35, 0.35, clamp(viewSide * sunSide * 8.0, -1.0, 1.0));
                  let frontScat = (0.42 + 0.58 * phaseLit) * sunInc;
                  let backScat = (0.06 + 0.44 * phaseLit * (1.0 - dens * 0.30)) * sunInc;
                  let ringScat = mix(backScat, frontScat, sideAlign);
                  let planetShine = (0.14 * phaseLit / max(rr * rr, 1.69)) * ringSunVis;

                  ringLightSum = ringLightSum + sCol * (0.90 * ringSunVis * ringScat + planetShine);
                }
              }
              ringLit = ringAlbedo * ringLightSum;
            }
          }
        }
      }

      // Composite strictly back-to-front onto spaceCol:
      // 1) Back Ring -> 2) Opaque Moon (100% occludes back ring & stars) -> 3) Front Ring
      if (ringOpacity > 0.001 && (!hitPlanet || tRing > tPlanet)) {
        spaceCol = spaceCol * (1.0 - ringOpacity) + ringLit * ringOpacity;
      }
      if (hitPlanet) {
        spaceCol = mix(spaceCol, planetLit, planetCov);
      }
      if (ringOpacity > 0.001 && hitPlanet && tRing < tPlanet) {
        spaceCol = spaceCol * (1.0 - ringOpacity) + ringLit * ringOpacity;
      }
    }
  }

  // Physical atmospheric transmission: daytime sky in-scattering sits in front of spaceCol,
  // while nighttime atmosphere turns crystal clear so stars & moons shine sharply.
  let atmTrans = smoothstep(-0.02, 0.24, dir.y) * mix(0.86, 0.98, nightVis);
  var sky = baseSky + spaceCol * atmTrans;

  // Wispy high-altitude domain-warped alien cirrus + storm cloud decks (in front of sky & moons)
  if (dir.y > 0.02 && dir.y < 0.98) {
    let cloudBoost = u.effectSkyAndPost.x;
    let flash = u.effectWindAndFlash.w;
    let windDrift = u.effectWindAndFlash.xy * (0.004 + cloudBoost * 0.010);
    let baseUV = dir.xz / (dir.y + 0.22) * 1.45 + vec2<f32>(u.cameraLocal.w * (0.004 + windDrift.x), -u.cameraLocal.w * (0.002 - windDrift.y));
    let w1 = fbm2D(baseUV.x * 0.65, baseUV.y * 0.65, u.worldParams.x ^ 0x1144u, 2);
    let cloudUV = baseUV + vec2<f32>(w1 * 0.55, -w1 * 0.35);
    let cn = fbm2D(cloudUV.x, cloudUV.y, u.worldParams.x ^ 0x3377u, 4);
    let lowThresh = mix(0.14, -0.22, cloudBoost);
    let highThresh = mix(0.56, 0.34, cloudBoost);
    let cloudMask = smoothstep(lowThresh, highThresh, cn) * smoothstep(0.02, 0.18, dir.y) * (1.0 - smoothstep(0.62, 0.98, dir.y));
    let silverLining = pow(max(1e-5, maxSunDot), 4.0) * 0.55 * (1.0 - cloudBoost * 0.65);
    let dayCloud = mix(u.skyHorizon.rgb * 1.05, cloudKeyColor * 1.15, clamp(0.42 + silverLining, 0.0, 1.0));
    let stormCloud = mix(u.skyZenith.rgb * 0.72, u.fogColor.rgb * 1.12, clamp(0.35 + cn * 0.5, 0.0, 1.0));
    let nightCloud = baseSky * 0.72 + u.sunTint.rgb * 0.025;
    var cloudCol = mix(nightCloud, mix(dayCloud, stormCloud, cloudBoost * 0.80), clamp(daylight + twilight * 0.75, 0.0, 1.0));
    // Sheet lightning briefly illuminates storm cloud undersides
    if (flash > 0.01) {
      cloudCol = cloudCol + vec3<f32>(0.76, 0.84, 1.45) * (flash * (0.45 + 0.55 * smoothstep(0.0, 0.4, cn)));
    }
    let cloudAlpha = cloudMask * mix(mix(0.22, 0.26, daylight), 0.76, cloudBoost);
    sky = mix(sky, cloudCol, cloudAlpha);
  }

  // Ethereal vertical aurora curtains high in the sky during Grav-Shear Anomalies
  let auroraStr = u.effectSkyAndPost.y;
  if (auroraStr > 0.01 && dir.y > 0.05) {
    let az = atan2(dir.z, dir.x);
    let waveA = sin(az * 4.5 + u.cameraLocal.w * 0.28 + sin(az * 2.0 - u.cameraLocal.w * 0.17) * 1.4);
    let ribbon = smoothstep(0.22, 0.92, waveA * 0.5 + 0.5);
    let rays = 0.55 + 0.45 * sin(az * 28.0 + u.cameraLocal.w * 1.1 + dir.y * 6.0);
    let altBand = smoothstep(0.05, 0.24, dir.y) * (1.0 - smoothstep(0.46, 0.88, dir.y));
    let aurCol = mix(vec3<f32>(0.24, 0.95, 1.00), vec3<f32>(0.68, 0.42, 1.00), clamp(dir.y * 1.4, 0.0, 1.0));
    sky = sky + aurCol * (ribbon * rays * altBand * auroraStr * (0.36 + 0.34 * nightVis));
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

// Pass B2: Half-res vertical Gaussian blur + half-res radial volumetric sun shafts (4x fewer depth taps!)
@fragment
fn fs_blur_and_shafts(in: PostVSOut) -> @location(0) vec4<f32> {
  let step = post.dirAndStep.xy;
  let weights = array<f32, 5>(0.227027, 0.1945946, 0.1216216, 0.054054, 0.016216);
  var acc = textureSample(srcTex, linSampler, in.uv).rgb * weights[0];
  for (var i: i32 = 1; i < 5; i = i + 1) {
    let off = step * f32(i);
    acc = acc + textureSample(srcTex, linSampler, in.uv + off).rgb * weights[i];
    acc = acc + textureSample(srcTex, linSampler, in.uv - off).rgb * weights[i];
  }
  var outLight = acc * u.sunTint.w;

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
    let j = fract(sin(dot(in.pos.xy, vec2<f32>(12.9898, 78.233))) * 43758.5453);
    uv = uv + delta * j;
    for (var i: i32 = 0; i < 16; i = i + 1) {
      if (i >= steps) { break; }
      uv = uv + delta;
      if (uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0) {
        let px = vec2<i32>(clamp(uv * depthDims, vec2<f32>(0.0), depthDims - vec2<f32>(1.0)));
        let d = textureLoad(depthTex, px, 0);
        if (d >= 0.9994) {
          illum = illum + decay;
        }
      }
      decay = decay * 0.91;
    }
    let shaftDistFade = 1.0 - smoothstep(0.15, 1.05, length(in.uv - sunUV));
    let shaft = (illum / f32(steps)) * sunVis * shaftDistFade * 0.42;
    outLight = outLight + u.sunTint.rgb * shaft;
  }

  return vec4<f32>(outLight, 1.0);
}

fn acesFilm(x: vec3<f32>) -> vec3<f32> {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

// Pass C: Final Composite (HDR scene + bilinear half-res bloom & sun shafts + weather haze + ACES + dithering)
@fragment
fn fs_composite(in: PostVSOut) -> @location(0) vec4<f32> {
  var hdr = textureSample(srcTex, linSampler, in.uv).rgb;
  let bloomAndShafts = textureSample(bloomTex, linSampler, in.uv).rgb;
  hdr = hdr + bloomAndShafts;

  // Subtle regional weather atmosphere vignette & wind-blown dust veil (fades out inside caves)
  let vigStr = u.effectTint.w * (1.0 - u.skyZenith.w * 0.72);
  if (vigStr > 0.005) {
    let centered = (in.uv - vec2<f32>(0.5)) * vec2<f32>(1.45, 1.35);
    let edge = smoothstep(0.32, 1.08, length(centered));
    let dustHaze = u.effectSkyAndPost.w;
    let streak = 0.80 + 0.20 * sin(in.uv.y * 28.0 + u.cameraLocal.w * 4.5 + in.uv.x * 6.0);
    let veilAmt = edge * vigStr * (0.28 + dustHaze * 0.24 * streak);
    hdr = mix(hdr, u.effectTint.rgb * 0.42 + hdr * 0.52, clamp(veilAmt, 0.0, 0.36));
  }
  let flash = u.effectWindAndFlash.w * (1.0 - u.skyZenith.w * 0.85);
  if (flash > 0.01) {
    hdr = hdr + vec3<f32>(0.10, 0.13, 0.22) * flash;
  }

  // Exposure + ACES Filmic Tonemapping
  hdr = hdr * u.ambientSky.w;
  var mapped = acesFilm(hdr);

  // Convert linear to sRGB (swapchain is bgra8unorm / rgba8unorm)
  mapped = pow(max(mapped, vec3<f32>(1e-5)), vec3<f32>(1.0 / 2.2));

  // Subtle dithering prevents sky gradient banding
  let dither = (fract(sin(dot(in.pos.xy, vec2<f32>(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  return vec4<f32>(clamp(mapped + dither, vec3<f32>(0.0), vec3<f32>(1.0)), 1.0);
}
`;
