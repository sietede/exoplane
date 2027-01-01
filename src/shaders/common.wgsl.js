// Shared WGSL structs, integer lattice hashes, 2D/3D noise, Rendezvous Power-Voronoi,
// grounded 3D SDF density, and atmospheric fog helpers.
// Exact mathematical mirror of src/seed.js, src/biomes/index.js, and src/world/density.js.

import {
  MAX_SUNS,
  MAX_MOONS,
  SEA_LEVEL,
  BIOME_CELL_SIZE_MIN,
  BIOME_CELL_SIZE_MAX,
  EFFECT_CELL_SIZE_MIN,
  EFFECT_CELL_SIZE_MAX,
  EFFECT_CELL_OCCUPANCY,
  STATIC_EFFECT_OCCUPANCY,
  MOVING_EFFECT_OCCUPANCY,
  MOVING_DRIFT_SPEED_MIN,
  MOVING_DRIFT_SPEED_MAX,
  FAR_PLANET_RADIUS,
  MAX_VISIBLE_PER_MESH,
  FAR_SCATTER_TILE_SIZE,
  FAR_SCATTER_GRID,
  MAX_FAR_INSTANCES_PER_TILE,
} from '../config.js';

const WGSL_SUN_SLOTS = Math.max(1, MAX_SUNS);
const WGSL_MOON_SLOTS = Math.max(1, MAX_MOONS);

