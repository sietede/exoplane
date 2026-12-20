// Compute Pass 1: Evaluate 36x36x36 volumetric density + biome field into scratch buffer.

import { COMMON_WGSL, BIOME_EVAL_WGSL } from './common.wgsl.js';

export const CHUNK_DENSITY_WGSL = /* wgsl */ `
${COMMON_WGSL}

struct ChunkBuildParams {
  chunkCoord: vec4<i32>,  // xyz = integer chunk coord, w = slot index
  extra: vec4<u32>,       // x = worldSeed, y = biomeCount, z = ruleCount, w = unused
  scatter: vec4<f32>,     // x = scatterDensityScale, yzw = unused
};

struct DensityVoxel {
  density: f32,
  packedBiome: u32,
};

@group(0) @binding(0) var<uniform> buildParams: ChunkBuildParams;
@group(0) @binding(1) var<storage, read> biomes: array<BiomeGpuData>;
@group(0) @binding(2) var<storage, read_write> densityScratch: array<DensityVoxel>;

${BIOME_EVAL_WGSL}

@compute @workgroup_size(4, 4, 4)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= DENSITY_GRID || gid.y >= DENSITY_GRID || gid.z >= DENSITY_GRID) {
    return;
  }

  // Local voxel index in [-1 .. 34]
  let lx = i32(gid.x) - 1;
  let ly = i32(gid.y) - 1;
  let lz = i32(gid.z) - 1;

  // Compute world position in meters using integer chunk coords
  let wx = f32(buildParams.chunkCoord.x * i32(CHUNK_VOXELS) + lx) * VOXEL_SIZE;
  let wy = f32(buildParams.chunkCoord.y * i32(CHUNK_VOXELS) + ly) * VOXEL_SIZE;
  let wz = f32(buildParams.chunkCoord.z * i32(CHUNK_VOXELS) + lz) * VOXEL_SIZE;

  let res = evalDensityFull(wx, wy, wz, buildParams.extra.x, buildParams.extra.y);
  let idx = gid.x + gid.y * DENSITY_GRID + gid.z * DENSITY_GRID * DENSITY_GRID;
  densityScratch[idx] = DensityVoxel(res.density, res.packedBiome);
}
`;
