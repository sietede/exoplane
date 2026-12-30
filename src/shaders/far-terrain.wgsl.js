// GPU-Cached Forward-Shifted Far-Terrain & Distant Ocean Clipmap Shaders:
// 1. FAR_CLIPMAP_UPDATE_WGSL: Incremental toroidal 2D compute pass caching (macroH, normal,
//    roughness, 4-way blended biome rock/top-cover albedo, concavity AO) into a 4x128x128 GPU buffer.
// 2. FAR_TERRAIN_RENDER_WGSL: Single instanced draw call rendering frustum-culled 8x8 quad patch
//    blocks across 4 nested 2x-ratio LOD levels (12/24/48/96 m, up to ~7.5 km ahead) with
//    crack-free border geomorphing, subtle planetary curvature, distant ocean Fresnel/glint,
//    and unified multi-kilometer aerial perspective.

import {
  FAR_CLIPMAP_LEVELS,
  FAR_CLIPMAP_CACHE_N,
  FAR_CLIPMAP_BLOCK_QUADS,
  FAR_CLIPMAP_BLOCKS_PER_SIDE,
} from '../config.js';
import { COMMON_WGSL, BIOME_EVAL_WGSL } from './common.wgsl.js';

const CACHE_MASK = FAR_CLIPMAP_CACHE_N - 1;
const CACHE_LAYER_STRIDE = FAR_CLIPMAP_CACHE_N * FAR_CLIPMAP_CACHE_N;
const GRID_QUADS = FAR_CLIPMAP_BLOCK_QUADS * FAR_CLIPMAP_BLOCKS_PER_SIDE; // 112

const FAR_SHARED_STRUCTS_WGSL = /* wgsl */ `
const FAR_LEVELS: u32 = ${FAR_CLIPMAP_LEVELS}u;
const FAR_CACHE_N: u32 = ${FAR_CLIPMAP_CACHE_N}u;
const FAR_CACHE_MASK: u32 = ${CACHE_MASK}u;
const FAR_CACHE_STRIDE: u32 = ${CACHE_LAYER_STRIDE}u;
const FAR_GRID_QUADS: f32 = ${GRID_QUADS.toFixed(1)};

struct FarCell {
  geom: vec4<f32>,     // x = macroH, y = nrmX, z = nrmZ, w = roughness
  albedoAO: vec4<f32>, // rgb = pre-blended biome rock/cover albedo, w = concavity AO
};
`;

