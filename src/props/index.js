// Isolated Procedural Prop & Flora Plugin Registry.
// Meshes encode rich base-to-tip glow masks & 3D rib curvature so flora and crystals
// preserve deep 3D shading and vibrant saturated glowing accents instead of flat white clipping.

import { MeshBuilder, ANIM_MODE } from '../world/mesh-handle.js';

function buildGlowFungus() {
  const m = new MeshBuilder();
  // Dark earthy curved stalk (glow=0) -> glowing gill underside & rim (glow=0.95) -> richly shaded dome top (glow=0.22)
  m.addLathe([
    { y: -0.05, r: 0.17, ox: 0.00, oz: 0.00, glow: 0.00, anim: 0.00 },
    { y:  0.48, r: 0.11, ox: 0.06, oz: 0.02, glow: 0.02, anim: 0.25 },
    { y:  0.96, r: 0.09, ox: 0.08, oz: 0.03, glow: 0.08, anim: 0.55 },
    { y:  1.16, r: 0.22, ox: 0.06, oz: 0.02, glow: 0.85, anim: 0.78 }, // glowing underside gills
    { y:  1.22, r: 0.72, ox: 0.05, oz: 0.02, glow: 1.00, anim: 0.95 }, // bright bioluminescent rim
    { y:  1.40, r: 0.58, ox: 0.05, oz: 0.02, glow: 0.42, anim: 1.00 }, // shaded dome mid
    { y:  1.58, r: 0.28, ox: 0.05, oz: 0.02, glow: 0.20, anim: 1.00 }, // shaded dome crown
    { y:  1.66, r: 0.02, ox: 0.05, oz: 0.02, glow: 0.12, anim: 1.00 },
  ], 9);
  // Secondary baby mushroom beside it
  m.addLathe([
    { y: -0.04, r: 0.09, ox: -0.32, oz: 0.24, glow: 0.00, anim: 0.00 },
    { y:  0.48, r: 0.06, ox: -0.36, oz: 0.26, glow: 0.05, anim: 0.35 },
    { y:  0.56, r: 0.36, ox: -0.37, oz: 0.27, glow: 0.95, anim: 0.60 },
    { y:  0.72, r: 0.17, ox: -0.37, oz: 0.27, glow: 0.30, anim: 0.65 },
    { y:  0.77, r: 0.02, ox: -0.37, oz: 0.27, glow: 0.15, anim: 0.65 },
  ], 7);
  return m.build();
}

function buildAlienFrond() {
  const m = new MeshBuilder();
  // 6 sculpted V-folded alien fern/kelp fronds with dark rooted bases, central midrib, and luminous tips
  const blades = 6;
  for (let b = 0; b < blades; b++) {
    const ang = (b / blades) * Math.PI * 2 + (b % 2) * 0.22;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const tx = -sa, tz = ca;
    const hScale = 1.45 + (b % 3) * 0.42;
    const archScale = 0.82 + (b % 2) * 0.35;
    const segs = 5;
    let prevL = -1, prevM = -1, prevR = -1;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const reach = t * t * archScale;
      const y = t * hScale * (1.0 - t * 0.28);
      const w = (1.0 - t * 0.88) * 0.24 * Math.sin(Math.min(1.0, t * 2.2) * Math.PI * 0.5 + 0.25);
      const cx = ca * reach;
      const cz = sa * reach;
      // Only narrow tips glow softly; lower 65% is richly lit foliage
      const glow = t > 0.68 ? Math.pow((t - 0.68) / 0.32, 1.4) * 0.92 : 0.02;
      const anim = t * t;
      // Folded V-profile normals give crisp 3D light/shadow across each leaf half
      const iL = m.addVertex(cx - tx * w, y + w * 0.18, cz - tz * w, -tx * 0.55 + ca * 0.25, 0.78, -tz * 0.55 + sa * 0.25, glow, anim);
      const iM = m.addVertex(cx,          y,            cz,          ca * 0.35,             0.92,  sa * 0.35,             glow * 0.7, anim);
      const iR = m.addVertex(cx + tx * w, y + w * 0.18, cz + tz * w,  tx * 0.55 + ca * 0.25, 0.78,  tz * 0.55 + sa * 0.25, glow, anim);
      if (s > 0) {
        m.addQuad(prevL, prevM, iM, iL);
        m.addQuad(prevM, prevR, iR, iM);
      }
      prevL = iL; prevM = iM; prevR = iR;
    }
  }
  return m.build();
}

