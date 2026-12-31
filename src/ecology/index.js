// Encapsulated Biome Ecology Compatibility & Deterministic Assignment Engine.
// Decouples flora, geological formations, critters, and structures from fixed biomes.
// Supports two cleanly switchable deterministic assignment scopes:
//   - 'region' (Per-Region): Each Power-Voronoi biome pocket deterministically selects
//     its own subset of compatible species from the biome's compatibility pools.
//   - 'seed'   (Per-Seed):   Each biome type deterministically selects one consistent
//     subset of compatible species per world seed across the whole planet.

import { BIOME_CELL_SIZE_MIN, BIOME_CELL_SIZE_MAX } from '../config.js';
import { pcg32, hash2i, hashToFloat01, fbm2D } from '../seed.js';

export const ECOLOGY_MODES = {
  REGION: 'region',
  SEED: 'seed',
};

// Niche salts — mirrored verbatim in src/shaders/common.wgsl.js
export const NICHE_SALTS = {
  ground:    0x1B873593,
  ceil:      0x85EBCA6B,
  sub:       0xC2B2AE35,
  air:       0x27D4EB2F,
  water:     0x165667B1,
  mote:      0x9E3779B9,
  structure: 0x517CC1B7,
};

// Baseline ecological profiles for all flora & geological props (existing 13 + 14 new)
export const PROP_PROFILES = {
  // Existing flora & formations
  glowFungus:     { placement: 'ground',    density: 0.40, scaleMin: 0.75, scaleMax: 2.55, glow: 1.65, role: 'floraGlow' },
  alienFrond:     { placement: 'ground',    density: 0.52, scaleMin: 1.05, scaleMax: 3.30, glow: 0.40, role: 'flora' },
  crystalCluster: { placement: 'ground',    density: 0.42, scaleMin: 0.85, scaleMax: 3.20, glow: 1.65, role: 'mineral' },
  hangingTendril: { placement: 'ceiling',   density: 0.46, scaleMin: 1.30, scaleMax: 4.20, glow: 1.50, role: 'floraGlow' },
  sporeVent:      { placement: 'ground',    density: 0.24, scaleMin: 0.95, scaleMax: 2.50, glow: 1.60, role: 'vent' },
  giantKelp:      { placement: 'submerged', density: 0.48, scaleMin: 1.40, scaleMax: 3.40, glow: 1.45, role: 'aquatic' },
  coralFan:       { placement: 'submerged', density: 0.50, scaleMin: 0.95, scaleMax: 2.65, glow: 1.75, role: 'aquaticAccent' },
  abyssalVent:    { placement: 'submerged', density: 0.20, scaleMin: 1.10, scaleMax: 2.55, glow: 1.90, role: 'vent' },
  ichorBlister:   { placement: 'ground',    density: 0.22, scaleMin: 0.80, scaleMax: 2.10, glow: 1.55, role: 'floraGlow' },
  slimeDrip:      { placement: 'ceiling',   density: 0.36, scaleMin: 1.10, scaleMax: 3.20, glow: 1.45, role: 'floraGlow' },
  ashCairn:       { placement: 'ground',    density: 0.16, scaleMin: 0.85, scaleMax: 2.35, glow: 2.05, role: 'vent' },
  voltaicSpire:   { placement: 'ground',    density: 0.14, scaleMin: 1.05, scaleMax: 3.00, glow: 2.75, role: 'mineral' },

  // 14 new flora & geological species
  canopyUmbrella:  { placement: 'ground',    density: 0.28, scaleMin: 1.65, scaleMax: 4.20, glow: 1.15, role: 'flora' },
  spiralHornFlora: { placement: 'ground',    density: 0.34, scaleMin: 0.95, scaleMax: 2.75, glow: 1.25, role: 'floraGlow' },
  bladderTree:     { placement: 'ground',    density: 0.30, scaleMin: 1.15, scaleMax: 3.10, glow: 1.75, role: 'floraGlow' },
  featherReed:     { placement: 'ground',    density: 0.56, scaleMin: 1.10, scaleMax: 3.20, glow: 0.75, role: 'flora' },
  frostFern:       { placement: 'ground',    density: 0.44, scaleMin: 0.95, scaleMax: 2.85, glow: 1.45, role: 'mineral' },
  bismuthHopper:   { placement: 'ground',    density: 0.34, scaleMin: 1.00, scaleMax: 3.10, glow: 1.55, role: 'mineral' },
  sinterGeyser:    { placement: 'ground',    density: 0.26, scaleMin: 1.05, scaleMax: 2.80, glow: 1.85, role: 'vent' },
  crimsonCycad:    { placement: 'ground',    density: 0.40, scaleMin: 1.20, scaleMax: 3.30, glow: 0.65, role: 'flora' },
  saltPillar:      { placement: 'ground',    density: 0.26, scaleMin: 1.15, scaleMax: 3.60, glow: 1.15, role: 'mineral' },
  obsidianBlade:   { placement: 'ground',    density: 0.32, scaleMin: 1.10, scaleMax: 3.40, glow: 1.75, role: 'vent' },
  icicleCluster:   { placement: 'ceiling',   density: 0.44, scaleMin: 1.15, scaleMax: 3.40, glow: 1.50, role: 'mineral' },
  lanternVine:     { placement: 'ceiling',   density: 0.46, scaleMin: 1.35, scaleMax: 4.10, glow: 1.75, role: 'floraGlow' },
  seaAnemone:      { placement: 'submerged', density: 0.46, scaleMin: 0.95, scaleMax: 2.60, glow: 1.75, role: 'aquaticAccent' },
  tubeGarden:      { placement: 'submerged', density: 0.38, scaleMin: 1.10, scaleMax: 2.90, glow: 1.80, role: 'aquatic' },
};

