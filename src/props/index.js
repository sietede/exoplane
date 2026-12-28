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

function buildGiantKelp() {
  const m = new MeshBuilder();
  // 3 tall swaying alien kelp ribbons rising from reef bed with bioluminescent gas-bladders along stalks
  for (let k = 0; k < 3; k++) {
    const ang = (k / 3) * Math.PI * 2 + 0.35;
    const baseOx = Math.cos(ang) * 0.26;
    const baseOz = Math.sin(ang) * 0.26;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const tx = -sa, tz = ca;
    const height = 2.6 + (k % 2) * 0.85 + k * 0.22;
    const segs = 7;

    let prevL = -1, prevM = -1, prevR = -1;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const y = -0.15 + t * height;
      const swayX = Math.sin(t * 4.5 + k * 1.9) * 0.22 * t;
      const swayZ = Math.cos(t * 3.8 + k * 2.3) * 0.22 * t;
      const cx = baseOx + swayX;
      const cz = baseOz + swayZ;
      const w = (0.14 + 0.16 * Math.sin(t * Math.PI)) * (1.0 - t * 0.32);
      const glow = t > 0.55 ? 0.25 + ((t - 0.55) / 0.45) * 0.72 : 0.06;
      const anim = t * t * 1.15;

      const iL = m.addVertex(cx - tx * w, y, cz - tz * w, -tx * 0.4 + ca * 0.6, 0.45, -tz * 0.4 + sa * 0.6, glow, anim);
      const iM = m.addVertex(cx,          y, cz,          ca * 0.85,          0.52,  sa * 0.85,          glow * 0.7, anim);
      const iR = m.addVertex(cx + tx * w, y, cz + tz * w,  tx * 0.4 + ca * 0.6, 0.45,  tz * 0.4 + sa * 0.6, glow, anim);
      if (s > 0) {
        m.addQuad(prevL, prevM, iM, iL);
        m.addQuad(prevM, prevR, iR, iM);
      }
      prevL = iL; prevM = iM; prevR = iR;
    }

    // Glowing lantern bladder near the crown of each kelp stalk
    const topT = 0.86;
    const bx = baseOx + Math.sin(topT * 4.5 + k * 1.9) * 0.22 * topT;
    const bz = baseOz + Math.cos(topT * 3.8 + k * 2.3) * 0.22 * topT;
    const by = -0.15 + topT * height;
    m.addLathe([
      { y: by - 0.16, r: 0.03, ox: bx, oz: bz, glow: 0.45, anim: 0.80 },
      { y: by,        r: 0.16, ox: bx, oz: bz, glow: 1.00, anim: 0.88 },
      { y: by + 0.18, r: 0.03, ox: bx, oz: bz, glow: 0.85, anim: 0.94 },
    ], 6);
  }
  return m.build();
}

function buildCoralFan() {
  const m = new MeshBuilder();
  // Layered sculpted bioluminescent reef coral chalices / sea-fans with dark rocky base and glowing rims
  const discs = [
    { ox:  0.00, oy: 0.00, oz:  0.00, h: 1.15, r: 0.95, tiltX:  0.08, tiltZ:  0.04 },
    { ox:  0.52, oy: 0.00, oz:  0.28, h: 0.78, r: 0.68, tiltX:  0.22, tiltZ:  0.14 },
    { ox: -0.46, oy: 0.00, oz:  0.34, h: 0.68, r: 0.60, tiltX: -0.20, tiltZ:  0.16 },
    { ox: -0.18, oy: 0.00, oz: -0.48, h: 0.88, r: 0.72, tiltX: -0.10, tiltZ: -0.24 },
  ];
  for (const d of discs) {
    m.addLathe([
      { y: d.oy - 0.18,        r: d.r * 0.26, ox: d.ox,                 oz: d.oz,                 glow: 0.00, anim: 0.0 },
      { y: d.oy + d.h * 0.35,  r: d.r * 0.20, ox: d.ox + d.tiltX * 0.3, oz: d.oz + d.tiltZ * 0.3, glow: 0.10, anim: 0.0 },
      { y: d.oy + d.h * 0.72,  r: d.r * 0.68, ox: d.ox + d.tiltX * 0.7, oz: d.oz + d.tiltZ * 0.7, glow: 0.45, anim: 0.0 },
      { y: d.oy + d.h * 0.96,  r: d.r * 1.00, ox: d.ox + d.tiltX,       oz: d.oz + d.tiltZ,       glow: 1.00, anim: 0.0 },
      { y: d.oy + d.h * 0.84,  r: d.r * 0.62, ox: d.ox + d.tiltX,       oz: d.oz + d.tiltZ,       glow: 0.72, anim: 0.0 },
      { y: d.oy + d.h * 0.62,  r: d.r * 0.10, ox: d.ox + d.tiltX * 0.8, oz: d.oz + d.tiltZ * 0.8, glow: 0.35, anim: 0.0 },
    ], 9);
  }
  return m.build();
}

