// Modular Regional Effect Registry, Dual-Layer Anomaly/Front Field Evaluator
// (Fixed Ground Anomalies + Slow-Drifting Moving Weather/Migration Fronts),
// GPU Buffer Packer, and Atmosphere / Flight / Audio / Lightning Blenders.
// To add a new biome-independent effect: create src/effects/<name>.js and add it to REGISTERED_EFFECTS.

import dustMaelstrom from './dust-maelstrom.js';
import ichorBloom from './ichor-bloom.js';
import astralMigration from './astral-migration.js';
import gravShear from './grav-shear.js';
import voltaicSquall from './voltaic-squall.js';
import cinderfallDrift from './cinderfall-drift.js';

import {
  EFFECT_CELL_SIZE_MIN,
  EFFECT_CELL_SIZE_MAX,
  STATIC_EFFECT_OCCUPANCY,
  MOVING_EFFECT_OCCUPANCY,
  MOVING_DRIFT_SPEED_MIN,
  MOVING_DRIFT_SPEED_MAX,
} from '../config.js';
import { fnv1a32, pcg32, hash2i, hash3i, hashToFloat01, fbm2D } from '../seed.js';

export const REGISTERED_EFFECTS = [
  dustMaelstrom,
  ichorBloom,
  astralMigration,
  gravShear,
  voltaicSquall,
  cinderfallDrift,
].map((e, index) => ({
  ...e,
  index,
  dynamic: Boolean(e.dynamic),
  idHash: fnv1a32(e.id),
  rarity: e.rarity ?? 1.0,
}));

export const EFFECT_GPU_STRIDE_FLOATS = 24; // 96 bytes (6 x vec4)
const RULE_GPU_STRIDE_FLOATS = 16;          // 64 bytes (4 x vec4), matches src/biomes/index.js
const PLACEMENT_MAP = { ground: 0, ceiling: 1, air: 2, submerged: 3, shore: 4 };

const MOVING_LAYER_SEED_XOR = 0x51A9F03D;

// Pack all registered effects + their variable-length prop/ambient rule slices for GPU storage buffers.
// ruleOffset is the number of biome rules already preceding effect rules in the shared scatterRules buffer.
export function packEffectsForGpu(meshRegistry, ruleOffset = 0) {
  const effects = REGISTERED_EFFECTS;
  const rules = [];

  const effBuf = new ArrayBuffer(Math.max(1, effects.length) * EFFECT_GPU_STRIDE_FLOATS * 4);
  const f32 = new Float32Array(effBuf);
  const u32 = new Uint32Array(effBuf);

  for (let i = 0; i < effects.length; i++) {
    const e = effects[i];
    const propStart = ruleOffset + rules.length;
    for (const p of (e.props || [])) {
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
    const propCount = (ruleOffset + rules.length) - propStart;

    const ambStart = ruleOffset + rules.length;
    // Only static anomalies bake ambient entities into terrain chunks; moving fronts spawn ambient life dynamically.
    if (!e.dynamic) {
      for (const a of (e.ambientEntities || [])) {
        const handle = meshRegistry.get(a.id);
        if (!handle) continue;
        const isWater = a.habitat === 'water';
        rules.push({
          meshId: handle.meshId,
          placementMode: 2,
          animMode: handle.animMode,
          flags: isWater ? 2 : 1,
          density: a.density ?? 0.08,
          scaleMin: a.scaleMin ?? 0.5,
          scaleMax: a.scaleMax ?? 1.5,
          glow: a.glow ?? 1.5,
          colorA: a.colorA ?? [1, 1, 1],
          colorB: a.colorB ?? [1, 1, 1],
          speed: a.speed ?? 0.8,
          orbitRadius: a.orbitRadius ?? 8.0,
        });
      }
    }
    const ambCount = (ruleOffset + rules.length) - ambStart;

    const o = i * EFFECT_GPU_STRIDE_FLOATS;
    // meta0: vec4<u32>
    // z packs propCount (low 16 bits) | (isDynamic << 16) | (gravLiftQ << 24)
    const gravLiftQ = Math.round(Math.max(0, Math.min(1, e.gravLift ?? 0)) * 255);
    u32[o + 0] = e.idHash >>> 0;
    u32[o + 1] = propStart >>> 0;
    u32[o + 2] = ((propCount & 0xFFFF) | ((e.dynamic ? 1 : 0) << 16) | ((gravLiftQ & 0xFF) << 24)) >>> 0;
    u32[o + 3] = ((ambStart & 0xFFFF) | ((ambCount & 0xFFFF) << 16)) >>> 0;

    // spatial: vec4<f32>
    f32[o + 4] = e.rarity;
    f32[o + 5] = e.spatial.scaleMin;
    f32[o + 6] = Math.min(1.15, e.spatial.scaleMax);
    f32[o + 7] = Math.max(1.0, e.spatial.aspectRatio ?? 1.0);

    // shape: vec4<f32>
    f32[o + 8]  = e.spatial.coreFrac ?? 0.42;
    f32[o + 9]  = e.floraSuppress ?? 0.0;
    f32[o + 10] = e.surface.mode ?? 0;
    f32[o + 11] = e.surface.strength ?? 0.0;

    // surfaceColorA + roughness
    f32[o + 12] = e.surface.colorA[0];
    f32[o + 13] = e.surface.colorA[1];
    f32[o + 14] = e.surface.colorA[2];
    f32[o + 15] = e.surface.roughness ?? -1.0;

    // surfaceColorB + oozeSpeed
    f32[o + 16] = e.surface.colorB[0];
    f32[o + 17] = e.surface.colorB[1];
    f32[o + 18] = e.surface.colorB[2];
    f32[o + 19] = e.surface.oozeSpeed ?? 0.0;

    // emissive + emissiveStrength
    f32[o + 20] = e.surface.emissiveColor[0];
    f32[o + 21] = e.surface.emissiveColor[1];
    f32[o + 22] = e.surface.emissiveColor[2];
    f32[o + 23] = e.surface.emissiveStrength ?? 0.0;
  }

  const ruleBuf = new ArrayBuffer(rules.length * RULE_GPU_STRIDE_FLOATS * 4);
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
    effectData: new Uint8Array(effBuf),
    ruleData: new Uint8Array(ruleBuf),
    effectCount: effects.length,
    ruleCount: rules.length,
  };
}

