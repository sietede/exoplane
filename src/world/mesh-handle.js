// Standard MeshHandle abstraction & procedural geometry builder.
// Any prop, creature, structure, or future glTF/GLB loader produces a MeshHandle
// with identical GPU vertex/index buffers: [px, py, pz, nx, ny, nz, u, v] (32 bytes/vert).

export const ANIM_MODE = {
  STATIC: 0,
  WIND_SWAY: 1,
  CEILING_SWAY: 2,
  HOVER_PULSE: 3,
  ORBIT_FLAP: 4,
  SPORE_DRIFT: 5,
  STATEFUL_WING: 6,
  STATEFUL_FLOAT: 7,
  SWIM_ORBIT: 8,
  STATEFUL_SWIM: 9,
  SURFACE_PULSE: 10,
  WIND_STREAK: 11,
  GRAV_FLOAT: 12,
  EMBER_FALL: 13,
  ASTRAL_DRIFT: 14,
  VOLTAIC_ARC: 15,
};

export class MeshBuilder {
  constructor() {
    this.verts = [];   // 8 floats per vertex: px, py, pz, nx, ny, nz, glowMask, animWeight
    this.indices = [];
  }

  addVertex(px, py, pz, nx, ny, nz, glowMask = 0.0, animWeight = 0.0) {
    const len = Math.hypot(nx, ny, nz) || 1.0;
    const idx = this.verts.length / 8;
    this.verts.push(px, py, pz, nx / len, ny / len, nz / len, glowMask, animWeight);
    return idx;
  }

  addTri(a, b, c) {
    this.indices.push(a, b, c);
  }

  addQuad(a, b, c, d) {
    this.indices.push(a, b, c, a, c, d);
  }

  // Add a tapered cylinder/tube along a list of rings: [{y, r, ox, oz, glow, anim}]
  addLathe(rings, segments = 7) {
    const ringStarts = [];
    for (let r = 0; r < rings.length; r++) {
      const ring = rings[r];
      const ox = ring.ox || 0;
      const oz = ring.oz || 0;
      const start = this.verts.length / 8;
      ringStarts.push(start);

      const prev = rings[Math.max(0, r - 1)];
      const next = rings[Math.min(rings.length - 1, r + 1)];
      const dy = (next.y - prev.y) || 0.01;
      const dr = (next.r - prev.r);

      for (let s = 0; s < segments; s++) {
        const ang = (s / segments) * Math.PI * 2;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        const px = ox + ca * ring.r;
        const pz = oz + sa * ring.r;
        const nx = ca * dy;
        const ny = -dr;
        const nz = sa * dy;
        this.addVertex(px, ring.y, pz, nx, ny, nz, ring.glow ?? 0.0, ring.anim ?? 0.0);
      }
    }

    for (let r = 0; r < rings.length - 1; r++) {
      const a0 = ringStarts[r];
      const b0 = ringStarts[r + 1];
      for (let s = 0; s < segments; s++) {
        const sNext = (s + 1) % segments;
        this.addQuad(a0 + s, a0 + sNext, b0 + sNext, b0 + s);
      }
    }

    // Close open buried root/attachment bases (anim == 0) with a subtle tapered cap
    // so native props & crystals look solid from underneath when levitating in Grav-Shear rifts.
    if (rings.length >= 2) {
      const r0 = rings[0];
      const r1 = rings[1];
      if (r0.r > 0.06 && (r0.anim ?? 0.0) === 0.0) {
        const isGroundBase = r0.y < -0.02 && r1.y > r0.y;
        const isCeilBase = r0.y > 0.05 && r1.y < r0.y;
        if (isGroundBase || isCeilBase) {
          const capSign = isGroundBase ? -1.0 : 1.0;
          const capDepth = Math.min(0.20, r0.r * 0.24);
          const ox0 = r0.ox || 0;
          const oz0 = r0.oz || 0;
          const centerIdx = this.addVertex(
            ox0, r0.y + capSign * capDepth, oz0,
            0.0, capSign, 0.0,
            r0.glow ?? 0.0, 0.0
          );
          const a0 = ringStarts[0];
          for (let s = 0; s < segments; s++) {
            const sNext = (s + 1) % segments;
            if (isGroundBase) {
              this.addTri(centerIdx, a0 + s, a0 + sNext);
            } else {
              this.addTri(centerIdx, a0 + sNext, a0 + s);
            }
          }
        }
      }
    }
  }

