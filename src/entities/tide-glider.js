// Entity Plugin: Pelagic Tide-Glider
// Long-winged coastal albatross-manta with twin trailing luminous ribbons that skims
// gracefully just above the ocean waves and banks cleanly around basalt sea stacks.

import { SEA_LEVEL } from '../config.js';
import { MeshBuilder, ANIM_MODE } from '../world/mesh-handle.js';

export default {
  id: 'tideGlider',
  habitat: 'air',
  ambientAnimMode: ANIM_MODE.ORBIT_FLAP,
  statefulAnimMode: ANIM_MODE.STATEFUL_WING,

  buildMesh() {
    const m = new MeshBuilder();
    // Forward is +Z; ultra-sleek narrow gull-manta wings + forked glowing twin tail streamers
    const beak  = m.addVertex( 0.00,  0.04,  1.62,  0.0,  0.72,  0.69, 0.55, 0.00);
    const head  = m.addVertex( 0.00,  0.20,  0.82,  0.0,  0.96,  0.26, 0.16, 0.02);
    const bodyT = m.addVertex( 0.00,  0.26,  0.05,  0.0,  1.00,  0.00, 0.10, 0.04);
    const bodyB = m.addVertex( 0.00, -0.14,  0.15,  0.0, -1.00,  0.00, 0.20, 0.04);
    const rump  = m.addVertex( 0.00,  0.10, -0.92,  0.0,  0.96, -0.25, 0.22, 0.15);

    // Forked twin luminous tail streamers
    const tL1 = m.addVertex(-0.24,  0.06, -1.85, -0.15, 0.98, -0.10, 0.72, 0.42);
    const tL2 = m.addVertex(-0.48,  0.02, -2.95, -0.20, 0.98, -0.05, 1.00, 0.78);
    const tR1 = m.addVertex( 0.24,  0.06, -1.85,  0.15, 0.98, -0.10, 0.72, 0.42);
    const tR2 = m.addVertex( 0.48,  0.02, -2.95,  0.20, 0.98, -0.05, 1.00, 0.78);

    // Swept slender high-aspect pelagic wings (wide span for dramatic sea-skimming silhouettes)
    const wL0 = m.addVertex(-0.62,  0.18,  0.46, -0.18, 0.97,  0.16, 0.18, 0.20);
    const wL1 = m.addVertex(-1.62,  0.26,  0.14, -0.24, 0.97,  0.06, 0.42, 0.56);
    const wL2 = m.addVertex(-2.85,  0.04, -0.52, -0.36, 0.92, -0.12, 1.00, 1.00);
    const wLb = m.addVertex(-1.18,  0.10, -0.50, -0.22, 0.96, -0.18, 0.52, 0.45);

    const wR0 = m.addVertex( 0.62,  0.18,  0.46,  0.18, 0.97,  0.16, 0.18, 0.20);
    const wR1 = m.addVertex( 1.62,  0.26,  0.14,  0.24, 0.97,  0.06, 0.42, 0.56);
    const wR2 = m.addVertex( 2.85,  0.04, -0.52,  0.36, 0.92, -0.12, 1.00, 1.00);
    const wRb = m.addVertex( 1.18,  0.10, -0.50,  0.22, 0.96, -0.18, 0.52, 0.45);

    // Dorsal hull & wings
    m.addTri(beak, wL0, head);
    m.addTri(beak, head, wR0);
    m.addTri(head, wL0, bodyT);
    m.addTri(head, bodyT, wR0);
    m.addTri(wL0, wL1, bodyT);
    m.addTri(wR0, bodyT, wR1);
    m.addTri(wL1, wL2, wLb);
    m.addTri(wL1, wLb, bodyT);
    m.addTri(bodyT, wLb, rump);
    m.addTri(wR1, wRb, wR2);
    m.addTri(wR1, bodyT, wRb);
    m.addTri(bodyT, rump, wRb);

    // Twin ribbon tail
    m.addTri(rump, wLb, tL1);
    m.addTri(rump, tL1, tL2);
    m.addTri(rump, tR1, wRb);
    m.addTri(rump, tR2, tR1);

    // Ventral underside
    m.addTri(beak, bodyB, wL0);
    m.addTri(beak, wR0, bodyB);
    m.addTri(wL0, bodyB, wL1);
    m.addTri(wR0, wR1, bodyB);
    m.addTri(wL1, wLb, wL2);
    m.addTri(wL1, bodyB, wLb);
    m.addTri(bodyB, rump, wLb);
    m.addTri(wR1, wR2, wRb);
    m.addTri(wR1, wRb, bodyB);
    m.addTri(bodyB, wRb, rump);

    return m.build();
  },

  initStateful(ent, rng) {
    ent.scale = 0.95 + rng() * 0.75;
    ent.speed = 13.0 + rng() * 7.5;
    ent.yaw = rng() * Math.PI * 2;
    ent.turnRate = (rng() > 0.5 ? 1 : -1) * (0.14 + rng() * 0.24);
    ent.preferredAlt = SEA_LEVEL + 5.5 + rng() * 14.0;
    ent.wy = Math.max(ent.wy, ent.preferredAlt);
    ent.vx = Math.sin(ent.yaw) * ent.speed;
    ent.vz = Math.cos(ent.yaw) * ent.speed;
    ent.vy = 0;
  },

  updateStateful(ent, dt, env) {
    // Graceful wave-skimming swoops with sea-stack SDF clearance & wave floor
    ent.yaw += ent.turnRate * dt;

    const waveTargetY = ent.preferredAlt + Math.sin(env.time * 0.65 + ent.phase) * 3.8;
    let desiredVy = (waveTargetY - ent.wy) * 0.55;

    const lookX = ent.wx + Math.sin(ent.yaw) * 14.0;
    const lookZ = ent.wz + Math.cos(ent.yaw) * 14.0;
    const d = env.evalDensity(ent.wx, ent.wy, ent.wz);
    const dAhead = env.evalDensity(lookX, ent.wy, lookZ);
    if (d < 13.0 || dAhead < 10.0) {
      const n = env.evalNormal(ent.wx, ent.wy, ent.wz);
      ent.vx += n[0] * 36.0 * dt;
      ent.vy += Math.max(5.5, n[1] * 32.0) * dt;
      ent.vz += n[2] * 36.0 * dt;
      desiredVy = Math.max(desiredVy, 4.0);
      ent.yaw = Math.atan2(ent.vx, ent.vz);
    }
    if (ent.wy < SEA_LEVEL + 3.2) {
      desiredVy = Math.max(desiredVy, (SEA_LEVEL + 4.5 - ent.wy) * 3.0);
    }

    const desiredVx = Math.sin(ent.yaw) * ent.speed;
    const desiredVz = Math.cos(ent.yaw) * ent.speed;
    const blend = Math.min(1.0, dt * 2.5);
    ent.vx += (desiredVx - ent.vx) * blend;
    ent.vy += (desiredVy - ent.vy) * blend;
    ent.vz += (desiredVz - ent.vz) * blend;

    ent.wx += ent.vx * dt;
    ent.wy = Math.max(SEA_LEVEL + 2.4, ent.wy + ent.vy * dt);
    ent.wz += ent.vz * dt;

    // Hard SDF push-out prevents wing/body clipping through basalt sea stacks
    const dAfter = env.evalDensity(ent.wx, ent.wy, ent.wz);
    if (dAfter < 3.0) {
      const n = env.evalNormal(ent.wx, ent.wy, ent.wz);
      const push = (3.0 - dAfter) + 0.15;
      ent.wx += n[0] * push;
      ent.wy = Math.max(SEA_LEVEL + 2.4, ent.wy + n[1] * push);
      ent.wz += n[2] * push;
      const vn = ent.vx * n[0] + ent.vy * n[1] + ent.vz * n[2];
      if (vn < 0) {
        ent.vx -= vn * n[0] * 1.25;
        ent.vy -= vn * n[1] * 1.25;
        ent.vz -= vn * n[2] * 1.25;
      }
    }

    ent.yaw = Math.atan2(ent.vx, ent.vz);
    ent.pitch = Math.max(-0.40, Math.min(0.40, -ent.vy / Math.max(4.0, ent.speed)));
  },
};
