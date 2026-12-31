// Fixed-Capacity Local GPU Chunk Pool & Forward-Shifted ("Headlight") Streaming Manager.
// Pre-allocates a fixed number of GPU slots upfront; shifts the 3D loading bubble ahead of the
// camera (enabled by bounded turn & flight speed), steals farthest-behind slots if ever full,
// and tracks per-chunk smooth spawn fade-in => zero slot starvation, flat VRAM, zero pop-in.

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

const MAX_CHUNKS_PER_FRAME = 12;
const UNIFORM_ALIGN = 256; // WebGPU minUniformBufferOffsetAlignment
const CHUNK_FADE_DURATION = 0.65; // seconds for smooth newly-built chunk dissolve
const FAR_CLEAR_DURATION = 0.30;  // seconds to dissolve tucked far-terrain once a chunk is 100% opaque

function chunkKey(cx, cy, cz) {
  return `${cx},${cy},${cz}`;
}

function segmentInFrustum(ax, ay, az, bx, by, bz, radius, planes) {
  let tMin = 0.0;
  let tMax = 1.0;
  for (let i = 0; i < 6; i++) {
    const p = planes[i];
    const da = p[0] * ax + p[1] * ay + p[2] * az + p[3] + radius;
    const db = p[0] * bx + p[1] * by + p[2] * bz + p[3] + radius;
    if (da < 0.0 && db < 0.0) return false;
    if (da < 0.0) {
      tMin = Math.max(tMin, -da / Math.max(db - da, 1e-5));
    } else if (db < 0.0) {
      tMax = Math.min(tMax, da / Math.max(da - db, 1e-5));
    }
    if (tMin > tMax) return false;
  }
  return true;
}

export class ChunkPool {
  constructor(device, qualityPreset, viewDistPreset, biomeGpuBuffer, ruleGpuBuffer, biomeCount, ruleCount, effectGpuBuffer, effectCount, ecologyMode = 'region') {
    this.device = device;
    this.qualityPreset = qualityPreset;
    this.viewDistPreset = viewDistPreset;
    this.biomeGpuBuffer = biomeGpuBuffer;
    this.ruleGpuBuffer = ruleGpuBuffer;
    this.biomeCount = biomeCount;
    this.ruleCount = ruleCount;
    this.effectGpuBuffer = effectGpuBuffer;
    this.effectCount = effectCount;
    this.ecologyMode = ecologyMode;

    this.maxSlots = viewDistPreset.maxSlots;
    this.loadRadius = viewDistPreset.loadRadiusChunks;
    this.evictRadius = viewDistPreset.evictRadiusChunks;
    this.leadChunks = viewDistPreset.leadChunks;
    this.chunksPerFrame = qualityPreset.chunksPerFrame;
    this.scatterDensityScale = qualityPreset.scatterDensityScale;

    this.freeSlots = [];
    for (let i = this.maxSlots - 1; i >= 0; i--) {
      this.freeSlots.push(i);
    }

    // Active chunks map: key -> { cx, cy, cz, slot, fade, farClear, hasWater }
    this.active = new Map();
    // Known empty chunks (pure sky or pure bedrock) occupying 0 GPU slots
    this.emptySet = new Set();
    // Cached per-(cx, cz) 5-point macro height bounds { hMin, hMax } shared by chunk bounds & coverage mask
    this._colHeightBounds = new Map();
    // Scratch buffers for 32x32 loaded-column coverage grid (zero per-frame GC allocations)
    this._colMask = new Uint8Array(32 * 32);
    this._colMinClearSurf = new Float32Array(32 * 32);
    this._colMinClearSub = new Float32Array(32 * 32);
    // Telemetry
    this.recycledCount = 0;
    this.totalGenerated = 0;
    this._everUsedSlots = new Set();
    this._lastQueueKey = '';
    this._lastQueueFwdX = 0;
    this._lastQueueFwdZ = -1;
    this._leadDirX = 0;
    this._leadDirZ = -1;
    this._leadInitialized = false;
    this._pendingQueue = [];
    this._queueStalled = false;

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

    // 6. Per-slot dynamic uniform buffer for rendering chunk offsets + fade (256 bytes aligned per slot)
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
    this.columnCacheBuffer = dev.createBuffer({
      label: 'column-cache-2d',
      size: DENSITY_GRID * DENSITY_GRID * 96,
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

    // Pass 0 & 1: 2D Column Cache + 3D Density Compute (4 storage buffers)
    const densityMod = dev.createShaderModule({ label: 'chunk-density', code: CHUNK_DENSITY_WGSL });
    const densityBGL = dev.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
      ],
    });
    const densityPL = dev.createPipelineLayout({ bindGroupLayouts: [densityBGL] });
    this.columnsPipeline = dev.createComputePipeline({
      label: 'columns-pipeline',
      layout: densityPL,
      compute: { module: densityMod, entryPoint: 'buildColumns' },
    });
    this.densityPipeline = dev.createComputePipeline({
      label: 'density-pipeline',
      layout: densityPL,
      compute: { module: densityMod, entryPoint: 'main' },
    });
    this.densityBG = dev.createBindGroup({
      layout: densityBGL,
      entries: [
        { binding: 0, resource: { buffer: this.buildParamsBuffer, size: 48 } },
        { binding: 1, resource: { buffer: this.biomeGpuBuffer } },
        { binding: 2, resource: { buffer: this.densityScratchBuffer } },
        { binding: 3, resource: { buffer: this.columnCacheBuffer } },
        { binding: 4, resource: { buffer: this.effectGpuBuffer } },
      ],
    });

