// Entity Plugin: Aero-Nautilus
// Buoyant coiled-shell sky cephalopod with glowing chamber seams and trailing sensory tentacles.

import { MeshBuilder, ANIM_MODE } from '../world/mesh-handle.js';

export default {
  id: 'aeroNautilus',
  ambientAnimMode: ANIM_MODE.HOVER_PULSE,
  statefulAnimMode: ANIM_MODE.STATEFUL_FLOAT,

  buildMesh() {
    const m = new MeshBuilder();
    // Sculpted logarithmic spiral shell coiled in the YZ plane
    const segs = 12;
    const cross = 7;
    const rings = [];
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const theta = t * Math.PI * 2.35;
      const orbitR = 0.08 + t * t * 0.62;
      const tubeR = 0.06 + t * 0.34;
      const cy = Math.sin(theta) * orbitR + 0.25;
      const cz = Math.cos(theta) * orbitR;
      const ty = Math.cos(theta);
      const tz = -Math.sin(theta);
      // Glowing chamber ribs every 3rd step
      const glow = (s % 3 === 0 || s === segs) ? 0.92 : 0.22;
      const anim = 0.15 + t * 0.35;
      const start = m.verts.length / 8;
      rings.push(start);
      for (let i = 0; i < cross; i++) {
        const a = (i / cross) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        const px = ca * tubeR * 0.72;
        const py = cy + sa * tubeR * (-tz);
        const pz = cz + sa * tubeR * ty;
        m.addVertex(px, py, pz, ca, sa * (-tz), sa * ty, glow, anim);
      }
    }
    for (let s = 0; s < segs; s++) {
      const a0 = rings[s], b0 = rings[s + 1];
      for (let i = 0; i < cross; i++) {
        const inx = (i + 1) % cross;
        m.addQuad(a0 + i, a0 + inx, b0 + inx, b0 + i);
      }
    }

    // 5 trailing bioluminescent tentacles extending downward & aft from the shell aperture
    for (let k = 0; k < 5; k++) {
      const ang = (k / 5) * Math.PI * 2;
      const ox = Math.cos(ang) * 0.20;
      const oz = 0.25 + Math.sin(ang) * 0.18;
      m.addLathe([
        { y: -0.08, r: 0.048, ox,        oz,        glow: 0.72, anim: 0.30 },
        { y: -0.62, r: 0.032, ox: ox*1.2, oz: oz-0.24, glow: 0.92, anim: 0.72 },
        { y: -1.28, r: 0.014, ox: ox*0.9, oz: oz-0.52, glow: 1.00, anim: 1.00 },
      ], 4);
    }
    return m.build();
  },

  initStateful(ent, rng) {
    ent.scale = 0.85 + rng() * 0.90;
    ent.speed = 3.2 + rng() * 2.6;
    ent.targetYaw = rng() * Math.PI * 2;
    ent.turnTimer = 2.5 + rng() * 4.0;
  },

  updateStateful(ent, dt, env) {
    ent.turnTimer -= dt;
    if (ent.turnTimer <= 0) {
      ent.turnTimer = 2.5 + Math.random() * 4.5;
      ent.targetYaw += (Math.random() - 0.5) * 1.9;
    }

    const d = env.evalDensity(ent.wx, ent.wy, ent.wz);
    if (d < 9.0) {
      const n = env.evalNormal(ent.wx, ent.wy, ent.wz);
      ent.vx += n[0] * 14.0 * dt;
      ent.vy += n[1] * 14.0 * dt;
      ent.vz += n[2] * 14.0 * dt;
      ent.targetYaw = Math.atan2(n[0], n[2]);
    }

    const blend = Math.min(1.0, dt * 1.9);
    ent.vx += (Math.sin(ent.targetYaw) * ent.speed - ent.vx) * blend;
    ent.vy += (Math.sin(env.time * 1.15 + ent.phase) * 1.6 - ent.vy) * blend;
    ent.vz += (Math.cos(ent.targetYaw) * ent.speed - ent.vz) * blend;

    ent.wx += ent.vx * dt;
    ent.wy = Math.max(2.5, ent.wy + ent.vy * dt);
    ent.wz += ent.vz * dt;

    const dAfter = env.evalDensity(ent.wx, ent.wy, ent.wz);
    if (dAfter < 2.4) {
      const n = env.evalNormal(ent.wx, ent.wy, ent.wz);
      const push = (2.4 - dAfter) + 0.1;
      ent.wx += n[0] * push;
      ent.wy = Math.max(2.5, ent.wy + n[1] * push);
      ent.wz += n[2] * push;
    }

    ent.yaw = Math.atan2(ent.vx, ent.vz);
    ent.pitch = Math.max(-0.22, Math.min(0.22, ent.vy * 0.08));
  },
};
