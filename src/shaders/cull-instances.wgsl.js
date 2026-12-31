// Per-frame GPU Instance Culling & Per-MeshId Compaction Compute Shader.
// Transforms chunk-scattered instances + dynamic CPU entities/structures into camera-relative space,
// frustum-culls them, and compacts them into contiguous per-meshId draw buffers so ALL flora,
// structures, and creatures render in just M drawIndexedIndirect calls total.

import { COMMON_WGSL } from './common.wgsl.js';

export const CULL_INSTANCES_WGSL = /* wgsl */ `
${COMMON_WGSL}

struct ActiveChunkMeta {
  offsetRel: vec4<f32>, // xyz = (chunkCoord - originChunk) * CHUNK_WORLD_SIZE, w = unused
  info: vec4<u32>,      // x = slot, y = instCount, z = maxDistSq bits, w = unused
};

struct CullUniforms {
  chunkCount: u32,
  dynamicCount: u32,
  meshCount: u32,
  pad: u32,
  maxDist: f32,
  pad1: f32,
  pad2: f32,
  pad3: f32,
  frustumPlanes: array<vec4<f32>, 6>,
};

struct MeshIndirectAtomic {
  indexCount: u32,
  instanceCount: atomic<u32>,
  firstIndex: u32,
  baseVertex: i32,
  firstInstance: u32,
};

struct SlotCountersRead {
  vertCount: u32,
  instCount: u32,
  pad0: u32,
  pad1: u32,
};

@group(0) @binding(0) var<uniform> u: GlobalUniforms;
@group(0) @binding(1) var<uniform> cull: CullUniforms;
@group(0) @binding(2) var<storage, read> activeChunks: array<ActiveChunkMeta>;
@group(0) @binding(3) var<storage, read> slotInstances: array<InstanceGpuData>;
@group(0) @binding(4) var<storage, read> dynamicInstances: array<InstanceGpuData>;
@group(0) @binding(5) var<storage, read_write> visibleInstances: array<InstanceGpuData>;
@group(0) @binding(6) var<storage, read_write> meshIndirect: array<MeshIndirectAtomic>;
@group(0) @binding(7) var<storage, read> slotCounters: array<SlotCountersRead>;

fn inFrustum(pos: vec3<f32>, radius: f32) -> bool {
  for (var i: u32 = 0u; i < 6u; i = i + 1u) {
    let p = cull.frustumPlanes[i];
    if (dot(p.xyz, pos) + p.w < -radius) {
      return false;
    }
  }
  return true;
}

fn inShadowFrustum(pos: vec3<f32>, radius: f32) -> bool {
  let sc = u.shadowViewProj * vec4<f32>(pos, 1.0);
  // Exact world-to-NDC scales from the orthographic shadow matrix row lengths
  let sx = length(vec3<f32>(u.shadowViewProj[0].x, u.shadowViewProj[1].x, u.shadowViewProj[2].x));
  let sy = length(vec3<f32>(u.shadowViewProj[0].y, u.shadowViewProj[1].y, u.shadowViewProj[2].y));
  let sz = length(vec3<f32>(u.shadowViewProj[0].z, u.shadowViewProj[1].z, u.shadowViewProj[2].z));
  let padX = radius * sx;
  let padY = radius * sy;
  let padZ = radius * sz;
  return abs(sc.x) <= 1.0 + padX && abs(sc.y) <= 1.0 + padY && sc.z >= -padZ && sc.z <= 1.0 + padZ;
}

// Exact Cyrus-Beck segment-vs-camera-frustum test: keeps an off-camera shadow caster ONLY if its
// downwind shadow ray [a -> b] actually enters the visible camera frustum (eliminates 360-deg shadow-box bloat).
fn segmentInFrustum(a: vec3<f32>, b: vec3<f32>, radius: f32) -> bool {
  var tMin: f32 = 0.0;
  var tMax: f32 = 1.0;
  for (var i: u32 = 0u; i < 6u; i = i + 1u) {
    let p = cull.frustumPlanes[i];
    let da = dot(p.xyz, a) + p.w + radius;
    let db = dot(p.xyz, b) + p.w + radius;
    if (da < 0.0 && db < 0.0) {
      return false;
    }
    if (da < 0.0) {
      tMin = max(tMin, -da / max(db - da, 1e-5));
    } else if (db < 0.0) {
      tMax = min(tMax, da / max(da - db, 1e-5));
    }
    if (tMin > tMax) {
      return false;
    }
  }
  return true;
}

// Downwind shadow-cast unit vector (-shadowDir), extracted directly from orthographic shadowViewProj Z-row
fn shadowDownwindDir() -> vec3<f32> {
  let g = vec3<f32>(u.shadowViewProj[0].z, u.shadowViewProj[1].z, u.shadowViewProj[2].z);
  return g / max(length(g), 1e-6);
}

@compute @workgroup_size(64)
fn cullChunkInstances(@builtin(global_invocation_id) gid: vec3<u32>) {
  let chunkIdx = gid.y;
  let localIdx = gid.x;
  if (chunkIdx >= cull.chunkCount || localIdx >= MAX_INSTANCES_PER_SLOT) {
    return;
  }

  let cm = activeChunks[chunkIdx];
  let chunkFade = clamp(cm.offsetRel.w, 0.0, 1.0);
  if (chunkFade <= 0.004) {
    return;
  }
  let slot = cm.info.x;
  let instCount = min(slotCounters[slot].instCount, MAX_INSTANCES_PER_SLOT);
  if (localIdx >= instCount) {
    return;
  }

  var inst = slotInstances[slot * MAX_INSTANCES_PER_SLOT + localIdx];
  let relPos = inst.posScale.xyz + cm.offsetRel.xyz;

  // Distance cull
  let toCam = relPos - u.cameraLocal.xyz;
  let distSq = dot(toCam, toCam);
  let packedMeta = bitcast<u32>(inst.rotAndMeta.w);
  let meshId = packedMeta & 0xFFu;
  let animMode = (packedMeta >> 8u) & 0xFFu;
  let orbitR = f32((packedMeta >> 16u) & 0xFFu);
  if (meshId >= cull.meshCount) {
    return;
  }
  let maxD = cull.maxDist + orbitR;
  if (distSq > maxD * maxD) {
    return;
  }

  // Fast camera frustum check first; only test downwind shadow-ray intersection for off-camera shadow casters
  let boundR = inst.posScale.w * 5.0 + orbitR + 10.0;
  if (!inFrustum(relPos, boundR)) {
    let castsShadow = u.fogColor.w > 0.5 && animMode != 5u && animMode != 11u && animMode != 13u;
    if (!castsShadow) {
      return;
    }
    let isFlyer = (animMode == 3u || animMode == 4u || animMode == 8u);
    // Flying critters fade their shadows out completely by 135 m in instances.wgsl.js
    if (isFlyer && distSq > 135.0 * 135.0) {
      return;
    }
    let rayDir = shadowDownwindDir();
    let invSin = 1.0 / max(-rayDir.y, 0.16);
    let maxDrop = select(select(inst.posScale.w * 4.5 + 4.0, 32.0, isFlyer), 64.0, animMode == 12u);
    let maxThrow = select(32.0, 165.0, animMode == 12u || isFlyer);
    let castLen = min(maxDrop * invSin, maxThrow);
    if (!segmentInFrustum(relPos, relPos + rayDir * castLen, boundR) || !inShadowFrustum(relPos, boundR)) {
      return;
    }
  }

  if (atomicLoad(&meshIndirect[meshId].instanceCount) >= MAX_VISIBLE_PER_MESH) {
    return;
  }
  let outIdx = atomicAdd(&meshIndirect[meshId].instanceCount, 1u);
  if (outIdx >= MAX_VISIBLE_PER_MESH) {
    atomicSub(&meshIndirect[meshId].instanceCount, 1u);
    return;
  }

  inst.posScale = vec4<f32>(relPos, inst.posScale.w * chunkFade);
  visibleInstances[meshId * MAX_VISIBLE_PER_MESH + outIdx] = inst;
}

@compute @workgroup_size(64)
fn cullFarTileInstances(@builtin(global_invocation_id) gid: vec3<u32>) {
  let tileIdx = gid.y;
  let localIdx = gid.x;
  if (tileIdx >= cull.chunkCount || localIdx >= MAX_FAR_INSTANCES_PER_TILE) {
    return;
  }

  let cm = activeChunks[tileIdx];
  let tileFade = clamp(cm.offsetRel.w, 0.0, 1.0);
  if (tileFade <= 0.004) {
    return;
  }
  let slot = cm.info.x;
  let instCount = min(slotCounters[slot].instCount, MAX_FAR_INSTANCES_PER_TILE);
  if (localIdx >= instCount) {
    return;
  }

  var inst = slotInstances[slot * MAX_FAR_INSTANCES_PER_TILE + localIdx];
  let relPos = inst.posScale.xyz + cm.offsetRel.xyz;

  let packedMeta = bitcast<u32>(inst.rotAndMeta.w);
  let meshId = packedMeta & 0xFFu;
  let orbitR = f32((packedMeta >> 16u) & 0xFFu);
  if (meshId >= cull.meshCount) {
    return;
  }

  // Annulus radial bounds: skip inside 3D voxel interior and past 2x instance vista
  let toCamXZ = relPos.xz - u.cameraLocal.xz;
  let hDist = length(toCamXZ);
  let voxelEdge = u.fogParams.y;
  if (hDist < voxelEdge - 42.0 - orbitR) {
    return;
  }
  let maxD = cull.maxDist + orbitR;
  if (hDist > maxD) {
    return;
  }

  // Frustum cull at the curvature-dropped position matching far-terrain.wgsl.js
  let planetDrop = evalPlanetDrop(hDist, voxelEdge);
  let cullPos = vec3<f32>(relPos.x, relPos.y - planetDrop, relPos.z);
  let boundR = inst.posScale.w * 5.0 + orbitR + 12.0;
  if (!inFrustum(cullPos, boundR)) {
    return;
  }

  if (atomicLoad(&meshIndirect[meshId].instanceCount) >= MAX_VISIBLE_PER_MESH) {
    return;
  }
  let outIdx = atomicAdd(&meshIndirect[meshId].instanceCount, 1u);
  if (outIdx >= MAX_VISIBLE_PER_MESH) {
    atomicSub(&meshIndirect[meshId].instanceCount, 1u);
    return;
  }

  // Pack smooth tile fade-in [0..31] into bits 27..31 of packedMeta (preserves flags in bits 24..26)
  let fadeQ = u32(clamp(tileFade * 31.0 + 0.5, 0.0, 31.0));
  let outMeta = (packedMeta & 0x07FFFFFFu) | (fadeQ << 27u);
  inst.posScale = vec4<f32>(relPos, inst.posScale.w);
  inst.rotAndMeta.w = bitcast<f32>(outMeta);
  visibleInstances[meshId * MAX_VISIBLE_PER_MESH + outIdx] = inst;
}

@compute @workgroup_size(64)
fn appendDynamic(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  if (idx >= cull.dynamicCount) {
    return;
  }
  let inst = dynamicInstances[idx];
  let packedMeta = bitcast<u32>(inst.rotAndMeta.w);
  let meshId = packedMeta & 0xFFu;
  let animMode = (packedMeta >> 8u) & 0xFFu;
  if (meshId >= cull.meshCount) {
    return;
  }
  let relPos = inst.posScale.xyz;
  let toCam = relPos - u.cameraLocal.xyz;
  let hDist = length(toCam.xz);
  let planetDrop = evalPlanetDrop(hDist, u.fogParams.y);
  let cullPos = vec3<f32>(relPos.x, relPos.y - planetDrop, relPos.z);
  let boundR = inst.posScale.w * 18.0 + 10.0;
  if (!inFrustum(cullPos, boundR)) {
    let castsShadow = u.fogColor.w > 0.5 && animMode != 5u && animMode != 11u && animMode != 13u && !(animMode == 15u && inst.colorGlow.w > 3.8);
    if (!castsShadow) {
      return;
    }
    let rayDir = shadowDownwindDir();
    let invSin = 1.0 / max(-rayDir.y, 0.16);
    let maxDrop = select(68.0, inst.posScale.w * 14.0 + 12.0, animMode == 0u || animMode == 15u);
    let castLen = min(maxDrop * invSin, 165.0);
    if (!segmentInFrustum(cullPos, cullPos + rayDir * castLen, boundR) || !inShadowFrustum(cullPos, boundR)) {
      return;
    }
  }
  if (atomicLoad(&meshIndirect[meshId].instanceCount) >= MAX_VISIBLE_PER_MESH) {
    return;
  }
  let outIdx = atomicAdd(&meshIndirect[meshId].instanceCount, 1u);
  if (outIdx >= MAX_VISIBLE_PER_MESH) {
    atomicSub(&meshIndirect[meshId].instanceCount, 1u);
    return;
  }
  visibleInstances[meshId * MAX_VISIBLE_PER_MESH + outIdx] = inst;
}
`;