export const FAR_CLIPMAP_UPDATE_WGSL = /* wgsl */ `
${COMMON_WGSL}
${FAR_SHARED_STRUCTS_WGSL}

struct FarUpdateParams {
  rect: vec4<i32>,         // x = startGx, y = startGz, z = width, w = height
  levelAndSeed: vec4<u32>, // x = level (0..3), y = worldSeed, z = biomeCount, w = unused
  stepInfo: vec4<f32>,     // x = stepMeters, yzw = unused
};

@group(0) @binding(0) var<uniform> params: FarUpdateParams;
@group(0) @binding(1) var<storage, read> biomes: array<BiomeGpuData>;
@group(0) @binding(2) var<storage, read_write> farCache: array<FarCell>;

${BIOME_EVAL_WGSL}

@compute @workgroup_size(8, 8, 1)
fn cs_update_far(@builtin(global_invocation_id) gid: vec3<u32>) {
  let w = u32(max(params.rect.z, 0));
  let hCount = u32(max(params.rect.w, 0));
  if (gid.x >= w || gid.y >= hCount) {
    return;
  }

  let gx = params.rect.x + i32(gid.x);
  let gz = params.rect.y + i32(gid.y);
  let level = params.levelAndSeed.x;
  let seed = params.levelAndSeed.y;
  let biomeCount = params.levelAndSeed.z;
  let step = params.stepInfo.x;

  let wx = f32(gx) * step;
  let wz = f32(gz) * step;

  let bl = evalBiomeBlend(wx, wz, seed, biomeCount);
  let tp = blendTerrain(bl);
  let macroH = evalMacroHeightWithParams(wx, wz, tp, seed);

  // Level-independent central-difference normal & concavity AO (eps=12 m) so every shared (wx, wz)
  // vertex between adjacent LOD levels is bit-for-bit identical (zero shading/albedo pop on LOD swaps!)
  let eps: f32 = 12.0;
  let hL = evalMacroHeightWithParams(wx - eps, wz, tp, seed);
  let hR = evalMacroHeightWithParams(wx + eps, wz, tp, seed);
  let hD = evalMacroHeightWithParams(wx, wz - eps, tp, seed);
  let hU = evalMacroHeightWithParams(wx, wz + eps, tp, seed);
  let nrm = normalize(vec3<f32>(hL - hR, 2.0 * eps, hD - hU));

  let avgNbr = (hL + hR + hD + hU) * 0.25;
  let concav = clamp((macroH - avgNbr) / (eps * 0.42), -1.0, 1.0);
  let ao = clamp(0.76 + concav * 0.22, 0.46, 1.0);

  // Pre-blend 4-way biome geological palette matching terrain.wgsl.js for seamless handoff
  let B0 = biomes[bl.b0];
  let B1 = biomes[bl.b1];
  let B2 = biomes[bl.b2];
  let B3 = biomes[bl.b3];

  let rockPrimaryAndRough =
    B0.rockPrimary * bl.w0 + B1.rockPrimary * bl.w1 + B2.rockPrimary * bl.w2 + B3.rockPrimary * bl.w3;
  let rockSecondaryRGB =
    B0.rockSecondary.rgb * bl.w0 + B1.rockSecondary.rgb * bl.w1 + B2.rockSecondary.rgb * bl.w2 + B3.rockSecondary.rgb * bl.w3;
  let creviceRGB =
    B0.creviceColor.rgb * bl.w0 + B1.creviceColor.rgb * bl.w1 + B2.creviceColor.rgb * bl.w2 + B3.creviceColor.rgb * bl.w3;
  let strataScale =
    B0.sculpt1.w * bl.w0 + B1.sculpt1.w * bl.w1 + B2.sculpt1.w * bl.w2 + B3.sculpt1.w * bl.w3;
  let topCoverRGB =
    B0.topCoverColor.rgb * bl.w0 + B1.topCoverColor.rgb * bl.w1 + B2.topCoverColor.rgb * bl.w2 + B3.topCoverColor.rgb * bl.w3;

  let warp = noise2D(wx * 0.022, wz * 0.022, 5197u) * 4.8;
  let sy = (macroH + warp) * (strataScale * 6.28318);
  let strataRaw = sin(sy) * 0.50 + sin(sy * 2.37 + 1.4) * 0.25 + sin(sy * 0.43 - 0.8) * 0.30;
  let macroVar = noise2D(wx * 0.032, wz * 0.032, 6131u);

  let strataMix = clamp(0.5 + strataRaw * 0.34 + macroVar * 0.36, 0.0, 1.0);
  var albedo = mix(rockPrimaryAndRough.rgb, rockSecondaryRGB, smoothstep(0.20, 0.82, strataMix));
  albedo = mix(creviceRGB, albedo, 0.34 + 0.50 * ao);

  let upMask = smoothstep(0.46, 0.82, nrm.y + macroVar * 0.24);
  albedo = mix(albedo, topCoverRGB, upMask * 0.84);

  let wetT = 1.0 - smoothstep(SEA_LEVEL - 0.4, SEA_LEVEL + 2.4, macroH);
  albedo = albedo * mix(1.0, 0.56, wetT);
  let effRough = mix(rockPrimaryAndRough.w, 0.16, wetT * 0.85);

  let cx = bitcast<u32>(gx) & FAR_CACHE_MASK;
  let cz = bitcast<u32>(gz) & FAR_CACHE_MASK;
  let idx = level * FAR_CACHE_STRIDE + cz * FAR_CACHE_N + cx;
  farCache[idx] = FarCell(vec4<f32>(macroH, nrm.x, nrm.z, effRough), vec4<f32>(albedo, ao));
}
`;

