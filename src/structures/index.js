// Isolated Procedural Structure & Landmark Registry + Sparse Deterministic POI Grid.
// Biomes reference structure IDs in their `structures` array. Structures spawn cleanly
// grounded on the terrain SDF and render through the shared instances GPU pipeline.

import { MeshBuilder, ANIM_MODE } from '../world/mesh-handle.js';
import { STRUCTURE_CELL_SIZE, SEA_LEVEL } from '../config.js';
import { hash2i, hash3i, hashToFloat01 } from '../seed.js';
import { REGISTERED_BIOMES, evalBiomeBlend } from '../biomes/index.js';
import { REGISTERED_EFFECTS, evalStaticEffectBlend } from '../effects/index.js';
import { ecologyResolver } from '../ecology/index.js';
import { evalMacroHeight, evalDensity, findSurfaceY } from '../world/density.js';

const MAX_PLACEMENT_ATTEMPTS = 8;
const CELL_CACHE_LIMIT = 512;
let cachedSeed = null;
let cachedEcologyMode = null;
const cellPlacementCache = new Map();

export function resetStructureCache() {
  cellPlacementCache.clear();
}

function buildAlienObelisk() {
  const m = new MeshBuilder();
  // Stepped alien monolith with buried foundation plinth + glowing vertical energy core
  m.addLathe([
    { y: -2.8, r: 1.62, glow: 0.02, anim: 0.0 },
    { y: -0.4, r: 1.48, glow: 0.05, anim: 0.0 },
    { y:  0.85, r: 1.15, glow: 0.16, anim: 0.0 },
    { y:  1.50, r: 0.85, glow: 0.20, anim: 0.0 },
  ], 4);
  m.addPrism(0, 1.4, 0, 1.0, 11.5, 0.72, 4, 0.15, 0, 0.95, 0.20, 0.0);
  // Floating beacon crown (anchored visually via inner glowing core spire)
  m.addPrism(0, 10.5, 0, 0.35, 3.5, 0.35, 6, 0, 0, 1.0, 0.9, 0.0);
  return m.build();
}

function buildStoneRing() {
  const m = new MeshBuilder();
  // Monumental ancient alien ring-gate emerging from the ground
  const ringR = 7.2;
  const tubeR = 0.85;
  const majorSegs = 20;
  const minorSegs = 6;

  for (let i = 0; i < majorSegs; i++) {
    const a0 = (i / majorSegs) * Math.PI * 2;
    const a1 = ((i + 1) / majorSegs) * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0);
    const c1 = Math.cos(a1), s1 = Math.sin(a1);
    const glow = (Math.sin(a0 * 4.0) * 0.5 + 0.5) > 0.65 ? 0.95 : 0.15;

    const base0 = m.verts.length / 8;
    for (let j = 0; j < minorSegs; j++) {
      const b = (j / minorSegs) * Math.PI * 2;
      const cb = Math.cos(b), sb = Math.sin(b);
      const r0 = ringR + cb * tubeR;
      m.addVertex(c0 * r0, ringR * 0.65 + s0 * r0, sb * tubeR, c0 * cb, s0 * cb, sb, glow, 0.0);
    }
    const base1 = m.verts.length / 8;
    for (let j = 0; j < minorSegs; j++) {
      const b = (j / minorSegs) * Math.PI * 2;
      const cb = Math.cos(b), sb = Math.sin(b);
      const r1 = ringR + cb * tubeR;
      m.addVertex(c1 * r1, ringR * 0.65 + s1 * r1, sb * tubeR, c1 * cb, s1 * cb, sb, glow, 0.0);
    }
    for (let j = 0; j < minorSegs; j++) {
      const jn = (j + 1) % minorSegs;
      m.addQuad(base0 + j, base0 + jn, base1 + jn, base1 + j);
    }
  }
  return m.build();
}

function buildCrystalMonolith() {
  const m = new MeshBuilder();
  // Giant twin-spire prismatic cathedral crystal with rock-anchored roots
  m.addPrism(-0.04, -3.0, -0.01, 1.66, 16.0, 1.46, 6,  0.64,  0.21, 1.0, 0.35, 0.0);
  m.addPrism( 1.38, -2.8,  0.69, 1.16, 11.5, 1.06, 6,  2.02,  1.01, 1.0, 0.30, 0.0);
  m.addPrism(-1.30, -2.8, -0.58, 1.06, 10.7, 1.06, 6, -1.70, -1.02, 1.0, 0.30, 0.0);
  return m.build();
}

