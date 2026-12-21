// Entity Plugin: Luminous Reef Swimmer
// Bioluminescent pelagic ribbon-ray/fish that swims beneath the translucent ocean surface,
// clearly visible gliding through shallow coral shelves and around sea-stack bases from above.

import { SEA_LEVEL } from '../config.js';
import { MeshBuilder, ANIM_MODE } from '../world/mesh-handle.js';

export default {
  id: 'reefSwimmer',
  habitat: 'water',
  ambientAnimMode: ANIM_MODE.SWIM_ORBIT,
  statefulAnimMode: ANIM_MODE.STATEFUL_SWIM,

  buildMesh() {
    const m = new MeshBuilder();
    // Forward is +Z; broad luminous dorsal body + lateral pectoral fins + undulating ribbon tail
    const nose  = m.addVertex( 0.00,  0.02,  1.25,  0.0,  0.80,  0.60, 0.85, 0.00);
    const dorsal= m.addVertex( 0.00,  0.26,  0.30,  0.0,  1.00,  0.00, 0.72, 0.10);
    const belly = m.addVertex( 0.00, -0.18,  0.32,  0.0, -1.00,  0.00, 0.35, 0.10);
    const mid   = m.addVertex( 0.00,  0.14, -0.58,  0.0,  0.98, -0.18, 0.78, 0.35);
    const tail1 = m.addVertex( 0.00,  0.08, -1.45,  0.0,  0.99, -0.12, 0.92, 0.72);
    const tail2 = m.addVertex( 0.00,  0.02, -2.35,  0.0,  1.00,  0.00, 1.00, 1.00);

    // Swept pectoral fins (broad horizontal silhouette reads crisply looking down through water!)
    const fL0 = m.addVertex(-0.42,  0.06,  0.55, -0.25, 0.96,  0.14, 0.68, 0.15);
    const fL1 = m.addVertex(-1.12,  0.02, -0.08, -0.35, 0.94, -0.05, 1.00, 0.45);
    const fL2 = m.addVertex(-0.56,  0.04, -0.62, -0.25, 0.96, -0.18, 0.85, 0.48);

    const fR0 = m.addVertex( 0.42,  0.06,  0.55,  0.25, 0.96,  0.14, 0.68, 0.15);
    const fR1 = m.addVertex( 1.12,  0.02, -0.08,  0.35, 0.94, -0.05, 1.00, 0.45);
    const fR2 = m.addVertex( 0.56,  0.04, -0.62,  0.25, 0.96, -0.18, 0.85, 0.48);

    // Broad glowing caudal fin fan
    const cL = m.addVertex(-0.48,  0.04, -2.18, -0.25, 0.96, -0.10, 1.00, 0.95);
    const cR = m.addVertex( 0.48,  0.04, -2.18,  0.25, 0.96, -0.10, 1.00, 0.95);

    // Dorsal hull & fins
    m.addTri(nose, fL0, dorsal);
    m.addTri(nose, dorsal, fR0);
    m.addTri(fL0, fL1, dorsal);
    m.addTri(fR0, dorsal, fR1);
    m.addTri(dorsal, fL1, fL2);
    m.addTri(dorsal, fL2, mid);
    m.addTri(dorsal, fR2, fR1);
    m.addTri(dorsal, mid, fR2);
    m.addTri(mid, fL2, tail1);
    m.addTri(mid, tail1, fR2);
    m.addTri(tail1, cL, tail2);
    m.addTri(tail1, tail2, cR);

    // Ventral underside
    m.addTri(nose, belly, fL0);
    m.addTri(nose, fR0, belly);
    m.addTri(fL0, belly, fL1);
    m.addTri(fR0, fR1, belly);
    m.addTri(belly, fL2, fL1);
    m.addTri(belly, mid, fL2);
    m.addTri(belly, fR1, fR2);
    m.addTri(belly, fR2, mid);

    return m.build();
  },

  initStateful(ent, rng) {
    ent.scale = 1.15 + rng() * 1.05; // Large luminous reef swimmers visible through clear water
    ent.speed = 6.5 + rng() * 5.0;
    ent.yaw = rng() * Math.PI * 2;
    ent.turnRate = (rng() > 0.5 ? 1 : -1) * (0.22 + rng() * 0.34);
    // Respect seabed-safe spawn depth computed by StatefulEntityPool (never clobber into seafloor)
    const safeDepth = Math.max(1.4, Math.min(6.1, SEA_LEVEL - ent.wy));
    ent.swimDepth = Math.min(safeDepth, 1.6 + rng() * 4.5);
    ent.wy = SEA_LEVEL - ent.swimDepth;
    ent.vx = Math.sin(ent.yaw) * ent.speed;
    ent.vz = Math.cos(ent.yaw) * ent.speed;
    ent.vy = 0;
  },

  updateStateful(ent, dt, env) {
    ent.yaw += ent.turnRate * dt;

    const targetY = SEA_LEVEL - ent.swimDepth + Math.sin(env.time * 0.85 + ent.phase) * 0.9;
    let desiredVy = (targetY - ent.wy) * 1.1;

    // Steer away from seabed, islands, and sea-stack walls using SDF BEFORE computing desired horizontal velocity
    const lookX = ent.wx + Math.sin(ent.yaw) * 4.5;
    const lookZ = ent.wz + Math.cos(ent.yaw) * 4.5;
    const d = env.evalDensity(ent.wx, ent.wy, ent.wz);
    const dAhead = env.evalDensity(lookX, ent.wy, lookZ);
    if (d < 5.5 || dAhead < 4.5) {
      const n = env.evalNormal(ent.wx, ent.wy, ent.wz);
      ent.vx += n[0] * 24.0 * dt;
      ent.vz += n[2] * 24.0 * dt;
      desiredVy += Math.max(0.0, n[1] * 8.0);
      ent.yaw = Math.atan2(ent.vx, ent.vz);
    }

    const desiredVx = Math.sin(ent.yaw) * ent.speed;
    const desiredVz = Math.cos(ent.yaw) * ent.speed;
    const blend = Math.min(1.0, dt * 2.8);
    ent.vx += (desiredVx - ent.vx) * blend;
    ent.vy += (desiredVy - ent.vy) * blend;
    ent.vz += (desiredVz - ent.vz) * blend;

    ent.wx += ent.vx * dt;
    ent.wy = Math.min(SEA_LEVEL - 1.15, ent.wy + ent.vy * dt);
    ent.wz += ent.vz * dt;

    // Hard SDF clearance push-out so swimmers never clip inside seabed or basalt sea stacks
    const dAfter = env.evalDensity(ent.wx, ent.wy, ent.wz);
    if (dAfter < 1.6) {
      const n = env.evalNormal(ent.wx, ent.wy, ent.wz);
      const push = (1.6 - dAfter) + 0.1;
      ent.wx += n[0] * push;
      ent.wy = Math.min(SEA_LEVEL - 1.15, ent.wy + Math.max(0.0, n[1]) * push);
      ent.wz += n[2] * push;
      const vn = ent.vx * n[0] + ent.vy * n[1] + ent.vz * n[2];
      if (vn < 0) {
        ent.vx -= vn * n[0] * 1.4;
        ent.vy -= vn * n[1] * 1.4;
        ent.vz -= vn * n[2] * 1.4;
      }
      // If still inside shallow shore slope (horizontal push needed), slide laterally out
      const dCheck = env.evalDensity(ent.wx, ent.wy, ent.wz);
      if (dCheck < 1.0) {
        const hLen = Math.hypot(n[0], n[2]) || 1.0;
        const hPush = (1.2 - dCheck) + 0.2;
        ent.wx += (n[0] / hLen) * hPush;
        ent.wz += (n[2] / hLen) * hPush;
      }
    }

    ent.yaw = Math.atan2(ent.vx, ent.vz);
    ent.pitch = Math.max(-0.22, Math.min(0.22, -ent.vy / Math.max(3.5, ent.speed)));
  },
};
