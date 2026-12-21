// Entity Plugin: Gliding Alien Sky-Ray
// Sleek diamond-wing manta creature that banks and glides above canyons and arches.

import { MeshBuilder, ANIM_MODE } from '../world/mesh-handle.js';

export default {
  id: 'skyRay',
  ambientAnimMode: ANIM_MODE.ORBIT_FLAP,
  statefulAnimMode: ANIM_MODE.STATEFUL_WING,

  buildMesh() {
    const m = new MeshBuilder();
    // Forward is +Z; graceful curved-wing alien manta with sculpted dorsal ridge & trailing ribbon tail
    const nose  = m.addVertex( 0.00,  0.04,  1.28,  0.0,  0.75,  0.65, 0.35, 0.00);
    const headT = m.addVertex( 0.00,  0.22,  0.65,  0.0,  0.96,  0.28, 0.14, 0.02);
    const midT  = m.addVertex( 0.00,  0.30,  0.00,  0.0,  1.00,  0.00, 0.08, 0.04);
    const midB  = m.addVertex( 0.00, -0.16,  0.08,  0.0, -1.00,  0.00, 0.24, 0.04);
    const tailM = m.addVertex( 0.00,  0.07, -0.95,  0.0,  0.95, -0.30, 0.18, 0.16);
    const tail2 = m.addVertex( 0.00,  0.03, -1.85,  0.0,  0.98, -0.15, 0.65, 0.35);
    const tailT = m.addVertex( 0.00,  0.00, -2.75,  0.0,  1.00,  0.00, 0.96, 0.58);

    // Sweeping 3-section curved manta wings (left & right)
    const wL0 = m.addVertex(-0.55,  0.14,  0.52, -0.20, 0.96,  0.18, 0.18, 0.22);
    const wL1 = m.addVertex(-1.28,  0.12,  0.18, -0.32, 0.94,  0.05, 0.32, 0.58);
    const wL2 = m.addVertex(-2.15,  0.02, -0.38, -0.45, 0.88, -0.12, 0.95, 1.00);
    const wLb = m.addVertex(-0.88,  0.06, -0.58, -0.25, 0.95, -0.20, 0.42, 0.45);

    const wR0 = m.addVertex( 0.55,  0.14,  0.52,  0.20, 0.96,  0.18, 0.18, 0.22);
    const wR1 = m.addVertex( 1.28,  0.12,  0.18,  0.32, 0.94,  0.05, 0.32, 0.58);
    const wR2 = m.addVertex( 2.15,  0.02, -0.38,  0.45, 0.88, -0.12, 0.95, 1.00);
    const wRb = m.addVertex( 0.88,  0.06, -0.58,  0.25, 0.95, -0.20, 0.42, 0.45);

    // Dorsal surface
    m.addTri(nose, wL0, headT);
    m.addTri(nose, headT, wR0);
    m.addTri(headT, wL0, midT);
    m.addTri(headT, midT, wR0);
    m.addTri(wL0, wL1, midT);
    m.addTri(wR0, midT, wR1);
    m.addTri(wL1, wL2, wLb);
    m.addTri(wL1, wLb, midT);
    m.addTri(midT, wLb, tailM);
    m.addTri(wR1, wRb, wR2);
    m.addTri(wR1, midT, wRb);
    m.addTri(midT, tailM, wRb);
    m.addTri(tailM, wLb, tail2);
    m.addTri(tailM, tail2, wRb);
    m.addTri(tail2, wLb, tailT);
    m.addTri(tail2, tailT, wRb);

    // Ventral underside
    m.addTri(nose, midB, wL0);
    m.addTri(nose, wR0, midB);
    m.addTri(wL0, midB, wL1);
    m.addTri(wR0, wR1, midB);
    m.addTri(wL1, wLb, wL2);
    m.addTri(wL1, midB, wLb);
    m.addTri(midB, tailM, wLb);
    m.addTri(wR1, wR2, wRb);
    m.addTri(wR1, wRb, midB);
    m.addTri(midB, wRb, tailM);
    m.addTri(tailM, tail2, wLb);
    m.addTri(tailM, wRb, tail2);

    return m.build();
  },

  initStateful(ent, rng) {
    ent.scale = 0.85 + rng() * 0.80;
    ent.speed = 11.0 + rng() * 8.0;
    ent.yaw = rng() * Math.PI * 2;
    ent.turnRate = (rng() > 0.5 ? 1 : -1) * (0.18 + rng() * 0.26);
    ent.vx = Math.sin(ent.yaw) * ent.speed;
    ent.vz = Math.cos(ent.yaw) * ent.speed;
    ent.vy = 0;
  },

  updateStateful(ent, dt, env) {
    // Graceful sweeping circular flight with SDF terrain clearance
    ent.yaw += ent.turnRate * dt;

    let desiredVy = Math.sin(env.time * 0.7 + ent.phase) * 2.2;
    const lookX = ent.wx + Math.sin(ent.yaw) * 12.0;
    const lookZ = ent.wz + Math.cos(ent.yaw) * 12.0;
    const d = env.evalDensity(ent.wx, ent.wy, ent.wz);
    const dAhead = env.evalDensity(lookX, ent.wy, lookZ);
    if (d < 14.0 || dAhead < 10.0) {
      const n = env.evalNormal(ent.wx, ent.wy, ent.wz);
      ent.vx += n[0] * 32.0 * dt;
      ent.vy += Math.max(4.5, n[1] * 30.0) * dt;
      ent.vz += n[2] * 32.0 * dt;
      desiredVy = Math.max(desiredVy, 3.5);
      ent.yaw = Math.atan2(ent.vx, ent.vz);
    } else if (ent.wy > 135.0) {
      desiredVy -= 3.5;
    }

    const desiredVx = Math.sin(ent.yaw) * ent.speed;
    const desiredVz = Math.cos(ent.yaw) * ent.speed;
    const blend = Math.min(1.0, dt * 2.4);
    ent.vx += (desiredVx - ent.vx) * blend;
    ent.vy += (desiredVy - ent.vy) * blend;
    ent.vz += (desiredVz - ent.vz) * blend;

    ent.wx += ent.vx * dt;
    ent.wy = Math.max(2.5, ent.wy + ent.vy * dt);
    ent.wz += ent.vz * dt;

    const dAfter = env.evalDensity(ent.wx, ent.wy, ent.wz);
    if (dAfter < 3.0) {
      const n = env.evalNormal(ent.wx, ent.wy, ent.wz);
      const push = (3.0 - dAfter) + 0.15;
      ent.wx += n[0] * push;
      ent.wy = Math.max(2.5, ent.wy + n[1] * push);
      ent.wz += n[2] * push;
      const vn = ent.vx * n[0] + ent.vy * n[1] + ent.vz * n[2];
      if (vn < 0) {
        ent.vx -= vn * n[0] * 1.25;
        ent.vy -= vn * n[1] * 1.25;
        ent.vz -= vn * n[2] * 1.25;
      }
    }

    ent.yaw = Math.atan2(ent.vx, ent.vz);
    ent.pitch = Math.max(-0.45, Math.min(0.45, -ent.vy / Math.max(4.0, ent.speed)));
  },
};
