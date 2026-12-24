// Entity Plugin: Cinder Ash-Drifter
// Armored volcanic thermal glider with dark segmented carapace, glowing ember vents,
// and wide thermal-soaring wings that circles lazily through Cinderfall Drifts.

import { MeshBuilder, ANIM_MODE } from '../world/mesh-handle.js';

export default {
  id: 'ashDrifter',
  habitat: 'air',
  ambientAnimMode: ANIM_MODE.ORBIT_FLAP,
  statefulAnimMode: ANIM_MODE.STATEFUL_WING,

  buildMesh() {
    const m = new MeshBuilder();
    // Armored chitinous fuselage along +Z with glowing ventral ember belly
    const nose  = m.addVertex( 0.00,  0.04,  1.05, 0,  0.6,  0.8, 0.25, 0.0);
    const domeF = m.addVertex( 0.00,  0.34,  0.42, 0,  0.95, 0.3, 0.06, 0.0);
    const domeM = m.addVertex( 0.00,  0.38, -0.18, 0,  1.00, 0.0, 0.08, 0.02);
    const domeB = m.addVertex( 0.00,  0.22, -0.92, 0,  0.92,-0.38, 0.22, 0.08);
    const belly = m.addVertex( 0.00, -0.22,  0.05, 0, -1.00, 0.0, 1.00, 0.02);
    const tail  = m.addVertex( 0.00,  0.02, -1.72, 0,  0.80,-0.60, 0.85, 0.28);

    // Swept dual-panel ember-rimmed glider wings
    for (const side of [-1, 1]) {
      const s0 = m.addVertex(side * 0.48,  0.16,  0.44, side * 0.3, 0.94, 0.12, 0.14, 0.18);
      const s1 = m.addVertex(side * 1.42,  0.22,  0.08, side * 0.35, 0.93, 0.0, 0.35, 0.62);
      const s2 = m.addVertex(side * 2.28,  0.08, -0.56, side * 0.45, 0.89,-0.1, 0.96, 1.00);
      const sb = m.addVertex(side * 0.96,  0.04, -0.78, side * 0.28, 0.95,-0.18, 0.72, 0.44);

      if (side < 0) {
        m.addTri(nose, s0, domeF);
        m.addTri(domeF, s0, domeM);
        m.addTri(s0, s1, domeM);
        m.addTri(s1, s2, sb);
        m.addTri(s1, sb, domeM);
        m.addTri(domeM, sb, domeB);
        m.addTri(domeB, sb, tail);
        // Underside
        m.addTri(nose, belly, s0);
        m.addTri(s0, belly, s1);
        m.addTri(s1, belly, sb);
        m.addTri(s1, sb, s2);
        m.addTri(belly, domeB, sb);
        m.addTri(belly, tail, domeB);
      } else {
        m.addTri(nose, domeF, s0);
        m.addTri(domeF, domeM, s0);
        m.addTri(s0, domeM, s1);
        m.addTri(s1, sb, s2);
        m.addTri(s1, domeM, sb);
        m.addTri(domeM, domeB, sb);
        m.addTri(domeB, tail, sb);
        // Underside
        m.addTri(nose, s0, belly);
        m.addTri(s0, s1, belly);
        m.addTri(s1, sb, belly);
        m.addTri(s1, s2, sb);
        m.addTri(belly, sb, domeB);
        m.addTri(belly, domeB, tail);
      }
    }

    return m.build();
  },

  initStateful(ent, rng) {
    ent.scale = 0.90 + rng() * 0.75;
    ent.speed = 8.2 + rng() * 4.5;
    ent.yaw = rng() * Math.PI * 2;
    ent.turnRate = (rng() > 0.5 ? 1 : -1) * (0.24 + rng() * 0.24);
    ent.vx = Math.sin(ent.yaw) * ent.speed;
    ent.vz = Math.cos(ent.yaw) * ent.speed;
    ent.vy = 0;
  },

  updateStateful(ent, dt, env) {
    // Lazy rising-and-gliding thermal spirals
    ent.yaw += ent.turnRate * dt;
    let desiredVy = Math.sin(env.time * 0.55 + ent.phase) * 2.4 + 0.35;

    const lookX = ent.wx + Math.sin(ent.yaw) * 12.0;
    const lookZ = ent.wz + Math.cos(ent.yaw) * 12.0;
    const d = env.evalDensity(ent.wx, ent.wy, ent.wz);
    const dAhead = env.evalDensity(lookX, ent.wy, lookZ);
    if (d < 12.0 || dAhead < 9.0) {
      const n = env.evalNormal(ent.wx, ent.wy, ent.wz);
      ent.vx += n[0] * 28.0 * dt;
      ent.vy += Math.max(3.5, n[1] * 26.0) * dt;
      ent.vz += n[2] * 28.0 * dt;
      desiredVy = Math.max(desiredVy, 3.0);
    } else if (ent.wy > 118.0) {
      desiredVy -= 3.2;
    }

    const desiredVx = Math.sin(ent.yaw) * ent.speed;
    const desiredVz = Math.cos(ent.yaw) * ent.speed;
    const blend = Math.min(1.0, dt * 2.1);
    ent.vx += (desiredVx - ent.vx) * blend;
    ent.vy += (desiredVy - ent.vy) * blend;
    ent.vz += (desiredVz - ent.vz) * blend;

    ent.wx += ent.vx * dt;
    ent.wy = Math.max(3.0, ent.wy + ent.vy * dt);
    ent.wz += ent.vz * dt;

    const dAfter = env.evalDensity(ent.wx, ent.wy, ent.wz);
    if (dAfter < 2.8) {
      const n = env.evalNormal(ent.wx, ent.wy, ent.wz);
      const push = (2.8 - dAfter) + 0.15;
      ent.wx += n[0] * push;
      ent.wy = Math.max(3.0, ent.wy + n[1] * push);
      ent.wz += n[2] * push;
    }

    ent.yaw = Math.atan2(ent.vx, ent.vz);
    ent.pitch = Math.max(-0.42, Math.min(0.42, -ent.vy / Math.max(4.0, ent.speed)));
  },
};
