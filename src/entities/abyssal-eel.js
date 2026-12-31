// Entity Plugin: Abyssal Eel
// Long sinuous bioluminescent marine serpent with wide translucent dorsal frills
// gliding beneath deep volcanic fjords, cenotes, and abyssal reefs.

import { SEA_LEVEL } from '../config.js';
import { MeshBuilder, ANIM_MODE } from '../world/mesh-handle.js';

export default {
  id: 'abyssalEel',
  habitat: 'water',
  ambientAnimMode: ANIM_MODE.SWIM_ORBIT,
  statefulAnimMode: ANIM_MODE.STATEFUL_SWIM,

  buildMesh() {
    const m = new MeshBuilder();
    // Forward is +Z; elongated serpentine aquatic body + broad horizontal ribbon margins (visible from above!)
    const segs = 10;
    let prevL = -1, prevC = -1, prevR = -1;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const z = 1.75 - t * 5.20;
      const bodyW = (0.34 * Math.sin(Math.min(1.0, t * 3.0) * Math.PI * 0.5 + 0.12)) * (1.0 - t * 0.78);
      const frillW = bodyW + Math.sin(t * Math.PI) * 0.42;
      const yTop = 0.22 * (1.0 - t * 0.75);
      const glowC = 0.45 + t * 0.45;
      const glowE = 0.85 + t * 0.15;
      const anim = t * t * 1.15;

      const iL = m.addVertex(-frillW, 0.04, z, -0.25, 0.96, 0.0, glowE, anim);
      const iC = m.addVertex( 0.00,   yTop, z,  0.00, 1.00, 0.0, glowC, anim * 0.85);
      const iR = m.addVertex( frillW, 0.04, z,  0.25, 0.96, 0.0, glowE, anim);
      if (s > 0) {
        m.addQuad(prevL, prevC, iC, iL);
        m.addQuad(prevC, prevR, iR, iC);
      }
      prevL = iL; prevC = iC; prevR = iR;
    }

    // Glowing lantern whiskers near snout
    for (const side of [-1, 1]) {
      const h0 = m.addVertex(side * 0.14, 0.08, 1.55, 0, 1, 0, 0.85, 0.05);
      const h1 = m.addVertex(side * 0.58, 0.06, 1.92, 0, 1, 0, 1.00, 0.18);
      const h2 = m.addVertex(side * 0.22, 0.06, 1.15, 0, 1, 0, 0.72, 0.12);
      if (side < 0) m.addTri(h0, h1, h2);
      else m.addTri(h0, h2, h1);
    }
    return m.build();
  },

  initStateful(ent, rng) {
    ent.scale = 1.05 + rng() * 0.95;
    ent.speed = 6.2 + rng() * 4.2;
    ent.yaw = rng() * Math.PI * 2;
    ent.turnRate = (rng() > 0.5 ? 1 : -1) * (0.18 + rng() * 0.28);
    const safeDepth = Math.max(1.5, Math.min(6.4, SEA_LEVEL - ent.wy));
    ent.swimDepth = Math.min(safeDepth, 1.8 + rng() * 4.4);
    ent.wy = SEA_LEVEL - ent.swimDepth;
    ent.vx = Math.sin(ent.yaw) * ent.speed;
    ent.vz = Math.cos(ent.yaw) * ent.speed;
    ent.vy = 0;
  },

  updateStateful(ent, dt, env) {
    ent.yaw += ent.turnRate * dt;
    const targetY = SEA_LEVEL - ent.swimDepth + Math.sin(env.time * 0.75 + ent.phase) * 0.85;
    let desiredVy = (targetY - ent.wy) * 1.1;

    const lookX = ent.wx + Math.sin(ent.yaw) * 5.0;
    const lookZ = ent.wz + Math.cos(ent.yaw) * 5.0;
    const d = env.evalDensity(ent.wx, ent.wy, ent.wz);
    const dAhead = env.evalDensity(lookX, ent.wy, lookZ);
    if (d < 5.8 || dAhead < 4.8) {
      const n = env.evalNormal(ent.wx, ent.wy, ent.wz);
      ent.vx += n[0] * 24.0 * dt;
      ent.vz += n[2] * 24.0 * dt;
      desiredVy += Math.max(0.0, n[1] * 8.0);
      ent.yaw = Math.atan2(ent.vx, ent.vz);
    }

    const blend = Math.min(1.0, dt * 2.6);
    ent.vx += (Math.sin(ent.yaw) * ent.speed - ent.vx) * blend;
    ent.vy += (desiredVy - ent.vy) * blend;
    ent.vz += (Math.cos(ent.yaw) * ent.speed - ent.vz) * blend;

    ent.wx += ent.vx * dt;
    ent.wy = Math.min(SEA_LEVEL - 1.25, ent.wy + ent.vy * dt);
    ent.wz += ent.vz * dt;

    const dAfter = env.evalDensity(ent.wx, ent.wy, ent.wz);
    if (dAfter < 1.7) {
      const n = env.evalNormal(ent.wx, ent.wy, ent.wz);
      const push = (1.7 - dAfter) + 0.1;
      ent.wx += n[0] * push;
      ent.wy = Math.min(SEA_LEVEL - 1.25, ent.wy + Math.max(0.0, n[1]) * push);
      ent.wz += n[2] * push;
    }

    ent.yaw = Math.atan2(ent.vx, ent.vz);
    ent.pitch = Math.max(-0.20, Math.min(0.20, -ent.vy / Math.max(3.5, ent.speed)));
  },
};
