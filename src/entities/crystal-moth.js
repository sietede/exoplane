// Entity Plugin: Darting Crystal-Moth
// Small glowing twin-wing alien insect/sprite that weaves rapidly around spires & crystal beds.

import { MeshBuilder, ANIM_MODE } from '../world/mesh-handle.js';

export default {
  id: 'crystalMoth',
  ambientAnimMode: ANIM_MODE.ORBIT_FLAP,
  statefulAnimMode: ANIM_MODE.STATEFUL_WING,

  buildMesh() {
    const m = new MeshBuilder();
    const head = m.addVertex( 0.0,  0.02,  0.42, 0, 1, 0, 1.0, 0.0);
    const body = m.addVertex( 0.0,  0.00, -0.35, 0, 1, 0, 0.8, 0.0);
    const wLF  = m.addVertex(-0.82, 0.14,  0.26, 0, 1, 0, 1.0, 1.0);
    const wLB  = m.addVertex(-0.56,-0.04, -0.40, 0, 1, 0, 0.9, 0.8);
    const wRF  = m.addVertex( 0.82, 0.14,  0.26, 0, 1, 0, 1.0, 1.0);
    const wRB  = m.addVertex( 0.56,-0.04, -0.40, 0, 1, 0, 0.9, 0.8);

    // Double-sided luminous crystal wings
    m.addTri(head, wLF, body); m.addTri(head, body, wLF);
    m.addTri(body, wLF, wLB);  m.addTri(body, wLB, wLF);
    m.addTri(head, body, wRF); m.addTri(head, wRF, body);
    m.addTri(body, wRB, wRF);  m.addTri(body, wRF, wRB);

    return m.build();
  },

  initStateful(ent, rng) {
    ent.scale = 0.65 + rng() * 0.7;
    ent.speed = 7.5 + rng() * 6.5;
    ent.yaw = rng() * Math.PI * 2;
    ent.dartTimer = 0.6 + rng() * 1.4;
    ent.vx = Math.sin(ent.yaw) * ent.speed;
    ent.vz = Math.cos(ent.yaw) * ent.speed;
    ent.vy = 0;
  },

  updateStateful(ent, dt, env) {
    ent.dartTimer -= dt;
    if (ent.dartTimer <= 0) {
      ent.dartTimer = 0.8 + Math.random() * 1.8;
      ent.yaw += (Math.random() - 0.5) * 2.4;
      ent.vy += (Math.random() - 0.5) * 5.0;
    }

    const lookX = ent.wx + Math.sin(ent.yaw) * 6.0;
    const lookZ = ent.wz + Math.cos(ent.yaw) * 6.0;
    const d = env.evalDensity(ent.wx, ent.wy, ent.wz);
    const dAhead = env.evalDensity(lookX, ent.wy, lookZ);
    if (d < 6.5 || dAhead < 5.0) {
      const n = env.evalNormal(ent.wx, ent.wy, ent.wz);
      ent.vx += n[0] * 34.0 * dt;
      ent.vy += Math.max(3.0, n[1] * 34.0) * dt;
      ent.vz += n[2] * 34.0 * dt;
      ent.yaw = Math.atan2(ent.vx, ent.vz);
    }

    const desiredVx = Math.sin(ent.yaw) * ent.speed;
    const desiredVz = Math.cos(ent.yaw) * ent.speed;
    const blend = Math.min(1.0, dt * 4.0);
    ent.vx += (desiredVx - ent.vx) * blend;
    ent.vz += (desiredVz - ent.vz) * blend;
    ent.vy *= Math.exp(-dt * 1.5);

    ent.wx += ent.vx * dt;
    ent.wy = Math.max(2.0, ent.wy + ent.vy * dt);
    ent.wz += ent.vz * dt;

    const dAfter = env.evalDensity(ent.wx, ent.wy, ent.wz);
    if (dAfter < 2.0) {
      const n = env.evalNormal(ent.wx, ent.wy, ent.wz);
      const push = (2.0 - dAfter) + 0.1;
      ent.wx += n[0] * push;
      ent.wy = Math.max(2.0, ent.wy + n[1] * push);
      ent.wz += n[2] * push;
      const vn = ent.vx * n[0] + ent.vy * n[1] + ent.vz * n[2];
      if (vn < 0) {
        ent.vx -= vn * n[0] * 1.3;
        ent.vy -= vn * n[1] * 1.3;
        ent.vz -= vn * n[2] * 1.3;
      }
    }

    ent.yaw = Math.atan2(ent.vx, ent.vz);
    ent.pitch = Math.max(-0.5, Math.min(0.5, -ent.vy * 0.08));
  },
};
