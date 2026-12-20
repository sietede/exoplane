// Fixed-Capacity Local GPU Chunk Pool & Streaming Manager.
// Pre-allocates a fixed number of GPU slots upfront; chunks leaving R_evict recycle their
// slots cleanly into the free list => flat VRAM forever, zero runtime buffer allocations.

import {
  CHUNK_VOXELS,
  DENSITY_GRID,
  CELL_GRID,
  CHUNK_WORLD_SIZE,
  MIN_CHUNK_Y,
  MAX_CHUNK_Y,
  MAX_VERTS_PER_SLOT,
  MAX_INDICES_PER_SLOT,
  MAX_INSTANCES_PER_SLOT,
} from '../config.js';
import { evalMacroHeight } from './density.js';
import { CHUNK_DENSITY_WGSL } from '../shaders/chunk-density.wgsl.js';
import { CHUNK_SURFACENETS_WGSL } from '../shaders/chunk-surfacenets.wgsl.js';
import { CHUNK_SCATTER_WGSL } from '../shaders/chunk-scatter.wgsl.js';

const MAX_CHUNKS_PER_FRAME = 8;
const UNIFORM_ALIGN = 256; // WebGPU minUniformBufferOffsetAlignment

function chunkKey(cx, cy, cz) {
  return `${cx},${cy},${cz}`;
}

export class ChunkPool {
  constructor(device, preset, biomeGpuBuffer, ruleGpuBuffer, biomeCount, ruleCount) {
    this.device = device;
    this.preset = preset;
    this.biomeGpuBuffer = biomeGpuBuffer;
    this.ruleGpuBuffer = ruleGpuBuffer;
    this.biomeCount = biomeCount;
    this.ruleCount = ruleCount;

    this.maxSlots = preset.maxSlots;
    this.loadRadius = preset.loadRadiusChunks;
    this.evictRadius = preset.evictRadiusChunks;
    this.chunksPerFrame = preset.chunksPerFrame;
    this.scatterDensityScale = preset.scatterDensityScale;

    this.freeSlots = [];
    for (let i = this.maxSlots - 1; i >= 0; i--) {
      this.freeSlots.push(i);
    }

    // Active chunks map: key -> { cx, cy, cz, slot, ready }
    this.active = new Map();
    // Known empty chunks (pure sky or pure bedrock) occupying 0 GPU slots
    this.emptySet = new Set();
    // Telemetry
    this.recycledCount = 0;
    this.totalGenerated = 0;
    this._everUsedSlots = new Set();
    this._lastPlayerColKey = '';
    this._pendingQueue = [];

    this._createBuffers();
    this._createPipelines();
  }