function buildSeaBeacon() {
  const m = new MeshBuilder();
  // Ancient oceanic lighthouse pylon extending deep to the seafloor with luminous beacon lantern & ring halo
  m.addLathe([
    { y: -42.0, r: 3.8, glow: 0.00, anim: 0.0 },
    { y: -20.0, r: 3.0, glow: 0.00, anim: 0.0 },
    { y:  -2.0, r: 2.3, glow: 0.02, anim: 0.0 },
    { y:   1.5, r: 1.9, glow: 0.08, anim: 0.0 },
    { y:   9.0, r: 1.2, glow: 0.14, anim: 0.0 },
    { y:  13.2, r: 1.45,glow: 0.45, anim: 0.0 },
    { y:  14.2, r: 0.82,glow: 0.96, anim: 0.0 },
    { y:  17.4, r: 1.12,glow: 1.00, anim: 0.0 },
    { y:  19.2, r: 0.38,glow: 0.95, anim: 0.0 },
    { y:  21.5, r: 0.04,glow: 1.00, anim: 0.0 },
  ], 8);

  // Horizontal glowing halo ring circling the upper beacon lantern
  const ringR = 2.6;
  const tubeR = 0.22;
  const maj = 16;
  const min = 6;
  for (let i = 0; i < maj; i++) {
    const a0 = (i / maj) * Math.PI * 2;
    const a1 = ((i + 1) / maj) * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0);
    const c1 = Math.cos(a1), s1 = Math.sin(a1);
    const base0 = m.verts.length / 8;
    for (let j = 0; j < min; j++) {
      const b = (j / min) * Math.PI * 2;
      const cb = Math.cos(b), sb = Math.sin(b);
      const r0 = ringR + cb * tubeR;
      m.addVertex(c0 * r0, 15.8 + sb * tubeR, s0 * r0, c0 * cb, sb, s0 * cb, 0.95, 0.0);
    }
    const base1 = m.verts.length / 8;
    for (let j = 0; j < min; j++) {
      const b = (j / min) * Math.PI * 2;
      const cb = Math.cos(b), sb = Math.sin(b);
      const r1 = ringR + cb * tubeR;
      m.addVertex(c1 * r1, 15.8 + sb * tubeR, s1 * r1, c1 * cb, sb, s1 * cb, 0.95, 0.0);
    }
    for (let j = 0; j < min; j++) {
      const jn = (j + 1) % min;
      m.addQuad(base0 + j, base0 + jn, base1 + jn, base1 + j);
    }
  }
  return m.build();
}

function buildTidalArchway() {
  const m = new MeshBuilder();
  // Monumental ancient twin-pillar sea archway emerging from the waves (fly-through span ~14 m)
  m.addLathe([
    { y: -42.0, r: 2.9, ox: -7.5, oz: 0, glow: 0.00, anim: 0.0 },
    { y: -18.0, r: 2.2, ox: -7.5, oz: 0, glow: 0.00, anim: 0.0 },
    { y:   0.5, r: 1.7, ox: -7.5, oz: 0, glow: 0.12, anim: 0.0 },
    { y:   8.0, r: 1.3, ox: -7.2, oz: 0, glow: 0.35, anim: 0.0 },
  ], 6);
  m.addLathe([
    { y: -42.0, r: 2.9, ox:  7.5, oz: 0, glow: 0.00, anim: 0.0 },
    { y: -18.0, r: 2.2, ox:  7.5, oz: 0, glow: 0.00, anim: 0.0 },
    { y:   0.5, r: 1.7, ox:  7.5, oz: 0, glow: 0.12, anim: 0.0 },
    { y:   8.0, r: 1.3, ox:  7.2, oz: 0, glow: 0.35, anim: 0.0 },
  ], 6);

  // Sweeping luminous stone arch span above the waves
  const spanR = 7.2;
  const tubeR = 1.05;
  const segs = 14;
  const minor = 6;
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI;
    const a1 = ((i + 1) / segs) * Math.PI;
    const c0 = Math.cos(a0), s0 = Math.sin(a0);
    const c1 = Math.cos(a1), s1 = Math.sin(a1);
    const glow = (i % 2 === 0) ? 0.92 : 0.25;

    const base0 = m.verts.length / 8;
    for (let j = 0; j < minor; j++) {
      const b = (j / minor) * Math.PI * 2;
      const cb = Math.cos(b), sb = Math.sin(b);
      const r0 = spanR + cb * tubeR;
      m.addVertex(c0 * r0, 7.6 + s0 * r0 * 0.95, sb * tubeR, c0 * cb, s0 * cb, sb, glow, 0.0);
    }
    const base1 = m.verts.length / 8;
    for (let j = 0; j < minor; j++) {
      const b = (j / minor) * Math.PI * 2;
      const cb = Math.cos(b), sb = Math.sin(b);
      const r1 = spanR + cb * tubeR;
      m.addVertex(c1 * r1, 7.6 + s1 * r1 * 0.95, sb * tubeR, c1 * cb, s1 * cb, sb, glow, 0.0);
    }
    for (let j = 0; j < minor; j++) {
      const jn = (j + 1) % minor;
      m.addQuad(base0 + j, base0 + jn, base1 + jn, base1 + j);
    }
  }
  return m.build();
}