// Deterministic per-seed planetary trade-wind drift vector for moving weather/migration fronts
// (exact CPU mirror of WGSL evalMovingDriftVelocity)
export function evalMovingDriftVelocity(seed) {
  const s = seed >>> 0;
  const angle = hashToFloat01(pcg32((s ^ 0x4F2A91E7) >>> 0)) * 6.2831853;
  const speed =
    MOVING_DRIFT_SPEED_MIN +
    hashToFloat01(pcg32((s ^ 0x8B5C31D9) >>> 0)) * (MOVING_DRIFT_SPEED_MAX - MOVING_DRIFT_SPEED_MIN);
  return {
    vx: Math.cos(angle) * speed,
    vz: Math.sin(angle) * speed,
    speed,
    angle,
  };
}

// Rendezvous Hashing effect pick for cell (cx, cz) filtered by static vs moving layer
// (exact CPU mirror of WGSL pickCellEffectLayer)
export function pickCellEffect(cx, cz, layerSeed, wantDynamic = false) {
  let bestIdx = -1;
  let bestScore = -1.0;
  const pickSeed = ((layerSeed >>> 0) ^ 0x91E3C42D) >>> 0;
  for (let i = 0; i < REGISTERED_EFFECTS.length; i++) {
    const eff = REGISTERED_EFFECTS[i];
    if (eff.dynamic !== wantDynamic) continue;
    const h = hash3i(cx, cz, eff.idHash | 0, pickSeed);
    const score = hashToFloat01(h) * eff.rarity;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
}

// Deterministic per-seed cell spacing (unaligned with biome cell size)
export function evalEffectCellSize(layerSeed) {
  const h = pcg32(((layerSeed >>> 0) ^ 0xA10A77E1) >>> 0);
  return EFFECT_CELL_SIZE_MIN + hashToFloat01(h) * (EFFECT_CELL_SIZE_MAX - EFFECT_CELL_SIZE_MIN);
}

// Deterministic per-seed coordinate frame rotation (~27..69 deg) to break all axis alignment with biomes
export function evalEffectRotAngle(layerSeed) {
  const h = pcg32(((layerSeed >>> 0) ^ 0x3C9D1F5A) >>> 0);
  return 0.48 + hashToFloat01(h) * 0.72;
}

// Shared sparse rotated & domain-warped 3x3 field evaluator for either the Static Anomaly layer
// or the Slow-Drifting Moving Front layer (exact CPU mirror of WGSL evalEffectLayerPacked).
function evalEffectLayer(wx, wz, seed, time, wantDynamic) {
  if (REGISTERED_EFFECTS.length === 0) {
    return { e0: -1, w0: 0, e1: -1, w1: 0, dirX: 1, dirZ: 0, cellHash: 0 };
  }

  const baseSeed = seed >>> 0;
  const layerSeed = wantDynamic ? ((baseSeed ^ MOVING_LAYER_SEED_XOR) >>> 0) : baseSeed;
  const cellSize = evalEffectCellSize(layerSeed);
  const rotAng = evalEffectRotAngle(layerSeed);
  const cA = Math.cos(rotAng);
  const sA = Math.sin(rotAng);

  let ax = wx;
  let az = wz;
  let driftAngle = 0.0;
  if (wantDynamic) {
    const drift = evalMovingDriftVelocity(baseSeed);
    ax = wx - drift.vx * time;
    az = wz - drift.vz * time;
    driftAngle = drift.angle;
  }

  const offX = wantDynamic ? -3117.9 : 1731.3;
  const offZ = wantDynamic ? 1943.5 : -2419.7;
  const rx = ax * cA - az * sA + offX;
  const rz = ax * sA + az * cA + offZ;

  const warpFreq = 0.34 / cellSize;
  const warpAmp = 0.34 * cellSize;
  const px = rx + fbm2D(rx * warpFreq, rz * warpFreq, (layerSeed ^ 0x62C49A13) >>> 0, 2) * warpAmp;
  const pz = rz + fbm2D(rx * warpFreq - 27.4, rz * warpFreq + 41.9, (layerSeed ^ 0x4E81D37B) >>> 0, 2) * warpAmp;

  const gx = Math.floor(px / cellSize);
  const gz = Math.floor(pz / cellSize);

  const ids = [-1, -1, -1, -1];
  const ws = [0.0, 0.0, 0.0, 0.0];
  const bestCellW = [0.0, 0.0, 0.0, 0.0];
  const dirXs = [1.0, 1.0, 1.0, 1.0];
  const dirZs = [0.0, 0.0, 0.0, 0.0];
  const hashes = [0, 0, 0, 0];
  let used = 0;

  const occupancy = wantDynamic ? MOVING_EFFECT_OCCUPANCY : STATIC_EFFECT_OCCUPANCY;
  const occSeed = (layerSeed ^ 0x7A2F5B19) >>> 0;
  const xSeed = (layerSeed ^ 0x1B3D5F79) >>> 0;
  const zSeed = (layerSeed ^ 0x2C4E608A) >>> 0;
  const rSeed = (layerSeed ^ 0x5D7F91AB) >>> 0;
  const hSeed = (layerSeed ^ 0x8E10B3CD) >>> 0;

  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = gx + dx;
      const cz = gz + dz;
      const occ = hashToFloat01(hash2i(cx, cz, occSeed));
      if (occ >= occupancy) continue;

      const ei = pickCellEffect(cx, cz, layerSeed, wantDynamic);
      if (ei < 0) continue;
      const eff = REGISTERED_EFFECTS[ei];

      const hX = hash2i(cx, cz, xSeed);
      const hZ = hash2i(cx, cz, zSeed);
      const hR = hash2i(cx, cz, rSeed);
      const hH = hash2i(cx, cz, hSeed);

      const sx = (cx + 0.20 + 0.60 * hashToFloat01(hX)) * cellSize;
      const sz = (cz + 0.20 + 0.60 * hashToFloat01(hZ)) * cellSize;

      const rT = Math.pow(hashToFloat01(hR), 1.65);
      const scaleMin = eff.spatial.scaleMin;
      const scaleMax = Math.min(1.15, eff.spatial.scaleMax);
      const rad = (scaleMin + (scaleMax - scaleMin) * rT) * cellSize;

      const headAng = wantDynamic
        ? (driftAngle + rotAng) + (hashToFloat01(hH) - 0.5) * 1.05
        : hashToFloat01(hH) * 6.2831853;
      const cH = Math.cos(headAng);
      const sH = Math.sin(headAng);

      const ddx = px - sx;
      const ddz = pz - sz;
      const along = ddx * cH + ddz * sH;
      const across = (-ddx * sH + ddz * cH) * Math.max(1.0, eff.spatial.aspectRatio ?? 1.0);
      const dist = Math.hypot(along, across);
      if (dist >= rad) continue;

      const edgeW = Math.max(rad * (1.0 - (eff.spatial.coreFrac ?? 0.42)), 1.0);
      const t = Math.min(1.0, Math.max(0.0, (rad - dist) / edgeW));
      const wi = t * t * (3.0 - 2.0 * t);
      if (wi <= 0.001) continue;

      // Rotate cell heading back into world XZ space
      const wDirX = cH * cA + sH * sA;
      const wDirZ = -cH * sA + sH * cA;

      let found = -1;
      for (let j = 0; j < used; j++) {
        if (ids[j] === ei) { found = j; break; }
      }
      if (found >= 0) {
        ws[found] = 1.0 - (1.0 - ws[found]) * (1.0 - wi);
        if (wi > bestCellW[found]) {
          bestCellW[found] = wi;
          dirXs[found] = wDirX;
          dirZs[found] = wDirZ;
          hashes[found] = hR;
        }
      } else if (used < 4) {
        ids[used] = ei;
        ws[used] = wi;
        bestCellW[used] = wi;
        dirXs[used] = wDirX;
        dirZs[used] = wDirZ;
        hashes[used] = hR;
        used++;
      } else {
        let minIdx = 0;
        for (let j = 1; j < 4; j++) if (ws[j] < ws[minIdx]) minIdx = j;
        if (wi > ws[minIdx]) {
          ids[minIdx] = ei;
          ws[minIdx] = wi;
          bestCellW[minIdx] = wi;
          dirXs[minIdx] = wDirX;
          dirZs[minIdx] = wDirZ;
          hashes[minIdx] = hR;
        }
      }
    }
  }

  for (let i = 0; i < used - 1; i++) {
    for (let j = i + 1; j < used; j++) {
      if (ws[j] > ws[i]) {
        const ti = ids[i]; ids[i] = ids[j]; ids[j] = ti;
        const tw = ws[i]; ws[i] = ws[j]; ws[j] = tw;
        const tdx = dirXs[i]; dirXs[i] = dirXs[j]; dirXs[j] = tdx;
        const tdz = dirZs[i]; dirZs[i] = dirZs[j]; dirZs[j] = tdz;
        const th = hashes[i]; hashes[i] = hashes[j]; hashes[j] = th;
      }
    }
  }

  return {
    e0: used > 0 ? ids[0] : -1,
    w0: used > 0 ? ws[0] : 0.0,
    e1: used > 1 ? ids[1] : -1,
    w1: used > 1 ? ws[1] : 0.0,
    dirX: used > 0 ? dirXs[0] : 1.0,
    dirZ: used > 0 ? dirZs[0] : 0.0,
    cellHash: used > 0 ? hashes[0] : 0,
  };
}