// Baseline ecological profiles for all biome-compatible critters & atmospheric sprites
export const CRITTER_PROFILES = {
  // Existing creatures (including ashDrifter & arcWisp unlocked for compatible biomes!)
  jellyFloater:   { habitat: 'air',   density: 0.036, scaleMin: 0.85, scaleMax: 1.85, glow: 2.35, speed: 0.55, orbitRadius: 10.0, weight: 0.85, role: 'critterGlow' },
  skyRay:         { habitat: 'air',   density: 0.034, scaleMin: 0.90, scaleMax: 1.65, glow: 1.25, speed: 0.80, orbitRadius: 24.0, weight: 1.00, role: 'critter' },
  crystalMoth:    { habitat: 'air',   density: 0.062, scaleMin: 0.45, scaleMax: 1.05, glow: 2.70, speed: 1.35, orbitRadius: 11.0, weight: 0.95, role: 'critterGlow' },
  tideGlider:     { habitat: 'air',   density: 0.034, scaleMin: 0.95, scaleMax: 1.65, glow: 1.45, speed: 0.90, orbitRadius: 26.0, weight: 1.00, role: 'critter' },
  reefSwimmer:    { habitat: 'water', density: 0.085, scaleMin: 0.65, scaleMax: 1.45, glow: 2.30, speed: 0.85, orbitRadius: 12.0, weight: 0.95, role: 'aquaticAccent' },
  ashDrifter:     { habitat: 'air',   density: 0.030, scaleMin: 1.00, scaleMax: 1.75, glow: 2.15, speed: 0.72, orbitRadius: 22.0, weight: 0.85, role: 'vent' },
  arcWisp:        { habitat: 'air',   density: 0.052, scaleMin: 0.50, scaleMax: 1.15, glow: 3.00, speed: 1.45, orbitRadius: 12.0, weight: 0.85, role: 'mineral' },
  sporeMote:      { habitat: 'mote',  density: 0.16,  scaleMin: 0.11, scaleMax: 0.26, glow: 2.35, speed: 0.48, orbitRadius: 6.0,  weight: 0.0,  role: 'critterGlow' },

  // 9 new critter species
  skyLeviathan:   { habitat: 'air',   density: 0.013, scaleMin: 2.25, scaleMax: 3.85, glow: 1.65, speed: 0.34, orbitRadius: 34.0, weight: 0.55, role: 'critter' },
  ribbonWyrm:     { habitat: 'air',   density: 0.032, scaleMin: 1.05, scaleMax: 2.15, glow: 2.05, speed: 0.78, orbitRadius: 20.0, weight: 0.90, role: 'critterGlow' },
  prismKite:      { habitat: 'air',   density: 0.040, scaleMin: 0.85, scaleMax: 1.55, glow: 2.10, speed: 1.12, orbitRadius: 24.0, weight: 0.95, role: 'mineral' },
  lanternScarab:  { habitat: 'air',   density: 0.056, scaleMin: 0.52, scaleMax: 1.10, glow: 2.65, speed: 1.25, orbitRadius: 12.0, weight: 0.90, role: 'critterGlow' },
  aeroNautilus:   { habitat: 'air',   density: 0.034, scaleMin: 0.80, scaleMax: 1.70, glow: 2.00, speed: 0.46, orbitRadius: 10.0, weight: 0.85, role: 'floraGlow' },
  plumeGlider:    { habitat: 'air',   density: 0.032, scaleMin: 0.95, scaleMax: 1.75, glow: 1.65, speed: 0.86, orbitRadius: 25.0, weight: 0.95, role: 'critter' },
  abyssalEel:     { habitat: 'water', density: 0.068, scaleMin: 0.95, scaleMax: 1.95, glow: 2.35, speed: 0.76, orbitRadius: 15.0, weight: 0.90, role: 'aquaticAccent' },
  reefMedusa:     { habitat: 'water', density: 0.072, scaleMin: 0.75, scaleMax: 1.55, glow: 2.40, speed: 0.48, orbitRadius: 9.0,  weight: 0.85, role: 'aquatic' },
  gossamerSprite: { habitat: 'mote',  density: 0.14,  scaleMin: 0.24, scaleMax: 0.52, glow: 2.15, speed: 0.42, orbitRadius: 7.5,  weight: 0.0,  role: 'floraGlow' },
};