function buildTriSpireCairn() {
  const m = new MeshBuilder();
  // Three inward-leaning fluted alien towers framing a central luminous levitating core crystal
  const baseR = 3.2;
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    const ox = ca * baseR, oz = sa * baseR;
    m.addPrism(ox, -3.2, oz, 1.15, 16.5, 1.05, 5, -ca * 2.1, -sa * 2.1, 0.92, 0.06, 0.0);
  }
  // Stepped central anchor dais
  m.addLathe([
    { y: -3.2, r: 2.8, glow: 0.02, anim: 0.0 },
    { y:  0.4, r: 2.4, glow: 0.08, anim: 0.0 },
    { y:  1.2, r: 1.7, glow: 0.30, anim: 0.0 },
    { y:  1.8, r: 0.9, glow: 0.65, anim: 0.0 },
  ], 6);
  // Central suspended glowing octahedron beacon
  m.addLathe([
    { y:  6.4, r: 0.04, glow: 0.96, anim: 0.0 },
    { y:  8.5, r: 1.35, glow: 1.00, anim: 0.0 },
    { y: 10.8, r: 0.04, glow: 0.98, anim: 0.0 },
  ], 6);
  return m.build();
}

function buildSunkenRibVault() {
  const m = new MeshBuilder();
  // Monumental curved ancient rib-arch colonnade (3 sequential vaulted ribs spanning ~11 m)
  const ribZ = [-4.6, 0.0, 4.6];
  const archR = 5.4;
  const tubeR = 0.72;
  const segs = 12;
  const minor = 6;
  for (let r = 0; r < ribZ.length; r++) {
    const zOff = ribZ[r];
    const hScale = r === 1 ? 1.18 : 0.94;
    // Deep buried piers on both sides so it anchors cleanly on slopes
    m.addLathe([
      { y: -3.4, r: 1.15, ox: -archR, oz: zOff, glow: 0.02, anim: 0.0 },
      { y:  1.4, r: 0.85, ox: -archR, oz: zOff, glow: 0.14, anim: 0.0 },
    ], 6);
    m.addLathe([
      { y: -3.4, r: 1.15, ox:  archR, oz: zOff, glow: 0.02, anim: 0.0 },
      { y:  1.4, r: 0.85, ox:  archR, oz: zOff, glow: 0.14, anim: 0.0 },
    ], 6);

    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI;
      const a1 = ((i + 1) / segs) * Math.PI;
      const c0 = Math.cos(a0), s0 = Math.sin(a0);
      const c1 = Math.cos(a1), s1 = Math.sin(a1);
      const glow = (i === 5 || i === 6) ? 0.98 : ((i % 2 === 0) ? 0.42 : 0.14);

      const base0 = m.verts.length / 8;
      for (let j = 0; j < minor; j++) {
        const b = (j / minor) * Math.PI * 2;
        const cb = Math.cos(b), sb = Math.sin(b);
        const r0 = archR + cb * tubeR;
        m.addVertex(c0 * r0, 1.2 + s0 * r0 * hScale, zOff + sb * tubeR, c0 * cb, s0 * cb, sb, glow, 0.0);
      }
      const base1 = m.verts.length / 8;
      for (let j = 0; j < minor; j++) {
        const b = (j / minor) * Math.PI * 2;
        const cb = Math.cos(b), sb = Math.sin(b);
        const r1 = archR + cb * tubeR;
        m.addVertex(c1 * r1, 1.2 + s1 * r1 * hScale, zOff + sb * tubeR, c1 * cb, s1 * cb, sb, glow, 0.0);
      }
      for (let j = 0; j < minor; j++) {
        const jn = (j + 1) % minor;
        m.addQuad(base0 + j, base0 + jn, base1 + jn, base1 + j);
      }
    }
  }
  return m.build();
}