export function evalStaticEffectBlend(wx, wz, seed) {
  return evalEffectLayer(wx, wz, seed, 0.0, false);
}

export function evalMovingEffectBlend(wx, wz, seed, time = 0.0) {
  return evalEffectLayer(wx, wz, seed, time, true);
}

// Combined Dual-Layer Evaluator: merges Fixed Regional Anomalies + Slow-Drifting Moving Fronts
// so moving storms can sweep seamlessly over any biome OR over fixed anomalies like Ichor Bloom.
export function evalEffectBlend(wx, wz, seed, time = 0.0) {
  const st = evalEffectLayer(wx, wz, seed, 0.0, false);
  const mv = evalEffectLayer(wx, wz, seed, time, true);

  const items = [];
  if (mv.e0 >= 0 && mv.w0 > 0.001) items.push({ id: mv.e0, w: mv.w0, dirX: mv.dirX, dirZ: mv.dirZ, hash: mv.cellHash, dynamic: true });
  if (mv.e1 >= 0 && mv.w1 > 0.001) items.push({ id: mv.e1, w: mv.w1, dirX: mv.dirX, dirZ: mv.dirZ, hash: mv.cellHash, dynamic: true });
  if (st.e0 >= 0 && st.w0 > 0.001) items.push({ id: st.e0, w: st.w0, dirX: st.dirX, dirZ: st.dirZ, hash: st.cellHash, dynamic: false });
  if (st.e1 >= 0 && st.w1 > 0.001) items.push({ id: st.e1, w: st.w1, dirX: st.dirX, dirZ: st.dirZ, hash: st.cellHash, dynamic: false });

  items.sort((a, b) => b.w - a.w);

  // Prefer the dominant moving front's heading & lightning cellHash whenever a moving front is active
  const hasMov = mv.e0 >= 0 && mv.w0 > 0.001;
  return {
    e0: items.length > 0 ? items[0].id : -1,
    w0: items.length > 0 ? items[0].w : 0.0,
    e1: items.length > 1 ? items[1].id : -1,
    w1: items.length > 1 ? items[1].w : 0.0,
    dirX: hasMov ? mv.dirX : (st.e0 >= 0 ? st.dirX : 1.0),
    dirZ: hasMov ? mv.dirZ : (st.e0 >= 0 ? st.dirZ : 0.0),
    cellHash: hasMov ? mv.cellHash : (st.e0 >= 0 ? st.cellHash : 0),
    movingE0: mv.e0,
    movingW0: mv.w0,
    movingE1: mv.e1,
    movingW1: mv.w1,
    staticE0: st.e0,
    staticW0: st.w0,
  };
}

