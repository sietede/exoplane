// Entity Plugin: Sky Leviathan
// Majestic slow-drifting giant airborne filter-feeder with a ribbed gas-sac hull,
// twin stabilizing wing-fins, and trailing bioluminescent sensory barbels.

import { MeshBuilder, ANIM_MODE } from '../world/mesh-handle.js';

export default {
  id: 'skyLeviathan',
  ambientAnimMode: ANIM_MODE.HOVER_PULSE,
  statefulAnimMode: ANIM_MODE.STATEFUL_FLOAT,

  buildMesh() {
    const m = new MeshBuilder();
    // Forward is +Z; build an elongated ribbed horizontal whale/airship hull along Z
    const sections = [
      { z:  2.40, rx: 0.14, ry: 0.12, cy:  0.00, glow: 0.72, anim: 0.15 },
      { z:  1.75, rx: 0.62, ry: 0.48, cy:  0.06, glow: 0.36, anim: 0.35 },
      { z:  0.85, rx: 0.96, ry: 0.72, cy:  0.14, glow: 0.24, anim: 0.68 },
      { z: -0.15, rx: 0.88, ry: 0.66, cy:  0.12, glow: 0.42, anim: 0.82 },
      { z: -1.15, rx: 0.56, ry: 0.42, cy:  0.06, glow: 0.65, anim: 0.60 },
      { z: -2.05, rx: 0.24, ry: 0.20, cy:  0.02, glow: 0.85, anim: 0.42 },
      { z: -2.95, rx: 0.04, ry: 0.04, cy:  0.00, glow: 1.00, anim: 0.35 },
    ];
    const segs = 10;
    const rings = [];
    for (const s of sections) {
      const start = m.verts.length / 8;
      rings.push(start);
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        // Glowing lateral bioluminescent stripe along mid-flanks
        const flankGlow = Math.abs(sa) < 0.42 ? Math.min(1.0, s.glow + 0.52) : s.glow;
        m.addVertex(ca * s.rx, s.cy + sa * s.ry, s.z, ca, sa, 0.0, flankGlow, s.anim);
      }
    }
    for (let r = 0; r < rings.length - 1; r++) {
      const a0 = rings[r], b0 = rings[r + 1];
      for (let i = 0; i < segs; i++) {
        const inx = (i + 1) % segs;
        m.addQuad(a0 + i, a0 + inx, b0 + inx, b0 + i);
      }
    }

    // Twin broad horizontal pectoral stabilizer fins + wide tail flukes
    const addFinPair = (zFront, zBack, xRoot, xTip, yRoot, yTip, aw) => {
      for (const side of [-1, 1]) {
        const r0 = m.addVertex(side * xRoot, yRoot, zFront, 0, 1, 0, 0.25, aw * 0.3);
        const r1 = m.addVertex(side * xRoot, yRoot, zBack,  0, 1, 0, 0.38, aw * 0.4);
        const t0 = m.addVertex(side * xTip,  yTip,  zBack - 0.35, side * 0.2, 0.96, 0, 0.95, aw);
        const t1 = m.addVertex(side * (xTip * 0.72), yTip - 0.04, zBack - 0.85, side * 0.2, 0.96, 0, 1.00, aw);
        if (side < 0) {
          m.addTri(r0, t0, r1);
          m.addTri(r1, t0, t1);
        } else {
          m.addTri(r0, r1, t0);
          m.addTri(r1, t1, t0);
        }
      }
    };
    addFinPair(0.95, -0.35, 0.82, 2.35, 0.06, -0.08, 0.95);
    addFinPair(-1.85, -2.65, 0.16, 1.25, 0.02, 0.04, 0.85);

    // 4 hanging luminous ventral barbels
    for (let b = 0; b < 4; b++) {
      const bz = 1.15 - b * 0.65;
      const side = (b % 2 === 0 ? -1 : 1) * 0.36;
      m.addLathe([
        { y: -0.38, r: 0.055, ox: side, oz: bz, glow: 0.65, anim: 0.35 },
        { y: -1.15, r: 0.032, ox: side * 1.1, oz: bz - 0.18, glow: 0.90, anim: 0.70 },
        { y: -1.95, r: 0.016, ox: side * 0.9, oz: bz - 0.38, glow: 1.00, anim: 1.00 },
      ], 4);
    }
    return m.build();
  },

  initStateful(ent, rng) {
    ent.scale = 2.4 + rng() * 1.7;
    ent.speed = 4.2 + rng() * 2.8;
    ent.yaw = rng() * Math.PI * 2;
    ent.turnRate = (rng() > 0.5 ? 1 : -1) * (0.045 + rng() * 0.065);
    ent.vx = Math.sin(ent.yaw) * ent.speed;
    ent.vz = Math.cos(ent.yaw) * ent.speed;
    ent.vy = 0;
  },

  updateStateful(ent, dt, env) {
    ent.yaw += ent.turnRate * dt;
    let desiredVy = Math.sin(env.time * 0.42 + ent.phase) * 1.2;

    const lookX = ent.wx + Math.sin(ent.yaw) * 18.0;
    const lookZ = ent.wz + Math.cos(ent.yaw) * 18.0;
    const d = env.evalDensity(ent.wx, ent.wy, ent.wz);
    const dAhead = env.evalDensity(lookX, ent.wy, lookZ);
    if (d < 20.0 || dAhead < 16.0) {
      const n = env.evalNormal(ent.wx, ent.wy, ent.wz);
      ent.vx += n[0] * 14.0 * dt;
      ent.vy += Math.max(3.5, n[1] * 16.0) * dt;
      ent.vz += n[2] * 14.0 * dt;
      desiredVy = Math.max(desiredVy, 2.5);
      ent.yaw = Math.atan2(ent.vx, ent.vz);
    } else if (ent.wy > 138.0) {
      desiredVy -= 2.2;
    }

    const blend = Math.min(1.0, dt * 1.3);
    ent.vx += (Math.sin(ent.yaw) * ent.speed - ent.vx) * blend;
    ent.vy += (desiredVy - ent.vy) * blend;
    ent.vz += (Math.cos(ent.yaw) * ent.speed - ent.vz) * blend;

    ent.wx += ent.vx * dt;
    ent.wy = Math.max(12.0, ent.wy + ent.vy * dt);
    ent.wz += ent.vz * dt;

    const dAfter = env.evalDensity(ent.wx, ent.wy, ent.wz);
    if (dAfter < 6.0) {
      const n = env.evalNormal(ent.wx, ent.wy, ent.wz);
      const push = (6.0 - dAfter) + 0.2;
      ent.wx += n[0] * push;
      ent.wy = Math.max(12.0, ent.wy + Math.max(0.2, n[1]) * push);
      ent.wz += n[2] * push;
    }

    ent.yaw = Math.atan2(ent.vx, ent.vz);
    ent.pitch = Math.max(-0.20, Math.min(0.20, -ent.vy / Math.max(4.0, ent.speed)));
  },
};
