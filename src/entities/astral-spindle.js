// Entity Plugin: Colossal Astral Spindle
// Surreal non-oceanic alien sky-construct (~15-26 m tall): a hovering faceted crystalline
// monolith core encircled by two counter-rotating detached gyroscopic halo rings,
// tri-radial geometric prism-vane sails, floating crown shards, and trailing resonance nodes.

import { MeshBuilder, ANIM_MODE } from '../world/mesh-handle.js';

function addFacetedRing(m, majorR, minorR, segs, tiltX, tiltZ, aw, baseGlow, accentEvery, accentGlow) {
  const cx = Math.cos(tiltX), sx = Math.sin(tiltX);
  const cz = Math.cos(tiltZ), sz = Math.sin(tiltZ);

  const rotateTilt = (x, y, z) => {
    // Rotate around X then Z
    const y1 = y * cx - z * sx;
    const z1 = y * sx + z * cx;
    const x2 = x * cz - y1 * sz;
    const y2 = x * sz + y1 * cz;
    return [x2, y2, z1];
  };

  // Diamond 4-point cross-section around the ring circumference
  const cross = [
    [ 1.0,  0.0],
    [ 0.0,  1.25],
    [-1.0,  0.0],
    [ 0.0, -1.25],
  ];
  const starts = [];

  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    const isNode = accentEvery > 0 && (i % accentEvery === 0);
    const rBoost = isNode ? 1.85 : 1.0;
    const glow = isNode ? accentGlow : baseGlow;
    const start = m.verts.length / 8;
    starts.push(start);

    for (let c = 0; c < 4; c++) {
      const dr = cross[c][0] * minorR * rBoost;
      const dy = cross[c][1] * minorR * rBoost;
      const rr = majorR + dr;
      const lx = ca * rr;
      const ly = dy;
      const lz = sa * rr;
      const nx0 = ca * cross[c][0];
      const ny0 = cross[c][1];
      const nz0 = sa * cross[c][0];
      const [px, py, pz] = rotateTilt(lx, ly, lz);
      const [nx, ny, nz] = rotateTilt(nx0, ny0, nz0);
      const vGlow = c === 0 ? Math.min(1.0, glow + 0.25) : glow;
      m.addVertex(px, py, pz, nx, ny, nz, vGlow, aw);
    }
  }

  for (let i = 0; i < segs; i++) {
    const a0 = starts[i];
    const b0 = starts[(i + 1) % segs];
    for (let c = 0; c < 4; c++) {
      const cn = (c + 1) % 4;
      m.addQuad(a0 + c, b0 + c, b0 + cn, a0 + cn);
    }
  }
}

function addFloatingDiamond(m, ox, oy, oz, rx, ry, segs, aw, glowMid, glowTip) {
  m.addLathe([
    { y: oy - ry,        r: 0.02, ox, oz, glow: glowTip, anim: aw },
    { y: oy - ry * 0.15, r: rx,   ox, oz, glow: glowMid, anim: aw },
    { y: oy + ry * 0.15, r: rx,   ox, oz, glow: glowTip, anim: aw },
    { y: oy + ry,        r: 0.02, ox, oz, glow: glowTip, anim: aw },
  ], segs);
}