export const COMMON_WGSL = /* wgsl */ `
const CHUNK_VOXELS: u32 = 32u;
const DENSITY_GRID: u32 = 36u;
const CELL_GRID: u32 = 33u;
const VOXEL_SIZE: f32 = 1.5;
const CHUNK_WORLD_SIZE: f32 = 48.0;
const SEA_LEVEL: f32 = ${SEA_LEVEL.toFixed(1)};
const FAR_PLANET_RADIUS: f32 = ${FAR_PLANET_RADIUS.toFixed(1)};
const BIOME_CELL_SIZE_MIN: f32 = ${BIOME_CELL_SIZE_MIN.toFixed(1)};
const BIOME_CELL_SIZE_MAX: f32 = ${BIOME_CELL_SIZE_MAX.toFixed(1)};
const EFFECT_CELL_SIZE_MIN: f32 = ${EFFECT_CELL_SIZE_MIN.toFixed(1)};
const EFFECT_CELL_SIZE_MAX: f32 = ${EFFECT_CELL_SIZE_MAX.toFixed(1)};
const EFFECT_CELL_OCCUPANCY: f32 = ${EFFECT_CELL_OCCUPANCY.toFixed(4)};
const STATIC_EFFECT_OCCUPANCY: f32 = ${STATIC_EFFECT_OCCUPANCY.toFixed(4)};
const MOVING_EFFECT_OCCUPANCY: f32 = ${MOVING_EFFECT_OCCUPANCY.toFixed(4)};
const MOVING_DRIFT_SPEED_MIN: f32 = ${MOVING_DRIFT_SPEED_MIN.toFixed(3)};
const MOVING_DRIFT_SPEED_MAX: f32 = ${MOVING_DRIFT_SPEED_MAX.toFixed(3)};
const MAX_VERTS_PER_SLOT: u32 = 9216u;
const MAX_INDICES_PER_SLOT: u32 = 49152u;
const MAX_INSTANCES_PER_SLOT: u32 = 512u;
const MAX_VISIBLE_PER_MESH: u32 = ${MAX_VISIBLE_PER_MESH}u;
const FAR_SCATTER_TILE_SIZE: f32 = ${FAR_SCATTER_TILE_SIZE.toFixed(1)};
const FAR_SCATTER_GRID: u32 = ${FAR_SCATTER_GRID}u;
const MAX_FAR_INSTANCES_PER_TILE: u32 = ${MAX_FAR_INSTANCES_PER_TILE}u;
const MAX_SUNS: u32 = ${MAX_SUNS}u;
const MAX_MOONS: u32 = ${MAX_MOONS}u;

struct SunGpuData {
  dirAndRadius: vec4<f32>,      // xyz = unit dir TO sun, w = angular radius (rad)
  colorAndPower: vec4<f32>,     // rgb = linear star tint, w = star luminance
};

struct MoonGpuData {
  dirAndRadius: vec4<f32>,      // xyz = unit dir TO object, w = angular radius (rad)
  ringNormalAndOpt: vec4<f32>,  // xyz = unit axis/plane normal, w = ring opacity (type 0) or secondary intensity
  colorAAndBand: vec4<f32>,     // rgb = primary albedo/core color, w = featureFreq (bands/arms/cracks/tailLen)
  colorBAndStyle: vec4<f32>,    // rgb = secondary albedo/land/arm color, w = bodyType (0..7)
  ringColorAndSeed: vec4<f32>,  // rgb = accent color (ring/lava/atm/rift/vortex/ion/knots), w = procedural seed offset
  lightAndPhase: vec4<f32>,     // rgb = effective moonlight RGB, w = altVis * phase (0 for deep-sky objects)
  auxParams: vec4<f32>,         // x = styleA, y = styleB, z = styleC, w = visibility/glow aux param
};

struct CelestialUniforms {
  counts: vec4<u32>,            // x = sunCount, y = moonCount, z = primaryIdx, w = primaryIsMoon (0=sun,1=moon,2=none)
  env: vec4<f32>,               // x = daylight (0..1), y = twilight (0..1), z = nightVis (0..1), w = shadowEnabled (0/1)
  celInvRow0: vec4<f32>,        // xyz = row 0 of world->celestial 3x3 rotation matrix
  celInvRow1: vec4<f32>,        // xyz = row 1 of world->celestial 3x3 rotation matrix
  celInvRow2: vec4<f32>,        // xyz = row 2 of world->celestial 3x3 rotation matrix
  suns: array<SunGpuData, ${WGSL_SUN_SLOTS}>,
  moons: array<MoonGpuData, ${WGSL_MOON_SLOTS}>,
};

struct GlobalUniforms {
  viewProj: mat4x4<f32>,
  invViewProj: mat4x4<f32>,
  shadowViewProj: mat4x4<f32>,
  cameraLocal: vec4<f32>,        // xyz = pos relative to originChunk, w = time
  originChunk: vec4<i32>,        // xyz = integer render origin chunk, w = effectCount
  sunDir: vec4<f32>,             // xyz = normalized dir TO dominant light, w = lightIntensity
  fogParams: vec4<f32>,          // x = fogStart, y = voxelHandOffEnd, z = fogDensity, w = shadowMaxDist
  screenParams: vec4<f32>,       // x = width, y = height, z = near, w = far
  worldParams: vec4<u32>,        // x = worldSeed, y = biomeCount, z = ruleCount, w = volumetricsSteps
  skyZenith: vec4<f32>,          // rgb, w = caveEnclosure (0..1)
  skyHorizon: vec4<f32>,         // rgb, w = farHorizonEndMeters
  fogColor: vec4<f32>,           // rgb, w = shadowEnabled (0/1)
  sunTint: vec4<f32>,            // rgb (effective primary light RGB), w = bloomStrength
  ambientSky: vec4<f32>,         // rgb, w = exposure
  ambientGround: vec4<f32>,      // rgb, w = scatterDensityScale
  effectWindAndFlash: vec4<f32>, // xy = world wind/drift dir, z = stormIntensity, w = lightningFlash
  effectSkyAndPost: vec4<f32>,   // x = cloudCoverBoost, y = gravAurora, z = ashHaze, w = dustHaze
  effectTint: vec4<f32>,         // rgb = atmospheric post tint, w = vignetteStrength
  effectElectric: vec4<f32>,     // xyz = active strike relPos, w = lightningRate (0..1)
  farInstanceParams: vec4<f32>,  // x = instanceEnd (m), y = fwdDir.x, z = fwdDir.z, w = unused
};

const MAX_DISTANT_EFFECTS: u32 = 24u;

struct DistantEffectSlot {
  posRadType: vec4<f32>, // x = relX (m from cam), y = relZ (m from cam), z = radius (m), w = effectIndex (0..5)
  state: vec4<f32>,      // x = dirX, y = dirZ, z = localCellW (0..1 at player), w = pulse/flash (0..1)
  visual: vec4<f32>,     // x = topHeight (m), y = coreFrac, z = aspectRatio, w = seedPhase
};

struct DistantEffectsUniforms {
  header: vec4<f32>, // x = count (0..24), y = daylight (0..1), z = nightVis (0..1), w = dynamicFarFadeEnd (m)
  items: array<DistantEffectSlot, 24>,
};

struct BiomeGpuData {
  meta0: vec4<u32>,         // x = idHash, y = propRuleStart, z = propRuleCount, w = unused
  meta1: vec4<f32>,         // x = rarity, y = baseHeight, z = hillAmp, w = hillFreq
  sculpt0: vec4<f32>,       // x = ridgeWeight, y = terraceStrength, z = spireStrength, w = overhangStrength
  sculpt1: vec4<f32>,       // x = archStrength, y = caveDensity, z = warpAmp, w = strataScale
  rockPrimary: vec4<f32>,   // rgb, w = roughness
  rockSecondary: vec4<f32>, // rgb, w = emissiveStrength
  creviceColor: vec4<f32>,  // rgb, w = fogDensity
  topCoverColor: vec4<f32>, // rgb
  emissiveColor: vec4<f32>, // rgb
  skyZenith: vec4<f32>,     // rgb
  skyHorizon: vec4<f32>,    // rgb
  fogColor: vec4<f32>,      // rgb
  niche0: vec4<u32>,        // x = ground, y = ceil, z = sub, w = air (packed start:16 | count:8 | quota:8)
  niche1: vec4<u32>,        // x = water, y = mote, z = 0, w = 0
};

struct EffectGpuData {
  meta0: vec4<u32>,         // x = idHash, y = propRuleStart, z = propCount:16 | isDyn:1<<16 | gravLift:8<<24, w = ambStart | (ambCount << 16)
  spatial: vec4<f32>,       // x = rarity, y = scaleMin, z = scaleMax, w = aspectRatio
  shape: vec4<f32>,         // x = coreFrac, y = floraSuppress, z = surfaceMode, w = surfaceStrength
  surfaceColorA: vec4<f32>, // rgb, w = targetRoughness (neg = keep biome)
  surfaceColorB: vec4<f32>, // rgb, w = oozeSpeed
  emissive: vec4<f32>,      // rgb, w = emissiveStrength
};

struct ScatterRuleGpu {
  ruleMeta: vec4<u32>,      // x = meshId, y = placementMode (0=ground,1=ceil,2=air), z = animMode, w = flags
  params: vec4<f32>,        // x = density, y = scaleMin, z = scaleMax, w = glow
  colorA: vec4<f32>,        // rgb, w = speed
  colorB: vec4<f32>,        // rgb, w = orbitRadius
};

struct TerrainVertex {
  posAndAO: vec4<f32>,      // xyz = chunk-local pos (m), w = voxelAO
  packedData: vec4<u32>,    // x = octNormal, y = b0|(b1<<8)|(b2<<16)|(b3<<24), z = w0|(w1<<8)|(w2<<16)|(cave<<24), w = packedEffects
};

struct ColumnCacheEntry {
  biomePack: vec4<u32>,     // x = packedBiomeIds, y = packedBiomeWeights (low 24b), z = packedEffects, w = 0u
  tp0: vec4<f32>,           // baseHeight, hillAmp, hillFreq, ridgeWeight
  tp1: vec4<f32>,           // terraceStrength, spireStrength, overhangStrength, archStrength
  tp2: vec4<f32>,           // caveDensity, warpAmp, rawMacroH, 0.0
  archData: vec4<f32>,      // horizDist, yCenter, rH, rV
  caveData: vec4<f32>,      // horizDist, yCenter, rH, rV
};

struct InstanceGpuData {
  posScale: vec4<f32>,      // xyz = local or camera-relative pos, w = scale
  rotAndMeta: vec4<f32>,    // x = yaw, y = pitch, z = phase/speed, w = bitcast<f32>(meshId | anim<<8 | orbitR<<16 | flags<<24)
  colorGlow: vec4<f32>,     // rgb = linear tint, w = glow
};

// ---------------- Deterministic Integer Hashing (exact mirror of src/seed.js) ----------------

fn pcg32(v: u32) -> u32 {
  let state: u32 = v * 747796405u + 2891336453u;
  let shift: u32 = (state >> 28u) + 4u;
  let word: u32 = ((state >> shift) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

fn hash2i(x: i32, z: i32, seed: u32) -> u32 {
  var h: u32 = seed ^ (bitcast<u32>(x) * 374761393u);
  h = pcg32(h);
  h = h ^ (bitcast<u32>(z) * 668265263u);
  return pcg32(h);
}

fn hash3i(x: i32, y: i32, z: i32, seed: u32) -> u32 {
  var h: u32 = seed ^ (bitcast<u32>(x) * 374761393u);
  h = pcg32(h);
  h = h ^ (bitcast<u32>(y) * 668265263u);
  h = pcg32(h);
  h = h ^ (bitcast<u32>(z) * 2147483647u);
  return pcg32(h);
}

fn hashToFloat01(u: u32) -> f32 {
  return f32(u >> 8u) * (1.0 / 16777216.0);
}

fn hashToSigned(u: u32) -> f32 {
  return hashToFloat01(u) * 2.0 - 1.0;
}

fn fadeCurve(t: f32) -> f32 {
  return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
}

fn fadeDeriv(t: f32) -> f32 {
  return 30.0 * t * t * (t * (t - 2.0) + 1.0);
}

fn noise2D(x: f32, z: f32, seed: u32) -> f32 {
  let fx0 = floor(x);
  let fz0 = floor(z);
  let ix = i32(fx0);
  let iz = i32(fz0);
  let ux = fadeCurve(x - fx0);
  let uz = fadeCurve(z - fz0);

  let hx0 = pcg32(seed ^ (bitcast<u32>(ix) * 374761393u));
  let hx1 = pcg32(seed ^ (bitcast<u32>(ix + 1) * 374761393u));
  let z0 = bitcast<u32>(iz) * 668265263u;
  let z1 = bitcast<u32>(iz + 1) * 668265263u;

  let a = hashToSigned(pcg32(hx0 ^ z0));
  let b = hashToSigned(pcg32(hx1 ^ z0));
  let c = hashToSigned(pcg32(hx0 ^ z1));
  let d = hashToSigned(pcg32(hx1 ^ z1));
  return mix(mix(a, b, ux), mix(c, d, ux), uz);
}

// Analytical 2D value noise + exact spatial gradient (x=val, y=dn/dx, z=dn/dz) from a single 4-corner lookup
fn noise2DGrad(x: f32, z: f32, seed: u32) -> vec3<f32> {
  let fx0 = floor(x);
  let fz0 = floor(z);
  let ix = i32(fx0);
  let iz = i32(fz0);
  let tx = x - fx0;
  let tz = z - fz0;
  let ux = fadeCurve(tx);
  let uz = fadeCurve(tz);
  let dux = fadeDeriv(tx);
  let duz = fadeDeriv(tz);

  let hx0 = pcg32(seed ^ (bitcast<u32>(ix) * 374761393u));
  let hx1 = pcg32(seed ^ (bitcast<u32>(ix + 1) * 374761393u));
  let z0 = bitcast<u32>(iz) * 668265263u;
  let z1 = bitcast<u32>(iz + 1) * 668265263u;

  let a = hashToSigned(pcg32(hx0 ^ z0));
  let b = hashToSigned(pcg32(hx1 ^ z0));
  let c = hashToSigned(pcg32(hx0 ^ z1));
  let d = hashToSigned(pcg32(hx1 ^ z1));

  let k0 = a;
  let k1 = b - a;
  let k2 = c - a;
  let k3 = a - b - c + d;

  let val = k0 + k1 * ux + k2 * uz + k3 * ux * uz;
  let dx = dux * (k1 + k3 * uz);
  let dz = duz * (k2 + k3 * ux);
  return vec3<f32>(val, dx, dz);
}

fn noise3D(x: f32, y: f32, z: f32, seed: u32) -> f32 {
  let fx0 = floor(x);
  let fy0 = floor(y);
  let fz0 = floor(z);
  let ix = i32(fx0);
  let iy = i32(fy0);
  let iz = i32(fz0);
  let ux = fadeCurve(x - fx0);
  let uy = fadeCurve(y - fy0);
  let uz = fadeCurve(z - fz0);

  let hx0 = pcg32(seed ^ (bitcast<u32>(ix) * 374761393u));
  let hx1 = pcg32(seed ^ (bitcast<u32>(ix + 1) * 374761393u));
  let y0 = bitcast<u32>(iy) * 668265263u;
  let y1 = bitcast<u32>(iy + 1) * 668265263u;
  let h00 = pcg32(hx0 ^ y0);
  let h10 = pcg32(hx1 ^ y0);
  let h01 = pcg32(hx0 ^ y1);
  let h11 = pcg32(hx1 ^ y1);
  let z0 = bitcast<u32>(iz) * 2147483647u;
  let z1 = bitcast<u32>(iz + 1) * 2147483647u;

  let n000 = hashToSigned(pcg32(h00 ^ z0));
  let n100 = hashToSigned(pcg32(h10 ^ z0));
  let n010 = hashToSigned(pcg32(h01 ^ z0));
  let n110 = hashToSigned(pcg32(h11 ^ z0));
  let n001 = hashToSigned(pcg32(h00 ^ z1));
  let n101 = hashToSigned(pcg32(h10 ^ z1));
  let n011 = hashToSigned(pcg32(h01 ^ z1));
  let n111 = hashToSigned(pcg32(h11 ^ z1));

  let nx00 = mix(n000, n100, ux);
  let nx10 = mix(n010, n110, ux);
  let nx01 = mix(n001, n101, ux);
  let nx11 = mix(n011, n111, ux);
  return mix(mix(nx00, nx10, uy), mix(nx01, nx11, uy), uz);
}

// Analytical 3D value noise + exact spatial gradient (x=val, y=dn/dx, z=dn/dy, w=dn/dz) from a single 8-corner lookup
fn noise3DGrad(x: f32, y: f32, z: f32, seed: u32) -> vec4<f32> {
  let fx0 = floor(x);
  let fy0 = floor(y);
  let fz0 = floor(z);
  let ix = i32(fx0);
  let iy = i32(fy0);
  let iz = i32(fz0);
  let tx = x - fx0;
  let ty = y - fy0;
  let tz = z - fz0;
  let ux = fadeCurve(tx);
  let uy = fadeCurve(ty);
  let uz = fadeCurve(tz);
  let dux = fadeDeriv(tx);
  let duy = fadeDeriv(ty);
  let duz = fadeDeriv(tz);

  let hx0 = pcg32(seed ^ (bitcast<u32>(ix) * 374761393u));
  let hx1 = pcg32(seed ^ (bitcast<u32>(ix + 1) * 374761393u));
  let y0 = bitcast<u32>(iy) * 668265263u;
  let y1 = bitcast<u32>(iy + 1) * 668265263u;
  let h00 = pcg32(hx0 ^ y0);
  let h10 = pcg32(hx1 ^ y0);
  let h01 = pcg32(hx0 ^ y1);
  let h11 = pcg32(hx1 ^ y1);
  let z0 = bitcast<u32>(iz) * 2147483647u;
  let z1 = bitcast<u32>(iz + 1) * 2147483647u;

  let n000 = hashToSigned(pcg32(h00 ^ z0));
  let n100 = hashToSigned(pcg32(h10 ^ z0));
  let n010 = hashToSigned(pcg32(h01 ^ z0));
  let n110 = hashToSigned(pcg32(h11 ^ z0));
  let n001 = hashToSigned(pcg32(h00 ^ z1));
  let n101 = hashToSigned(pcg32(h10 ^ z1));
  let n011 = hashToSigned(pcg32(h01 ^ z1));
  let n111 = hashToSigned(pcg32(h11 ^ z1));

  let k0 = n000;
  let k1 = n100 - n000;
  let k2 = n010 - n000;
  let k3 = n001 - n000;
  let k4 = n000 - n100 - n010 + n110;
  let k5 = n000 - n010 - n001 + n011;
  let k6 = n000 - n100 - n001 + n101;
  let k7 = -n000 + n100 + n010 - n110 + n001 - n101 - n011 + n111;

  let val = k0 + k1 * ux + k2 * uy + k3 * uz + k4 * ux * uy + k5 * uy * uz + k6 * uz * ux + k7 * ux * uy * uz;
  let dx = dux * (k1 + k4 * uy + k6 * uz + k7 * uy * uz);
  let dy = duy * (k2 + k5 * uz + k4 * ux + k7 * uz * ux);
  let dz = duz * (k3 + k6 * ux + k5 * uy + k7 * ux * uy);
  return vec4<f32>(val, dx, dy, dz);
}

fn fbm2D(x: f32, z: f32, seed: u32, octaves: i32) -> f32 {
  var sum: f32 = 0.0;
  var amp: f32 = 0.5;
  var freq: f32 = 1.0;
  var norm: f32 = 0.0;
  for (var i: i32 = 0; i < octaves; i = i + 1) {
    sum = sum + amp * noise2D(x * freq, z * freq, seed + u32(i) * 1013u);
    norm = norm + amp;
    freq = freq * 2.03;
    amp = amp * 0.5;
  }
  return sum / norm;
}

fn ridged2D(x: f32, z: f32, seed: u32, octaves: i32) -> f32 {
  var sum: f32 = 0.0;
  var amp: f32 = 0.5;
  var freq: f32 = 1.0;
  var norm: f32 = 0.0;
  for (var i: i32 = 0; i < octaves; i = i + 1) {
    let raw = noise2D(x * freq, z * freq, seed + u32(i) * 1571u);
    let n = clamp((1.0 - sqrt(raw * raw + 0.036)) / 0.81, 0.0, 1.0);
    sum = sum + amp * n * n;
    norm = norm + amp;
    freq = freq * 2.07;
    amp = amp * 0.5;
  }
  return sum / norm;
}

fn fbm3D(x: f32, y: f32, z: f32, seed: u32, octaves: i32) -> f32 {
  var sum: f32 = 0.0;
  var amp: f32 = 0.5;
  var freq: f32 = 1.0;
  var norm: f32 = 0.0;
  for (var i: i32 = 0; i < octaves; i = i + 1) {
    sum = sum + amp * noise3D(x * freq, y * freq, z * freq, seed + u32(i) * 2027u);
    norm = norm + amp;
    freq = freq * 2.02;
    amp = amp * 0.5;
  }
  return sum / norm;
}

struct BiomeBlend {
  b0: u32,
  b1: u32,
  b2: u32,
  b3: u32,
  w0: f32,
  w1: f32,
  w2: f32,
  w3: f32,
};

struct BlendedTerrain {
  baseHeight: f32,
  hillAmp: f32,
  hillFreq: f32,
  ridgeWeight: f32,
  terraceStrength: f32,
  spireStrength: f32,
  overhangStrength: f32,
  archStrength: f32,
  caveDensity: f32,
  warpAmp: f32,
};

// High-precision 32-bit octahedral unit normal packing (< 0.0001 rad error)
fn packNormalOct(n: vec3<f32>) -> u32 {
  let invL1 = 1.0 / max(abs(n.x) + abs(n.y) + abs(n.z), 1e-6);
  var p = n.xy * invL1;
  if (n.z < 0.0) {
    let sx = select(-1.0, 1.0, p.x >= 0.0);
    let sy = select(-1.0, 1.0, p.y >= 0.0);
    p = vec2<f32>((1.0 - abs(p.y)) * sx, (1.0 - abs(p.x)) * sy);
  }
  return pack2x16snorm(clamp(p, vec2<f32>(-1.0), vec2<f32>(1.0)));
}

fn unpackNormalOct(packed: u32) -> vec3<f32> {
  let f = unpack2x16snorm(packed);
  var n = vec3<f32>(f.x, f.y, 1.0 - abs(f.x) - abs(f.y));
  let t = max(-n.z, 0.0);
  n.x = n.x + select(t, -t, n.x >= 0.0);
  n.y = n.y + select(t, -t, n.y >= 0.0);
  return normalize(n);
}

// Guarded vector normalization that never emits NaN when inputs cancel (e.g. sunDir - viewDir == 0)
fn safeNormalize(v: vec3<f32>) -> vec3<f32> {
  let lenSq = dot(v, v);
  if (lenSq > 1e-10) {
    return v * inverseSqrt(lenSq);
  }
  return vec3<f32>(0.0, 1.0, 0.0);
}

fn packBiomeIds(bl: BiomeBlend) -> u32 {
  return (bl.b0 & 0xFFu) | ((bl.b1 & 0xFFu) << 8u) | ((bl.b2 & 0xFFu) << 16u) | ((bl.b3 & 0xFFu) << 24u);
}

fn packBiomeWeights(bl: BiomeBlend) -> u32 {
  let w0u = u32(clamp(bl.w0, 0.0, 1.0) * 255.0 + 0.5);
  let w1u = u32(clamp(bl.w1, 0.0, 1.0) * 255.0 + 0.5);
  let w2u = u32(clamp(bl.w2, 0.0, 1.0) * 255.0 + 0.5);
  return (w0u & 0xFFu) | ((w1u & 0xFFu) << 8u) | ((w2u & 0xFFu) << 16u);
}

fn packBiomeInfo(b0: u32, b1: u32, w0: f32, caveFactor: f32) -> u32 {
  let w0u = u32(clamp(w0, 0.0, 1.0) * 255.0 + 0.5);
  let cfu = u32(clamp(caveFactor, 0.0, 1.0) * 255.0 + 0.5);
  return (b0 & 0xFFu) | ((b1 & 0xFFu) << 8u) | ((w0u & 0xFFu) << 16u) | ((cfu & 0xFFu) << 24u);
}

// ---------------- Atmospheric Sky-Matched Fog Helpers ----------------

fn evalSkyBackdrop(dir: vec3<f32>, u: GlobalUniforms, cel: CelestialUniforms) -> vec3<f32> {
  // C-infinity smooth elevation knee across dir.y = 0 so the sky transitions seamlessly into
  // luminous atmospheric mist with zero sharp sea-horizon line or flat dark water-like plane.
  let softH = 0.5 * (dir.y + sqrt(dir.y * dir.y + 0.0064));
  let hPos = clamp(softH, 0.0, 1.0);
  let horizonCurve = pow(max(1e-5, 1.0 - hPos), 3.0);
  var baseSky = mix(u.skyZenith.rgb, u.skyHorizon.rgb, horizonCurve);
  if (dir.y < 0.0) {
    let deepMist = smoothstep(0.10, 0.78, -dir.y);
    let lowerMist = mix(u.skyHorizon.rgb, u.fogColor.rgb, 0.25);
    baseSky = mix(baseSky, lowerMist, deepMist * 0.42);
  }
  let dustEnv = u.effectSkyAndPost.w * (1.0 - u.skyZenith.w * 0.85);
  let twilight = cel.env.y;
  if (MAX_SUNS > 0u) {
    let sunCount = min(cel.counts.x, MAX_SUNS);
    for (var si: u32 = 0u; si < sunCount; si = si + 1u) {
      let sDir = normalize(cel.suns[si].dirAndRadius.xyz);
      let sRawCol = cel.suns[si].colorAndPower.rgb;
      let sPower = cel.suns[si].colorAndPower.w;
      let lowSun = 1.0 - smoothstep(0.02, 0.34, sDir.y);
      let sCol = mix(sRawCol, vec3<f32>(1.0, 0.54, 0.28), lowSun * 0.58);
      let skyVis = smoothstep(-0.08, 0.04, sDir.y) * sPower;
      let twilightVis = smoothstep(-0.16, 0.06, sDir.y) * sPower;
      let sDot = max(1e-5, dot(dir, sDir));
      let mieWide = pow(sDot, 5.5) * (0.22 + twilight * 0.26 + dustEnv * 0.16) * twilightVis;
      let mieTight = pow(sDot, 52.0) * 0.70 * skyVis * (1.0 - dustEnv * 0.86);
      baseSky = baseSky + sCol * (mieWide + mieTight);
    }
  }
  if (dustEnv > 0.01) {
    let dustBand = (1.0 - smoothstep(-0.04, 0.62, dir.y)) * dustEnv * 0.78;
    let dustBackdrop = mix(u.fogColor.rgb, u.skyHorizon.rgb, 0.34);
    baseSky = mix(baseSky, dustBackdrop, dustBand);
  }
  return baseSky;
}

// Local voxel-edge dissolve curve (used for fading fine near-bubble emissives/props at the 3D handoff)
fn evalHorizonDissolve(dist: f32, fogStart: f32, fogEnd: f32) -> f32 {
  let dissolveStart = mix(fogStart, fogEnd, 0.72);
  return smoothstep(dissolveStart, max(dissolveStart + 1.0, fogEnd), dist);
}

// Multi-kilometer planetary horizon dissolve curve: keeps distant ranges crisp & layered for kilometers,
// melting seamlessly into exact evalSkyBackdrop() across the outer continental horizon rim.
fn evalFarHorizonDissolve(dist: f32, farHorizonEnd: f32) -> f32 {
  let fEnd = max(farHorizonEnd, 600.0);
  let fStart = fEnd * 0.44;
  return smoothstep(fStart, fEnd, dist);
}

// Gentle planetary curvature drop starting smoothly beyond the near voxel bubble
fn evalPlanetDrop(horizDist: f32, voxelEdge: f32) -> f32 {
  let d = max(0.0, horizDist - voxelEdge * 0.85);
  return (d * d) / (2.0 * FAR_PLANET_RADIUS);
}

fn applyAerialFog(
  color: vec3<f32>,
  dist: f32,
  viewDir: vec3<f32>,
  worldY: f32,
  u: GlobalUniforms,
  cel: CelestialUniforms
) -> vec3<f32> {
  let fogStart = u.fogParams.x;
  let fogDensity = u.fogParams.z;
  let farHorizonEnd = max(u.skyHorizon.w, u.fogParams.y * 2.0);
  let openAir = 1.0 - u.skyZenith.w * 0.85;
  let dustEnv = u.effectSkyAndPost.w * openAir;

  // Height-modulated exponential aerial perspective across the full multi-kilometer vista:
  // deep valleys gather soft mist while tall sunlit ridges stay sculptural across kilometers.
  let heightFactor = exp(-max(0.0, worldY - 8.0) * 0.0056);
  let effDist = max(0.0, dist - fogStart * 0.25);
  let aerialRate = fogDensity * 0.56 * (0.48 + 0.62 * heightFactor);
  let expFog = 1.0 - exp(-effDist * aerialRate);
  let aerialHaze = min(expFog * mix(0.95, 0.99, dustEnv), mix(0.92, 0.99, dustEnv));
  let farDissolve = evalFarHorizonDissolve(dist, farHorizonEnd);

  // Turbulent sandstorm optical extinction: genuinely limits visibility inside Dust Maelstroms
  var dustExt: f32 = 0.0;
  var dustBillow: f32 = 0.5;
  if (dustEnv > 0.01) {
    let windDir = u.effectWindAndFlash.xy;
    let t = u.cameraLocal.w;
    let crossView = dot(viewDir.xz, vec2<f32>(-windDir.y, windDir.x));
    let driftA = crossView * 4.2 + t * 0.95 + dist * 0.018;
    let driftB = viewDir.y * 5.5 - t * 0.42 + dist * 0.011;
    dustBillow = 0.5 + 0.5 * (sin(driftA + sin(driftB) * 1.15) * 0.62 + cos(driftA * 2.15 - driftB * 1.7 - t * 0.85) * 0.38);
    let dustRate = (0.0145 + 0.0105 * dustBillow) * dustEnv * (0.72 + 0.42 * heightFactor);
    dustExt = 1.0 - exp(-max(0.0, dist - 6.0) * dustRate);
  }

  let fogAmt = clamp(max(max(aerialHaze, dustExt), farDissolve), 0.0, 1.0);

  // Cohesive biome fogColor in the near/mid ranges transitioning smoothly into exact skyBackdrop
  // well before the multi-kilometer continental horizon dissolve rim.
  let skyBackdrop = evalSkyBackdrop(viewDir, u, cel);
  let sunDot = max(1e-5, dot(viewDir, normalize(u.sunDir.xyz)));
  let mie = pow(sunDot, 5.0) * 0.44 + pow(sunDot, 24.0) * 0.34 * (1.0 - dustEnv * 0.72);
  let baseFogCol = mix(u.fogColor.rgb, mix(u.fogColor.rgb, u.skyHorizon.rgb, 0.24 + 0.22 * dustBillow), dustEnv * 0.82);
  let nearFogColor = baseFogCol + u.sunTint.rgb * mie * (0.32 - dustEnv * 0.14) * (1.0 - u.skyZenith.w * 0.8);
  let skyMatchStart = max(fogStart * 1.2, 260.0);
  let skyMatchEnd = max(skyMatchStart + 200.0, farHorizonEnd * 0.65);
  let skyMatchT = smoothstep(skyMatchStart, skyMatchEnd, dist);
  let finalFogColor = mix(nearFogColor, skyBackdrop, skyMatchT);

  return mix(color, finalFogColor, fogAmt);
}

// Analytic horizontal ray-vs-elliptical-storm-column intersection in camera-relative meters.
// Returns vec4(tEnter, tExit, chordNorm [0..1], edgeDistMeters). Miss returns tExit <= tEnter.
fn intersectEffectColumn(dir: vec3<f32>, item: DistantEffectSlot) -> vec4<f32> {
  let cXZ = item.posRadType.xy;
  let rad = max(item.posRadType.z, 1.0);
  let hDir = vec2<f32>(item.state.x, item.state.y);
  let hPerp = vec2<f32>(-hDir.y, hDir.x);
  let asp = max(1.0, item.visual.z);
  let invR = 1.0 / rad;

  let oLocal = vec2<f32>(dot(-cXZ, hDir), dot(-cXZ, hPerp) * asp) * invR;
  let dLocal = vec2<f32>(dot(dir.xz, hDir), dot(dir.xz, hPerp) * asp) * invR;

  let A = dot(dLocal, dLocal);
  if (A < 1e-10) {
    return vec4<f32>(0.0, 0.0, 0.0, 99999.0);
  }
  let B = dot(oLocal, dLocal);
  let Cq = dot(oLocal, oLocal) - 1.0;
  let disc = B * B - A * Cq;
  if (disc <= 0.0) {
    return vec4<f32>(0.0, 0.0, 0.0, 99999.0);
  }
  let sDisc = sqrt(disc);
  let tEnter = max(0.0, (-B - sDisc) / A);
  let tExit = (-B + sDisc) / A;
  if (tExit <= tEnter) {
    return vec4<f32>(0.0, 0.0, 0.0, 99999.0);
  }
  let chordNorm = clamp(sDisc / sqrt(A), 0.0, 1.0);
  let qEllip = length(oLocal);
  let edgeDist = select((1.0 - 1.0 / max(qEllip, 1e-4)) * length(cXZ), 0.0, qEllip <= 1.0);
  return vec4<f32>(tEnter, tExit, chordNorm, edgeDist);
}
`;