// Deterministic sheet-lightning pulse envelope in [0..1] for electrical storms
export function evalVoltaicFlash(time, cellHash, lightningIntensity) {
  if (lightningIntensity <= 0.02) return 0.0;
  const bucket = Math.floor(time * 0.42);
  const localT = (time * 0.42) - bucket;
  const h = pcg32(((cellHash >>> 0) ^ Math.imul(bucket | 0, 2654435761)) >>> 0);
  if (hashToFloat01(h) > 0.34) return 0.0;
  const onset = 0.08 + hashToFloat01(pcg32(h ^ 0x55AA)) * 0.45;
  const dt = localT - onset;
  if (dt < 0.0 || dt > 0.24) return 0.0;
  // Crisp double-flicker lightning envelope
  const p1 = Math.exp(-dt * 26.0);
  const p2 = dt > 0.065 ? Math.exp(-(dt - 0.065) * 32.0) * 0.72 : 0.0;
  return Math.min(1.0, (p1 + p2) * lightningIntensity);
}

export const MAX_DISTANT_EFFECTS = 24;
export const DISTANT_EFFECTS_BUFFER_BYTES = 16 + MAX_DISTANT_EFFECTS * 48; // 1168 bytes (73 x vec4)

const EFFECT_BEACON_HEIGHTS = {
  'dust-maelstrom':   [480.0, 180.0],
  'ichor-bloom':      [125.0,  65.0],
  'astral-migration': [560.0, 200.0],
  'grav-shear':       [680.0, 240.0],
  'voltaic-squall':   [580.0, 200.0],
  'cinderfall-drift': [520.0, 190.0],
};

