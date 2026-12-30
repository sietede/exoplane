// Main 3D Surface Nets Terrain Render Shader:
// Baked 4-way per-vertex biome material blending (zero per-frame Voronoi in vertex shader),
// analytical 3D gradient bump mapping (strata, cliff fractures, distance-LOD mineral grit),
// split opaque (full hardware Early-Z) vs Bayer-fade fragment entry points,
// wet tidal shoreline, underwater caustics & coral shimmer, multi-sun/moon lighting,
// localized deep-cave mineral flecks, PCF 3x3 directional shadows, hemisphere bounce,
// voxel AO, and sky-matched horizon dissolve.

import { COMMON_WGSL, EFFECT_EVAL_WGSL } from './common.wgsl.js';

export const TERRAIN_WGSL = /* wgsl */ `
${COMMON_WGSL}

struct ChunkDrawUniform {
  offsetRel: vec4<f32>,  // xyz = (chunkCoord - originChunk) * CHUNK_WORLD_SIZE, w = worldChunkY * CHUNK_WORLD_SIZE
  worldChunk: vec4<i32>, // xyz = integer chunkCoord, w = spawn fade fixed-point [0..1000]
};

@group(0) @binding(0) var<uniform> u: GlobalUniforms;
@group(0) @binding(1) var<storage, read> biomes: array<BiomeGpuData>;
@group(0) @binding(2) var shadowMap: texture_depth_2d;
@group(0) @binding(3) var shadowSampler: sampler_comparison;
@group(0) @binding(4) var<uniform> cel: CelestialUniforms;
@group(0) @binding(5) var<storage, read> effects: array<EffectGpuData>;

@group(1) @binding(0) var<uniform> chunkDraw: ChunkDrawUniform;

${EFFECT_EVAL_WGSL}

struct VSIn {
  @location(0) posAndAO: vec4<f32>,
  @location(1) packedData: vec4<u32>,
};

struct VSOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) relPosAndAo: vec4<f32>,
  @location(1) normalAndCave: vec4<f32>,
  @location(2) matPosAndWorldY: vec4<f32>,
  @location(3) rockPrimaryAndRough: vec4<f32>,
  @location(4) rockSecondaryAndEmStr: vec4<f32>,
  @location(5) creviceAndStrata: vec4<f32>,
  @location(6) topCoverAndFade: vec4<f32>,
  @location(7) emissiveColor: vec3<f32>,
  @location(8) effWeights: vec4<f32>,        // x=dustW, y=ichorW, z=seamW, w=ashW
  @location(9) effColorAAndRough: vec4<f32>, // rgb=surfaceColorA, w=targetRoughness
  @location(10) effEmissiveAndStr: vec4<f32>,// rgb=effEmissive, w=effEmissiveStr
  @location(11) effColorBAndOoze: vec4<f32>, // rgb=surfaceColorB, w=oozeSpeed
};

@vertex
fn vs_main(v: VSIn) -> VSOut {
  let relPos = v.posAndAO.xyz + chunkDraw.offsetRel.xyz;
  let nrm = unpackNormalOct(v.packedData.x);

  // Unpack pre-baked C1 4-way biome blend (computed once per 2D column at chunk generation — zero per-frame Voronoi!)
  let bMax = max(u.worldParams.y, 1u) - 1u;
  let pIds = v.packedData.y;
  let pWts = v.packedData.z;
  let b0 = min(pIds & 0xFFu, bMax);
  let b1 = min((pIds >> 8u) & 0xFFu, bMax);
  let b2 = min((pIds >> 16u) & 0xFFu, bMax);
  let b3 = min((pIds >> 24u) & 0xFFu, bMax);

  let rawW0 = f32(pWts & 0xFFu) * (1.0 / 255.0);
  let rawW1 = f32((pWts >> 8u) & 0xFFu) * (1.0 / 255.0);
  let rawW2 = f32((pWts >> 16u) & 0xFFu) * (1.0 / 255.0);
  let rawW3 = max(0.0, 1.0 - rawW0 - rawW1 - rawW2);
  let invW = 1.0 / max(rawW0 + rawW1 + rawW2 + rawW3, 1e-5);
  let w0 = rawW0 * invW;
  let w1 = rawW1 * invW;
  let w2 = rawW2 * invW;
  let w3 = rawW3 * invW;
  let cave = f32((pWts >> 24u) & 0xFFu) * (1.0 / 255.0);

  let B0 = biomes[b0];
  let B1 = biomes[b1];
  let B2 = biomes[b2];
  let B3 = biomes[b3];

  let rockPrimaryAndRough =
    B0.rockPrimary * w0 + B1.rockPrimary * w1 + B2.rockPrimary * w2 + B3.rockPrimary * w3;
  let rockSecondaryAndEmStr =
    B0.rockSecondary * w0 + B1.rockSecondary * w1 + B2.rockSecondary * w2 + B3.rockSecondary * w3;
  let creviceRGB =
    B0.creviceColor.rgb * w0 + B1.creviceColor.rgb * w1 + B2.creviceColor.rgb * w2 + B3.creviceColor.rgb * w3;
  let strataScale =
    B0.sculpt1.w * w0 + B1.sculpt1.w * w1 + B2.sculpt1.w * w2 + B3.sculpt1.w * w3;
  let topCoverRGB =
    B0.topCoverColor.rgb * w0 + B1.topCoverColor.rgb * w1 + B2.topCoverColor.rgb * w2 + B3.topCoverColor.rgb * w3;
  let emissiveRGB =
    B0.emissiveColor.rgb * w0 + B1.emissiveColor.rgb * w1 + B2.emissiveColor.rgb * w2 + B3.emissiveColor.rgb * w3;

  // Combine chunk-baked Fixed Regional Anomalies (packedData.w) + live Slow-Drifting Moving Fronts
  var effWeights = vec4<f32>(0.0);
  var effColA = vec3<f32>(0.0);
  var effColB = vec3<f32>(0.0);
  var effRoughSum: f32 = 0.0;
  var effRoughW: f32 = 0.0;
  var effOoze: f32 = 0.0;
  var effEmCol = vec3<f32>(0.0);
  var effEmStr: f32 = 0.0;
  var surfTotalW: f32 = 0.0;

  let effHeader = u32(max(u.originChunk.w, 0));
  let effCount = effHeader & 0xFFFFu;
  let hasMovingNearby = (effHeader >> 16u) != 0u;
  let pStatic = v.packedData.w;
  var pMoving: u32 = 0u;
  if (effCount > 0u && hasMovingNearby) {
    let wx = f32(chunkDraw.worldChunk.x) * CHUNK_WORLD_SIZE + v.posAndAO.x;
    let wz = f32(chunkDraw.worldChunk.z) * CHUNK_WORLD_SIZE + v.posAndAO.z;
    pMoving = evalMovingEffectBlendPacked(wx, wz, u.worldParams.x, u.cameraLocal.w, effCount);
  }

  if (effCount > 0u && (pStatic != 0u || pMoving != 0u)) {
    var eSlots = array<vec2<u32>, 4>(
      vec2<u32>(pStatic & 0xFFu, (pStatic >> 8u) & 0xFFu),
      vec2<u32>((pStatic >> 16u) & 0xFFu, (pStatic >> 24u) & 0xFFu),
      vec2<u32>(pMoving & 0xFFu, (pMoving >> 8u) & 0xFFu),
      vec2<u32>((pMoving >> 16u) & 0xFFu, (pMoving >> 24u) & 0xFFu)
    );
    for (var s: u32 = 0u; s < 4u; s = s + 1u) {
      let idP1 = eSlots[s].x;
      let ew = f32(eSlots[s].y) * (1.0 / 255.0);
      if (idP1 == 0u || ew <= 0.002) { continue; }
      let eIdx = min(idP1 - 1u, effCount - 1u);
      let E = effects[eIdx];
      let mode = u32(E.shape.z + 0.5);
      let sW = ew * E.shape.w;
      if (mode == 0u || sW <= 0.002) { continue; }

      if (mode == 1u) { effWeights.x = min(1.0, effWeights.x + sW); }
      else if (mode == 2u) { effWeights.y = min(1.0, effWeights.y + sW); }
      else if (mode == 3u) { effWeights.z = min(1.0, effWeights.z + sW); }
      else if (mode == 4u) { effWeights.w = min(1.0, effWeights.w + sW); }

      effColA = effColA + E.surfaceColorA.rgb * sW;
      effColB = effColB + E.surfaceColorB.rgb * sW;
      effOoze = effOoze + E.surfaceColorB.w * sW;
      surfTotalW = surfTotalW + sW;
      if (E.surfaceColorA.w >= 0.0) {
        effRoughSum = effRoughSum + E.surfaceColorA.w * sW;
        effRoughW = effRoughW + sW;
      }
      if (E.emissive.w > 0.001) {
        effEmCol = effEmCol + E.emissive.rgb * (sW * E.emissive.w);
        effEmStr = effEmStr + sW * E.emissive.w;
      }
    }
  }
  if (surfTotalW > 0.001) {
    effColA = effColA / surfTotalW;
    effColB = effColB / surfTotalW;
    effOoze = effOoze / surfTotalW;
  }
  let effRough = select(-1.0, effRoughSum / effRoughW, effRoughW > 0.001);
  if (effEmStr > 0.001) {
    effEmCol = effEmCol / effEmStr;
  }

  // Wrapped periodic material coords keep rock detail razor-sharp even millions of km away
  let wrapChunk = vec3<f32>(
    f32(chunkDraw.worldChunk.x & 63),
    f32(chunkDraw.worldChunk.y),
    f32(chunkDraw.worldChunk.z & 63)
  );
  let matPos = v.posAndAO.xyz + wrapChunk * CHUNK_WORLD_SIZE;
  let worldY = v.posAndAO.y + chunkDraw.offsetRel.w;
  let chunkFade = clamp(f32(chunkDraw.worldChunk.w) * 0.001, 0.0, 1.0);

  var out: VSOut;
  out.clipPos = u.viewProj * vec4<f32>(relPos, 1.0);
  out.relPosAndAo = vec4<f32>(relPos, v.posAndAO.w);
  out.normalAndCave = vec4<f32>(nrm, cave);
  out.matPosAndWorldY = vec4<f32>(matPos, worldY);
  out.rockPrimaryAndRough = rockPrimaryAndRough;
  out.rockSecondaryAndEmStr = rockSecondaryAndEmStr;
  out.creviceAndStrata = vec4<f32>(creviceRGB, strataScale);
  out.topCoverAndFade = vec4<f32>(topCoverRGB, chunkFade);
  out.emissiveColor = emissiveRGB;
  out.effWeights = effWeights;
  out.effColorAAndRough = vec4<f32>(effColA, effRough);
  out.effEmissiveAndStr = vec4<f32>(effEmCol, effEmStr);
  out.effColorBAndOoze = vec4<f32>(effColB, effOoze);
  return out;
}

// Distance-LOD PCF shadow sampling: 4-tap bilinear near (<135 m), 1-tap hardware bilinear mid-range
fn sampleShadow(relPos: vec3<f32>, nrm: vec3<f32>, dist: f32) -> f32 {
  let shadowMaxDist = u.fogParams.w;
  if (u.fogColor.w < 0.5 || dist >= shadowMaxDist) {
    return 1.0;
  }
  let biasedPos = relPos + nrm * 0.45 + u.sunDir.xyz * 0.35;
  let sc = u.shadowViewProj * vec4<f32>(biasedPos, 1.0);
  let ndc = sc.xyz / sc.w;
  let uv = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
  let depth = ndc.z;

  let edgeDist = max(abs(ndc.x), abs(ndc.y));
  if (edgeDist >= 0.99 || depth <= 0.0 || depth >= 1.0) {
    return 1.0;
  }

  let dRef = depth - 0.0016;
  var shadow: f32 = 1.0;
  if (dist < 135.0) {
    let texel = 1.0 / vec2<f32>(textureDimensions(shadowMap));
    let o = texel * 0.95;
    var sum: f32 = 0.0;
    sum = sum + textureSampleCompareLevel(shadowMap, shadowSampler, clamp(uv + vec2<f32>(-o.x, -o.y), vec2<f32>(0.0), vec2<f32>(1.0)), dRef);
    sum = sum + textureSampleCompareLevel(shadowMap, shadowSampler, clamp(uv + vec2<f32>( o.x, -o.y), vec2<f32>(0.0), vec2<f32>(1.0)), dRef);
    sum = sum + textureSampleCompareLevel(shadowMap, shadowSampler, clamp(uv + vec2<f32>(-o.x,  o.y), vec2<f32>(0.0), vec2<f32>(1.0)), dRef);
    sum = sum + textureSampleCompareLevel(shadowMap, shadowSampler, clamp(uv + vec2<f32>( o.x,  o.y), vec2<f32>(0.0), vec2<f32>(1.0)), dRef);
    shadow = sum * 0.25;
  } else {
    shadow = textureSampleCompareLevel(shadowMap, shadowSampler, clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0)), dRef);
  }
  let edgeFade = smoothstep(0.75, 0.98, edgeDist);
  let distFade = smoothstep(shadowMaxDist * 0.68, shadowMaxDist * 0.97, dist);
  let depthFade = smoothstep(0.95, 1.0, depth);
  let shadowVis = (1.0 - edgeFade) * (1.0 - distFade) * (1.0 - depthFade);
  return mix(1.0, shadow, shadowVis);
}

fn bayer4x4(pos: vec2<u32>) -> f32 {
  let idx = ((pos.y & 3u) << 2u) | (pos.x & 3u);
  var m: u32 = 0u;
  switch (idx) {
    case 0u:  { m = 0u; }  case 1u:  { m = 8u; }  case 2u:  { m = 2u; }  case 3u:  { m = 10u; }
    case 4u:  { m = 12u; } case 5u:  { m = 4u; }  case 6u:  { m = 14u; } case 7u:  { m = 6u; }
    case 8u:  { m = 3u; }  case 9u:  { m = 11u; } case 10u: { m = 1u; }  case 11u: { m = 9u; }
    case 12u: { m = 15u; } case 13u: { m = 7u; }  case 14u: { m = 13u; } default:  { m = 5u; }
  }
  return (f32(m) + 0.5) / 16.0;
}

// Exact orthonormal 3D rotation (all entries strongly non-zero) to break cubic noise lattice alignment
fn rotNonAxial(v: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(
    dot(v, vec3<f32>(0.856, -0.480, -0.192)),
    dot(v, vec3<f32>(0.192,  0.640, -0.744)),
    dot(v, vec3<f32>(0.480,  0.600,  0.640))
  );
}

fn shadeTerrain(in: VSOut, relPos: vec3<f32>, toCam: vec3<f32>, dist: f32) -> vec4<f32> {
  let nrm = normalize(in.normalAndCave.xyz);
  let viewDir = -toCam / max(dist, 0.001);
  let matPos = in.matPosAndWorldY.xyz;
  let worldY = in.matPosAndWorldY.w;

  let rockPrimary   = in.rockPrimaryAndRough.rgb;
  let roughness     = in.rockPrimaryAndRough.w;
  let rockSecondary = in.rockSecondaryAndEmStr.rgb;
  let emissiveStr   = in.rockSecondaryAndEmStr.w;
  let creviceColor  = in.creviceAndStrata.rgb;
  let strataScale   = in.creviceAndStrata.w;
  let topCoverColor = in.topCoverAndFade.rgb;
  let emissiveColor = in.emissiveColor;

  let dustW  = in.effWeights.x;
  let ichorW = in.effWeights.y;
  let seamW  = in.effWeights.z;
  let ashW   = in.effWeights.w;

  // Single-pass analytical 3D gradient bump mapping + strata relief (replaces 17 finite-diff noise3D taps with 2-4!)
  let bumpFade = 1.0 - smoothstep(55.0, 240.0, dist);
  let warpG = noise3DGrad(matPos.x * 0.028, matPos.y * 0.018, matPos.z * 0.028, 5197u);
  let warp = warpG.x * 4.8;
  let kS = strataScale * 6.28318;
  let sy = (matPos.y + warp) * kS;
  let strataRaw = sin(sy) * 0.50 + sin(sy * 2.37 + 1.4) * 0.25 + sin(sy * 0.43 - 0.8) * 0.30;
  let strata = strataRaw * 0.34;

  let cragG = noise3DGrad(matPos.x * 0.24, matPos.y * 0.28, matPos.z * 0.24, 9137u);
  let crag = (1.0 - abs(cragG.x)) * 0.65;

  var h0 = strata + crag;
  var rawG = vec3<f32>(0.0);
  if (bumpFade > 0.01) {
    let dWarp = vec3<f32>(warpG.y * 0.028, warpG.z * 0.018, warpG.w * 0.028) * 4.8;
    let dStrataDsy = (cos(sy) * 0.50 + cos(sy * 2.37 + 1.4) * 0.5925 + cos(sy * 0.43 - 0.8) * 0.129) * 0.34;
    rawG = (vec3<f32>(0.0, 1.0, 0.0) + dWarp) * (kS * dStrataDsy);

    let cragSign = cragG.x / sqrt(cragG.x * cragG.x + 0.0025);
    rawG = rawG - vec3<f32>(cragG.y * 0.24, cragG.z * 0.28, cragG.w * 0.24) * (cragSign * 0.65);

    // Nyquist distance-LOD for medium fractures & fine mineral grit (zero sub-pixel shimmer at range)
    let medFade = 1.0 - smoothstep(85.0, 145.0, dist);
    if (medFade > 0.01) {
      let medG = noise3DGrad(matPos.x * 0.78, matPos.y * 0.85, matPos.z * 0.78, 4219u);
      let mw = 0.32 * medFade;
      h0 = h0 + medG.x * mw;
      rawG = rawG + vec3<f32>(medG.y * 0.78, medG.z * 0.85, medG.w * 0.78) * mw;
    }

    let gritFade = 1.0 - smoothstep(32.0, 62.0, dist);
    if (gritFade > 0.01) {
      let gritG = noise3DGrad(matPos.x * 2.35, matPos.y * 2.35, matPos.z * 2.35, 1987u);
      let gw = 0.14 * gritFade;
      h0 = h0 + gritG.x * gw;
      rawG = rawG + vec3<f32>(gritG.y, gritG.z, gritG.w) * (2.35 * gw);
    }

    // Animated oozing membrane ripples inside Xenomycelial Ichor Bloom (distance-LOD past 135 m)
    let oozeFade = 1.0 - smoothstep(75.0, 135.0, dist);
    if (ichorW > 0.02 && oozeFade > 0.01) {
      let oozeY = matPos.y + u.cameraLocal.w * max(0.18, in.effColorBAndOoze.w);
      let oozeG = noise3DGrad(matPos.x * 0.42, oozeY * 0.32, matPos.z * 0.42, 8317u);
      rawG = mix(rawG, vec3<f32>(oozeG.y * 0.42, oozeG.z * 0.32, oozeG.w * 0.42) * 1.15, ichorW * 0.72 * oozeFade);
    }
  }
  let bumpGrad = rawG - nrm * dot(rawG, nrm);
  let bumpN = normalize(nrm - bumpGrad * (0.42 * bumpFade));

  // Layered irregular geological albedo + fractured crevice contrast
  let macroVar = noise3D(matPos.x * 0.055, matPos.y * 0.075, matPos.z * 0.055, 6131u);
  let cragCavity = smoothstep(-0.35, 0.95, h0);

  let strataMix = clamp(0.5 + strataRaw * 0.34 + macroVar * 0.36, 0.0, 1.0);
  var albedo = mix(rockPrimary, rockSecondary, smoothstep(0.20, 0.82, strataMix));
  albedo = mix(creviceColor, albedo, 0.36 + 0.64 * cragCavity);

  // Upward-facing alien moss/dust/crust cover (broken up by fine rocky patches; absent in deep caves)
  let cave = in.normalAndCave.w;
  let upMask = smoothstep(0.46, 0.82, bumpN.y + macroVar * 0.24) * (1.0 - cave * 0.80);
  albedo = mix(albedo, topCoverColor, upMask * 0.84);

  // Wet tidal shoreline band (dark glossy wet rock from SEA_LEVEL up to +2.4 m)
  let wetT = 1.0 - smoothstep(SEA_LEVEL - 0.4, SEA_LEVEL + 2.4, worldY);
  albedo = albedo * mix(1.0, 0.56, wetT);
  var effRoughness = mix(roughness, 0.16, wetT * 0.85);

  // ---- Biome-Independent Regional Surface Overlays ----
  var effEmissive = vec3<f32>(0.0);
  let aboveSea = smoothstep(SEA_LEVEL - 0.6, SEA_LEVEL + 1.4, worldY);
  let exposed = (1.0 - cave * 0.82) * aboveSea;

  // Mode 1: Matte wind-blown sandstorm dust coating exposed upward/windward rock
  if (dustW > 0.01) {
    let windAlign = max(0.0, dot(bumpN.xz, -u.effectWindAndFlash.xy));
    let dustCover = clamp((smoothstep(0.18, 0.72, bumpN.y + macroVar * 0.22) * 0.78 + windAlign * 0.32) * dustW * exposed, 0.0, 0.86);
    albedo = mix(albedo, mix(in.effColorBAndOoze.rgb, in.effColorAAndRough.rgb, 0.55 + macroVar * 0.45), dustCover);
    effRoughness = mix(effRoughness, 0.94, dustCover);
  }

  // Mode 2: Xenomycelial Ichor Bloom (ultra-glossy oozing alien goo + organic pulsing bioluminescent veins)
  if (ichorW > 0.01) {
    let patchN = macroVar;
    let gooMask = smoothstep(0.08, 0.62, ichorW * 1.15 + patchN * 0.34) * smoothstep(SEA_LEVEL - 1.5, SEA_LEVEL + 0.5, worldY);
    let gooAlbedo = mix(in.effColorAAndRough.rgb, in.effColorBAndOoze.rgb, smoothstep(-0.35, 0.45, patchN));
    var veinHalo: f32 = 0.0;
    let veinDistFade = 1.0 - smoothstep(200.0, 275.0, dist);

    if (gooMask > 0.005 && veinDistFade > 0.01) {
      let oozeT = u.cameraLocal.w * max(0.18, in.effColorBAndOoze.w);

      // Non-axial rotation + single-tap 3D gradient warp (replaces 3 noise3D lookups with 1)
      let pRot = rotNonAxial(matPos);
      let nRot = rotNonAxial(nrm);
      let wp = pRot * 0.072;
      let warpVG = noise3DGrad(wp.x, wp.y, wp.z, 2311u);
      let warpV = clamp(warpVG.yzw * 0.55, vec3<f32>(-1.0), vec3<f32>(1.0));

      // Distance-LOD vascular field normalized by surface-tangent gradient (constant width, zero grazing blobs)
      let q1 = pRot * 0.175 + warpV * 0.64 + vec3<f32>(0.0, oozeT * 0.09, 0.0);
      let v1a = noise3DGrad(q1.x, q1.y, q1.z, 3793u);
      var f1 = v1a.x;
      var g1 = v1a.yzw;
      let v1bFade = 1.0 - smoothstep(95.0, 155.0, dist);
      if (v1bFade > 0.01) {
        let v1b = noise3DGrad(q1.x * 2.13 + 5.2, q1.y * 2.13 - 3.7, q1.z * 2.13 + 8.1, 6197u);
        let bW = 0.34 * v1bFade;
        f1 = f1 + v1b.x * bW;
        g1 = g1 + v1b.yzw * (bW * 2.13);
      }
      let g1Len = max(length(g1), 1e-4);
      let g1Tan = g1 - nRot * dot(g1, nRot);
      let g1TanLen = length(g1Tan);
      let slice1 = smoothstep(0.20, 0.56, g1TanLen / g1Len) * smoothstep(0.28, 0.72, g1TanLen);
      let d1 = abs(f1) / max(g1TanLen, 0.34);

      let clusterMask = smoothstep(-0.28, 0.40, patchN + (1.0 - cragCavity) * 0.28 + warpV.x * 0.22);
      let widthScale = 0.78 + 0.52 * clusterMask;
      let pxMeters = dist * (1.35 / max(u.screenParams.y, 480.0));
      let aa1 = pxMeters * 0.19;
      let coreW1 = 0.030 * widthScale;
      let haloW1 = 0.110 * widthScale;
      let core1 = (1.0 - smoothstep(coreW1 * 0.30, coreW1 + aa1 * 1.7, d1)) * (coreW1 / (coreW1 + aa1 * 1.7)) * slice1;
      let halo1 = (1.0 - smoothstep(coreW1 * 0.50, haloW1 + aa1 * 2.4, d1)) * (haloW1 / (haloW1 + aa1 * 2.4)) * slice1;

      // Fine branching secondary capillaries clustered near primary vessels & crevices (distance-culled)
      var capCore: f32 = 0.0;
      var capHalo: f32 = 0.0;
      let capFade = 1.0 - smoothstep(48.0, 98.0, dist);
      if (capFade > 0.01) {
        let pRot2 = vec3<f32>(pRot.z, -pRot.x, pRot.y);
        let nRot2 = vec3<f32>(nRot.z, -nRot.x, nRot.y);
        let q2 = pRot2 * 0.38 + warpV.yzx * 0.88 + vec3<f32>(0.0, oozeT * 0.13, 0.0);
        let v2G = noise3DGrad(q2.x, q2.y, q2.z, 7351u);
        let g2Len = max(length(v2G.yzw), 1e-4);
        let g2Tan = v2G.yzw - nRot2 * dot(v2G.yzw, nRot2);
        let g2TanLen = length(g2Tan);
        let slice2 = smoothstep(0.22, 0.58, g2TanLen / g2Len) * smoothstep(0.26, 0.68, g2TanLen);
        let d2 = abs(v2G.x) / max(g2TanLen, 0.34);
        let aa2 = pxMeters * 0.40;
        let coreW2 = 0.024;
        let haloW2 = 0.072;
        let branchZone = (1.0 - smoothstep(0.02, 0.36, d1)) * 0.80 + (1.0 - cragCavity) * 0.30;
        let capGate = clamp(branchZone, 0.0, 1.0) * slice2 * capFade;
        capCore = (1.0 - smoothstep(coreW2 * 0.30, coreW2 + aa2 * 1.7, d2)) * (coreW2 / (coreW2 + aa2 * 1.7)) * capGate;
        capHalo = (1.0 - smoothstep(coreW2 * 0.50, haloW2 + aa2 * 2.4, d2)) * (haloW2 / (haloW2 + aa2 * 2.4)) * capGate;
      }

      let veinVis = (0.38 + 0.62 * clusterMask) * veinDistFade;
      let veinCore = min(1.0, (core1 + capCore * 0.62) * veinVis);
      veinHalo = min(1.0, (halo1 * 0.62 + capHalo * 0.38) * veinVis);

      // Peristaltic bioluminescent pulse traveling organically along the warped vascular coordinates
      let wavePhase = u.cameraLocal.w * 2.1 - (q1.x * 1.4 + q1.z * 1.1 - q1.y * 0.9) * 1.8;
      let pulse = 0.65 + 0.35 * (0.5 + 0.5 * sin(wavePhase));
      let dayNightScale = mix(0.98, 1.40, cel.env.z);

      let emBase = in.effEmissiveAndStr.rgb;
      let emHaloCol = emBase * vec3<f32>(0.30, 0.80, 0.48);
      let emCoreCol = mix(emBase, vec3<f32>(0.88, 1.00, 0.64), veinCore * 0.34);
      let veinGlow = emHaloCol * (veinHalo * 0.52) + emCoreCol * (veinCore * 1.12);
      effEmissive = effEmissive + veinGlow * (gooMask * in.effEmissiveAndStr.w * pulse * dayNightScale);
    }

    // Darken the wet membrane slightly along the vascular sheath for natural organic depth in daylight
    let gooShaded = gooAlbedo * (1.0 - veinHalo * 0.40);
    albedo = mix(albedo, gooShaded, gooMask * 0.92);
    effRoughness = mix(effRoughness, 0.10, gooMask * 0.95);
  }

  // Mode 3: Grav-Shear / Voltaic ionized crevice seams + optional rain-slick sheen
  if (seamW > 0.01) {
    let seamDistFade = 1.0 - smoothstep(200.0, 275.0, dist);
    if (seamDistFade > 0.01) {
      let pRotS = rotNonAxial(matPos);
      let nRotS = rotNonAxial(nrm);
      let swp = pRotS * 0.095;
      let sWarpG = noise3DGrad(swp.x, swp.y, swp.z, 4129u);
      let sWarp = clamp(sWarpG.yzw * 0.55, vec3<f32>(-1.0), vec3<f32>(1.0));
      let qs = pRotS * 0.22 + sWarp * 0.58;
      let s1a = noise3DGrad(qs.x, qs.y, qs.z, 9277u);
      var fs = s1a.x;
      var gs = s1a.yzw;
      let s1bFade = 1.0 - smoothstep(95.0, 155.0, dist);
      if (s1bFade > 0.01) {
        let s1b = noise3DGrad(qs.x * 2.25 - 4.1, qs.y * 2.25 + 6.3, qs.z * 2.25 - 2.9, 5417u);
        let sbW = 0.30 * s1bFade;
        fs = fs + s1b.x * sbW;
        gs = gs + s1b.yzw * (sbW * 2.25);
      }
      let sgLen = max(length(gs), 1e-4);
      let sgTan = gs - nRotS * dot(gs, nRotS);
      let sgTanLen = length(sgTan);
      let sSlice = smoothstep(0.20, 0.56, sgTanLen / sgLen) * smoothstep(0.26, 0.70, sgTanLen);
      let ds = abs(fs) / max(sgTanLen, 0.32);
      let aaS = dist * (1.35 / max(u.screenParams.y, 480.0)) * 0.24;
      let seamCore = (1.0 - smoothstep(0.008, 0.028 + aaS * 1.7, ds)) * (0.028 / (0.028 + aaS * 1.7));
      let seamHalo = (1.0 - smoothstep(0.016, 0.082 + aaS * 2.4, ds)) * (0.082 / (0.082 + aaS * 2.4));
      let seamLine = (seamCore * 1.18 + seamHalo * 0.38) * sSlice * (1.0 - cragCavity * 0.48) * seamDistFade;
      let snapElec = floor(u.cameraLocal.w * 14.0);
      let elecCrackle = 0.72 + 0.28 * sin(u.cameraLocal.w * 4.2 + qs.y * 1.8 + qs.x * 1.3)
        + 0.35 * u.effectElectric.w * pow(max(1e-5, 0.5 + 0.5 * sin(snapElec * 7.1 + qs.x * 5.2 - qs.z * 4.7)), 6.0);
      let elecSurge = 1.0 + u.effectWindAndFlash.w * 2.35;
      let seamCol = mix(in.effEmissiveAndStr.rgb, vec3<f32>(0.85, 0.96, 1.00), clamp(u.effectWindAndFlash.w * 0.75 + seamCore * 0.30, 0.0, 0.85));
      effEmissive = effEmissive + seamCol * (seamLine * seamW * in.effEmissiveAndStr.w * elecCrackle * elecSurge);
    }
    if (in.effColorAAndRough.w >= 0.0) {
      effRoughness = mix(effRoughness, in.effColorAAndRough.w, seamW * exposed * 0.78);
    }
  }

  // Mode 4: Cinderfall volcanic ash blanket (pale matte dark-snow on upward faces + smoldering ember cracks)
  if (ashW > 0.01) {
    let ashCover = smoothstep(0.28, 0.76, bumpN.y + macroVar * 0.28) * ashW * exposed;
    albedo = mix(albedo, mix(in.effColorBAndOoze.rgb, in.effColorAAndRough.rgb, 0.50 + 0.50 * cragCavity), ashCover * 0.88);
    effRoughness = mix(effRoughness, 0.95, ashCover * 0.90);
    let emberCrack = (1.0 - smoothstep(0.06, 0.45, cragCavity)) * smoothstep(0.24, 0.68, noise3D(matPos.x * 0.34, matPos.y * 0.34, matPos.z * 0.34, 5119u));
    let emberPulse = 0.70 + 0.30 * sin(u.cameraLocal.w * 2.6 + matPos.x * 0.20 + matPos.z * 0.18);
    effEmissive = effEmissive + in.effEmissiveAndStr.rgb * (emberCrack * ashW * aboveSea * in.effEmissiveAndStr.w * 0.92 * emberPulse);
  }

  // Dominant shadowed directional light (skip PCF on back-facing or out-of-range terrain after radial fade reaches 1.0)
  let sunDir = u.sunDir.xyz;
  let ndl = max(0.0, dot(bumpN, sunDir));
  let subDepth = SEA_LEVEL - worldY;
  let needShadow = (ndl > 0.001 || (subDepth > 0.02 && subDepth < 20.0)) && dist < u.fogParams.w;
  let shadow = select(1.0, sampleShadow(relPos, nrm, dist), needShadow);
  let caveSunMask = 1.0 - smoothstep(0.55, 0.95, cave) * 0.88;
  let sunVis = shadow * caveSunMask;
  var directLight = u.sunTint.rgb * (ndl * 2.45 * sunVis);

  // Specular mineral glints on crystalline / wet / ichor-coated cliff facets
  let halfVec = safeNormalize(sunDir - viewDir);
  let specPow = mix(96.0, 18.0, effRoughness);
  let specAmt = pow(max(1e-5, dot(bumpN, halfVec)), specPow) * (1.0 - effRoughness * 0.82) * 0.85;
  var specLight = u.sunTint.rgb * specAmt * sunVis;

  // Secondary unshadowed directional fill lights (automatically scales with MAX_SUNS / MAX_MOONS)
  if (MAX_SUNS > 0u) {
    let sunCount = min(cel.counts.x, MAX_SUNS);
    for (var si: u32 = 0u; si < sunCount; si = si + 1u) {
      if (cel.counts.w == 0u && si == cel.counts.z) { continue; }
      let sDir = cel.suns[si].dirAndRadius.xyz;
      let sVis = smoothstep(-0.025, 0.085, sDir.y) * cel.suns[si].colorAndPower.w;
      if (sVis > 0.005) {
        let sCol = cel.suns[si].colorAndPower.rgb * sVis;
        let sNdl = max(0.0, dot(bumpN, sDir));
        directLight = directLight + sCol * (sNdl * 1.95 * caveSunMask);
        let sHalf = safeNormalize(sDir - viewDir);
        let sSpec = pow(max(1e-5, dot(bumpN, sHalf)), specPow) * (1.0 - effRoughness * 0.82) * 0.45;
        specLight = specLight + sCol * sSpec * caveSunMask;
      }
    }
  }
  if (MAX_MOONS > 0u) {
    let moonCount = min(cel.counts.y, MAX_MOONS);
    for (var mi: u32 = 0u; mi < moonCount; mi = mi + 1u) {
      if (cel.counts.w == 1u && mi == cel.counts.z) { continue; }
      let mCol = cel.moons[mi].lightAndPhase.rgb;
      if (mCol.r + mCol.g + mCol.b > 0.005) {
        let mDir = cel.moons[mi].dirAndRadius.xyz;
        let mNdl = max(0.0, dot(bumpN, mDir));
        directLight = directLight + mCol * (mNdl * 1.85 * caveSunMask);
      }
    }
  }

  // Momentary Voltaic Squall sheet-lightning + localized 3D bolt strike point illumination
  let flash = u.effectWindAndFlash.w;
  if (flash > 0.01) {
    let flashNdl = max(0.15, bumpN.y * 0.7 + 0.3);
    directLight = directLight + vec3<f32>(0.68, 0.78, 1.35) * (flash * flashNdl * caveSunMask * 1.35);
    let toStrike = u.effectElectric.xyz - relPos;
    let sDistSq = dot(toStrike, toStrike);
    let sAtten = 1.0 / (1.0 + sDistSq * 0.00045);
    let sDir = toStrike / max(sqrt(sDistSq), 0.5);
    let sNdl = max(0.0, dot(bumpN, sDir));
    let strikeCol = vec3<f32>(0.85, 0.98, 1.80) * (flash * sAtten * caveSunMask);
    directLight = directLight + strikeCol * (sNdl * 3.8 + 0.55);
    let sHalf = safeNormalize(sDir - viewDir);
    let sSpec = pow(max(1e-5, dot(bumpN, sHalf)), specPow) * (1.0 - effRoughness * 0.80) * 1.45;
    specLight = specLight + strikeCol * sSpec;
  }

  // Hemisphere Sky + Ground Bounce Light (natural shadows outdoors, moody dark interiors in caves)
  let ao = in.relPosAndAo.w;
  let hemiT = bumpN.y * 0.5 + 0.5;
  let skyAmbient = mix(u.ambientGround.rgb, u.ambientSky.rgb, hemiT);
  let caveDim = mix(1.0, 0.14, cave);
  let ambientLight = skyAmbient * (0.68 * ao * (0.45 + 0.55 * cragCavity) * caveDim);

  // Subtle atmospheric silhouette rim scatter (boosted slightly for glossy ichor sheen)
  let fresnel = pow(max(1e-5, 1.0 - max(0.0, dot(bumpN, -viewDir))), 3.4);
  let rimBoost = 0.20 + ichorW * 0.28;
  let rimTint = mix(u.skyHorizon.rgb, in.effEmissiveAndStr.rgb * 0.65 + u.skyHorizon.rgb * 0.35, ichorW * 0.55);
  let rimLight = rimTint * fresnel * rimBoost * ao * caveDim;

  // Subtle crystalline bioluminescent mineral flecks strictly inside deep subterranean caves
  let caveGate = smoothstep(0.45, 0.90, cave);
  var emissive = effEmissive;
  if (caveGate > 0.005) {
    let nFleck = max(1e-5, noise3D(matPos.x * 0.42, matPos.y * 0.42, matPos.z * 0.42, 7717u));
    let fleck = pow(max(1e-5, nFleck), 4.5);
    let patchMask = smoothstep(0.10, 0.55, noise3D(matPos.x * 0.055, matPos.y * 0.065, matPos.z * 0.055, 3191u));
    let pulse = 0.84 + 0.16 * sin(u.cameraLocal.w * 1.2 + matPos.x * 0.06 + matPos.z * 0.06);
    emissive = emissive + emissiveColor * (fleck * patchMask * caveGate * emissiveStr * 1.35 * pulse);
  }

  // Animated sunlit underwater caustics + bioluminescent coral-shelf shimmer on submerged seafloor
  if (subDepth > 0.02 && subDepth < 20.0) {
    let depthAtten = smoothstep(0.02, 0.75, subDepth) * exp(-subDepth * 0.13);
    let t = u.cameraLocal.w;
    let c1 = sin(matPos.x * 0.52 + t * 1.35 + sin(matPos.z * 0.44 - t * 0.95) * 1.6);
    let c2 = sin(matPos.z * 0.58 - t * 1.15 + sin(matPos.x * 0.48 + t * 1.05) * 1.5);
    let caustic = pow(clamp(0.5 + 0.5 * (c1 * c2), 1e-5, 1.0), 4.2);
    directLight = directLight + u.sunTint.rgb * (caustic * depthAtten * max(0.2, bumpN.y) * 1.65 * sunVis);

    let reefPatch = smoothstep(0.18, 0.68, noise3D(matPos.x * 0.09, matPos.y * 0.12, matPos.z * 0.09, 4903u));
    let shelfMask = smoothstep(0.25, 1.4, subDepth) * (1.0 - smoothstep(7.0, 15.0, subDepth)) * max(0.0, bumpN.y);
    let reefPulse = 0.80 + 0.20 * sin(t * 1.1 + matPos.x * 0.08 - matPos.z * 0.07);
    emissive = emissive + emissiveColor * (reefPatch * shelfMask * (0.26 + cel.env.z * 0.34) * emissiveStr * reefPulse);
  }

  // Soften surface emissive seams/veins in lockstep with outer horizon dissolve so bright
  // contours never linger like a translucent wireframe over distant sky-faded peaks.
  let horizonDiss = evalHorizonDissolve(dist, u.fogParams.x, u.fogParams.y);
  let emissiveFade = (1.0 - horizonDiss) * (1.0 - horizonDiss);
  var color = albedo * (directLight + ambientLight) + specLight + rimLight + emissive * emissiveFade;
  color = applyAerialFog(color, dist, viewDir, worldY, u, cel);

  return vec4<f32>(color, 1.0);
}

// Fast-path opaque terrain fragment shader (NO discard => full hardware Early-Z!)
@fragment
fn fs_main_opaque(in: VSOut) -> @location(0) vec4<f32> {
  let relPos = in.relPosAndAo.xyz;
  let toCam = u.cameraLocal.xyz - relPos;
  let dist = length(toCam);
  return shadeTerrain(in, relPos, toCam, dist);
}

// Fade-path terrain fragment shader (Bayer dither dissolve only for actively spawning / voxel-to-clipmap handoff chunks)
@fragment
fn fs_main_fade(in: VSOut) -> @location(0) vec4<f32> {
  let relPos = in.relPosAndAo.xyz;
  let toCam = u.cameraLocal.xyz - relPos;
  let dist = length(toCam);
  let hDist = length(toCam.xz);

  let chunkFade = in.topCoverAndFade.w;
  // Wide 54 m cross-dissolve into exact-altitude GPU-cached far-terrain clipmap
  let distFade = 1.0 - smoothstep(u.fogParams.y - 36.0, u.fogParams.y + 18.0, hDist);
  let visAlpha = chunkFade * distFade;
  if (visAlpha < 0.999) {
    if (visAlpha <= bayer4x4(vec2<u32>(in.clipPos.xy))) {
      discard;
    }
  }

  return shadeTerrain(in, relPos, toCam, dist);
}
`;
