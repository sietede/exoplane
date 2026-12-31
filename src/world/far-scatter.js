// Forward-Cone GPU-Cached 2D Far-Scatter Tile Pool.
// Pre-allocates a compact fixed pool of 64x64 m 2D surface/air scatter tiles in a wide forward
// cone spanning [voxelEdge .. instanceEnd] (2x the 3D voxel radius), populating distant 2.5D
// clipmap hills with flora, crystals, anomalies, and airborne creatures at < 2 MiB VRAM.

import {
  CHUNK_WORLD_SIZE,
  FAR_SCATTER_TILE_SIZE,
  FAR_SCATTER_GRID,
  MAX_FAR_INSTANCES_PER_TILE,
  SEA_LEVEL,
} from '../config.js';
import { FAR_SCATTER_WGSL } from '../shaders/far-scatter.wgsl.js';

const UNIFORM_ALIGN = 256;
const MAX_TILES_PER_FRAME = 32;
const LIVE_TILES_PER_FRAME = 14;
const TURN_TILES_PER_FRAME = 24;
const TILE_FADE_DURATION = 0.42; // seconds for smooth Bayer dissolve-in of newly streamed far tiles

function tileKey(tx, tz) {
  return `${tx},${tz}`;
}

function aabbInFrustum(planes, minX, minY, minZ, maxX, maxY, maxZ) {
  for (let i = 0; i < 6; i++) {
    const p = planes[i];
    const px = p[0] >= 0 ? maxX : minX;
    const py = p[1] >= 0 ? maxY : minY;
    const pz = p[2] >= 0 ? maxZ : minZ;
    if (p[0] * px + p[1] * py + p[2] * pz + p[3] < 0) return false;
  }
  return true;
}

export class FarScatterPool {
  constructor(device, qualityPreset, viewDistPreset, biomeGpuBuffer, ruleGpuBuffer, biomeCount, ruleCount, effectGpuBuffer, effectCount, ecologyMode = 'region') {
    this.device = device;
    this.biomeGpuBuffer = biomeGpuBuffer;
    this.ruleGpuBuffer = ruleGpuBuffer;
    this.biomeCount = biomeCount;
    this.ruleCount = ruleCount;
    this.effectGpuBuffer = effectGpuBuffer;
    this.effectCount = effectCount;
    this.ecologyMode = ecologyMode;

    this.maxTiles = viewDistPreset.farScatterMaxTiles;
    this.voxelEdge = viewDistPreset.fogEnd;
    this.instanceEnd = viewDistPreset.instanceEnd;
    this.scatterDensityScale = qualityPreset.scatterDensityScale;

    this.freeSlots = [];
    for (let i = this.maxTiles - 1; i >= 0; i--) {
      this.freeSlots.push(i);
    }

    // Active tiles: key -> { tx, tz, slot, fade }
    this.active = new Map();
    this._pendingQueue = [];
    this._queueStalled = false;
    this._lastQueueKey = '';
    this._lastQueueHx = 0;
    this._lastQueueHz = -1;
    this._leadDirX = 0;
    this._leadDirZ = -1;
    this._leadInitialized = false;
    this.visibleTileCount = 0;

    this._createBuffers();
    this._createPipelines();
  }

