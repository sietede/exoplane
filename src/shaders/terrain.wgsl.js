// Main 3D Surface Nets Terrain Render Shader:
// Smooth 4-way per-vertex biome material blending (zero flat-shaded triangle sawtooth borders),
// multi-scale 3D triplanar bump mapping (strata, cliff fractures, mineral grit),
// wet tidal shoreline, underwater caustics & coral shimmer, multi-sun/moon lighting,
// localized deep-cave mineral flecks, PCF 3x3 directional shadows, hemisphere bounce,
// voxel AO, sky-matched horizon dissolve, and smooth Bayer spawn fade-in.

import { COMMON_WGSL, BIOME_EVAL_WGSL } from './common.wgsl.js';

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

@group(1) @binding(0) var<uniform> chunkDraw: ChunkDrawUniform;

${BIOME_EVAL_WGSL}

struct VSIn {
  @location(0) posAndAO: vec4<f32>,
  @location(1) normalAndBiome: vec4<f32>,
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
};

@vertex
fn vs_main(v: VSIn) -> VSOut {
  let relPos = v.posAndAO.xyz + chunkDraw.offsetRel.xyz;
  let packed = bitcast<u32>(v.normalAndBiome.w);
  let cave = f32((packed >> 24u) & 0xFFu) / 255.0;

  // Evaluate smooth C1 4-way biome blend per vertex and interpolate blended materials smoothly across triangles
  // (completely eliminates 1.5 m flat-shaded triangle sawtooth edges & multi-biome border jumps!)
  let worldX = f32(chunkDraw.worldChunk.x) * CHUNK_WORLD_SIZE + v.posAndAO.x;
  let worldZ = f32(chunkDraw.worldChunk.z) * CHUNK_WORLD_SIZE + v.posAndAO.z;
  let bl = evalBiomeBlend(worldX, worldZ, u.worldParams.x, u.worldParams.y);
  let B0 = biomes[bl.b0];
  let B1 = biomes[bl.b1];
  let B2 = biomes[bl.b2];
  let B3 = biomes[bl.b3];

  let rockPrimaryAndRough =
    B0.rockPrimary * bl.w0 + B1.rockPrimary * bl.w1 + B2.rockPrimary * bl.w2 + B3.rockPrimary * bl.w3;
  let rockSecondaryAndEmStr =
    B0.rockSecondary * bl.w0 + B1.rockSecondary * bl.w1 + B2.rockSecondary * bl.w2 + B3.rockSecondary * bl.w3;
  let creviceRGB =
    B0.creviceColor.rgb * bl.w0 + B1.creviceColor.rgb * bl.w1 + B2.creviceColor.rgb * bl.w2 + B3.creviceColor.rgb * bl.w3;
  let strataScale =
    B0.sculpt1.w * bl.w0 + B1.sculpt1.w * bl.w1 + B2.sculpt1.w * bl.w2 + B3.sculpt1.w * bl.w3;
  let topCoverRGB =
    B0.topCoverColor.rgb * bl.w0 + B1.topCoverColor.rgb * bl.w1 + B2.topCoverColor.rgb * bl.w2 + B3.topCoverColor.rgb * bl.w3;
  let emissiveRGB =
    B0.emissiveColor.rgb * bl.w0 + B1.emissiveColor.rgb * bl.w1 + B2.emissiveColor.rgb * bl.w2 + B3.emissiveColor.rgb * bl.w3;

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
  out.normalAndCave = vec4<f32>(v.normalAndBiome.xyz, cave);
  out.matPosAndWorldY = vec4<f32>(matPos, worldY);
  out.rockPrimaryAndRough = rockPrimaryAndRough;
  out.rockSecondaryAndEmStr = rockSecondaryAndEmStr;
  out.creviceAndStrata = vec4<f32>(creviceRGB, strataScale);
  out.topCoverAndFade = vec4<f32>(topCoverRGB, chunkFade);
  out.emissiveColor = emissiveRGB;
  return out;
}