// Scan dynamic lattices of BOTH Fixed Regional Anomalies and Slow-Drifting Moving Fronts around (wx, wz)
// to locate distant sky-reaching storms & anomalies up to ~4.2 km away (view-aware, sorted farthest-to-nearest).
// Optional outMeta receives { anyMovingNearTerrain: boolean } for fast GPU terrain shader branching.
export function gatherDistantEffects(
  wx, wz, seed, time, fwdX = 0.0, fwdZ = 0.0, maxRange = 4200.0, terrainCheckRange = 650.0, outMeta = null
) {
  if (outMeta) outMeta.anyMovingNearTerrain = false;
  if (REGISTERED_EFFECTS.length === 0) return [];

  const baseSeed = seed >>> 0;
  const drift = evalMovingDriftVelocity(baseSeed);

  const fwdLen = Math.hypot(fwdX, fwdZ);
  const hasFwd = fwdLen > 1e-3;
  const nFwdX = hasFwd ? fwdX / fwdLen : 0.0;
  const nFwdZ = hasFwd ? fwdZ / fwdLen : 0.0;

  const candidates = [];

  const scanLayer = (wantDynamic) => {
    const layerSeed = wantDynamic ? ((baseSeed ^ MOVING_LAYER_SEED_XOR) >>> 0) : baseSeed;
    const cellSize = evalEffectCellSize(layerSeed);
    const rotAng = evalEffectRotAngle(layerSeed);
    const cA = Math.cos(rotAng);
    const sA = Math.sin(rotAng);

    const driftOffX = wantDynamic ? drift.vx * time : 0.0;
    const driftOffZ = wantDynamic ? drift.vz * time : 0.0;
    const ax = wx - driftOffX;
    const az = wz - driftOffZ;

    const offX = wantDynamic ? -3117.9 : 1731.3;
    const offZ = wantDynamic ? 1943.5 : -2419.7;
    const rx = ax * cA - az * sA + offX;
    const rz = ax * sA + az * cA + offZ;

    const warpFreq = 0.34 / cellSize;
    const warpAmp = 0.34 * cellSize;
    const wSeedX = (layerSeed ^ 0x62C49A13) >>> 0;
    const wSeedZ = (layerSeed ^ 0x4E81D37B) >>> 0;
    const px = rx + fbm2D(rx * warpFreq, rz * warpFreq, wSeedX, 2) * warpAmp;
    const pz = rz + fbm2D(rx * warpFreq - 27.4, rz * warpFreq + 41.9, wSeedZ, 2) * warpAmp;

    const gx = Math.floor(px / cellSize);
    const gz = Math.floor(pz / cellSize);

    const occupancy = wantDynamic ? MOVING_EFFECT_OCCUPANCY : STATIC_EFFECT_OCCUPANCY;
    const occSeed = (layerSeed ^ 0x7A2F5B19) >>> 0;
    const xSeed = (layerSeed ^ 0x1B3D5F79) >>> 0;
    const zSeed = (layerSeed ^ 0x2C4E608A) >>> 0;
    const rSeed = (layerSeed ^ 0x5D7F91AB) >>> 0;
    const hSeed = (layerSeed ^ 0x8E10B3CD) >>> 0;

    // Scale lattice scan radius to cellSize + max warp + max storm radius so no phenomenon ever clips in at < maxRange
    const scanR = Math.min(7, Math.max(4, Math.ceil((maxRange + cellSize * 1.75) / cellSize)));

    for (let dz = -scanR; dz <= scanR; dz++) {
      for (let dx = -scanR; dx <= scanR; dx++) {
        const cx = gx + dx;
        const cz = gz + dz;
        const occ = hashToFloat01(hash2i(cx, cz, occSeed));
        if (occ >= occupancy) continue;

        const ei = pickCellEffect(cx, cz, layerSeed, wantDynamic);
        if (ei < 0) continue;
        const eff = REGISTERED_EFFECTS[ei];

        const hX = hash2i(cx, cz, xSeed);
        const hZ = hash2i(cx, cz, zSeed);
        const hR = hash2i(cx, cz, rSeed);
        const hH = hash2i(cx, cz, hSeed);

        const sx = (cx + 0.20 + 0.60 * hashToFloat01(hX)) * cellSize;
        const sz = (cz + 0.20 + 0.60 * hashToFloat01(hZ)) * cellSize;

        const rT = Math.pow(hashToFloat01(hR), 1.65);
        const scaleMin = eff.spatial.scaleMin;
        const scaleMax = Math.min(1.15, eff.spatial.scaleMax);
        const rad = (scaleMin + (scaleMax - scaleMin) * rT) * cellSize;
        const aspect = Math.max(1.0, eff.spatial.aspectRatio ?? 1.0);
        const coreFrac = eff.spatial.coreFrac ?? 0.42;

        const headAng = wantDynamic
          ? (drift.angle + rotAng) + (hashToFloat01(hH) - 0.5) * 1.05
          : hashToFloat01(hH) * 6.2831853;
        const cH = Math.cos(headAng);
        const sH = Math.sin(headAng);

        // Exact local cell weight at player position (matches evalEffectLayer for seamless entry fade)
        const ddxP = px - sx;
        const ddzP = pz - sz;
        const alongP = ddxP * cH + ddzP * sH;
        const acrossP = (-ddxP * sH + ddzP * cH) * aspect;
        const distWarped = Math.hypot(alongP, acrossP);
        let localCellW = 0.0;
        if (distWarped < rad) {
          const edgeW = Math.max(rad * (1.0 - coreFrac), 1.0);
          const tW = Math.min(1.0, Math.max(0.0, (rad - distWarped) / edgeW));
          localCellW = tW * tW * (3.0 - 2.0 * tW);
        }

        // 4-step damped fixed-point warp inversion recovers world XZ center accurately
        let rxEst = sx;
        let rzEst = sz;
        for (let it = 0; it < 4; it++) {
          const wxOff = fbm2D(rxEst * warpFreq, rzEst * warpFreq, wSeedX, 2) * warpAmp;
          const wzOff = fbm2D(rxEst * warpFreq - 27.4, rzEst * warpFreq + 41.9, wSeedZ, 2) * warpAmp;
          rxEst = rxEst * 0.25 + (sx - wxOff) * 0.75;
          rzEst = rzEst * 0.25 + (sz - wzOff) * 0.75;
        }
        const ux = rxEst - offX;
        const uz = rzEst - offZ;
        const centerWX = (ux * cA + uz * sA) + driftOffX;
        const centerWZ = (-ux * sA + uz * cA) + driftOffZ;

        const relX = centerWX - wx;
        const relZ = centerWZ - wz;
        const centerDist = Math.hypot(relX, relZ);

        // Rotate cell heading back into world XZ space
        const wDirX = cH * cA + sH * sA;
        const wDirZ = -cH * sA + sH * cA;

        // Exact elliptical boundary distance (respects aspectRatio for elongated corridors like Astral Migration)
        const alongW = (-relX) * wDirX + (-relZ) * wDirZ;
        const acrossW = ((-relX) * (-wDirZ) + (-relZ) * wDirX) * aspect;
        const qEllip = Math.hypot(alongW, acrossW) / Math.max(rad, 1.0);
        const edgeDist = qEllip <= 1.0 ? 0.0 : (1.0 - 1.0 / qEllip) * centerDist;

        // Track whether ANY moving front with surface overlay touches rendered terrain (even behind camera)
        if (wantDynamic && outMeta && eff.surface.mode > 0 && (localCellW > 0.001 || edgeDist < terrainCheckRange)) {
          outMeta.anyMovingNearTerrain = true;
        }

        if (localCellW >= 0.94) continue;
        if (edgeDist > maxRange) continue;

        // Focus slots on the forward hemisphere (>35 deg outside the ~52 deg screen edge) so invisible
        // storms behind the camera never steal slots from visible phenomena ahead!
        if (hasFwd && centerDist > rad * 1.18) {
          const cosAng = (relX * nFwdX + relZ * nFwdZ) / centerDist;
          const angMargin = Math.min(0.95, (rad * 1.18) / centerDist);
          if (cosAng < 0.05 - angMargin) continue;
        }

        // Per-cell distant storm pulse (lightning flashes for Voltaic Squalls, harmonic shimmer for others)
        let pulse = 0.0;
        if (eff.id === 'voltaic-squall') {
          const fA = evalVoltaicFlash(time, hR, 1.0);
          const fB = evalVoltaicFlash(time * 1.37 + 11.3, (hR ^ 0x4C11A537) >>> 0, 0.78);
          pulse = Math.min(1.0, Math.max(fA, fB));
        } else {
          pulse = 0.5 + 0.5 * Math.sin(time * 0.75 + hashToFloat01(hH) * 6.2831853);
        }

        const [baseH, extraH] = EFFECT_BEACON_HEIGHTS[eff.id] || [520.0, 180.0];
        candidates.push({
          effectIndex: ei,
          isDynamic: wantDynamic,
          relX,
          relZ,
          radius: rad,
          dirX: wDirX,
          dirZ: wDirZ,
          localCellW,
          pulse,
          topHeight: baseH + extraH * rT,
          coreFrac,
          aspectRatio: aspect,
          seedPhase: hashToFloat01(hR ^ hH) * 6.2831853,
          centerDist,
          edgeDist,
        });
      }
    }
  };

  scanLayer(false);
  scanLayer(true);

  if (candidates.length === 0) {
    const empty = [];
    empty.farFadeEnd = maxRange;
    return empty;
  }

  // Keep the nearest MAX_DISTANT_EFFECTS by elliptical edge distance; if capped, set farFadeEnd to
  // the first evicted candidate's edgeDist so outer phenomena fade smoothly to 0 before eviction!
  candidates.sort((a, b) => a.edgeDist - b.edgeDist);
  const farFadeEnd = candidates.length > MAX_DISTANT_EFFECTS
    ? Math.min(maxRange, candidates[MAX_DISTANT_EFFECTS].edgeDist)
    : maxRange;
  const selected = candidates.slice(0, MAX_DISTANT_EFFECTS);
  selected.sort((a, b) => b.centerDist - a.centerDist);
  selected.farFadeEnd = farFadeEnd;
  return selected;
}