// WGSL biome & terrain evaluation functions that read from bound `biomes: array<BiomeGpuData>`.
// Included by compute shaders and horizon skirt shader where `biomes` is bound at @group(0) @binding(1).
export const BIOME_EVAL_WGSL = /* wgsl */ `
fn pickCellBiome(rx: i32, rz: i32, seed: u32, biomeCount: u32) -> u32 {
  var bestIdx: u32 = 0u;
  var bestScore: f32 = -1.0;
  for (var b: u32 = 0u; b < biomeCount; b = b + 1u) {
    let idHash = biomes[b].meta0.x;
    let rarity = biomes[b].meta1.x;
    let h = hash3i(rx, rz, bitcast<i32>(idHash), seed);
    let score = hashToFloat01(h) * rarity;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = b;
    }
  }
  return bestIdx;
}

fn evalBiomeCellSize(seed: u32) -> f32 {
  let h = pcg32(seed ^ 0x5EEDB10Eu);
  return BIOME_CELL_SIZE_MIN + hashToFloat01(h) * (BIOME_CELL_SIZE_MAX - BIOME_CELL_SIZE_MIN);
}

// Fast geometric Power-Voronoi winning cell hash (zero pickCellBiome calls; exact mirror of JS evalPrimaryBiomeCellHash)
fn evalPrimaryBiomeCellHash(wx: f32, wz: f32, seed: u32) -> u32 {
  let cellSize = evalBiomeCellSize(seed);
  let warpFreq: f32 = 0.3744 / cellSize;
  let warpAmp: f32 = 0.3558 * cellSize;
  let px = wx + fbm2D(wx * warpFreq, wz * warpFreq, seed ^ 0x051A7F31u, 2) * warpAmp;
  let pz = wz + fbm2D(wx * warpFreq + 31.7, wz * warpFreq - 19.3, seed ^ 0x09B2E41Du, 2) * warpAmp;

  let gx = i32(floor(px / cellSize));
  let gz = i32(floor(pz / cellSize));

  var bestScore: f32 = 1e30;
  var bestCx: i32 = gx;
  var bestCz: i32 = gz;

  for (var dz: i32 = -1; dz <= 2; dz = dz + 1) {
    for (var dx: i32 = -1; dx <= 2; dx = dx + 1) {
      let cx = gx + dx;
      let cz = gz + dz;
      let hA = hash2i(cx, cz, seed ^ 0x13579BDFu);
      let hB = hash2i(cx, cz, seed ^ 0x2468ACE1u);
      let hR = hash2i(cx, cz, seed ^ 0x7F4A7C15u);

      let sx = (f32(cx) + 0.15 + 0.70 * hashToFloat01(hA)) * cellSize;
      let sz = (f32(cz) + 0.15 + 0.70 * hashToFloat01(hB)) * cellSize;
      let rr = pow(max(1e-5, hashToFloat01(hR)), 1.35) * 0.58 * cellSize;
      let ddx = px - sx;
      let ddz = pz - sz;
      let sc = ddx * ddx + ddz * ddz - rr * rr;
      if (sc < bestScore) {
        bestScore = sc;
        bestCx = cx;
        bestCz = cz;
      }
    }
  }
  return hash2i(bestCx, bestCz, seed ^ 0x5A3C9E17u);
}

// Deterministic unbiased partial Fisher-Yates pick without replacement (exact mirror of JS pickSubsetIndices)
fn pickSubsetIndex(count: u32, pickIndex: u32, regionSeed: u32) -> u32 {
  if (count <= 1u) {
    return 0u;
  }
  var pool = array<u32, 16>(0u, 1u, 2u, 3u, 4u, 5u, 6u, 7u, 8u, 9u, 10u, 11u, 12u, 13u, 14u, 15u);
  let n = min(count, 16u);
  let steps = min(pickIndex + 1u, n);
  var h = regionSeed;
  for (var i: u32 = 0u; i < steps; i = i + 1u) {
    h = pcg32(h ^ (0x9E3779B9u + i * 0x85EBCA6Bu));
    let j = i + (h % (n - i));
    let tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  return pool[min(pickIndex, n - 1u)];
}

// Pick an active scatter rule index from a packed niche header (start:16 | count:8 | quota:8)
fn pickNicheRuleIndex(packedNiche: u32, biomeIdHash: u32, nicheSalt: u32, regionKey: u32, localHash: u32, isRegionMode: bool) -> u32 {
  let start = packedNiche & 0xFFFFu;
  let count = (packedNiche >> 16u) & 0xFFu;
  let quota = max(1u, min(count, (packedNiche >> 24u) & 0xFFu));
  if (count <= 1u) {
    return start;
  }
  if (!isRegionMode || quota >= count) {
    return start + (localHash % count);
  }
  let nSeed = pcg32((regionKey ^ biomeIdHash) ^ nicheSalt);
  let slotIdx = localHash % quota;
  return start + pickSubsetIndex(count, slotIdx, nSeed);
}

fn evalBiomeBlend(wx: f32, wz: f32, seed: u32, biomeCount: u32) -> BiomeBlend {
  let cellSize = evalBiomeCellSize(seed);
  let warpFreq: f32 = 0.3744 / cellSize;
  let warpAmp: f32 = 0.3558 * cellSize;
  let px = wx + fbm2D(wx * warpFreq, wz * warpFreq, seed ^ 0x051A7F31u, 2) * warpAmp;
  let pz = wz + fbm2D(wx * warpFreq + 31.7, wz * warpFreq - 19.3, seed ^ 0x09B2E41Du, 2) * warpAmp;

  let gx = i32(floor(px / cellSize));
  let gz = i32(floor(pz / cellSize));

  var scores: array<f32, 16>;
  var bids: array<u32, 16>;
  var sMin: f32 = 1e30;
  var k: u32 = 0u;

  for (var dz: i32 = -1; dz <= 2; dz = dz + 1) {
    for (var dx: i32 = -1; dx <= 2; dx = dx + 1) {
      let cx = gx + dx;
      let cz = gz + dz;
      let hA = hash2i(cx, cz, seed ^ 0x13579BDFu);
      let hB = hash2i(cx, cz, seed ^ 0x2468ACE1u);
      let hR = hash2i(cx, cz, seed ^ 0x7F4A7C15u);

      let sx = (f32(cx) + 0.15 + 0.70 * hashToFloat01(hA)) * cellSize;
      let sz = (f32(cz) + 0.15 + 0.70 * hashToFloat01(hB)) * cellSize;
      let rr = pow(max(1e-5, hashToFloat01(hR)), 1.35) * 0.58 * cellSize;

      let ddx = px - sx;
      let ddz = pz - sz;
      let sc = ddx * ddx + ddz * ddz - rr * rr;
      scores[k] = sc;
      bids[k] = pickCellBiome(cx, cz, seed, biomeCount);
      if (sc < sMin) { sMin = sc; }
      k = k + 1u;
    }
  }

  // Compact C1 smoothstep kernel (~120-175 m wide transition strip; strictly 0 before cells leave 4x4 window)
  let blendWidth: f32 = (180.0 + 0.095 * cellSize) * cellSize;
  var ids = array<u32, 4>(0u, 0u, 0u, 0u);
  var ws = array<f32, 4>(0.0, 0.0, 0.0, 0.0);
  var used: u32 = 0u;

  for (var i: u32 = 0u; i < 16u; i = i + 1u) {
    let t = max(0.0, 1.0 - (scores[i] - sMin) / blendWidth);
    if (t <= 0.0) { continue; }
    let wi = t * t * (3.0 - 2.0 * t);
    let bi = bids[i];

    var found: i32 = -1;
    for (var j: u32 = 0u; j < used; j = j + 1u) {
      if (ids[j] == bi) {
        found = i32(j);
        break;
      }
    }
    if (found >= 0) {
      ws[u32(found)] = ws[u32(found)] + wi;
    } else if (used < 4u) {
      ids[used] = bi;
      ws[used] = wi;
      used = used + 1u;
    } else {
      var minIdx: u32 = 0u;
      for (var j: u32 = 1u; j < 4u; j = j + 1u) {
        if (ws[j] < ws[minIdx]) { minIdx = j; }
      }
      if (wi > ws[minIdx]) {
        ids[minIdx] = bi;
        ws[minIdx] = wi;
      }
    }
  }

  // Sort top-4 unique biomes descending by weight
  for (var i: u32 = 0u; i < 3u; i = i + 1u) {
    for (var j: u32 = i + 1u; j < 4u; j = j + 1u) {
      if (ws[j] > ws[i]) {
        let tb = ids[i]; ids[i] = ids[j]; ids[j] = tb;
        let tw = ws[i]; ws[i] = ws[j]; ws[j] = tw;
      }
    }
  }

  let sum = ws[0] + ws[1] + ws[2] + ws[3];
  let invSum = select(1.0, 1.0 / sum, sum > 0.0);
  return BiomeBlend(
    ids[0], ids[1], ids[2], ids[3],
    ws[0] * invSum, ws[1] * invSum, ws[2] * invSum, ws[3] * invSum
  );
}

fn blendTerrain(bl: BiomeBlend) -> BlendedTerrain {
  let B0 = biomes[bl.b0];
  let B1 = biomes[bl.b1];
  let B2 = biomes[bl.b2];
  let B3 = biomes[bl.b3];
  let m1 = B0.meta1 * bl.w0 + B1.meta1 * bl.w1 + B2.meta1 * bl.w2 + B3.meta1 * bl.w3;
  let sc0 = B0.sculpt0 * bl.w0 + B1.sculpt0 * bl.w1 + B2.sculpt0 * bl.w2 + B3.sculpt0 * bl.w3;
  let sc1 = B0.sculpt1 * bl.w0 + B1.sculpt1 * bl.w1 + B2.sculpt1 * bl.w2 + B3.sculpt1 * bl.w3;
  return BlendedTerrain(
    m1.y, m1.z, m1.w,
    sc0.x, sc0.y, sc0.z, sc0.w,
    sc1.x, sc1.y, sc1.z
  );
}

fn evalMacroHeightWithParams(x: f32, z: f32, tp: BlendedTerrain, seed: u32) -> f32 {
  let f = tp.hillFreq;
  let smoothH = fbm2D(x * f, z * f, seed ^ 0x10293847u, 4);
  let ridged = ridged2D(x * f * 1.15, z * f * 1.15, seed ^ 0x56473829u, 4) * 2.0 - 1.0;

  var h = mix(smoothH, ridged, tp.ridgeWeight) * tp.hillAmp + tp.baseHeight;

  if (tp.terraceStrength > 0.001) {
    let stepSize: f32 = 11.0;
    let scaled = h / stepSize;
    let base = floor(scaled);
    let frac = scaled - base;
    let terraced = (base + smoothstep(0.18, 0.82, frac)) * stepSize;
    h = mix(h, terraced, tp.terraceStrength * 0.72);
  }

  if (tp.spireStrength > 0.001) {
    let sp = ridged2D(x * 0.0064, z * 0.0064, seed ^ 0x91827364u, 3);
    let spMask = smoothstep(0.46, 0.96, sp);
    let spireRaw = spMask * spMask * 54.0 * tp.spireStrength;
    let spirePeak = spireRaw / (1.0 + spireRaw * 0.011);
    h = h + spirePeak;
  }

  return clamp(h, -24.0, 126.0);
}

struct DensitySample {
  density: f32,
  packedBiome: u32,
};

fn smax(a: f32, b: f32, k: f32) -> f32 {
  let h = max(k - abs(a - b), 0.0) / k;
  return max(a, b) + h * h * k * 0.25;
}

struct ColumnCarves {
  archData: vec4<f32>, // horizDist, yCenter, rH, rV
  caveData: vec4<f32>, // horizDist, yCenter, rH, rV
};

// Compute 2D-guided, buttress-verified arch & cave corridor parameters once per (x, z) column.
// Exact mirror of evalColumnCarves() in src/world/density.js.
fn evalColumnCarves(x: f32, z: f32, tp: BlendedTerrain, seed: u32) -> ColumnCarves {
  var archData = vec4<f32>(1e6, 0.0, 0.0, 0.0);
  var caveData = vec4<f32>(1e6, 0.0, 0.0, 0.0);
  let warpMargin = 0.45 * tp.warpAmp * tp.overhangStrength;

  // 1. Grounded Natural Rock Arches
  if (tp.archStrength > 0.01) {
    let aFreq: f32 = 0.0145;
    let ag = noise2DGrad(x * aFreq, z * aFreq, seed ^ 0x778899AAu);
    let rawGrad = length(ag.yz);
    let gradOk = smoothstep(0.26, 0.62, rawGrad) * smoothstep(0.01, 0.22, tp.archStrength);
    let rHMax = (4.6 + 4.4 * tp.archStrength) * gradOk;
    if (rHMax > 1.5) {
      let worldGrad = max(rawGrad * aFreq, 1e-4);
      let signedDist = ag.x / worldGrad;
      let horizDist = abs(signedDist);
      if (horizDist < rHMax + 9.0) {
        let invG = 1.0 / max(rawGrad, 1e-5);
        let nx = ag.y * invG;
        let nz = ag.z * invG;
        let cx = x - nx * signedDist;
        let cz = z - nz * signedDist;

        let d1 = rHMax + 4.5;
        let d2 = rHMax + 11.5;
        let hL1 = evalMacroHeightWithParams(cx + nx * d1, cz + nz * d1, tp, seed);
        let hL2 = evalMacroHeightWithParams(cx + nx * d2, cz + nz * d2, tp, seed);
        let hR1 = evalMacroHeightWithParams(cx - nx * d1, cz - nz * d1, tp, seed);
        let hR2 = evalMacroHeightWithParams(cx - nx * d2, cz - nz * d2, tp, seed);
        let supportH = max(min(hL1, hL2), min(hR1, hR2));
        let roofMargin = 9.0 + warpMargin;

        let baseY = max(3.5, tp.baseHeight - 2.0);
        let yWave = noise2D(cx * 0.0085 + 11.3, cz * 0.0085 - 7.1, seed ^ 0xBBCCDDEEu);
        let desiredY0 = baseY + yWave * 12.0;
        let desiredRV = (4.2 + 3.8 * tp.archStrength) * gradOk;

        let maxCeiling = supportH - roofMargin;
        let clampedTop = min(desiredY0 + desiredRV, maxCeiling);
        let floorY = max(-10.0, desiredY0 - desiredRV);
        let availH = clampedTop - floorY;
        if (availH > 3.5) {
          let hFade = smoothstep(3.5, 9.0, availH);
          let archRV = min(desiredRV, availH * 0.5);
          let archY0 = clampedTop - archRV;
          let archRH = rHMax * hFade;
          archData = vec4<f32>(horizDist, archY0, archRH, archRV);
        }
      }
    }
  }

  // 2. Grounded Subterranean Caves & Cliff Grottos
  if (tp.caveDensity > 0.01) {
    let cFreq: f32 = 0.0165;
    let cg = noise2DGrad(x * cFreq - 17.3, z * cFreq + 29.1, seed ^ 0x11223344u);
    let rawGrad = length(cg.yz);
    let gradOk = smoothstep(0.26, 0.62, rawGrad) * smoothstep(0.01, 0.18, tp.caveDensity);
    let rHMax = (3.4 + 4.4 * tp.caveDensity) * gradOk;
    if (rHMax > 1.5) {
      let worldGrad = max(rawGrad * cFreq, 1e-4);
      let signedDist = cg.x / worldGrad;
      let horizDist = abs(signedDist);
      if (horizDist < rHMax + 9.0) {
        let invG = 1.0 / max(rawGrad, 1e-5);
        let nx = cg.y * invG;
        let nz = cg.z * invG;
        let cx = x - nx * signedDist;
        let cz = z - nz * signedDist;

        let d1 = rHMax + 4.5;
        let d2 = rHMax + 11.5;
        let hL1 = evalMacroHeightWithParams(cx + nx * d1, cz + nz * d1, tp, seed);
        let hL2 = evalMacroHeightWithParams(cx + nx * d2, cz + nz * d2, tp, seed);
        let hR1 = evalMacroHeightWithParams(cx - nx * d1, cz - nz * d1, tp, seed);
        let hR2 = evalMacroHeightWithParams(cx - nx * d2, cz - nz * d2, tp, seed);
        let supportH = max(min(hL1, hL2), min(hR1, hR2));
        let roofMargin = 9.5 + warpMargin;

        let yWave = noise2D(cx * 0.009 + 41.7, cz * 0.009 - 19.3, seed ^ 0x55667788u);
        let caveMid = min(tp.baseHeight - 10.0, 12.0) + yWave * 11.0;
        let desiredRV = (3.2 + 3.4 * tp.caveDensity) * gradOk;

        let maxCeiling = min(tp.baseHeight - 3.0, supportH - roofMargin);
        let clampedTop = min(caveMid + desiredRV, maxCeiling);
        let floorY = max(-31.0, caveMid - desiredRV);
        let availH = clampedTop - floorY;
        if (availH > 3.5) {
          let hFade = smoothstep(3.5, 8.5, availH);
          let caveRV = min(desiredRV, availH * 0.5);
          let caveY0 = clampedTop - caveRV;
          let caveRH = rHMax * hFade;
          caveData = vec4<f32>(horizDist, caveY0, caveRH, caveRV);
        }
      }
    }
  }

  return ColumnCarves(archData, caveData);
}

fn evalDensityFull(x: f32, y: f32, z: f32, seed: u32, biomeCount: u32) -> DensitySample {
  let bl = evalBiomeBlend(x, z, seed, biomeCount);
  let tp = blendTerrain(bl);

  if (y > 142.0) {
    return DensitySample(y - 130.0, packBiomeInfo(bl.b0, bl.b1, bl.w0, 0.0));
  }
  if (y < -44.0) {
    return DensitySample(y + 36.0, packBiomeInfo(bl.b0, bl.b1, bl.w0, 1.0));
  }

  let rawMacroH = evalMacroHeightWithParams(x, z, tp, seed);
  let overhangEnv = smoothstep(-24.0, 6.0, y) * (1.0 - smoothstep(rawMacroH - 6.0, rawMacroH + 22.0, y));
  let warpScale = tp.warpAmp * tp.overhangStrength * overhangEnv;
  var macroH = rawMacroH;
  if (warpScale > 0.001) {
    let wf: f32 = 0.018;
    let wx = x + fbm3D(x * wf, y * wf * 1.25, z * wf, seed ^ 0xA1B2C3D4u, 2) * warpScale;
    let wz = z + fbm3D(x * wf + 19.1, y * wf * 1.25, z * wf - 11.7, seed ^ 0x4D3C2B1Au, 2) * warpScale;
    macroH = evalMacroHeightWithParams(wx, wz, tp, seed);
  }
  var d = y - macroH;

  var detailNoise: f32 = 0.0;
  let detailEnv = 1.0 - smoothstep(macroH + 2.0, macroH + 14.0, y);
  if (detailEnv > 0.001) {
    detailNoise = fbm3D(x * 0.048, y * 0.065, z * 0.048, seed ^ 0x33445566u, 2);
    d = d + detailNoise * 3.8 * detailEnv;
  }

  let wallRough = detailNoise * 1.15;
  let carves = evalColumnCarves(x, z, tp, seed);
  var caveFactor: f32 = 0.0;

  // 3D Natural Rock Arches (buttress-verified 2D corridor; clean open cliff exits, zero decapitated floating caps)
  if (carves.archData.z > 0.5 && carves.archData.w > 0.5) {
    let dx = carves.archData.x / carves.archData.z;
    let dy = (y - carves.archData.y) / carves.archData.w;
    let archSdf = (1.0 - length(vec2<f32>(dx, dy))) * min(carves.archData.z, carves.archData.w) + wallRough;
    if (archSdf > d - 5.0) {
      if (archSdf > d - 1.5) {
        let roofShade = 1.0 - smoothstep(macroH - 12.0, macroH - 2.0, y);
        caveFactor = max(caveFactor, 0.45 * roofShade);
      }
      d = smax(d, archSdf, 5.0);
    }
  }

  // 3D Subterranean Cave Networks (buttress-verified 2D gallery; zero floating cave nuggets or hilltop caps)
  if (carves.caveData.z > 0.5 && carves.caveData.w > 0.5) {
    let dx = carves.caveData.x / carves.caveData.z;
    let dy = (y - carves.caveData.y) / carves.caveData.w;
    let caveSdf = (1.0 - length(vec2<f32>(dx, dy))) * min(carves.caveData.z, carves.caveData.w) + wallRough;
    if (caveSdf > d - 5.0) {
      if (caveSdf > d - 1.5) {
        let depthShade = 1.0 - smoothstep(macroH - 18.0, macroH - 2.0, y);
        caveFactor = max(caveFactor, clamp(depthShade * 1.1, 0.0, 1.0));
      }
      d = smax(d, caveSdf, 5.0);
    }
  }

  // Bedrock Floor Clamp
  let bedrock = y + 36.0;
  d = min(d, bedrock);

  // Subtle subsurface cave darkening when well below macro surface
  caveFactor = max(caveFactor, (1.0 - smoothstep(macroH - 28.0, macroH - 6.0, y)) * 0.85);

  return DensitySample(d, packBiomeInfo(bl.b0, bl.b1, bl.w0, caveFactor));
}

// Fast 3D SDF evaluator reading precomputed 2D column biome/terrain params, rawMacroH & carve corridors (exact mirror of evalDensityFull)
fn evalDensityFromColumn(x: f32, y: f32, z: f32, col: ColumnCacheEntry, seed: u32) -> DensitySample {
  if (y > 142.0) {
    return DensitySample(y - 130.0, 0u);
  }
  if (y < -44.0) {
    return DensitySample(y + 36.0, 255u);
  }

  let tp = BlendedTerrain(
    col.tp0.x, col.tp0.y, col.tp0.z, col.tp0.w,
    col.tp1.x, col.tp1.y, col.tp1.z, col.tp1.w,
    col.tp2.x, col.tp2.y
  );
  let rawMacroH = col.tp2.z;

  let overhangEnv = smoothstep(-24.0, 6.0, y) * (1.0 - smoothstep(rawMacroH - 6.0, rawMacroH + 22.0, y));
  let warpScale = tp.warpAmp * tp.overhangStrength * overhangEnv;
  var macroH = rawMacroH;
  if (warpScale > 0.001) {
    let wf: f32 = 0.018;
    let wx = x + fbm3D(x * wf, y * wf * 1.25, z * wf, seed ^ 0xA1B2C3D4u, 2) * warpScale;
    let wz = z + fbm3D(x * wf + 19.1, y * wf * 1.25, z * wf - 11.7, seed ^ 0x4D3C2B1Au, 2) * warpScale;
    macroH = evalMacroHeightWithParams(wx, wz, tp, seed);
  }
  var d = y - macroH;

  var detailNoise: f32 = 0.0;
  let detailEnv = 1.0 - smoothstep(macroH + 2.0, macroH + 14.0, y);
  if (detailEnv > 0.001) {
    detailNoise = fbm3D(x * 0.048, y * 0.065, z * 0.048, seed ^ 0x33445566u, 2);
    d = d + detailNoise * 3.8 * detailEnv;
  }

  let wallRough = detailNoise * 1.15;
  var caveFactor: f32 = 0.0;

  if (col.archData.z > 0.5 && col.archData.w > 0.5) {
    let dx = col.archData.x / col.archData.z;
    let dy = (y - col.archData.y) / col.archData.w;
    let archSdf = (1.0 - length(vec2<f32>(dx, dy))) * min(col.archData.z, col.archData.w) + wallRough;
    if (archSdf > d - 5.0) {
      if (archSdf > d - 1.5) {
        let roofShade = 1.0 - smoothstep(macroH - 12.0, macroH - 2.0, y);
        caveFactor = max(caveFactor, 0.45 * roofShade);
      }
      d = smax(d, archSdf, 5.0);
    }
  }

  if (col.caveData.z > 0.5 && col.caveData.w > 0.5) {
    let dx = col.caveData.x / col.caveData.z;
    let dy = (y - col.caveData.y) / col.caveData.w;
    let caveSdf = (1.0 - length(vec2<f32>(dx, dy))) * min(col.caveData.z, col.caveData.w) + wallRough;
    if (caveSdf > d - 5.0) {
      if (caveSdf > d - 1.5) {
        let depthShade = 1.0 - smoothstep(macroH - 18.0, macroH - 2.0, y);
        caveFactor = max(caveFactor, clamp(depthShade * 1.1, 0.0, 1.0));
      }
      d = smax(d, caveSdf, 5.0);
    }
  }

  let bedrock = y + 36.0;
  d = min(d, bedrock);
  caveFactor = max(caveFactor, (1.0 - smoothstep(macroH - 28.0, macroH - 6.0, y)) * 0.85);

  let cfu = u32(clamp(caveFactor, 0.0, 1.0) * 255.0 + 0.5);
  return DensitySample(d, cfu);
}
`;

