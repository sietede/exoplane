// Dynamic Object Catalog & Rarity/Property Aggregator for Exoplane.
// Discovers every prop, entity/creature, structure, and biome-independent regional effect
// directly from the live registries so newly added objects & effects appear automatically.

import {
  STRUCTURE_CELL_SIZE,
  EFFECT_CELL_SIZE_MIN,
  EFFECT_CELL_SIZE_MAX,
  EFFECT_CELL_OCCUPANCY,
} from '../config.js';
import { MeshRegistry, MeshBuilder, ANIM_MODE } from '../world/mesh-handle.js';
import { registerAllProps } from '../props/index.js';
import { registerAllEntities, REGISTERED_ENTITIES } from '../entities/index.js';
import { registerAllStructures } from '../structures/index.js';
import { REGISTERED_BIOMES } from '../biomes/index.js';
import { REGISTERED_EFFECTS, computeEffectWorldStats } from '../effects/index.js';
import { ecologyResolver } from '../ecology/index.js';

const ANIM_MODE_NAMES = Object.fromEntries(
  Object.entries(ANIM_MODE).map(([name, val]) => [val, name])
);

const ANIM_MODE_LABELS = {
  [ANIM_MODE.STATIC]:          'Static',
  [ANIM_MODE.WIND_SWAY]:       'Wind Sway',
  [ANIM_MODE.CEILING_SWAY]:    'Ceiling Sway',
  [ANIM_MODE.HOVER_PULSE]:     'Hover Pulse (Ambient)',
  [ANIM_MODE.ORBIT_FLAP]:      'Orbit Flap (Ambient)',
  [ANIM_MODE.SPORE_DRIFT]:     'Spore Drift',
  [ANIM_MODE.STATEFUL_WING]:   'Wing Flap (Stateful)',
  [ANIM_MODE.STATEFUL_FLOAT]:  'Pulse Float (Stateful)',
  [ANIM_MODE.SWIM_ORBIT]:      'Swim Orbit (Ambient)',
  [ANIM_MODE.STATEFUL_SWIM]:   'Swim Undulate (Stateful)',
  [ANIM_MODE.SURFACE_PULSE]:   'Organic Pulse',
  [ANIM_MODE.WIND_STREAK]:     'Wind Streak',
  [ANIM_MODE.GRAV_FLOAT]:      'Anti-Grav Float',
  [ANIM_MODE.EMBER_FALL]:      'Helical Ember Fall',
  [ANIM_MODE.ASTRAL_DRIFT]:    'Orbital Halo Drift (Stateful)',
  [ANIM_MODE.VOLTAIC_ARC]:     'Voltaic Crackle',
};

const CATEGORY_LABELS = {
  prop:      'Prop / Flora',
  entity:    'Creature / Entity',
  structure: 'Structure / Landmark',
  effect:    'Regional Effect',
};

const PLACEMENT_LABELS = {
  ground:    'Ground Surface',
  ceiling:   'Cave / Arch Ceiling',
  submerged: 'Submerged Reef',
  shore:     'Coastal Shore',
  air:       'Airborne',
  water:     'Underwater',
};

const SURFACE_MODE_LABELS = {
  0: 'Terrain Unchanged',
  1: 'Wind-Blown Matte Dust Coat',
  2: 'Glossy Animated Oozing Ichor & Veins',
  3: 'Ionized Glowing Crevice Seams',
  4: 'Pale Matte Volcanic Ash & Ember Cracks',
};

// Known structure cell spawn chance from src/structures/index.js (hashToFloat01(hExist) <= 0.17)
const STRUCTURE_CELL_SPAWN_CHANCE = 0.17;
const STRUCTURE_SCALE_MIN = 0.85;
const STRUCTURE_SCALE_MAX = 1.50;