// Baseline ecological profiles for all monumental structures (5 existing + 3 new)
export const STRUCTURE_PROFILES = {
  alienObelisk:    { weight: 0.85, glow: 2.15, role: 'structure' },
  stoneRing:       { weight: 0.80, glow: 1.95, role: 'structure' },
  crystalMonolith: { weight: 0.90, glow: 2.65, role: 'mineral' },
  seaBeacon:       { weight: 0.95, glow: 2.45, role: 'structure' },
  tidalArchway:    { weight: 0.80, glow: 2.05, role: 'structure' },
  triSpireCairn:   { weight: 0.85, glow: 2.35, role: 'structure' },
  sunkenRibVault:  { weight: 0.80, glow: 2.00, role: 'structure' },
  harmonicSundial: { weight: 0.85, glow: 2.40, role: 'mineral' },
};

// Exact deterministic per-seed Voronoi cell size (matches src/biomes/index.js & common.wgsl.js)
function evalBiomeCellSizeLocal(seed) {
  const h = pcg32(((seed >>> 0) ^ 0x5EEDB10E) >>> 0);
  return BIOME_CELL_SIZE_MIN + hashToFloat01(h) * (BIOME_CELL_SIZE_MAX - BIOME_CELL_SIZE_MIN);
}

// Fast geometric Power-Voronoi primary cell hash at world (wx, wz).
// Exact CPU mirror of WGSL evalPrimaryBiomeCellHash() — zero pickCellBiome loops!
export function evalPrimaryBiomeCellHash(wx, wz, seed) {
  const s = seed >>> 0;
  const cellSize = evalBiomeCellSizeLocal(s);
  const warpFreq = 0.3744 / cellSize;
  const warpAmp = 0.3558 * cellSize;
  const px = wx + fbm2D(wx * warpFreq, wz * warpFreq, (s ^ 0x51A7F31) >>> 0, 2) * warpAmp;
  const pz = wz + fbm2D(wx * warpFreq + 31.7, wz * warpFreq - 19.3, (s ^ 0x9B2E41D) >>> 0, 2) * warpAmp;

  const gx = Math.floor(px / cellSize);
  const gz = Math.floor(pz / cellSize);

  let bestScore = 1e30;
  let bestCx = gx;
  let bestCz = gz;

  for (let dz = -1; dz <= 2; dz++) {
    for (let dx = -1; dx <= 2; dx++) {
      const cx = gx + dx;
      const cz = gz + dz;
      const hA = hash2i(cx, cz, (s ^ 0x13579BDF) >>> 0);
      const hB = hash2i(cx, cz, (s ^ 0x2468ACE1) >>> 0);
      const hR = hash2i(cx, cz, (s ^ 0x7F4A7C15) >>> 0);

      const sx = (cx + 0.15 + 0.70 * hashToFloat01(hA)) * cellSize;
      const sz = (cz + 0.15 + 0.70 * hashToFloat01(hB)) * cellSize;
      const rr = Math.pow(hashToFloat01(hR), 1.35) * 0.58 * cellSize;
      const ddx = px - sx;
      const ddz = pz - sz;
      const sc = ddx * ddx + ddz * ddz - rr * rr;
      if (sc < bestScore) {
        bestScore = sc;
        bestCx = cx;
        bestCz = cz;
      }
    }
  }

  return hash2i(bestCx, bestCz, (s ^ 0x5A3C9E17) >>> 0) >>> 0;
}