// Pack gathered distant effects into the 784-byte GPU uniform buffer (DistantEffectsUniforms)
export function packDistantEffectsBuffer(items, daylight, nightVis, fallbackFarEnd, f32) {
  const count = Math.min(MAX_DISTANT_EFFECTS, items.length);
  const farFadeEnd = typeof items.farFadeEnd === 'number' ? items.farFadeEnd : (fallbackFarEnd || 4200.0);
  f32[0] = count;
  f32[1] = daylight;
  f32[2] = nightVis;
  f32[3] = farFadeEnd;

  for (let i = 0; i < MAX_DISTANT_EFFECTS; i++) {
    const o = 4 + i * 12;
    if (i < count) {
      const it = items[i];
      f32[o + 0] = it.relX;
      f32[o + 1] = it.relZ;
      f32[o + 2] = it.radius;
      f32[o + 3] = it.effectIndex;

      f32[o + 4] = it.dirX;
      f32[o + 5] = it.dirZ;
      f32[o + 6] = it.localCellW;
      f32[o + 7] = it.pulse;

      f32[o + 8] = it.topHeight;
      f32[o + 9] = it.coreFrac;
      f32[o + 10] = it.aspectRatio;
      f32[o + 11] = it.seedPhase;
    } else {
      f32.fill(0, o, o + 12);
    }
  }
}