export function formatObjectName(id) {
  return String(id)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function rgb01ToHex(rgb) {
  if (!Array.isArray(rgb) || rgb.length < 3) return '#66d9ef';
  const toByte = (v) => Math.max(0, Math.min(255, Math.round(Math.pow(Math.max(0, v), 1 / 2.2) * 255)));
  const r = toByte(rgb[0]).toString(16).padStart(2, '0');
  const g = toByte(rgb[1]).toString(16).padStart(2, '0');
  const b = toByte(rgb[2]).toString(16).padStart(2, '0');
  return `#${r}${g}${b}`;
}

export function rgb01ToLinearCss(rgb) {
  if (!Array.isArray(rgb) || rgb.length < 3) return 'rgb(102, 217, 239)';
  const toByte = (v) => Math.max(0, Math.min(255, Math.round(Math.pow(Math.max(0, Math.min(1, v)), 1 / 2.2) * 255)));
  return `rgb(${toByte(rgb[0])}, ${toByte(rgb[1])}, ${toByte(rgb[2])})`;
}

// Sculpted viewer-only 3D diorama meshes representing each biome-independent regional effect
function buildEffectDioramaMesh(effectId) {
  const m = new MeshBuilder();

  if (effectId === 'dust-maelstrom') {
    // Swirling tiered sandstorm vortex rising from a wind-carved dune base
    m.addLathe([
      { y: 0.00, r: 2.30, glow: 0.04, anim: 0.00 },
      { y: 0.35, r: 1.95, glow: 0.08, anim: 0.05 },
      { y: 0.72, r: 1.15, glow: 0.16, anim: 0.15 },
      { y: 1.35, r: 0.58, ox:  0.14, oz:  0.08, glow: 0.36, anim: 0.38 },
      { y: 2.10, r: 0.96, ox: -0.18, oz:  0.12, glow: 0.62, anim: 0.68 },
      { y: 2.95, r: 1.62, ox:  0.16, oz: -0.14, glow: 0.86, anim: 0.92 },
      { y: 3.55, r: 2.15, ox: -0.06, oz:  0.06, glow: 1.00, anim: 1.00 },
      { y: 3.72, r: 1.40, glow: 0.72, anim: 1.00 },
    ], 14);
    // Orbiting wind-streak ribbons around the storm funnel
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const y = 1.1 + i * 0.62;
      const r = 1.25 + i * 0.28;
      const ca = Math.cos(a), sa = Math.sin(a);
      m.addPrism(ca * r, y, sa * r, 0.10, 0.55, 0.10, 4, -sa * 0.85, ca * 0.85, 0.95, 0.45, 0.9);
    }
    return { animMode: ANIM_MODE.WIND_SWAY, data: m.build() };
  }

  if (effectId === 'ichor-bloom') {
    // Organic oozing terrain dome smothered in pulsing bulbous alien slime blisters
    m.addLathe([
      { y: 0.00, r: 2.35, glow: 0.10, anim: 0.00 },
      { y: 0.32, r: 2.10, glow: 0.28, anim: 0.12 },
      { y: 0.72, r: 1.48, glow: 0.52, anim: 0.25 },
      { y: 1.02, r: 0.72, glow: 0.80, anim: 0.35 },
      { y: 1.15, r: 0.08, glow: 0.95, anim: 0.40 },
    ], 14);
    const pods = [
      { ox:  0.00, oz:  0.00, oy: 0.90, h: 1.18, r: 0.72 },
      { ox:  0.96, oz:  0.46, oy: 0.48, h: 0.86, r: 0.52 },
      { ox: -0.92, oz:  0.54, oy: 0.46, h: 0.78, r: 0.48 },
      { ox: -0.32, oz: -1.04, oy: 0.42, h: 0.92, r: 0.54 },
      { ox:  0.74, oz: -0.82, oy: 0.36, h: 0.64, r: 0.38 },
    ];
    for (const p of pods) {
      m.addLathe([
        { y: p.oy,             r: p.r * 0.85, ox: p.ox, oz: p.oz, glow: 0.16, anim: 0.15 },
        { y: p.oy + p.h * 0.55, r: p.r * 1.06, ox: p.ox, oz: p.oz, glow: 0.68, anim: 0.80 },
        { y: p.oy + p.h * 0.90, r: p.r * 0.62, ox: p.ox, oz: p.oz, glow: 1.00, anim: 1.00 },
        { y: p.oy + p.h,       r: 0.05,       ox: p.ox, oz: p.oz, glow: 1.00, anim: 1.00 },
      ], 9);
    }
    return { animMode: ANIM_MODE.SURFACE_PULSE, data: m.build() };
  }

  if (effectId === 'astral-migration') {
    // Sweeping crystalline procession lane beneath a hovering Astral Spindle with counter-rotating halos
    const segs = 14;
    let prevL = -1, prevR = -1;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const z = (t - 0.5) * 6.4;
      const y = 0.55 + Math.sin(t * Math.PI) * 0.45;
      const x = Math.sin(t * Math.PI * 1.5) * 0.55;
      const w = 0.24 + Math.sin(t * Math.PI) * 0.80;
      const glow = 0.32 + Math.sin(t * Math.PI) * 0.68;
      const iL = m.addVertex(x - w, y, z, 0, 1, 0, glow, 0.08);
      const iR = m.addVertex(x + w, y, z, 0, 1, 0, glow, 0.08);
      if (i > 0) m.addQuad(prevL, iL, iR, prevR);
      prevL = iL;
      prevR = iR;
    }

    // Centered hero Astral Spindle (on Y axis so detached halos counter-rotate cleanly around it)
    const cy = 2.45;
    m.addLathe([
      { y: cy - 1.35, r: 0.03, glow: 0.96, anim: 0.08 },
      { y: cy - 0.45, r: 0.38, glow: 0.32, anim: 0.08 },
      { y: cy,        r: 0.52, glow: 1.00, anim: 0.08 },
      { y: cy + 0.45, r: 0.38, glow: 0.32, anim: 0.08 },
      { y: cy + 1.40, r: 0.03, glow: 0.98, anim: 0.08 },
    ], 6);

    // Two tilted counter-rotating faceted orbital halos around the hero spindle
    const addMiniRing = (majR, minR, rSegs, tiltX, tiltZ, aw) => {
      const cx = Math.cos(tiltX), sx = Math.sin(tiltX);
      const cz = Math.cos(tiltZ), sz = Math.sin(tiltZ);
      const cross = [[1, 0], [0, 1.2], [-1, 0], [0, -1.2]];
      const starts = [];
      for (let i = 0; i < rSegs; i++) {
        const a = (i / rSegs) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        const start = m.verts.length / 8;
        starts.push(start);
        const isNode = i % 3 === 0;
        const boost = isNode ? 1.6 : 1.0;
        for (let c = 0; c < 4; c++) {
          const rr = majR + cross[c][0] * minR * boost;
          const ly = cross[c][1] * minR * boost;
          const lx = ca * rr, lz = sa * rr;
          const y1 = ly * cx - lz * sx;
          const z1 = ly * sx + lz * cx;
          const x2 = lx * cz - y1 * sz;
          const y2 = lx * sz + y1 * cz;
          m.addVertex(x2, cy + y2, z1, ca * cross[c][0], cross[c][1], sa * cross[c][0], isNode ? 1.0 : 0.65, aw);
        }
      }
      for (let i = 0; i < rSegs; i++) {
        const a0 = starts[i], b0 = starts[(i + 1) % rSegs];
        for (let c = 0; c < 4; c++) {
          const cn = (c + 1) % 4;
          m.addQuad(a0 + c, b0 + c, b0 + cn, a0 + cn);
        }
      }
    };
    addMiniRing(1.12, 0.08, 16,  0.42, -0.18, 0.45);
    addMiniRing(1.75, 0.09, 20, -0.28,  0.34, 0.75);

    // Flanking miniature procession escort monoliths (breathing prism diamonds)
    const escorts = [
      { ox: -1.85, oy: 1.75, oz: -1.35, rx: 0.26, ry: 0.72 },
      { ox:  1.75, oy: 2.05, oz: -1.55, rx: 0.22, ry: 0.62 },
      { ox:  0.00, oy: cy + 1.82, oz: 0.00, rx: 0.18, ry: 0.30 },
    ];
    for (const e of escorts) {
      m.addLathe([
        { y: e.oy - e.ry, r: 0.02, ox: e.ox, oz: e.oz, glow: 0.98, anim: 0.94 },
        { y: e.oy,        r: e.rx, ox: e.ox, oz: e.oz, glow: 0.72, anim: 0.94 },
        { y: e.oy + e.ry, r: 0.02, ox: e.ox, oz: e.oz, glow: 1.00, anim: 0.94 },
      ], 5);
    }
    return { animMode: ANIM_MODE.ASTRAL_DRIFT, data: m.build() };
  }

  if (effectId === 'grav-shear') {
    // Cracked cyan-veined terrain plinth lifting native alien flora & crystal formations into mid-air
    m.addLathe([
      { y: 0.00, r: 2.05, glow: 0.06, anim: 0.0 },
      { y: 0.34, r: 1.72, glow: 0.24, anim: 0.0 },
      { y: 0.56, r: 1.18, glow: 0.92, anim: 0.0 },
      { y: 0.44, r: 0.24, glow: 1.00, anim: 0.0 },
    ], 8);

    // Floating native bioluminescent mushroom (center-left)
    m.addLathe([
      { y: 1.38, r: 0.04, ox: -0.52, oz:  0.18, glow: 0.32, anim: 1.0 },
      { y: 1.52, r: 0.16, ox: -0.52, oz:  0.18, glow: 0.12, anim: 1.0 },
      { y: 2.10, r: 0.11, ox: -0.46, oz:  0.20, glow: 0.24, anim: 1.0 },
      { y: 2.28, r: 0.70, ox: -0.46, oz:  0.20, glow: 1.00, anim: 1.0 },
      { y: 2.48, r: 0.54, ox: -0.46, oz:  0.20, glow: 0.52, anim: 1.0 },
      { y: 2.70, r: 0.04, ox: -0.46, oz:  0.20, glow: 0.22, anim: 1.0 },
    ], 9);

    // Floating faceted native crystal cluster (right)
    const crystals = [
      { ox: 0.78, oy: 1.68, oz:  0.12, r: 0.24, h: 1.48, tx:  0.18, tz:  0.10, segs: 6 },
      { ox: 1.04, oy: 1.76, oz:  0.28, r: 0.16, h: 1.02, tx:  0.34, tz:  0.22, segs: 5 },
      { ox: 0.56, oy: 1.74, oz: -0.08, r: 0.15, h: 0.96, tx: -0.22, tz: -0.24, segs: 5 },
    ];
    for (const c of crystals) {
      m.addLathe([
        { y: c.oy - 0.10,      r: 0.03,      ox: c.ox,                oz: c.oz,                glow: 0.45, anim: 1.0 },
        { y: c.oy,             r: c.r,       ox: c.ox,                oz: c.oz,                glow: 0.30, anim: 1.0 },
        { y: c.oy + c.h * 0.78,r: c.r * 0.82,ox: c.ox + c.tx * 0.78,  oz: c.oz + c.tz * 0.78,  glow: 0.88, anim: 1.0 },
        { y: c.oy + c.h,       r: 0.02,      ox: c.ox + c.tx,         oz: c.oz + c.tz,         glow: 1.00, anim: 1.0 },
      ], c.segs);
    }

    // Floating stepped hopper-spire & glowing frond bud (back)
    m.addLathe([
      { y: 1.98, r: 0.04, ox: -0.05, oz: -0.88, glow: 0.50, anim: 1.0 },
      { y: 2.18, r: 0.48, ox: -0.05, oz: -0.88, glow: 0.18, anim: 1.0 },
      { y: 2.52, r: 0.46, ox: -0.05, oz: -0.88, glow: 0.76, anim: 1.0 },
      { y: 2.56, r: 0.30, ox: -0.05, oz: -0.88, glow: 0.36, anim: 1.0 },
      { y: 2.86, r: 0.28, ox: -0.05, oz: -0.88, glow: 0.96, anim: 1.0 },
      { y: 2.72, r: 0.10, ox: -0.05, oz: -0.88, glow: 1.00, anim: 1.0 },
    ], 4);

    // Drifting luminous gravitational motes
    const motes = [
      [ 0.18, 1.18,  0.66],
      [-1.08, 2.58, -0.28],
      [ 0.95, 3.05, -0.45],
      [-0.22, 3.22,  0.42],
    ];
    for (const [mx, my, mz] of motes) {
      m.addLathe([
        { y: my - 0.11, r: 0.02, ox: mx, oz: mz, glow: 1.0, anim: 1.0 },
        { y: my,        r: 0.09, ox: mx, oz: mz, glow: 1.0, anim: 1.0 },
        { y: my + 0.11, r: 0.02, ox: mx, oz: mz, glow: 1.0, anim: 1.0 },
      ], 5);
    }
    return { animMode: ANIM_MODE.GRAV_FLOAT, data: m.build() };
  }

  if (effectId === 'voltaic-squall') {
    // Charged cloud anvil hovering over a crackling lightning bolt & fulgurite spire
    const puffs = [
      { ox:  0.00, oy: 2.85, oz:  0.00, r: 1.35, h: 0.95 },
      { ox:  1.05, oy: 2.68, oz:  0.32, r: 0.92, h: 0.70 },
      { ox: -1.02, oy: 2.72, oz: -0.24, r: 0.96, h: 0.72 },
      { ox:  0.18, oy: 2.64, oz: -0.88, r: 0.84, h: 0.65 },
    ];
    for (const p of puffs) {
      m.addLathe([
        { y: p.oy - p.h * 0.35, r: p.r * 0.55, ox: p.ox, oz: p.oz, glow: 0.82, anim: 0.25 },
        { y: p.oy,              r: p.r,        ox: p.ox, oz: p.oz, glow: 0.28, anim: 0.35 },
        { y: p.oy + p.h * 0.52, r: p.r * 0.68, ox: p.ox, oz: p.oz, glow: 0.16, anim: 0.40 },
        { y: p.oy + p.h * 0.72, r: 0.08,       ox: p.ox, oz: p.oz, glow: 0.12, anim: 0.40 },
      ], 9);
    }
    // Jagged electric discharge column + ground fulgurite spire
    m.addPrism( 0.00, 0.00,  0.00, 0.26, 1.35, 0.26, 5,  0.22, -0.10, 1.0, 0.25, 0.0);
    m.addPrism( 0.22, 1.20, -0.10, 0.13, 0.85, 0.13, 4, -0.45,  0.18, 1.0, 1.00, 0.4);
    m.addPrism(-0.23, 1.95,  0.08, 0.11, 0.75, 0.11, 4,  0.28, -0.06, 1.0, 1.00, 0.5);
    return { animMode: ANIM_MODE.SURFACE_PULSE, data: m.build() };
  }

  // cinderfall-drift: Layered volcanic ash caldera with glowing ember core & drifting ember crystals
  m.addLathe([
    { y: 0.00, r: 2.35, glow: 0.02, anim: 0.0 },
    { y: 0.55, r: 1.72, glow: 0.06, anim: 0.0 },
    { y: 1.15, r: 1.08, glow: 0.22, anim: 0.0 },
    { y: 1.52, r: 0.76, glow: 0.92, anim: 0.0 },
    { y: 1.24, r: 0.34, glow: 1.00, anim: 0.0 },
  ], 10);
  const embers = [
    [ 0.55, 2.15,  0.38],
    [-0.78, 2.65,  0.42],
    [ 0.15, 3.10, -0.62],
    [-0.42, 1.92, -0.78],
    [ 1.02, 2.48, -0.25],
    [-0.95, 2.05, -0.18],
  ];
  for (const [ex, ey, ez] of embers) {
    m.addLathe([
      { y: ey - 0.18, r: 0.02, ox: ex, oz: ez, glow: 1.0, anim: 1.0 },
      { y: ey,        r: 0.15, ox: ex, oz: ez, glow: 1.0, anim: 1.0 },
      { y: ey + 0.18, r: 0.02, ox: ex, oz: ez, glow: 1.0, anim: 1.0 },
    ], 5);
  }
  return { animMode: ANIM_MODE.EMBER_FALL, data: m.build() };
}

