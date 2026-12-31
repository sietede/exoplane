// Entity Registry & Hybrid Stateful Creature Simulator.
// To add a new animal/entity: create src/entities/<name>.js and add it to REGISTERED_ENTITIES.
// Layer 1 (GPU-ambient) scatters thousands of instances in chunk-scatter.wgsl.js.
// Layer 2 (CPU-stateful below) simulates a fixed pool of SDF-aware creatures around the player.

import { SEA_LEVEL } from '../config.js';
import jellyFloater from './jelly-floater.js';
import skyRay from './sky-ray.js';
import crystalMoth from './crystal-moth.js';
import sporeMote from './spore-mote.js';
import tideGlider from './tide-glider.js';
import reefSwimmer from './reef-swimmer.js';
import astralSpindle from './astral-spindle.js';
import arcWisp from './arc-wisp.js';
import ashDrifter from './ash-drifter.js';
import dustWisp from './dust-wisp.js';
import cinderEmber from './cinder-ember.js';
import voltaicBolt from './voltaic-bolt.js';
import skyLeviathan from './sky-leviathan.js';
import ribbonWyrm from './ribbon-wyrm.js';
import prismKite from './prism-kite.js';
import lanternScarab from './lantern-scarab.js';
import aeroNautilus from './aero-nautilus.js';
import plumeGlider from './plume-glider.js';
import abyssalEel from './abyssal-eel.js';
import reefMedusa from './reef-medusa.js';
import gossamerSprite from './gossamer-sprite.js';

import { REGISTERED_BIOMES, evalBiomeBlend } from '../biomes/index.js';
import { REGISTERED_EFFECTS, evalEffectBlend } from '../effects/index.js';
import { ecologyResolver } from '../ecology/index.js';
import { evalDensity, evalDensityNormal, evalMacroHeight } from '../world/density.js';

export const REGISTERED_ENTITIES = [
  jellyFloater,
  skyRay,
  crystalMoth,
  sporeMote,
  tideGlider,
  reefSwimmer,
  astralSpindle,
  arcWisp,
  ashDrifter,
  dustWisp,
  cinderEmber,
  voltaicBolt,
  skyLeviathan,
  ribbonWyrm,
  prismKite,
  lanternScarab,
  aeroNautilus,
  plumeGlider,
  abyssalEel,
  reefMedusa,
  gossamerSprite,
];

const ENTITY_MAP = new Map(REGISTERED_ENTITIES.map((e) => [e.id, e]));

export function registerAllEntities(meshRegistry) {
  for (const ent of REGISTERED_ENTITIES) {
    const cullBack = ent.id === 'sporeMote' || ent.id === 'cinderEmber';
    meshRegistry.register(ent.id, ent.ambientAnimMode, () => ent.buildMesh(), { cullBack });
  }
}

