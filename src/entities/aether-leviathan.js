// Entity Plugin: Colossal Aether Leviathan
// Majestic translucent sky-whale (~15-28 m long) with sweeping ribbon fins,
// glowing flank gill arrays, and bifurcated fluke tail that migrates in pods across biomes.

import { MeshBuilder, ANIM_MODE } from '../world/mesh-handle.js';

export default {
  id: 'aetherLeviathan',
  habitat: 'air',
  ambientAnimMode: ANIM_MODE.LEVIATHAN_GLIDE,
  statefulAnimMode: ANIM_MODE.LEVIATHAN_GLIDE,

  buildMesh() {
    const m = new MeshBuilder();

    // Sculpted streamlined whale-like hull along +Z (head at +6.5 m, tail fluke at -7.8 m)
    const segs = 12;
    const rings = [
      { z:  6.6, rx: 0.14, ry: 0.12, cy:  0.05, glow: 0.55, anim: 0.12 },
      { z:  5.8, rx: 1.05, ry: 0.78, cy:  0.12, glow: 0.30, anim: 0.10 },
      { z:  4.2, rx: 1.85, ry: 1.28, cy:  0.16, glow: 0.22, anim: 0.08 },
      { z:  2.0, rx: 2.15, ry: 1.48, cy:  0.14, glow: 0.35, anim: 0.06 },
      { z: -0.4, rx: 1.82, ry: 1.24, cy:  0.08, glow: 0.42, anim: 0.14 },
      { z: -2.8, rx: 1.24, ry: 0.86, cy:  0.02, glow: 0.50, anim: 0.30 },
      { z: -5.0, rx: 0.68, ry: 0.48, cy: -0.02, glow: 0.70, anim: 0.54 },
      { z: -6.8, rx: 0.28, ry: 0.22, cy: -0.04, glow: 0.90, anim: 0.82 },
    ];

    const ringStarts = [];
    for (let r = 0; r < rings.length; r++) {
      const rg = rings[r];
      const start = m.verts.length / 8;
      ringStarts.push(start);
      for (let s = 0; s < segs; s++) {
        const ang = (s / segs) * Math.PI * 2;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        const px = ca * rg.rx;
        const py = rg.cy + sa * rg.ry;
        // Brighter bioluminescent lateral flank stripe & ventral belly ribs
        const flankGlow = Math.abs(ca) > 0.78 ? 0.96 : (sa < -0.55 ? 0.68 : rg.glow);
        m.addVertex(px, py, rg.z, ca / Math.max(0.2, rg.rx), sa / Math.max(0.2, rg.ry), 0.15, flankGlow, rg.anim);
      }
    }
    for (let r = 0; r < rings.length - 1; r++) {
      const a0 = ringStarts[r];
      const b0 = ringStarts[r + 1];
      for (let s = 0; s < segs; s++) {
        const sn = (s + 1) % segs;
        m.addQuad(a0 + s, a0 + sn, b0 + sn, b0 + s);
      }
    }

    // Sweeping translucent ribbon pectoral fins (left & right)
    for (const side of [-1, 1]) {
      const finSegs = 6;
      let prevF = -1, prevB = -1;
      for (let i = 0; i <= finSegs; i++) {
        const t = i / finSegs;
        const x = side * (1.75 + t * 4.85);
        const y = -0.18 + Math.sin(t * Math.PI * 0.85) * 0.45 - t * 0.35;
        const zFront = 2.4 - t * 3.2;
        const zBack = -0.3 - t * 4.6;
        const glow = 0.28 + t * 0.72;
        const anim = 0.18 + t * 0.82;
        const iF = m.addVertex(x, y + 0.08, zFront, side * 0.25, 0.94, 0.20, glow, anim);
        const iB = m.addVertex(x, y - 0.04, zBack,  side * 0.25, 0.94, -0.20, Math.min(1.0, glow + 0.15), anim);
        if (i > 0) {
          if (side > 0) {
            m.addQuad(prevF, iF, iB, prevB);
          } else {
            m.addQuad(prevF, prevB, iB, iF);
          }
        }
        prevF = iF;
        prevB = iB;
      }
    }

    // Broad graceful horizontal tail fluke
    const tRoot = m.addVertex( 0.0,  0.00, -6.5, 0, 1, 0, 0.78, 0.78);
    const tTip  = m.addVertex( 0.0, -0.02, -7.8, 0, 1, 0, 0.95, 0.94);
    const tL0   = m.addVertex(-1.6,  0.12, -7.1, -0.15, 0.98, 0, 0.88, 0.90);
    const tL1   = m.addVertex(-3.1,  0.05, -8.5, -0.20, 0.98, 0, 1.00, 1.00);
    const tR0   = m.addVertex( 1.6,  0.12, -7.1,  0.15, 0.98, 0, 0.88, 0.90);
    const tR1   = m.addVertex( 3.1,  0.05, -8.5,  0.20, 0.98, 0, 1.00, 1.00);
    m.addTri(tRoot, tL0, tTip);
    m.addTri(tL0, tL1, tTip);
    m.addTri(tRoot, tTip, tR0);
    m.addTri(tR0, tTip, tR1);

    // Subtle glowing dorsal ridge crest
    const d0 = m.addVertex(0, 1.38,  3.2, 0, 1, 0, 0.85, 0.08);
    const d1 = m.addVertex(0, 1.92,  0.8, 0, 1, 0, 1.00, 0.16);
    const d2 = m.addVertex(0, 1.48, -2.2, 0, 1, 0, 0.95, 0.34);
    const d3 = m.addVertex(0, 0.76, -4.8, 0, 1, 0, 0.92, 0.56);
    const db0 = m.addVertex(0, 1.18,  2.8, 1, 0.3, 0, 0.30, 0.06);
    const db1 = m.addVertex(0, 0.96, -2.0, 1, 0.3, 0, 0.38, 0.28);
    const db2 = m.addVertex(0, 0.45, -5.0, 1, 0.3, 0, 0.55, 0.52);
    m.addTri(d0, d1, db0);
    m.addTri(d1, db1, db0);
    m.addTri(d1, d2, db1);
    m.addTri(d2, db2, db1);
    m.addTri(d2, d3, db2);

    return m.build();
  },

  initStateful(ent, rng, env = null) {
    ent.scale = 1.15 + rng() * 0.75; // ~16..27 m wingspan/length
    ent.speed = 6.2 + rng() * 2.8;   // Slow, majestic cruising pace
    const hasHeading = env && typeof env.effectDirX === 'number' && typeof env.effectDirZ === 'number';
    const baseYaw = hasHeading
      ? Math.atan2(env.effectDirX, env.effectDirZ) + (rng() - 0.5) * 0.32
      : rng() * Math.PI * 2;
    ent.yaw = baseYaw;
    ent.migYaw = baseYaw;
    ent.vx = Math.sin(ent.yaw) * ent.speed;
    ent.vz = Math.cos(ent.yaw) * ent.speed;
    ent.vy = 0;
    ent.preferredAGL = 32.0 + rng() * 28.0;
  },

  updateStateful(ent, dt, env) {
    // Steer gently along migration bearing while smoothly banking over tall spires and mountains
    const targetYaw = (ent.migYaw ?? ent.yaw) + Math.sin(env.time * 0.14 + ent.phase) * 0.22;
    let yawDiff = targetYaw - ent.yaw;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
    ent.yaw += yawDiff * Math.min(1.0, dt * 0.65);

    let desiredVy = Math.sin(env.time * 0.35 + ent.phase) * 1.4;
    const lookX = ent.wx + Math.sin(ent.yaw) * 26.0;
    const lookZ = ent.wz + Math.cos(ent.yaw) * 26.0;
    const d = env.evalDensity(ent.wx, ent.wy, ent.wz);
    const dAhead = env.evalDensity(lookX, ent.wy, lookZ);
    if (d < 22.0 || dAhead < 18.0) {
      const n = env.evalNormal(ent.wx, ent.wy, ent.wz);
      ent.vx += n[0] * 18.0 * dt;
      ent.vy += Math.max(4.0, n[1] * 18.0) * dt;
      ent.vz += n[2] * 18.0 * dt;
      desiredVy = Math.max(desiredVy, 3.8);
    } else if (ent.wy > 122.0) {
      desiredVy -= 2.5;
    } else if (ent.wy < 22.0) {
      desiredVy += 2.2;
    }

    const desiredVx = Math.sin(ent.yaw) * ent.speed;
    const desiredVz = Math.cos(ent.yaw) * ent.speed;
    const blend = Math.min(1.0, dt * 1.35);
    ent.vx += (desiredVx - ent.vx) * blend;
    ent.vy += (desiredVy - ent.vy) * blend;
    ent.vz += (desiredVz - ent.vz) * blend;

    ent.wx += ent.vx * dt;
    ent.wy = Math.max(12.0, ent.wy + ent.vy * dt);
    ent.wz += ent.vz * dt;

    const dAfter = env.evalDensity(ent.wx, ent.wy, ent.wz);
    if (dAfter < 8.5) {
      const n = env.evalNormal(ent.wx, ent.wy, ent.wz);
      const push = (8.5 - dAfter) + 0.25;
      ent.wx += n[0] * push;
      ent.wy = Math.max(12.0, ent.wy + n[1] * push);
      ent.wz += n[2] * push;
    }

    ent.yaw = Math.atan2(ent.vx, ent.vz);
    ent.pitch = Math.max(-0.28, Math.min(0.28, -ent.vy / Math.max(5.0, ent.speed)));
  },
};
