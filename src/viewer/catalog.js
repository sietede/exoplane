// Dynamic Object Catalog & Rarity/Property Aggregator for Exoplane.
// Discovers every prop, entity/creature, and structure directly from the live registries
// and correlates them with REGISTERED_BIOMES so newly added objects appear automatically.

import { STRUCTURE_CELL_SIZE } from '../config.js';
import { MeshRegistry, ANIM_MODE } from '../world/mesh-handle.js';
import { registerAllProps } from '../props/index.js';
import { registerAllEntities, REGISTERED_ENTITIES } from '../entities/index.js';
import { registerAllStructures } from '../structures/index.js';
import { REGISTERED_BIOMES } from '../biomes/index.js';

const ANIM_MODE_NAMES = Object.fromEntries(
  Object.entries(ANIM_MODE).map(([name, val]) => [val, name])
);

const ANIM_MODE_LABELS = {
  [ANIM_MODE.STATIC]:         'Static',
  [ANIM_MODE.WIND_SWAY]:      'Wind Sway',
  [ANIM_MODE.CEILING_SWAY]:   'Ceiling Sway',
  [ANIM_MODE.HOVER_PULSE]:    'Hover Pulse (Ambient)',
  [ANIM_MODE.ORBIT_FLAP]:     'Orbit Flap (Ambient)',
  [ANIM_MODE.SPORE_DRIFT]:    'Spore Drift',
  [ANIM_MODE.STATEFUL_WING]:  'Wing Flap (Stateful)',
  [ANIM_MODE.STATEFUL_FLOAT]: 'Pulse Float (Stateful)',
  [ANIM_MODE.SWIM_ORBIT]:     'Swim Orbit (Ambient)',
  [ANIM_MODE.STATEFUL_SWIM]:  'Swim Undulate (Stateful)',
};

const CATEGORY_LABELS = {
  prop:      'Prop / Flora',
  entity:    'Creature / Entity',
  structure: 'Structure / Landmark',
};