function buildAbyssalVent() {
  const m = new MeshBuilder();
  // Cluster of dark hydrothermal marine basalt chimneys with luminous turquoise mineral throats
  const tubes = [
    { ox:  0.00, oz:  0.00, h: 2.15, r: 0.44 },
    { ox:  0.46, oz:  0.22, h: 1.48, r: 0.30 },
    { ox: -0.38, oz: -0.26, h: 1.24, r: 0.26 },
  ];
  for (const t of tubes) {
    m.addLathe([
      { y: -0.25,       r: t.r * 1.35, ox: t.ox, oz: t.oz, glow: 0.00, anim: 0.0 },
      { y: t.h * 0.40,  r: t.r * 0.92, ox: t.ox, oz: t.oz, glow: 0.04, anim: 0.0 },
      { y: t.h * 0.82,  r: t.r * 0.68, ox: t.ox, oz: t.oz, glow: 0.30, anim: 0.0 },
      { y: t.h,         r: t.r * 0.76, ox: t.ox, oz: t.oz, glow: 1.00, anim: 0.0 },
      { y: t.h * 0.86,  r: t.r * 0.32, ox: t.ox, oz: t.oz, glow: 0.95, anim: 0.0 },
    ], 7);
  }
  return m.build();
}

function buildIchorBlister() {
  const m = new MeshBuilder();
  // Clustered glossy organic alien slime blisters with pulsing bioluminescent vesicles
  const pods = [
    { ox:  0.00, oz:  0.00, h: 1.05, r: 0.68 },
    { ox:  0.54, oz:  0.26, h: 0.72, r: 0.46 },
    { ox: -0.46, oz:  0.34, h: 0.60, r: 0.40 },
    { ox: -0.18, oz: -0.48, h: 0.80, r: 0.50 },
  ];
  for (const p of pods) {
    m.addLathe([
      { y: -0.14,       r: p.r * 1.12, ox: p.ox, oz: p.oz, glow: 0.08, anim: 0.00 },
      { y: p.h * 0.28,  r: p.r * 0.96, ox: p.ox, oz: p.oz, glow: 0.22, anim: 0.35 },
      { y: p.h * 0.62,  r: p.r * 1.04, ox: p.ox, oz: p.oz, glow: 0.62, anim: 0.78 },
      { y: p.h * 0.88,  r: p.r * 0.64, ox: p.ox, oz: p.oz, glow: 0.96, anim: 1.00 },
      { y: p.h,         r: p.r * 0.06, ox: p.ox, oz: p.oz, glow: 1.00, anim: 1.00 },
    ], 9);
  }
  return m.build();
}

function buildSlimeDrip() {
  const m = new MeshBuilder();
  // Glistening tapered ichor stalactites hanging downward (-Y) with swollen glowing droplets
  const strands = [
    { ox:  0.00, oz:  0.00, len: 2.35, r: 0.22 },
    { ox:  0.28, oz:  0.16, len: 1.55, r: 0.14 },
    { ox: -0.24, oz: -0.14, len: 1.25, r: 0.13 },
  ];
  for (const s of strands) {
    m.addLathe([
      { y:  0.16,        r: s.r * 1.25, ox: s.ox, oz: s.oz, glow: 0.10, anim: 0.00 },
      { y: -s.len * 0.28, r: s.r * 0.55, ox: s.ox, oz: s.oz, glow: 0.24, anim: 0.25 },
      { y: -s.len * 0.64, r: s.r * 0.30, ox: s.ox, oz: s.oz, glow: 0.52, anim: 0.65 },
      { y: -s.len * 0.84, r: s.r * 0.22, ox: s.ox, oz: s.oz, glow: 0.80, anim: 0.90 },
      { y: -s.len * 0.94, r: s.r * 0.72, ox: s.ox, oz: s.oz, glow: 1.00, anim: 1.00 },
      { y: -s.len,        r: 0.02,       ox: s.ox, oz: s.oz, glow: 1.00, anim: 1.00 },
    ], 7);
  }
  return m.build();
}

function buildFloatingShard() {
  const m = new MeshBuilder();
  // Faceted levitating fractured-rock monolith with luminous grav-shear core seam + orbiting pebble
  m.addLathe([
    { y: -1.15, r: 0.04, ox:  0.05, oz: -0.04, glow: 0.85, anim: 1.0 },
    { y: -0.62, r: 0.56, ox:  0.04, oz: -0.02, glow: 0.28, anim: 1.0 },
    { y: -0.12, r: 0.82, ox:  0.00, oz:  0.00, glow: 0.12, anim: 1.0 },
    { y:  0.06, r: 0.78, ox:  0.00, oz:  0.00, glow: 0.96, anim: 1.0 }, // glowing grav-shear fissure seam
    { y:  0.24, r: 0.86, ox: -0.02, oz:  0.03, glow: 0.14, anim: 1.0 },
    { y:  0.76, r: 0.52, ox: -0.04, oz:  0.02, glow: 0.22, anim: 1.0 },
    { y:  1.12, r: 0.05, ox: -0.05, oz:  0.04, glow: 0.65, anim: 1.0 },
  ], 6);

  // Detached smaller satellite rock fragment hovering beside it
  m.addLathe([
    { y:  0.42, r: 0.03, ox: 0.98, oz: 0.36, glow: 0.60, anim: 1.0 },
    { y:  0.64, r: 0.24, ox: 0.98, oz: 0.36, glow: 0.18, anim: 1.0 },
    { y:  0.86, r: 0.03, ox: 0.98, oz: 0.36, glow: 0.85, anim: 1.0 },
  ], 5);
  return m.build();
}

