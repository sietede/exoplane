// Toggleable Distant Macro Horizon Clipmap (world-grid-locked concentric square rings, < 1.5 MB VRAM).
// Every vertex snaps to exact global world coordinates (multiples of 12 m / 24 m / 48 m) and advances
// in exact 48 m (= 1 CHUNK_WORLD_SIZE) world steps => ZERO mountain swimming, boiling, or morphing!

import { CHUNK_WORLD_SIZE } from '../config.js';

export class HorizonSkirt {
  constructor(device, loadRadiusChunks = 6, outerRadius = 2592.0) {
    this.device = device;
    this.snapStep = CHUNK_WORLD_SIZE; // 48.0 m — exact multiple of 12 m, 24 m, and 48 m ring spacings!
    this.loadRadiusChunks = loadRadiusChunks;
    this.outerRadius = outerRadius;

    this.uniformBuffer = device.createBuffer({
      label: 'horizon-uniforms',
      size: 48, // 3 x vec4
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this._uCpu = new ArrayBuffer(48);
    this._uF32 = new Float32Array(this._uCpu);
    this._uI32 = new Int32Array(this._uCpu);

    this.rebuildMesh(loadRadiusChunks, outerRadius);
  }

  rebuildMesh(loadRadiusChunks, outerRadius = 2592.0) {
    this.loadRadiusChunks = loadRadiusChunks;
    this.outerRadius = outerRadius;
    if (this.vertexBuffer) this.vertexBuffer.destroy();
    if (this.indexBuffer) this.indexBuffer.destroy();

    // Inner hollow half-width sits cleanly inside the loaded 3D voxel ring even with ±24 m snap offset
    const innerChunks = Math.max(1, loadRadiusChunks - 2);
    const H0 = innerChunks * CHUNK_WORLD_SIZE; // exact multiple of 48 m
    const H1 = Math.max(H0 + 384, 576);        // Ring 0 outer (step 12 m, multiple of 48 m)
    const H2 = Math.max(H1 + 768, 1344);       // Ring 1 outer (step 24 m, multiple of 48 m)
    const H3 = Math.max(H2 + 1248, Math.ceil(outerRadius / 96) * 96); // Ring 2 outer (step 48 m)

    this.innerHalf = H0;
    this.outerHalf = H3;

    // Vertex layout: vec4<f32>(xOffset, zOffset, innerTuckWeight, ringLevel) = 16 bytes/vert
    const verts = [];
    const indices = [];

    const addRing = (step, innerH, outerH, ringLevel, stitchOuter, tuckInner) => {
      const N = Math.round(outerH / step); // guaranteed even since outerH is a multiple of 48 or 96
      const M = Math.round(innerH / step); // guaranteed even
      const side = 2 * N + 1;
      const baseVertex = verts.length / 4;

      // Build grid vertices for [-N .. +N]^2, snapping odd outer-border verts to eliminate T-junctions
      for (let gz = -N; gz <= N; gz++) {
        for (let gx = -N; gx <= N; gx++) {
          let sx = gx;
          let sz = gz;
          if (stitchOuter) {
            const onLR = Math.abs(gx) === N;
            const onTB = Math.abs(gz) === N;
            if (onLR && (Math.abs(gz) & 1) === 1) sz = gz - 1;
            if (onTB && (Math.abs(gx) & 1) === 1) sx = gx - 1;
          }
          // Inner border tuck only on the very inner 1-cell curtain hidden beneath 3D voxels
          let tuck = 0.0;
          if (tuckInner) {
            const maxAbs = Math.max(Math.abs(gx), Math.abs(gz));
            if (maxAbs === M) tuck = 1.0;
            else if (maxAbs === M + 1) tuck = 0.35;
          }
          verts.push(sx * step, sz * step, tuck, ringLevel);
        }
      }

      const vIdx = (gx, gz) => baseVertex + (gz + N) * side + (gx + N);

      for (let gz = -N; gz < N; gz++) {
        for (let gx = -N; gx < N; gx++) {
          // Skip hollow interior covered by finer ring or 3D voxels
          if (gx >= -M && gx < M && gz >= -M && gz < M) continue;

          const p00 = vIdx(gx,     gz);
          const p10 = vIdx(gx + 1, gz);
          const p01 = vIdx(gx,     gz + 1);
          const p11 = vIdx(gx + 1, gz + 1);

          // Choose quad diagonal on outer stitched borders so 2-to-1 transitions are 100% watertight
          const useAltDiag = stitchOuter && (gx === -N || gz === -N);
          if (useAltDiag) {
            // Diagonal (p00, p11) — CCW facing +Y
            indices.push(p00, p01, p11, p00, p11, p10);
          } else {
            // Diagonal (p01, p10) — CCW facing +Y
            indices.push(p00, p01, p10, p01, p11, p10);
          }
        }
      }
    };

    addRing(12.0, H0, H1, 0.0, true,  true);
    addRing(24.0, H1, H2, 1.0, true,  false);
    addRing(48.0, H2, H3, 2.0, false, false);

    const vertF32 = new Float32Array(verts);
    const idxU32 = new Uint32Array(indices);
    this.indexCount = idxU32.length;

    this.vertexBuffer = this.device.createBuffer({
      label: 'horizon-vb',
      size: vertF32.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    this.device.queue.writeBuffer(this.vertexBuffer, 0, vertF32);

    this.indexBuffer = this.device.createBuffer({
      label: 'horizon-ib',
      size: idxU32.byteLength,
      usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
    });
    this.device.queue.writeBuffer(this.indexBuffer, 0, idxU32);
  }

  updateUniforms(originChunkX, originChunkZ, camLocalX, camLocalZ) {
    // Snap clipmap center to exact global integer chunk coordinates (nearest 48 m world grid point)
    // so every vertex stays locked to immutable global (worldX, worldZ) coordinates as the camera flies!
    const snapDeltaX = Math.round(camLocalX / CHUNK_WORLD_SIZE);
    const snapDeltaZ = Math.round(camLocalZ / CHUNK_WORLD_SIZE);
    const snapChunkX = originChunkX + snapDeltaX;
    const snapChunkZ = originChunkZ + snapDeltaZ;

    // snapOffset: xz = offset from originChunk to snapChunk in meters, y = innerHalf, w = outerHalf
    this._uF32[0] = snapDeltaX * CHUNK_WORLD_SIZE;
    this._uF32[1] = this.innerHalf;
    this._uF32[2] = snapDeltaZ * CHUNK_WORLD_SIZE;
    this._uF32[3] = this.outerHalf;

    // worldSnap: reserved
    this._uF32[4] = 0;
    this._uF32[5] = 0;
    this._uF32[6] = 0;
    this._uF32[7] = 0;

    // snapChunk: exact integer global chunk coordinate of clipmap center
    this._uI32[8] = snapChunkX;
    this._uI32[9] = 0;
    this._uI32[10] = snapChunkZ;
    this._uI32[11] = 0;

    this.device.queue.writeBuffer(this.uniformBuffer, 0, this._uCpu);
  }

  destroy() {
    this.vertexBuffer?.destroy();
    this.indexBuffer?.destroy();
    this.uniformBuffer?.destroy();
  }
}
