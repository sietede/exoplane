// Forward-Shifted, Frustum-Culled GPU-Cached 2.5D Far-Terrain & Ocean Clipmap Manager.
// Maintains 4 nested 2x-ratio toroidal height/biome caches (12/24/48/96 m spacing, reaching
// ~7.5 km straight ahead) with incremental compute strip updates and single-draw-call rendering.

import {
  CHUNK_WORLD_SIZE,
  SEA_LEVEL,
  FAR_CLIPMAP_LEVELS,
  FAR_CLIPMAP_CACHE_N,
  FAR_CLIPMAP_BLOCK_QUADS,
  FAR_CLIPMAP_BLOCKS_PER_SIDE,
  FAR_CLIPMAP_BASE_STEP,
  FAR_PLANET_RADIUS,
} from '../config.js';
import { FAR_CLIPMAP_UPDATE_WGSL, FAR_TERRAIN_RENDER_WGSL } from '../shaders/far-terrain.wgsl.js';

const UNIFORM_ALIGN = 256;
const MAX_STRIP_DISPATCHES = 20;
const MAX_VISIBLE_BLOCKS = FAR_CLIPMAP_LEVELS * FAR_CLIPMAP_BLOCKS_PER_SIDE * FAR_CLIPMAP_BLOCKS_PER_SIDE; // 980
const CELL_BYTES = 32; // FarCell = 2 * vec4<f32>
const BLOCK_DRAW_BYTES = 32; // FarBlockDraw = vec4<i32> + vec4<f32>
const GRID_QUADS = FAR_CLIPMAP_BLOCK_QUADS * FAR_CLIPMAP_BLOCKS_PER_SIDE; // 112
const HALF_QUADS = GRID_QUADS * 0.5; // 56
// 16-cell forward lead (~29% of half-extent) strictly guarantees:
//   - inner child hole boundary <= 40 * step (morph = 0, zero cracks)
//   - outer snapped boundary >= 48 * step (morph = 1 across 41..47 * step, zero snap pops!)
//   - Level 4 outer edge >= 9.2 km across the full forward hemisphere (>> 6.6 km farHorizonEnd!)
const LEAD_QUADS = 16.0;

// Exact chunk-relative horizontal coordinate matching gridToRelCoord() in far-terrain.wgsl.js
function gridToRelCoord(g, originChunkCoord, level) {
  if (level === 0) return (g - originChunkCoord * 4) * 12.0;
  if (level === 1) return (g - originChunkCoord * 2) * 24.0;
  if (level === 2) return (g - originChunkCoord) * 48.0;
  if (level === 3) return (g * 2 - originChunkCoord) * 48.0;
  return (g * 4 - originChunkCoord) * 48.0;
}

// Conservative AABB-vs-6-frustum-planes test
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

