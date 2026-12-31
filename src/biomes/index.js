// Modular Biome Registry, Rendezvous Power-Voronoi Evaluator, and GPU Buffer Packer.
// To add a new biome: create src/biomes/<your-biome>.js and add it to REGISTERED_BIOMES below.

import fungalBasin from './fungal-basin.js';
import crystalShatter from './crystal-shatter.js';
import ochreArches from './ochre-arches.js';
import veridianMist from './veridian-mist.js';
import abyssalOcean from './abyssal-ocean.js';
import glacialCryospire from './glacial-cryospire.js';
import sunkenCenotes from './sunken-cenotes.js';
import bismuthZiggurats from './bismuth-ziggurats.js';
import opalineDunes from './opaline-dunes.js';
import sulfurTerraces from './sulfur-terraces.js';
import crimsonHighlands from './crimson-highlands.js';
import alabasterKarst from './alabaster-karst.js';
import mirrorSalars from './mirror-salars.js';
import verdigrisBadlands from './verdigris-badlands.js';
import obsidianTrench from './obsidian-trench.js';

import { BIOME_CELL_SIZE_MIN, BIOME_CELL_SIZE_MAX } from '../config.js';
import { fnv1a32, pcg32, hash2i, hash3i, hashToFloat01, fbm2D } from '../seed.js';
import { ecologyResolver } from '../ecology/index.js';

// Register all biome plugins here — no shader changes required when adding more!
export const REGISTERED_BIOMES = [
  fungalBasin,
  crystalShatter,
  ochreArches,
  veridianMist,
  abyssalOcean,
  glacialCryospire,
  sunkenCenotes,
  bismuthZiggurats,
  opalineDunes,
  sulfurTerraces,
  crimsonHighlands,
  alabasterKarst,
  mirrorSalars,
  verdigrisBadlands,
  obsidianTrench,
].map((b, index) => ({
  ...b,
  index,
  idHash: fnv1a32(b.id),
  rarity: b.rarity ?? 1.0,
}));

export const BIOME_GPU_STRIDE_FLOATS = 56; // 224 bytes (14 x vec4)
export const RULE_GPU_STRIDE_FLOATS = 16;  // 64 bytes (4 x vec4)

const PLACEMENT_MAP = { ground: 0, ceiling: 1, air: 2, submerged: 3, shore: 4 };

function packNicheHeader(start, count, quota) {
  return ((start & 0xFFFF) | ((count & 0xFF) << 16) | ((quota & 0xFF) << 24)) >>> 0;
}

// Maximum possible biome scatter rules across both 'region' and 'seed' ecology modes
export function computeMaxBiomeRuleCount(meshRegistry) {
  let total = 0;
  for (let i = 0; i < REGISTERED_BIOMES.length; i++) {
    const b = REGISTERED_BIOMES[i];
    const niches = ecologyResolver.getCompatibleNiches(b);
    const lists = [niches.ground.rules, niches.ceil.rules, niches.sub.rules, niches.air.rules, niches.water.rules, niches.mote.rules];
    for (const list of lists) {
      for (const r of list) {
        if (meshRegistry.get(r.id)) total++;
      }
    }
  }
  return Math.max(1, total);
}

