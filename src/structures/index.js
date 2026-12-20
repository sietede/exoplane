// Isolated Procedural Structure & Landmark Registry + Sparse Deterministic POI Grid.
// Biomes reference structure IDs in their `structures` array. Structures spawn cleanly
// grounded on the terrain SDF and render through the shared instances GPU pipeline.

import { MeshBuilder, ANIM_MODE } from '../world/mesh-handle.js';
import { STRUCTURE_CELL_SIZE } from '../config.js';
import { hash2i, hashToFloat01 } from '../seed.js';
import { REGISTERED_BIOMES, evalBiomeBlend } from '../biomes/index.js';
import { evalMacroHeight, evalDensity } from '../world/density.js';

function buildAlienObelisk() {
  const m = new MeshBuilder();
  // Stepped alien monolith with glowing vertical energy core
  m.addPrism(0, -1.5, 0, 1.4, 3.0, 1.4, 4, 0, 0, 0.2, 0.05, 0.0);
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
  // Giant twin-spire prismatic cathedral crystal
  m.addPrism(0.0, -2.0, 0.0, 1.6, 15.0, 1.4, 6, 0.6, 0.2, 1.0, 0.35, 0.0);
  m.addPrism(1.6, -1.5, 0.8, 1.1, 10.2, 1.0, 6, 1.8, 0.9, 1.0, 0.30, 0.0);
  m.addPrism(-1.5, -1.5, -0.7, 1.0, 9.4, 1.0, 6, -1.5, -0.9, 1.0, 0.30, 0.0);
  return m.build();
}

export function registerAllStructures(meshRegistry) {
  meshRegistry.register('alienObelisk',    ANIM_MODE.STATIC, buildAlienObelisk);
  meshRegistry.register('stoneRing',       ANIM_MODE.STATIC, buildStoneRing);
  meshRegistry.register('crystalMonolith', ANIM_MODE.STATIC, buildCrystalMonolith);
}

// Evaluate nearby sparse deterministic landmarks around the player (zero permanent memory)
export function gatherNearbyStructures(playerWorldX, playerWorldZ, radiusMeters, seed, meshRegistry) {
  const minCellX = Math.floor((playerWorldX - radiusMeters) / STRUCTURE_CELL_SIZE);
  const maxCellX = Math.floor((playerWorldX + radiusMeters) / STRUCTURE_CELL_SIZE);
  const minCellZ = Math.floor((playerWorldZ - radiusMeters) / STRUCTURE_CELL_SIZE);
  const maxCellZ = Math.floor((playerWorldZ + radiusMeters) / STRUCTURE_CELL_SIZE);

  const out = [];
  for (let cz = minCellZ; cz <= maxCellZ; cz++) {
    for (let cx = minCellX; cx <= maxCellX; cx++) {
      const hExist = hash2i(cx, cz, (seed ^ 0x6C8E9CF5) >>> 0);
      if (hashToFloat01(hExist) > 0.34) continue; // Sparse majestic landmarks

      const hX = hash2i(cx, cz, (seed ^ 0x2B4A6C8E) >>> 0);
      const hZ = hash2i(cx, cz, (seed ^ 0x9F1D3B5A) >>> 0);
      const wx = (cx + 0.2 + 0.6 * hashToFloat01(hX)) * STRUCTURE_CELL_SIZE;
      const wz = (cz + 0.2 + 0.6 * hashToFloat01(hZ)) * STRUCTURE_CELL_SIZE;

      const ddx = wx - playerWorldX;
      const ddz = wz - playerWorldZ;
      if (ddx * ddx + ddz * ddz > radiusMeters * radiusMeters) continue;

      const blend = evalBiomeBlend(wx, wz, seed);
      const biome = REGISTERED_BIOMES[blend.b0];
      const candidates = biome.structures || [];
      if (candidates.length === 0) continue;

      const hPick = hash2i(cx, cz, (seed ^ 0x4488CC22) >>> 0);
      const spec = candidates[hPick % candidates.length];
      const handle = meshRegistry.get(spec.id);
      if (!handle) continue;

      // Ground cleanly on macro surface (and confirm solid rock directly beneath)
      const { height } = evalMacroHeight(wx, wz, seed);
      let wy = height - 0.8;
      if (evalDensity(wx, wy + 2.5, wz, seed) < -2.0) {
        wy += 3.0;
      }

      const hRot = hash2i(cx, cz, (seed ^ 0x1A2B3C4D) >>> 0);
      const hScale = hash2i(cx, cz, (seed ^ 0x5E6F7A8B) >>> 0);
      const yaw = hashToFloat01(hRot) * Math.PI * 2;
      const scale = 0.85 + hashToFloat01(hScale) * 0.65;

      out.push({
        meshId: handle.meshId,
        animMode: handle.animMode,
        wx, wy, wz,
        scale,
        yaw,
        pitch: 0.0,
        phase: hashToFloat01(hPick) * 6.28,
        orbitRadius: 0,
        color: spec.colorB, // Emissive accent tint
        glow: spec.glow ?? 2.0,
      });
    }
  }
  return out;
}