function buildHarmonicSundial() {
  const m = new MeshBuilder();
  // Stepped astronomical plinth + tilted concentric astrolabe rings + central gnomon needle
  m.addLathe([
    { y: -3.2, r: 3.1, glow: 0.02, anim: 0.0 },
    { y:  0.6, r: 2.7, glow: 0.08, anim: 0.0 },
    { y:  1.4, r: 2.0, glow: 0.22, anim: 0.0 },
    { y:  2.2, r: 1.3, glow: 0.45, anim: 0.0 },
  ], 8);
  // Central inclined gnomon needle
  m.addPrism(0.0, 1.8, 0.0, 0.42, 13.5, 0.42, 6, 1.6, 0.0, 1.00, 0.35, 0.0);

  // Two concentric tilted astrolabe rings
  const addTiltedRing = (cy, majR, tubeR, tiltX, tiltZ) => {
    const cx = Math.cos(tiltX), sx = Math.sin(tiltX);
    const cz = Math.cos(tiltZ), sz = Math.sin(tiltZ);
    const maj = 18;
    const min = 6;
    for (let i = 0; i < maj; i++) {
      const a0 = (i / maj) * Math.PI * 2;
      const a1 = ((i + 1) / maj) * Math.PI * 2;
      const glow = (i % 3 === 0) ? 0.96 : 0.24;
      const addSlice = (a) => {
        const ca = Math.cos(a), sa = Math.sin(a);
        const start = m.verts.length / 8;
        for (let j = 0; j < min; j++) {
          const b = (j / min) * Math.PI * 2;
          const cb = Math.cos(b), sb = Math.sin(b);
          const rr = majR + cb * tubeR;
          const lx = ca * rr;
          const ly = sb * tubeR;
          const lz = sa * rr;
          const y1 = ly * cx - lz * sx;
          const z1 = ly * sx + lz * cx;
          const x2 = lx * cz - y1 * sz;
          const y2 = lx * sz + y1 * cz;
          m.addVertex(x2, cy + y2, z1, ca * cb, sb, sa * cb, glow, 0.0);
        }
        return start;
      };
      const base0 = addSlice(a0);
      const base1 = addSlice(a1);
      for (let j = 0; j < min; j++) {
        const jn = (j + 1) % min;
        m.addQuad(base0 + j, base0 + jn, base1 + jn, base1 + j);
      }
    }
  };
  addTiltedRing(7.4, 5.2, 0.44, 0.55,  0.22);
  addTiltedRing(7.4, 3.4, 0.34, -0.45, 0.62);
  return m.build();
}

