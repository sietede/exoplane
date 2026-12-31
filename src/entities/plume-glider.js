// Entity Plugin: Plume Glider
// Broad twin-pair winged alien phoenix/glider with sweeping fore- and aft-wings
// and long flowing iridescent tail streamers soaring across highland valleys and canyons.

import { MeshBuilder, ANIM_MODE } from '../world/mesh-handle.js';

export default {
  id: 'plumeGlider',
  ambientAnimMode: ANIM_MODE.ORBIT_FLAP,
  statefulAnimMode: ANIM_MODE.STATEFUL_WING,

  buildMesh() {
    const m = new MeshBuilder();
    // Forward is +Z; sleek avian alien torso with crest + tandem primary/secondary wings + twin tail plumes
    const beak  = m.addVertex( 0.00,  0.10,  1.52,  0.0,  0.70,  0.71, 0.72, 0.00);
    const crown = m.addVertex( 0.00,  0.34,  0.82,  0.0,  0.96,  0.28, 0.45, 0.02);
    const back  = m.addVertex( 0.00,  0.26, -0.05,  0.0,  1.00,  0.00, 0.16, 0.05);
    const chest = m.addVertex( 0.00, -0.22,  0.42,  0.0, -1.00,  0.00, 0.20, 0.05);
    const rump  = m.addVertex( 0.00,  0.10, -0.96,  0.0,  0.96, -0.28, 0.35, 0.14);

    for (const side of [-1, 1]) {
      // Broad arched primary wing
      const f0 = m.addVertex(side * 0.42,  0.16,  0.58, side * 0.2, 0.96, 0.15, 0.22, 0.22);
      const f1 = m.addVertex(side * 1.42,  0.28,  0.26, side * 0.3, 0.94, 0.05, 0.48, 0.65);
      const f2 = m.addVertex(side * 2.38,  0.14, -0.28, side * 0.4, 0.90, -0.1, 1.00, 1.00);
      const f3 = m.addVertex(side * 1.05,  0.10, -0.35, side * 0.25, 0.95, -0.15, 0.58, 0.48);

      // Smaller swept secondary aft wing
      const a0 = m.addVertex(side * 0.32,  0.08, -0.45, side * 0.2, 0.96, -0.15, 0.36, 0.28);
      const a1 = m.addVertex(side * 1.24,  0.04, -1.02, side * 0.35, 0.92, -0.2, 0.95, 0.72);
      const a2 = m.addVertex(side * 0.44,  0.04, -1.24, side * 0.2, 0.96, -0.25, 0.62, 0.45);

      // Long flowing luminous tail ribbon streamer
      const s0 = m.addVertex(side * 0.24,  0.06, -1.05, 0, 1, 0, 0.55, 0.28);
      const s1 = m.addVertex(side * 0.52,  0.02, -2.10, 0, 1, 0, 0.85, 0.65);
      const s2 = m.addVertex(side * 0.34, -0.02, -3.20, 0, 1, 0, 1.00, 1.00);

      if (side < 0) {
        m.addTri(beak, f0, crown);
        m.addTri(crown, f0, back);
        m.addTri(back, f0, f1);
        m.addTri(back, f1, f3);
        m.addTri(f1, f2, f3);
        m.addTri(back, f3, rump);
        m.addTri(rump, a0, a1);
        m.addTri(rump, a1, a2);
        m.addTri(rump, s0, s1);
        m.addTri(s0, s2, s1);
        // Underside
        m.addTri(beak, chest, f0);
        m.addTri(chest, f1, f0);
        m.addTri(chest, f3, f1);
        m.addTri(chest, rump, f3);
      } else {
        m.addTri(beak, crown, f0);
        m.addTri(crown, back, f0);
        m.addTri(back, f1, f0);
        m.addTri(back, f3, f1);
        m.addTri(f1, f3, f2);
        m.addTri(back, rump, f3);
        m.addTri(rump, a1, a0);
        m.addTri(rump, a2, a1);
        m.addTri(rump, s1, s0);
        m.addTri(s0, s1, s2);
        // Underside
        m.addTri(beak, f0, chest);
        m.addTri(chest, f0, f1);
        m.addTri(chest, f1, f3);
        m.addTri(chest, f3, rump);
      }
    }
    return m.build();
  },

  initStateful(ent, rng) {
    ent.scale = 0.92 + rng() * 0.80;
    ent.speed = 12.5 + rng() * 8.0;
    ent.yaw = rng() * Math.PI * 2;
    ent.turnRate = (rng() > 0.5 ? 1 : -1) * (0.16 + rng() * 0.24);
    ent.vx = Math.sin(ent.yaw) * ent.speed;
    ent.vz = Math.cos(ent.yaw) * ent.speed;
    ent.vy = 0;
  },

  updateStateful(ent, dt, env) {
    ent.yaw += ent.turnRate * dt;
    let desiredVy = Math.sin(env.time * 0.65 + ent.phase) * 2.5;

    const lookX = ent.wx + Math.sin(ent.yaw) * 13.0;
    const lookZ = ent.wz + Math.cos(ent.yaw) * 13.0;
    const d = env.evalDensity(ent.wx, ent.wy, ent.wz);
    const dAhead = env.evalDensity(lookX, ent.wy, lookZ);
    if (d < 14.0 || dAhead < 10.0) {
      const n = env.evalNormal(ent.wx, ent.wy, ent.wz);
      ent.vx += n[0] * 34.0 * dt;
      ent.vy += Math.max(4.5, n[1] * 30.0) * dt;
      ent.vz += n[2] * 34.0 * dt;
      desiredVy = Math.max(desiredVy, 3.5);
      ent.yaw = Math.atan2(ent.vx, ent.vz);
    } else if (ent.wy > 136.0) {
      desiredVy -= 3.5;
    }

    const blend = Math.min(1.0, dt * 2.5);
    ent.vx += (Math.sin(ent.yaw) * ent.speed - ent.vx) * blend;
    ent.vy += (desiredVy - ent.vy) * blend;
    ent.vz += (Math.cos(ent.yaw) * ent.speed - ent.vz) * blend;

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
