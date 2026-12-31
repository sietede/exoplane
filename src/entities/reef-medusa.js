// Entity Plugin: Reef Medusa
// Wide fluted bioluminescent sea-jelly with sweeping luminous oral arms that pulses
// gracefully beneath turquoise cenotes, abyssal reefs, and mirror salt pools.

import { SEA_LEVEL } from '../config.js';
import { MeshBuilder, ANIM_MODE } from '../world/mesh-handle.js';

export default {
  id: 'reefMedusa',
  habitat: 'water',
  ambientAnimMode: ANIM_MODE.HOVER_PULSE,
  statefulAnimMode: ANIM_MODE.STATEFUL_FLOAT,

  buildMesh() {
    const m = new MeshBuilder();
    // Wide fluted umbrella bell (reads clearly from above through water!)
    m.addLathe([
      { y: -0.04, r: 0.96, glow: 1.00, anim: 0.95 },
      { y:  0.10, r: 1.04, glow: 0.92, anim: 0.78 },
      { y:  0.28, r: 0.88, glow: 0.65, anim: 0.45 },
      { y:  0.42, r: 0.52, glow: 0.52, anim: 0.22 },
      { y:  0.48, r: 0.04, glow: 0.78, anim: 0.10 },
    ], 10);
    // 6 wide luminous trailing oral arms beneath bell
    for (let k = 0; k < 6; k++) {
      const ang = (k / 6) * Math.PI * 2;
      const ox = Math.cos(ang) * 0.44;
      const oz = Math.sin(ang) * 0.44;
      m.addLathe([
        { y:  0.00, r: 0.08, ox,         oz,         glow: 0.78, anim: 0.25 },
        { y: -0.52, r: 0.06, ox: ox*1.15, oz: oz*1.15, glow: 0.94, anim: 0.65 },
        { y: -1.12, r: 0.02, ox: ox*0.85, oz: oz*0.85, glow: 1.00, anim: 1.00 },
      ], 4);
    }
    return m.build();
  },

  initStateful(ent, rng) {
    ent.scale = 0.85 + rng() * 0.80;
    ent.speed = 2.2 + rng() * 1.8;
    ent.targetYaw = rng() * Math.PI * 2;
    ent.turnTimer = 2.5 + rng() * 4.0;
    const safeDepth = Math.max(1.6, Math.min(6.0, SEA_LEVEL - ent.wy));
    ent.swimDepth = Math.min(safeDepth, 1.9 + rng() * 3.8);
    ent.wy = SEA_LEVEL - ent.swimDepth;
  },

  updateStateful(ent, dt, env) {
    ent.turnTimer -= dt;
    if (ent.turnTimer <= 0) {
      ent.turnTimer = 2.5 + Math.random() * 4.5;
      ent.targetYaw += (Math.random() - 0.5) * 1.8;
    }

    const targetY = SEA_LEVEL - ent.swimDepth + Math.sin(env.time * 1.15 + ent.phase) * 0.65;
    let desiredVy = (targetY - ent.wy) * 1.2;

    const d = env.evalDensity(ent.wx, ent.wy, ent.wz);
    if (d < 4.5) {
      const n = env.evalNormal(ent.wx, ent.wy, ent.wz);
      ent.vx += n[0] * 12.0 * dt;
      ent.vz += n[2] * 12.0 * dt;
      desiredVy += Math.max(0.0, n[1] * 6.0);
      ent.targetYaw = Math.atan2(n[0], n[2]);
    }

    const blend = Math.min(1.0, dt * 1.9);
    ent.vx += (Math.sin(ent.targetYaw) * ent.speed - ent.vx) * blend;
    ent.vy += (desiredVy - ent.vy) * blend;
    ent.vz += (Math.cos(ent.targetYaw) * ent.speed - ent.vz) * blend;

    ent.wx += ent.vx * dt;
    ent.wy = Math.min(SEA_LEVEL - 1.35, ent.wy + ent.vy * dt);
    ent.wz += ent.vz * dt;

    const dAfter = env.evalDensity(ent.wx, ent.wy, ent.wz);
    if (dAfter < 1.5) {
      const n = env.evalNormal(ent.wx, ent.wy, ent.wz);
      const push = (1.5 - dAfter) + 0.1;
      ent.wx += n[0] * push;
      ent.wy = Math.min(SEA_LEVEL - 1.35, ent.wy + Math.max(0.0, n[1]) * push);
      ent.wz += n[2] * push;
    }

    ent.yaw = Math.atan2(ent.vx, ent.vz);
    ent.pitch = Math.max(-0.15, Math.min(0.15, ent.vy * 0.08));
  },
};