// Fast 3x3 PCF shadow sampling (uniformity-safe via textureSampleCompareLevel)
fn sampleShadow(relPos: vec3<f32>, nrm: vec3<f32>) -> f32 {
  if (u.fogColor.w < 0.5) {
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

  let texSize = vec2<f32>(textureDimensions(shadowMap));
  let texel = 1.0 / texSize;
  var sum: f32 = 0.0;
  for (var dy: i32 = -1; dy <= 1; dy = dy + 1) {
    for (var dx: i32 = -1; dx <= 1; dx = dx + 1) {
      let off = vec2<f32>(f32(dx), f32(dy)) * texel * 1.35;
      let sampleUV = clamp(uv + off, vec2<f32>(0.0), vec2<f32>(1.0));
      sum = sum + textureSampleCompareLevel(shadowMap, shadowSampler, sampleUV, depth - 0.0018);
    }
  }
  let shadow = sum / 9.0;
  let fade = smoothstep(0.84, 0.99, edgeDist);
  return mix(shadow, 1.0, fade);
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

// Multi-scale 3D rocky height function for crisp procedural bump mapping & natural strata relief
fn rockReliefHeight(p: vec3<f32>, strataScale: f32) -> f32 {
  let warp = noise3D(p.x * 0.028, p.y * 0.018, p.z * 0.028, 5197u) * 4.8;
  let sy = (p.y + warp) * strataScale * 6.28318;
  let strata = (sin(sy) * 0.50 + sin(sy * 2.37 + 1.4) * 0.25 + sin(sy * 0.43 - 0.8) * 0.30) * 0.34;

  // Sharp angular rock fractures + fine mineral grit
  let crag = (1.0 - abs(noise3D(p.x * 0.24, p.y * 0.28, p.z * 0.24, 9137u))) * 0.65;
  let med  = noise3D(p.x * 0.78, p.y * 0.85, p.z * 0.78, 4219u) * 0.32;
  let grit = noise3D(p.x * 2.35, p.y * 2.35, p.z * 2.35, 1987u) * 0.14;
  return strata + crag + med + grit;
}

@fragment
fn fs_main(in: VSOut) -> @location(0) vec4<f32> {
  let relPos = in.relPosAndAo.xyz;
  let toCam = u.cameraLocal.xyz - relPos;
  let dist = length(toCam);

  // Smooth per-chunk spawn fade-in + outer sky-dissolve prevents sudden pop-in or cloud/planet occlusion snaps
  let chunkFade = in.topCoverAndFade.w;
  let distFade = 1.0 - smoothstep(u.fogParams.y - 6.0, u.fogParams.y + 14.0, dist);
  let visAlpha = chunkFade * distFade;
  if (visAlpha < 0.999) {
    if (visAlpha <= bayer4x4(vec2<u32>(in.clipPos.xy))) {
      discard;
    }
  }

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

  // 3D Procedural Bump Mapping via 3-tap forward finite difference (fades gracefully with distance)
  let bumpFade = 1.0 - smoothstep(55.0, 240.0, dist);
  let h0 = rockReliefHeight(matPos, strataScale);
  var bumpGrad = vec3<f32>(0.0);
  if (bumpFade > 0.01) {
    let eps: f32 = 0.22;
    let hx = rockReliefHeight(matPos + vec3<f32>(eps, 0.0, 0.0), strataScale);
    let hy = rockReliefHeight(matPos + vec3<f32>(0.0, eps, 0.0), strataScale);
    let hz = rockReliefHeight(matPos + vec3<f32>(0.0, 0.0, eps), strataScale);
    let rawG = vec3<f32>(hx - h0, hy - h0, hz - h0) / eps;
    // Project gradient onto surface tangent plane so normals stay physically grounded
    bumpGrad = rawG - nrm * dot(rawG, nrm);
  }
  let bumpN = normalize(nrm - bumpGrad * (0.42 * bumpFade));

  // Layered irregular geological albedo + fractured crevice contrast
  let warp = noise3D(matPos.x * 0.028, matPos.y * 0.018, matPos.z * 0.028, 5197u) * 4.8;
  let sy = (matPos.y + warp) * strataScale * 6.28318;
  let strataRaw = sin(sy) * 0.50 + sin(sy * 2.37 + 1.4) * 0.25 + sin(sy * 0.43 - 0.8) * 0.30;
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
  let effRoughness = mix(roughness, 0.16, wetT * 0.85);

  // Dominant shadowed directional light (sun by day, moon by night, zero on moonless nights)
  let sunDir = u.sunDir.xyz;
  let ndl = max(0.0, dot(bumpN, sunDir));
  let shadow = sampleShadow(relPos, nrm);
  let caveSunMask = 1.0 - smoothstep(0.55, 0.95, cave) * 0.88;
  let sunVis = shadow * caveSunMask;
  var directLight = u.sunTint.rgb * (ndl * 2.45 * sunVis);

  // Specular mineral glints on crystalline / wet cliff facets
  let halfVec = normalize(sunDir - viewDir);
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
        let sHalf = normalize(sDir - viewDir);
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

  // Hemisphere Sky + Ground Bounce Light (natural shadows outdoors, moody dark interiors in caves)
  let ao = in.relPosAndAo.w;
  let hemiT = bumpN.y * 0.5 + 0.5;
  let skyAmbient = mix(u.ambientGround.rgb, u.ambientSky.rgb, hemiT);
  let caveDim = mix(1.0, 0.14, cave);
  let ambientLight = skyAmbient * (0.68 * ao * (0.45 + 0.55 * cragCavity) * caveDim);

  // Subtle atmospheric silhouette rim scatter
  let fresnel = pow(max(1e-5, 1.0 - max(0.0, dot(bumpN, -viewDir))), 3.8);
  let rimLight = u.skyHorizon.rgb * fresnel * 0.20 * ao * caveDim;

  // Subtle crystalline bioluminescent mineral flecks strictly inside deep subterranean caves
  // (zero contour lines or spaghetti lighting on outdoor shaded hillsides)
  let caveGate = smoothstep(0.45, 0.90, cave);
  var emissive = vec3<f32>(0.0);
  if (caveGate > 0.005) {
    let nFleck = max(0.0, noise3D(matPos.x * 0.42, matPos.y * 0.42, matPos.z * 0.42, 7717u));
    let fleck = pow(nFleck, 4.5);
    let patchMask = smoothstep(0.10, 0.55, noise3D(matPos.x * 0.055, matPos.y * 0.065, matPos.z * 0.055, 3191u));
    let pulse = 0.84 + 0.16 * sin(u.cameraLocal.w * 1.2 + matPos.x * 0.06 + matPos.z * 0.06);
    emissive = emissiveColor * (fleck * patchMask * caveGate * emissiveStr * 1.35 * pulse);
  }

  // Animated sunlit underwater caustics + bioluminescent coral-shelf shimmer on submerged seafloor
  let subDepth = SEA_LEVEL - worldY;
  if (subDepth > 0.02 && subDepth < 20.0) {
    let depthAtten = smoothstep(0.02, 0.75, subDepth) * exp(-subDepth * 0.13);
    let t = u.cameraLocal.w;
    let c1 = sin(matPos.x * 0.52 + t * 1.35 + sin(matPos.z * 0.44 - t * 0.95) * 1.6);
    let c2 = sin(matPos.z * 0.58 - t * 1.15 + sin(matPos.x * 0.48 + t * 1.05) * 1.5);
    let caustic = pow(clamp(0.5 + 0.5 * (c1 * c2), 0.0, 1.0), 4.2);
    directLight = directLight + u.sunTint.rgb * (caustic * depthAtten * max(0.2, bumpN.y) * 1.65 * sunVis);

    // Subtle bioluminescent seabed coral patches visible through shallow water (especially vibrant at dusk/night)
    let reefPatch = smoothstep(0.18, 0.68, noise3D(matPos.x * 0.09, matPos.y * 0.12, matPos.z * 0.09, 4903u));
    let shelfMask = smoothstep(0.25, 1.4, subDepth) * (1.0 - smoothstep(7.0, 15.0, subDepth)) * max(0.0, bumpN.y);
    let reefPulse = 0.80 + 0.20 * sin(t * 1.1 + matPos.x * 0.08 - matPos.z * 0.07);
    emissive = emissive + emissiveColor * (reefPatch * shelfMask * (0.26 + cel.env.z * 0.34) * emissiveStr * reefPulse);
  }

  var color = albedo * (directLight + ambientLight) + specLight + rimLight + emissive;
  color = applyAerialFog(color, dist, viewDir, worldY, u, cel);

  return vec4<f32>(color, 1.0);
}
`;
