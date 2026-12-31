// Entity Plugin: Aerial Ribbon-Wyrm
// Long, graceful undulating sky-serpent with sweeping luminous dorsal fin-ribbons
// that weaves sinuously through stone pillars, canyons, and cloudbanks.

import { MeshBuilder, ANIM_MODE } from '../world/mesh-handle.js';

export default {
  id: 'ribbonWyrm',
  ambientAnimMode: ANIM_MODE.SWIM_ORBIT,
  statefulAnimMode: ANIM_MODE.STATEFUL_SWIM,

  buildMesh() {
    const m = new MeshBuilder();
    // Forward is +Z; slender segmented serpentine body with tall luminous dorsal & lateral ribbons
    const segCount = 11;
    const bodyRings = [];
    const ringSegs = 6;
    for (let s = 0; s <= segCount; s++) {
      const t = s / segCount;
      const z = 1.65 - t * 4.95;
      const r = Math.max(0.03, (0.28 * Math.sin(Math.min(1.0, t * 3.2) * Math.PI * 0.5 + 0.12)) * (1.0 - t * 0.86));
      const glow = 0.25 + t * 0.72;
      const anim = t * t * 1.15;
      const start = m.verts.length / 8;
      bodyRings.push(start);
      for (let i = 0; i < ringSegs; i++) {
        const a = (i / ringSegs) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        m.addVertex(ca * r, sa * r * 0.85, z, ca, sa, 0, glow, anim);
      }
    }
    for (let s = 0; s < segCount; s++) {
      const a0 = bodyRings[s], b0 = bodyRings[s + 1];
      for (let i = 0; i < ringSegs; i++) {
        const inx = (i + 1) % ringSegs;
        m.addQuad(a0 + i, a0 + inx, b0 + inx, b0 + i);
      }
    }

    // Sweeping vertical dorsal ribbon crest + twin flared cheek-wings
    let prevB = -1, prevT = -1;
    for (let s = 1; s <= segCount; s++) {
      const t = s / segCount;
      const z = 1.65 - t * 4.95;
      const finH = Math.sin(t * Math.PI) * 0.62 + 0.08;
      const anim = t * t * 1.15;
      const iB = m.addVertex(0.0, 0.12 * (1.0 - t * 0.7), z, 1.0, 0.15, 0.0, 0.45, anim);
      const iT = m.addVertex(0.0, finH,                   z, 1.0, 0.25, 0.0, 1.00, anim);
      if (prevB >= 0) m.addQuad(prevB, iB, iT, prevT);
      prevB = iB; prevT = iT;
    }

    // Swept head whisker-fins for a distinctive dragon/serpent silhouette
    for (const side of [-1, 1]) {
      const r0 = m.addVertex(side * 0.18, 0.04, 1.35, 0, 1, 0, 0.45, 0.08);
      const r1 = m.addVertex(side * 0.24, 0.02, 0.45, 0, 1, 0, 0.55, 0.25);
      const tp = m.addVertex(side * 1.18, 0.12, 0.15, side * 0.3, 0.94, 0, 1.00, 0.65);
      if (side < 0) m.addTri(r0, tp, r1);
      else m.addTri(r0, r1, tp);
    }

    return m.build();
  },

  initStateful(ent, rng) {
    ent.scale = 1.10 + rng() * 0.95;
    ent.speed = 11.5 + rng() * 7.5;
    ent.yaw = rng() * Math.PI * 2;
    ent.weaveFreq = 0.65 + rng() * 0.65;
    ent.vx = Math.sin(ent.yaw) * ent.speed;
    ent.vz = Math.cos(ent.yaw) * ent.speed;
    ent.vy = 0;
  },

  updateStateful(ent, dt, env) {
    // Sinuous weaving sky flight
    ent.yaw += Math.sin(env.time * ent.weaveFreq + ent.phase) * 0.65 * dt;
    let desiredVy = Math.cos(env.time * 0.85 + ent.phase) * 2.8;

    const lookX = ent.wx + Math.sin(ent.yaw) * 10.0;
    const lookZ = ent.wz + Math.cos(ent.yaw) * 10.0;
    const d = env.evalDensity(ent.wx, ent.wy, ent.wz);
    const dAhead = env.evalDensity(lookX, ent.wy, lookZ);
    if (d < 12.0 || dAhead < 9.0) {
      const n = env.evalNormal(ent.wx, ent.wy, ent.wz);
      ent.vx += n[0] * 34.0 * dt;
      ent.vy += Math.max(4.0, n[1] * 30.0) * dt;
      ent.vz += n[2] * 34.0 * dt;
      desiredVy = Math.max(desiredVy, 3.2);
      ent.yaw = Math.atan2(ent.vx, ent.vz);
    } else if (ent.wy > 132.0) {
      desiredVy -= 3.5;
    }

    const blend = Math.min(1.0, dt * 2.8);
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
    ent.pitch = Math.max(-0.42, Math.min(0.42, -ent.vy / Math.max(4.0, ent.speed)));
  },
};