// Exact analytical Rendezvous Hashing coverage probability for each biome
function computeBiomeWorldShares(biomes) {
  const shares = new Map();
  if (biomes.length === 0) return shares;
  if (biomes.length === 1) {
    shares.set(biomes[0].id, 1.0);
    return shares;
  }

  const steps = 240;
  let total = 0;
  for (let i = 0; i < biomes.length; i++) {
    const ri = Math.max(1e-6, biomes[i].rarity ?? 1.0);
    const h = ri / steps;
    let sum = 0;
    for (let s = 0; s <= steps; s++) {
      const t = s * h;
      let prod = 1.0;
      for (let j = 0; j < biomes.length; j++) {
        if (j === i) continue;
        const rj = Math.max(1e-6, biomes[j].rarity ?? 1.0);
        const p = t / rj;
        prod *= p < 1.0 ? p : 1.0;
      }
      const weight = (s === 0 || s === steps) ? 1 : (s % 2 === 1 ? 4 : 2);
      sum += weight * prod;
    }
    const prob = (sum * h / 3.0) / ri;
    shares.set(biomes[i].id, prob);
    total += prob;
  }
  if (total > 0) {
    for (const [k, v] of shares.entries()) {
      shares.set(k, v / total);
    }
  }
  return shares;
}

function analyzeGeometry(cpuData) {
  const verts = cpuData.vertices;
  const vertCount = verts.length / 8;
  const triCount = Math.floor(cpuData.indices.length / 3);

  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  let minGlow = Infinity, maxGlow = -Infinity;
  let minAnim = Infinity, maxAnim = -Infinity;

  let visMinX = Infinity, visMaxX = -Infinity;
  let visMinY = Infinity, visMaxY = -Infinity;
  let visMinZ = Infinity, visMaxZ = -Infinity;
  let visCount = 0;

  for (let i = 0; i < verts.length; i += 8) {
    const x = verts[i];
    const y = verts[i + 1];
    const z = verts[i + 2];
    const g = verts[i + 6];
    const a = verts[i + 7];

    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;

    if (g < minGlow) minGlow = g;
    if (g > maxGlow) maxGlow = g;
    if (a < minAnim) minAnim = a;
    if (a > maxAnim) maxAnim = a;

    if (y >= -1.5) {
      if (x < visMinX) visMinX = x;
      if (x > visMaxX) visMaxX = x;
      if (y < visMinY) visMinY = y;
      if (y > visMaxY) visMaxY = y;
      if (z < visMinZ) visMinZ = z;
      if (z > visMaxZ) visMaxZ = z;
      visCount++;
    }
  }

  if (vertCount === 0) {
    minX = maxX = minY = maxY = minZ = maxZ = 0;
    minGlow = maxGlow = minAnim = maxAnim = 0;
  }

  const fullBounds = {
    minX, maxX, minY, maxY, minZ, maxZ,
    width: maxX - minX,
    height: maxY - minY,
    depth: maxZ - minZ,
    center: [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5],
    radius: Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) * 0.5 || 0.5,
  };

  const hasDeepFoundation = minY < -4.0 && visCount > 0 && maxY > 0.5;
  const focusBounds = hasDeepFoundation
    ? {
        minX: visMinX,
        maxX: visMaxX,
        minY: Math.max(-2.0, visMinY),
        maxY: visMaxY,
        minZ: visMinZ,
        maxZ: visMaxZ,
        width: visMaxX - visMinX,
        height: visMaxY - Math.max(-2.0, visMinY),
        depth: visMaxZ - visMinZ,
        center: [
          (visMinX + visMaxX) * 0.5,
          (Math.max(-2.0, visMinY) + visMaxY) * 0.5,
          (visMinZ + visMaxZ) * 0.5,
        ],
        radius: Math.hypot(
          visMaxX - visMinX,
          visMaxY - Math.max(-2.0, visMinY),
          visMaxZ - visMinZ
        ) * 0.5 || 0.5,
      }
    : fullBounds;

  return {
    vertexCount: vertCount,
    triangleCount: triCount,
    boundsRadius: cpuData.boundsRadius,
    fullBounds,
    focusBounds,
    hasDeepFoundation,
    buriedDepth: minY < -0.5 ? Math.abs(minY) : 0,
    glowRange: [minGlow, maxGlow],
    animRange: [minAnim, maxAnim],
  };
}