// Deterministic unbiased partial Fisher-Yates subset selection (without replacement).
// Exact CPU mirror of WGSL pickSubsetIndex() for count <= 16.
export function pickSubsetIndices(count, quota, regionSeed) {
  const n = Math.min(count, 16);
  if (n <= 0) return [];
  const q = Math.max(1, Math.min(n, quota));
  const pool = new Uint32Array(n);
  for (let i = 0; i < n; i++) pool[i] = i;

  let h = regionSeed >>> 0;
  for (let i = 0; i < q; i++) {
    h = pcg32((h ^ ((0x9E3779B9 + Math.imul(i, 0x85EBCA6B)) >>> 0)) >>> 0);
    const j = i + (h % (n - i));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }

  const out = [];
  for (let i = 0; i < q; i++) out.push(pool[i]);
  return out;
}

function mix3(a, b, t) {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

function clamp01(v) {
  return Math.max(0.0, Math.min(1.0, v));
}

function scaleColor(rgb, s, add = 0.0) {
  return [
    clamp01(rgb[0] * s + add),
    clamp01(rgb[1] * s + add),
    clamp01(rgb[2] * s + add),
  ];
}

// Derive harmonized biome-native colors for any compatible prop, critter, or structure
export function resolveElementTint(biome, role, override = {}) {
  const pal = biome.ecology || {};
  const mat = biome.material;
  const top = mat.topCoverColor;
  const rockA = mat.rockPrimary;
  const rockB = mat.rockSecondary;
  const em = mat.emissiveColor;

  const floraA   = pal.floraA   || scaleColor(top, 0.72);
  const floraB   = pal.floraB   || mix3(top, em, 0.45);
  const accentA  = pal.accentA  || mix3(top, em, 0.60);
  const accentB  = pal.accentB  || em;
  const critterA = pal.critterA || mix3(rockB, top, 0.55);
  const critterB = pal.critterB || em;
  const aquaticA = pal.aquaticA || mix3(top, em, 0.35);
  const aquaticB = pal.aquaticB || em;
  const ventA    = pal.ventA    || scaleColor(rockA, 1.15);
  const ventB    = pal.ventB    || em;

  let colorA = floraA;
  let colorB = floraB;
  if (role === 'floraGlow') {
    colorA = accentA;
    colorB = accentB;
  } else if (role === 'mineral') {
    colorA = mix3(rockB, accentA, 0.62);
    colorB = accentB;
  } else if (role === 'vent') {
    colorA = ventA;
    colorB = ventB;
  } else if (role === 'aquatic') {
    colorA = aquaticA;
    colorB = aquaticB;
  } else if (role === 'aquaticAccent') {
    colorA = aquaticB;
    colorB = accentA;
  } else if (role === 'critter') {
    colorA = critterA;
    colorB = critterB;
  } else if (role === 'critterGlow') {
    colorA = critterB;
    colorB = accentA;
  } else if (role === 'structure') {
    colorA = scaleColor(rockA, 1.25);
    colorB = em;
  }

  return {
    colorA: override.colorA || colorA,
    colorB: override.colorB || colorB,
    glowScale: pal.glowScale ?? 1.0,
  };
}

function normalizeCandidate(entry) {
  return typeof entry === 'string' ? { id: entry } : entry;
}

// Build complete harmonized rule specs for every compatibility niche of a biome
export function buildBiomeCompatibleNiches(biome) {
  const compat = biome.compatible || {};
  const quotas = biome.quotas || {};

  const buildPropList = (entries, forcedPlacement = null) => {
    const out = [];
    for (const raw of (entries || [])) {
      const ov = normalizeCandidate(raw);
      const prof = PROP_PROFILES[ov.id];
      if (!prof) continue;
      const tint = resolveElementTint(biome, ov.role || prof.role, ov);
      out.push({
        id: ov.id,
        placement: ov.placement || forcedPlacement || prof.placement,
        density: (ov.density ?? prof.density) * (ov.densityMult ?? 1.0),
        scaleMin: ov.scaleMin ?? prof.scaleMin,
        scaleMax: ov.scaleMax ?? prof.scaleMax,
        glow: (ov.glow ?? prof.glow) * tint.glowScale,
        colorA: tint.colorA,
        colorB: tint.colorB,
        speed: ov.speed ?? 1.0,
        orbitRadius: ov.orbitRadius ?? 0.0,
      });
    }
    return out;
  };

  const buildCritterList = (entries, forcedHabitat = null) => {
    const out = [];
    for (const raw of (entries || [])) {
      const ov = normalizeCandidate(raw);
      const prof = CRITTER_PROFILES[ov.id];
      if (!prof) continue;
      const tint = resolveElementTint(biome, ov.role || prof.role, ov);
      out.push({
        id: ov.id,
        habitat: ov.habitat || forcedHabitat || prof.habitat,
        density: (ov.density ?? prof.density) * (ov.densityMult ?? 1.0),
        scaleMin: ov.scaleMin ?? prof.scaleMin,
        scaleMax: ov.scaleMax ?? prof.scaleMax,
        glow: (ov.glow ?? prof.glow) * tint.glowScale,
        speed: ov.speed ?? prof.speed,
        orbitRadius: ov.orbitRadius ?? prof.orbitRadius,
        weight: ov.weight ?? prof.weight,
        colorA: tint.colorA,
        colorB: tint.colorB,
      });
    }
    return out;
  };

  const buildStructureList = (entries) => {
    const out = [];
    for (const raw of (entries || [])) {
      const ov = normalizeCandidate(raw);
      const prof = STRUCTURE_PROFILES[ov.id];
      if (!prof) continue;
      const tint = resolveElementTint(biome, ov.role || prof.role, ov);
      out.push({
        id: ov.id,
        weight: ov.weight ?? prof.weight,
        glow: (ov.glow ?? prof.glow) * tint.glowScale,
        colorA: tint.colorA,
        colorB: tint.colorB,
      });
    }
    return out;
  };

  const ground    = buildPropList(compat.ground);
  const ceil      = buildPropList(compat.ceiling, 'ceiling');
  const sub       = buildPropList(compat.submerged, 'submerged');
  const air       = buildCritterList(compat.airCritters, 'air');
  const water     = buildCritterList(compat.waterCritters, 'water');
  const mote      = buildCritterList(compat.motes, 'mote');
  const structure = buildStructureList(compat.structures);

  return {
    ground:    { rules: ground,    quota: Math.min(ground.length,    quotas.ground    ?? Math.min(3, ground.length)) },
    ceil:      { rules: ceil,      quota: Math.min(ceil.length,      quotas.ceiling   ?? Math.min(1, ceil.length)) },
    sub:       { rules: sub,       quota: Math.min(sub.length,       quotas.submerged ?? Math.min(2, sub.length)) },
    air:       { rules: air,       quota: Math.min(air.length,       quotas.air       ?? Math.min(2, air.length)) },
    water:     { rules: water,     quota: Math.min(water.length,     quotas.water     ?? Math.min(2, water.length)) },
    mote:      { rules: mote,      quota: Math.min(mote.length,      quotas.mote      ?? Math.min(1, mote.length)) },
    structure: { rules: structure, quota: Math.min(structure.length, quotas.structure ?? Math.min(2, structure.length)) },
  };
}

// Compute the deterministic niche seed matching WGSL:
// pcg32(regionKey ^ biome.idHash ^ nicheSalt)
export function computeNicheSeed(worldSeed, biomeIdHash, nicheSalt, regionKey = null) {
  const baseKey = regionKey !== null ? (regionKey >>> 0) : (worldSeed >>> 0);
  return pcg32((((baseKey ^ (biomeIdHash >>> 0)) >>> 0) ^ (nicheSalt >>> 0)) >>> 0);
}

// Encapsulated Ecology Resolver — cleanly isolates 'seed' vs 'region' assignment
export class EcologyResolver {
  constructor(mode = ECOLOGY_MODES.REGION, worldSeed = 1) {
    this.mode = mode === ECOLOGY_MODES.SEED ? ECOLOGY_MODES.SEED : ECOLOGY_MODES.REGION;
    this.worldSeed = worldSeed >>> 0;
    this._compatCache = new WeakMap();
    this._seedSelectionCache = new Map();
  }

  setMode(mode) {
    const next = mode === ECOLOGY_MODES.SEED ? ECOLOGY_MODES.SEED : ECOLOGY_MODES.REGION;
    if (next === this.mode) return false;
    this.mode = next;
    this._seedSelectionCache.clear();
    return true;
  }

  setSeed(worldSeed) {
    const next = worldSeed >>> 0;
    if (next === this.worldSeed) return false;
    this.worldSeed = next;
    this._seedSelectionCache.clear();
    return true;
  }

  isRegionMode() {
    return this.mode === ECOLOGY_MODES.REGION;
  }

  getCompatibleNiches(biome) {
    let cached = this._compatCache.get(biome);
    if (!cached) {
      cached = buildBiomeCompatibleNiches(biome);
      this._compatCache.set(biome, cached);
    }
    return cached;
  }

  _selectNicheSubset(niche, biomeIdHash, nicheSalt, regionKey) {
    if (niche.rules.length === 0 || niche.quota <= 0) return [];
    const nSeed = computeNicheSeed(this.worldSeed, biomeIdHash, nicheSalt, regionKey);
    const idxs = pickSubsetIndices(niche.rules.length, niche.quota, nSeed);
    return idxs.map((i) => niche.rules[i]);
  }

  // Resolve a biome's assigned species either for the current world seed or a specific Voronoi region
  resolveAssignedNiches(biome, regionKey = null) {
    const useRegion = this.isRegionMode() && regionKey !== null;
    if (!useRegion) {
      const cacheKey = `${this.worldSeed}:${biome.id}`;
      const hit = this._seedSelectionCache.get(cacheKey);
      if (hit) return hit;
      const all = this.getCompatibleNiches(biome);
      const resolved = {
        ground:    { rules: this._selectNicheSubset(all.ground,    biome.idHash, NICHE_SALTS.ground,    null), quota: all.ground.quota },
        ceil:      { rules: this._selectNicheSubset(all.ceil,      biome.idHash, NICHE_SALTS.ceil,      null), quota: all.ceil.quota },
        sub:       { rules: this._selectNicheSubset(all.sub,       biome.idHash, NICHE_SALTS.sub,       null), quota: all.sub.quota },
        air:       { rules: this._selectNicheSubset(all.air,       biome.idHash, NICHE_SALTS.air,       null), quota: all.air.quota },
        water:     { rules: this._selectNicheSubset(all.water,     biome.idHash, NICHE_SALTS.water,     null), quota: all.water.quota },
        mote:      { rules: this._selectNicheSubset(all.mote,      biome.idHash, NICHE_SALTS.mote,      null), quota: all.mote.quota },
        structure: { rules: this._selectNicheSubset(all.structure, biome.idHash, NICHE_SALTS.structure, null), quota: all.structure.quota },
      };
      this._seedSelectionCache.set(cacheKey, resolved);
      return resolved;
    }

    const all = this.getCompatibleNiches(biome);
    return {
      ground:    { rules: this._selectNicheSubset(all.ground,    biome.idHash, NICHE_SALTS.ground,    regionKey), quota: all.ground.quota },
      ceil:      { rules: this._selectNicheSubset(all.ceil,      biome.idHash, NICHE_SALTS.ceil,      regionKey), quota: all.ceil.quota },
      sub:       { rules: this._selectNicheSubset(all.sub,       biome.idHash, NICHE_SALTS.sub,       regionKey), quota: all.sub.quota },
      air:       { rules: this._selectNicheSubset(all.air,       biome.idHash, NICHE_SALTS.air,       regionKey), quota: all.air.quota },
      water:     { rules: this._selectNicheSubset(all.water,     biome.idHash, NICHE_SALTS.water,     regionKey), quota: all.water.quota },
      mote:      { rules: this._selectNicheSubset(all.mote,      biome.idHash, NICHE_SALTS.mote,      regionKey), quota: all.mote.quota },
      structure: { rules: this._selectNicheSubset(all.structure, biome.idHash, NICHE_SALTS.structure, regionKey), quota: all.structure.quota },
    };
  }

  // Niches to pack into GPU scatter buffers:
  // - 'seed' mode:   packs ONLY the pre-selected subset per biome (zero GPU subset work)
  // - 'region' mode: packs ALL compatible candidates + per-niche quotas (GPU picks per Voronoi cell)
  getNichesForGpu(biome) {
    if (this.isRegionMode()) {
      return this.getCompatibleNiches(biome);
    }
    const sel = this.resolveAssignedNiches(biome, null);
    return {
      ground: { rules: sel.ground.rules, quota: sel.ground.rules.length },
      ceil:   { rules: sel.ceil.rules,   quota: sel.ceil.rules.length },
      sub:    { rules: sel.sub.rules,    quota: sel.sub.rules.length },
      air:    { rules: sel.air.rules,    quota: sel.air.rules.length },
      water:  { rules: sel.water.rules,  quota: sel.water.rules.length },
      mote:   { rules: sel.mote.rules,   quota: sel.mote.rules.length },
    };
  }

  // Active CPU-stateful critters (air + water) at world position (wx, wz)
  getStatefulCrittersAt(biome, wx, wz) {
    const regionKey = this.isRegionMode()
      ? evalPrimaryBiomeCellHash(wx, wz, this.worldSeed)
      : null;
    const assigned = this.resolveAssignedNiches(biome, regionKey);
    const out = [];
    for (const c of assigned.air.rules) {
      if ((c.weight ?? 0) > 0) out.push(c);
    }
    for (const c of assigned.water.rules) {
      if ((c.weight ?? 0) > 0) out.push(c);
    }
    return out;
  }

  // Active compatible monumental structures at world position (wx, wz)
  getStructuresAt(biome, wx, wz) {
    const regionKey = this.isRegionMode()
      ? evalPrimaryBiomeCellHash(wx, wz, this.worldSeed)
      : null;
    const assigned = this.resolveAssignedNiches(biome, regionKey);
    return assigned.structure.rules;
  }
}

// Shared singleton resolver used by GPU packer, StatefulEntityPool, and Structure generator
export const ecologyResolver = new EcologyResolver(ECOLOGY_MODES.REGION, 1);
