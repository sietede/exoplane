// Alien Sky Dome + HDR Bloom + Screen-Space Volumetric Sun Shafts + ACES Filmic Tonemapping.

import { COMMON_WGSL } from './common.wgsl.js';

export const SKY_AND_POST_WGSL = /* wgsl */ `
${COMMON_WGSL}

// ---------------- 1. PROCEDURAL ALIEN SKY DOME ----------------

@group(0) @binding(0) var<uniform> u: GlobalUniforms;
@group(0) @binding(1) var<uniform> cel: CelestialUniforms;
@group(0) @binding(2) var<uniform> distEff: DistantEffectsUniforms;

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

// Transform a world-space vector into the stationary celestial sphere frame (preserves length)
fn worldToCelRaw(v: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(
    dot(cel.celInvRow0.xyz, v),
    dot(cel.celInvRow1.xyz, v),
    dot(cel.celInvRow2.xyz, v)
  );
}

// Transform a world-space direction into the stationary celestial sphere frame
fn worldToCel(v: vec3<f32>) -> vec3<f32> {
  return normalize(worldToCelRaw(v));
}

// Fast 2x2x2 cellular 3D Voronoi crater evaluator (8 cell lookups — same cost as one noise3D).
// Returns vec2(bowlDepthMask, directionalRimShade) for crisp lunar impact craters.
fn evalCraterField(p: vec3<f32>, sunCel: vec3<f32>, seed: u32) -> vec2<f32> {
  let base = floor(p - vec3<f32>(0.5));
  var minDist: f32 = 10.0;
  var bestVec = vec3<f32>(0.0, 1.0, 0.0);
  var bestRad: f32 = 0.26;
  for (var dz: i32 = 0; dz <= 1; dz = dz + 1) {
    for (var dy: i32 = 0; dy <= 1; dy = dy + 1) {
      for (var dx: i32 = 0; dx <= 1; dx = dx + 1) {
        let cell = vec3<i32>(base) + vec3<i32>(dx, dy, dz);
        let h = hash3i(cell.x, cell.y, cell.z, seed);
        if (hashToFloat01(h) < 0.26) { continue; }
        let jx = 0.20 + 0.60 * hashToFloat01(pcg32(h ^ 0x13u));
        let jy = 0.20 + 0.60 * hashToFloat01(pcg32(h ^ 0x27u));
        let jz = 0.20 + 0.60 * hashToFloat01(pcg32(h ^ 0x41u));
        let center = vec3<f32>(cell) + vec3<f32>(jx, jy, jz);
        let diff = p - center;
        let d = length(diff);
        if (d < minDist) {
          minDist = d;
          bestVec = diff;
          bestRad = 0.16 + 0.20 * hashToFloat01(pcg32(h ^ 0x65u));
        }
      }
    }
  }
  let normD = minDist / max(bestRad, 0.05);
  let bowl = smoothstep(0.86, 0.22, normD);
  let dr = (normD - 0.88) / 0.13;
  let rimRing = exp(-(dr * dr));
  let slopeDir = bestVec / max(minDist, 1e-4);
  let sunSlope = dot(slopeDir, sunCel);
  let rimShade = rimRing * (0.42 + 0.58 * sunSlope) - bowl * 0.24 * sunSlope;
  return vec2<f32>(bowl, rimShade);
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
  var primarySunDir = vec3<f32>(0.0, 1.0, 0.0);
  if (MAX_SUNS > 0u) {
    let sunCount = min(cel.counts.x, MAX_SUNS);
    for (var si: u32 = 0u; si < sunCount; si = si + 1u) {
      let sDir = normalize(cel.suns[si].dirAndRadius.xyz);
      if (si == 0u) { primarySunDir = sDir; }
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
      let dustSunDim = 1.0 - u.effectSkyAndPost.w * (1.0 - u.skyZenith.w * 0.85) * 0.92;
      let sunDisc = smoothstep(cosOuter, cosInner, sDot) * 5.8 * skyVis * dustSunDim * smoothstep(-0.03, 0.02, dir.y);
      baseSky = baseSky + sCol * sunDisc;
    }
  }
  let primarySunCel = worldToCel(primarySunDir);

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

  // Physically Ray-Traced Non-Sun Celestial Objects (8 archetypes, sorted back-to-front on CPU)
  // 0: Ringed Giant  1: Cratered Moon  2: Ocean World   3: Volcanic Moon
  // 4: Ice Moon      5: Storm Giant    6: Great Comet   7: Spiral Galaxy
  var spaceCol = starGlow;
  if (MAX_MOONS > 0u) {
    let moonCount = min(cel.counts.y, MAX_MOONS);
    for (var mi: u32 = 0u; mi < moonCount; mi = mi + 1u) {
      let mn = cel.moons[mi];
      let planetDir = normalize(mn.dirAndRadius.xyz);
      let planetAngR = max(mn.dirAndRadius.w, 0.005);

      // Subtle atmospheric moonlight halo around visible lit solid bodies (0 for deep-sky objects)
      let mDot = dot(dir, planetDir);
      let mDotPos = max(1e-5, mDot);
      let mVis = mn.lightAndPhase.w;
      if (mVis > 0.01 && dir.y > -0.05) {
        let moonHalo = pow(mDotPos, 16.0) * 0.20 + pow(mDotPos, 64.0) * 0.16;
        let haloTint = mn.lightAndPhase.rgb + vec3<f32>(0.10, 0.14, 0.22) * mVis;
        baseSky = baseSky + haloTint * (moonHalo * (0.12 + 0.88 * nightVis));
      }

      // Fast frustum & horizon rejection (-0.52 clears long comet tails & wide spiral arms without pop)
      if (planetDir.y < -0.52 || mDot < 0.25) {
        continue;
      }

      let ringNormal = normalize(mn.ringNormalAndOpt.xyz);
      let ringOpt = mn.ringNormalAndOpt.w;
      let colA = mn.colorAAndBand.rgb;
      let bandFreq = mn.colorAAndBand.w;
      let colB = mn.colorBAndStyle.rgb;
      let bodyType = u32(mn.colorBAndStyle.w + 0.5);
      let ringAlbedoBase = mn.ringColorAndSeed.rgb;
      let mSeed = u32(mn.ringColorAndSeed.w) ^ u.worldParams.x;
      let aux = mn.auxParams;

      // ---------- TYPE 6: GREAT COMET (non-spherical glowing coma + anti-solar ion & curved dust tails) ----------
      if (bodyType == 6u) {
        if (mDot < 0.72) { continue; }
        var tailAxis = ringNormal;
        if (MAX_SUNS > 0u && cel.counts.x > 0u) {
          let rawTail = planetDir * dot(planetDir, primarySunDir) - primarySunDir;
          let rawLen = length(rawTail);
          if (rawLen > 0.05) {
            tailAxis = rawTail / rawLen;
          } else {
            tailAxis = normalize(ringNormal - planetDir * dot(ringNormal, planetDir));
          }
        } else {
          tailAxis = normalize(ringNormal - planetDir * dot(ringNormal, planetDir));
        }
        let tailPerp = normalize(cross(planetDir, tailAxis));

        let ang = acos(clamp(mDot, -1.0, 1.0));
        let tangRaw = dir - planetDir * mDot;
        let tangLen = length(tangRaw);
        var uTail: f32 = 0.0;
        var vTail: f32 = 0.0;
        if (tangLen > 1e-6) {
          let tang = tangRaw / tangLen;
          uTail = ang * dot(tang, tailAxis);
          vTail = ang * dot(tang, tailPerp);
        }

        let comaR = planetAngR;
        let rn = ang / max(comaR * 0.22, 1e-4);
        let nucleus = exp(-(rn * rn)) * 3.1;
        let rc = ang / max(comaR * 0.72, 1e-4);
        let innerComa = exp(-pow(max(rc, 1e-5), 1.45)) * 1.05;
        let outerComa = exp(-ang / max(comaR * 1.75, 1e-4)) * 0.34;

        let tailLen = max(bandFreq, 0.16);
        var ionCol = vec3<f32>(0.0);
        var dustCol = vec3<f32>(0.0);
        if (uTail > -comaR * 0.8 && uTail < tailLen * 1.25) {
          // Straight electric-cyan ion tail with subtle plasma streamer filaments
          let tIon = clamp(uTail / tailLen, 0.0, 1.0);
          let ionWidth = comaR * (0.20 + 0.50 * tIon);
          let vIonN = vTail / max(ionWidth, 1e-4);
          let ionTrans = exp(-(vIonN * vIonN));
          let ionLong = smoothstep(-comaR * 0.30, comaR * 0.55, uTail) * pow(max(1e-5, 1.0 - tIon), 1.55);
          let ionRays = 0.68 + 0.32 * fbm2D(uTail * 16.0 - u.cameraLocal.w * 0.14, vTail * 86.0, mSeed ^ 0x51A1u, 2);
          ionCol = ringAlbedoBase * (ionTrans * ionLong * ionRays * aux.y * 1.18);

          // Broader, gracefully curved warm golden-white dust tail
          let dustLen = tailLen * 0.90;
          let tDust = clamp(uTail / dustLen, 0.0, 1.0);
          let curveOff = aux.z * tDust * tDust;
          let vDust = vTail - curveOff;
          let dustWidth = comaR * (0.46 + aux.x * pow(max(tDust, 1e-5), 1.15));
          let vDustN = vDust / max(dustWidth, 1e-4);
          let dustTrans = exp(-(vDustN * vDustN));
          let dustLong = smoothstep(-comaR * 0.45, comaR * 0.55, uTail) * pow(max(1e-5, 1.0 - tDust), 1.45);
          let dustWisps = 0.76 + 0.24 * fbm2D(uTail * 9.5, vDust * 36.0, mSeed ^ 0x73D2u, 2);
          dustCol = colB * (dustTrans * dustLong * dustWisps * aux.w * 0.78);
        }

        let comaCol = colA * (innerComa + outerComa) + mix(colA, vec3<f32>(1.0), 0.72) * nucleus;
        let cometVis = mix(0.14, 1.35, pow(max(1e-5, 1.0 - daylight * 0.88), 1.45)) * sunGlareSuppression;
        spaceCol = spaceCol + (comaCol + ionCol + dustCol) * cometVis;
        continue;
      }

      // ---------- TYPE 7: TILTED SPIRAL GALAXY (non-spherical Andromeda-style disk & arms) ----------
      if (bodyType == 7u) {
        if (mDot < 0.70) { continue; }
        let galVis = clamp(pow(max(1e-5, nightVis), 0.82) * 1.28 + twilight * 0.36, 0.0, 1.38) * sunGlareSuppression;
        if (galVis <= 0.01) { continue; }

        let denom = dot(dir, ringNormal);
        if (abs(denom) > 0.001) {
          let planetPos = planetDir / planetAngR;
          let tDisk = dot(planetPos, ringNormal) / denom;
          if (tDisk > 0.0) {
            let hitG = dir * tDisk - planetPos;
            let r = length(hitG);
            if (r < 2.25) {
              let hitCel = worldToCelRaw(hitG);
              let nCel = worldToCel(ringNormal);
              let gRef = select(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(1.0, 0.0, 0.0), abs(nCel.y) > 0.92);
              let gU = normalize(cross(gRef, nCel));
              let gV = cross(nCel, gU);
              let gx = dot(hitCel, gU);
              let gy = dot(hitCel, gV);
              let theta = atan2(gy, select(gx, 1e-6, abs(gx) < 1e-6 && abs(gy) < 1e-6));

              // Smooth outer feather reaching strict 0 well before r=2.25 (zero hard oval rim)
              let rawFade = 1.0 - smoothstep(0.75, 2.08, r);
              let edgeFade = rawFade * rawFade;
              let bulge = (exp(-r * aux.x) * 1.65 + exp(-r * 1.55) * 0.36) * (1.0 - smoothstep(1.35, 2.10, r));
              let armCount = bandFreq;
              let twist = aux.z * (armCount * 0.5);
              let turb = fbm2D(gx * 2.3, gy * 2.3, mSeed ^ 0x3A11u, 3);
              let fine = fbm2D(gx * 6.5, gy * 6.5, mSeed ^ 0x8F2Cu, 2);
              let spiralPhase = theta * armCount + log(max(r, 0.055)) * twist;
              let armWave = 0.5 + 0.5 * cos(spiralPhase + turb * 1.85);
              let armRidge = pow(max(1e-5, armWave), 2.55);
              let armEnv = smoothstep(0.08, 0.34, r) * exp(-r * 1.12) * edgeFade;
              let arms = armRidge * armEnv * (0.72 + 0.52 * clamp(fine + 0.30, 0.0, 1.0));

              let dustWave = pow(max(1e-5, 0.5 + 0.5 * cos(spiralPhase + 0.90 + turb * 2.05)), 3.0);
              let dustMask = dustWave * smoothstep(0.14, 0.42, r) * (1.0 - smoothstep(1.15, 1.85, r)) * aux.y;
              let knots = smoothstep(0.16, 0.55, fine) * arms * aux.w;
              let outerHalo = exp(-r * 1.95) * 0.14 * edgeFade;

              var galCol = colA * (bulge + outerHalo * 0.45)
                         + colB * (arms * 1.45 + outerHalo * 0.55)
                         + ringAlbedoBase * (knots * 1.15);
              galCol = galCol * (1.0 - dustMask * 0.60);

              let coreOcc = clamp(bulge * 0.36 * galVis, 0.0, 0.72);
              spaceCol = spaceCol * (1.0 - coreOcc) + galCol * galVis;
            }
          }
        }
        continue;
      }

      // ---------- SOLID RAY-TRACED SPHERICAL WORLDS (TYPES 0..5) ----------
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

      // Outer sunlit atmospheric / cryo-plume halo skimming just outside the sphere limb (r in 1.0..1.10)
      if (disc <= 0.0 && bDot > 0.0 && (bodyType == 2u || bodyType == 4u || bodyType == 5u)) {
        let closestDist = sqrt(max(1.0, 1.0 - disc));
        if (closestDist < 1.11) {
          let limbN = normalize(dir * bDot - planetPos);
          let limbFalloff = exp(-((closestDist - 1.0) / 0.032));
          var haloCol = vec3<f32>(0.0);
          var haloBaseTint = ringAlbedoBase;
          var haloStr: f32 = 0.0;
          if (bodyType == 2u) {
            haloBaseTint = ringAlbedoBase;
            haloStr = aux.w * 0.52;
          } else if (bodyType == 5u) {
            haloBaseTint = mix(colB, vec3<f32>(0.85, 0.95, 1.0), 0.35);
            haloStr = aux.w * 0.38;
          } else {
            // Type 4: subtle shimmering cryovolcanic plume mist along sunlit ice limb
            let limbCel = worldToCel(limbN);
            let plumeWisp = 0.45 + 0.55 * smoothstep(-0.1, 0.55, fbm3D(limbCel.x * 5.0, limbCel.y * 5.0, limbCel.z * 5.0, mSeed ^ 0x61C2u, 2));
            haloBaseTint = mix(colB, ringAlbedoBase, 0.30);
            haloStr = aux.z * plumeWisp * 0.32;
          }
          if (MAX_SUNS > 0u && cel.counts.x > 0u) {
            let sunCount = min(cel.counts.x, MAX_SUNS);
            for (var si: u32 = 0u; si < sunCount; si = si + 1u) {
              let sDir = normalize(cel.suns[si].dirAndRadius.xyz);
              let sCol = cel.suns[si].colorAndPower.rgb * min(cel.suns[si].colorAndPower.w, 1.0);
              let sunArc = smoothstep(-0.16, 0.46, dot(limbN, sDir));
              haloCol = haloCol + sCol * haloBaseTint * (sunArc * limbFalloff * haloStr);
            }
          }
          spaceCol = spaceCol + haloCol;
        }
      }

      if (disc > 0.0 && bDot > 0.0) {
        let sDisc = sqrt(disc);
        tPlanet = bDot - sDisc;
        hitPlanet = true;
        planetCov = smoothstep(0.0, 0.085, sDisc);

        let hitP = dir * tPlanet - planetPos;
        let pn = normalize(hitP);
        // Evaluate procedural features in celestial space so they stay locked to the body as the sky rotates
        let pnCel = worldToCel(pn);
        let bandY = dot(pn, ringNormal);

        var pCol = colA;
        var selfEmit = vec3<f32>(0.0);
        var specMask: f32 = 0.0;
        var specPower: f32 = 36.0;
        var specStrength: f32 = 0.0;
        var rimTint = vec3<f32>(1.0);
        var rimStrength: f32 = 0.16;
        var rimPower: f32 = 3.8;

        if (bodyType == 0u) {
          // 0: Ringed Gas Giant — classic turbulent banded atmosphere
          let turb = fbm3D(pnCel.x * 3.8, pnCel.y * 5.2, pnCel.z * 3.8, mSeed ^ 123u, 3);
          let storm = sin(bandY * bandFreq + turb * 2.4) * 0.5 + 0.5;
          let eqBand = sin(bandY * (bandFreq * 0.42) - turb * 1.1) * 0.5 + 0.5;
          pCol = mix(mix(colA * 0.78, colB * 0.92, storm), mix(colA, colB, 0.85), eqBand * 0.34);
        } else if (bodyType == 1u) {
          // 1: Cratered Rocky Moon — dark basalt maria + two-scale Voronoi impact craters
          let mariaN = fbm3D(pnCel.x * 2.3, pnCel.y * 2.3, pnCel.z * 2.3, mSeed ^ 733u, 3);
          let maria = smoothstep(-0.24, 0.46, mariaN);
          let cLarge = evalCraterField(pnCel * (bandFreq * 0.55), primarySunCel, mSeed ^ 0x1931u);
          let cSmall = evalCraterField(pnCel * (bandFreq * 1.35), primarySunCel, mSeed ^ 0x2B47u);
          let bowl = clamp((cLarge.x * 0.85 + cSmall.x * 0.55) * aux.y, 0.0, 1.0);
          let rim = (cLarge.y * 0.85 + cSmall.y * 0.52) * aux.z;
          let regolith = mix(colA * (0.58 + 0.14 * (1.0 - aux.x)), colB * 0.95, maria);
          let micro = noise3D(pnCel.x * 16.0, pnCel.y * 16.0, pnCel.z * 16.0, mSeed ^ 991u) * 0.05;
          pCol = clamp(regolith * (1.0 - bowl * 0.36 + micro) + ringAlbedoBase * max(0.0, rim) * 0.85, vec3<f32>(0.02), vec3<f32>(1.0));
          rimStrength = 0.08;
        } else if (bodyType == 2u) {
          // 2: Ocean & Cloud Exoplanet — continents, specular ocean glint, polar caps, clouds, Rayleigh limb
          let poleCel = worldToCel(ringNormal);
          let absLat = abs(dot(pnCel, poleCel));
          let contWarp = fbm3D(pnCel.x * 2.1, pnCel.y * 2.1, pnCel.z * 2.1, mSeed ^ 0x1021u, 2) * 0.44;
          let contH = fbm3D(
            pnCel.x * bandFreq + contWarp,
            pnCel.y * bandFreq - contWarp * 0.6,
            pnCel.z * bandFreq + contWarp * 0.8,
            mSeed ^ 0x2032u,
            4
          );
          let landMask = smoothstep(aux.y - 0.022, aux.y + 0.022, contH);
          let coastMask = smoothstep(aux.y - 0.12, aux.y, contH) * (1.0 - landMask);
          let highland = smoothstep(aux.y + 0.18, aux.y + 0.50, contH);
          let oceanCol = mix(colA * 0.86, mix(colA, ringAlbedoBase, 0.52), coastMask * 0.68);
          let landCol = mix(colB * 1.08, mix(colB * 0.72, vec3<f32>(0.68, 0.56, 0.42), 0.56), highland);
          var surfCol = mix(oceanCol, landCol, landMask);

          let polarNoise = fbm3D(pnCel.x * 4.5, pnCel.y * 4.5, pnCel.z * 4.5, mSeed ^ 0x3043u, 2) * 0.09;
          let iceCap = smoothstep(aux.z - 0.05, aux.z + 0.04, absLat + polarNoise);
          surfCol = mix(surfCol, vec3<f32>(0.93, 0.96, 0.99), iceCap);

          let cWarp = fbm3D(pnCel.x * 3.0, pnCel.y * 5.0, pnCel.z * 3.0, mSeed ^ 0x4054u, 2);
          let cRaw = fbm3D(pnCel.x * 4.2 + cWarp * 0.85, pnCel.y * 6.4, pnCel.z * 4.2 - cWarp * 0.75, mSeed ^ 0x5065u, 3);
          let cloudThresh = 0.58 - aux.x * 0.62;
          let cloudMask = smoothstep(cloudThresh, cloudThresh + 0.34, cRaw);
          let cloudShadow = smoothstep(cloudThresh - 0.06, cloudThresh + 0.24, cRaw) * (1.0 - cloudMask * 0.72) * 0.24;
          surfCol = surfCol * (1.0 - cloudShadow);
          pCol = mix(surfCol, vec3<f32>(0.96, 0.98, 1.00), cloudMask * 0.84);

          specMask = (1.0 - landMask) * (1.0 - iceCap) * (1.0 - cloudMask);
          specPower = 44.0;
          specStrength = 0.62;
          rimTint = ringAlbedoBase;
          rimStrength = 0.44 * aux.w;
          rimPower = 2.7;
        } else if (bodyType == 3u) {
          // 3: Volcanic / Magma Moon — dark basalt crust split by self-luminous lava veins & calderas
          let vWarp = vec3<f32>(
            fbm3D(pnCel.x * 2.5, pnCel.y * 2.5, pnCel.z * 2.5, mSeed ^ 0x1A2Bu, 2),
            fbm3D(pnCel.x * 2.5 + 11.3, pnCel.y * 2.5 - 7.1, pnCel.z * 2.5 + 5.9, mSeed ^ 0x3C4Du, 2),
            fbm3D(pnCel.x * 2.5 - 8.7, pnCel.y * 2.5 + 13.4, pnCel.z * 2.5 - 4.2, mSeed ^ 0x5E6Fu, 2)
          );
          let vp = pnCel * bandFreq + vWarp * 1.12;
          let crackA = 1.0 - abs(fbm3D(vp.x, vp.y, vp.z, mSeed ^ 0x7111u, 3));
          let crackB = 1.0 - abs(noise3D(vp.x * 1.85 + 7.2, vp.y * 1.85 - 3.9, vp.z * 1.85 + 5.1, mSeed ^ 0x9223u));
          let fissure = smoothstep(aux.y, 0.992, crackA) + smoothstep(aux.y + 0.04, 0.996, crackB) * 0.55;
          let caldN = fbm3D(pnCel.x * (bandFreq * 0.85) + vWarp.x * 0.35, pnCel.y * (bandFreq * 0.85), pnCel.z * (bandFreq * 0.85), mSeed ^ 0xB335u, 2);
          let caldera = smoothstep(aux.z, aux.z + 0.22, caldN) * smoothstep(0.62, 0.92, crackA);
          let lavaMask = clamp(fissure + caldera * 1.25, 0.0, 1.45);

          let ashMix = smoothstep(-0.28, 0.52, caldN);
          pCol = mix(colA * 0.65, colB * 0.82, ashMix) * (1.0 - clamp(lavaMask, 0.0, 1.0) * 0.78);

          let lavaPulse = 0.88 + 0.12 * sin(u.cameraLocal.w * 0.85 + caldN * 14.0);
          let hotCore = smoothstep(0.55, 1.30, lavaMask);
          let lavaCol = mix(ringAlbedoBase * 1.25, vec3<f32>(1.0, 0.86, 0.36), hotCore);
          selfEmit = lavaCol * (lavaMask * aux.x * lavaPulse * mix(0.50, 1.20, nightVis) * 0.82);

          rimTint = mix(ringAlbedoBase, colB, 0.35);
          rimStrength = 0.22 * aux.w;
          rimPower = 3.2;
        } else if (bodyType == 4u) {
          // 4: Glacial Cracked Ice Moon — bright icy shell crisscrossed by tectonic lineae rifts
          let iw = fbm3D(pnCel.x * 2.2, pnCel.y * 2.2, pnCel.z * 2.2, mSeed ^ 0x2244u, 2) * 0.65;
          let q1 = pnCel * bandFreq + vec3<f32>(iw, -iw * 0.7, iw * 0.5);
          let q2 = vec3<f32>(
            pnCel.z * 0.80 + pnCel.x * 0.60,
            pnCel.y * 0.85 - pnCel.x * 0.52,
            pnCel.x * 0.72 - pnCel.z * 0.68
          ) * (bandFreq * 1.32) + vec3<f32>(-iw * 0.5, iw * 0.8, -iw * 0.4);
          let c1 = 1.0 - abs(fbm3D(q1.x, q1.y, q1.z, mSeed ^ 0x4466u, 3));
          let c2 = 1.0 - abs(fbm3D(q2.x, q2.y, q2.z, mSeed ^ 0x6688u, 2));
          let line1 = smoothstep(0.83, 0.985, c1);
          let line2 = smoothstep(0.85, 0.990, c2);
          let rift = clamp(max(line1, line2 * 0.85) * aux.x, 0.0, 1.0);
          let shoulder = smoothstep(0.73, 0.86, max(c1, c2 * 0.95)) * (1.0 - rift);
          let frostPatch = smoothstep(-0.30, 0.50, fbm3D(pnCel.x * 3.1, pnCel.y * 3.1, pnCel.z * 3.1, mSeed ^ 0x88AAu, 3));
          let iceBase = mix(colA, colB, frostPatch);
          pCol = mix(clamp(iceBase + vec3<f32>(0.08) * shoulder, vec3<f32>(0.0), vec3<f32>(1.0)), ringAlbedoBase * 0.62, rift * 0.90);

          specMask = 1.0 - rift * 0.85;
          specPower = 18.0;
          specStrength = 0.24 * aux.y;
          rimTint = mix(colB, ringAlbedoBase, 0.28);
          rimStrength = 0.28;
          rimPower = 3.0;
        } else {
          // 5: Unringed Storm Giant — turbulent zonal belts + swirling Great Storm Vortex eye
          // Bias vortex longitude slightly toward the sunlit portion of the visible hemisphere so it's always clear
          let poleCel = worldToCel(ringNormal);
          let subViewer = normalize(worldToCel(-planetDir) + primarySunCel * 0.45);
          let frontRaw = subViewer - poleCel * dot(subViewer, poleCel);
          let frontEq = normalize(select(vec3<f32>(1.0, 0.0, 0.0), frontRaw, length(frontRaw) > 1e-4));
          let sideEq = cross(poleCel, frontEq);
          let lat = asin(clamp(dot(pnCel, poleCel), -1.0, 1.0));
          let eqX = dot(pnCel, frontEq);
          let eqZ = dot(pnCel, sideEq);
          let lon = atan2(eqZ, select(eqX, 1e-6, abs(eqX) < 1e-6 && abs(eqZ) < 1e-6));

          let vLat = aux.x;
          let vLon = aux.y * 0.65;
          let vRad = max(aux.z, 0.14);
          let dLat = (lat - vLat) / (vRad * 0.66);
          let dLon = (lon - vLon) / (vRad * 1.18);
          let rEll = sqrt(dLat * dLat + dLon * dLon);
          let swirlAmt = smoothstep(1.42, 0.0, rEll);
          let swirlAng = swirlAmt * swirlAmt * 4.4;
          let cs = cos(swirlAng);
          let sn = sin(swirlAng);
          let sLon = dLon * cs - dLat * sn;
          let sLat = dLon * sn + dLat * cs;

          let turb = fbm3D(
            pnCel.x * 4.2 + sLon * swirlAmt * 0.85,
            pnCel.y * 5.6,
            pnCel.z * 4.2 + sLat * swirlAmt * 0.85,
            mSeed ^ 0x4123u,
            3
          );
          let bandA = sin(lat * bandFreq + turb * 2.8) * 0.5 + 0.5;
          let bandB = sin(lat * (bandFreq * 0.44) - turb * 1.4) * 0.5 + 0.5;
          var stormCol = mix(colA * 0.78, colB * 0.96, bandA);
          stormCol = mix(stormCol, mix(colA, colB, 0.72), bandB * 0.36);

          let eyeCore = smoothstep(1.05, 0.16, rEll);
          let dc = (rEll - 1.04) / 0.16;
          let eyeCollar = exp(-(dc * dc));
          let eyeAng = atan2(sLat, select(sLon, 1e-6, abs(sLon) < 1e-6 && abs(sLat) < 1e-6));
          let eyeSpiral = 0.5 + 0.5 * sin(eyeAng * 3.0 + rEll * 9.0 + turb * 2.2);
          let vortexTone = mix(ringAlbedoBase * 0.78, mix(ringAlbedoBase, colB, 0.36), eyeSpiral);
          stormCol = mix(stormCol, mix(colB, vec3<f32>(0.98), 0.40), eyeCollar * 0.42);
          pCol = mix(stormCol, vortexTone, eyeCore * 0.92);

          rimTint = mix(colB, vec3<f32>(0.88, 0.96, 1.0), 0.35);
          rimStrength = 0.34 * aux.w;
          rimPower = 2.9;
        }

        // Sum phase-accurate 3D spherical illumination, ring shadows, specular glint & atmospheric rim
        var totalLit = vec3<f32>(0.0);
        var totalRim = vec3<f32>(0.0);
        var totalSpec = vec3<f32>(0.0);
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
            let fres = pow(max(1e-5, 1.0 - max(0.0, dot(pn, -dir))), rimPower);
            let rim = fres * smoothstep(-0.08, 0.42, sunFacing) * rimStrength;
            totalLit = totalLit + sCol * lit;
            totalRim = totalRim + sCol * rimTint * rim;

            if (specStrength > 0.001 && specMask > 0.001 && sunFacing > 0.0) {
              let hvRaw = sDir - dir;
              let halfV = hvRaw / max(length(hvRaw), 1e-4);
              let ndh = max(1e-5, dot(pn, halfV));
              let spec = pow(ndh, specPower) * smoothstep(0.0, 0.24, sunFacing) * specMask * specStrength;
              totalSpec = totalSpec + sCol * spec;
            }
          }
        } else {
          // Sunless fallback: faint cosmic starlight
          totalLit = vec3<f32>(0.22, 0.28, 0.42);
        }

        // Pure zero radiance on passive unlit hemispheres so worlds occlude stars/back-rings cleanly;
        // volcanic moons add self-luminous molten lava veins (boosted softly on their dark hemisphere).
        let darkSideBoost = mix(1.30, 0.70, clamp(length(totalLit), 0.0, 1.0));
        planetLit = pCol * (totalLit * 0.88) + totalRim + totalSpec + selfEmit * darkSideBoost;
      }

      // Ray-plane intersection for planetary rings (only Ringed Gas Giants have ringOpt > 0.01)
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
      // 1) Back Ring -> 2) Opaque World (100% occludes back ring, stars & deeper galaxies/comets) -> 3) Front Ring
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
  // while nighttime atmosphere turns crystal clear so stars, planets, comets & galaxies shine sharply.
  // Heavy Dust Maelstroms veil space & upper sky behind dense suspended ochre particulate.
  let openAir = 1.0 - u.skyZenith.w * 0.85;
  let dustEnv = u.effectSkyAndPost.w * openAir;
  let elecRate = u.effectElectric.w * openAir;
  let atmTrans = smoothstep(-0.02, 0.24, dir.y) * mix(0.86, 0.98, nightVis) * (1.0 - dustEnv * 0.92);
  var sky = baseSky + spaceCol * atmTrans;

  // Wispy high-altitude domain-warped alien cirrus + storm cloud decks (in front of sky & moons)
  if (dir.y > 0.02 && dir.y < 0.98) {
    let cloudBoost = u.effectSkyAndPost.x;
    let flash = u.effectWindAndFlash.w * openAir;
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

    // Voltaic Squall: brooding intracloud plasma veins + localized sheet lightning erupting above strike points
    if (elecRate > 0.02) {
      let veinNoise = 1.0 - abs(fbm2D(cloudUV.x * 2.2 + u.cameraLocal.w * 0.06, cloudUV.y * 2.2 - u.cameraLocal.w * 0.04, u.worldParams.x ^ 0x6A3Bu, 3));
      let cloudVein = pow(max(1e-5, smoothstep(0.62, 0.96, veinNoise)), 3.0);
      let idleSpark = pow(max(1e-5, sin(u.cameraLocal.w * 5.2 + cn * 9.0 + w1 * 7.0)), 14.0) * elecRate * 0.55;
      var strikeFocus: f32 = 0.45;
      if (flash > 0.01) {
        let toStrike = u.effectElectric.xyz - u.cameraLocal.xyz;
        let strikeLen = length(toStrike);
        if (strikeLen > 1.0) {
          let sDir = normalize(vec3<f32>(toStrike.x, max(toStrike.y + 70.0, 35.0), toStrike.z));
          strikeFocus = 0.35 + 1.35 * pow(max(1e-5, dot(dir, sDir)), 5.0);
        }
      }
      let sheetGlow = (flash * strikeFocus * (0.45 + 0.55 * smoothstep(0.0, 0.4, cn) + cloudVein * 2.1) + cloudVein * idleSpark);
      cloudCol = cloudCol + vec3<f32>(0.72, 0.82, 1.55) * sheetGlow;
    } else if (flash > 0.01) {
      cloudCol = cloudCol + vec3<f32>(0.76, 0.84, 1.45) * (flash * (0.45 + 0.55 * smoothstep(0.0, 0.4, cn)));
    }

    let cloudAlpha = cloudMask * mix(mix(0.22, 0.26, daylight), 0.78, cloudBoost);
    sky = mix(sky, cloudCol, cloudAlpha);
  }

  // Distant Sky-Reaching Regional Effect Indicators (visible ~400 m .. 4.2 km beyond fogEnd,
  // growing naturally in 3D perspective and dissolving smoothly into local storm effects on entry)
  let distCount = min(u32(distEff.header.x + 0.5), MAX_DISTANT_EFFECTS);
  if (distCount > 0u && openAir > 0.02 && dir.y > -0.22 && dir.y < 0.96) {
    let tNow = u.cameraLocal.w;
    let camWorldY = u.cameraLocal.y + f32(u.originChunk.y) * CHUNK_WORLD_SIZE;
    let litScale = 0.22 + 0.78 * daylight;
    let localDustMask = 1.0 - dustEnv * 0.82;

    for (var di: u32 = 0u; di < distCount; di = di + 1u) {
      let item = distEff.items[di];
      let hit = intersectEffectColumn(dir, item);
      if (hit.y <= hit.x) { continue; }

      let tEnter = hit.x;
      let tExit = hit.y;
      let chord = hit.z;
      let edgeDist = hit.w;
      let tSample = mix(tEnter, 0.5 * (tEnter + tExit), 0.42);
      let topH = max(item.visual.x, 120.0);
      let altY = camWorldY + dir.y * tSample;
      let hNorm = altY / topH;
      if (hNorm < -0.28 || hNorm > 1.32) { continue; }

      let farFade = 1.0 - smoothstep(2600.0, 4200.0, edgeDist);
      let enterFade = 1.0 - smoothstep(0.08, 0.86, item.state.z);
      let baseVis = openAir * farFade * enterFade * localDustMask;
      if (baseVis <= 0.004) { continue; }

      let cXZ = item.posRadType.xy;
      let rad = max(item.posRadType.z, 1.0);
      let hitPosXZ = dir.xz * tSample - cXZ;
      let azCol = atan2(hitPosXZ.y, select(hitPosXZ.x, 1e-5, abs(hitPosXZ.x) < 1e-5 && abs(hitPosXZ.y) < 1e-5));
      let colNorm = normalize(vec3<f32>(hitPosXZ.x, rad * 0.26, hitPosXZ.y));
      let sunFacing = dot(colNorm, primarySunDir) * 0.5 + 0.5;
      let phase = item.visual.w;
      let pulse = item.state.w;
      let effIdx = u32(item.posRadType.w + 0.5);
      // Soft distant atmospheric perspective blends extreme-range storms gently into horizon sky
      let distHaze = smoothstep(700.0, 3400.0, edgeDist) * 0.46;
      // Ground cleanly below the horizon line so distant storms never float above distant valleys
      let horizBase = smoothstep(-0.20, -0.02, dir.y);

      if (effIdx == 0u) {
        // 0: Ochre Dust Maelstrom — towering billowing sandstorm wall + spiraling vortex funnel
        let swirlU = azCol * 2.4 + tNow * 0.26 - hNorm * 3.8 + phase;
        let swirlV = hNorm * 3.2 - tNow * 0.07;
        let turb = fbm2D(swirlU, swirlV, u.worldParams.x ^ 0x5197u, 3) * 0.5 + 0.5;
        let streaks = noise2D(swirlU * 2.8 + tNow * 0.40, swirlV * 2.6, u.worldParams.x ^ 0x8317u) * 0.5 + 0.5;

        // Billowing turbulent edge erosion breaks up any straight cylinder silhouette
        let ragged = chord - (1.0 - turb) * 0.38;
        let lowerWall = smoothstep(0.06, 0.72, ragged) * (1.0 - smoothstep(0.32 + turb * 0.22, 0.72 + turb * 0.22, hNorm));
        let funnelCore = smoothstep(0.24, 0.86, ragged) * smoothstep(0.12, 0.52, hNorm) * (1.0 - smoothstep(0.66 + turb * 0.28, 1.05 + turb * 0.22, hNorm));
        let anvilFlare = smoothstep(0.10, 0.74, ragged) * smoothstep(0.58, 0.82, hNorm) * (1.0 - smoothstep(0.84 + turb * 0.20, 1.12 + turb * 0.16, hNorm));
        let shape = clamp((lowerWall * 1.02 + funnelCore * 1.12 + anvilFlare * 0.65) * (0.62 + 0.52 * turb), 0.0, 1.0);
        let alpha = shape * horizBase * baseVis * 0.90;

        if (alpha > 0.005) {
          let shadowCol = vec3<f32>(0.46, 0.24, 0.11) * litScale;
          let sunlitCol = vec3<f32>(0.96, 0.64, 0.29) * litScale;
          let crestCol  = vec3<f32>(1.00, 0.78, 0.44) * litScale;
          var dustCol = mix(shadowCol, sunlitCol, clamp(sunFacing * 0.78 + turb * 0.28, 0.0, 1.0));
          dustCol = mix(dustCol, crestCol, clamp(streaks * 0.35 + smoothstep(0.55, 1.0, hNorm) * sunFacing * 0.35, 0.0, 0.65));
          dustCol = mix(dustCol, baseSky, distHaze);
          sky = mix(sky, dustCol, alpha);
        }
      } else if (effIdx == 4u) {
        // 4: Voltaic Squall — brooding dark supercell thunderhead anvil + flickering silhouette lightning
        let cU = azCol * 2.2 + tNow * 0.05 + phase;
        let cV = hNorm * 3.1;
        let cn = fbm2D(cU, cV, u.worldParams.x ^ 0x4A29u, 3) * 0.5 + 0.5;
        let ragged = chord - (1.0 - cn) * 0.34;

        let rainShaft = smoothstep(0.32, 0.82, ragged) * (1.0 - smoothstep(0.24, 0.48, hNorm)) * 0.76;
        let towerCore = smoothstep(0.22, 0.78, ragged) * smoothstep(0.14, 0.34, hNorm) * (1.0 - smoothstep(0.72, 1.02, hNorm));
        let anvilTop  = smoothstep(0.06, 0.62, ragged) * smoothstep(0.60, 0.80, hNorm) * (1.0 - smoothstep(0.84 + cn * 0.16, 1.10 + cn * 0.14, hNorm));
        let shape = clamp((rainShaft + towerCore * 1.08 + anvilTop * 1.02) * (0.68 + 0.44 * cn), 0.0, 1.0);
        let alpha = shape * horizBase * baseVis * 0.90;

        if (alpha > 0.005) {
          let darkBelly = vec3<f32>(0.045, 0.055, 0.14) * (0.35 + 0.65 * daylight);
          let anvilRim  = vec3<f32>(0.24, 0.27, 0.48) * litScale;
          var stormCol = mix(darkBelly, anvilRim, clamp(sunFacing * 0.65 * smoothstep(0.32, 0.95, hNorm) + cn * 0.22, 0.0, 1.0));

          // Flickering intracloud lightning + vertical silhouette bolt beneath the distant thunderhead
          let idleFlicker = pow(max(1e-5, sin(tNow * 4.8 + phase * 3.0 + cn * 8.0)), 14.0) * 0.32;
          let flashPow = max(pulse, idleFlicker);
          if (flashPow > 0.02) {
            let coreFlash = smoothstep(0.25, 0.85, chord) * smoothstep(0.18, 0.82, hNorm) * (0.45 + 0.55 * cn);
            let snapT = floor(tNow * 22.0 + phase * 7.0);
            let boltAz = sin(snapT * 13.7 + phase) * 0.45;
            let zig = sin(hNorm * 28.0 + snapT * 5.3) * 0.07;
            let boltDist = abs(sin((azCol - boltAz) * 0.5) + zig);
            let boltLine = (1.0 - smoothstep(0.004, 0.022, boltDist)) * (1.0 - smoothstep(0.08, 0.55, hNorm)) * smoothstep(0.35, 0.72, chord) * pulse;
            stormCol = stormCol + vec3<f32>(0.68, 0.78, 1.55) * (coreFlash * flashPow * 1.45)
                                + vec3<f32>(0.92, 0.96, 1.80) * (boltLine * 3.2);
          }
          stormCol = mix(stormCol, baseSky, distHaze * 0.75);
          sky = mix(sky, stormCol, alpha);
        }
      } else if (effIdx == 5u) {
        // 5: Cinderfall Drift — towering dark volcanic ash plume with smoldering ember-orange underbelly
        let driftU = azCol * 2.2 - tNow * 0.06 + hNorm * 1.2 + phase;
        let driftV = hNorm * 3.2 - tNow * 0.04;
        let an = fbm2D(driftU, driftV, u.worldParams.x ^ 0x7135u, 3) * 0.5 + 0.5;
        let ragged = chord - (1.0 - an) * 0.34;
        let stem = smoothstep(0.36, 0.86, ragged) * (1.0 - smoothstep(0.56, 0.92, hNorm));
        let canopy = smoothstep(0.08, 0.66, ragged) * smoothstep(0.50, 0.78, hNorm) * (1.0 - smoothstep(0.82 + an * 0.18, 1.10 + an * 0.15, hNorm));
        let shape = clamp((stem * 1.05 + canopy * 0.98) * (0.68 + 0.45 * an), 0.0, 1.0);
        let alpha = shape * horizBase * baseVis * 0.86;
        if (alpha > 0.005) {
          let ashDark = vec3<f32>(0.11, 0.10, 0.12) * (0.30 + 0.70 * daylight);
          let ashLit  = vec3<f32>(0.34, 0.30, 0.28) * litScale;
          let emberGlow = vec3<f32>(1.05, 0.38, 0.08) * ((1.0 - smoothstep(0.02, 0.54, hNorm)) * smoothstep(0.32, 0.85, chord) * (0.42 + 0.38 * an) * (0.70 + 0.55 * nightVis));
          var ashCol = mix(ashDark, ashLit, sunFacing * 0.72 * smoothstep(0.25, 0.92, hNorm)) + emberGlow;
          ashCol = mix(ashCol, baseSky, distHaze * 0.85);
          sky = mix(sky, ashCol, alpha);
        }
      } else if (effIdx == 3u) {
        // 3: Grav-Shear Anomaly — softly billowing vertical cyan-violet aurora curtains
        let bend = sin(hNorm * 3.8 - tNow * 0.45 + phase) * 0.45;
        let curtains = smoothstep(0.22, 0.90, 0.5 + 0.5 * sin(azCol * 4.5 + bend + tNow * 0.35 + phase + sin(azCol * 2.0 - tNow * 0.20) * 1.2));
        let rays = 0.62 + 0.38 * sin(azCol * 14.0 + bend * 2.2 + tNow * 0.9 + hNorm * 3.5);
        let altBand = smoothstep(0.10, 0.34, hNorm) * (1.0 - smoothstep(0.68, 1.15, hNorm));
        let aurMask = smoothstep(0.22, 0.86, chord) * curtains * rays * altBand * horizBase * baseVis;
        if (aurMask > 0.004) {
          let aurCol = mix(vec3<f32>(0.20, 0.96, 1.00), vec3<f32>(0.68, 0.42, 1.05), clamp(hNorm * 1.1, 0.0, 1.0));
          sky = sky + aurCol * (aurMask * (0.24 + 0.54 * nightVis));
        }
      } else if (effIdx == 2u) {
        // 2: Astral Spindle Migration — luminous high-altitude rose-magenta / violet cosmic procession veil
        let wave = 0.5 + 0.5 * sin(azCol * 3.5 - tNow * 0.25 + phase + hNorm * 4.0);
        let shimmer = 0.60 + 0.40 * sin(azCol * 12.0 + tNow * 0.75 - hNorm * 5.0);
        let band = smoothstep(0.18, 0.42, hNorm) * (1.0 - smoothstep(0.68, 1.08, hNorm));
        let veilMask = smoothstep(0.18, 0.84, chord) * band * (0.45 + 0.55 * wave) * shimmer * horizBase * baseVis;
        if (veilMask > 0.004) {
          let astralCol = mix(vec3<f32>(0.94, 0.42, 0.86), vec3<f32>(0.54, 0.46, 1.05), clamp(wave, 0.0, 1.0));
          sky = sky + astralCol * (veilMask * (0.24 + 0.50 * nightVis));
        }
      } else if (effIdx == 1u) {
        // 1: Xenomycelial Ichor Bloom — eerie low bioluminescent emerald-chartreuse horizon mist dome
        let mistN = fbm2D(azCol * 2.6 + phase, hNorm * 3.0 - tNow * 0.06, u.worldParams.x ^ 0x2C91u, 2) * 0.5 + 0.5;
        let dome = smoothstep(0.16, 0.84, chord - (1.0 - mistN) * 0.25) * (1.0 - smoothstep(0.32, 0.96, hNorm)) * (0.60 + 0.40 * mistN);
        let glowMask = dome * horizBase * baseVis;
        if (glowMask > 0.004) {
          let ichorCol = mix(vec3<f32>(0.18, 0.68, 0.22), vec3<f32>(0.52, 0.98, 0.28), mistN);
          sky = sky + ichorCol * (glowMask * (0.20 + 0.46 * nightVis) * (0.82 + 0.18 * pulse));
        }
      }
    }
  }

  // Towering billowing ochre sandstorm wall overhead inside Dust Maelstroms
  if (dustEnv > 0.01) {
    let t = u.cameraLocal.w;
    let wDir = u.effectWindAndFlash.xy;
    let az = atan2(dir.z, dir.x);
    let windSweep = dot(dir.xz, vec2<f32>(-wDir.y, wDir.x));
    let dUV = vec2<f32>(az * 1.9 + windSweep * 1.6 - t * 0.16, dir.y * 4.4 - t * 0.05);
    let billowA = fbm2D(dUV.x, dUV.y, u.worldParams.x ^ 0x5B21u, 3);
    let billowB = fbm2D(dUV.x * 2.1 - t * 0.28, dUV.y * 1.8 + billowA * 0.65, u.worldParams.x ^ 0x9E43u, 2);
    let billow = clamp(0.5 + billowA * 0.42 + billowB * 0.30, 0.0, 1.0);
    let elevVeil = mix(0.42, 0.96, 1.0 - smoothstep(-0.05, 0.85, dir.y));
    let dustWallCol = mix(u.fogColor.rgb * 0.86, u.skyHorizon.rgb * 1.06, billow);
    sky = mix(sky, dustWallCol, dustEnv * elevVeil * (0.58 + 0.32 * billow));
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
@group(0) @binding(6) var<uniform> distEff: DistantEffectsUniforms;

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

  // Depth-aware regional weather immersion: approaching distant storm walls (< fogEnd),
  // local blowing Dust Maelstrom curtains & Voltaic Squall charged rain
  let openAir = 1.0 - u.skyZenith.w * 0.85;
  let dustEnv = u.effectSkyAndPost.w * openAir;
  let elecEnv = u.effectElectric.w * openAir;
  let flash = u.effectWindAndFlash.w * openAir;
  let distCount = min(u32(distEff.header.x + 0.5), MAX_DISTANT_EFFECTS);
  let baseFogEnd = max(distEff.header.w, 120.0);
  let t = u.cameraLocal.w;

  // Quick check whether any distant storm's leading edge is close enough to cross inside fogEnd
  var hasApproaching = false;
  if (distCount > 0u && openAir > 0.02) {
    for (var di: u32 = 0u; di < distCount; di = di + 1u) {
      let it = distEff.items[di];
      let edgeD = max(0.0, length(it.posRadType.xy) - it.posRadType.z);
      if (edgeD < baseFogEnd * 1.20 && it.state.z < 0.82) {
        hasApproaching = true;
        break;
      }
    }
  }

  if (dustEnv > 0.01 || elecEnv > 0.01 || flash > 0.01 || hasApproaching) {
    let ndc = vec2<f32>(in.uv.x * 2.0 - 1.0, 1.0 - in.uv.y * 2.0);
    let pNear = u.invViewProj * vec4<f32>(ndc, 0.0, 1.0);
    let pFar = u.invViewProj * vec4<f32>(ndc, 1.0, 1.0);
    let viewDir = normalize(pFar.xyz / pFar.w - pNear.xyz / pNear.w);

    let depthDims = vec2<f32>(textureDimensions(depthTex));
    let px = vec2<i32>(clamp(in.uv * depthDims, vec2<f32>(0.0), depthDims - vec2<f32>(1.0)));
    let sceneDepth = textureLoad(depthTex, px, 0);
    var sceneDist: f32 = u.screenParams.w;
    if (sceneDepth < 0.9994) {
      let pScene = u.invViewProj * vec4<f32>(ndc, sceneDepth, 1.0);
      sceneDist = length(pScene.xyz / pScene.w - u.cameraLocal.xyz);
    }

    // Approaching storm wall engulfing visible mountains/terrain once a storm crosses inside fogEnd
    // (sky pixels >= 0.9994 already rendered the matching upper maelstrom/thunderhead in fs_sky!)
    if (hasApproaching && sceneDepth < 0.9994) {
      let camWorldY = u.cameraLocal.y + f32(u.originChunk.y) * CHUNK_WORLD_SIZE;
      let daylight = distEff.header.y;
      let nightVis = distEff.header.z;
      let litScale = 0.22 + 0.78 * daylight;

      for (var di: u32 = 0u; di < distCount; di = di + 1u) {
        let item = distEff.items[di];
        if (item.state.z >= 0.82) { continue; }
        let edgeD = max(0.0, length(item.posRadType.xy) - item.posRadType.z);
        if (edgeD >= baseFogEnd * 1.20) { continue; }

        let hit = intersectEffectColumn(viewDir, item);
        if (hit.y <= hit.x) { continue; }
        let marchStart = max(0.0, hit.x);
        let marchEnd = min(sceneDist, hit.y);
        let pathInStorm = max(0.0, marchEnd - marchStart);
        if (pathInStorm <= 1.0) { continue; }

        let enterFade = 1.0 - smoothstep(0.05, 0.80, item.state.z);
        let hitY = camWorldY + viewDir.y * marchStart;
        let altMask = 1.0 - smoothstep(item.visual.x * 0.72, item.visual.x * 1.15, hitY);
        let effVis = openAir * enterFade * altMask * smoothstep(0.02, 0.35, hit.z);
        if (effVis <= 0.004) { continue; }

        let effIdx = u32(item.posRadType.w + 0.5);
        let az = atan2(viewDir.z, viewDir.x);

        if (effIdx == 0u) {
          // Approaching Ochre Dust Maelstrom wall visibly rolling over terrain inside fogEnd
          let b1 = fbm2D(az * 3.0 - t * 0.55 + item.visual.w, viewDir.y * 5.0 + marchStart * 0.012, u.worldParams.x ^ 0x51A1u, 2) * 0.5 + 0.5;
          let dustOpt = 1.0 - exp(-pathInStorm * (0.0125 + 0.0085 * b1));
          let wallCol = mix(vec3<f32>(0.68, 0.42, 0.19), vec3<f32>(0.92, 0.62, 0.29), b1) * litScale;
          hdr = mix(hdr, wallCol, clamp(dustOpt * effVis * 0.94, 0.0, 0.94));
        } else if (effIdx == 4u) {
          // Approaching Voltaic Squall rain-gloom wall flashing in sync with the distant storm cell
          let stormOpt = (1.0 - exp(-pathInStorm * 0.0048)) * effVis;
          let squallCol = vec3<f32>(0.08, 0.10, 0.24) * litScale + vec3<f32>(0.55, 0.66, 1.35) * (item.state.w * 0.65);
          hdr = mix(hdr, squallCol, clamp(stormOpt * 0.72, 0.0, 0.72));
        } else if (effIdx == 5u) {
          // Approaching Cinderfall volcanic ash veil
          let ashOpt = (1.0 - exp(-pathInStorm * 0.0055)) * effVis;
          let ashCol = vec3<f32>(0.18, 0.16, 0.17) * litScale + vec3<f32>(0.45, 0.16, 0.04) * (0.20 + 0.25 * nightVis);
          hdr = mix(hdr, ashCol, clamp(ashOpt * 0.68, 0.0, 0.68));
        } else if (effIdx == 1u) {
          // Approaching Xenomycelial Ichor Bloom low bioluminescent spore-haze
          let lowBand = 1.0 - smoothstep(45.0, 175.0, hitY);
          let ichorOpt = (1.0 - exp(-pathInStorm * 0.0040)) * effVis * lowBand;
          let ichorCol = vec3<f32>(0.16, 0.42, 0.16) * (0.45 + 0.55 * litScale) + vec3<f32>(0.24, 0.62, 0.18) * nightVis;
          hdr = mix(hdr, ichorCol, clamp(ichorOpt * 0.45, 0.0, 0.45));
        }
      }
    }

    // Blowing sandstorm curtains & whipping sunlit grit sheets (thickens rapidly with depth)
    if (dustEnv > 0.01) {
      let depthMask = smoothstep(4.0, 68.0, sceneDist);
      let nearMask = smoothstep(2.5, 22.0, sceneDist);
      let az = atan2(viewDir.z, viewDir.x);
      let sheetUV1 = vec2<f32>(az * 2.4 - t * 1.15, viewDir.y * 5.2 + t * 0.14);
      let sheetUV2 = vec2<f32>(az * 5.8 - t * 2.65, viewDir.y * 13.5 - t * 0.45);
      let s1 = fbm2D(sheetUV1.x, sheetUV1.y, u.worldParams.x ^ 0x31A9u, 2) * 0.5 + 0.5;
      let s2 = noise2D(sheetUV2.x, sheetUV2.y, u.worldParams.x ^ 0x74C3u) * 0.5 + 0.5;
      let gritStreak = pow(max(1e-5, smoothstep(0.48, 0.94, s2)), 2.2) * (0.55 + 0.45 * s1);
      let dustCol = mix(u.fogColor.rgb * 0.92, u.skyHorizon.rgb * 1.12, s1);
      let curtainAmt = dustEnv * (depthMask * (0.26 + 0.24 * s1) + nearMask * gritStreak * 0.26);
      hdr = mix(hdr, dustCol, clamp(curtainAmt, 0.0, 0.62));
    }

    // Voltaic Squall: slanted ionized squall rain streaks + localized strike corona glare
    if (elecEnv > 0.01) {
      let rainDepth = smoothstep(2.5, 26.0, sceneDist);
      let slant = in.uv.x * 1.0 + in.uv.y * 0.24;
      let r1 = noise2D(slant * 84.0 - t * 5.5, in.uv.y * 16.0 - t * 22.0, 4157u);
      let r2 = noise2D(slant * 142.0 - t * 8.0 + 19.3, in.uv.y * 26.0 - t * 34.0, 8291u);
      let rainStreak = smoothstep(0.56, 0.92, r1) * 0.65 + smoothstep(0.62, 0.95, r2) * 0.45;
      let rainCol = mix(vec3<f32>(0.42, 0.56, 0.96), vec3<f32>(0.84, 0.92, 1.55), clamp(flash * 1.4, 0.0, 1.0));
      hdr = hdr + rainCol * (rainStreak * rainDepth * elecEnv * (0.085 + flash * 0.28));
    }

    if (flash > 0.01) {
      let toStrike = u.effectElectric.xyz - u.cameraLocal.xyz;
      let strikeDist = length(toStrike);
      var strikeGlare: f32 = 0.0;
      if (strikeDist > 1.0 && strikeDist < 240.0) {
        let sDir = toStrike / strikeDist;
        let align = max(1e-5, dot(viewDir, sDir));
        let prox = 1.0 - smoothstep(25.0, 210.0, strikeDist);
        strikeGlare = (pow(align, 7.0) * 0.26 + pow(align, 28.0) * 0.34) * (0.35 + 0.65 * prox);
      }
      hdr = hdr + vec3<f32>(0.09, 0.12, 0.22) * (flash * 0.85) + vec3<f32>(0.55, 0.68, 1.25) * (flash * strikeGlare);
    }
  }

  // Subtle regional weather atmosphere vignette & peripheral veil (fades out inside caves)
  let vigStr = u.effectTint.w * (1.0 - u.skyZenith.w * 0.72);
  if (vigStr > 0.005) {
    let centered = (in.uv - vec2<f32>(0.5)) * vec2<f32>(1.45, 1.35);
    let edge = smoothstep(0.30, 1.06, length(centered));
    let streak = 0.80 + 0.20 * sin(in.uv.y * 28.0 + t * 4.5 + in.uv.x * 6.0);
    let veilAmt = edge * vigStr * (0.30 + dustEnv * 0.30 * streak);
    hdr = mix(hdr, u.effectTint.rgb * 0.46 + hdr * 0.48, clamp(veilAmt, 0.0, 0.46));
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