// WGSL Dual-Layer Anomaly/Front Field Evaluator (exact mirror of src/effects/index.js).
// Supports both Fixed Regional Anomalies (chunk-baked) and Slow-Drifting Moving Fronts (live per-frame).
// Included by chunk-density.wgsl.js and terrain.wgsl.js where `effects: array<EffectGpuData>` is bound.
export const EFFECT_EVAL_WGSL = /* wgsl */ `
const MOVING_LAYER_SEED_XOR: u32 = 0x51A9F03Du;

fn pickCellEffectLayer(cx: i32, cz: i32, layerSeed: u32, effectCount: u32, wantDynamic: bool) -> u32 {
  var bestIdx: u32 = 0xFFFFFFFFu;
  var bestScore: f32 = -1.0;
  let pickSeed = layerSeed ^ 0x91E3C42Du;
  for (var i: u32 = 0u; i < effectCount; i = i + 1u) {
    let isDyn = ((effects[i].meta0.z >> 16u) & 1u) != 0u;
    if (isDyn != wantDynamic) { continue; }
    let idHash = effects[i].meta0.x;
    let rarity = effects[i].spatial.x;
    let h = hash3i(cx, cz, bitcast<i32>(idHash), pickSeed);
    let score = hashToFloat01(h) * rarity;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
}

fn evalEffectCellSize(layerSeed: u32) -> f32 {
  let h = pcg32(layerSeed ^ 0xA10A77E1u);
  return EFFECT_CELL_SIZE_MIN + hashToFloat01(h) * (EFFECT_CELL_SIZE_MAX - EFFECT_CELL_SIZE_MIN);
}

fn evalEffectRotAngle(layerSeed: u32) -> f32 {
  let h = pcg32(layerSeed ^ 0x3C9D1F5Au);
  return 0.48 + hashToFloat01(h) * 0.72;
}

// Evaluates top-2 effects in either the Fixed Anomaly layer (wantDynamic=false) or the
// Slow-Drifting Moving Front layer (wantDynamic=true) and packs into a single u32:
// bits 0..7 = (e0 + 1) [0=none], bits 8..15 = w0_u8, bits 16..23 = (e1 + 1) [0=none], bits 24..31 = w1_u8
fn evalEffectLayerPacked(wx: f32, wz: f32, seed: u32, time: f32, effectCount: u32, wantDynamic: bool) -> u32 {
  if (effectCount == 0u) {
    return 0u;
  }
  let layerSeed = select(seed, seed ^ MOVING_LAYER_SEED_XOR, wantDynamic);
  let cellSize = evalEffectCellSize(layerSeed);
  let rotAng = evalEffectRotAngle(layerSeed);
  let cA = cos(rotAng);
  let sA = sin(rotAng);

  var ax = wx;
  var az = wz;
  var driftAng: f32 = 0.0;
  if (wantDynamic) {
    driftAng = hashToFloat01(pcg32(seed ^ 0x4F2A91E7u)) * 6.2831853;
    let driftSpd = MOVING_DRIFT_SPEED_MIN +
      hashToFloat01(pcg32(seed ^ 0x8B5C31D9u)) * (MOVING_DRIFT_SPEED_MAX - MOVING_DRIFT_SPEED_MIN);
    ax = wx - cos(driftAng) * driftSpd * time;
    az = wz - sin(driftAng) * driftSpd * time;
  }

  let offX = select(1731.3, -3117.9, wantDynamic);
  let offZ = select(-2419.7, 1943.5, wantDynamic);
  let rx = ax * cA - az * sA + offX;
  let rz = ax * sA + az * cA + offZ;

  let warpFreq = 0.34 / cellSize;
  let warpAmp = 0.34 * cellSize;
  let px = rx + fbm2D(rx * warpFreq, rz * warpFreq, layerSeed ^ 0x62C49A13u, 2) * warpAmp;
  let pz = rz + fbm2D(rx * warpFreq - 27.4, rz * warpFreq + 41.9, layerSeed ^ 0x4E81D37Bu, 2) * warpAmp;

  let gx = i32(floor(px / cellSize));
  let gz = i32(floor(pz / cellSize));

  var ids = array<u32, 4>(0u, 0u, 0u, 0u);
  var ws = array<f32, 4>(0.0, 0.0, 0.0, 0.0);
  var used: u32 = 0u;

  let occupancy = select(STATIC_EFFECT_OCCUPANCY, MOVING_EFFECT_OCCUPANCY, wantDynamic);
  let occSeed = layerSeed ^ 0x7A2F5B19u;
  let xSeed = layerSeed ^ 0x1B3D5F79u;
  let zSeed = layerSeed ^ 0x2C4E608Au;
  let rSeed = layerSeed ^ 0x5D7F91ABu;
  let hSeed = layerSeed ^ 0x8E10B3CDu;

  for (var dz: i32 = -1; dz <= 1; dz = dz + 1) {
    for (var dx: i32 = -1; dx <= 1; dx = dx + 1) {
      let cx = gx + dx;
      let cz = gz + dz;
      let occ = hashToFloat01(hash2i(cx, cz, occSeed));
      if (occ >= occupancy) { continue; }

      let ei = pickCellEffectLayer(cx, cz, layerSeed, effectCount, wantDynamic);
      if (ei >= effectCount) { continue; }
      let eff = effects[ei];

      let hX = hash2i(cx, cz, xSeed);
      let hZ = hash2i(cx, cz, zSeed);
      let hR = hash2i(cx, cz, rSeed);
      let hH = hash2i(cx, cz, hSeed);

      let sx = (f32(cx) + 0.20 + 0.60 * hashToFloat01(hX)) * cellSize;
      let sz = (f32(cz) + 0.20 + 0.60 * hashToFloat01(hZ)) * cellSize;

      let rT = pow(max(1e-5, hashToFloat01(hR)), 1.65);
      let scaleMin = eff.spatial.y;
      let scaleMax = min(1.15, eff.spatial.z);
      let rad = mix(scaleMin, scaleMax, rT) * cellSize;

      let headAng = select(
        hashToFloat01(hH) * 6.2831853,
        (driftAng + rotAng) + (hashToFloat01(hH) - 0.5) * 1.05,
        wantDynamic
      );
      let cH = cos(headAng);
      let sH = sin(headAng);

      let ddx = px - sx;
      let ddz = pz - sz;
      let along = ddx * cH + ddz * sH;
      let across = (-ddx * sH + ddz * cH) * max(1.0, eff.spatial.w);
      let dist = sqrt(along * along + across * across);
      if (dist >= rad) { continue; }

      let edgeW = max(rad * (1.0 - eff.shape.x), 1.0);
      let t = clamp((rad - dist) / edgeW, 0.0, 1.0);
      let wi = t * t * (3.0 - 2.0 * t);
      if (wi <= 0.001) { continue; }

      let idPlus1 = ei + 1u;
      var found: i32 = -1;
      for (var j: u32 = 0u; j < used; j = j + 1u) {
        if (ids[j] == idPlus1) {
          found = i32(j);
          break;
        }
      }
      if (found >= 0) {
        ws[u32(found)] = 1.0 - (1.0 - ws[u32(found)]) * (1.0 - wi);
      } else if (used < 4u) {
        ids[used] = idPlus1;
        ws[used] = wi;
        used = used + 1u;
      } else {
        var minIdx: u32 = 0u;
        for (var j: u32 = 1u; j < 4u; j = j + 1u) {
          if (ws[j] < ws[minIdx]) { minIdx = j; }
        }
        if (wi > ws[minIdx]) {
          ids[minIdx] = idPlus1;
          ws[minIdx] = wi;
        }
      }
    }
  }

  if (used == 0u) {
    return 0u;
  }

  for (var i: u32 = 0u; i < 3u; i = i + 1u) {
    for (var j: u32 = i + 1u; j < 4u; j = j + 1u) {
      if (ws[j] > ws[i]) {
        let ti = ids[i]; ids[i] = ids[j]; ids[j] = ti;
        let tw = ws[i]; ws[i] = ws[j]; ws[j] = tw;
      }
    }
  }

  let e0 = ids[0] & 0xFFu;
  let w0u = u32(clamp(ws[0], 0.0, 1.0) * 255.0 + 0.5) & 0xFFu;
  let e1 = select(0u, ids[1] & 0xFFu, used > 1u);
  let w1u = select(0u, u32(clamp(ws[1], 0.0, 1.0) * 255.0 + 0.5) & 0xFFu, used > 1u);
  return e0 | (w0u << 8u) | (e1 << 16u) | (w1u << 24u);
}

fn evalStaticEffectBlendPacked(wx: f32, wz: f32, seed: u32, effectCount: u32) -> u32 {
  return evalEffectLayerPacked(wx, wz, seed, 0.0, effectCount, false);
}

fn evalMovingEffectBlendPacked(wx: f32, wz: f32, seed: u32, time: f32, effectCount: u32) -> u32 {
  return evalEffectLayerPacked(wx, wz, seed, time, effectCount, true);
}
`;