  _createBuffers() {
    const dev = this.device;

    // 1. Per-tile atomic counters (16 bytes / tile; matches SlotCountersRead layout)
    this.tileCountersBuffer = dev.createBuffer({
      label: 'far-scatter-tile-counters',
      size: this.maxTiles * 16,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });

    // 2. Per-tile scattered instances pool (48 bytes / instance)
    this.tileInstancesBuffer = dev.createBuffer({
      label: 'far-scatter-tile-instances',
      size: this.maxTiles * MAX_FAR_INSTANCES_PER_TILE * 48,
      usage: GPUBufferUsage.STORAGE,
    });

    // 3. Per-frame visible tiles metadata buffer (matches ActiveChunkMeta in cull-instances.wgsl.js)
    this.activeTilesMetaBuffer = dev.createBuffer({
      label: 'far-scatter-active-meta',
      size: this.maxTiles * 32,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this._activeMetaCpu = new ArrayBuffer(this.maxTiles * 32);
    this._activeMetaF32 = new Float32Array(this._activeMetaCpu);
    this._activeMetaU32 = new Uint32Array(this._activeMetaCpu);

    // 4. Dynamic uniform ring for compute dispatches (up to MAX_TILES_PER_FRAME per frame)
    this.buildParamsBuffer = dev.createBuffer({
      label: 'far-scatter-build-params',
      size: MAX_TILES_PER_FRAME * UNIFORM_ALIGN,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this._buildCpu = new ArrayBuffer(MAX_TILES_PER_FRAME * UNIFORM_ALIGN);
    this._buildI32 = new Int32Array(this._buildCpu);
    this._buildU32 = new Uint32Array(this._buildCpu);
    this._buildF32 = new Float32Array(this._buildCpu);

    this.device.queue.writeBuffer(this.tileCountersBuffer, 0, new Uint32Array(this.maxTiles * 4));
  }

  _createPipelines() {
    const dev = this.device;
    const mod = dev.createShaderModule({ label: 'far-scatter', code: FAR_SCATTER_WGSL });
    const bgl = dev.createBindGroupLayout({
      label: 'far-scatter-bgl',
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
      ],
    });
    this.pipeline = dev.createComputePipeline({
      label: 'far-scatter-pipeline',
      layout: dev.createPipelineLayout({ bindGroupLayouts: [bgl] }),
      compute: { module: mod, entryPoint: 'scatterFarTile' },
    });
    this.bindGroup = dev.createBindGroup({
      label: 'far-scatter-bg',
      layout: bgl,
      entries: [
        { binding: 0, resource: { buffer: this.buildParamsBuffer, size: 48 } },
        { binding: 1, resource: { buffer: this.biomeGpuBuffer } },
        { binding: 2, resource: { buffer: this.ruleGpuBuffer } },
        { binding: 3, resource: { buffer: this.effectGpuBuffer } },
        { binding: 4, resource: { buffer: this.tileCountersBuffer } },
        { binding: 5, resource: { buffer: this.tileInstancesBuffer } },
      ],
    });
  }

  destroy() {
    this.tileCountersBuffer.destroy();
    this.tileInstancesBuffer.destroy();
    this.activeTilesMetaBuffer.destroy();
    this.buildParamsBuffer.destroy();
  }

  reset() {
    this.active.clear();
    this._pendingQueue.length = 0;
    this.freeSlots.length = 0;
    for (let i = this.maxTiles - 1; i >= 0; i--) {
      this.freeSlots.push(i);
    }
    this._lastQueueKey = '';
    this._leadInitialized = false;
    this._queueStalled = false;
    this.visibleTileCount = 0;
    this.device.queue.writeBuffer(this.tileCountersBuffer, 0, new Uint32Array(this.maxTiles * 4));
  }

  // Distance-graded forward cone cosine: wider flanks right past voxelEdge, ~164 deg cone out to 2x distance
  _coneCosMin(dist) {
    const t = Math.max(0.0, Math.min(1.0, (dist - this.voxelEdge * 1.10) / Math.max(80.0, this.instanceEnd - this.voxelEdge * 1.10)));
    return -0.24 + t * 0.38; // -0.24 (~104 deg half-angle) -> +0.14 (~82 deg half-angle)
  }

  // Canonical tile priority (lower = more valuable / keep, higher = less valuable / steal first).
  // Shared identically by both queue ordering and slot stealing to guarantee zero thrashing.
  _tilePriority(tx, tz, wx, wz, dirX, dirZ) {
    const cx = (tx + 0.5) * FAR_SCATTER_TILE_SIZE;
    const cz = (tz + 0.5) * FAR_SCATTER_TILE_SIZE;
    const dx = cx - wx;
    const dz = cz - wz;
    const dist = Math.hypot(dx, dz) || 1.0;
    const ahead = (dx * dirX + dz * dirZ) / dist;
    const dirWeight = ahead > 0.65 ? 0.25 : (ahead > 0.25 ? 0.62 : 1.35);
    let score = (dist * dist * 0.0001) * dirWeight;

    const coneMin = this._coneCosMin(dist);
    const innerLoad = Math.max(0.0, this.voxelEdge - 82.0);
    const outerLoad = this.instanceEnd + 56.0;
    if (ahead < coneMin) score += (coneMin - ahead) * 240.0 + 180.0;
    if (dist < innerLoad) score += 260.0;
    if (dist > outerLoad) score += 260.0;
    return score;
  }

  _stealLeastValuableSlot(wx, wz, hx, hz, incomingPrio, reservedSlots) {
    let bestKey = null;
    let bestEntry = null;
    let bestScore = -1;

    for (const [key, entry] of this.active) {
      if (reservedSlots && reservedSlots.has(entry.slot)) continue;
      const score = this._tilePriority(entry.tx, entry.tz, wx, wz, hx, hz);

      if (score > bestScore) {
        bestScore = score;
        bestKey = key;
        bestEntry = entry;
      }
    }

    if (!bestEntry || bestScore < incomingPrio + 6.0) {
      return -1;
    }
    this.active.delete(bestKey);
    return bestEntry.slot;
  }

  // Update forward-cone 2D tile bubble and dispatch fast compute scatter passes for newly entering tiles
  update(encoder, wx, wz, forwardDir, seed, dt = 0.016, boostBudget = false) {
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
      const followAlpha = 1.0 - Math.exp(-5.0 * Math.min(0.1, dt));
      this._leadDirX += (hx - this._leadDirX) * followAlpha;
      this._leadDirZ += (hz - this._leadDirZ) * followAlpha;
      const lLen = Math.hypot(this._leadDirX, this._leadDirZ) || 1.0;
      this._leadDirX /= lLen;
      this._leadDirZ /= lLen;
    }

    const dirX = this._leadDirX;
    const dirZ = this._leadDirZ;
    const innerLoad = Math.max(0.0, this.voxelEdge - 82.0);
    const outerLoad = this.instanceEnd + 56.0;
    const innerEvict = Math.max(0.0, innerLoad - 32.0);
    const outerEvict = outerLoad + 64.0;

    // 1. Evict tiles outside the forward-cone annulus (with smooth hysteresis)
    for (const [key, entry] of this.active) {
      const cx = (entry.tx + 0.5) * FAR_SCATTER_TILE_SIZE;
      const cz = (entry.tz + 0.5) * FAR_SCATTER_TILE_SIZE;
      const dx = cx - wx;
      const dz = cz - wz;
      const dist = Math.hypot(dx, dz) || 1.0;
      const ahead = (dx * dirX + dz * dirZ) / dist;
      const evictCos = this._coneCosMin(dist) - 0.28;
      if (dist < innerEvict || dist > outerEvict || ahead < evictCos) {
        this.active.delete(key);
        this.freeSlots.push(entry.slot);
      }
    }

    // 2. Rebuild prioritized forward-cone queue whenever player crosses a half-tile or turns > ~10 deg
    const qx = Math.floor(wx / (FAR_SCATTER_TILE_SIZE * 0.5));
    const qz = Math.floor(wz / (FAR_SCATTER_TILE_SIZE * 0.5));
    const qKey = `${qx},${qz}`;
    const fwdDot = dirX * this._lastQueueHx + dirZ * this._lastQueueHz;
    const turnedEnough = fwdDot < 0.985;
    if (qKey !== this._lastQueueKey || turnedEnough || this.freeSlots.length > 0) {
      this._queueStalled = false;
    }

    if (qKey !== this._lastQueueKey || turnedEnough || (!this._queueStalled && this._pendingQueue.length === 0)) {
      this._lastQueueKey = qKey;
      this._lastQueueHx = dirX;
      this._lastQueueHz = dirZ;

      const minTX = Math.floor((wx - outerLoad) / FAR_SCATTER_TILE_SIZE);
      const maxTX = Math.floor((wx + outerLoad) / FAR_SCATTER_TILE_SIZE);
      const minTZ = Math.floor((wz - outerLoad) / FAR_SCATTER_TILE_SIZE);
      const maxTZ = Math.floor((wz + outerLoad) / FAR_SCATTER_TILE_SIZE);
      const queue = [];

      for (let tz = minTZ; tz <= maxTZ; tz++) {
        const cz = (tz + 0.5) * FAR_SCATTER_TILE_SIZE;
        const dz = cz - wz;
        for (let tx = minTX; tx <= maxTX; tx++) {
          const cx = (tx + 0.5) * FAR_SCATTER_TILE_SIZE;
          const dx = cx - wx;
          const dist = Math.hypot(dx, dz);
          if (dist < innerLoad || dist > outerLoad) continue;

          const ahead = (dx * dirX + dz * dirZ) / Math.max(dist, 1.0);
          const coneMin = this._coneCosMin(dist);
          if (ahead < coneMin) continue;

          const k = tileKey(tx, tz);
          if (this.active.has(k)) continue;

          // Build tiles dead ahead and closest to the voxel handoff first
          const prio = this._tilePriority(tx, tz, wx, wz, dirX, dirZ);
          queue.push({ tx, tz, key: k, prio });
        }
      }
      queue.sort((a, b) => a.prio - b.prio);
      this._pendingQueue = queue;
    }

    // 3. Allocate slots & collect tiles to build this frame
    const liveCap = turnedEnough ? TURN_TILES_PER_FRAME : LIVE_TILES_PER_FRAME;
    const budget = Math.min(MAX_TILES_PER_FRAME, boostBudget ? MAX_TILES_PER_FRAME : liveCap);
    const toBuild = [];
    const reservedSlots = new Set();

    while (!this._queueStalled && toBuild.length < budget && this._pendingQueue.length > 0) {
      const item = this._pendingQueue.shift();
      if (this.active.has(item.key)) continue;

      let slot = -1;
      if (this.freeSlots.length > 0) {
        slot = this.freeSlots.pop();
      } else {
        const livePrio = this._tilePriority(item.tx, item.tz, wx, wz, dirX, dirZ);
        slot = this._stealLeastValuableSlot(wx, wz, dirX, dirZ, livePrio, reservedSlots);
        if (slot < 0) {
          this._queueStalled = true;
          break;
        }
      }
      reservedSlots.add(slot);

      const entry = {
        tx: item.tx,
        tz: item.tz,
        slot,
        fade: boostBudget ? 1.0 : 0.0,
      };
      this.active.set(item.key, entry);
      toBuild.push(entry);
    }

    if (toBuild.length === 0) return;

    // 4. Reset tile counters & upload build uniforms
    const zeroCounter = new Uint32Array([0, 0, 0, 0]);
    for (let i = 0; i < toBuild.length; i++) {
      const e = toBuild[i];
      this.device.queue.writeBuffer(this.tileCountersBuffer, e.slot * 16, zeroCounter);

      const base = (i * UNIFORM_ALIGN) / 4;
      this._buildI32[base + 0] = e.tx;
      this._buildI32[base + 1] = e.tz;
      this._buildI32[base + 2] = e.slot;
      this._buildI32[base + 3] = 0;
      this._buildU32[base + 4] = seed >>> 0;
      this._buildU32[base + 5] = this.biomeCount >>> 0;
      this._buildU32[base + 6] = this.ruleCount >>> 0;
      this._buildU32[base + 7] = this.effectCount >>> 0;
      this._buildF32[base + 8] = this.scatterDensityScale;
      this._buildF32[base + 9] = this.ecologyMode === 'region' ? 1.0 : 0.0;
    }
    this.device.queue.writeBuffer(
      this.buildParamsBuffer,
      0,
      this._buildCpu,
      0,
      toBuild.length * UNIFORM_ALIGN
    );

    // 5. Dispatch 2x2 workgroups (16x16 threads) per 64x64 m tile
    const pass = encoder.beginComputePass({ label: 'far-scatter-pass' });
    const wg = Math.ceil(FAR_SCATTER_GRID / 8); // 2
    pass.setPipeline(this.pipeline);
    for (let i = 0; i < toBuild.length; i++) {
      pass.setBindGroup(0, this.bindGroup, [i * UNIFORM_ALIGN]);
      pass.dispatchWorkgroups(wg, wg, 1);
    }
    pass.end();
  }

  // Advance smooth tile fades, frustum-cull active tiles, and upload ActiveChunkMeta list for GPU instance culling
  prepareDrawList(originChunkX, originChunkY, originChunkZ, frustumPlanes, dt = 0.016) {
    const fadeStep = dt / TILE_FADE_DURATION;
    const originYWorld = originChunkY * CHUNK_WORLD_SIZE;
    const minY = SEA_LEVEL - 14.0 - originYWorld;
    const maxY = 175.0 - originYWorld;
    const padXZ = 28.0; // generous margin for orbiting sky-rays / tide-gliders
    let count = 0;

    for (const entry of this.active.values()) {
      if (entry.fade < 1.0) {
        entry.fade = Math.min(1.0, entry.fade + fadeStep);
      }

      // Bit-exact integer-reduced offset: FAR_SCATTER_TILE_SIZE=64 (4*16), CHUNK_WORLD_SIZE=48 (3*16)
      const ox = (entry.tx * 4 - originChunkX * 3) * 16.0;
      const oy = -originYWorld;
      const oz = (entry.tz * 4 - originChunkZ * 3) * 16.0;

      if (!aabbInFrustum(
        frustumPlanes,
        ox - padXZ, minY, oz - padXZ,
        ox + FAR_SCATTER_TILE_SIZE + padXZ, maxY, oz + FAR_SCATTER_TILE_SIZE + padXZ
      )) {
        continue;
      }

      const o = count * 8;
      this._activeMetaF32[o + 0] = ox;
      this._activeMetaF32[o + 1] = oy;
      this._activeMetaF32[o + 2] = oz;
      this._activeMetaF32[o + 3] = entry.fade;
      this._activeMetaU32[o + 4] = entry.slot >>> 0;
      this._activeMetaU32[o + 5] = 0;
      this._activeMetaU32[o + 6] = 0;
      this._activeMetaU32[o + 7] = 0;
      count++;
    }

    this.visibleTileCount = count;
    if (count > 0) {
      this.device.queue.writeBuffer(this.activeTilesMetaBuffer, 0, this._activeMetaCpu, 0, count * 32);
    }
    return count;
  }
}