function mix3(a, b, t) {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

// Blend active regional effects on top of the post-celestial atmosphere, returning modified
// atmosphere + GPU effect uniforms + audio/flight modifiers.
export function evaluateActiveEffects(effectBlend, baseAtm, time, daylight = 1.0) {
  const outAtm = {
    skyZenith: [...baseAtm.skyZenith],
    skyHorizon: [...baseAtm.skyHorizon],
    fogColor: [...baseAtm.fogColor],
    sunTint: [...baseAtm.sunTint],
    ambientSky: [...baseAtm.ambientSky],
    ambientGround: [...baseAtm.ambientGround],
    fogDensity: baseAtm.fogDensity,
    bloomStrength: baseAtm.bloomStrength,
    exposure: baseAtm.exposure,
  };

  let fogRangeScale = 1.0;
  let stormIntensity = 0.0;
  let cloudCoverBoost = 0.0;
  let gravAurora = 0.0;
  let ashHaze = 0.0;
  let dustHaze = 0.0;
  let lightningRate = 0.0;
  let postTint = [0, 0, 0];
  let vignette = 0.0;

  let windPush = 0.0;
  let turbulence = 0.0;
  let buoyancy = 0.0;

  const audio = {
    stormWindGain: 0.0,
    stormWindCutoff: 360.0,
    droneDetune: 0.0,
    subRumble: 0.0,
    crackleRate: 0.0,
    choirResonanceRate: 0.0,
    oozePulse: 0.0,
    harmonicShimmer: 0.0,
    lightningFlash: 0.0,
  };

  const slots = [
    [effectBlend.e0, effectBlend.w0],
    [effectBlend.e1, effectBlend.w1],
  ];

  // Night lighting factor so storm fog/sky naturally darkens at night instead of glowing unnaturally
  const litScale = 0.24 + 0.76 * Math.max(0.0, Math.min(1.0, daylight));

  for (let i = 0; i < slots.length; i++) {
    const [ei, w] = slots[i];
    if (ei < 0 || w <= 0.001) continue;
    const eff = REGISTERED_EFFECTS[ei];
    const ea = eff.atmosphere;

    const skyT = Math.min(1.0, w * ea.skyBlend);
    const fogT = Math.min(1.0, w * ea.fogBlend);
    const sunT = Math.min(1.0, w * ea.sunBlend);
    const ambT = Math.min(1.0, w * ea.ambientBlend);

    outAtm.skyZenith = mix3(outAtm.skyZenith, [ea.skyZenith[0] * litScale, ea.skyZenith[1] * litScale, ea.skyZenith[2] * litScale], skyT);
    outAtm.skyHorizon = mix3(outAtm.skyHorizon, [ea.skyHorizon[0] * litScale, ea.skyHorizon[1] * litScale, ea.skyHorizon[2] * litScale], skyT);
    outAtm.fogColor = mix3(outAtm.fogColor, [ea.fogColor[0] * litScale, ea.fogColor[1] * litScale, ea.fogColor[2] * litScale], fogT);
    outAtm.sunTint = mix3(outAtm.sunTint, [ea.sunTint[0] * litScale, ea.sunTint[1] * litScale, ea.sunTint[2] * litScale], sunT);
    outAtm.ambientSky = mix3(outAtm.ambientSky, [ea.ambientSky[0] * litScale, ea.ambientSky[1] * litScale, ea.ambientSky[2] * litScale], ambT);
    outAtm.ambientGround = mix3(outAtm.ambientGround, [ea.ambientGround[0] * litScale, ea.ambientGround[1] * litScale, ea.ambientGround[2] * litScale], ambT);

    outAtm.fogDensity *= 1.0 + (ea.fogDensityMult - 1.0) * w;
    fogRangeScale *= 1.0 + (ea.fogRangeScale - 1.0) * w;

    cloudCoverBoost = Math.min(1.0, cloudCoverBoost + ea.cloudCoverBoost * w);
    gravAurora = Math.min(1.0, gravAurora + ea.gravAurora * w);
    ashHaze = Math.min(1.0, ashHaze + ea.ashHaze * w);
    dustHaze = Math.min(1.0, dustHaze + ea.dustHaze * w);
    lightningRate = Math.min(1.0, lightningRate + ea.lightningRate * w);
    stormIntensity = Math.min(1.0, Math.max(stormIntensity, w * Math.max(ea.dustHaze, ea.lightningRate, ea.ashHaze * 0.65)));

    const vAdd = ea.vignette * w;
    if (vAdd > 0.001) {
      postTint[0] += ea.postTint[0] * vAdd;
      postTint[1] += ea.postTint[1] * vAdd;
      postTint[2] += ea.postTint[2] * vAdd;
      vignette += vAdd;
    }

    windPush += eff.flight.windPush * w;
    turbulence += eff.flight.turbulence * w;
    buoyancy += eff.flight.buoyancy * w;

    audio.stormWindGain += eff.audio.stormWindGain * w;
    audio.stormWindCutoff = Math.max(audio.stormWindCutoff, 360.0 + (eff.audio.stormWindCutoff - 360.0) * w);
    audio.droneDetune += eff.audio.droneDetune * w;
    audio.subRumble += eff.audio.subRumble * w;
    audio.crackleRate += eff.audio.crackleRate * w;
    audio.choirResonanceRate += (eff.audio.choirResonanceRate || 0) * w;
    audio.oozePulse += eff.audio.oozePulse * w;
    audio.harmonicShimmer += eff.audio.harmonicShimmer * w;
  }

  if (vignette > 0.001) {
    postTint[0] /= vignette;
    postTint[1] /= vignette;
    postTint[2] /= vignette;
  }
  vignette = Math.min(0.65, vignette);

  const lightningFlash = evalVoltaicFlash(time, effectBlend.cellHash, lightningRate);
  audio.lightningFlash = lightningFlash;
  if (lightningFlash > 0.01) {
    // Momentary electric sky & ambient illumination pulse
    const f = lightningFlash;
    outAtm.ambientSky[0] += 0.55 * f;
    outAtm.ambientSky[1] += 0.62 * f;
    outAtm.ambientSky[2] += 1.05 * f;
    outAtm.skyHorizon[0] += 0.45 * f;
    outAtm.skyHorizon[1] += 0.52 * f;
    outAtm.skyHorizon[2] += 0.90 * f;
    outAtm.fogColor[0] += 0.30 * f;
    outAtm.fogColor[1] += 0.36 * f;
    outAtm.fogColor[2] += 0.68 * f;
    outAtm.bloomStrength += 0.24 * f;
  }

  return {
    atmosphere: outAtm,
    fogRangeScale: Math.max(0.30, Math.min(1.10, fogRangeScale)),
    windDirX: effectBlend.dirX,
    windDirZ: effectBlend.dirZ,
    stormIntensity,
    lightningFlash,
    lightningRate,
    cloudCoverBoost,
    gravAurora,
    ashHaze,
    dustHaze,
    postTint,
    vignette,
    flight: {
      windX: effectBlend.dirX * windPush,
      windZ: effectBlend.dirZ * windPush,
      turbulence,
      buoyancy,
    },
    audio,
  };
}

// Compute analytical Rendezvous Hashing win probability + expected world coverage for each effect
// within its own layer (Fixed Regional Anomalies vs Slow-Drifting Moving Fronts).
export function computeEffectWorldStats(effects = REGISTERED_EFFECTS) {
  const stats = new Map();
  if (effects.length === 0) return stats;

  const eu1 = 1.0 / 2.65;
  const eu2 = 1.0 / 4.30;
  const avgCellSize = (EFFECT_CELL_SIZE_MIN + EFFECT_CELL_SIZE_MAX) * 0.5;

  const computeGroup = (group, occupancy, isDynamic) => {
    if (group.length === 0) return;
    const winShares = new Map();
    if (group.length === 1) {
      winShares.set(group[0].id, 1.0);
    } else {
      const steps = 240;
      let total = 0;
      for (let i = 0; i < group.length; i++) {
        const ri = Math.max(1e-6, group[i].rarity ?? 1.0);
        const h = ri / steps;
        let sum = 0;
        for (let s = 0; s <= steps; s++) {
          const t = s * h;
          let prod = 1.0;
          for (let j = 0; j < group.length; j++) {
            if (j === i) continue;
            const rj = Math.max(1e-6, group[j].rarity ?? 1.0);
            const p = t / rj;
            prod *= p < 1.0 ? p : 1.0;
          }
          const weight = (s === 0 || s === steps) ? 1 : (s % 2 === 1 ? 4 : 2);
          sum += weight * prod;
        }
        const prob = (sum * h / 3.0) / ri;
        winShares.set(group[i].id, prob);
        total += prob;
      }
      if (total > 0) {
        for (const [k, v] of winShares.entries()) winShares.set(k, v / total);
      }
    }

    for (const e of group) {
      const sMin = e.spatial.scaleMin;
      const sMax = Math.min(1.15, e.spatial.scaleMax);
      const span = sMax - sMin;
      const aspect = Math.max(1.0, e.spatial.aspectRatio ?? 1.0);
      const eR2 = sMin * sMin + 2.0 * sMin * span * eu1 + span * span * eu2;
      const areaInCells = (Math.PI * eR2) / aspect;
      const cellProb = occupancy * (winShares.get(e.id) ?? 0);
      const worldShare = 1.0 - Math.exp(-cellProb * areaInCells);
      stats.set(e.id, {
        isDynamic,
        layerOccupancy: occupancy,
        driftSpeedMin: isDynamic ? MOVING_DRIFT_SPEED_MIN : 0.0,
        driftSpeedMax: isDynamic ? MOVING_DRIFT_SPEED_MAX : 0.0,
        winShare: winShares.get(e.id) ?? 0,
        worldShare,
        minDiameterMeters: 2.0 * sMin * EFFECT_CELL_SIZE_MIN,
        maxDiameterMeters: 2.0 * sMax * EFFECT_CELL_SIZE_MAX,
        avgDiameterMeters: 2.0 * (sMin + span * eu1) * avgCellSize,
        avgWidthMeters: (2.0 * (sMin + span * eu1) * avgCellSize) / aspect,
        aspectRatio: aspect,
      });
    }
  };

  computeGroup(effects.filter((e) => !e.dynamic), STATIC_EFFECT_OCCUPANCY, false);
  computeGroup(effects.filter((e) => e.dynamic), MOVING_EFFECT_OCCUPANCY, true);
  return stats;
}