export class FarTerrainClipmap {
  constructor(device, biomeBuffer, globalUniformBuffer, celestialUniformBuffer) {
    this.device = device;
    this._cachedSeed = -1;
    this.visibleBlockCount = 0;
    this.lastStripUpdates = 0;
    this._lastHx = 0.0;
    this._lastHz = -1.0;

    this.levels = [];
    for (let L = 0; L < FAR_CLIPMAP_LEVELS; L++) {
      this.levels.push({
        level: L,
        step: FAR_CLIPMAP_BASE_STEP * (1 << L),
        originGx: 0,
        originGz: 0,
        cachedGx: 0,
        cachedGz: 0,
        valid: false,
      });
    }

    // 1. Toroidal 5 x 128 x 128 FarCell GPU cache (2.5 MiB total)
    const cacheBytes = FAR_CLIPMAP_LEVELS * FAR_CLIPMAP_CACHE_N * FAR_CLIPMAP_CACHE_N * CELL_BYTES;
    this.farCacheBuffer = device.createBuffer({
      label: 'far-clipmap-cache',
      size: cacheBytes,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });

    // 2. Dynamic uniform buffer for incremental strip compute updates
    this.updateParamsBuffer = device.createBuffer({
      label: 'far-clipmap-update-params',
      size: MAX_STRIP_DISPATCHES * UNIFORM_ALIGN,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this._updateCpu = new ArrayBuffer(MAX_STRIP_DISPATCHES * UNIFORM_ALIGN);
    this._updateI32 = new Int32Array(this._updateCpu);
    this._updateU32 = new Uint32Array(this._updateCpu);
    this._updateF32 = new Float32Array(this._updateCpu);

    // 3. Frustum-culled visible block instance storage buffer
    this.visibleBlocksBuffer = device.createBuffer({
      label: 'far-clipmap-visible-blocks',
      size: MAX_VISIBLE_BLOCKS * BLOCK_DRAW_BYTES,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this._blocksCpu = new ArrayBuffer(MAX_VISIBLE_BLOCKS * BLOCK_DRAW_BYTES);
    this._blocksI32 = new Int32Array(this._blocksCpu);
    this._blocksF32 = new Float32Array(this._blocksCpu);

    // 3b. 32x32 per-column loaded-voxel coverage mask uniform (4096 bytes) so far-terrain
    // discards cleanly behind fully loaded 3D voxel columns (preventing 2.5D filling in arches/caves)
    this.voxelCovBuffer = device.createBuffer({
      label: 'far-clipmap-voxel-cov',
      size: 32 * 32 * 4,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this._voxelCovCpu = new Float32Array(32 * 32);
    device.queue.writeBuffer(this.voxelCovBuffer, 0, this._voxelCovCpu);

    // 4. Static 8x8-quad patch vertex & index buffers (shared across all instanced blocks)
    const vertsPerSide = FAR_CLIPMAP_BLOCK_QUADS + 1; // 9
    const verts = new Float32Array(vertsPerSide * vertsPerSide * 2);
    let vo = 0;
    for (let z = 0; z < vertsPerSide; z++) {
      for (let x = 0; x < vertsPerSide; x++) {
        verts[vo++] = x;
        verts[vo++] = z;
      }
    }
    const indices = new Uint32Array(FAR_CLIPMAP_BLOCK_QUADS * FAR_CLIPMAP_BLOCK_QUADS * 6);
    let io = 0;
    for (let z = 0; z < FAR_CLIPMAP_BLOCK_QUADS; z++) {
      for (let x = 0; x < FAR_CLIPMAP_BLOCK_QUADS; x++) {
        const i00 = z * vertsPerSide + x;
        const i10 = i00 + 1;
        const i01 = i00 + vertsPerSide;
        const i11 = i01 + 1;
        // CCW upward-facing triangles sharing the (0,0)-(1,1) diagonal to match geomorphing
        indices[io++] = i00; indices[io++] = i01; indices[io++] = i11;
        indices[io++] = i00; indices[io++] = i11; indices[io++] = i10;
      }
    }
    this.patchIndexCount = indices.length; // 384

    this.patchVB = device.createBuffer({
      label: 'far-clipmap-patch-vb',
      size: verts.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(this.patchVB, 0, verts);

    this.patchIB = device.createBuffer({
      label: 'far-clipmap-patch-ib',
      size: indices.byteLength,
      usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(this.patchIB, 0, indices);

    // 5. Compute pipeline for incremental toroidal cache updates
    const updateMod = device.createShaderModule({
      label: 'far-clipmap-update-mod',
      code: FAR_CLIPMAP_UPDATE_WGSL,
    });
    this.updateBGL = device.createBindGroupLayout({
      label: 'far-clipmap-update-bgl',
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
      ],
    });
    this.updatePipeline = device.createComputePipeline({
      label: 'far-clipmap-update-pipeline',
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.updateBGL] }),
      compute: { module: updateMod, entryPoint: 'cs_update_far' },
    });
    this.updateBG = device.createBindGroup({
      label: 'far-clipmap-update-bg',
      layout: this.updateBGL,
      entries: [
        { binding: 0, resource: { buffer: this.updateParamsBuffer, offset: 0, size: 48 } },
        { binding: 1, resource: { buffer: biomeBuffer } },
        { binding: 2, resource: { buffer: this.farCacheBuffer } },
      ],
    });

    // 6. Render pipeline for single-draw-call frustum-culled far terrain & ocean
    const renderMod = device.createShaderModule({
      label: 'far-terrain-render-mod',
      code: FAR_TERRAIN_RENDER_WGSL,
    });
    this.renderBGL = device.createBindGroupLayout({
      label: 'far-terrain-render-bgl',
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 2, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
        { binding: 3, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      ],
    });
    this.renderPipeline = device.createRenderPipeline({
      label: 'far-terrain-render-pipeline',
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.renderBGL] }),
      vertex: {
        module: renderMod,
        entryPoint: 'vs_far',
        buffers: [{
          arrayStride: 8,
          attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x2' }],
        }],
      },
      fragment: {
        module: renderMod,
        entryPoint: 'fs_far',
        targets: [{ format: 'rgba16float' }],
      },
      primitive: { topology: 'triangle-list', cullMode: 'back' },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
    });
    this.renderBG = device.createBindGroup({
      label: 'far-terrain-render-bg',
      layout: this.renderBGL,
      entries: [
        { binding: 0, resource: { buffer: globalUniformBuffer } },
        { binding: 1, resource: { buffer: celestialUniformBuffer } },
        { binding: 2, resource: { buffer: this.farCacheBuffer } },
        { binding: 3, resource: { buffer: this.visibleBlocksBuffer } },
        { binding: 4, resource: { buffer: this.voxelCovBuffer } },
      ],
    });
  }

  reset() {
    this._cachedSeed = -1;
    for (let L = 0; L < this.levels.length; L++) {
      this.levels[L].valid = false;
    }
    this._voxelCovCpu.fill(0);
    this.device.queue.writeBuffer(this.voxelCovBuffer, 0, this._voxelCovCpu);
  }

  updateVoxelCoverage(chunkPool, originChunkX, originChunkZ, worldSeed) {
    chunkPool.fillColumnCoverageGrid(this._voxelCovCpu, originChunkX, originChunkZ, worldSeed);
    this.device.queue.writeBuffer(this.voxelCovBuffer, 0, this._voxelCovCpu);
  }

  // Update forward-shifted snapped clipmap origins and dispatch minimal toroidal strip compute updates
  update(encoder, wx, wz, headingX, headingZ, worldSeed, biomeCount) {
    if (worldSeed !== this._cachedSeed) {
      this._cachedSeed = worldSeed;
      for (let L = 0; L < this.levels.length; L++) {
        this.levels[L].valid = false;
      }
    }

    const hLen = Math.hypot(headingX, headingZ);
    const hx = hLen > 1e-4 ? headingX / hLen : this._lastHx;
    const hz = hLen > 1e-4 ? headingZ / hLen : this._lastHz;
    this._lastHx = hx;
    this._lastHz = hz;

    // 1. Compute forward-shifted origins from coarsest level down to finest, ensuring exact nesting
    for (let L = FAR_CLIPMAP_LEVELS - 1; L >= 0; L--) {
      const lv = this.levels[L];
      const step = lv.step;
      const lead = LEAD_QUADS * step;
      const cx = wx + hx * lead;
      const cz = wz + hz * lead;
      const snapWorld = 16.0 * step; // 16 fine cells = 1 parent 8x8 block

      let ox = Math.round((cx - HALF_QUADS * step) / snapWorld) * 16;
      let oz = Math.round((cz - HALF_QUADS * step) / snapWorld) * 16;

      if (L < FAR_CLIPMAP_LEVELS - 1) {
        const parent = this.levels[L + 1];
        const parentMinBx = parent.originGx >> 3;
        const parentMinBz = parent.originGz >> 3;
        let childBx = ox >> 4;
        let childBz = oz >> 4;
        // Keep child's 7x7 parent-block footprint strictly inside parent's 14x14 block grid (>= 1 block margin)
        childBx = Math.max(parentMinBx + 1, Math.min(parentMinBx + 6, childBx));
        childBz = Math.max(parentMinBz + 1, Math.min(parentMinBz + 6, childBz));
        ox = childBx << 4;
        oz = childBz << 4;
      }

      lv.originGx = ox;
      lv.originGz = oz;
    }

    // 2. Collect incremental toroidal strip updates (0 dispatches on most frames!)
    const dispatches = [];
    const pushStrip = (level, step, startGx, startGz, w, h) => {
      if (w <= 0 || h <= 0 || dispatches.length >= MAX_STRIP_DISPATCHES) return;
      const slot = dispatches.length;
      const base = (slot * UNIFORM_ALIGN) / 4;
      this._updateI32[base + 0] = startGx;
      this._updateI32[base + 1] = startGz;
      this._updateI32[base + 2] = w;
      this._updateI32[base + 3] = h;
      this._updateU32[base + 4] = level >>> 0;
      this._updateU32[base + 5] = worldSeed >>> 0;
      this._updateU32[base + 6] = biomeCount >>> 0;
      this._updateU32[base + 7] = 0;
      this._updateF32[base + 8] = step;
      this._updateF32[base + 9] = 0;
      this._updateF32[base + 10] = 0;
      this._updateF32[base + 11] = 0;
      dispatches.push({ slot, w, h });
    };

    for (let L = 0; L < FAR_CLIPMAP_LEVELS; L++) {
      const lv = this.levels[L];
      const ox = lv.originGx;
      const oz = lv.originGz;

      if (!lv.valid) {
        pushStrip(L, lv.step, ox, oz, FAR_CLIPMAP_CACHE_N, FAR_CLIPMAP_CACHE_N);
        lv.cachedGx = ox;
        lv.cachedGz = oz;
        lv.valid = true;
        continue;
      }

      const dx = ox - lv.cachedGx;
      const dz = oz - lv.cachedGz;
      if (dx === 0 && dz === 0) continue;

      if (Math.abs(dx) >= FAR_CLIPMAP_CACHE_N || Math.abs(dz) >= FAR_CLIPMAP_CACHE_N) {
        pushStrip(L, lv.step, ox, oz, FAR_CLIPMAP_CACHE_N, FAR_CLIPMAP_CACHE_N);
      } else {
        if (dx > 0) {
          pushStrip(L, lv.step, lv.cachedGx + FAR_CLIPMAP_CACHE_N, oz, dx, FAR_CLIPMAP_CACHE_N);
        } else if (dx < 0) {
          pushStrip(L, lv.step, ox, oz, -dx, FAR_CLIPMAP_CACHE_N);
        }
        if (dz > 0) {
          pushStrip(L, lv.step, ox, lv.cachedGz + FAR_CLIPMAP_CACHE_N, FAR_CLIPMAP_CACHE_N, dz);
        } else if (dz < 0) {
          pushStrip(L, lv.step, ox, oz, FAR_CLIPMAP_CACHE_N, -dz);
        }
      }
      lv.cachedGx = ox;
      lv.cachedGz = oz;
    }

    this.lastStripUpdates = dispatches.length;
    if (dispatches.length === 0) return;

    this.device.queue.writeBuffer(
      this.updateParamsBuffer,
      0,
      this._updateCpu,
      0,
      dispatches.length * UNIFORM_ALIGN
    );

    const pass = encoder.beginComputePass({ label: 'far-clipmap-update-pass' });
    pass.setPipeline(this.updatePipeline);
    for (let i = 0; i < dispatches.length; i++) {
      const d = dispatches[i];
      pass.setBindGroup(0, this.updateBG, [d.slot * UNIFORM_ALIGN]);
      pass.dispatchWorkgroups(Math.ceil(d.w / 8), Math.ceil(d.h / 8), 1);
    }
    pass.end();
  }

  // Frustum-cull all 5 clipmap rings into a compact visible-block list sorted fine-to-coarse
  prepareDrawList(originChunkX, originChunkY, originChunkZ, frustumPlanes, camLocal, voxelEdge, farHorizonEnd) {
    let count = 0;
    const camX = camLocal[0];
    const camZ = camLocal[2];
    const originYWorld = originChunkY * CHUNK_WORLD_SIZE;
    const innerSkipR = 85.0;
    const innerSkipRSq = innerSkipR * innerSkipR;
    const outerMaxR = farHorizonEnd + 600.0;
    const outerMaxRSq = outerMaxR * outerMaxR;
    const curveStart = voxelEdge * 0.85;
    const invTwoR = 1.0 / (2.0 * FAR_PLANET_RADIUS);

    for (let L = 0; L < FAR_CLIPMAP_LEVELS; L++) {
      const lv = this.levels[L];
      const step = lv.step;
      const blockWorld = FAR_CLIPMAP_BLOCK_QUADS * step;
      const smoothCenterRelX = camX + this._lastHx * (LEAD_QUADS * step);
      const smoothCenterRelZ = camZ + this._lastHz * (LEAD_QUADS * step);

      let holeMinBx = -1;
      let holeMinBz = -1;
      if (L > 0) {
        const child = this.levels[L - 1];
        holeMinBx = (child.originGx >> 4) - (lv.originGx >> 3);
        holeMinBz = (child.originGz >> 4) - (lv.originGz >> 3);
      }

      for (let bz = 0; bz < FAR_CLIPMAP_BLOCKS_PER_SIDE; bz++) {
        const inHoleZ = L > 0 && bz >= holeMinBz && bz < holeMinBz + 7;
        for (let bx = 0; bx < FAR_CLIPMAP_BLOCKS_PER_SIDE; bx++) {
          if (inHoleZ && bx >= holeMinBx && bx < holeMinBx + 7) continue;

          const gx0 = lv.originGx + bx * FAR_CLIPMAP_BLOCK_QUADS;
          const gz0 = lv.originGz + bz * FAR_CLIPMAP_BLOCK_QUADS;

          const minX = gridToRelCoord(gx0, originChunkX, L);
          const minZ = gridToRelCoord(gz0, originChunkZ, L);
          const maxX = minX + blockWorld;
          const maxZ = minZ + blockWorld;

          // Skip blocks strictly inside the near 3D voxel interior (for L == 0)
          const farDx = Math.max(Math.abs(minX - camX), Math.abs(maxX - camX));
          const farDz = Math.max(Math.abs(minZ - camZ), Math.abs(maxZ - camZ));
          const farDistSq = farDx * farDx + farDz * farDz;
          if (L === 0 && farDistSq < innerSkipRSq) continue;

          // Skip Level 0 blocks strictly inside the opaque 3D voxel coverage zone (guaranteed discard in fs_far)
          const covSafeR = voxelEdge - 62.0;
          if (L === 0 && covSafeR > 0 && farDistSq < covSafeR * covSafeR) {
            const gxMin = Math.floor(minX / CHUNK_WORLD_SIZE + 15.5);
            const gxMax = Math.floor(maxX / CHUNK_WORLD_SIZE + 15.5) + 1;
            const gzMin = Math.floor(minZ / CHUNK_WORLD_SIZE + 15.5);
            const gzMax = Math.floor(maxZ / CHUNK_WORLD_SIZE + 15.5) + 1;
            if (gxMin >= 0 && gxMax < 32 && gzMin >= 0 && gzMax < 32) {
              let fullyCovered = true;
              const cov = this._voxelCovCpu;
              for (let cz = gzMin; cz <= gzMax && fullyCovered; cz++) {
                const row = cz << 5;
                for (let cx = gxMin; cx <= gxMax; cx++) {
                  if (cov[row | cx] < 0.999) {
                    fullyCovered = false;
                    break;
                  }
                }
              }
              if (fullyCovered) continue;
            }
          }

          // Skip blocks strictly beyond outer atmospheric horizon dissolve
          const nearDx = Math.max(0.0, Math.max(minX - camX, camX - maxX));
          const nearDz = Math.max(0.0, Math.max(minZ - camZ, camZ - maxZ));
          if (nearDx * nearDx + nearDz * nearDz > outerMaxRSq) continue;

          // Conservative vertical bounds including planetary curvature drop at block's farthest corner
          const farDist = Math.sqrt(farDistSq);
          const dCurve = Math.max(0.0, farDist - curveStart);
          const maxDrop = dCurve * dCurve * invTwoR;
          const minY = SEA_LEVEL - 8.0 - maxDrop - originYWorld;
          const maxY = 132.0 - originYWorld;

          if (!aabbInFrustum(frustumPlanes, minX, minY, minZ, maxX, maxY, maxZ)) continue;

          const base = count * 8; // 32 bytes = 8 x 32-bit words
          this._blocksI32[base + 0] = gx0;
          this._blocksI32[base + 1] = gz0;
          this._blocksI32[base + 2] = L;
          this._blocksI32[base + 3] = 0;
          this._blocksF32[base + 4] = step;
          this._blocksF32[base + 5] = smoothCenterRelX;
          this._blocksF32[base + 6] = smoothCenterRelZ;
          this._blocksF32[base + 7] = 0;
          count++;
        }
      }
    }

    this.visibleBlockCount = count;
    if (count > 0) {
      this.device.queue.writeBuffer(
        this.visibleBlocksBuffer,
        0,
        this._blocksCpu,
        0,
        count * BLOCK_DRAW_BYTES
      );
    }
    return count;
  }

  draw(renderPass) {
    if (this.visibleBlockCount <= 0) return;
    renderPass.setPipeline(this.renderPipeline);
    renderPass.setBindGroup(0, this.renderBG);
    renderPass.setVertexBuffer(0, this.patchVB);
    renderPass.setIndexBuffer(this.patchIB, 'uint32');
    renderPass.drawIndexed(this.patchIndexCount, this.visibleBlockCount);
  }
}