function buildAshCairn() {
  const m = new MeshBuilder();
  // Charred layered volcanic ash cone with glowing molten cinder throat & side vent
  m.addLathe([
    { y: -0.22, r: 0.95, glow: 0.00, anim: 0.0 },
    { y:  0.34, r: 0.72, glow: 0.02, anim: 0.0 },
    { y:  0.88, r: 0.46, glow: 0.12, anim: 0.0 },
    { y:  1.32, r: 0.36, glow: 0.72, anim: 0.0 },
    { y:  1.42, r: 0.28, glow: 1.00, anim: 0.0 },
    { y:  1.04, r: 0.16, glow: 1.00, anim: 0.0 },
  ], 8);
  m.addLathe([
    { y: -0.15, r: 0.48, ox: 0.62, oz: -0.24, glow: 0.00, anim: 0.0 },
    { y:  0.42, r: 0.28, ox: 0.62, oz: -0.24, glow: 0.15, anim: 0.0 },
    { y:  0.72, r: 0.20, ox: 0.62, oz: -0.24, glow: 0.95, anim: 0.0 },
    { y:  0.54, r: 0.10, ox: 0.62, oz: -0.24, glow: 1.00, anim: 0.0 },
  ], 6);
  return m.build();
}

function buildVoltaicSpire() {
  const m = new MeshBuilder();
  // Jagged branched fulgurite lightning-rod spires with intensely ionized tips (anim=0 stays rooted)
  m.addPrism( 0.00, -0.22,  0.00, 0.28, 3.65, 0.25, 5,  0.22, -0.12, 1.00, 0.08, 0.0);
  m.addPrism( 0.18,  1.45, -0.09, 0.14, 1.70, 0.14, 4,  0.70,  0.28, 1.00, 0.55, 0.0);
  m.addPrism(-0.16,  1.05,  0.14, 0.15, 1.80, 0.15, 4, -0.66,  0.38, 1.00, 0.50, 0.0);
  m.addPrism(-0.30, -0.16, -0.24, 0.20, 2.05, 0.19, 5, -0.48, -0.40, 0.96, 0.08, 0.0);

  // Live crackling St. Elmo's fire discharge arcs dancing off the ionized spire tips (anim=0.85..1.0)
  m.addPrism( 0.22,  3.25, -0.12, 0.06, 1.35, 0.06, 4, -0.42,  0.34, 1.00, 0.95, 0.95);
  m.addPrism( 0.86,  2.95,  0.18, 0.05, 1.05, 0.05, 4,  0.32, -0.48, 1.00, 0.92, 0.90);
  m.addPrism(-0.80,  2.65,  0.50, 0.05, 1.10, 0.05, 4, -0.28, -0.36, 1.00, 0.92, 0.90);
  return m.build();
}

export function registerAllProps(meshRegistry) {
  meshRegistry.register('glowFungus',     ANIM_MODE.WIND_SWAY,     buildGlowFungus,     { cullBack: true });
  meshRegistry.register('alienFrond',     ANIM_MODE.WIND_SWAY,     buildAlienFrond);
  meshRegistry.register('crystalCluster', ANIM_MODE.STATIC,        buildCrystalCluster, { cullBack: true });
  meshRegistry.register('hangingTendril', ANIM_MODE.CEILING_SWAY,  buildHangingTendril);
  meshRegistry.register('sporeVent',      ANIM_MODE.STATIC,        buildSporeVent,      { cullBack: true });
  meshRegistry.register('giantKelp',      ANIM_MODE.WIND_SWAY,     buildGiantKelp);
  meshRegistry.register('coralFan',       ANIM_MODE.STATIC,        buildCoralFan);
  meshRegistry.register('abyssalVent',    ANIM_MODE.STATIC,        buildAbyssalVent,    { cullBack: true });
  meshRegistry.register('ichorBlister',   ANIM_MODE.SURFACE_PULSE, buildIchorBlister,   { cullBack: true });
  meshRegistry.register('slimeDrip',      ANIM_MODE.CEILING_SWAY,  buildSlimeDrip);
  meshRegistry.register('floatingShard',  ANIM_MODE.GRAV_FLOAT,    buildFloatingShard,  { cullBack: true });
  meshRegistry.register('ashCairn',       ANIM_MODE.STATIC,        buildAshCairn,       { cullBack: true });
  meshRegistry.register('voltaicSpire',   ANIM_MODE.VOLTAIC_ARC,   buildVoltaicSpire);
}
