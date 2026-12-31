// Entity Plugin: Lantern Scarab
// Armored iridescent flying alien beetle with split raised elytra wing-shells
// and a luminous pulsing abdominal lantern that darts energetically over basins & arches.

import { MeshBuilder, ANIM_MODE } from '../world/mesh-handle.js';

export default {
  id: 'lanternScarab',
  ambientAnimMode: ANIM_MODE.ORBIT_FLAP,
  statefulAnimMode: ANIM_MODE.STATEFUL_WING,

  buildMesh() {
    const m = new MeshBuilder();
    // Forward is +Z; armored rounded thorax + glowing rear lantern abdomen
    const body = [
      { z:  0.86, rx: 0.16, ry: 0.14, cy:  0.04, glow: 0.25 },
      { z:  0.46, rx: 0.44, ry: 0.34, cy:  0.08, glow: 0.12 },
      { z: -0.05, rx: 0.50, ry: 0.38, cy:  0.06, glow: 0.18 },
      { z: -0.58, rx: 0.42, ry: 0.34, cy:  0.00, glow: 0.88 }, // glowing lantern core
      { z: -1.04, rx: 0.24, ry: 0.22, cy: -0.04, glow: 1.00 },
      { z: -1.28, rx: 0.04, ry: 0.04, cy: -0.05, glow: 1.00 },
    ];
    const segs = 8;
    const rings = [];
    for (const s of body) {
      const start = m.verts.length / 8;
      rings.push(start);
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        m.addVertex(ca * s.rx, s.cy + sa * s.ry, s.z, ca, sa, 0, s.glow, 0.04);
      }
    }
    for (let r = 0; r < rings.length - 1; r++) {
      const a0 = rings[r], b0 = rings[r + 1];
      for (let i = 0; i < segs; i++) {
        const inx = (i + 1) % segs;
        m.addQuad(a0 + i, a0 + inx, b0 + inx, b0 + i);
      }
    }

    // Raised split elytra armor shells + rapid translucent flight wings beneath
    for (const side of [-1, 1]) {
      // Flared elytra shield
      const e0 = m.addVertex(side * 0.18, 0.32,  0.34, side * 0.3, 0.9, 0.2, 0.15, 0.10);
      const e1 = m.addVertex(side * 0.88, 0.72, -0.06, side * 0.5, 0.8, 0.0, 0.45, 0.25);
      const e2 = m.addVertex(side * 0.62, 0.54, -0.68, side * 0.4, 0.8, -0.3, 0.35, 0.22);
      // Fast flapping lower wing
      const w0 = m.addVertex(side * 0.30, 0.16,  0.22, 0, 1, 0, 0.60, 0.20);
      const w1 = m.addVertex(side * 1.48, 0.22, -0.14, side * 0.3, 0.94, 0, 0.98, 1.00);
      const w2 = m.addVertex(side * 0.96, 0.06, -0.78, side * 0.2, 0.96, -0.2, 0.88, 0.85);
      if (side < 0) {
        m.addTri(e0, e1, e2);
        m.addTri(w0, w1, w2);
      } else {
        m.addTri(e0, e2, e1);
        m.addTri(w0, w2, w1);
      }
    }
    return m.build();
  },

  initStateful(ent, rng) {
    ent.scale = 0.58 + rng() * 0.55;
    ent.speed = 11.0 + rng() * 6.5;
    ent.yaw = rng() * Math.PI * 2;
    ent.dartTimer = 0.9 + rng() * 1.8;
    ent.turnRate = (rng() - 0.5) * 1.8;
    ent.vx = Math.sin(ent.yaw) * ent.speed;
    ent.vz = Math.cos(ent.yaw) * ent.speed;
    ent.vy = 0;
  },

  updateStateful(ent, dt, env) {
    ent.dartTimer -= dt;
    if (ent.dartTimer <= 0) {
      ent.dartTimer = 0.8 + Math.random() * 2.0;
      ent.turnRate = (Math.random() - 0.5) * 2.4;
    }
    ent.yaw += ent.turnRate * dt;
    let desiredVy = Math.sin(env.time * 2.2 + ent.phase) * 2.6;

    const d = env.evalDensity(ent.wx, ent.wy, ent.wz);
    if (d < 8.5) {
      const n = env.evalNormal(ent.wx, ent.wy, ent.wz);
      ent.vx += n[0] * 30.0 * dt;
      ent.vy += Math.max(4.0, n[1] * 26.0) * dt;
      ent.vz += n[2] * 30.0 * dt;
      ent.yaw = Math.atan2(ent.vx, ent.vz);
    } else if (ent.wy > 125.0) {
      desiredVy -= 3.0;
    }

    const blend = Math.min(1.0, dt * 3.8);
    ent.vx += (Math.sin(ent.yaw) * ent.speed - ent.vx) * blend;
    ent.vy += (desiredVy - ent.vy) * blend;
    ent.vz += (Math.cos(ent.yaw) * ent.speed - ent.vz) * blend;

    ent.wx += ent.vx * dt;
    ent.wy = Math.max(2.5, ent.wy + ent.vy * dt);
    ent.wz += ent.vz * dt;

    const dAfter = env.evalDensity(ent.wx, ent.wy, ent.wz);
    if (dAfter < 2.2) {
      const n = env.evalNormal(ent.wx, ent.wy, ent.wz);
      const push = (2.2 - dAfter) + 0.1;
      ent.wx += n[0] * push;
      ent.wy = Math.max(2.5, ent.wy + n[1] * push);
      ent.wz += n[2] * push;
    }

    ent.yaw = Math.atan2(ent.vx, ent.vz);
    ent.pitch = Math.max(-0.4, Math.min(0.4, -ent.vy / Math.max(3.0, ent.speed)));
  },
};