function classifyRarity(category, worldCoverage, rules, hasOnlyEffects, uniqueBiomeCount = 0, uniqueEffectCount = 0) {
  if (category === 'effect') {
    if (worldCoverage >= 0.08) return { tier: 'Regional Anomaly', code: 'anomaly', score: worldCoverage };
    return { tier: 'Rare Anomaly', code: 'rare', score: worldCoverage };
  }

  if (rules.length === 0) {
    return { tier: 'Unplaced', code: 'unplaced', score: 0 };
  }

  if (hasOnlyEffects) {
    return {
      tier: worldCoverage >= 0.06 ? 'Regional Anomaly' : 'Rare Anomaly',
      code: 'anomaly',
      score: worldCoverage,
    };
  }

  if (category === 'structure') {
    const weightedRate = rules.reduce((acc, r) => {
      return acc + r.sourceWorldShare * STRUCTURE_CELL_SPAWN_CHANCE * (r.biomeUniformShare ?? 0.5);
    }, 0);
    if (weightedRate >= 0.025) return { tier: 'Rare Landmark', code: 'rare', score: weightedRate };
    return { tier: 'Very Rare Landmark', code: 'very-rare', score: weightedRate };
  }

  const maxDensity = rules.reduce((m, r) => Math.max(m, r.density ?? 0), 0);
  const effectiveScore = rules.reduce((acc, r) => {
    if (r.kind === 'prop') return acc + r.sourceWorldShare * (r.density ?? 0);
    if (r.kind === 'ambient') return acc + r.sourceWorldShare * (r.density ?? 0) * 1.4;
    if (r.kind === 'stateful') return acc + r.sourceWorldShare * (r.biomeWeightShare ?? 0.3) * 0.18;
    return acc;
  }, 0);

  if (uniqueBiomeCount === 1 && uniqueEffectCount === 0) {
    return { tier: maxDensity >= 0.25 ? 'Biome-Exclusive' : 'Rare Exclusive', code: 'exclusive', score: effectiveScore };
  }
  if (effectiveScore >= 0.085 || worldCoverage >= 0.28) return { tier: 'Common', code: 'common', score: effectiveScore };
  if (effectiveScore >= 0.032 || worldCoverage >= 0.14) return { tier: 'Uncommon', code: 'uncommon', score: effectiveScore };
  return { tier: 'Rare', code: 'rare', score: effectiveScore };
}

