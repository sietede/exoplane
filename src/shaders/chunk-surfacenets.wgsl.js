// Compute Passes 2 & 3: Surface Nets Vertex Placement + Seam-Free Quad/Triangle Emission.
// Uses <= 6 storage buffers (strictly within WebGPU's guaranteed 8-per-stage default limit).

import { COMMON_WGSL } from './common.wgsl.js';

export const CHUNK_SURFACENETS_WGSL = /* wgsl */ `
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

struct IndirectArgsAtomic {
  indexCount: atomic<u32>,
  instanceCount: u32,
  firstIndex: u32,
  baseVertex: i32,
  firstInstance: u32,
};

struct SlotCounters {
  vertCount: atomic<u32>,
  instCount: atomic<u32>,
  pad0: u32,
  pad1: u32,
};

@group(0) @binding(0) var<uniform> buildParams: ChunkBuildParams;
@group(0) @binding(1) var<storage, read> densityScratch: array<DensityVoxel>;
@group(0) @binding(2) var<storage, read_write> cellVertTable: array<u32>;
@group(0) @binding(3) var<storage, read_write> vertexPool: array<TerrainVertex>;
@group(0) @binding(4) var<storage, read_write> indexPool: array<u32>;
@group(0) @binding(5) var<storage, read_write> terrainIndirect: array<IndirectArgsAtomic>;
@group(0) @binding(6) var<storage, read_write> slotCounters: array<SlotCounters>;
@group(0) @binding(7) var<storage, read> columnCache: array<ColumnCacheEntry>;

fn sampleDensityGrid(gx: u32, gy: u32, gz: u32) -> DensityVoxel {
  let idx = gx + gy * DENSITY_GRID + gz * DENSITY_GRID * DENSITY_GRID;
  return densityScratch[idx];
}

fn sampleDensityClamped(gx: i32, gy: i32, gz: i32) -> f32 {
  let cx = u32(clamp(gx, 0, i32(DENSITY_GRID) - 1));
  let cy = u32(clamp(gy, 0, i32(DENSITY_GRID) - 1));
  let cz = u32(clamp(gz, 0, i32(DENSITY_GRID) - 1));
  return sampleDensityGrid(cx, cy, cz).density;
}

fn cellIndex(x: u32, y: u32, z: u32) -> u32 {
  return x + y * CELL_GRID + z * CELL_GRID * CELL_GRID;
}

// ---------------- PASS 2: Surface Nets Vertex Placement ----------------

@compute @workgroup_size(4, 4, 4)
fn buildVertices(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= CELL_GRID || gid.y >= CELL_GRID || gid.z >= CELL_GRID) {
    return;
  }

  let slot = u32(buildParams.chunkCoord.w);
  let cIdx = cellIndex(gid.x, gid.y, gid.z);
  cellVertTable[cIdx] = 0xFFFFFFFFu;

  let gx = gid.x + 1u;
  let gy = gid.y + 1u;
  let gz = gid.z + 1u;

  var c: array<f32, 8>;
  c[0] = sampleDensityGrid(gx,      gy,      gz     ).density;
  c[1] = sampleDensityGrid(gx + 1u, gy,      gz     ).density;
  c[2] = sampleDensityGrid(gx,      gy + 1u, gz     ).density;
  c[3] = sampleDensityGrid(gx + 1u, gy + 1u, gz     ).density;
  c[4] = sampleDensityGrid(gx,      gy,      gz + 1u).density;
  c[5] = sampleDensityGrid(gx + 1u, gy,      gz + 1u).density;
  c[6] = sampleDensityGrid(gx,      gy + 1u, gz + 1u).density;
  c[7] = sampleDensityGrid(gx + 1u, gy + 1u, gz + 1u).density;

  var mask: u32 = 0u;
  for (var i: u32 = 0u; i < 8u; i = i + 1u) {
    if (c[i] < 0.0) {
      mask = mask | (1u << i);
    }
  }

  if (mask == 0u || mask == 255u) {
    return;
  }

  let edges = array<vec2<u32>, 12>(
    vec2<u32>(0u, 1u), vec2<u32>(2u, 3u), vec2<u32>(4u, 5u), vec2<u32>(6u, 7u),
    vec2<u32>(0u, 2u), vec2<u32>(1u, 3u), vec2<u32>(4u, 6u), vec2<u32>(5u, 7u),
    vec2<u32>(0u, 4u), vec2<u32>(1u, 5u), vec2<u32>(2u, 6u), vec2<u32>(3u, 7u)
  );
  let corners = array<vec3<f32>, 8>(
    vec3<f32>(0.0, 0.0, 0.0), vec3<f32>(1.0, 0.0, 0.0),
    vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(1.0, 1.0, 0.0),
    vec3<f32>(0.0, 0.0, 1.0), vec3<f32>(1.0, 0.0, 1.0),
    vec3<f32>(0.0, 1.0, 1.0), vec3<f32>(1.0, 1.0, 1.0)
  );

  var avgPos = vec3<f32>(0.0);
  var crossings: f32 = 0.0;
  for (var e: u32 = 0u; e < 12u; e = e + 1u) {
    let a = edges[e].x;
    let b = edges[e].y;
    let da = c[a];
    let db = c[b];
    if ((da < 0.0) != (db < 0.0)) {
      let t = clamp(da / (da - db), 0.02, 0.98);
      avgPos = avgPos + mix(corners[a], corners[b], t);
      crossings = crossings + 1.0;
    }
  }

  let localCellPos = clamp(avgPos / max(crossings, 1.0), vec3<f32>(0.02), vec3<f32>(0.98));
  let posMeters = (vec3<f32>(gid) + localCellPos) * VOXEL_SIZE;

  let gxi = i32(gx);
  let gyi = i32(gy);
  let gzi = i32(gz);
  let gradX = (c[1] - c[0]) + (c[3] - c[2]) + (c[5] - c[4]) + (c[7] - c[6]);
  let gradY = (c[2] - c[0]) + (c[3] - c[1]) + (c[6] - c[4]) + (c[7] - c[5]);
  let gradZ = (c[4] - c[0]) + (c[5] - c[1]) + (c[6] - c[2]) + (c[7] - c[3]);
  var nrm = vec3<f32>(gradX, gradY, gradZ);
  let nLen = length(nrm);
  if (nLen > 1e-5) {
    nrm = nrm / nLen;
  } else {
    nrm = vec3<f32>(0.0, 1.0, 0.0);
  }

  let d1 = sampleDensityClamped(gxi + i32(round(nrm.x * 2.0)), gyi + i32(round(nrm.y * 2.0)), gzi + i32(round(nrm.z * 2.0)));
  let d2 = sampleDensityClamped(gxi + i32(round(nrm.x * 4.0)), gyi + i32(round(nrm.y * 4.0)), gzi + i32(round(nrm.z * 4.0)));
  let dUp = sampleDensityClamped(gxi, gyi + 3, gzi);
  let dUp2 = sampleDensityClamped(gxi, gyi + 6, gzi);
  let openScore =
    clamp((d1 + 1.0) / 5.0, 0.0, 1.0) * 0.30 +
    clamp((d2 + 1.5) / 8.0, 0.0, 1.0) * 0.25 +
    clamp((dUp + 1.0) / 6.0, 0.0, 1.0) * 0.25 +
    clamp((dUp2 + 2.0) / 10.0, 0.0, 1.0) * 0.20;
  let ao = clamp(0.18 + openScore * 0.82, 0.15, 1.0);

  let caveU8 = sampleDensityGrid(gx, gy, gz).packedBiome & 0xFFu;
  let colX = min(gx + select(0u, 1u, localCellPos.x > 0.5), DENSITY_GRID - 1u);
  let colZ = min(gz + select(0u, 1u, localCellPos.z > 0.5), DENSITY_GRID - 1u);
  let col = columnCache[colX + colZ * DENSITY_GRID];

  let vIdx = atomicAdd(&slotCounters[slot].vertCount, 1u);
  if (vIdx >= MAX_VERTS_PER_SLOT) {
    return;
  }

  cellVertTable[cIdx] = vIdx;
  let globalVertIdx = slot * MAX_VERTS_PER_SLOT + vIdx;
  vertexPool[globalVertIdx] = TerrainVertex(
    vec4<f32>(posMeters, ao),
    vec4<u32>(
      packNormalOct(nrm),
      col.biomePack.x,
      (col.biomePack.y & 0xFFFFFFu) | (caveU8 << 24u),
      col.biomePack.z
    )
  );
}

// ---------------- PASS 3: Seam-Free Quad / Triangle Emission ----------------

fn emitQuad(slot: u32, a: u32, b: u32, c: u32, d: u32, flip: bool) {
  if (a == 0xFFFFFFFFu || b == 0xFFFFFFFFu || c == 0xFFFFFFFFu || d == 0xFFFFFFFFu) {
    return;
  }
  if (atomicLoad(&terrainIndirect[slot].indexCount) + 6u > MAX_INDICES_PER_SLOT) {
    return;
  }
  let base = atomicAdd(&terrainIndirect[slot].indexCount, 6u);
  if (base + 6u > MAX_INDICES_PER_SLOT) {
    atomicSub(&terrainIndirect[slot].indexCount, 6u);
    return;
  }
  let g = slot * MAX_INDICES_PER_SLOT + base;
  if (!flip) {
    indexPool[g + 0u] = a;
    indexPool[g + 1u] = b;
    indexPool[g + 2u] = c;
    indexPool[g + 3u] = a;
    indexPool[g + 4u] = c;
    indexPool[g + 5u] = d;
  } else {
    indexPool[g + 0u] = a;
    indexPool[g + 1u] = c;
    indexPool[g + 2u] = b;
    indexPool[g + 3u] = a;
    indexPool[g + 4u] = d;
    indexPool[g + 5u] = c;
  }
}

@compute @workgroup_size(4, 4, 4)
fn buildQuads(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= CHUNK_VOXELS || gid.y >= CHUNK_VOXELS || gid.z >= CHUNK_VOXELS) {
    return;
  }

  let slot = u32(buildParams.chunkCoord.w);
  let x = gid.x;
  let y = gid.y;
  let z = gid.z;

  let gx1 = x + 2u;
  let gy1 = y + 2u;
  let gz1 = z + 2u;
  let d111 = sampleDensityGrid(gx1, gy1, gz1).density;

  let d011 = sampleDensityGrid(gx1 - 1u, gy1, gz1).density;
  if ((d011 < 0.0) != (d111 < 0.0)) {
    let c0 = cellVertTable[cellIndex(x, y,      z     )];
    let c1 = cellVertTable[cellIndex(x, y + 1u, z     )];
    let c2 = cellVertTable[cellIndex(x, y + 1u, z + 1u)];
    let c3 = cellVertTable[cellIndex(x, y,      z + 1u)];
    emitQuad(slot, c0, c1, c2, c3, d011 >= 0.0);
  }

  let d101 = sampleDensityGrid(gx1, gy1 - 1u, gz1).density;
  if ((d101 < 0.0) != (d111 < 0.0)) {
    let c0 = cellVertTable[cellIndex(x,      y, z     )];
    let c1 = cellVertTable[cellIndex(x,      y, z + 1u)];
    let c2 = cellVertTable[cellIndex(x + 1u, y, z + 1u)];
    let c3 = cellVertTable[cellIndex(x + 1u, y, z     )];
    emitQuad(slot, c0, c1, c2, c3, d101 >= 0.0);
  }

  let d110 = sampleDensityGrid(gx1, gy1, gz1 - 1u).density;
  if ((d110 < 0.0) != (d111 < 0.0)) {
    let c0 = cellVertTable[cellIndex(x,      y,      z)];
    let c1 = cellVertTable[cellIndex(x + 1u, y,      z)];
    let c2 = cellVertTable[cellIndex(x + 1u, y + 1u, z)];
    let c3 = cellVertTable[cellIndex(x,      y + 1u, z)];
    emitQuad(slot, c0, c1, c2, c3, d110 >= 0.0);
  }
}
`;