function buildCrystalCluster() {
  const m = new MeshBuilder();
  // Dark mineral base fading into sharp specular facets with concentrated luminous crystal tips
  m.addPrism( 0.00, -0.20,  0.00, 0.28, 2.45, 0.26, 6,  0.14,  0.08, 0.95, 0.05, 0.0);
  m.addPrism( 0.30, -0.14,  0.16, 0.20, 1.58, 0.19, 5,  0.48,  0.28, 0.85, 0.05, 0.0);
  m.addPrism(-0.28, -0.14,  0.20, 0.18, 1.38, 0.18, 5, -0.44,  0.34, 0.85, 0.05, 0.0);
  m.addPrism(-0.15, -0.14, -0.30, 0.22, 1.78, 0.20, 6, -0.24, -0.48, 0.90, 0.05, 0.0);
  m.addPrism( 0.20, -0.10, -0.24, 0.14, 1.02, 0.14, 5,  0.34, -0.36, 0.80, 0.05, 0.0);
  return m.build();
}

function buildHangingTendril() {
  const m = new MeshBuilder();
  // Dark cave vine extending downward (-Y) with a vivid glowing lantern bulb at tip
  m.addLathe([
    { y:  0.15, r: 0.10, ox:  0.00, oz:  0.00, glow: 0.00, anim: 0.00 },
    { y: -0.55, r: 0.05, ox:  0.04, oz:  0.02, glow: 0.08, anim: 0.25 },
    { y: -1.35, r: 0.04, ox: -0.03, oz:  0.04, glow: 0.18, anim: 0.65 },
    { y: -1.98, r: 0.03, ox:  0.02, oz: -0.02, glow: 0.55, anim: 0.92 },
    { y: -2.18, r: 0.17, ox:  0.02, oz: -0.02, glow: 1.00, anim: 1.00 },
    { y: -2.38, r: 0.02, ox:  0.02, oz: -0.02, glow: 0.95, anim: 1.00 },
  ], 6);
  return m.build();
}

function buildSporeVent() {
  const m = new MeshBuilder();
  // Dark rocky volcanic chimney with glowing molten/spore throat strictly at the top rim
  m.addLathe([
    { y: -0.20, r: 0.66, glow: 0.00, anim: 0.0 },
    { y:  0.38, r: 0.48, glow: 0.00, anim: 0.0 },
    { y:  0.98, r: 0.31, glow: 0.06, anim: 0.0 },
    { y:  1.38, r: 0.35, glow: 0.65, anim: 0.0 },
    { y:  1.45, r: 0.22, glow: 1.00, anim: 0.0 },
    { y:  1.12, r: 0.14, glow: 1.00, anim: 0.0 },
  ], 8);
  return m.build();
}

export function registerAllProps(meshRegistry) {
  meshRegistry.register('glowFungus',     ANIM_MODE.WIND_SWAY,    buildGlowFungus);
  meshRegistry.register('alienFrond',     ANIM_MODE.WIND_SWAY,    buildAlienFrond);
  meshRegistry.register('crystalCluster', ANIM_MODE.STATIC,       buildCrystalCluster);
  meshRegistry.register('hangingTendril', ANIM_MODE.CEILING_SWAY, buildHangingTendril);
  meshRegistry.register('sporeVent',      ANIM_MODE.STATIC,       buildSporeVent);
}
