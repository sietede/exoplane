// Entity Plugin: Bioluminescent Jelly-Floater
// Translucent pulsing bell dome with hanging filaments; hovers peacefully in basins and caves.

import { MeshBuilder, ANIM_MODE } from '../world/mesh-handle.js';

export default {
  id: 'jellyFloater',
  ambientAnimMode: ANIM_MODE.HOVER_PULSE,
  statefulAnimMode: ANIM_MODE.STATEFUL_FLOAT,

  buildMesh() {
    const m = new MeshBuilder();
    // Pulsing bell canopy
    m.addLathe([
      { y: 0.00, r: 0.56, glow: 1.00, anim: 0.85 },
      { y: 0.16, r: 0.62, glow: 0.90, anim: 0.60 },
      { y: 0.42, r: 0.52, glow: 0.65, anim: 0.30 },
      { y: 0.62, r: 0.28, glow: 0.55, anim: 0.15 },
      { y: 0.70, r: 0.02, glow: 0.75, anim: 0.10 },
    ], 8);
    // 4 trailing luminescent filaments
    for (let t = 0; t < 4; t++) {
      const ang = (t / 4) * Math.PI * 2 + 0.4;
      const ox = Math.cos(ang) * 0.28;
      const oz = Math.sin(ang) * 0.28;
      m.addLathe([
        { y:  0.02, r: 0.045, ox, oz, glow: 0.85, anim: 0.2 },
        { y: -0.45, r: 0.030, ox: ox * 1.1, oz: oz * 1.1, glow: 0.95, anim: 0.6 },
        { y: -1.05, r: 0.015, ox: ox * 0.8, oz: oz * 0.8, glow: 1.00, anim: 1.0 },
      ], 4);
    }
    return m.build();
  },

  // Stateful SDF-aware AI behavior (gently drifts through canyons & avoids rock walls)
  initStateful(ent, rng) {
    ent.scale = 1.0 + rng() * 1.1;
    ent.speed = 2.4 + rng() * 2.2;
    ent.targetYaw = rng() * Math.PI * 2;
    ent.turnTimer = 2.0 + rng() * 4.0;
    ent.preferredAltOffset = 8.0 + rng() * 18.0;
  },

  updateStateful(ent, dt, env) {
    ent.turnTimer -= dt;
    if (ent.turnTimer <= 0) {
      ent.turnTimer = 2.5 + Math.random() * 4.5;
      ent.targetYaw += (Math.random() - 0.5) * 1.8;
    }

    // Gentle SDF rock avoidance
    const d = env.evalDensity(ent.wx, ent.wy, ent.wz);
    if (d < 8.0) {
      const n = env.evalNormal(ent.wx, ent.wy, ent.wz);
      ent.vx += n[0] * 12.0 * dt;
      ent.vy += n[1] * 12.0 * dt;
      ent.vz += n[2] * 12.0 * dt;
      ent.targetYaw = Math.atan2(n[0], n[2]);
    }

    // Bob smoothly with slow directional drift
    const desiredVx = Math.sin(ent.targetYaw) * ent.speed;
    const desiredVz = Math.cos(ent.targetYaw) * ent.speed;
    const desiredVy = Math.sin(env.time * 1.4 + ent.phase) * 1.5;

    const blend = Math.min(1.0, dt * 1.8);
    ent.vx += (desiredVx - ent.vx) * blend;
    ent.vy += (desiredVy - ent.vy) * blend;
    ent.vz += (desiredVz - ent.vz) * blend;

    ent.wx += ent.vx * dt;
    ent.wy = Math.max(2.0, ent.wy + ent.vy * dt);
    ent.wz += ent.vz * dt;

    const dAfter = env.evalDensity(ent.wx, ent.wy, ent.wz);
    if (dAfter < 2.2) {
      const n = env.evalNormal(ent.wx, ent.wy, ent.wz);
      const push = (2.2 - dAfter) + 0.1;
      ent.wx += n[0] * push;
      ent.wy = Math.max(2.0, ent.wy + n[1] * push);
      ent.wz += n[2] * push;
    }

    ent.yaw = Math.atan2(ent.vx, ent.vz);
    ent.pitch = Math.max(-0.25, Math.min(0.25, ent.vy * 0.08));
  },
};