export function buildObjectCatalog() {
  const meshRegistry = new MeshRegistry();
  const categoryById = new Map();

  const trackCategory = (category, registerFn) => {
    const startIdx = meshRegistry.list.length;
    registerFn(meshRegistry);
    for (let i = startIdx; i < meshRegistry.list.length; i++) {
      categoryById.set(meshRegistry.list[i].id, category);
    }
  };

  trackCategory('prop', registerAllProps);
  trackCategory('entity', registerAllEntities);
  trackCategory('structure', registerAllStructures);

  const entityPluginMap = new Map(REGISTERED_ENTITIES.map((e) => [e.id, e]));
  const biomeWorldShares = computeBiomeWorldShares(REGISTERED_BIOMES);
  const effectStatsMap = computeEffectWorldStats(REGISTERED_EFFECTS);

  // Collect all spawn rules across every registered biome AND regional effect
  const rulesByObjectId = new Map();
  const pushRule = (id, rule) => {
    if (!rulesByObjectId.has(id)) rulesByObjectId.set(id, []);
    rulesByObjectId.get(id).push(rule);
  };

  for (const biome of REGISTERED_BIOMES) {
    const biomeWorldShare = biomeWorldShares.get(biome.id) ?? (1 / Math.max(1, REGISTERED_BIOMES.length));
    const biomeMeta = {
      id: biome.id,
      name: biome.name,
      accentColor: biome.accentColor,
      rarity: biome.rarity,
      worldShare: biomeWorldShare,
      atmosphere: biome.atmosphere,
    };

    const niches = ecologyResolver.getCompatibleNiches(biome);

    const propNiches = [niches.ground, niches.ceil, niches.sub];
    for (const niche of propNiches) {
      const count = niche.rules.length;
      if (count === 0) continue;
      const quota = Math.max(1, Math.min(count, niche.quota || count));
      const assignProb = quota / count;
      for (const p of niche.rules) {
        pushRule(p.id, {
          sourceType: 'biome',
          kind: 'prop',
          kindLabel: PLACEMENT_LABELS[p.placement] || p.placement || 'Ground Surface',
          biome: biomeMeta,
          source: biomeMeta,
          sourceWorldShare: biomeWorldShare * assignProb,
          biomeWorldShare: biomeWorldShare * assignProb,
          placement: p.placement || 'ground',
          density: p.density ?? 0.2,
          effectiveChancePerVert: (((p.density ?? 0.2) * 0.12) / quota) * assignProb,
          scaleMin: p.scaleMin ?? 0.8,
          scaleMax: p.scaleMax ?? 2.0,
          colorA: p.colorA ?? [0.4, 0.85, 0.8],
          colorB: p.colorB ?? [0.6, 0.9, 1.0],
          glow: p.glow ?? 1.0,
        });
      }
    }

    const ambNiches = [
      { niche: niches.air,   baseScale: 0.055, defaultHabitat: 'air' },
      { niche: niches.water, baseScale: 0.068, defaultHabitat: 'water' },
      { niche: niches.mote,  baseScale: 0.055, defaultHabitat: 'air' },
    ];
    for (const { niche, baseScale, defaultHabitat } of ambNiches) {
      const count = niche.rules.length;
      if (count === 0) continue;
      const quota = Math.max(1, Math.min(count, niche.quota || count));
      const assignProb = quota / count;
      for (const a of niche.rules) {
        const ent = entityPluginMap.get(a.id);
        const habitat = a.habitat === 'water' || ent?.habitat === 'water' ? 'water' : defaultHabitat;
        pushRule(a.id, {
          sourceType: 'biome',
          kind: 'ambient',
          kindLabel: habitat === 'water' ? 'Ambient Underwater' : 'Ambient Airborne',
          biome: biomeMeta,
          source: biomeMeta,
          sourceWorldShare: biomeWorldShare * assignProb,
          biomeWorldShare: biomeWorldShare * assignProb,
          habitat,
          density: a.density ?? 0.05,
          effectiveChancePerVert: (((a.density ?? 0.05) * baseScale) / quota) * assignProb,
          scaleMin: a.scaleMin ?? 0.5,
          scaleMax: a.scaleMax ?? 1.5,
          speed: a.speed ?? 0.8,
          orbitRadius: a.orbitRadius ?? 8.0,
          colorA: a.colorA ?? [0.3, 0.9, 0.9],
          colorB: a.colorB ?? [0.8, 0.4, 1.0],
          glow: a.glow ?? 1.5,
        });
      }
    }

    const statefulList = [...niches.air.rules, ...niches.water.rules].filter((c) => {
      const ent = entityPluginMap.get(c.id);
      return (c.weight ?? 0) > 0 && ent && typeof ent.updateStateful === 'function';
    });
    const totalStatefulWeight = statefulList.reduce((s, x) => s + (x.weight ?? 1.0), 0) || 1.0;
    for (const s of statefulList) {
      const ent = entityPluginMap.get(s.id);
      const habitat = ent?.habitat ?? 'air';
      const weight = s.weight ?? 1.0;
      const nicheRef = habitat === 'water' ? niches.water : niches.air;
      const assignProb = nicheRef.rules.length > 0 ? Math.min(1, (nicheRef.quota || 1) / nicheRef.rules.length) : 1;
      pushRule(s.id, {
        sourceType: 'biome',
        kind: 'stateful',
        kindLabel: habitat === 'water' ? 'Stateful AI Swimmer' : 'Stateful AI Flier',
        biome: biomeMeta,
        source: biomeMeta,
        sourceWorldShare: biomeWorldShare * assignProb,
        biomeWorldShare: biomeWorldShare * assignProb,
        habitat,
        weight,
        biomeWeightShare: (weight / totalStatefulWeight) * assignProb,
        colorA: s.colorA ?? [0.3, 0.9, 0.9],
        colorB: s.colorB ?? [0.8, 0.4, 1.0],
        glow: s.glow ?? 1.8,
      });
    }

    const structList = niches.structure.rules;
    const structCount = structList.length;
    const structQuota = Math.max(1, Math.min(structCount, niches.structure.quota || structCount));
    const structAssignProb = structCount > 0 ? structQuota / structCount : 0;
    const totalStructWeight = structList.reduce((s, x) => s + (x.weight ?? 1.0), 0) || 1.0;
    for (const st of structList) {
      const weight = st.weight ?? 1.0;
      pushRule(st.id, {
        sourceType: 'biome',
        kind: 'structure',
        kindLabel: 'POI Landmark',
        biome: biomeMeta,
        source: biomeMeta,
        sourceWorldShare: biomeWorldShare * structAssignProb,
        biomeWorldShare: biomeWorldShare * structAssignProb,
        placement: 'ground',
        weight,
        biomeWeightShare: (weight / totalStructWeight) * structAssignProb,
        biomeUniformShare: (1.0 / Math.max(1, structQuota)) * structAssignProb,
        cellSizeMeters: STRUCTURE_CELL_SIZE,
        cellSpawnChance: STRUCTURE_CELL_SPAWN_CHANCE,
        scaleMin: STRUCTURE_SCALE_MIN,
        scaleMax: STRUCTURE_SCALE_MAX,
        colorA: st.colorA ?? [0.15, 0.2, 0.28],
        colorB: st.colorB ?? [0.3, 0.95, 0.9],
        glow: st.glow ?? 2.0,
      });
    }
  }

  // Collect biome-independent Regional Effect spawn rules
  for (const eff of REGISTERED_EFFECTS) {
    const stats = effectStatsMap.get(eff.id);
    const worldShare = stats ? stats.worldShare : 0.05;
    const effMeta = {
      id: eff.id,
      name: eff.name,
      shortKind: eff.shortKind,
      accentColor: eff.accentColor,
      rarity: eff.rarity,
      worldShare,
    };

    for (const p of (eff.props || [])) {
      pushRule(p.id, {
        sourceType: 'effect',
        kind: 'prop',
        kindLabel: `Effect · ${PLACEMENT_LABELS[p.placement] || p.placement || 'Ground'}`,
        effect: effMeta,
        source: effMeta,
        sourceWorldShare: worldShare,
        placement: p.placement || 'ground',
        density: p.density ?? 0.2,
        scaleMin: p.scaleMin ?? 0.8,
        scaleMax: p.scaleMax ?? 2.0,
        colorA: p.colorA ?? [0.4, 0.85, 0.8],
        colorB: p.colorB ?? [0.6, 0.9, 1.0],
        glow: p.glow ?? 1.2,
      });
    }

    for (const a of (eff.ambientEntities || [])) {
      const ent = entityPluginMap.get(a.id);
      const habitat = a.habitat ?? ent?.habitat ?? 'air';
      pushRule(a.id, {
        sourceType: 'effect',
        kind: 'ambient',
        kindLabel: 'Effect · Ambient Airborne',
        effect: effMeta,
        source: effMeta,
        sourceWorldShare: worldShare,
        habitat,
        density: a.density ?? 0.1,
        scaleMin: a.scaleMin ?? 0.5,
        scaleMax: a.scaleMax ?? 1.5,
        speed: a.speed ?? 0.8,
        orbitRadius: a.orbitRadius ?? 8.0,
        colorA: a.colorA ?? [0.4, 0.85, 0.9],
        colorB: a.colorB ?? [0.8, 0.5, 1.0],
        glow: a.glow ?? 1.5,
      });
    }

    for (const s of (eff.statefulEntities || [])) {
      const ent = entityPluginMap.get(s.id);
      const habitat = ent?.habitat ?? 'air';
      pushRule(s.id, {
        sourceType: 'effect',
        kind: 'stateful',
        kindLabel: 'Effect · Stateful AI',
        effect: effMeta,
        source: effMeta,
        sourceWorldShare: worldShare,
        habitat,
        weight: s.weight ?? 1.0,
        biomeWeightShare: 1.0,
        colorA: s.colorA ?? [0.3, 0.9, 0.9],
        colorB: s.colorB ?? [0.8, 0.4, 1.0],
        glow: s.glow ?? 2.0,
      });
    }

    for (const d of (eff.dynamicPhenomena || [])) {
      const ent = entityPluginMap.get(d.id);
      const habitat = d.habitat ?? ent?.habitat ?? 'air';
      pushRule(d.id, {
        sourceType: 'effect',
        kind: 'dynamic',
        kindLabel: 'Effect · Dynamic Discharge',
        effect: effMeta,
        source: effMeta,
        sourceWorldShare: worldShare,
        habitat,
        scaleMin: d.scaleMin ?? 0.5,
        scaleMax: d.scaleMax ?? 10.0,
        colorA: d.colorA ?? [0.76, 0.84, 1.0],
        colorB: d.colorB ?? [0.54, 0.96, 1.0],
        glow: d.glow ?? 4.5,
      });
    }
  }

  // Build standard mesh catalog items (props, creatures, structures)
  const meshItems = meshRegistry.list.map((handle) => {
    const category = categoryById.get(handle.id) || 'prop';
    const entPlugin = entityPluginMap.get(handle.id) || null;
    const rules = rulesByObjectId.get(handle.id) || [];
    const geometry = analyzeGeometry(handle.cpuData);

    const uniqueBiomesMap = new Map();
    const biomeEffShareMap = new Map();
    const uniqueEffectsMap = new Map();
    for (const r of rules) {
      if (r.sourceType === 'biome' && r.biome) {
        if (!uniqueBiomesMap.has(r.biome.id)) uniqueBiomesMap.set(r.biome.id, r.biome);
        const prev = biomeEffShareMap.get(r.biome.id) || 0;
        const share = r.sourceWorldShare ?? r.biome.worldShare;
        if (share > prev) biomeEffShareMap.set(r.biome.id, share);
      } else if (r.sourceType === 'effect' && r.effect && !uniqueEffectsMap.has(r.effect.id)) {
        uniqueEffectsMap.set(r.effect.id, r.effect);
      }
    }
    const biomes = Array.from(uniqueBiomesMap.values());
    const effects = Array.from(uniqueEffectsMap.values());
    const biomeCov = Array.from(biomeEffShareMap.values()).reduce((sum, s) => sum + s, 0);
    const effectCov = effects.reduce((acc, e) => 1.0 - (1.0 - acc) * (1.0 - e.worldShare), 0.0);
    // Combine independent biome and regional-effect coverage cleanly
    const worldCoverage = 1.0 - (1.0 - Math.min(1.0, biomeCov)) * (1.0 - effectCov);
    const hasOnlyEffects = biomes.length === 0 && effects.length > 0;

    const placementsSet = new Set();
    for (const r of rules) {
      if (r.placement) placementsSet.add(PLACEMENT_LABELS[r.placement] || r.placement);
      if (r.habitat) placementsSet.add(PLACEMENT_LABELS[r.habitat] || r.habitat);
    }
    if (placementsSet.size === 0 && entPlugin?.habitat) {
      placementsSet.add(PLACEMENT_LABELS[entPlugin.habitat] || entPlugin.habitat);
    }

    const scalesMin = rules.map((r) => r.scaleMin).filter((v) => typeof v === 'number');
    const scalesMax = rules.map((r) => r.scaleMax).filter((v) => typeof v === 'number');
    const glows = rules.map((r) => r.glow).filter((v) => typeof v === 'number');

    const scaleRange = scalesMin.length > 0
      ? [Math.min(...scalesMin), Math.max(...scalesMax)]
      : null;
    const glowRange = glows.length > 0
      ? [Math.min(...glows), Math.max(...glows)]
      : [1.5, 1.5];

    const primaryRule = rules[0] || null;
    const defaultColorA = primaryRule
      ? (category === 'structure' ? primaryRule.colorB : primaryRule.colorA)
      : [0.22, 0.86, 0.82];
    const defaultColorB = primaryRule
      ? primaryRule.colorB
      : [0.55, 0.92, 1.00];
    const defaultGlow = primaryRule ? primaryRule.glow : 1.5;

    const swatchRgb = category === 'structure'
      ? defaultColorB
      : [
          defaultColorA[0] * 0.45 + defaultColorB[0] * 0.55,
          defaultColorA[1] * 0.45 + defaultColorB[1] * 0.55,
          defaultColorA[2] * 0.45 + defaultColorB[2] * 0.55,
        ];

    const rarity = classifyRarity(category, worldCoverage, rules, hasOnlyEffects, biomes.length, effects.length);
    const previewAnimMode = entPlugin?.statefulAnimMode ?? handle.animMode;

    return {
      id: handle.id,
      meshId: handle.meshId,
      name: formatObjectName(handle.id),
      category,
      categoryLabel: CATEGORY_LABELS[category],
      handle,
      geometry,
      animMode: handle.animMode,
      animModeName: ANIM_MODE_NAMES[handle.animMode] || `MODE_${handle.animMode}`,
      animModeLabel: ANIM_MODE_LABELS[handle.animMode] || `Mode ${handle.animMode}`,
      statefulAnimMode: entPlugin?.statefulAnimMode ?? null,
      statefulAnimModeLabel: entPlugin ? (ANIM_MODE_LABELS[entPlugin.statefulAnimMode] || null) : null,
      previewAnimMode,
      hasStatefulAI: Boolean(entPlugin?.updateStateful),
      habitat: entPlugin?.habitat || (rules[0]?.habitat ?? rules[0]?.placement ?? null),
      placements: Array.from(placementsSet),
      biomes,
      effects,
      hasOnlyEffects,
      totalBiomes: REGISTERED_BIOMES.length,
      worldCoverage,
      rarity,
      rules,
      scaleRange,
      glowRange,
      defaultColorA,
      defaultColorB,
      defaultGlow,
      swatchHex: rgb01ToHex(swatchRgb),
      isCeilingMounted: handle.animMode === ANIM_MODE.CEILING_SWAY || (rules.every((r) => r.placement === 'ceiling') && rules.length > 0),
    };
  });

  // Register viewer-only sculpted 3D preview dioramas for each of the 6 biome-independent Regional Effects
  const effectItems = REGISTERED_EFFECTS.map((eff) => {
    const diorama = buildEffectDioramaMesh(eff.id);
    const previewMeshId = `effect:${eff.id}`;
    const handle = meshRegistry.register(previewMeshId, diorama.animMode, () => diorama.data);
    const geometry = analyzeGeometry(handle.cpuData);
    const stats = effectStatsMap.get(eff.id);
    const worldCoverage = stats ? stats.worldShare : 0.05;
    const rarity = eff.dynamic
      ? { tier: 'Moving Front', code: 'anomaly', score: worldCoverage }
      : { tier: 'Fixed Anomaly', code: 'anomaly', score: worldCoverage };

    // Collect every object ID spawned by this regional effect
    const spawned = [];
    for (const p of (eff.props || [])) {
      spawned.push({
        id: p.id,
        name: formatObjectName(p.id),
        role: PLACEMENT_LABELS[p.placement] || p.placement || 'Ground Prop',
        colorA: p.colorA,
        colorB: p.colorB,
        glow: p.glow ?? 1.5,
      });
    }
    for (const a of (eff.ambientEntities || [])) {
      spawned.push({
        id: a.id,
        name: formatObjectName(a.id),
        role: eff.dynamic ? 'Dynamic Front Ambient' : 'Ambient Phenomenon',
        colorA: a.colorA,
        colorB: a.colorB,
        glow: a.glow ?? 1.8,
      });
    }
    for (const s of (eff.statefulEntities || [])) {
      spawned.push({
        id: s.id,
        name: formatObjectName(s.id),
        role: 'Stateful AI Creature',
        colorA: s.colorA,
        colorB: s.colorB,
        glow: s.glow ?? 2.0,
      });
    }
    for (const d of (eff.dynamicPhenomena || [])) {
      spawned.push({
        id: d.id,
        name: formatObjectName(d.id),
        role: 'Dynamic Discharge',
        colorA: d.colorA,
        colorB: d.colorB,
        glow: d.glow ?? 4.5,
      });
    }

    const colorA = eff.surface.mode > 0 ? eff.surface.colorA : eff.atmosphere.fogColor;
    const colorB = eff.surface.emissiveStrength > 0.05 ? eff.surface.emissiveColor : eff.atmosphere.skyHorizon;

    return {
      id: eff.id,
      meshId: handle.meshId,
      name: eff.name,
      category: 'effect',
      categoryLabel: `${eff.dynamic ? 'Moving Front' : 'Fixed Anomaly'} · ${eff.shortKind}`,
      handle,
      geometry,
      animMode: handle.animMode,
      animModeName: ANIM_MODE_NAMES[handle.animMode] || `MODE_${handle.animMode}`,
      animModeLabel: ANIM_MODE_LABELS[handle.animMode] || `Mode ${handle.animMode}`,
      statefulAnimMode: null,
      statefulAnimModeLabel: null,
      previewAnimMode: handle.animMode,
      hasStatefulAI: (eff.statefulEntities || []).length > 0,
      habitat: 'biome-independent',
      placements: ['Biome-Independent', eff.dynamic ? 'Drifting Front' : 'Fixed Anomaly', eff.shortKind],
      biomes: [],
      effects: [],
      hasOnlyEffects: true,
      totalBiomes: REGISTERED_BIOMES.length,
      worldCoverage,
      rarity,
      rules: [],
      scaleRange: [eff.spatial.scaleMin, eff.spatial.scaleMax],
      glowRange: [1.8, 1.8],
      defaultColorA: colorA,
      defaultColorB: colorB,
      defaultGlow: 1.85,
      swatchHex: eff.accentColor,
      isCeilingMounted: false,
      effectSpec: eff,
      effectStats: stats,
      surfaceModeLabel: SURFACE_MODE_LABELS[eff.surface.mode] || 'Custom',
      spawnedObjects: spawned,
      effectGridMeta: {
        cellMin: EFFECT_CELL_SIZE_MIN,
        cellMax: EFFECT_CELL_SIZE_MAX,
        occupancy: stats ? stats.layerOccupancy : EFFECT_CELL_OCCUPANCY,
        isDynamic: Boolean(eff.dynamic),
        driftSpeedMin: stats ? stats.driftSpeedMin : 0,
        driftSpeedMax: stats ? stats.driftSpeedMax : 0,
      },
    };
  });

  const items = [...meshItems, ...effectItems];

  return {
    meshRegistry,
    items,
    biomes: REGISTERED_BIOMES.map((b) => ({
      ...b,
      worldShare: biomeWorldShares.get(b.id) ?? 0,
    })),
    effects: REGISTERED_EFFECTS.map((e) => ({
      ...e,
      stats: effectStatsMap.get(e.id),
    })),
    counts: {
      all: items.length,
      prop: items.filter((i) => i.category === 'prop').length,
      entity: items.filter((i) => i.category === 'entity').length,
      structure: items.filter((i) => i.category === 'structure').length,
      effect: items.filter((i) => i.category === 'effect').length,
    },
  };
}
