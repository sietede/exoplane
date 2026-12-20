// Compute Pass 4: GPU Variable-Rule Prop & Ambient Life Scattering.
// Uses only 5 storage buffers (strictly within WebGPU's guaranteed 8-per-stage default limit).

import { COMMON_WGSL } from './common.wgsl.js';

export const CHUNK_SCATTER_WGSL = /* wgsl */ `
${COMMON_WGSL}

struct ChunkBuildParams {
  chunkCoord: vec4<i32>,  // xyz = integer chunk coord, w = slot index
  extra: vec4<u32>,       // x = worldSeed, y = biomeCount, z = ruleCount, w = unused
  scatter: vec4<f32>,     // x = scatterDensityScale, yzw = unused
};

struct SlotCounters {
  vertCount: atomic<u32>,
  instCount: atomic<u32>,
  pad0: u32,
  pad1: u32,
};

@group(0) @binding(0) var<uniform> buildParams: ChunkBuildParams;
@group(0) @binding(1) var<storage, read> biomes: array<BiomeGpuData>;
@group(0) @binding(2) var<storage, read> scatterRules: array<ScatterRuleGpu>;
@group(0) @binding(3) var<storage, read> vertexPool: array<TerrainVertex>;
@group(0) @binding(4) var<storage, read_write> slotCounters: array<SlotCounters>;
@group(0) @binding(5) var<storage, read_write> slotInstances: array<InstanceGpuData>;

@compute @workgroup_size(64)
fn scatterProps(@builtin(global_invocation_id) gid: vec3<u32>) {
  let slot = u32(buildParams.chunkCoord.w);
  let totalVerts = min(atomicLoad(&slotCounters[slot].vertCount), MAX_VERTS_PER_SLOT);
  let vIdx = gid.x;
  if (vIdx >= totalVerts) {
    return;
  }

  let v = vertexPool[slot * MAX_VERTS_PER_SLOT + vIdx];
  let pos = v.posAndAO.xyz;
  if (pos.x >= CHUNK_WORLD_SIZE || pos.y >= CHUNK_WORLD_SIZE || pos.z >= CHUNK_WORLD_SIZE) {
    return;
  }

  let nrm = v.normalAndBiome.xyz;
  let packed = bitcast<u32>(v.normalAndBiome.w);
  let b0 = packed & 0xFFu;
  if (b0 >= buildParams.extra.y) {
    return;
  }

  let seed = buildParams.extra.x;
  let densityScale = buildParams.scatter.x;
  let vx = buildParams.chunkCoord.x * i32(CHUNK_VOXELS) + i32(floor(pos.x / VOXEL_SIZE));
  let vy = buildParams.chunkCoord.y * i32(CHUNK_VOXELS) + i32(floor(pos.y / VOXEL_SIZE));
  let vz = buildParams.chunkCoord.z * i32(CHUNK_VOXELS) + i32(floor(pos.z / VOXEL_SIZE));

  // World-space clumping noise creates lush organic groves & crystal beds separated by rocky clearings
  let wxM = f32(vx) * VOXEL_SIZE;
  let wzM = f32(vz) * VOXEL_SIZE;
  let groveRaw = fbm2D(wxM * 0.026, wzM * 0.026, seed ^ 0x8F3A1123u, 2);
  let groveMask = smoothstep(-0.18, 0.52, groveRaw);
  let clumpMult = 0.08 + groveMask * 1.65;

  let h0 = hash3i(vx, vy, vz, seed ^ 0x5A17C3E9u);
  let r0 = hashToFloat01(h0);
  let bio = biomes[b0];

  // 1. Surface props (ground or ceiling) from biome's variable-length slice
  let propStart = bio.meta0.y;
  let propCount = bio.meta0.z;
  let wantGround = nrm.y > 0.54;
  let wantCeil = nrm.y < -0.45;

  if ((wantGround || wantCeil) && propCount > 0u) {
    let rulePick = propStart + (hash3i(vx, vy, vz, seed ^ 0x1F2E3D4Cu) % propCount);
    let rule = scatterRules[rulePick];
    let mode = rule.ruleMeta.y;
    let modeOk = (wantGround && mode == 0u) || (wantCeil && mode == 1u);
    if (modeOk && r0 < rule.params.x * 0.24 * densityScale * clumpMult) {
      let iSlot = atomicAdd(&slotCounters[slot].instCount, 1u);
      if (iSlot < MAX_INSTANCES_PER_SLOT) {
        let h1 = hash3i(vx, vy, vz, seed ^ 0x99887766u);
        let h2 = hash3i(vx, vy, vz, seed ^ 0x44332211u);
        // Skewed size distribution: many small/medium props + occasional dramatic hero formations
        let szT = pow(max(1e-4, hashToFloat01(h1)), 1.35);
        let scale = mix(rule.params.y * 0.8, rule.params.z * 1.15, szT);
        let yaw = hashToFloat01(h2) * 6.2831853;
        let tilt = (hashToFloat01(pcg32(h0 ^ 0x3C3Cu)) - 0.5) * 0.34;
        let phase = hashToFloat01(pcg32(h1)) * 6.2831853;
        let col = mix(rule.colorA.rgb, rule.colorB.rgb, hashToFloat01(pcg32(h2)));
        let meshId = rule.ruleMeta.x;
        let animMode = rule.ruleMeta.z;
        let packedMeta = (meshId & 0xFFu) | ((animMode & 0xFFu) << 8u) | (0u << 16u);

        let spawnPos = pos - nrm * 0.34;
        slotInstances[slot * MAX_INSTANCES_PER_SLOT + iSlot] = InstanceGpuData(
          vec4<f32>(spawnPos, scale),
          vec4<f32>(yaw, tilt, phase, bitcast<f32>(packedMeta)),
          vec4<f32>(col, rule.params.w)
        );
      }
      return;
    }
  }

  // 2. Ambient moving creatures & spores above open upward surfaces
  let ambStart = bio.meta0.w & 0xFFFFu;
  let ambCount = (bio.meta0.w >> 16u) & 0xFFFFu;
  if (nrm.y > 0.35 && ambCount > 0u) {
    let hAmb = hash3i(vx, vy, vz, seed ^ 0x71B3D5F7u);
    let rulePick = ambStart + (hAmb % ambCount);
    let rule = scatterRules[rulePick];
    let rAmb = hashToFloat01(pcg32(hAmb));
    if (rAmb < rule.params.x * 0.11 * densityScale) {
      let iSlot = atomicAdd(&slotCounters[slot].instCount, 1u);
      if (iSlot < MAX_INSTANCES_PER_SLOT) {
        let h1 = pcg32(hAmb ^ 0x13572468u);
        let h2 = pcg32(h1 ^ 0x86427531u);
        let scale = mix(rule.params.y, rule.params.z, hashToFloat01(h1));
        let yaw = hashToFloat01(h2) * 6.2831853;
        let speed = rule.colorA.w;
        let orbitR = u32(clamp(rule.colorB.w, 0.0, 255.0));
        let col = mix(rule.colorA.rgb, rule.colorB.rgb, hashToFloat01(pcg32(h2)));
        let meshId = rule.ruleMeta.x;
        let animMode = rule.ruleMeta.z;
        let packedMeta = (meshId & 0xFFu) | ((animMode & 0xFFu) << 8u) | ((orbitR & 0xFFu) << 16u);

        let lift = 3.5 + hashToFloat01(pcg32(h1 ^ 0x2222u)) * 18.0;
        let spawnPos = pos + vec3<f32>(0.0, lift, 0.0);
        slotInstances[slot * MAX_INSTANCES_PER_SLOT + iSlot] = InstanceGpuData(
          vec4<f32>(spawnPos, scale),
          vec4<f32>(yaw, speed, hashToFloat01(h0) * 6.2831853, bitcast<f32>(packedMeta)),
          vec4<f32>(col, rule.params.w)
        );
      }
    }
  }
}
`;