const PLACEMENT_LABELS = {
  ground:    'Ground Surface',
  ceiling:   'Cave / Arch Ceiling',
  submerged: 'Submerged Reef',
  shore:     'Coastal Shore',
  air:       'Airborne',
  water:     'Underwater',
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

// Exact analytical Rendezvous Hashing coverage probability for each biome:
// Each biome i draws score = U_i * r_i with U_i ~ Uniform(0, 1).
// P(biome i wins) = (1 / r_i) * integral_0^{r_i} prod_{j != i} min(1, t / r_j) dt
function computeBiomeWorldShares(biomes) {
  const shares = new Map();
  if (biomes.length === 0) return shares;
  if (biomes.length === 1) {
    shares.set(biomes[0].id, 1.0);
    return shares;
  }

  const steps = 240; // Simpson's rule (even step count)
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

  // Also compute bounds for the visible above-foundation portion (y >= -1.5)
  // so tall landmarks with deep underwater/buried foundations frame cleanly by default.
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

function classifyRarity(category, worldCoverage, rules) {
  if (rules.length === 0) {
    return { tier: 'Unplaced', code: 'unplaced', score: 0 };
  }

  if (category === 'structure') {
    // Structures spawn on a sparse 220m POI grid (34% per cell)
    const weightedRate = rules.reduce((acc, r) => {
      return acc + r.biomeWorldShare * STRUCTURE_CELL_SPAWN_CHANCE * (r.biomeUniformShare ?? 0.5);
    }, 0);
    if (weightedRate >= 0.08) return { tier: 'Rare Landmark', code: 'rare', score: weightedRate };
    return { tier: 'Very Rare Landmark', code: 'very-rare', score: weightedRate };
  }

  // Props & Entities: combine biome world coverage and spawn density/presence
  const maxDensity = rules.reduce((m, r) => Math.max(m, r.density ?? 0), 0);
  const effectiveScore = rules.reduce((acc, r) => {
    if (r.kind === 'prop') return acc + r.biomeWorldShare * (r.density ?? 0);
    if (r.kind === 'ambient') return acc + r.biomeWorldShare * (r.density ?? 0) * 1.4;
    if (r.kind === 'stateful') return acc + r.biomeWorldShare * (r.biomeWeightShare ?? 0.3) * 0.18;
    return acc;
  }, 0);

  if (worldCoverage < 0.20) {
    return { tier: maxDensity >= 0.25 ? 'Biome-Exclusive' : 'Rare Exclusive', code: 'exclusive', score: effectiveScore };
  }
  if (effectiveScore >= 0.16) return { tier: 'Common', code: 'common', score: effectiveScore };
  if (effectiveScore >= 0.06) return { tier: 'Uncommon', code: 'uncommon', score: effectiveScore };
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

  // Collect all spawn rules across every registered biome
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

    const propCount = (biome.props || []).length;
    for (const p of (biome.props || [])) {
      pushRule(p.id, {
        kind: 'prop',
        kindLabel: PLACEMENT_LABELS[p.placement] || p.placement || 'Ground Surface',
        biome: biomeMeta,
        biomeWorldShare,
        placement: p.placement || 'ground',
        density: p.density ?? 0.2,
        effectiveChancePerVert: ((p.density ?? 0.2) * 0.12) / Math.max(1, propCount),
        scaleMin: p.scaleMin ?? 0.8,
        scaleMax: p.scaleMax ?? 2.0,
        colorA: p.colorA ?? [0.4, 0.85, 0.8],
        colorB: p.colorB ?? [0.6, 0.9, 1.0],
        glow: p.glow ?? 1.0,
      });
    }

    const ambCount = (biome.ambientEntities || []).length;
    for (const a of (biome.ambientEntities || [])) {
      const ent = entityPluginMap.get(a.id);
      const habitat = a.habitat ?? ent?.habitat ?? 'air';
      pushRule(a.id, {
        kind: 'ambient',
        kindLabel: habitat === 'water' ? 'Ambient Underwater' : 'Ambient Airborne',
        biome: biomeMeta,
        biomeWorldShare,
        habitat,
        density: a.density ?? 0.05,
        effectiveChancePerVert: ((a.density ?? 0.05) * 0.055) / Math.max(1, ambCount),
        scaleMin: a.scaleMin ?? 0.5,
        scaleMax: a.scaleMax ?? 1.5,
        speed: a.speed ?? 0.8,
        orbitRadius: a.orbitRadius ?? 8.0,
        colorA: a.colorA ?? [0.3, 0.9, 0.9],
        colorB: a.colorB ?? [0.8, 0.4, 1.0],
        glow: a.glow ?? 1.5,
      });
    }

    const statefulList = biome.statefulEntities || [];
    const totalStatefulWeight = statefulList.reduce((s, x) => s + (x.weight ?? 1.0), 0) || 1.0;
    for (const s of statefulList) {
      const ent = entityPluginMap.get(s.id);
      const habitat = ent?.habitat ?? 'air';
      const weight = s.weight ?? 1.0;
      pushRule(s.id, {
        kind: 'stateful',
        kindLabel: habitat === 'water' ? 'Stateful AI Swimmer' : 'Stateful AI Flier',
        biome: biomeMeta,
        biomeWorldShare,
        habitat,
        weight,
        biomeWeightShare: weight / totalStatefulWeight,
        colorA: s.colorA ?? [0.3, 0.9, 0.9],
        colorB: s.colorB ?? [0.8, 0.4, 1.0],
        glow: s.glow ?? 1.8,
      });
    }

    const structList = biome.structures || [];
    const totalStructWeight = structList.reduce((s, x) => s + (x.weight ?? 1.0), 0) || 1.0;
    for (const st of structList) {
      const weight = st.weight ?? 1.0;
      pushRule(st.id, {
        kind: 'structure',
        kindLabel: 'POI Landmark',
        biome: biomeMeta,
        biomeWorldShare,
        placement: 'ground',
        weight,
        biomeWeightShare: weight / totalStructWeight,
        biomeUniformShare: 1.0 / Math.max(1, structList.length),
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

  // Build unified catalog entries in deterministic registration order
  const items = meshRegistry.list.map((handle) => {
    const category = categoryById.get(handle.id) || 'prop';
    const entPlugin = entityPluginMap.get(handle.id) || null;
    const rules = rulesByObjectId.get(handle.id) || [];
    const geometry = analyzeGeometry(handle.cpuData);

    // Distinct biomes where this object spawns
    const uniqueBiomesMap = new Map();
    for (const r of rules) {
      if (!uniqueBiomesMap.has(r.biome.id)) {
        uniqueBiomesMap.set(r.biome.id, r.biome);
      }
    }
    const biomes = Array.from(uniqueBiomesMap.values());
    const worldCoverage = biomes.reduce((sum, b) => sum + b.worldShare, 0);

    // Distinct placements/habitats
    const placementsSet = new Set();
    for (const r of rules) {
      if (r.placement) placementsSet.add(PLACEMENT_LABELS[r.placement] || r.placement);
      if (r.habitat) placementsSet.add(PLACEMENT_LABELS[r.habitat] || r.habitat);
    }
    if (placementsSet.size === 0 && entPlugin?.habitat) {
      placementsSet.add(PLACEMENT_LABELS[entPlugin.habitat] || entPlugin.habitat);
    }

    // Scale & glow ranges across all biome rules
    const scalesMin = rules.map((r) => r.scaleMin).filter((v) => typeof v === 'number');
    const scalesMax = rules.map((r) => r.scaleMax).filter((v) => typeof v === 'number');
    const glows = rules.map((r) => r.glow).filter((v) => typeof v === 'number');

    const scaleRange = scalesMin.length > 0
      ? [Math.min(...scalesMin), Math.max(...scalesMax)]
      : null;
    const glowRange = glows.length > 0
      ? [Math.min(...glows), Math.max(...glows)]
      : [1.5, 1.5];

    // Pick a default preview palette (from the highest-coverage biome rule, or a neutral alien teal if unplaced)
    const primaryRule = rules[0] || null;
    // Structures use spec.colorB in src/structures/index.js; props & entities mix colorA..colorB
    const defaultColorA = primaryRule
      ? (category === 'structure' ? primaryRule.colorB : primaryRule.colorA)
      : [0.22, 0.86, 0.82];
    const defaultColorB = primaryRule
      ? primaryRule.colorB
      : [0.55, 0.92, 1.00];
    const defaultGlow = primaryRule ? primaryRule.glow : 1.5;

    // Preview swatch color
    const swatchRgb = category === 'structure'
      ? defaultColorB
      : [
          defaultColorA[0] * 0.45 + defaultColorB[0] * 0.55,
          defaultColorA[1] * 0.45 + defaultColorB[1] * 0.55,
          defaultColorA[2] * 0.45 + defaultColorB[2] * 0.55,
        ];

    // Compute rarity summary
    const rarity = classifyRarity(category, worldCoverage, rules);

    // Choose in-place animation mode for the square preview window so orbiting critters stay centered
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
      isCeilingMounted: handle.animMode === ANIM_MODE.CEILING_SWAY || rules.every((r) => r.placement === 'ceiling') && rules.length > 0,
    };
  });

  return {
    meshRegistry,
    items,
    biomes: REGISTERED_BIOMES.map((b) => ({
      ...b,
      worldShare: biomeWorldShares.get(b.id) ?? 0,
    })),
    counts: {
      all: items.length,
      prop: items.filter((i) => i.category === 'prop').length,
      entity: items.filter((i) => i.category === 'entity').length,
      structure: items.filter((i) => i.category === 'structure').length,
    },
  };
}