// Pack all registered biomes + variable-length niche prop/ambient rule slices for GPU storage buffers.
// Honors ecologyResolver.mode ('region' = pack full compatible pools + quotas; 'seed' = pack pre-selected subset).
export function packBiomesForGpu(meshRegistry, worldSeed = null, ecologyMode = null) {
  if (worldSeed !== null) ecologyResolver.setSeed(worldSeed);
  if (ecologyMode !== null) ecologyResolver.setMode(ecologyMode);

  const biomes = REGISTERED_BIOMES;
  const rules = [];

  const biomeBuf = new ArrayBuffer(biomes.length * BIOME_GPU_STRIDE_FLOATS * 4);
  const f32 = new Float32Array(biomeBuf);
  const u32 = new Uint32Array(biomeBuf);

  const pushPropRules = (list) => {
    const start = rules.length;
    for (const p of (list || [])) {
      const handle = meshRegistry.get(p.id);
      if (!handle) continue;
      rules.push({
        meshId: handle.meshId,
        placementMode: PLACEMENT_MAP[p.placement] ?? 0,
        animMode: handle.animMode,
        flags: 0,
        density: p.density ?? 0.2,
        scaleMin: p.scaleMin ?? 0.8,
        scaleMax: p.scaleMax ?? 2.0,
        glow: p.glow ?? 1.0,
        colorA: p.colorA ?? [1, 1, 1],
        colorB: p.colorB ?? [1, 1, 1],
        speed: p.speed ?? 1.0,
        orbitRadius: p.orbitRadius ?? 0.0,
      });
    }
    return { start, count: rules.length - start };
  };

  const pushAmbientRules = (list, isWater = false) => {
    const start = rules.length;
    for (const a of (list || [])) {
      const handle = meshRegistry.get(a.id);
      if (!handle) continue;
      const waterFlag = isWater || a.habitat === 'water';
      rules.push({
        meshId: handle.meshId,
        placementMode: 2, // air or water ambient
        animMode: handle.animMode,
        flags: waterFlag ? 2 : 1,
        density: a.density ?? 0.05,
        scaleMin: a.scaleMin ?? 0.5,
        scaleMax: a.scaleMax ?? 1.5,
        glow: a.glow ?? 1.5,
        colorA: a.colorA ?? [1, 1, 1],
        colorB: a.colorB ?? [1, 1, 1],
        speed: a.speed ?? 0.8,
        orbitRadius: a.orbitRadius ?? 8.0,
      });
    }
    return { start, count: rules.length - start };
  };

  for (let i = 0; i < biomes.length; i++) {
    const b = biomes[i];
    const niches = ecologyResolver.getNichesForGpu(b);

    const propStart = rules.length;
    const gSlice = pushPropRules(niches.ground.rules);
    const cSlice = pushPropRules(niches.ceil.rules);
    const sSlice = pushPropRules(niches.sub.rules);
    const propCount = rules.length - propStart;

    const aSlice = pushAmbientRules(niches.air.rules, false);
    const wSlice = pushAmbientRules(niches.water.rules, true);
    const mSlice = pushAmbientRules(niches.mote.rules, false);

    const o = i * BIOME_GPU_STRIDE_FLOATS;
    // meta0: vec4<u32>
    u32[o + 0] = b.idHash >>> 0;
    u32[o + 1] = propStart >>> 0;
    u32[o + 2] = propCount >>> 0;
    u32[o + 3] = 0;

    // meta1: vec4<f32>
    f32[o + 4] = b.rarity;
    f32[o + 5] = b.terrain.baseHeight;
    f32[o + 6] = b.terrain.hillAmp;
    f32[o + 7] = b.terrain.hillFreq;

    // sculpt0: vec4<f32>
    f32[o + 8]  = b.terrain.ridgeWeight;
    f32[o + 9]  = b.terrain.terraceStrength;
    f32[o + 10] = b.terrain.spireStrength;
    f32[o + 11] = b.terrain.overhangStrength;

    // sculpt1: vec4<f32>
    f32[o + 12] = b.terrain.archStrength;
    f32[o + 13] = b.terrain.caveDensity;
    f32[o + 14] = b.terrain.warpAmp;
    f32[o + 15] = b.material.strataScale;

    // rockPrimary + roughness
    f32[o + 16] = b.material.rockPrimary[0];
    f32[o + 17] = b.material.rockPrimary[1];
    f32[o + 18] = b.material.rockPrimary[2];
    f32[o + 19] = b.material.roughness;

    // rockSecondary + emissiveStrength
    f32[o + 20] = b.material.rockSecondary[0];
    f32[o + 21] = b.material.rockSecondary[1];
    f32[o + 22] = b.material.rockSecondary[2];
    f32[o + 23] = b.material.emissiveStrength;

    // creviceColor + fogDensity
    f32[o + 24] = b.material.creviceColor[0];
    f32[o + 25] = b.material.creviceColor[1];
    f32[o + 26] = b.material.creviceColor[2];
    f32[o + 27] = b.atmosphere.fogDensity;

    // topCoverColor.rgb
    f32[o + 28] = b.material.topCoverColor[0];
    f32[o + 29] = b.material.topCoverColor[1];
    f32[o + 30] = b.material.topCoverColor[2];
    f32[o + 31] = 0.0;

    // emissiveColor.rgb
    f32[o + 32] = b.material.emissiveColor[0];
    f32[o + 33] = b.material.emissiveColor[1];
    f32[o + 34] = b.material.emissiveColor[2];
    f32[o + 35] = 0.0;

    // skyZenith.rgb
    f32[o + 36] = b.atmosphere.skyZenith[0];
    f32[o + 37] = b.atmosphere.skyZenith[1];
    f32[o + 38] = b.atmosphere.skyZenith[2];
    f32[o + 39] = 0.0;

    // skyHorizon.rgb
    f32[o + 40] = b.atmosphere.skyHorizon[0];
    f32[o + 41] = b.atmosphere.skyHorizon[1];
    f32[o + 42] = b.atmosphere.skyHorizon[2];
    f32[o + 43] = 0.0;

    // fogColor.rgb
    f32[o + 44] = b.atmosphere.fogColor[0];
    f32[o + 45] = b.atmosphere.fogColor[1];
    f32[o + 46] = b.atmosphere.fogColor[2];
    f32[o + 47] = 0.0;

    // niche0: vec4<u32> (ground, ceil, sub, air)
    u32[o + 48] = packNicheHeader(gSlice.start, gSlice.count, Math.min(gSlice.count, niches.ground.quota));
    u32[o + 49] = packNicheHeader(cSlice.start, cSlice.count, Math.min(cSlice.count, niches.ceil.quota));
    u32[o + 50] = packNicheHeader(sSlice.start, sSlice.count, Math.min(sSlice.count, niches.sub.quota));
    u32[o + 51] = packNicheHeader(aSlice.start, aSlice.count, Math.min(aSlice.count, niches.air.quota));

    // niche1: vec4<u32> (water, mote, 0, 0)
    u32[o + 52] = packNicheHeader(wSlice.start, wSlice.count, Math.min(wSlice.count, niches.water.quota));
    u32[o + 53] = packNicheHeader(mSlice.start, mSlice.count, Math.min(mSlice.count, niches.mote.quota));
    u32[o + 54] = 0;
    u32[o + 55] = 0;
  }

  // Ensure non-empty rule buffer (at least 1 dummy entry for WebGPU min binding size)
  const ruleCount = Math.max(1, rules.length);
  const ruleBuf = new ArrayBuffer(ruleCount * RULE_GPU_STRIDE_FLOATS * 4);
  const rf32 = new Float32Array(ruleBuf);
  const ru32 = new Uint32Array(ruleBuf);

  for (let i = 0; i < rules.length; i++) {
    const r = rules[i];
    const o = i * RULE_GPU_STRIDE_FLOATS;
    ru32[o + 0] = r.meshId >>> 0;
    ru32[o + 1] = r.placementMode >>> 0;
    ru32[o + 2] = r.animMode >>> 0;
    ru32[o + 3] = r.flags >>> 0;

    rf32[o + 4] = r.density;
    rf32[o + 5] = r.scaleMin;
    rf32[o + 6] = r.scaleMax;
    rf32[o + 7] = r.glow;

    rf32[o + 8]  = r.colorA[0];
    rf32[o + 9]  = r.colorA[1];
    rf32[o + 10] = r.colorA[2];
    rf32[o + 11] = r.speed;

    rf32[o + 12] = r.colorB[0];
    rf32[o + 13] = r.colorB[1];
    rf32[o + 14] = r.colorB[2];
    rf32[o + 15] = r.orbitRadius;
  }

  return {
    biomeData: new Uint8Array(biomeBuf),
    ruleData: new Uint8Array(ruleBuf),
    biomeCount: biomes.length,
    ruleCount: rules.length,
  };
}