  _createBuffers() {
    const dev = this.device;

    // 1. Big pre-allocated contiguous terrain vertex pool (32 bytes / vertex)
    this.vertexPoolBuffer = dev.createBuffer({
      label: 'chunk-vertex-pool',
      size: this.maxSlots * MAX_VERTS_PER_SLOT * 32,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.VERTEX,
    });

    // 2. Big pre-allocated contiguous terrain index pool (4 bytes / u32 index)
    this.indexPoolBuffer = dev.createBuffer({
      label: 'chunk-index-pool',
      size: this.maxSlots * MAX_INDICES_PER_SLOT * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.INDEX,
    });

    // 3. Per-slot DrawIndexedIndirectArgs (5 x u32 = 20 bytes / slot)
    this.terrainIndirectBuffer = dev.createBuffer({
      label: 'terrain-indirect-args',
      size: this.maxSlots * 20,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_DST,
    });

    // 4. Per-slot atomic counters (vertCount, instCount, pad0, pad1 = 16 bytes / slot)
    this.slotCountersBuffer = dev.createBuffer({
      label: 'slot-counters',
      size: this.maxSlots * 16,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });

    // 5. Per-slot scattered instances pool (48 bytes / instance)
    this.slotInstancesBuffer = dev.createBuffer({
      label: 'slot-instances-pool',
      size: this.maxSlots * MAX_INSTANCES_PER_SLOT * 48,
      usage: GPUBufferUsage.STORAGE,
    });

    // 6. Per-slot dynamic uniform buffer for rendering chunk offsets (256 bytes aligned per slot)
    this.chunkDrawUniformBuffer = dev.createBuffer({
      label: 'chunk-draw-uniforms',
      size: this.maxSlots * UNIFORM_ALIGN,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this._chunkDrawCpu = new ArrayBuffer(this.maxSlots * UNIFORM_ALIGN);
    this._chunkDrawF32 = new Float32Array(this._chunkDrawCpu);
    this._chunkDrawI32 = new Int32Array(this._chunkDrawCpu);

    // 7. Shared scratch buffers for sequential compute builds within a frame
    this.densityScratchBuffer = dev.createBuffer({
      label: 'density-scratch',
      size: DENSITY_GRID * DENSITY_GRID * DENSITY_GRID * 8,
      usage: GPUBufferUsage.STORAGE,
    });
    this.cellVertTableBuffer = dev.createBuffer({
      label: 'cell-vert-table',
      size: CELL_GRID * CELL_GRID * CELL_GRID * 4,
      usage: GPUBufferUsage.STORAGE,
    });

    // 8. Ring of ChunkBuildParams uniforms (up to MAX_CHUNKS_PER_FRAME builds per frame)
    this.buildParamsBuffer = dev.createBuffer({
      label: 'chunk-build-params',
      size: MAX_CHUNKS_PER_FRAME * UNIFORM_ALIGN,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this._buildParamsCpu = new ArrayBuffer(MAX_CHUNKS_PER_FRAME * UNIFORM_ALIGN);
    this._buildParamsI32 = new Int32Array(this._buildParamsCpu);
    this._buildParamsU32 = new Uint32Array(this._buildParamsCpu);
    this._buildParamsF32 = new Float32Array(this._buildParamsCpu);

    // Initialize indirect args & counters to zero
    this._zeroAllSlotHeaders();
  }

  _zeroAllSlotHeaders() {
    const indirectInit = new Int32Array(this.maxSlots * 5);
    for (let s = 0; s < this.maxSlots; s++) {
      indirectInit[s * 5 + 0] = 0; // indexCount
      indirectInit[s * 5 + 1] = 1; // instanceCount
      indirectInit[s * 5 + 2] = s * MAX_INDICES_PER_SLOT; // firstIndex
      indirectInit[s * 5 + 3] = s * MAX_VERTS_PER_SLOT;   // baseVertex
      indirectInit[s * 5 + 4] = 0; // firstInstance (always 0 for max WebGPU portability)
    }
    this.device.queue.writeBuffer(this.terrainIndirectBuffer, 0, indirectInit);
    this.device.queue.writeBuffer(this.slotCountersBuffer, 0, new Uint32Array(this.maxSlots * 4));
  }

  _createPipelines() {
    const dev = this.device;

    // Pass 1: Density Compute
    const densityMod = dev.createShaderModule({ label: 'chunk-density', code: CHUNK_DENSITY_WGSL });
    const densityBGL = dev.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
      ],
    });
    this.densityPipeline = dev.createComputePipeline({
      label: 'density-pipeline',
      layout: dev.createPipelineLayout({ bindGroupLayouts: [densityBGL] }),
      compute: { module: densityMod, entryPoint: 'main' },
    });
    this.densityBG = dev.createBindGroup({
      layout: densityBGL,
      entries: [
        { binding: 0, resource: { buffer: this.buildParamsBuffer, size: 48 } },
        { binding: 1, resource: { buffer: this.biomeGpuBuffer } },
        { binding: 2, resource: { buffer: this.densityScratchBuffer } },
      ],
    });

    // Passes 2 & 3: Surface Nets (6 storage buffers — within WebGPU's 8-per-stage default limit)
    const netsMod = dev.createShaderModule({ label: 'chunk-surfacenets', code: CHUNK_SURFACENETS_WGSL });
    const netsBGL = dev.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 6, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
      ],
    });
    const netsPL = dev.createPipelineLayout({ bindGroupLayouts: [netsBGL] });
    this.buildVertsPipeline = dev.createComputePipeline({
      label: 'sn-verts-pipeline',
      layout: netsPL,
      compute: { module: netsMod, entryPoint: 'buildVertices' },
    });
    this.buildQuadsPipeline = dev.createComputePipeline({
      label: 'sn-quads-pipeline',
      layout: netsPL,
      compute: { module: netsMod, entryPoint: 'buildQuads' },
    });
    this.netsBG = dev.createBindGroup({
      layout: netsBGL,
      entries: [
        { binding: 0, resource: { buffer: this.buildParamsBuffer, size: 48 } },
        { binding: 1, resource: { buffer: this.densityScratchBuffer } },
        { binding: 2, resource: { buffer: this.cellVertTableBuffer } },
        { binding: 3, resource: { buffer: this.vertexPoolBuffer } },
        { binding: 4, resource: { buffer: this.indexPoolBuffer } },
        { binding: 5, resource: { buffer: this.terrainIndirectBuffer } },
        { binding: 6, resource: { buffer: this.slotCountersBuffer } },
      ],
    });

    // Pass 4: GPU Prop & Ambient Life Scattering (5 storage buffers)
    const scatterMod = dev.createShaderModule({ label: 'chunk-scatter', code: CHUNK_SCATTER_WGSL });
    const scatterBGL = dev.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
      ],
    });
    this.scatterPipeline = dev.createComputePipeline({
      label: 'sn-scatter-pipeline',
      layout: dev.createPipelineLayout({ bindGroupLayouts: [scatterBGL] }),
      compute: { module: scatterMod, entryPoint: 'scatterProps' },
    });
    this.scatterBG = dev.createBindGroup({
      layout: scatterBGL,
      entries: [
        { binding: 0, resource: { buffer: this.buildParamsBuffer, size: 48 } },
        { binding: 1, resource: { buffer: this.biomeGpuBuffer } },
        { binding: 2, resource: { buffer: this.ruleGpuBuffer } },
        { binding: 3, resource: { buffer: this.vertexPoolBuffer } },
        { binding: 4, resource: { buffer: this.slotCountersBuffer } },
        { binding: 5, resource: { buffer: this.slotInstancesBuffer } },
      ],
    });
  }

  destroy() {
    this.vertexPoolBuffer.destroy();
    this.indexPoolBuffer.destroy();
    this.terrainIndirectBuffer.destroy();
    this.slotCountersBuffer.destroy();
    this.slotInstancesBuffer.destroy();
    this.chunkDrawUniformBuffer.destroy();
    this.densityScratchBuffer.destroy();
    this.cellVertTableBuffer.destroy();
    this.buildParamsBuffer.destroy();
  }

  // Reset entire world (e.g. when switching World Seed)
  reset() {
    this.active.clear();
    this.emptySet.clear();
    this._pendingQueue.length = 0;
    this.freeSlots.length = 0;
    for (let i = this.maxSlots - 1; i >= 0; i--) {
      this.freeSlots.push(i);
    }
    this._everUsedSlots.clear();
    this.recycledCount = 0;
    this._lastPlayerColKey = '';
    this._zeroAllSlotHeaders();
  }

  // Fast conservative CPU sky/bedrock skip so completely empty chunks never waste GPU slots
  _isChunkObviouslyEmpty(cx, cy, cz, seed, distSqFromPlayer = 0, playerChunkY = 0) {
    const minY = cy * CHUNK_WORLD_SIZE;
    const maxY = (cy + 1) * CHUNK_WORLD_SIZE;
    if (maxY < -42.0) return true; // strictly solid bedrock
    if (minY > 144.0) return true; // strictly open sky

    // Sample macro height at chunk center + 4 corners
    const x0 = cx * CHUNK_WORLD_SIZE;
    const z0 = cz * CHUNK_WORLD_SIZE;
    const x1 = x0 + CHUNK_WORLD_SIZE;
    const z1 = z0 + CHUNK_WORLD_SIZE;
    const xm = x0 + CHUNK_WORLD_SIZE * 0.5;
    const zm = z0 + CHUNK_WORLD_SIZE * 0.5;

    const h0 = evalMacroHeight(x0, z0, seed).height;
    const h1 = evalMacroHeight(x1, z0, seed).height;
    const h2 = evalMacroHeight(x0, z1, seed).height;
    const h3 = evalMacroHeight(x1, z1, seed).height;
    const hm = evalMacroHeight(xm, zm, seed).height;
    const hMax = Math.max(h0, h1, h2, h3, hm);
    const hMin = Math.min(h0, h1, h2, h3, hm);

    // Pure open air above highest nearby ridge/spire (generous +26 m margin for 3D overhangs)
    if (minY > hMax + 26.0) return true;

    // When flying above ground, skip deep buried underground chunks (cy < 0) far away (> ~170 m)
    // whose surface never dips near sea level — saves ~40% of GPU slots for outer surface vistas!
    if (cy < 0 && playerChunkY >= 0 && distSqFromPlayer > 12 && hMin > 6.0) return true;

    return false;
  }

  // Update active streaming bubble, evict/recycle far slots, and dispatch up to N chunk builds
  update(encoder, playerChunkX, playerChunkY, playerChunkZ, forwardDir, seed, boostBudget = false) {
    const evictSq = this.evictRadius * this.evictRadius;

    // 1. Evict chunks outside hysteresis radius R_evict and return slots to the free pool
    for (const [key, entry] of this.active) {
      const dx = entry.cx - playerChunkX;
      const dz = entry.cz - playerChunkZ;
      if (dx * dx + dz * dz > evictSq) {
        this.active.delete(key);
        this.freeSlots.push(entry.slot);
      }
    }

    // Prune emptySet cache lazily when player changes column
    const colKey = `${playerChunkX},${playerChunkY},${playerChunkZ}`;
    if (colKey !== this._lastPlayerColKey || this._pendingQueue.length === 0) {
      this._lastPlayerColKey = colKey;
      if (this.emptySet.size > 4000) this.emptySet.clear();

      // Build prioritized queue of missing chunks inside R_load
      const r = this.loadRadius;
      const rSq = r * r;
      const queue = [];
      const fx = forwardDir[0], fz = forwardDir[2];

      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          const d2 = dx * dx + dz * dz;
          if (d2 > rSq) continue;
          const cx = playerChunkX + dx;
          const cz = playerChunkZ + dz;
          // Bias toward chunks in front of camera
          const dist = Math.sqrt(d2) || 1.0;
          const ahead = (dx * fx + dz * fz) / dist;
          const dirWeight = ahead > 0.15 ? 0.45 : (ahead > -0.25 ? 0.85 : 1.25);

          for (let cy = MIN_CHUNK_Y; cy <= MAX_CHUNK_Y; cy++) {
            const k = chunkKey(cx, cy, cz);
            if (this.active.has(k) || this.emptySet.has(k)) continue;
            const dy = (cy - Math.max(MIN_CHUNK_Y, Math.min(MAX_CHUNK_Y, playerChunkY)));
            // Prioritize visible surface layers (cy >= 0) ahead of deep subterranean caves when above ground
            const cavePenalty = (cy < 0 && playerChunkY >= 0) ? 14.0 : 0.0;
            const prio = (d2 + dy * dy * 0.6 + cavePenalty) * dirWeight;
            queue.push({ cx, cy, cz, key: k, prio, d2 });
          }
        }
      }
      queue.sort((a, b) => a.prio - b.prio);
      this._pendingQueue = queue;
    }

    // 2. Dispatch GPU generation for up to `budget` chunks this frame
    const budget = Math.min(MAX_CHUNKS_PER_FRAME, boostBudget ? MAX_CHUNKS_PER_FRAME : this.chunksPerFrame);
    const toBuild = [];

    while (toBuild.length < budget && this._pendingQueue.length > 0 && this.freeSlots.length > 0) {
      const item = this._pendingQueue.shift();
      if (this.active.has(item.key) || this.emptySet.has(item.key)) continue;

      if (this._isChunkObviouslyEmpty(item.cx, item.cy, item.cz, seed, item.d2, playerChunkY)) {
        if (item.cy >= 0) this.emptySet.add(item.key);
        continue;
      }

      const slot = this.freeSlots.pop();
      if (this._everUsedSlots.has(slot)) {
        this.recycledCount++;
      } else {
        this._everUsedSlots.add(slot);
      }
      this.totalGenerated++;

      const entry = { cx: item.cx, cy: item.cy, cz: item.cz, slot };
      this.active.set(item.key, entry);
      toBuild.push(entry);
    }

    if (toBuild.length === 0) return;

    // 3. Reset indirect/counter headers & upload buildParams for each chunk being built
    const zeroCounter = new Uint32Array([0, 0, 0, 0]);
    for (let i = 0; i < toBuild.length; i++) {
      const e = toBuild[i];
      const s = e.slot;
      const indirectReset = new Int32Array([
        0, 1, s * MAX_INDICES_PER_SLOT, s * MAX_VERTS_PER_SLOT, 0,
      ]);
      this.device.queue.writeBuffer(this.terrainIndirectBuffer, s * 20, indirectReset);
      this.device.queue.writeBuffer(this.slotCountersBuffer, s * 16, zeroCounter);

      const base = (i * UNIFORM_ALIGN) / 4;
      this._buildParamsI32[base + 0] = e.cx;
      this._buildParamsI32[base + 1] = e.cy;
      this._buildParamsI32[base + 2] = e.cz;
      this._buildParamsI32[base + 3] = s;
      this._buildParamsU32[base + 4] = seed >>> 0;
      this._buildParamsU32[base + 5] = this.biomeCount >>> 0;
      this._buildParamsU32[base + 6] = this.ruleCount >>> 0;
      this._buildParamsU32[base + 7] = 0;
      this._buildParamsF32[base + 8] = this.scatterDensityScale;
    }
    this.device.queue.writeBuffer(
      this.buildParamsBuffer,
      0,
      this._buildParamsCpu,
      0,
      toBuild.length * UNIFORM_ALIGN
    );

    // 4. Encode all 4 compute passes sequentially per chunk (reusing scratch buffers safely)
    const pass = encoder.beginComputePass({ label: 'chunk-gen-pass' });
    const densityGroups = Math.ceil(DENSITY_GRID / 4); // 9
    const vertGroups = Math.ceil(CELL_GRID / 4);       // 9
    const quadGroups = Math.ceil(CHUNK_VOXELS / 4);    // 8
    const scatterGroups = Math.ceil(MAX_VERTS_PER_SLOT / 64); // 128

    for (let i = 0; i < toBuild.length; i++) {
      const dynOff = i * UNIFORM_ALIGN;

      pass.setPipeline(this.densityPipeline);
      pass.setBindGroup(0, this.densityBG, [dynOff]);
      pass.dispatchWorkgroups(densityGroups, densityGroups, densityGroups);

      pass.setPipeline(this.buildVertsPipeline);
      pass.setBindGroup(0, this.netsBG, [dynOff]);
      pass.dispatchWorkgroups(vertGroups, vertGroups, vertGroups);

      pass.setPipeline(this.buildQuadsPipeline);
      pass.setBindGroup(0, this.netsBG, [dynOff]);
      pass.dispatchWorkgroups(quadGroups, quadGroups, quadGroups);

      pass.setPipeline(this.scatterPipeline);
      pass.setBindGroup(0, this.scatterBG, [dynOff]);
      pass.dispatchWorkgroups(scatterGroups, 1, 1);
    }
    pass.end();
  }

  // Update per-slot camera-relative draw uniforms & return frustum-culled active chunk list
  prepareDrawList(originChunkX, originChunkY, originChunkZ, frustumPlanes) {
    const visible = [];
    const shadowVisible = [];

    for (const entry of this.active.values()) {
      const ox = (entry.cx - originChunkX) * CHUNK_WORLD_SIZE;
      const oy = (entry.cy - originChunkY) * CHUNK_WORLD_SIZE;
      const oz = (entry.cz - originChunkZ) * CHUNK_WORLD_SIZE;

      const base = (entry.slot * UNIFORM_ALIGN) / 4;
      this._chunkDrawF32[base + 0] = ox;
      this._chunkDrawF32[base + 1] = oy;
      this._chunkDrawF32[base + 2] = oz;
      this._chunkDrawF32[base + 3] = entry.cy * CHUNK_WORLD_SIZE;
      this._chunkDrawI32[base + 4] = entry.cx;
      this._chunkDrawI32[base + 5] = entry.cy;
      this._chunkDrawI32[base + 6] = entry.cz;
      this._chunkDrawI32[base + 7] = entry.slot;

      // Bounding sphere center & radius for chunk (half-diag ≈ 41.6 m)
      const cx = ox + CHUNK_WORLD_SIZE * 0.5;
      const cy = oy + CHUNK_WORLD_SIZE * 0.5;
      const cz = oz + CHUNK_WORLD_SIZE * 0.5;

      // Shadow caster inclusion (within ~195 m horizontally of camera origin)
      if (cx * cx + cz * cz < 195.0 * 195.0) {
        shadowVisible.push(entry);
      }

      if (sphereInFrustum(cx, cy, cz, 44.0, frustumPlanes)) {
        visible.push({ ...entry, ox, oy, oz });
      }
    }

    if (this.active.size > 0) {
      this.device.queue.writeBuffer(this.chunkDrawUniformBuffer, 0, this._chunkDrawCpu);
    }

    return { visible, shadowVisible };
  }
}

function sphereInFrustum(x, y, z, r, planes) {
  for (let i = 0; i < 6; i++) {
    const p = planes[i];
    if (p[0] * x + p[1] * y + p[2] * z + p[3] < -r) {
      return false;
    }
  }
  return true;
}