    // Passes 2 & 3: Surface Nets (7 storage buffers — within WebGPU's 8-per-stage default limit)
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
        { binding: 7, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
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
        { binding: 7, resource: { buffer: this.columnCacheBuffer } },
      ],
    });

    // Pass 4: GPU Prop & Ambient Life Scattering (6 storage buffers — within WebGPU's 8-per-stage default limit)
    const scatterMod = dev.createShaderModule({ label: 'chunk-scatter', code: CHUNK_SCATTER_WGSL });
    const scatterBGL = dev.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 6, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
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
        { binding: 6, resource: { buffer: this.effectGpuBuffer } },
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
    this.columnCacheBuffer.destroy();
    this.cellVertTableBuffer.destroy();
    this.buildParamsBuffer.destroy();
  }

  // Reset entire world (e.g. when switching World Seed)
  reset() {
    this.active.clear();
    this.emptySet.clear();
    this._colHeightBounds.clear();
    this._pendingQueue.length = 0;
    this.freeSlots.length = 0;
    for (let i = this.maxSlots - 1; i >= 0; i--) {
      this.freeSlots.push(i);
    }
    this._everUsedSlots.clear();
    this.recycledCount = 0;
    this._lastQueueKey = '';
    this._leadInitialized = false;
    this._queueStalled = false;
    this._zeroAllSlotHeaders();
  }

  // Cached 5-point macro height bounds { hMin, hMax } per horizontal (cx, cz) chunk column
  _getColumnHeightBounds(cx, cz, seed) {
    const key = `${cx},${cz}`;
    const cached = this._colHeightBounds.get(key);
    if (cached) return cached;

    if (this._colHeightBounds.size > 4096) {
      this._colHeightBounds.clear();
    }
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
    const bounds = {
      hMin: Math.min(h0, h1, h2, h3, hm),
      hMax: Math.max(h0, h1, h2, h3, hm),
    };
    this._colHeightBounds.set(key, bounds);
    return bounds;
  }

  // Fast conservative CPU sky/bedrock skip + water-presence probe (returns { empty, hasWater })
  _inspectChunkBounds(cx, cy, cz, seed, distSqFromPlayer = 0, playerChunkY = 0) {
    const minY = cy * CHUNK_WORLD_SIZE;
    const maxY = (cy + 1) * CHUNK_WORLD_SIZE;
    if (maxY < -42.0) return { empty: true, hasWater: false }; // strictly solid bedrock
    if (minY > 144.0) return { empty: true, hasWater: false }; // strictly open sky

    const { hMin, hMax } = this._getColumnHeightBounds(cx, cz, seed);

    // Pure open air above highest nearby ridge/spire (generous +26 m margin for 3D overhangs)
    if (minY > hMax + 26.0) return { empty: true, hasWater: false };

    // When flying above ground, skip deep buried underground chunks (cy < 0) far away (> ~145 m)
    // whose surface stays well above sea level — saves GPU slots while keeping shallow ponds & coastlines intact!
    if (cy < 0 && playerChunkY >= 0 && distSqFromPlayer > 9.0 && hMin > 10.0) {
      return { empty: true, hasWater: false };
    }

    return { empty: false, hasWater: hMin < 2.5 };
  }

  // Canonical chunk priority (lower = more valuable / keep, higher = less valuable / steal first).
  // Shared identically by both build queue ordering and slot stealing so the active set has a
  // strict Lyapunov potential (zero ping-pong thrashing when the pool is full).
  _chunkPriority(cx, cy, cz, playerChunkX, playerChunkY, playerChunkZ, centerX, centerZ, hx, hz) {
    const pdx = cx - playerChunkX;
    const pdz = cz - playerChunkZ;
    const pd2 = pdx * pdx + pdz * pdz;
    const pDist = Math.sqrt(pd2) || 1.0;
    const ahead = (pdx * hx + pdz * hz) / pDist;
    // Prioritize visible forward cone strongly so mountains ahead are ALWAYS built before entering fog
    const dirWeight = ahead > 0.35 ? 0.30 : (ahead > -0.10 ? 0.72 : 1.55);
    const dy = cy - Math.max(MIN_CHUNK_Y, Math.min(MAX_CHUNK_Y, playerChunkY));
    const cavePenalty = (cy < 0 && playerChunkY >= 0 && pd2 > 9.0) ? 16.0 : 0.0;
    // Chunks lingering outside loadRadius (in the eviction hysteresis ring) are always recycled first
    const cdx = cx - centerX;
    const cdz = cz - centerZ;
    const cd2 = cdx * cdx + cdz * cdz;
    const rSq = this.loadRadius * this.loadRadius;
    const outBonus = cd2 > rSq ? (200.0 + (cd2 - rSq)) : 0.0;
    return (pd2 + dy * dy * 0.35 + cavePenalty) * dirWeight + outBonus;
  }

  // Steal the single least-valuable slot (highest priority score) when pool is full.
  // Never steals immediate player-shell chunks or any slot already reserved in the current frame's build batch.
  _stealLeastValuableSlot(centerX, centerZ, playerChunkX, playerChunkY, playerChunkZ, hx, hz, incomingPrio, reservedSlots) {
    let bestKey = null;
    let bestEntry = null;
    let bestScore = -1;

    for (const [key, entry] of this.active) {
      if (reservedSlots && reservedSlots.has(entry.slot)) continue;
      const pdx = entry.cx - playerChunkX;
      const pdz = entry.cz - playerChunkZ;
      const pd2 = pdx * pdx + pdz * pdz;
      // Never steal chunks immediately around the player (protects collision & near view)
      if (pd2 < 6.25) continue;

      const score = this._chunkPriority(
        entry.cx, entry.cy, entry.cz,
        playerChunkX, playerChunkY, playerChunkZ,
        centerX, centerZ, hx, hz
      );

      if (score > bestScore) {
        bestScore = score;
        bestKey = key;
        bestEntry = entry;
      }
    }

    // Only steal if victim is strictly less valuable in the exact same metric (prevents thrashing)
    if (!bestEntry || bestScore < incomingPrio + 4.0) {
      return -1;
    }
    this.active.delete(bestKey);
    return bestEntry.slot;
  }

  // Update forward-shifted streaming bubble, recycle far slots, and dispatch up to N chunk builds
  update(encoder, playerChunkX, playerChunkY, playerChunkZ, forwardDir, seed, dt = 0.016, boostBudget = false) {
    // 0. Smooth horizontal heading for the forward-shifted ("headlight") loading circle
    const fLen = Math.hypot(forwardDir[0], forwardDir[2]);
    let hx = this._leadDirX;
    let hz = this._leadDirZ;
    if (fLen > 0.05) {
      hx = forwardDir[0] / fLen;
      hz = forwardDir[2] / fLen;
    }
    if (!this._leadInitialized) {
      this._leadDirX = hx;
      this._leadDirZ = hz;
      this._leadInitialized = true;
    } else {
      const followAlpha = 1.0 - Math.exp(-3.8 * Math.min(0.1, dt));
      this._leadDirX += (hx - this._leadDirX) * followAlpha;
      this._leadDirZ += (hz - this._leadDirZ) * followAlpha;
      const lLen = Math.hypot(this._leadDirX, this._leadDirZ) || 1.0;
      this._leadDirX /= lLen;
      this._leadDirZ /= lLen;
    }

    const centerX = playerChunkX + this._leadDirX * this.leadChunks;
    const centerZ = playerChunkZ + this._leadDirZ * this.leadChunks;
    const evictSq = this.evictRadius * this.evictRadius;

    // 1. Evict chunks outside hysteresis circle centered on (centerX, centerZ)
    for (const [key, entry] of this.active) {
      const pdx = entry.cx - playerChunkX;
      const pdz = entry.cz - playerChunkZ;
      if (pdx * pdx + pdz * pdz <= 5.0) continue; // always keep immediate 2.2-chunk player shell
      const cdx = entry.cx - centerX;
      const cdz = entry.cz - centerZ;
      if (cdx * cdx + cdz * cdz > evictSq) {
        this.active.delete(key);
        this.freeSlots.push(entry.slot);
      }
    }

    // 2. Rebuild prioritized queue whenever player moves, headlight center shifts, or heading turns > ~14 deg
    const qKey = `${playerChunkX},${playerChunkY},${playerChunkZ}|${Math.round(centerX * 2)},${Math.round(centerZ * 2)}`;
    const fwdDot = hx * this._lastQueueFwdX + hz * this._lastQueueFwdZ;
    const turnedEnough = fwdDot < 0.97;
    if (qKey !== this._lastQueueKey || turnedEnough || this.freeSlots.length > 0) {
      this._queueStalled = false;
    }

    if (qKey !== this._lastQueueKey || turnedEnough || (!this._queueStalled && this._pendingQueue.length === 0)) {
      this._lastQueueKey = qKey;
      this._lastQueueFwdX = hx;
      this._lastQueueFwdZ = hz;
      if (this.emptySet.size > 5000) this.emptySet.clear();

      const r = this.loadRadius;
      const rSq = r * r;
      const minCX = Math.floor(centerX - r);
      const maxCX = Math.ceil(centerX + r);
      const minCZ = Math.floor(centerZ - r);
      const maxCZ = Math.ceil(centerZ + r);
      const queue = [];

      for (let cz = minCZ; cz <= maxCZ; cz++) {
        for (let cx = minCX; cx <= maxCX; cx++) {
          const cdx = cx - centerX;
          const cdz = cz - centerZ;
          if (cdx * cdx + cdz * cdz > rSq) continue;

          const pdx = cx - playerChunkX;
          const pdz = cz - playerChunkZ;
          const pd2 = pdx * pdx + pdz * pdz;

          for (let cy = MIN_CHUNK_Y; cy <= MAX_CHUNK_Y; cy++) {
            const k = chunkKey(cx, cy, cz);
            if (this.active.has(k) || this.emptySet.has(k)) continue;
            const prio = this._chunkPriority(
              cx, cy, cz, playerChunkX, playerChunkY, playerChunkZ, centerX, centerZ, hx, hz
            );
            queue.push({ cx, cy, cz, key: k, prio, d2: pd2 });
          }
        }
      }
      queue.sort((a, b) => a.prio - b.prio);
      this._pendingQueue = queue;
    }

    // 3. Dispatch GPU generation for up to `budget` chunks this frame
    const turnCatchup = turnedEnough ? MAX_CHUNKS_PER_FRAME : this.chunksPerFrame;
    const budget = Math.min(MAX_CHUNKS_PER_FRAME, boostBudget ? MAX_CHUNKS_PER_FRAME : turnCatchup);
    const toBuild = [];
    const reservedSlots = new Set();

    while (!this._queueStalled && toBuild.length < budget && this._pendingQueue.length > 0) {
      const item = this._pendingQueue.shift();
      if (this.active.has(item.key) || this.emptySet.has(item.key)) continue;

      const bounds = this._inspectChunkBounds(item.cx, item.cy, item.cz, seed, item.d2, playerChunkY);
      if (bounds.empty) {
        if (item.cy >= 0) this.emptySet.add(item.key);
        continue;
      }

      let slot = -1;
      if (this.freeSlots.length > 0) {
        slot = this.freeSlots.pop();
      } else {
        const livePrio = this._chunkPriority(
          item.cx, item.cy, item.cz,
          playerChunkX, playerChunkY, playerChunkZ,
          centerX, centerZ, hx, hz
        );
        slot = this._stealLeastValuableSlot(
          centerX, centerZ, playerChunkX, playerChunkY, playerChunkZ, hx, hz, livePrio, reservedSlots
        );
        if (slot < 0) {
          this._queueStalled = true;
          break;
        }
      }
      reservedSlots.add(slot);

      if (this._everUsedSlots.has(slot)) {
        this.recycledCount++;
      } else {
        this._everUsedSlots.add(slot);
      }
      this.totalGenerated++;

      // Warmup chunks appear ready immediately; live-flight chunks smoothly dissolve in over 0.65 s
      const entry = {
        cx: item.cx,
        cy: item.cy,
        cz: item.cz,
        slot,
        fade: boostBudget ? 1.0 : 0.0,
        farClear: boostBudget ? 1.0 : 0.0,
        hasWater: bounds.hasWater,
      };
      this.active.set(item.key, entry);
      toBuild.push(entry);
    }

    if (toBuild.length === 0) return;

    // 4. Reset indirect/counter headers & upload buildParams for each chunk being built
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
      this._buildParamsU32[base + 7] = this.effectCount >>> 0;
      this._buildParamsF32[base + 8] = this.scatterDensityScale;
      this._buildParamsF32[base + 9] = this.ecologyMode === 'region' ? 1.0 : 0.0;
    }
    this.device.queue.writeBuffer(
      this.buildParamsBuffer,
      0,
      this._buildParamsCpu,
      0,
      toBuild.length * UNIFORM_ALIGN
    );

    // 5. Encode all 5 compute passes sequentially per chunk (2D column cache -> 3D density -> Surface Nets -> scatter)
    const pass = encoder.beginComputePass({ label: 'chunk-gen-pass' });
    const densityGroups = Math.ceil(DENSITY_GRID / 4); // 9
    const vertGroups = Math.ceil(CELL_GRID / 4);       // 9
    const quadGroups = Math.ceil(CHUNK_VOXELS / 4);    // 8
    const scatterGroups = Math.ceil(MAX_VERTS_PER_SLOT / 64);

    for (let i = 0; i < toBuild.length; i++) {
      const dynOff = i * UNIFORM_ALIGN;

      pass.setPipeline(this.columnsPipeline);
      pass.setBindGroup(0, this.densityBG, [dynOff]);
      pass.dispatchWorkgroups(densityGroups, densityGroups, 1);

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

  // Update per-slot camera-relative draw uniforms, advance chunk spawn fades, frustum-cull,
  // and split opaque (Early-Z, sorted front-to-back) vs fading terrain chunks
  prepareDrawList(
    originChunkX,
    originChunkY,
    originChunkZ,
    frustumPlanes,
    dt = 0.016,
    camLocal = [0, 0, 0],
    fogEnd = 390.0,
    shadowFrustumPlanes = null,
    shadowDir = null
  ) {
    const visibleOpaque = [];
    const visibleFade = [];
    const instVisible = [];
    const shadowVisible = [];
    let anyWaterChunk = false;
    const fadeStep = dt / CHUNK_FADE_DURATION;
    const clearStep = dt / FAR_CLEAR_DURATION;
    // Any chunk whose farthest horizontal corner lies strictly inside (fogEnd - 36 m) needs zero Bayer distance-fade discard
    const opaqueSafeDist = Math.max(0.0, fogEnd - 86.0);
    const opaqueSafeDistSq = opaqueSafeDist * opaqueSafeDist;
    const hasShadowRay = !!(shadowFrustumPlanes && shadowDir);
    const shadowCastLen = hasShadowRay ? Math.min(68.0 / Math.max(shadowDir[1], 0.16), 165.0) : 0.0;
    const shRayX = hasShadowRay ? -shadowDir[0] * shadowCastLen : 0.0;
    const shRayY = hasShadowRay ? -shadowDir[1] * shadowCastLen : 0.0;
    const shRayZ = hasShadowRay ? -shadowDir[2] * shadowCastLen : 0.0;
    // Generous mountain shadow throw (up to 140 m drop / 340 m throw) for culling off-screen terrain shadow casters
    const terrCastLen = hasShadowRay ? Math.min(140.0 / Math.max(shadowDir[1], 0.16), 340.0) : 0.0;
    const tRayX = hasShadowRay ? -shadowDir[0] * terrCastLen : 0.0;
    const tRayY = hasShadowRay ? -shadowDir[1] * terrCastLen : 0.0;
    const tRayZ = hasShadowRay ? -shadowDir[2] * terrCastLen : 0.0;

    for (const entry of this.active.values()) {
      if (entry.fade < 1.0) {
        entry.fade = Math.min(1.0, entry.fade + fadeStep);
      } else if (entry.farClear < 1.0) {
        entry.farClear = Math.min(1.0, entry.farClear + clearStep);
      }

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
      // Pack smooth fade [0..1] as fixed-point [0..1000] in worldChunk.w (zero extra buffer bytes)
      this._chunkDrawI32[base + 7] = Math.round(entry.fade * 1000);

      // Bounding sphere center & radius for chunk (half-diag ≈ 41.6 m)
      const cx = ox + CHUNK_WORLD_SIZE * 0.5;
      const cy = oy + CHUNK_WORLD_SIZE * 0.5;
      const cz = oz + CHUNK_WORLD_SIZE * 0.5;

      const dx = cx - camLocal[0];
      const dy = cy - camLocal[1];
      const dz = cz - camLocal[2];

      const inTerrainFrustum = sphereInFrustum(cx, cy, cz, 44.0, frustumPlanes);

      // Orthographic shadow-frustum + downwind shadow-ray culling: skips off-camera terrain chunks
      // whose cast shadow cannot possibly enter the visible camera frustum.
      if (
        shadowFrustumPlanes &&
        sphereInFrustum(cx, cy, cz, 44.0, shadowFrustumPlanes) &&
        (inTerrainFrustum || !hasShadowRay || segmentInFrustum(cx, cy, cz, cx + tRayX, cy + tRayY, cz + tRayZ, 48.0, frustumPlanes))
      ) {
        shadowVisible.push(entry);
      }

      if (inTerrainFrustum) {
        const distSq = dx * dx + dy * dy + dz * dz;
        const hDistSq = dx * dx + dz * dz;
        const item = { ...entry, ox, oy, oz, distSq };
        if (entry.hasWater) anyWaterChunk = true;
        if (entry.fade >= 0.999 && hDistSq < opaqueSafeDistSq) {
          visibleOpaque.push(item);
        } else {
          visibleFade.push(item);
        }
        instVisible.push(item);
      } else if (sphereInFrustum(cx, cy, cz, 84.0, frustumPlanes)) {
        // Wider 84 m sphere keeps elevated & orbiting creatures/shards visible even after their parent ground chunk passes below/behind camera
        instVisible.push({ ...entry, ox, oy, oz });
      } else if (
        hasShadowRay &&
        sphereInFrustum(cx, cy, cz, 92.0, shadowFrustumPlanes) &&
        segmentInFrustum(cx, cy + 44.0, cz, cx + shRayX, cy + 44.0 + shRayY, cz + shRayZ, 56.0, frustumPlanes)
      ) {
        // Include off-camera shadow-frustum chunks ONLY when their downwind shadow ray intersects the camera frustum
        instVisible.push({ ...entry, ox, oy, oz });
      }
    }

    // Front-to-back sort maximizes hardware Early-Z culling on opaque terrain chunks
    visibleOpaque.sort((a, b) => a.distSq - b.distSq);

    if (this.active.size > 0) {
      this.device.queue.writeBuffer(this.chunkDrawUniformBuffer, 0, this._chunkDrawCpu);
    }

    return { visibleOpaque, visibleFade, instVisible, shadowVisible, anyWaterChunk };
  }

  // Populate a 32x32 Float32Array (centered on originChunkX/Z with +16 offset) with per-column
  // loaded-and-opaque 3D voxel coverage [0..1], so far-terrain discards cleanly behind loaded 3D
  // terrain (eliminating 2.5D filling inside arches, caves & overhangs) while continuing to
  // seamlessly backstop any unloaded or still-spawning chunks.
  fillColumnCoverageGrid(outGrid, originChunkX, originChunkZ, seed) {
    const N = 32;
    const HALF = 16;
    const colMask = this._colMask;
    const colMinClearSurf = this._colMinClearSurf;
    const colMinClearSub = this._colMinClearSub;
    colMask.fill(0);
    colMinClearSurf.fill(1.0);
    colMinClearSub.fill(1.0);
    outGrid.fill(0.0);

    for (const entry of this.active.values()) {
      const gx = entry.cx - originChunkX + HALF;
      const gz = entry.cz - originChunkZ + HALF;
      if (gx < 0 || gx >= N || gz < 0 || gz >= N) continue;
      const idx = (gz << 5) | gx;
      colMask[idx] |= (1 << (entry.cy - MIN_CHUNK_Y));
      const c = entry.fade >= 0.999 ? entry.farClear : 0.0;
      if (entry.cy < 0) {
        if (c < colMinClearSub[idx]) colMinClearSub[idx] = c;
      } else if (c < colMinClearSurf[idx]) {
        colMinClearSurf[idx] = c;
      }
    }

    for (let idx = 0; idx < 1024; idx++) {
      const mask = colMask[idx];
      if (mask === 0) continue;

      const cx = originChunkX + (idx & 31) - HALF;
      const cz = originChunkZ + (idx >> 5) - HALF;
      const { hMin, hMax } = this._getColumnHeightBounds(cx, cz, seed);
      const needSub = hMin <= 10.0;
      const clearVal = needSub
        ? Math.min(colMinClearSurf[idx], colMinClearSub[idx])
        : colMinClearSurf[idx];
      if (clearVal <= 0.0) continue;

      // Required surface-covering vertical chunks (independent of camera distance so coverage never flickers):
      // - cy = -1 ([-48..0]) only when terrain dips near/below sea level (hMin <= 10 m)
      // - cy >= 0 whenever chunk base minY <= hMax + 26 m (matching _inspectChunkBounds)
      let reqMask = 0;
      for (let cy = MIN_CHUNK_Y; cy <= MAX_CHUNK_Y; cy++) {
        const minY = cy * CHUNK_WORLD_SIZE;
        const maxY = (cy + 1) * CHUNK_WORLD_SIZE;
        if (maxY < -42.0 || minY > 144.0) continue;
        if (minY > hMax + 26.0) continue;
        if (cy < 0 && !needSub) continue;
        reqMask |= (1 << (cy - MIN_CHUNK_Y));
      }

      if (reqMask !== 0 && (mask & reqMask) === reqMask) {
        outGrid[idx] = clearVal;
      }
    }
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
