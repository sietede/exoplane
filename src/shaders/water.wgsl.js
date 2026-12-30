// WebGPU Bioluminescent Alien Ocean Water Shader:
// - Player-following concentric radial mesh with smooth directional ocean swells (damped near shores)
// - Pixel-accurate depth testing & vertical water column reconstruction against scene depth buffer
// - Refracted translucent shallow water with Beer-Lambert absorption (reveals glowing reefs, kelp, caustics & swimmers)
// - Animated lapping shoreline foam + night-luminous bioluminescent dinoflagellate shimmer
// - Fresnel sky reflections, multi-sun/moon GGX specular glitter paths, sea-stack shadow receiving, and sky-matched horizon dissolve.

import { COMMON_WGSL, BIOME_EVAL_WGSL } from './common.wgsl.js';

export const WATER_WGSL = /* wgsl */ `
${COMMON_WGSL}

@group(0) @binding(0) var<uniform> u: GlobalUniforms;
@group(0) @binding(1) var<storage, read> biomes: array<BiomeGpuData>;
@group(0) @binding(2) var<uniform> cel: CelestialUniforms;
@group(0) @binding(3) var shadowMap: texture_depth_2d;
@group(0) @binding(4) var shadowSampler: sampler_comparison;
@group(0) @binding(5) var sceneColorTex: texture_2d<f32>;
@group(0) @binding(6) var sceneDepthTex: texture_depth_2d;
@group(0) @binding(7) var linSampler: sampler;

${BIOME_EVAL_WGSL}

struct WaterVSIn {
  @location(0) radialXZ: vec2<f32>, // unit disk coords (exponentially graded toward camera)
};

struct WaterVSOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) relPos: vec3<f32>,
  @location(1) waveXZ: vec2<f32>,
  @location(2) worldY: f32,
  @location(3) seabedH: f32,
  @location(4) waveCrest: f32,
};

// Wrap chunk-origin world coordinates smoothly modulo 2*pi per wave vector (precision-safe at any distance)
fn wavePhase(relXZ: vec2<f32>, originChunkXZ: vec2<i32>, dir: vec2<f32>, k: f32, speed: f32, t: f32) -> f32 {
  let chunkDot = (f32(originChunkXZ.x) * dir.x + f32(originChunkXZ.y) * dir.y) * CHUNK_WORLD_SIZE * k;
  let wrappedOrigin = fract(chunkDot * 0.15915494) * 6.2831853;
  return wrappedOrigin + dot(relXZ, dir) * k + t * speed;
}

// Smooth macro ocean swell height (evaluated in vertex shader)
fn evalSwellHeight(relXZ: vec2<f32>, originChunkXZ: vec2<i32>, t: f32) -> vec2<f32> {
  let p1 = wavePhase(relXZ, originChunkXZ, vec2<f32>( 0.86,  0.51), 0.145, 1.15, t);
  let p2 = wavePhase(relXZ, originChunkXZ, vec2<f32>(-0.42,  0.91), 0.215, 1.48, t);
  let p3 = wavePhase(relXZ, originChunkXZ, vec2<f32>( 0.26, -0.96), 0.335, 1.85, t);
  let p4 = wavePhase(relXZ, originChunkXZ, vec2<f32>(-0.92, -0.39), 0.480, 2.25, t);

  let w1 = sin(p1) * 0.28;
  let w2 = sin(p2) * 0.19;
  let w3 = sin(p3) * 0.10;
  let w4 = sin(p4) * 0.05;
  let h = w1 + w2 + w3 + w4;
  // Crest sharpness proxy in [0..1] for foam & subsurface crest glow
  let crest = clamp((w1 + w2) * 1.45 + 0.45, 0.0, 1.0);
  return vec2<f32>(h, crest);
}

@vertex
fn vs_water(v: WaterVSIn) -> WaterVSOut {
  let waterRadius = u.fogParams.y + 38.0;
  let relXZ = u.cameraLocal.xz + v.radialXZ * waterRadius;
  let originXZ = u.originChunk.xz;

  let wx = relXZ.x + f32(originXZ.x) * CHUNK_WORLD_SIZE;
  let wz = relXZ.y + f32(originXZ.y) * CHUNK_WORLD_SIZE;

  // Evaluate macro seabed height per vertex to calm waves smoothly near shorelines
  // and prevent water bleed behind distant unloaded dry mountains
  let bl = evalBiomeBlend(wx, wz, u.worldParams.x, u.worldParams.y);
  let tp = blendTerrain(bl);
  let seabedH = evalMacroHeightWithParams(wx, wz, tp, u.worldParams.x);

  let dist = length(relXZ - u.cameraLocal.xz);
  let shallowAtten = smoothstep(-0.8, 5.5, SEA_LEVEL - seabedH);
  let distAtten = 1.0 - smoothstep(130.0, u.fogParams.y, dist);

  let sw = evalSwellHeight(relXZ, originXZ, u.cameraLocal.w);
  let waveY = sw.x * shallowAtten * (0.28 + 0.72 * distAtten);
  let worldY = SEA_LEVEL + waveY;
  let relY = worldY - f32(u.originChunk.y) * CHUNK_WORLD_SIZE;
  let relPos = vec3<f32>(relXZ.x, relY, relXZ.y);

  // Periodic wrapped horizontal coords for crisp multi-scale fragment ripples at any world distance
  let wrapOrigin = vec2<f32>(f32(originXZ.x & 63), f32(originXZ.y & 63)) * CHUNK_WORLD_SIZE;

  var out: WaterVSOut;
  out.clipPos = u.viewProj * vec4<f32>(relPos, 1.0);
  out.relPos = relPos;
  out.waveXZ = relXZ + wrapOrigin;
  out.worldY = worldY;
  out.seabedH = seabedH;
  out.waveCrest = sw.y * shallowAtten;
  return out;
}

// Uses shared analytical noise2DGrad() from COMMON_WGSL (x=val, y=dn/dx, z=dn/dz)

// Multi-octave analytical wave surface gradient (crisp swells + cross-ripples, distance-filtered against aliasing)
fn evalWaterNormal(relXZ: vec2<f32>, waveXZ: vec2<f32>, originXZ: vec2<i32>, t: f32, dist: f32, shallowAtten: f32) -> vec3<f32> {
  var gx: f32 = 0.0;
  var gz: f32 = 0.0;

  let midFade = 1.0 - smoothstep(120.0, 340.0, dist);
  let fineFade = 1.0 - smoothstep(32.0, 155.0, dist);
  let ampScale = 0.35 + 0.65 * shallowAtten;

  // 4 broad swell layers matching vertex displacement
  let d1 = vec2<f32>( 0.86,  0.51);
  let c1 = cos(wavePhase(relXZ, originXZ, d1, 0.145, 1.15, t)) * (0.28 * 0.145 * ampScale);
  gx = gx + d1.x * c1; gz = gz + d1.y * c1;

  let d2 = vec2<f32>(-0.42,  0.91);
  let c2 = cos(wavePhase(relXZ, originXZ, d2, 0.215, 1.48, t)) * (0.19 * 0.215 * ampScale);
  gx = gx + d2.x * c2; gz = gz + d2.y * c2;

  let d3 = vec2<f32>( 0.26, -0.96);
  let c3 = cos(wavePhase(relXZ, originXZ, d3, 0.335, 1.85, t)) * (0.11 * 0.335 * ampScale * midFade);
  gx = gx + d3.x * c3; gz = gz + d3.y * c3;

  let d4 = vec2<f32>(-0.92, -0.39);
  let c4 = cos(wavePhase(relXZ, originXZ, d4, 0.480, 2.25, t)) * (0.06 * 0.480 * ampScale * midFade);
  gx = gx + d4.x * c4; gz = gz + d4.y * c4;

  // Medium choppy cross-ripples
  if (midFade > 0.01) {
    let d5 = vec2<f32>( 0.62, -0.78);
    let c5 = cos(wavePhase(relXZ, originXZ, d5, 0.92, 2.85, t)) * (0.062 * midFade);
    let d6 = vec2<f32>(-0.76,  0.65);
    let c6 = cos(wavePhase(relXZ, originXZ, d6, 1.28, 3.30, t)) * (0.048 * midFade);
    gx = gx + d5.x * c5 + d6.x * c6;
    gz = gz + d5.y * c5 + d6.y * c6;
  }

  // Fine capillary wind shimmer via analytical 2D noise gradient (2 noise evaluations instead of 6)
  if (fineFade > 0.01) {
    let pA = waveXZ * 0.62 + vec2<f32>(t * 0.65, -t * 0.48);
    let pB = waveXZ * 1.32 + vec2<f32>(-t * 0.82, t * 0.74);
    let gA = noise2DGrad(pA.x, pA.y, 8231u);
    let gB = noise2DGrad(pB.x, pB.y, 4421u);
    let wF = 0.072 * fineFade;
    gx = gx + (gA.y * (0.62 * 0.62) + gB.y * (0.38 * 1.32)) * wF;
    gz = gz + (gA.z * (0.62 * 0.62) + gB.z * (0.38 * 1.32)) * wF;
  }

  return normalize(vec3<f32>(-gx, 1.0, -gz));
}

// Fast 4-tap bilinear PCF shadow sampling for rippling ocean water with smooth radial + NDC fade
fn sampleWaterShadow(relPos: vec3<f32>, dist: f32) -> f32 {
  let shadowMaxDist = u.fogParams.w;
  if (u.fogColor.w < 0.5 || dist >= shadowMaxDist) {
    return 1.0;
  }
  let biasedPos = relPos + vec3<f32>(0.0, 0.35, 0.0) + u.sunDir.xyz * 0.35;
  let sc = u.shadowViewProj * vec4<f32>(biasedPos, 1.0);
  let ndc = sc.xyz / sc.w;
  let uv = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
  let depth = ndc.z;

  let edgeDist = max(abs(ndc.x), abs(ndc.y));
  if (edgeDist >= 0.99 || depth <= 0.0 || depth >= 1.0) {
    return 1.0;
  }

  let texel = 1.0 / vec2<f32>(textureDimensions(shadowMap));
  let o = texel * 1.15;
  let dRef = depth - 0.0016;
  var sum: f32 = 0.0;
  sum = sum + textureSampleCompareLevel(shadowMap, shadowSampler, clamp(uv + vec2<f32>(-o.x, -o.y), vec2<f32>(0.0), vec2<f32>(1.0)), dRef);
  sum = sum + textureSampleCompareLevel(shadowMap, shadowSampler, clamp(uv + vec2<f32>( o.x, -o.y), vec2<f32>(0.0), vec2<f32>(1.0)), dRef);
  sum = sum + textureSampleCompareLevel(shadowMap, shadowSampler, clamp(uv + vec2<f32>(-o.x,  o.y), vec2<f32>(0.0), vec2<f32>(1.0)), dRef);
  sum = sum + textureSampleCompareLevel(shadowMap, shadowSampler, clamp(uv + vec2<f32>( o.x,  o.y), vec2<f32>(0.0), vec2<f32>(1.0)), dRef);
  let shadow = sum * 0.25;
  let edgeFade = smoothstep(0.75, 0.98, edgeDist);
  let distFade = smoothstep(shadowMaxDist * 0.68, shadowMaxDist * 0.97, dist);
  let depthFade = smoothstep(0.95, 1.0, depth);
  let shadowVis = (1.0 - edgeFade) * (1.0 - distFade) * (1.0 - depthFade);
  return mix(1.0, shadow, shadowVis);
}

// Reconstruct camera-relative 3D position from screen UV and clip depth [0..1]
fn reconstructRelPos(uv: vec2<f32>, depth: f32) -> vec3<f32> {
  let ndc = vec2<f32>(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  let worldH = u.invViewProj * vec4<f32>(ndc, depth, 1.0);
  return worldH.xyz / worldH.w;
}

@fragment
fn fs_water(in: WaterVSOut) -> @location(0) vec4<f32> {
  // Foreground rock/sea-stack occlusion is already culled by hardware Early-Z (depthReadOnly: true, depthCompare: 'less')
  let px = vec2<i32>(in.clipPos.xy);
  let sceneDepth = textureLoad(sceneDepthTex, px, 0);

  let isSkyBehind = sceneDepth >= 0.999997;
  // Never bleed water through unloaded or dither-fading distant dry land hills
  if (isSkyBehind && in.seabedH > SEA_LEVEL + 0.8) {
    discard;
  }

  let toCam = u.cameraLocal.xyz - in.relPos;
  let dist = length(toCam);
  let hDist = length(toCam.xz);
  let viewDir = -toCam / max(dist, 0.001);
  let screenUV = in.clipPos.xy / u.screenParams.xy;
  let t = u.cameraLocal.w;

  // Exact pixel-accurate optical water path & vertical depth from wave surface to seabed
  var rayWaterDist: f32 = 30.0;
  let macroWaterDepth = max(1.0, SEA_LEVEL - in.seabedH);
  var vertDepth: f32 = macroWaterDepth;
  if (!isSkyBehind) {
    let sceneRel = reconstructRelPos(screenUV, sceneDepth);
    rayWaterDist = max(0.0, length(sceneRel - in.relPos));
    vertDepth = max(0.0, in.relPos.y - sceneRel.y);
    // Prevent tucked far-clipmap ocean behind the outer rim from reading as shallow turquoise shoals
    let farOceanHandoff = smoothstep(u.fogParams.y - 26.0, u.fogParams.y - 6.0, hDist);
    if (farOceanHandoff > 0.001 && in.seabedH < SEA_LEVEL - 0.5) {
      vertDepth = max(vertDepth, macroWaterDepth * farOceanHandoff);
      rayWaterDist = max(rayWaterDist, macroWaterDepth * farOceanHandoff);
    }
  }

  let shallowAtten = smoothstep(0.0, 4.5, vertDepth);
  let nrm = evalWaterNormal(in.relPos.xz, in.waveXZ, u.originChunk.xz, t, dist, shallowAtten);
  let ndv = max(0.001, dot(nrm, -viewDir));

  // Subtle depth-safe screen-space refraction for crisp underwater reef/kelp/swimmer visibility
  let refrStrength = 0.015 * smoothstep(0.08, 1.8, vertDepth) * (1.0 - smoothstep(25.0, 150.0, dist));
  var refrUV = screenUV;
  if (refrStrength > 0.0005 && !isSkyBehind) {
    let candUV = clamp(screenUV + nrm.xz * refrStrength, vec2<f32>(0.001), vec2<f32>(0.999));
    let refrPx = vec2<i32>(clamp(candUV * u.screenParams.xy, vec2<f32>(0.0), u.screenParams.xy - vec2<f32>(1.0)));
    let refrDepth = textureLoad(sceneDepthTex, refrPx, 0);
    if (refrDepth > in.clipPos.z) {
      refrUV = candUV;
    }
  }
  let seabedColor = textureSampleLevel(sceneColorTex, linSampler, refrUV, 0.0).rgb;

  // Physical Beer-Lambert depth absorption: clear turquoise shallows -> deep abyssal sapphire trenches
  let daylight = cel.env.x;
  let nightVis = cel.env.z;
  let shadow = sampleWaterShadow(in.relPos, dist);

  // Extinction coefficients: red absorbs fastest, green intermediate, blue penetrates deepest
  let opticalDepth = min(rayWaterDist * 0.72 + vertDepth * 0.45, 36.0);
  let transmittance = exp(-opticalDepth * vec3<f32>(0.34, 0.135, 0.072));

  // Deep ocean water body scatter (driven smoothly by sky ambient & sunlight so night sea stays deep & moody)
  let skyIllum = max(vec3<f32>(0.06, 0.09, 0.14), u.ambientSky.rgb * 1.15 + u.sunTint.rgb * (0.45 * daylight * shadow));
  let shallowTint = vec3<f32>(0.035, 0.28, 0.34) * skyIllum;
  let deepAbyss = vec3<f32>(0.008, 0.042, 0.110) * (skyIllum + vec3<f32>(0.05, 0.10, 0.18));
  let bodyCol = mix(shallowTint, deepAbyss, smoothstep(1.2, 13.5, vertDepth));

  // Subtle subsurface turquoise forward scatter through backlit wave crests
  let sunDir = normalize(u.sunDir.xyz);
  let sunBacklit = pow(max(1e-5, dot(viewDir, sunDir)), 4.0) * smoothstep(-0.02, 0.25, sunDir.y);
  let sss = vec3<f32>(0.04, 0.56, 0.62) * (sunBacklit * in.waveCrest * 0.65 * shadow * (0.35 + 0.65 * daylight));

  // Combine refracted underwater scene (reefs, kelp, glowing coral, swimmers) with absorbed ocean body.
  let fallbackFloor = mix(u.ambientGround.rgb * 1.45 + u.sunTint.rgb * (0.55 * daylight), bodyCol, smoothstep(0.6, 8.5, vertDepth));
  let fallbackWater = fallbackFloor * transmittance + bodyCol * (1.0 - transmittance);
  let underwaterVis = select(1.0, 0.0, isSkyBehind);
  var waterCol = mix(fallbackWater, seabedColor * transmittance + bodyCol * (1.0 - transmittance), underwaterVis) + sss;

  // Fresnel sky dome reflection + crisp GGX specular sun & moon glitter tracks
  let fresnel = clamp(0.025 + 0.975 * pow(max(1e-5, 1.0 - ndv), 4.6), 0.025, 0.96);
  let reflectDir = reflect(viewDir, nrm);
  let clampedRefl = normalize(vec3<f32>(reflectDir.x, max(0.015, reflectDir.y), reflectDir.z));
  var skyRefl = evalSkyBackdrop(clampedRefl, u, cel);
  skyRefl = skyRefl + u.skyHorizon.rgb * (0.08 * (1.0 - ndv));

  waterCol = mix(waterCol, skyRefl, fresnel * 0.88);

  // Dominant shadowed directional specular glint (sun by day, moon by night)
  var specAccum = vec3<f32>(0.0);
  if (u.sunDir.w > 0.005) {
    let hVec = safeNormalize(sunDir - viewDir);
    let ndh = max(1e-5, dot(nrm, hVec));
    let tightGlint = pow(ndh, 480.0) * 4.2;
    let broadGlint = pow(ndh, 96.0) * 0.20;
    specAccum = specAccum + u.sunTint.rgb * ((tightGlint + broadGlint) * shadow * smoothstep(-0.02, 0.08, sunDir.y));
  }

  // Secondary celestial bodies (additional suns / lit moons) shimmer on the waves
  if (MAX_SUNS > 0u) {
    let sunCount = min(cel.counts.x, MAX_SUNS);
    for (var si: u32 = 0u; si < sunCount; si = si + 1u) {
      if (cel.counts.w == 0u && si == cel.counts.z) { continue; }
      let sDir = normalize(cel.suns[si].dirAndRadius.xyz);
      let sVis = smoothstep(-0.02, 0.08, sDir.y) * cel.suns[si].colorAndPower.w;
      if (sVis > 0.005) {
        let sh = safeNormalize(sDir - viewDir);
        let ndh = max(1e-5, dot(nrm, sh));
        specAccum = specAccum + cel.suns[si].colorAndPower.rgb * ((pow(ndh, 360.0) * 3.0 + pow(ndh, 80.0) * 0.16) * sVis);
      }
    }
  }
  if (MAX_MOONS > 0u) {
    let moonCount = min(cel.counts.y, MAX_MOONS);
    for (var mi: u32 = 0u; mi < moonCount; mi = mi + 1u) {
      if (cel.counts.w == 1u && mi == cel.counts.z) { continue; }
      let mCol = cel.moons[mi].lightAndPhase.rgb;
      if (mCol.r + mCol.g + mCol.b > 0.005) {
        let mDir = normalize(cel.moons[mi].dirAndRadius.xyz);
        let mh = safeNormalize(mDir - viewDir);
        let ndh = max(1e-5, dot(nrm, mh));
        specAccum = specAccum + mCol * (pow(ndh, 240.0) * 2.5 + pow(ndh, 52.0) * 0.20);
      }
    }
  }
  if (u.effectWindAndFlash.w > 0.01) {
    let toStrike = u.effectElectric.xyz - in.relPos;
    let sDistSq = dot(toStrike, toStrike);
    let sAtten = 1.0 / (1.0 + sDistSq * 0.00035);
    let sDir = safeNormalize(toStrike + vec3<f32>(0.0, 24.0, 0.0));
    let sh = safeNormalize(sDir - viewDir);
    let ndh = max(1e-5, dot(nrm, sh));
    let strikeGlint = pow(ndh, 120.0) * 3.2 + pow(ndh, 24.0) * 0.35;
    specAccum = specAccum + vec3<f32>(0.78, 0.90, 1.65) * (u.effectWindAndFlash.w * sAtten * (strikeGlint + 0.22));
  }
  waterCol = waterCol + specAccum;

  // Animated lapping shoreline foam — strictly gated to actual shallow shorelines within foam distance
  let foamDistFade = 1.0 - smoothstep(85.0, u.fogParams.y * 0.85, dist);
  var foamMask: f32 = 0.0;
  if (foamDistFade > 0.005 && !isSkyBehind && vertDepth < 2.1) {
    let foamNoise = fbm2D(in.waveXZ.x * 0.38 + t * 0.14, in.waveXZ.y * 0.38 - t * 0.12, 6719u, 3);
    let shoreBand = 1.0 - smoothstep(0.0, 1.75, vertDepth);
    let lapWave = sin(vertDepth * 6.8 - t * 2.6 + foamNoise * 4.2) * 0.5 + 0.5;
    let edgeContact = (1.0 - smoothstep(0.0, 0.55, vertDepth)) * smoothstep(-0.35, 0.35, foamNoise + 0.28);
    foamMask = clamp(edgeContact * 0.78 + shoreBand * smoothstep(0.36, 0.80, lapWave + foamNoise * 0.42) * 0.76, 0.0, 1.0) * foamDistFade;
    let foamLit = vec3<f32>(0.76, 0.90, 0.96) * (u.ambientSky.rgb * 1.05 + u.sunTint.rgb * (0.90 * shadow * daylight + 0.14));
    waterCol = mix(waterCol, foamLit, foamMask * 0.80);
  }

  // Bioluminescent abyssal plankton shimmer — skipped beyond fade distance
  let bioDistFade = 1.0 - smoothstep(90.0, 290.0, dist);
  if (bioDistFade > 0.005) {
    let bioPatch = smoothstep(0.05, 0.62, fbm2D(in.waveXZ.x * 0.022 + t * 0.02, in.waveXZ.y * 0.022 - t * 0.015, 9127u, 2));
    let bioSparkle = smoothstep(0.30, 0.78, noise2D(in.waveXZ.x * 0.45 - t * 0.35, in.waveXZ.y * 0.45 + t * 0.28, 3541u));
    let bioTime = 0.22 + nightVis * 1.15 + cel.env.y * 0.45;
    let bioShore = foamMask * (0.45 + 0.55 * bioPatch) * 0.65;
    let bioCrest = pow(max(1e-5, in.waveCrest), 2.2) * bioPatch * (0.35 + 0.65 * bioSparkle) * 0.38;
    let bioCol = vec3<f32>(0.08, 0.88, 1.00);
    waterCol = waterCol + bioCol * ((bioShore + bioCrest) * bioTime * bioDistFade);
  }

  // Seamless sky-matched aerial perspective
  waterCol = applyAerialFog(waterCol, dist, viewDir, in.worldY, u, cel);

  // Smoothly feather the outer rim of the high-res ocean disk into the far clipmap ocean/coastline behind it
  let outerDiskFade = smoothstep(u.fogParams.y - 20.0, u.fogParams.y + 30.0, hDist);
  if (outerDiskFade > 0.001 || isSkyBehind) {
    let sceneBehind = textureSampleLevel(sceneColorTex, linSampler, screenUV, 0.0).rgb;
    var edgeVis = 1.0 - outerDiskFade;
    if (isSkyBehind) {
      edgeVis = edgeVis * (1.0 - smoothstep(-1.0, 0.8, in.seabedH));
    }
    waterCol = mix(sceneBehind, waterCol, edgeVis);
  }

  return vec4<f32>(waterCol, 1.0);
}
`;
