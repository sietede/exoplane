// Entity Plugin: Faceted Prism-Kite
// Sleek geometric delta-wing sky-raptor with sharp crystal wingtips and twin forked tail vanes
// that banks rapidly along alpine ridges, metallic plateaus, and salt flats.

import { MeshBuilder, ANIM_MODE } from '../world/mesh-handle.js';

export default {
  id: 'prismKite',
  ambientAnimMode: ANIM_MODE.ORBIT_FLAP,
  statefulAnimMode: ANIM_MODE.STATEFUL_WING,

  buildMesh() {
    const m = new MeshBuilder();
    // Forward is +Z; sharp faceted dart fuselage + swept delta wings + twin forked crystal tails
    const nose  = m.addVertex( 0.00,  0.02,  1.65,  0.0,  0.55,  0.84, 0.95, 0.00);
    const crest = m.addVertex( 0.00,  0.26,  0.42,  0.0,  1.00,  0.00, 0.28, 0.04);
    const keel  = m.addVertex( 0.00, -0.22,  0.38,  0.0, -1.00,  0.00, 0.22, 0.04);
    const tailC = m.addVertex( 0.00,  0.06, -0.78,  0.0,  0.96, -0.28, 0.45, 0.16);

    for (const side of [-1, 1]) {
      const wMid = m.addVertex(side * 0.72,  0.14,  0.28, side * 0.25, 0.95,  0.12, 0.25, 0.35);
      const wTip = m.addVertex(side * 2.08,  0.24, -0.62, side * 0.45, 0.88, -0.15, 1.00, 1.00);
      const wAft = m.addVertex(side * 0.92,  0.02, -0.82, side * 0.25, 0.95, -0.20, 0.65, 0.55);
      const tTip = m.addVertex(side * 0.62,  0.16, -2.25, side * 0.28, 0.94, -0.18, 0.98, 0.68);
      if (side < 0) {
        m.addTri(nose, wMid, crest);
        m.addTri(crest, wMid, wTip);
        m.addTri(crest, wTip, wAft);
        m.addTri(crest, wAft, tailC);
        m.addTri(tailC, wAft, tTip);
        // Underside
        m.addTri(nose, keel, wMid);
        m.addTri(keel, wTip, wMid);
        m.addTri(keel, wAft, wTip);
        m.addTri(keel, tailC, wAft);
      } else {
        m.addTri(nose, crest, wMid);
        m.addTri(crest, wTip, wMid);
        m.addTri(crest, wAft, wTip);
        m.addTri(crest, tailC, wAft);
        m.addTri(tailC, tTip, wAft);
        // Underside
        m.addTri(nose, wMid, keel);
        m.addTri(keel, wMid, wTip);
        m.addTri(keel, wTip, wAft);
        m.addTri(keel, wAft, tailC);
      }
    }
    return m.build();
  },

  initStateful(ent, rng) {
    ent.scale = 0.82 + rng() * 0.72;
    ent.speed = 15.0 + rng() * 9.0;
    ent.yaw = rng() * Math.PI * 2;
    ent.turnRate = (rng() > 0.5 ? 1 : -1) * (0.28 + rng() * 0.36);
    ent.vx = Math.sin(ent.yaw) * ent.speed;
    ent.vz = Math.cos(ent.yaw) * ent.speed;
    ent.vy = 0;
  },

  updateStateful(ent, dt, env) {
    ent.yaw += ent.turnRate * dt;
    let desiredVy = Math.sin(env.time * 1.15 + ent.phase) * 3.0;

    const lookX = ent.wx + Math.sin(ent.yaw) * 14.0;
    const lookZ = ent.wz + Math.cos(ent.yaw) * 14.0;
    const d = env.evalDensity(ent.wx, ent.wy, ent.wz);
    const dAhead = env.evalDensity(lookX, ent.wy, lookZ);
    if (d < 13.0 || dAhead < 11.0) {
      const n = env.evalNormal(ent.wx, ent.wy, ent.wz);
      ent.vx += n[0] * 40.0 * dt;
      ent.vy += Math.max(5.0, n[1] * 36.0) * dt;
      ent.vz += n[2] * 40.0 * dt;
      desiredVy = Math.max(desiredVy, 4.0);
      ent.yaw = Math.atan2(ent.vx, ent.vz);
    } else if (ent.wy > 136.0) {
      desiredVy -= 4.0;
    }

    const blend = Math.min(1.0, dt * 3.0);
    ent.vx += (Math.sin(ent.yaw) * ent.speed - ent.vx) * blend;
    ent.vy += (desiredVy - ent.vy) * blend;
    ent.vz += (Math.cos(ent.yaw) * ent.speed - ent.vz) * blend;

    ent.wx += ent.vx * dt;
    ent.wy = Math.max(3.5, ent.wy + ent.vy * dt);
    ent.wz += ent.vz * dt;

    const dAfter = env.evalDensity(ent.wx, ent.wy, ent.wz);
    if (dAfter < 2.8) {
      const n = env.evalNormal(ent.wx, ent.wy, ent.wz);
      const push = (2.8 - dAfter) + 0.15;
      ent.wx += n[0] * push;
      ent.wy = Math.max(3.5, ent.wy + n[1] * push);
      ent.wz += n[2] * push;
    }

    ent.yaw = Math.atan2(ent.vx, ent.vz);
    ent.pitch = Math.max(-0.48, Math.min(0.48, -ent.vy / Math.max(4.0, ent.speed)));
  },
};