// Rendezvous Hashing biome pick for cell (rx, rz): exact CPU mirror of WGSL pickCellBiome()
export function pickCellBiome(rx, rz, seed) {
  let bestIdx = 0;
  let bestScore = -1.0;
  for (let b = 0; b < REGISTERED_BIOMES.length; b++) {
    const bio = REGISTERED_BIOMES[b];
    const h = hash3i(rx, rz, bio.idHash | 0, seed);
    const score = hashToFloat01(h) * bio.rarity;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = b;
    }
  }
  return bestIdx;
}

// Deterministic per-seed base Voronoi cell spacing (700 m mosaic worlds .. 1,850 m continental worlds)
export function evalBiomeCellSize(seed) {
  const h = pcg32(((seed >>> 0) ^ 0x5EEDB10E) >>> 0);
  return BIOME_CELL_SIZE_MIN + hashToFloat01(h) * (BIOME_CELL_SIZE_MAX - BIOME_CELL_SIZE_MIN);
}

// Domain-Warped 4x4 Power Diagram (Laguerre-Voronoi) biome blend evaluator (exact CPU mirror of WGSL).
// Compact C1 smoothstep kernel over 16 neighbors + 4-way deduplicated sorting => ZERO boundary discontinuities.
export function evalBiomeBlend(wx, wz, seed) {
  const cellSize = evalBiomeCellSize(seed);
  const warpFreq = 0.3744 / cellSize;
  const warpAmp = 0.3558 * cellSize;
  const px = wx + fbm2D(wx * warpFreq, wz * warpFreq, (seed ^ 0x51A7F31) >>> 0, 2) * warpAmp;
  const pz = wz + fbm2D(wx * warpFreq + 31.7, wz * warpFreq - 19.3, (seed ^ 0x9B2E41D) >>> 0, 2) * warpAmp;

  const gx = Math.floor(px / cellSize);
  const gz = Math.floor(pz / cellSize);

  const scores = new Float64Array(16);
  const bids = new Int32Array(16);
  let sMin = 1e30;
  let k = 0;

  for (let dz = -1; dz <= 2; dz++) {
    for (let dx = -1; dx <= 2; dx++) {
      const cx = gx + dx;
      const cz = gz + dz;
      const hA = hash2i(cx, cz, (seed ^ 0x13579BDF) >>> 0);
      const hB = hash2i(cx, cz, (seed ^ 0x2468ACE1) >>> 0);
      const hR = hash2i(cx, cz, (seed ^ 0x7F4A7C15) >>> 0);

      const sx = (cx + 0.15 + 0.70 * hashToFloat01(hA)) * cellSize;
      const sz = (cz + 0.15 + 0.70 * hashToFloat01(hB)) * cellSize;

      // Skewed power radius creates wide biome size variety (~200 m pockets up to 5+ km fused regions)
      const rr = Math.pow(hashToFloat01(hR), 1.35) * 0.58 * cellSize;
      const ddx = px - sx;
      const ddz = pz - sz;
      const sc = ddx * ddx + ddz * ddz - rr * rr;
      scores[k] = sc;
      bids[k] = pickCellBiome(cx, cz, seed);
      if (sc < sMin) sMin = sc;
      k++;
    }
  }

  // Compact C1 smoothstep kernel (~120-175 m wide transition strip; strictly 0 before cells leave 4x4 window)
  const blendWidth = (180.0 + 0.095 * cellSize) * cellSize;
  const ids = [0, 0, 0, 0];
  const ws = [0.0, 0.0, 0.0, 0.0];
  let used = 0;

  for (let i = 0; i < 16; i++) {
    const t = Math.max(0.0, 1.0 - (scores[i] - sMin) / blendWidth);
    if (t <= 0.0) continue;
    const wi = t * t * (3.0 - 2.0 * t);
    const bi = bids[i];

    let found = -1;
    for (let j = 0; j < used; j++) {
      if (ids[j] === bi) { found = j; break; }
    }
    if (found >= 0) {
      ws[found] += wi;
    } else if (used < 4) {
      ids[used] = bi;
      ws[used] = wi;
      used++;
    } else {
      let minIdx = 0;
      for (let j = 1; j < 4; j++) if (ws[j] < ws[minIdx]) minIdx = j;
      if (wi > ws[minIdx]) {
        ids[minIdx] = bi;
        ws[minIdx] = wi;
      }
    }
  }

  // Sort top-4 unique biomes descending by weight
  for (let i = 0; i < 3; i++) {
    for (let j = i + 1; j < 4; j++) {
      if (ws[j] > ws[i]) {
        const tb = ids[i]; ids[i] = ids[j]; ids[j] = tb;
        const tw = ws[i]; ws[i] = ws[j]; ws[j] = tw;
      }
    }
  }

  const sum = ws[0] + ws[1] + ws[2] + ws[3];
  const invSum = sum > 0.0 ? (1.0 / sum) : 1.0;
  return {
    b0: ids[0], b1: ids[1], b2: ids[2], b3: ids[3],
    w0: ws[0] * invSum, w1: ws[1] * invSum, w2: ws[2] * invSum, w3: ws[3] * invSum,
  };
}

