// Entity Plugin: Voltaic Arc-Wisp
// High-energy crackling electrical sprite with jagged diamond-arc wings and twin plasma tails
// that zips erratically around high peaks and fulgurite spires during Voltaic Squalls.

import { MeshBuilder, ANIM_MODE } from '../world/mesh-handle.js';

export default {
  id: 'arcWisp',
  habitat: 'air',
  ambientAnimMode: ANIM_MODE.ORBIT_FLAP,
  statefulAnimMode: ANIM_MODE.STATEFUL_WING,

  buildMesh() {
    const m = new MeshBuilder();
    // Luminous faceted plasma core
    m.addLathe([
      { y: -0.22, r: 0.02, glow: 1.0, anim: 0.0 },
      { y:  0.00, r: 0.24, glow: 1.0, anim: 0.0 },
      { y:  0.22, r: 0.02, glow: 1.0, anim: 0.0 },
    ], 5);

    // Jagged lightning-bolt twin wings
    const head = m.addVertex( 0.00,  0.04,  0.62, 0, 1, 0, 1.0, 0.0);
    const tail = m.addVertex( 0.00,  0.00, -0.58, 0, 1, 0, 0.9, 0.15);

    for (const side of [-1, 1]) {
      const w0 = m.addVertex(side * 0.56,  0.20,  0.34, 0, 1, 0, 0.95, 0.65);
      const w1 = m.addVertex(side * 1.18, -0.05,  0.05, 0, 1, 0, 1.00, 1.00);
      const w2 = m.addVertex(side * 0.72,  0.14, -0.42, 0, 1, 0, 0.96, 0.85);
      const prong = m.addVertex(side * 0.34, -0.06, -1.28, 0, 1, 0, 1.00, 0.75);
      if (side < 0) {
        m.addTri(head, w0, tail);
        m.addTri(w0, w1, w2);
        m.addTri(w0, w2, tail);
        m.addTri(tail, w2, prong);
      } else {
        m.addTri(head, tail, w0);
        m.addTri(w0, w2, w1);
        m.addTri(w0, tail, w2);
        m.addTri(tail, prong, w2);
      }
    }
    return m.build();
  },

  initStateful(ent, rng) {
    ent.scale = 0.58 + rng() * 0.55;
    ent.speed = 13.5 + rng() * 8.0;
    ent.yaw = rng() * Math.PI * 2;
    ent.jinkTimer = 0.25 + rng() * 0.65;
    ent.vx = Math.sin(ent.yaw) * ent.speed;
    ent.vz = Math.cos(ent.yaw) * ent.speed;
    ent.vy = 0;
  },

  updateStateful(ent, dt, env) {
    ent.jinkTimer -= dt;
    if (ent.jinkTimer <= 0) {
      ent.jinkTimer = 0.28 + Math.random() * 0.75;
      // Sharp electric jink turns
      ent.yaw += (Math.random() - 0.5) * 2.8;
      ent.vy += (Math.random() - 0.5) * 9.5;
    }

    const lookX = ent.wx + Math.sin(ent.yaw) * 8.0;
    const lookZ = ent.wz + Math.cos(ent.yaw) * 8.0;
    const d = env.evalDensity(ent.wx, ent.wy, ent.wz);
    const dAhead = env.evalDensity(lookX, ent.wy, lookZ);
    if (d < 8.0 || dAhead < 6.0) {
      const n = env.evalNormal(ent.wx, ent.wy, ent.wz);
      ent.vx += n[0] * 44.0 * dt;
      ent.vy += Math.max(4.0, n[1] * 40.0) * dt;
      ent.vz += n[2] * 44.0 * dt;
      ent.yaw = Math.atan2(ent.vx, ent.vz);
    } else if (ent.wy > 130.0) {
      ent.vy -= 5.0 * dt;
    }

    const desiredVx = Math.sin(ent.yaw) * ent.speed;
    const desiredVz = Math.cos(ent.yaw) * ent.speed;
    const blend = Math.min(1.0, dt * 6.5);
    ent.vx += (desiredVx - ent.vx) * blend;
    ent.vz += (desiredVz - ent.vz) * blend;
    ent.vy *= Math.exp(-dt * 2.2);

    ent.wx += ent.vx * dt;
    ent.wy = Math.max(4.0, ent.wy + ent.vy * dt);
    ent.wz += ent.vz * dt;

    const dAfter = env.evalDensity(ent.wx, ent.wy, ent.wz);
    if (dAfter < 2.5) {
      const n = env.evalNormal(ent.wx, ent.wy, ent.wz);
      const push = (2.5 - dAfter) + 0.15;
      ent.wx += n[0] * push;
      ent.wy = Math.max(4.0, ent.wy + n[1] * push);
      ent.wz += n[2] * push;
    }

    ent.yaw = Math.atan2(ent.vx, ent.vz);
    ent.pitch = Math.max(-0.55, Math.min(0.55, -ent.vy * 0.06));
  },
};