export const FAR_TERRAIN_RENDER_WGSL = /* wgsl */ `
${COMMON_WGSL}
${FAR_SHARED_STRUCTS_WGSL}

struct FarBlockDraw {
  gridOriginAndLevel: vec4<i32>,  // x = blockGx0, y = blockGz0, z = level (0..4), w = unused
  stepAndSmoothCenter: vec4<f32>, // x = stepMeters, y = smoothCenterRelX, z = smoothCenterRelZ, w = unused
};

struct VoxelCoverageUniform {
  // 32x32 grid of per-column loaded-and-opaque 3D voxel coverage [0..1] centered on originChunk:
  // cell (gx, gz) corresponds to chunk (originChunk.x + gx - 16, originChunk.z + gz - 16).
  cells: array<vec4<f32>, 256>,
};

@group(0) @binding(0) var<uniform> u: GlobalUniforms;
@group(0) @binding(1) var<uniform> cel: CelestialUniforms;
@group(0) @binding(2) var<storage, read> farCache: array<FarCell>;
@group(0) @binding(3) var<storage, read> visibleBlocks: array<FarBlockDraw>;
@group(0) @binding(4) var<uniform> voxelCov: VoxelCoverageUniform;

struct FarVSIn {
  @location(0) localXZ: vec2<f32>, // integer cell coords in [0..8] within an 8x8 quad block
};

struct FarVSOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) relPosAndHDist: vec4<f32>,     // xyz = camera-origin relPos, w = horizDist from cam
  @location(1) nrmAndDisplayH: vec4<f32>,     // xyz = world normal, w = un-curved display altitude (m)
  @location(2) albedoAndAO: vec4<f32>,        // rgb = biome albedo, w = concavity AO
  @location(3) roughRawHAndWrapXZ: vec4<f32>, // x = roughness, y = rawMacroH, zw = wrapped world XZ (m)
};

fn readFarCell(level: u32, gx: i32, gz: i32) -> FarCell {
  let cx = bitcast<u32>(gx) & FAR_CACHE_MASK;
  let cz = bitcast<u32>(gz) & FAR_CACHE_MASK;
  return farCache[level * FAR_CACHE_STRIDE + cz * FAR_CACHE_N + cx];
}

fn readVoxelCovCell(gx: i32, gz: i32) -> f32 {
  if (gx < 0 || gx >= 32 || gz < 0 || gz >= 32) {
    return 0.0;
  }
  let idx = u32(gz * 32 + gx);
  return voxelCov.cells[idx >> 2u][idx & 3u];
}

fn bayer4x4Far(pos: vec2<u32>) -> f32 {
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

// Precision-safe horizontal coordinate relative to originChunk (steps 12, 24, 48, 96, 192 are exact multiples/divisors of 48 m)
fn gridToRelCoord(g: i32, originChunkCoord: i32, level: u32) -> f32 {
  if (level == 0u) {
    return f32(g - originChunkCoord * 4) * 12.0;
  } else if (level == 1u) {
    return f32(g - originChunkCoord * 2) * 24.0;
  } else if (level == 2u) {
    return f32(g - originChunkCoord) * 48.0;
  } else if (level == 3u) {
    return f32(g * 2 - originChunkCoord) * 48.0;
  }
  return f32(g * 4 - originChunkCoord) * 48.0;
}

@vertex
fn vs_far(v: FarVSIn, @builtin(instance_index) instIdx: u32) -> FarVSOut {
  let blk = visibleBlocks[instIdx];
  let level = u32(blk.gridOriginAndLevel.z);
  let gx = blk.gridOriginAndLevel.x + i32(v.localXZ.x + 0.5);
  let gz = blk.gridOriginAndLevel.y + i32(v.localXZ.y + 0.5);
  let step = blk.stepAndSmoothCenter.x;

  let relX = gridToRelCoord(gx, u.originChunk.x, level);
  let relZ = gridToRelCoord(gz, u.originChunk.z, level);

  let c0 = readFarCell(level, gx, gz);
  var geom = c0.geom;
  var albedoAO = c0.albedoAO;

  // Continuous camera-relative geomorphing (driven by un-snapped smoothCenter, NOT snapped grid box!):
  // Inner child hole always has dBox <= 40*step (morph = 0), while outer snapped boundary always has
  // dBox >= 48*step (morph = 1) => 0.000 m height/normal/color jump whenever a ring snaps!
  let dBox = max(abs(relX - blk.stepAndSmoothCenter.y), abs(relZ - blk.stepAndSmoothCenter.z));
  let morph = select(0.0, smoothstep(41.0 * step, 47.0 * step, dBox), level < (FAR_LEVELS - 1u));
  if (morph > 0.001) {
    let oddX = (bitcast<u32>(gx) & 1u) != 0u;
    let oddZ = (bitcast<u32>(gz) & 1u) != 0u;
    if (oddX && oddZ) {
      let cA = readFarCell(level, gx - 1, gz - 1);
      let cB = readFarCell(level, gx + 1, gz + 1);
      geom = mix(geom, (cA.geom + cB.geom) * 0.5, morph);
      albedoAO = mix(albedoAO, (cA.albedoAO + cB.albedoAO) * 0.5, morph);
    } else if (oddX) {
      let cA = readFarCell(level, gx - 1, gz);
      let cB = readFarCell(level, gx + 1, gz);
      geom = mix(geom, (cA.geom + cB.geom) * 0.5, morph);
      albedoAO = mix(albedoAO, (cA.albedoAO + cB.albedoAO) * 0.5, morph);
    } else if (oddZ) {
      let cA = readFarCell(level, gx, gz - 1);
      let cB = readFarCell(level, gx, gz + 1);
      geom = mix(geom, (cA.geom + cB.geom) * 0.5, morph);
      albedoAO = mix(albedoAO, (cA.albedoAO + cB.albedoAO) * 0.5, morph);
    }
  }

  let hDist = length(vec2<f32>(relX - u.cameraLocal.x, relZ - u.cameraLocal.z));

  let rawH = geom.x;
  let displayH = max(rawH, SEA_LEVEL);

  // Gentle downward tuck inside the solid voxel interior (fading smoothly to 0 right before the
  // voxel Bayer handoff finishes) so voxel hills & far clipmap meet at matching altitude with zero pop!
  let voxelEdge = u.fogParams.y;
  let overlapTuck = (1.0 - smoothstep(voxelEdge - 58.0, voxelEdge + 8.0, hDist)) * 4.2;
  let planetDrop = evalPlanetDrop(hDist, voxelEdge);
  let finalWorldY = displayH - overlapTuck - planetDrop;
  let relY = finalWorldY - f32(u.originChunk.y) * CHUNK_WORLD_SIZE;
  let relPos = vec3<f32>(relX, relY, relZ);

  let nx = geom.y;
  let nz = geom.z;
  let ny = sqrt(max(0.01, 1.0 - nx * nx - nz * nz));
  let nrm = normalize(vec3<f32>(nx, ny, nz));

  // Continuous periodic wrapped world XZ (zero wrap discontinuity across triangles, precision-safe at any coord)
  let wrapOrigin = vec2<f32>(f32(u.originChunk.x & 63), f32(u.originChunk.z & 63)) * CHUNK_WORLD_SIZE;
  let wrapXZ = vec2<f32>(relX, relZ) + wrapOrigin;

  var out: FarVSOut;
  out.clipPos = u.viewProj * vec4<f32>(relPos, 1.0);
  out.relPosAndHDist = vec4<f32>(relPos, hDist);
  out.nrmAndDisplayH = vec4<f32>(nrm, displayH);
  out.albedoAndAO = albedoAO;
  out.roughRawHAndWrapXZ = vec4<f32>(geom.w, rawH, wrapXZ.x, wrapXZ.y);
  return out;
}

@fragment
fn fs_far(in: FarVSOut) -> @location(0) vec4<f32> {
  let relPos = in.relPosAndHDist.xyz;
  let hDist = length(relPos.xz - u.cameraLocal.xz);
  let voxelEdge = u.fogParams.y;

  // Protect close-range caves/arches/overhangs unconditionally (expanding discard radius inside caves)
  let innerCut = mix(95.0, max(95.0, voxelEdge - 24.0), u.skyZenith.w);
  if (hDist < innerCut) {
    discard;
  }

  // Discard tucked 2.5D far-terrain wherever loaded, 100%-opaque 3D voxel chunks already cover the column,
  // preventing smooth 2.5D heightfield "filling" inside mid-range arches, caves, tunnels & overhangs while
  // keeping a 100% solid backstop behind unloaded/spawning chunks and across the outer Bayer handoff ring.
  let handoffStart = voxelEdge - 36.0;
  if (hDist < handoffStart) {
    let fx = relPos.x * (1.0 / CHUNK_WORLD_SIZE) + 15.5;
    let fz = relPos.z * (1.0 / CHUNK_WORLD_SIZE) + 15.5;
    let ix = i32(floor(fx));
    let iz = i32(floor(fz));
    let tx = fx - f32(ix);
    let tz = fz - f32(iz);
    let c00 = readVoxelCovCell(ix,     iz    );
    let c10 = readVoxelCovCell(ix + 1, iz    );
    let c01 = readVoxelCovCell(ix,     iz + 1);
    let c11 = readVoxelCovCell(ix + 1, iz + 1);
    let cov = mix(mix(c00, c10, tx), mix(c01, c11, tx), tz);
    let covClear = smoothstep(0.70, 0.98, cov);
    let distClear = 1.0 - smoothstep(handoffStart - 24.0, handoffStart, hDist);
    let farDiscardAmt = covClear * distClear;
    if (farDiscardAmt >= 0.999) {
      discard;
    } else if (farDiscardAmt > 0.001) {
      if (1.0 - farDiscardAmt <= bayer4x4Far(vec2<u32>(in.clipPos.xy))) {
        discard;
      }
    }
  }

  let toCam = u.cameraLocal.xyz - relPos;
  let dist = length(toCam);
  let viewDir = -toCam / max(dist, 0.001);

  let displayH = in.nrmAndDisplayH.w;
  let rawH = in.roughRawHAndWrapXZ.y;
  let wrapXZ = in.roughRawHAndWrapXZ.zw;
  let t = u.cameraLocal.w;

  // Flat ocean mask strictly at sea level (prevents water painting onto coastal hill slopes)
  let waterMask = 1.0 - smoothstep(SEA_LEVEL + 0.08, SEA_LEVEL + 0.90, displayH);

  var landCol = vec3<f32>(0.0);
  if (waterMask < 0.995) {
    let nrm = normalize(in.nrmAndDisplayH.xyz);
    let ao = in.albedoAndAO.w;
    let rough = in.roughRawHAndWrapXZ.x;

    // 2-octave mid-range rocky micro-contrast (faded smoothly past 2.4 km to prevent aliasing)
    var albedo = in.albedoAndAO.rgb;
    let detailFade = 1.0 - smoothstep(450.0, 2400.0, dist);
    if (detailFade > 0.01) {
      let n1 = noise2D(wrapXZ.x * 0.028, wrapXZ.y * 0.028, 9137u);
      let n2 = noise2D(wrapXZ.x * 0.085, wrapXZ.y * 0.085, 4219u) * (1.0 - smoothstep(350.0, 1200.0, dist));
      albedo = albedo * (1.0 + (n1 * 0.16 + n2 * 0.10) * detailFade);
    }

    // Dominant directional light with gentle grazing self-shadowing proxy (matches shadowed voxel luminance)
    let sunDir = u.sunDir.xyz;
    let ndl = max(0.0, dot(nrm, sunDir));
    let macroShadow = mix(0.84, 0.72, smoothstep(450.0, 2600.0, dist)) * (0.65 + 0.35 * smoothstep(0.02, 0.36, ndl));
    var directLight = u.sunTint.rgb * (ndl * 2.15 * macroShadow);

    let halfVec = safeNormalize(sunDir - viewDir);
    let specPow = mix(64.0, 14.0, rough);
    let specAmt = pow(max(1e-5, dot(nrm, halfVec)), specPow) * (1.0 - rough * 0.84) * 0.42 * macroShadow;
    var specLight = u.sunTint.rgb * specAmt;

    // Secondary celestial directional fills
    if (MAX_SUNS > 0u) {
      let sunCount = min(cel.counts.x, MAX_SUNS);
      for (var si: u32 = 0u; si < sunCount; si = si + 1u) {
        if (cel.counts.w == 0u && si == cel.counts.z) { continue; }
        let sDir = cel.suns[si].dirAndRadius.xyz;
        let sVis = smoothstep(-0.025, 0.085, sDir.y) * cel.suns[si].colorAndPower.w;
        if (sVis > 0.005) {
          directLight = directLight + cel.suns[si].colorAndPower.rgb * (max(0.0, dot(nrm, sDir)) * 1.70 * sVis);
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
          directLight = directLight + mCol * (max(0.0, dot(nrm, mDir)) * 1.65);
        }
      }
    }

    // Ambient sheet-lightning sky flash
    let flash = u.effectWindAndFlash.w;
    if (flash > 0.01) {
      let flashNdl = max(0.15, nrm.y * 0.7 + 0.3);
      directLight = directLight + vec3<f32>(0.68, 0.78, 1.35) * (flash * flashNdl * 0.90);
    }

    let hemiT = nrm.y * 0.5 + 0.5;
    let skyAmbient = mix(u.ambientGround.rgb, u.ambientSky.rgb, hemiT);
    let ambientLight = skyAmbient * (0.68 * ao * 0.72);

    let fresnel = pow(max(1e-5, 1.0 - max(0.0, dot(nrm, -viewDir))), 3.4);
    let rimLight = u.skyHorizon.rgb * (fresnel * 0.16 * ao);

    landCol = albedo * (directLight + ambientLight) + specLight + rimLight;
  }

  // Distant Ocean surface shading (matches water.wgsl.js Fresnel sky reflection & sun/moon glitter)
  var oceanCol = vec3<f32>(0.0);
  if (waterMask > 0.005) {
    let waveFade = 1.0 - smoothstep(450.0, 2600.0, dist);
    let w1 = cos(dot(wrapXZ, vec2<f32>(0.145, 0.086)) + t * 1.15) * (0.036 * waveFade);
    let w2 = cos(dot(wrapXZ, vec2<f32>(-0.090, 0.196)) + t * 1.48) * (0.026 * waveFade);
    let wNrm = normalize(vec3<f32>(-(w1 * 0.86 - w2 * 0.42), 1.0, -(w1 * 0.51 + w2 * 0.91)));
    let ndv = max(0.001, dot(wNrm, -viewDir));

    let daylight = cel.env.x;
    let seaDepth = max(0.5, SEA_LEVEL - rawH);
    let skyIllum = max(vec3<f32>(0.06, 0.09, 0.14), u.ambientSky.rgb * 1.15 + u.sunTint.rgb * (0.45 * daylight));
    let shallowTint = vec3<f32>(0.035, 0.28, 0.34) * skyIllum;
    let deepAbyss = vec3<f32>(0.008, 0.042, 0.110) * (skyIllum + vec3<f32>(0.05, 0.10, 0.18));
    let bodyCol = mix(shallowTint, deepAbyss, smoothstep(1.2, 13.5, seaDepth));

    let fresnel = clamp(0.025 + 0.975 * pow(max(1e-5, 1.0 - ndv), 4.6), 0.025, 0.96);
    let reflectDir = reflect(viewDir, wNrm);
    let clampedRefl = normalize(vec3<f32>(reflectDir.x, max(0.015, reflectDir.y), reflectDir.z));
    var skyRefl = evalSkyBackdrop(clampedRefl, u, cel);
    skyRefl = skyRefl + u.skyHorizon.rgb * (0.08 * (1.0 - ndv));

    oceanCol = mix(bodyCol, skyRefl, fresnel * 0.88);

    if (u.sunDir.w > 0.005) {
      let sunDir = normalize(u.sunDir.xyz);
      let hVec = safeNormalize(sunDir - viewDir);
      let ndh = max(1e-5, dot(wNrm, hVec));
      let glint = pow(ndh, 240.0) * 2.2 + pow(ndh, 64.0) * 0.18;
      oceanCol = oceanCol + u.sunTint.rgb * (glint * smoothstep(-0.02, 0.08, sunDir.y));
    }
  }

  var color = mix(landCol, oceanCol, waterMask);
  color = applyAerialFog(color, dist, viewDir, displayH, u, cel);
  return vec4<f32>(color, 1.0);
}
`;
