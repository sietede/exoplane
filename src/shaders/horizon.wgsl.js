// Toggleable Distant Macro Horizon Skirt Shader (inner -> 2,500 m, < 2 MB VRAM).
// Damps high-frequency spire aliasing at long range, matches voxel terrain rock strata/crevices,
// and gently tucks the inner rim so 3D voxel terrain blends seamlessly into the horizon.

import { COMMON_WGSL, BIOME_EVAL_WGSL } from './common.wgsl.js';

export const HORIZON_WGSL = /* wgsl */ `
${COMMON_WGSL}

struct HorizonUniforms {
  snapOffset: vec4<f32>, // xz = snapped camera offset relative to originChunk, y = innerRadius, w = outerRadius
  worldSnap: vec4<f32>,
  snapChunk: vec4<i32>,  // xz = integer originChunk coords
};

@group(0) @binding(0) var<uniform> u: GlobalUniforms;
@group(0) @binding(1) var<storage, read> biomes: array<BiomeGpuData>;
@group(1) @binding(0) var<uniform> hU: HorizonUniforms;

${BIOME_EVAL_WGSL}

struct VSOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) relPos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) worldY: f32,
  @location(3) worldXZ: vec2<f32>,
};

fn evalHorizonHeight(wx: f32, wz: f32, seed: u32, biomeCount: u32) -> f32 {
  let bl = evalBiomeBlend(wx, wz, seed, biomeCount);
  let tp = blendTerrain(bl);
  return evalMacroHeightWithParams(wx, wz, tp, seed);
}

@vertex
fn vs_main(@location(0) clipVert: vec4<f32>) -> VSOut {
  // clipVert.xy = exact world-grid offset from snapChunk; z = inner curtain tuck (0..1)
  let relXZ = clipVert.xy + hU.snapOffset.xz;
  let worldX = f32(hU.snapChunk.x) * CHUNK_WORLD_SIZE + clipVert.x;
  let worldZ = f32(hU.snapChunk.z) * CHUNK_WORLD_SIZE + clipVert.y;
  let seed = u.worldParams.x;
  let bCount = u.worldParams.y;

  // Pure world-coordinate height (ZERO camera-distance morphing!)
  var h = evalHorizonHeight(worldX, worldZ, seed, bCount);

  // Fixed world-space central-difference normal => zero lighting wobble as camera moves
  let eps: f32 = 8.0;
  let hxP = evalHorizonHeight(worldX + eps, worldZ, seed, bCount);
  let hxM = evalHorizonHeight(worldX - eps, worldZ, seed, bCount);
  let hzP = evalHorizonHeight(worldX, worldZ + eps, seed, bCount);
  let hzM = evalHorizonHeight(worldX, worldZ - eps, seed, bCount);
  let nrm = normalize(vec3<f32>(hxM - hxP, 2.0 * eps, hzM - hzP));

  // Tuck ONLY the hidden innermost curtain edge beneath loaded 3D voxel chunks
  h = h - clipVert.z * 6.5;

  let relPos = vec3<f32>(relXZ.x, h - f32(u.originChunk.y) * CHUNK_WORLD_SIZE, relXZ.y);

  var out: VSOut;
  out.clipPos = u.viewProj * vec4<f32>(relPos, 1.0);
  out.relPos = relPos;
  out.normal = nrm;
  out.worldY = h;
  out.worldXZ = vec2<f32>(worldX, worldZ);
  return out;
}

fn horizonRelief(xz: vec2<f32>, y: f32, strataScale: f32) -> f32 {
  let warp = fbm2D(xz.x * 0.014, xz.y * 0.014, 5197u, 2) * 5.5;
  let sy = (y + warp) * strataScale * 6.28318;
  let strata = (sin(sy) * 0.55 + sin(sy * 2.37 + 1.4) * 0.25 + sin(sy * 0.43 - 0.8) * 0.30) * 0.28;
  let crag = (1.0 - abs(noise2D(xz.x * 0.09, xz.y * 0.09, 9137u))) * 0.55;
  let grain = noise2D(xz.x * 0.26, xz.y * 0.26, 4219u) * 0.25;
  return strata + crag + grain;
}

@fragment
fn fs_main(in: VSOut) -> @location(0) vec4<f32> {
  let toCam = u.cameraLocal.xyz - in.relPos;
  let dist = length(toCam);
  let viewDir = -toCam / max(dist, 0.001);
  let baseNrm = normalize(in.normal);

  // Per-fragment 3-way biome blend completely eliminates jagged flat-triangle biome borders
  let bl = evalBiomeBlend(in.worldXZ.x, in.worldXZ.y, u.worldParams.x, u.worldParams.y);
  let B0 = biomes[bl.b0];
  let B1 = biomes[bl.b1];
  let B2 = biomes[bl.b2];

  let rockPrimary   = B0.rockPrimary.rgb * bl.w0 + B1.rockPrimary.rgb * bl.w1 + B2.rockPrimary.rgb * bl.w2;
  let rockSecondary = B0.rockSecondary.rgb * bl.w0 + B1.rockSecondary.rgb * bl.w1 + B2.rockSecondary.rgb * bl.w2;
  let creviceColor  = B0.creviceColor.rgb * bl.w0 + B1.creviceColor.rgb * bl.w1 + B2.creviceColor.rgb * bl.w2;
  let topCoverColor = B0.topCoverColor.rgb * bl.w0 + B1.topCoverColor.rgb * bl.w1 + B2.topCoverColor.rgb * bl.w2;
  let strataScale   = B0.sculpt1.w * bl.w0 + B1.sculpt1.w * bl.w1 + B2.sculpt1.w * bl.w2;

  // Lightweight procedural rocky bump detail matching foreground voxel terrain
  let bumpFade = 1.0 - smoothstep(220.0, 1050.0, dist);
  let r0 = horizonRelief(in.worldXZ, in.worldY, strataScale);
  var nrm = baseNrm;
  if (bumpFade > 0.01) {
    let eps: f32 = 1.4;
    let rx = horizonRelief(in.worldXZ + vec2<f32>(eps, 0.0), in.worldY, strataScale);
    let rz = horizonRelief(in.worldXZ + vec2<f32>(0.0, eps), in.worldY, strataScale);
    let grad = vec3<f32>((rx - r0) / eps, 0.0, (rz - r0) / eps);
    let tang = grad - baseNrm * dot(grad, baseNrm);
    nrm = normalize(baseNrm - tang * (0.85 * bumpFade));
  }

  // Irregular multi-harmonic geological bedding (softens with distance to prevent zebra stripes)
  let warp = fbm2D(in.worldXZ.x * 0.014, in.worldXZ.y * 0.014, 5197u, 2) * 5.5;
  let sy = (in.worldY + warp) * strataScale * 6.28318;
  let strataRaw = sin(sy) * 0.50 + sin(sy * 2.37 + 1.4) * 0.25 + sin(sy * 0.43 - 0.8) * 0.30;
  let strataFade = 1.0 - smoothstep(320.0, 1300.0, dist) * 0.72;
  let macroGrain = fbm2D(in.worldXZ.x * 0.022, in.worldXZ.y * 0.022, 9137u, 2);

  let strataMix = clamp(0.5 + strataRaw * 0.36 * strataFade + macroGrain * 0.34, 0.0, 1.0);
  var albedo = mix(rockPrimary, rockSecondary, smoothstep(0.20, 0.82, strataMix));
  let cragCavity = smoothstep(-0.25, 0.90, r0);
  albedo = mix(creviceColor, albedo, 0.42 + 0.58 * cragCavity);
  albedo = mix(albedo, topCoverColor, smoothstep(0.48, 0.82, nrm.y + macroGrain * 0.22) * 0.82);

  let ndl = max(0.0, dot(nrm, u.sunDir.xyz));
  let hemiT = nrm.y * 0.5 + 0.5;
  let ambient = mix(u.ambientGround.rgb, u.ambientSky.rgb, hemiT) * 0.68;
  var color = albedo * (u.sunTint.rgb * ndl * 2.40 + ambient);

  color = applyAerialFog(color, dist, viewDir, in.worldY, u);
  return vec4<f32>(color, 1.0);
}
`;