  // Add an oriented box/prism (useful for crystals, monoliths, alien rings)
  addPrism(cx, cy, cz, rx, ry, rz, segments = 6, tiltX = 0, tiltZ = 0, glowTop = 1.0, glowBot = 0.2, animTop = 0.0) {
    const rings = [
      { y: cy, r: rx, ox: cx, oz: cz, glow: glowBot, anim: 0.0 },
      { y: cy + ry * 0.78, r: rx * 0.82, ox: cx + tiltX * 0.78, oz: cz + tiltZ * 0.78, glow: glowTop * 0.85, anim: animTop * 0.7 },
      { y: cy + ry, r: 0.02, ox: cx + tiltX, oz: cz + tiltZ, glow: glowTop, anim: animTop },
    ];
    // Slightly scale Z independently via temporary ring hack if rz != rx
    const startVert = this.verts.length / 8;
    this.addLathe(rings, segments);
    if (Math.abs(rz - rx) > 1e-4 && rx > 1e-4) {
      const ratio = rz / rx;
      for (let i = startVert; i < this.verts.length / 8; i++) {
        const z = this.verts[i * 8 + 2] - cz;
        this.verts[i * 8 + 2] = cz + z * ratio;
      }
    }
  }

  build() {
    let maxR = 0.1;
    for (let i = 0; i < this.verts.length; i += 8) {
      const d = Math.hypot(this.verts[i], this.verts[i + 1], this.verts[i + 2]);
      if (d > maxR) maxR = d;
    }
    return {
      vertices: new Float32Array(this.verts),
      indices: new Uint32Array(this.indices),
      boundsRadius: maxR,
    };
  }
}

// Ensure every triangle's geometric winding (p1-p0)x(p2-p0) aligns with its averaged outward vertex normal (CCW).
function orientOutwardCCW(vertices, indices) {
  for (let i = 0; i < indices.length; i += 3) {
    const i0 = indices[i] * 8;
    const i1 = indices[i + 1] * 8;
    const i2 = indices[i + 2] * 8;
    const e1x = vertices[i1] - vertices[i0];
    const e1y = vertices[i1 + 1] - vertices[i0 + 1];
    const e1z = vertices[i1 + 2] - vertices[i0 + 2];
    const e2x = vertices[i2] - vertices[i0];
    const e2y = vertices[i2 + 1] - vertices[i0 + 1];
    const e2z = vertices[i2 + 2] - vertices[i0 + 2];
    const gx = e1y * e2z - e1z * e2y;
    const gy = e1z * e2x - e1x * e2z;
    const gz = e1x * e2y - e1y * e2x;
    const nx = vertices[i0 + 3] + vertices[i1 + 3] + vertices[i2 + 3];
    const ny = vertices[i0 + 4] + vertices[i1 + 4] + vertices[i2 + 4];
    const nz = vertices[i0 + 5] + vertices[i1 + 5] + vertices[i2 + 5];
    if (gx * nx + gy * ny + gz * nz < 0) {
      const tmp = indices[i + 1];
      indices[i + 1] = indices[i + 2];
      indices[i + 2] = tmp;
    }
  }
}

export class MeshRegistry {
  constructor() {
    this.byId = new Map();
    this.list = [];
  }

  register(id, animMode, buildFn, options = {}) {
    if (this.byId.has(id)) return this.byId.get(id);
    const meshId = this.list.length;
    const cpuData = buildFn();
    const cullBack = Boolean(options.cullBack);
    if (cullBack) {
      orientOutwardCCW(cpuData.vertices, cpuData.indices);
    }
    const handle = {
      id,
      meshId,
      animMode,
      cullBack,
      cpuData,
      vertexBuffer: null,
      indexBuffer: null,
      indexCount: cpuData.indices.length,
      boundsRadius: cpuData.boundsRadius,
    };
    this.byId.set(id, handle);
    this.list.push(handle);
    return handle;
  }

  get(id) {
    return this.byId.get(id);
  }

  uploadAll(device) {
    for (const h of this.list) {
      h.vertexBuffer = device.createBuffer({
        label: `mesh-vb-${h.id}`,
        size: Math.max(32, h.cpuData.vertices.byteLength),
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
      });
      device.queue.writeBuffer(h.vertexBuffer, 0, h.cpuData.vertices);

      h.indexBuffer = device.createBuffer({
        label: `mesh-ib-${h.id}`,
        size: Math.max(16, h.cpuData.indices.byteLength),
        usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
      });
      device.queue.writeBuffer(h.indexBuffer, 0, h.cpuData.indices);
    }
  }
}