// Blend any numeric atmosphere/audio/terrain property smoothly using 4-way biome blend weights.
export function blendAtmosphere(blend) {
  const a0 = REGISTERED_BIOMES[blend.b0].atmosphere;
  const a1 = REGISTERED_BIOMES[blend.b1].atmosphere;
  const a2 = REGISTERED_BIOMES[blend.b2].atmosphere;
  const a3 = REGISTERED_BIOMES[blend.b3].atmosphere;
  const mix3 = (k) => [
    a0[k][0] * blend.w0 + a1[k][0] * blend.w1 + a2[k][0] * blend.w2 + a3[k][0] * blend.w3,
    a0[k][1] * blend.w0 + a1[k][1] * blend.w1 + a2[k][1] * blend.w2 + a3[k][1] * blend.w3,
    a0[k][2] * blend.w0 + a1[k][2] * blend.w1 + a2[k][2] * blend.w2 + a3[k][2] * blend.w3,
  ];
  return {
    skyZenith: mix3('skyZenith'),
    skyHorizon: mix3('skyHorizon'),
    fogColor: mix3('fogColor'),
    sunTint: mix3('sunTint'),
    ambientSky: mix3('ambientSky'),
    ambientGround: mix3('ambientGround'),
    fogDensity: a0.fogDensity * blend.w0 + a1.fogDensity * blend.w1 + a2.fogDensity * blend.w2 + a3.fogDensity * blend.w3,
  };
}