function smoothstep01(edge0, edge1, x) {
  const t = Math.max(0.0, Math.min(1.0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3.0 - 2.0 * t);
}

export class StatefulEntityPool {
  constructor(meshRegistry, maxCount = 20) {
    this.meshRegistry = meshRegistry;
    this.maxCount = maxCount;
    this.entities = [];
    this.fogEnd = 340.0;
    this.spawnMinRadius = 315.0;
    this.spawnRadius = 348.0;
    this.despawnRadius = 382.0;
    this._initialized = false;
  }

  resize(maxCount) {
    this.maxCount = maxCount;
    if (this.entities.length > maxCount) {
      this.entities.length = maxCount;
    }
  }

  clear() {
    this.entities.length = 0;
    this._initialized = false;
  }

  _updateHorizonRadii(instanceEnd, voxelEdge = null) {
    const effRange = Math.max(240.0, instanceEnd || 650.0);
    const effNear = Math.max(160.0, voxelEdge || effRange * 0.5);
    this.fogEnd = effRange;
    this.voxelEdge = effNear;
    // Live-spawn ring sits strictly outside instances.wgsl.js's 1.00 * instanceEnd zero-alpha dissolve cutoff
    // so flying creatures & Astral Spindles always enter completely invisible and dissolve in smoothly.
    this.spawnMinRadius = effRange * 1.01;
    this.spawnRadius = effRange * 1.07;
    this.despawnRadius = effRange * 1.14;
    this.rearDespawnRadius = Math.max(effNear * 0.85, effRange * 0.45);
  }

  _spawnOne(playerX, playerY, playerZ, seed, forwardDir = null, initial = false, time = 0.0) {
    let ang;
    let dist;
    if (initial) {
      // Initial world populate on load/teleport: bias 75% into forward vista from near sky out to 2x distance
      if (forwardDir && Math.random() < 0.75) {
        const baseAng = Math.atan2(forwardDir[2], forwardDir[0]);
        ang = baseAng + (Math.random() - 0.5) * 2.55;
      } else {
        ang = Math.random() * Math.PI * 2;
      }
      const minD = Math.min(82.0, this.voxelEdge * 0.30);
      const maxD = this.fogEnd * 0.90;
      dist = minD + Math.random() * Math.max(20.0, maxD - minD);
    } else {
      // Live flight recycling: ALWAYS spawn outside the 2x dissolve rim, strongly biased into the forward cone
      if (forwardDir && Math.random() < 0.86) {
        const baseAng = Math.atan2(forwardDir[2], forwardDir[0]);
        ang = baseAng + (Math.random() - 0.5) * 1.95;
      } else {
        ang = Math.random() * Math.PI * 2;
      }
      dist = this.spawnMinRadius + Math.random() * (this.spawnRadius - this.spawnMinRadius);
    }

    const wx = playerX + Math.cos(ang) * dist;
    const wz = playerZ + Math.sin(ang) * dist;

    const blend = evalBiomeBlend(wx, wz, seed);
    const biome = REGISTERED_BIOMES[blend.b0];
    const effBlend = evalEffectBlend(wx, wz, seed, time);

    // Combine biome creatures (resolved deterministically per-region or per-seed) + biome-independent regional effect creatures
    ecologyResolver.setSeed(seed);
    const biomeCritters = biome.compatible
      ? ecologyResolver.getStatefulCrittersAt(biome, wx, wz)
      : (biome.statefulEntities || []);
    const choices = [];
    for (const c of biomeCritters) {
      choices.push({ spec: c, weight: c.weight ?? 1.0, fromEffect: false });
    }
    const effSlots = [
      [effBlend.e0, effBlend.w0],
      [effBlend.e1, effBlend.w1],
    ];
    for (let i = 0; i < effSlots.length; i++) {
      const [ei, ew] = effSlots[i];
      if (ei < 0 || ew < 0.20) continue;
      const eff = REGISTERED_EFFECTS[ei];
      for (const c of (eff.statefulEntities || [])) {
        // Cap colossal Astral Spindles so processions feel majestic across the 2x vista without overcrowding
        if (c.id === 'astralSpindle') {
          let spindleCount = 0;
          for (const existing of this.entities) {
            if (existing.plugin.id === 'astralSpindle') spindleCount++;
          }
          if (spindleCount >= 8) continue;
        }
        choices.push({ spec: c, weight: (c.weight ?? 1.0) * ew * 2.8, fromEffect: true });
      }
    }
    if (choices.length === 0) return null;

    // Weighted pick across biome + active regional effect creatures
    let totalW = 0;
    for (const c of choices) totalW += c.weight;
    let r = Math.random() * totalW;
    let picked = choices[0];
    for (const c of choices) {
      r -= c.weight;
      if (r <= 0) { picked = c; break; }
    }
    const spec = picked.spec;

    const plugin = ENTITY_MAP.get(spec.id);
    const handle = this.meshRegistry.get(spec.id);
    if (!plugin || !handle || !plugin.updateStateful) return null;

    // For initial spawns of colossal creatures, keep them gracefully distant so none start right in front of the nose
    let spawnX = wx;
    let spawnZ = wz;
    const isGiant = plugin.id === 'astralSpindle' || plugin.id === 'skyLeviathan';
    if (initial && isGiant && dist < this.voxelEdge * 0.44) {
      const pushDist = this.voxelEdge * 0.48 + Math.random() * (this.fogEnd * 0.85 - this.voxelEdge * 0.48);
      spawnX = playerX + Math.cos(ang) * pushDist;
      spawnZ = playerZ + Math.sin(ang) * pushDist;
    }

    const { height } = evalMacroHeight(spawnX, spawnZ, seed);
    let wy;
    if (plugin.habitat === 'water') {
      if (height > SEA_LEVEL - 2.6) return null;
      const maxDepth = Math.min(6.5, (SEA_LEVEL - height) * 0.65);
      wy = SEA_LEVEL - (1.4 + Math.random() * Math.max(0.6, maxDepth - 1.4));
      if (evalDensity(spawnX, wy, spawnZ, seed) < 2.2) {
        wy = SEA_LEVEL - 1.5;
        if (evalDensity(spawnX, wy, spawnZ, seed) < 2.0) return null;
      }
    } else {
      const floorY = Math.max(height, SEA_LEVEL);
      const isColossal = plugin.id === 'astralSpindle';
      const isLeviathan = plugin.id === 'skyLeviathan';
      wy = isColossal
        ? floorY + 32.0 + Math.random() * 30.0
        : isLeviathan
          ? floorY + 22.0 + Math.random() * 26.0
          : floorY + 10.0 + Math.random() * 24.0;
      const minClear = isColossal ? 12.0 : isLeviathan ? 8.0 : 4.5;
      for (let tries = 0; tries < 6 && evalDensity(spawnX, wy, spawnZ, seed) < minClear; tries++) {
        wy += 8.0;
      }
      if (evalDensity(spawnX, wy, spawnZ, seed) < minClear) return null;
    }

    const mixT = Math.random();
    const color = [
      spec.colorA[0] + (spec.colorB[0] - spec.colorA[0]) * mixT,
      spec.colorA[1] + (spec.colorB[1] - spec.colorA[1]) * mixT,
      spec.colorA[2] + (spec.colorB[2] - spec.colorA[2]) * mixT,
    ];

    const ent = {
      plugin,
      meshId: handle.meshId,
      animMode: plugin.statefulAnimMode,
      wx: spawnX,
      wy,
      wz: spawnZ,
      vx: 0, vy: 0, vz: 0,
      yaw: Math.random() * Math.PI * 2,
      pitch: 0,
      scale: 1.0,
      baseScale: 1.0,
      age: initial ? 5.0 : 0.0,
      speed: 5.0,
      phase: Math.random() * Math.PI * 2,
      orbitRadius: 0,
      color,
      glow: spec.glow ?? 1.8,
    };

    if (plugin.initStateful) {
      plugin.initStateful(ent, Math.random, {
        effectDirX: effBlend.dirX,
        effectDirZ: effBlend.dirZ,
      });
    }
    ent.baseScale = ent.scale;
    // Live spawns begin outside the 2x dissolve boundary so they glide into view smoothly
    if (!initial) {
      ent.scale = ent.baseScale * 0.01;
    }
    return ent;
  }

  update(dt, time, playerX, playerY, playerZ, seed, forwardDir = null, instanceEnd = 650.0, voxelEdge = null) {
    this._updateHorizonRadii(instanceEnd, voxelEdge);

    const env = {
      time,
      evalDensity: (x, y, z) => evalDensity(x, y, z, seed),
      evalNormal: (x, y, z) => evalDensityNormal(x, y, z, seed, 0.7),
    };

    // Populate initial flock once around spawn so the sky feels alive immediately across near and far hills
    if (!this._initialized) {
      this._initialized = true;
      for (let i = 0; i < this.maxCount; i++) {
        const ent = this._spawnOne(playerX, playerY, playerZ, seed, forwardDir, true, time);
        if (ent) this.entities.push(ent);
      }
    }

    const fLen = forwardDir ? Math.hypot(forwardDir[0], forwardDir[2]) : 0.0;
    const fx = fLen > 0.05 ? forwardDir[0] / fLen : 0.0;
    const fz = fLen > 0.05 ? forwardDir[2] / fLen : 0.0;

    const despawnSq = this.despawnRadius * this.despawnRadius;
    const rearDespawnSq = this.rearDespawnRadius * this.rearDespawnRadius;
    const edgeFadeStart = this.fogEnd * 1.00;
    for (let i = this.entities.length - 1; i >= 0; i--) {
      const e = this.entities[i];
      e.age += dt;
      e.plugin.updateStateful(e, dt, env);
      const dx = e.wx - playerX;
      const dz = e.wz - playerZ;
      const dSq = dx * dx + dz * dz;
      const dist = Math.sqrt(dSq);
      // Recycle either past the 2x outer ring OR well behind the camera (strictly outside frustum, invisible!)
      const behindOffscreen = fLen > 0.05 && dSq > rearDespawnSq && ((dx * fx + dz * fz) / Math.max(dist, 1.0)) < -0.35;
      if (dSq > despawnSq || behindOffscreen) {
        const replacement = this._spawnOne(playerX, playerY, playerZ, seed, forwardDir, false, time);
        if (replacement) {
          this.entities[i] = replacement;
        } else {
          this.entities.splice(i, 1);
        }
      } else {
        // Gentle safety ramp completes outside visible dissolve rim; full scale across all clear sky
        const ageFade = smoothstep01(0.0, 1.2, e.age);
        const edgeFade = 1.0 - smoothstep01(edgeFadeStart, this.despawnRadius, dist);
        e.scale = Math.max(0.001, e.baseScale * ageFade * edgeFade);
      }
    }

    // Gently top up pool strictly in the horizon mist ring if quality preset increased or a slot was skipped
    let spawned = 0;
    while (this.entities.length < this.maxCount && spawned < 2) {
      const ent = this._spawnOne(playerX, playerY, playerZ, seed, forwardDir, false, time);
      if (ent) this.entities.push(ent);
      spawned++;
    }
  }
}