export default {
  id: 'astralSpindle',
  habitat: 'air',
  ambientAnimMode: ANIM_MODE.ASTRAL_DRIFT,
  statefulAnimMode: ANIM_MODE.ASTRAL_DRIFT,

  buildMesh() {
    const m = new MeshBuilder();

    // 1. Central faceted crystalline monolith spindle (aw = 0.08 -> gentle hover hum)
    m.addLathe([
      { y: -6.10, r: 0.04, glow: 0.98, anim: 0.08 },
      { y: -4.40, r: 0.56, glow: 0.42, anim: 0.08 },
      { y: -2.20, r: 1.08, glow: 0.24, anim: 0.08 },
      { y: -0.55, r: 1.46, glow: 0.36, anim: 0.08 },
      { y:  0.00, r: 1.72, glow: 1.00, anim: 0.08 }, // Luminous equatorial aperture band
      { y:  0.55, r: 1.46, glow: 0.36, anim: 0.08 },
      { y:  2.35, r: 1.04, glow: 0.22, anim: 0.08 },
      { y:  4.65, r: 0.52, glow: 0.48, anim: 0.08 },
      { y:  6.25, r: 0.04, glow: 0.98, anim: 0.08 },
    ], 6);

    // 2. Detached levitating apex crown & nadir shard (aw = 0.92 -> harmonic vertical breath)
    addFloatingDiamond(m, 0,  7.45, 0, 0.54, 0.85, 5, 0.92, 0.55, 1.00);
    addFloatingDiamond(m, 0, -7.25, 0, 0.42, 0.72, 5, 0.92, 0.50, 0.96);

    // 3. Inner tilted gyroscopic halo ring (aw = 0.45 -> clockwise precession in shader)
    addFacetedRing(m, 3.05, 0.19, 18, 0.44, -0.18, 0.45, 0.58, 3, 1.00);

    // 4. Outer counter-rotating armillary halo ring (aw = 0.75 -> counter-clockwise precession + tilt)
    addFacetedRing(m, 4.95, 0.22, 24, -0.26, 0.34, 0.75, 0.44, 4, 1.00);

    // 5. Tri-radial geometric prism-vane sails radiating at 120 deg intervals (aw = 0.94 -> radial breathing)
    for (let k = 0; k < 3; k++) {
      const ang = (k / 3) * Math.PI * 2;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const tx = -sa, tz = ca; // Tangent perpendicular to vane plane

      // Upper swept angular chevron blade + lower counter-vane blade (detached from core by narrow gap)
      const blades = [
        { rIn: 1.95, rMid: 3.85, rOut: 5.45, yIn:  1.15, yMid:  3.05, yOut:  4.35, yBot: -0.35, halfW: 0.28 },
        { rIn: 1.90, rMid: 3.55, rOut: 4.85, yIn: -1.10, yMid: -2.75, yOut: -3.85, yBot:  0.15, halfW: 0.24 },
      ];
      for (const b of blades) {
        const iRootA = m.addVertex(ca * b.rIn + tx * b.halfW,  b.yIn,  sa * b.rIn + tz * b.halfW,  tx, 0.25, tz, 0.26, 0.94);
        const iRootB = m.addVertex(ca * b.rIn - tx * b.halfW,  b.yBot, sa * b.rIn - tz * b.halfW, -tx, 0.25, -tz, 0.22, 0.94);
        const iMidA  = m.addVertex(ca * b.rMid + tx * b.halfW * 0.7, b.yMid, sa * b.rMid + tz * b.halfW * 0.7, tx, 0.35, tz, 0.74, 0.94);
        const iMidB  = m.addVertex(ca * b.rMid - tx * b.halfW * 0.7, b.yMid * 0.52, sa * b.rMid - tz * b.halfW * 0.7, -tx, 0.35, -tz, 0.62, 0.94);
        const iTip   = m.addVertex(ca * b.rOut, b.yOut, sa * b.rOut, ca, b.yOut > 0 ? 0.5 : -0.5, sa, 1.00, 0.94);

        m.addQuad(iRootA, iMidA, iMidB, iRootB);
        m.addTri(iMidA, iTip, iMidB);
      }

      // Detached floating resonance satellite node offset 60 deg between vanes
      const satAng = ang + Math.PI / 3;
      const sx = Math.cos(satAng) * 2.75;
      const sz = Math.sin(satAng) * 2.75;
      addFloatingDiamond(m, sx, -3.55, sz, 0.34, 0.62, 4, 0.96, 0.75, 1.00);
    }

    return m.build();
  },

  initStateful(ent, rng, env = null) {
    ent.scale = 1.10 + rng() * 0.68; // ~16..26 m tall surreal monolith-beings
    ent.speed = 5.4 + rng() * 2.4;   // Serene, inexorable procession drift
    const hasHeading = env && typeof env.effectDirX === 'number' && typeof env.effectDirZ === 'number';
    const baseYaw = hasHeading
      ? Math.atan2(env.effectDirX, env.effectDirZ) + (rng() - 0.5) * 0.26
      : rng() * Math.PI * 2;
    ent.yaw = baseYaw;
    ent.migYaw = baseYaw;
    ent.vx = Math.sin(ent.yaw) * ent.speed;
    ent.vz = Math.cos(ent.yaw) * ent.speed;
    ent.vy = 0;
    ent.preferredAGL = 34.0 + rng() * 28.0;
  },

  updateStateful(ent, dt, env) {
    // Drift serenely along the shared regional procession bearing while staying upright and clearing peaks
    const targetYaw = (ent.migYaw ?? ent.yaw) + Math.sin(env.time * 0.11 + ent.phase) * 0.16;
    let yawDiff = targetYaw - ent.yaw;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
    ent.yaw += yawDiff * Math.min(1.0, dt * 0.55);

    let desiredVy = Math.sin(env.time * 0.28 + ent.phase) * 1.1;
    const lookX = ent.wx + Math.sin(ent.yaw) * 28.0;
    const lookZ = ent.wz + Math.cos(ent.yaw) * 28.0;
    const d = env.evalDensity(ent.wx, ent.wy, ent.wz);
    const dAhead = env.evalDensity(lookX, ent.wy, lookZ);
    if (d < 24.0 || dAhead < 20.0) {
      const n = env.evalNormal(ent.wx, ent.wy, ent.wz);
      ent.vx += n[0] * 16.0 * dt;
      ent.vy += Math.max(4.0, n[1] * 16.0) * dt;
      ent.vz += n[2] * 16.0 * dt;
      desiredVy = Math.max(desiredVy, 3.6);
    } else if (ent.wy > 128.0) {
      desiredVy -= 2.2;
    } else if (ent.wy < 26.0) {
      desiredVy += 2.2;
    }

    const desiredVx = Math.sin(ent.yaw) * ent.speed;
    const desiredVz = Math.cos(ent.yaw) * ent.speed;
    const blend = Math.min(1.0, dt * 1.25);
    ent.vx += (desiredVx - ent.vx) * blend;
    ent.vy += (desiredVy - ent.vy) * blend;
    ent.vz += (desiredVz - ent.vz) * blend;

    ent.wx += ent.vx * dt;
    ent.wy = Math.max(16.0, ent.wy + ent.vy * dt);
    ent.wz += ent.vz * dt;

    const dAfter = env.evalDensity(ent.wx, ent.wy, ent.wz);
    if (dAfter < 10.5) {
      const n = env.evalNormal(ent.wx, ent.wy, ent.wz);
      const push = (10.5 - dAfter) + 0.30;
      ent.wx += n[0] * push;
      ent.wy = Math.max(16.0, ent.wy + n[1] * push);
      ent.wz += n[2] * push;
    }

    // Remain eerily upright while drifting (tiny harmonic pitch sway rather than fish-like diving)
    ent.yaw = Math.atan2(ent.vx, ent.vz);
    ent.pitch = Math.max(-0.08, Math.min(0.08, Math.sin(env.time * 0.45 + ent.phase) * 0.05));
  },
};