// Collect unique buried vertices from a structure mesh (vertices with localY <= maxLocalY)
function extractBuriedCheckPoints(meshHandle, maxLocalY) {
  const verts = meshHandle.cpuData.vertices;
  const seen = new Set();
  const pts = [];
  for (let i = 0; i < verts.length; i += 8) {
    const lx = verts[i];
    const ly = verts[i + 1];
    const lz = verts[i + 2];
    if (ly > maxLocalY) continue;
    const key = `${Math.round(lx * 20)},${Math.round(ly * 20)},${Math.round(lz * 20)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    pts.push([lx, ly, lz]);
  }
  return pts;
}

const buriedChecksById = new Map();

export function registerAllStructures(meshRegistry) {
  const obelisk = meshRegistry.register('alienObelisk',    ANIM_MODE.STATIC, buildAlienObelisk,    { cullBack: true });
  const ring    = meshRegistry.register('stoneRing',       ANIM_MODE.STATIC, buildStoneRing,       { cullBack: true });
  const crystal = meshRegistry.register('crystalMonolith', ANIM_MODE.STATIC, buildCrystalMonolith, { cullBack: true });
  const beacon  = meshRegistry.register('seaBeacon',       ANIM_MODE.STATIC, buildSeaBeacon,       { cullBack: true });
  const archway = meshRegistry.register('tidalArchway',    ANIM_MODE.STATIC, buildTidalArchway,    { cullBack: true });
  const cairn   = meshRegistry.register('triSpireCairn',   ANIM_MODE.STATIC, buildTriSpireCairn,   { cullBack: true });
  const vault   = meshRegistry.register('sunkenRibVault',  ANIM_MODE.STATIC, buildSunkenRibVault,  { cullBack: true });
  const sundial = meshRegistry.register('harmonicSundial', ANIM_MODE.STATIC, buildHarmonicSundial, { cullBack: true });

  buriedChecksById.set('stoneRing',       extractBuriedCheckPoints(ring,    0.0));
  buriedChecksById.set('alienObelisk',    extractBuriedCheckPoints(obelisk, -0.3));
  buriedChecksById.set('crystalMonolith', extractBuriedCheckPoints(crystal, -0.3));
  buriedChecksById.set('seaBeacon',       extractBuriedCheckPoints(beacon,  -40.0));
  buriedChecksById.set('tidalArchway',    extractBuriedCheckPoints(archway, -40.0));
  buriedChecksById.set('triSpireCairn',   extractBuriedCheckPoints(cairn,   -0.4));
  buriedChecksById.set('sunkenRibVault',  extractBuriedCheckPoints(vault,   -0.4));
  buriedChecksById.set('harmonicSundial', extractBuriedCheckPoints(sundial, -0.4));
}

// Match WGSL rotY(v, yaw) * scale in src/shaders/instances.wgsl.js
function localToWorldXZ(wx, wz, lx, lz, cYaw, sYaw, scale) {
  return [
    wx + (lx * cYaw + lz * sYaw) * scale,
    wz + (-lx * sYaw + lz * cYaw) * scale,
  ];
}

// Verify every ground-contact sample point has a valid 3D SDF surface and gather [minH, maxH]
function sampleFootprintHeights(wx, wz, yaw, scale, localOffsets, seed, hintY, maxSpan, minAllowedY = -Infinity) {
  const cYaw = Math.cos(yaw);
  const sYaw = Math.sin(yaw);
  let minH = Infinity;
  let maxH = -Infinity;
  for (let i = 0; i < localOffsets.length; i++) {
    const [lx, lz] = localOffsets[i];
    const [px, pz] = localToWorldXZ(wx, wz, lx, lz, cYaw, sYaw, scale);
    const h = findSurfaceY(px, pz, seed, hintY);
    if (h === null || h < minAllowedY) return null;
    if (h < minH) minH = h;
    if (h > maxH) maxH = h;
    if (maxH - minH > maxSpan) return null; // early-out on steep cliffs
  }
  return { minH, maxH, cYaw, sYaw };
}

// Verify all listed local 3D points lie strictly inside solid rock (prevents overhangs/arches/caves from exposing bases)
function allLocalPointsSolid(wx, wy, wz, cYaw, sYaw, scale, localPoints, seed, threshold = -0.30) {
  for (let i = 0; i < localPoints.length; i++) {
    const [lx, ly, lz] = localPoints[i];
    const [px, pz] = localToWorldXZ(wx, wz, lx, lz, cYaw, sYaw, scale);
    const py = wy + ly * scale;
    if (evalDensity(px, py, pz, seed) > threshold) return false;
  }
  return true;
}

// Ordered outermost points first for fast early-out on cliffs
const STONE_RING_FOOTPRINT = [
  [-6.4, 0.0], [6.4, 0.0],
  [0.0, 0.0],
  [-3.6, 0.0], [3.6, 0.0],
  [0.0, 1.1], [0.0, -1.1],
  [-5.2, 0.95], [-5.2, -0.95],
  [5.2, 0.95], [5.2, -0.95],
];

const OBELISK_FOOTPRINT = [
  [0.0, 0.0], [1.7, 0.0], [-1.7, 0.0], [0.0, 1.7], [0.0, -1.7],
];

const CRYSTAL_FOOTPRINT = [
  [0.0, 0.0], [2.6, 0.0], [-2.6, 0.0], [0.0, 2.6], [0.0, -2.6],
];

const SEA_BEACON_FOOTPRINT = [
  [0.0, 0.0], [2.6, 0.0], [-2.6, 0.0], [0.0, 2.6], [0.0, -2.6],
];

const TIDAL_ARCH_FOOTPRINT = [
  [-7.5, 0.0], [7.5, 0.0], [0.0, 0.0], [-9.2, 0.0], [9.2, 0.0],
];

// Ground a structure cleanly onto the true 3D terrain SDF across its full footprint.
// Returns { wy, yaw } or null if the candidate spot is too steep, hollow, or submerged.
function tryGroundStructure(specId, wx, wz, baseYaw, scale, seed, macroH) {
  const buriedPts = buriedChecksById.get(specId);

  if (specId === 'stoneRing') {
    const centerH = findSurfaceY(wx, wz, seed, macroH);
    if (centerH === null || centerH < SEA_LEVEL + 0.6) return null;

    // Try the random yaw and its perpendicular contour-aligned yaw; prefer the flatter one
    const yaws = [baseYaw, baseYaw + Math.PI * 0.5];
    let best = null;
    const maxSpan = 4.2 * scale;
    for (let yi = 0; yi < yaws.length; yi++) {
      const yaw = yaws[yi];
      const fp = sampleFootprintHeights(wx, wz, yaw, scale, STONE_RING_FOOTPRINT, seed, centerH, maxSpan, SEA_LEVEL + 0.25);
      if (!fp) continue;

      const span = fp.maxH - fp.minH;
      // Embed origin slightly below the lowest ground point so voxel triangulation never exposes a gap
      const wy = fp.minH - 0.65;

      // Ensure the ring portal opening and crown are in open air before verifying all buried vertices
      if (evalDensity(wx, wy + 4.7 * scale, wz, seed) < 1.2) continue;
      if (evalDensity(wx, wy + 11.8 * scale, wz, seed) < 1.2) continue;

      // Verify EVERY vertex of the buried lower ring arc lies strictly inside solid rock
      if (buriedPts && !allLocalPointsSolid(wx, wy, wz, fp.cYaw, fp.sYaw, scale, buriedPts, seed, -0.30)) {
        continue;
      }

      if (!best || span < best.span) {
        best = { wy, yaw, span };
      }
    }
    return best ? { wy: best.wy, yaw: best.yaw } : null;
  }

  if (specId === 'alienObelisk' || specId === 'crystalMonolith') {
    const isCrystal = specId === 'crystalMonolith';
    const centerH = findSurfaceY(wx, wz, seed, macroH);
    if (centerH === null || centerH < SEA_LEVEL + 0.5) return null;

    const footprint = isCrystal ? CRYSTAL_FOOTPRINT : OBELISK_FOOTPRINT;
    const maxSpan = (isCrystal ? 3.2 : 2.6) * scale;
    const fp = sampleFootprintHeights(wx, wz, baseYaw, scale, footprint, seed, centerH, maxSpan, SEA_LEVEL + 0.25);
    if (!fp) return null;

    const wy = fp.minH - 0.55;
    if (evalDensity(wx, wy + 6.0 * scale, wz, seed) < 0.8) return null;

    // Verify EVERY buried foundation vertex lies strictly inside solid rock
    if (buriedPts && !allLocalPointsSolid(wx, wy, wz, fp.cYaw, fp.sYaw, scale, buriedPts, seed, -0.30)) {
      return null;
    }
    return { wy, yaw: baseYaw };
  }

  if (specId === 'seaBeacon') {
    const centerH = findSurfaceY(wx, wz, seed, macroH);
    if (centerH === null) return null;
    const fp = sampleFootprintHeights(wx, wz, baseYaw, scale, SEA_BEACON_FOOTPRINT, seed, centerH, 60.0);
    if (!fp) return null;

    let wy;
    if (fp.minH > SEA_LEVEL + 0.4) {
      if (fp.maxH - fp.minH > 4.5 * scale) return null;
      wy = fp.minH - 0.65;
    } else {
      wy = SEA_LEVEL;
      if (wy - 42.0 * scale > fp.minH - 1.0) return null;
    }

    if (evalDensity(wx, wy + 5.0 * scale, wz, seed) < 0.6) return null;
    if (evalDensity(wx, wy + 15.8 * scale, wz, seed) < 1.2) return null;
    if (evalDensity(wx, fp.minH - 1.2, wz, seed) > -0.30) return null;
    if (buriedPts && !allLocalPointsSolid(wx, wy, wz, fp.cYaw, fp.sYaw, scale, buriedPts, seed, -0.30)) {
      return null;
    }
    return { wy, yaw: baseYaw };
  }

  if (specId === 'tidalArchway') {
    const centerH = findSurfaceY(wx, wz, seed, macroH);
    if (centerH === null) return null;

    const yaws = [baseYaw, baseYaw + Math.PI * 0.5];
    for (let yi = 0; yi < yaws.length; yi++) {
      const yaw = yaws[yi];
      const fp = sampleFootprintHeights(wx, wz, yaw, scale, TIDAL_ARCH_FOOTPRINT, seed, centerH, 60.0);
      if (!fp) continue;

      let wy;
      if (fp.minH > SEA_LEVEL + 0.4) {
        if (fp.maxH - fp.minH > 5.0 * scale) continue;
        wy = fp.minH - 0.65;
      } else {
        wy = SEA_LEVEL;
        if (wy - 42.0 * scale > fp.minH - 1.0) continue;
        if (fp.maxH > wy + 6.5 * scale) continue;
      }

      // Keep fly-through arch opening & crown clear of sea-stack rock
      if (evalDensity(wx, wy + 7.6 * scale, wz, seed) < 1.5) continue;
      if (evalDensity(wx, wy + 14.5 * scale, wz, seed) < 1.5) continue;

      const [lx1, lz1] = localToWorldXZ(wx, wz, -7.5, 0.0, fp.cYaw, fp.sYaw, scale);
      const [lx2, lz2] = localToWorldXZ(wx, wz,  7.5, 0.0, fp.cYaw, fp.sYaw, scale);
      const h1 = findSurfaceY(lx1, lz1, seed, centerH);
      const h2 = findSurfaceY(lx2, lz2, seed, centerH);
      if (h1 === null || h2 === null) continue;
      if (wy - 42.0 * scale > Math.min(h1, h2) - 1.0) continue;
      if (evalDensity(lx1, h1 - 1.2, lz1, seed) > -0.30) continue;
      if (evalDensity(lx2, h2 - 1.2, lz2, seed) > -0.30) continue;

      if (buriedPts && !allLocalPointsSolid(wx, wy, wz, fp.cYaw, fp.sYaw, scale, buriedPts, seed, -0.30)) {
        continue;
      }
      return { wy, yaw };
    }
    return null;
  }

  if (specId === 'triSpireCairn' || specId === 'harmonicSundial') {
    const centerH = findSurfaceY(wx, wz, seed, macroH);
    if (centerH === null || centerH < SEA_LEVEL + 0.4) return null;
    const footprint = specId === 'triSpireCairn'
      ? [[0.0, 0.0], [3.5, 0.0], [-1.8, 3.1], [-1.8, -3.1], [2.4, 2.4], [-2.4, 0.0]]
      : [[0.0, 0.0], [3.2, 0.0], [-3.2, 0.0], [0.0, 3.2], [0.0, -3.2]];
    const maxSpan = 3.4 * scale;
    const fp = sampleFootprintHeights(wx, wz, baseYaw, scale, footprint, seed, centerH, maxSpan, SEA_LEVEL + 0.15);
    if (!fp) return null;

    const wy = fp.minH - 0.65;
    if (evalDensity(wx, wy + 7.5 * scale, wz, seed) < 1.0) return null;
    if (buriedPts && !allLocalPointsSolid(wx, wy, wz, fp.cYaw, fp.sYaw, scale, buriedPts, seed, -0.30)) {
      return null;
    }
    return { wy, yaw: baseYaw };
  }

  if (specId === 'sunkenRibVault') {
    const centerH = findSurfaceY(wx, wz, seed, macroH);
    if (centerH === null || centerH < SEA_LEVEL + 0.3) return null;
    const vaultFootprint = [
      [-5.4, -4.6], [5.4, -4.6], [-5.4, 0.0], [5.4, 0.0], [-5.4, 4.6], [5.4, 4.6], [0.0, 0.0],
    ];
    const yaws = [baseYaw, baseYaw + Math.PI * 0.5];
    let best = null;
    const maxSpan = 4.2 * scale;
    for (let yi = 0; yi < yaws.length; yi++) {
      const yaw = yaws[yi];
      const fp = sampleFootprintHeights(wx, wz, yaw, scale, vaultFootprint, seed, centerH, maxSpan, SEA_LEVEL + 0.1);
      if (!fp) continue;
      const span = fp.maxH - fp.minH;
      const wy = fp.minH - 0.70;
      if (evalDensity(wx, wy + 5.5 * scale, wz, seed) < 1.2) continue;
      if (buriedPts && !allLocalPointsSolid(wx, wy, wz, fp.cYaw, fp.sYaw, scale, buriedPts, seed, -0.30)) {
        continue;
      }
      if (!best || span < best.span) {
        best = { wy, yaw, span };
      }
    }
    return best ? { wy: best.wy, yaw: best.yaw } : null;
  }

  return null;
}

// Resolve a single deterministic POI cell (cached per seed & ecology mode with strict bounded memory)
function resolveCellStructure(cx, cz, seed, meshRegistry) {
  if (cachedSeed !== seed || cachedEcologyMode !== ecologyResolver.mode) {
    cachedSeed = seed;
    cachedEcologyMode = ecologyResolver.mode;
    cellPlacementCache.clear();
  }
  const key = `${cx},${cz}`;
  if (cellPlacementCache.has(key)) {
    return cellPlacementCache.get(key);
  }

  let result = null;
  const hExist = hash2i(cx, cz, (seed ^ 0x6C8E9CF5) >>> 0);
  if (hashToFloat01(hExist) <= 0.17) {
    const hRot = hash2i(cx, cz, (seed ^ 0x1A2B3C4D) >>> 0);
    const hScale = hash2i(cx, cz, (seed ^ 0x5E6F7A8B) >>> 0);
    const baseYaw = hashToFloat01(hRot) * Math.PI * 2;
    const scale = 0.85 + hashToFloat01(hScale) * 0.65;

    for (let attempt = 0; attempt < MAX_PLACEMENT_ATTEMPTS; attempt++) {
      let hX, hZ;
      if (attempt === 0) {
        hX = hash2i(cx, cz, (seed ^ 0x2B4A6C8E) >>> 0);
        hZ = hash2i(cx, cz, (seed ^ 0x9F1D3B5A) >>> 0);
      } else {
        hX = hash3i(cx, cz, attempt * 2,     (seed ^ 0x2B4A6C8E) >>> 0);
        hZ = hash3i(cx, cz, attempt * 2 + 1, (seed ^ 0x9F1D3B5A) >>> 0);
      }
      const wx = (cx + 0.18 + 0.64 * hashToFloat01(hX)) * STRUCTURE_CELL_SIZE;
      const wz = (cz + 0.18 + 0.64 * hashToFloat01(hZ)) * STRUCTURE_CELL_SIZE;

      const blend = evalBiomeBlend(wx, wz, seed);
      const biome = REGISTERED_BIOMES[blend.b0];
      ecologyResolver.setSeed(seed);
      const candidates = biome.compatible
        ? ecologyResolver.getStructuresAt(biome, wx, wz)
        : (biome.structures || []);
      if (candidates.length === 0) continue;

      const hPick = hash2i(cx, cz, (seed ^ 0x4488CC22) >>> 0);
      const spec = candidates[hPick % candidates.length];
      const handle = meshRegistry.get(spec.id);
      if (!handle) continue;

      const { height: macroH } = evalMacroHeight(wx, wz, seed);
      const grounded = tryGroundStructure(spec.id, wx, wz, baseYaw, scale, seed, macroH);
      if (!grounded) continue;

      let wy = grounded.wy;
      let animMode = handle.animMode;
      let pitch = 0.0;
      let orbitRadius = 0;
      let glow = spec.glow ?? 2.0;

      // Levitate land landmarks inside Grav-Shear Anomalies (skip deep seafloor-anchored ocean pylons)
      if (spec.id !== 'seaBeacon' && spec.id !== 'tidalArchway') {
        const stEff = evalStaticEffectBlend(wx, wz, seed);
        let gravWeight = 0.0;
        if (stEff.e0 >= 0 && stEff.w0 > 0.01) {
          gravWeight += (REGISTERED_EFFECTS[stEff.e0]?.gravLift ?? 0.0) * stEff.w0;
        }
        if (stEff.e1 >= 0 && stEff.w1 > 0.01) {
          gravWeight += (REGISTERED_EFFECTS[stEff.e1]?.gravLift ?? 0.0) * stEff.w1;
        }
        if (gravWeight > 0.12) {
          const gravT = Math.min(1.0, Math.max(0.0, (gravWeight - 0.12) / 0.60));
          const smoothT = gravT * gravT * (3.0 - 2.0 * gravT);
          const liftRand = hashToFloat01((hPick ^ 0x3377A55A) >>> 0);
          const liftH = 5.5 + smoothT * (12.5 + liftRand * 9.0);
          wy += liftH;
          animMode = ANIM_MODE.GRAV_FLOAT;
          pitch = 0.22 + hashToFloat01((hPick ^ 0x5511C33C) >>> 0) * 0.14; // stately slow zero-G drift
          orbitRadius = Math.max(2, Math.min(5, Math.round(2.0 + smoothT * 3.0)));
          glow += 0.20 * smoothT;
        }
      }

      result = {
        meshId: handle.meshId,
        animMode,
        wx,
        wy,
        wz,
        scale,
        yaw: grounded.yaw,
        pitch,
        phase: hashToFloat01(hPick) * 6.28,
        orbitRadius,
        color: spec.colorB, // Emissive accent tint
        glow,
      };
      break;
    }
  }

  if (cellPlacementCache.size >= CELL_CACHE_LIMIT) {
    const oldestKey = cellPlacementCache.keys().next().value;
    cellPlacementCache.delete(oldestKey);
  }
  cellPlacementCache.set(key, result);
  return result;
}

// Evaluate nearby sparse deterministic landmarks around the player (bounded cell cache).
// When maxNewCells is finite, resolves at most maxNewCells uncached cells per call and sets progress.pending = true
// so live flight never experiences a multi-millisecond synchronous CPU hitch.
export function gatherNearbyStructures(
  playerWorldX,
  playerWorldZ,
  radiusMeters,
  seed,
  meshRegistry,
  maxNewCells = Infinity,
  progress = null
) {
  if (cachedSeed !== seed || cachedEcologyMode !== ecologyResolver.mode) {
    cachedSeed = seed;
    cachedEcologyMode = ecologyResolver.mode;
    cellPlacementCache.clear();
  }
  const minCellX = Math.floor((playerWorldX - radiusMeters) / STRUCTURE_CELL_SIZE);
  const maxCellX = Math.floor((playerWorldX + radiusMeters) / STRUCTURE_CELL_SIZE);
  const minCellZ = Math.floor((playerWorldZ - radiusMeters) / STRUCTURE_CELL_SIZE);
  const maxCellZ = Math.floor((playerWorldZ + radiusMeters) / STRUCTURE_CELL_SIZE);

  const out = [];
  const radSq = radiusMeters * radiusMeters;
  let newResolved = 0;
  let hasPending = false;

  for (let cz = minCellZ; cz <= maxCellZ; cz++) {
    for (let cx = minCellX; cx <= maxCellX; cx++) {
      const key = `${cx},${cz}`;
      let s;
      if (cellPlacementCache.has(key)) {
        s = cellPlacementCache.get(key);
      } else {
        // Fast O(1) roll: 83% of cells have no landmark and cache immediately without spending SDF budget
        const hExist = hash2i(cx, cz, (seed ^ 0x6C8E9CF5) >>> 0);
        if (hashToFloat01(hExist) > 0.17) {
          if (cellPlacementCache.size >= CELL_CACHE_LIMIT) {
            const oldestKey = cellPlacementCache.keys().next().value;
            cellPlacementCache.delete(oldestKey);
          }
          cellPlacementCache.set(key, null);
          continue;
        }
        if (newResolved >= maxNewCells) {
          hasPending = true;
          continue;
        }
        s = resolveCellStructure(cx, cz, seed, meshRegistry);
        newResolved++;
      }
      if (!s) continue;
      const ddx = s.wx - playerWorldX;
      const ddz = s.wz - playerWorldZ;
      if (ddx * ddx + ddz * ddz > radSq) continue;
      out.push(s);
    }
  }
  if (progress) progress.pending = hasPending;
  return out;
}
