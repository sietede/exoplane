// Exact CPU mirror of WGSL grounded 3D terrain SDF density + macro heightfield.
// Drives zero-memory 6-DOF sliding collision, safe spawning, structure placement,
// cave acoustics, and stateful SDF-aware creatures.

import { SEA_LEVEL } from '../config.js';
import { REGISTERED_BIOMES, evalBiomeBlend } from '../biomes/index.js';
import { fbm2D, ridged2D, fbm3D, noise3D } from '../seed.js';

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0.0, Math.min(1.0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3.0 - 2.0 * t);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function blendTerrainParams(blend) {
  const t0 = REGISTERED_BIOMES[blend.b0].terrain;
  const t1 = REGISTERED_BIOMES[blend.b1].terrain;
  const t2 = REGISTERED_BIOMES[blend.b2].terrain;
  const t3 = REGISTERED_BIOMES[blend.b3].terrain;
  const w0 = blend.w0, w1 = blend.w1, w2 = blend.w2, w3 = blend.w3;
  return {
    baseHeight:       t0.baseHeight * w0 + t1.baseHeight * w1 + t2.baseHeight * w2 + t3.baseHeight * w3,
    hillAmp:          t0.hillAmp * w0 + t1.hillAmp * w1 + t2.hillAmp * w2 + t3.hillAmp * w3,
    hillFreq:         t0.hillFreq * w0 + t1.hillFreq * w1 + t2.hillFreq * w2 + t3.hillFreq * w3,
    ridgeWeight:      t0.ridgeWeight * w0 + t1.ridgeWeight * w1 + t2.ridgeWeight * w2 + t3.ridgeWeight * w3,
    terraceStrength:  t0.terraceStrength * w0 + t1.terraceStrength * w1 + t2.terraceStrength * w2 + t3.terraceStrength * w3,
    spireStrength:    t0.spireStrength * w0 + t1.spireStrength * w1 + t2.spireStrength * w2 + t3.spireStrength * w3,
    overhangStrength: t0.overhangStrength * w0 + t1.overhangStrength * w1 + t2.overhangStrength * w2 + t3.overhangStrength * w3,
    archStrength:     t0.archStrength * w0 + t1.archStrength * w1 + t2.archStrength * w2 + t3.archStrength * w3,
    caveDensity:      t0.caveDensity * w0 + t1.caveDensity * w1 + t2.caveDensity * w2 + t3.caveDensity * w3,
    warpAmp:          t0.warpAmp * w0 + t1.warpAmp * w1 + t2.warpAmp * w2 + t3.warpAmp * w3,
  };
}

export function evalMacroHeightWithParams(x, z, tp, seed) {
  const f = tp.hillFreq;
  const smooth = fbm2D(x * f, z * f, (seed ^ 0x10293847) >>> 0, 4);
  const ridged = ridged2D(x * f * 1.15, z * f * 1.15, (seed ^ 0x56473829) >>> 0, 4) * 2.0 - 1.0;

  let h = lerp(smooth, ridged, tp.ridgeWeight) * tp.hillAmp + tp.baseHeight;

  // Smooth mesa/cliff step terracing
  if (tp.terraceStrength > 0.001) {
    const stepSize = 11.0;
    const scaled = h / stepSize;
    const base = Math.floor(scaled);
    const frac = scaled - base;
    const terraced = (base + smoothstep(0.18, 0.82, frac)) * stepSize;
    h = lerp(h, terraced, tp.terraceStrength * 0.72);
  }

  // Broad monumental anchored alien spires/buttes (zero needle spikes, zero floating islands)
  if (tp.spireStrength > 0.001) {
    const sp = ridged2D(x * 0.0064, z * 0.0064, (seed ^ 0x91827364) >>> 0, 3);
    const spMask = smoothstep(0.46, 0.96, sp);
    const spireRaw = spMask * spMask * 54.0 * tp.spireStrength;
    const spirePeak = spireRaw / (1.0 + spireRaw * 0.011);
    h += spirePeak;
  }

  return Math.max(-24.0, Math.min(126.0, h));
}

export function evalMacroHeight(x, z, seed) {
  const blend = evalBiomeBlend(x, z, seed);
  const tp = blendTerrainParams(blend);
  return { height: evalMacroHeightWithParams(x, z, tp, seed), blend, tp };
}

function smax(a, b, k) {
  const h = Math.max(k - Math.abs(a - b), 0.0) / k;
  return Math.max(a, b) + h * h * k * 0.25;
}

function smin(a, b, k) {
  const h = Math.max(k - Math.abs(a - b), 0.0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

// Grounded 3D volumetric terrain SDF: < 0 is solid rock, > 0 is open air.
// Exact mathematical mirror of evalDensityFull() in shaders/common.wgsl.js.
export function evalDensity(x, y, z, seed) {
  // Fast vertical bounds outside planetary crust
  if (y > 142.0) return y - 130.0;
  if (y < -44.0) return y + 36.0;

  const blend = evalBiomeBlend(x, z, seed);
  const tp = blendTerrainParams(blend);

  // Lateral 3D overhang warp (tapered envelope keeps all overhangs anchored to terrain)
  const rawMacroH = evalMacroHeightWithParams(x, z, tp, seed);
  const overhangEnv = smoothstep(-24.0, 6.0, y) * (1.0 - smoothstep(rawMacroH - 6.0, rawMacroH + 22.0, y));
  const wf = 0.018;
  const warpScale = tp.warpAmp * tp.overhangStrength * overhangEnv;
  const wx = x + fbm3D(x * wf, y * wf * 1.25, z * wf, (seed ^ 0xA1B2C3D4) >>> 0, 2) * warpScale;
  const wz = z + fbm3D(x * wf + 19.1, y * wf * 1.25, z * wf - 11.7, (seed ^ 0x4D3C2B1A) >>> 0, 2) * warpScale;

  const macroH = evalMacroHeightWithParams(wx, wz, tp, seed);
  let d = y - macroH;

  // Fine 3D cliff roughness & ledges (tapered cleanly above surface so no floating blobs appear)
  const detailEnv = 1.0 - smoothstep(macroH + 2.0, macroH + 14.0, y);
  d += fbm3D(x * 0.048, y * 0.065, z * 0.048, (seed ^ 0x33445566) >>> 0, 2) * 3.8 * detailEnv;

  // 3D Natural Rock Arches (smooth circular-section SDF; no cliff-parallel macroH cutoff so openings never seal into thin honeycomb membranes)
  if (tp.archStrength > 0.01 && y > -26.0 && y < macroH + 16.0) {
    const a1 = noise3D(x * 0.019, y * 0.026, z * 0.019, (seed ^ 0x778899AA) >>> 0);
    const a2 = noise3D(x * 0.019 + 13.4, y * 0.026, z * 0.019 - 7.9, (seed ^ 0xBBCCDDEE) >>> 0);
    const tube = Math.hypot(a1, a2);
    const radius = 0.25 * tp.archStrength;
    const archSdf = smin((radius - tube) * 32.0, y + 12.0, 6.0);
    if (archSdf > d - 7.0) {
      d = smax(d, archSdf, 7.0);
    }
  }

  // 3D Subterranean Cave & Tunnel Networks (smooth circular-section SDF with horizontal ceiling cap so cliff entrances open cleanly)
  if (tp.caveDensity > 0.01 && y > -38.0 && y < tp.baseHeight + 8.0 && y < macroH + 16.0) {
    const c1 = fbm3D(x * 0.018, y * 0.025, z * 0.018, (seed ^ 0x11223344) >>> 0, 2);
    const c2 = fbm3D(x * 0.018 - 23.5, y * 0.025 + 9.2, z * 0.018 + 17.8, (seed ^ 0x55667788) >>> 0, 2);
    const worm = Math.hypot(c1, c2);
    const radius = 0.22 * tp.caveDensity;
    const caveHi = tp.baseHeight - 2.0;
    const caveSdf = smin((radius - worm) * 32.0, Math.min(y + 32.0, caveHi - y), 6.0);
    if (caveSdf > d - 7.0) {
      d = smax(d, caveSdf, 7.0);
    }
  }

  // Bedrock floor guarantee (never clip under planetary crust)
  const bedrock = y + 36.0;
  d = Math.min(d, bedrock);

  return d;
}

// Compute unit surface normal via central differences
export function evalDensityNormal(x, y, z, seed, eps = 0.45) {
  const dx = evalDensity(x + eps, y, z, seed) - evalDensity(x - eps, y, z, seed);
  const dy = evalDensity(x, y + eps, z, seed) - evalDensity(x, y - eps, z, seed);
  const dz = evalDensity(x, y, z + eps, seed) - evalDensity(x, y, z - eps, seed);
  const len = Math.hypot(dx, dy, dz) || 1.0;
  return [dx / len, dy / len, dz / len];
}

// Estimate how enclosed by rock the player is (0 = open sky, 1 = deep cave) for acoustics & lighting
export function evalCaveEnclosure(x, y, z, seed) {
  const probes = [
    [0, 14, 0],
    [0, 28, 0],
    [14, 8, 0],
    [-14, 8, 0],
    [0, 8, 14],
    [0, 8, -14],
  ];
  let blocked = 0;
  for (let i = 0; i < probes.length; i++) {
    const p = probes[i];
    if (evalDensity(x + p[0], y + p[1], z + p[2], seed) < 1.0) {
      blocked += i < 2 ? 1.5 : 0.75;
    }
  }
  return Math.min(1.0, blocked / 5.5);
}

// Find the highest outdoor 3D terrain SDF surface Y at (x, z) using downward ray-march + bisection.
// Accounts for lateral overhang warp, 3D cliff roughness, arches, and caves (exact mirror of GPU SDF).
// Returns null if no air-to-rock transition is found in [-36, 142].
export function findSurfaceY(x, z, seed, macroHeightHint = null) {
  const approxH = macroHeightHint !== null ? macroHeightHint : evalMacroHeight(x, z, seed).height;
  let y = Math.min(140.0, Math.max(-24.0, approxH + 26.0));
  let d = evalDensity(x, y, z, seed);

  // Ensure starting sample is in open air (e.g. near tall warped spires)
  while (d <= 0.0 && y < 142.0) {
    y = Math.min(142.0, y + 6.0);
    d = evalDensity(x, y, z, seed);
  }
  if (d <= 0.0) return null;

  let prevY = y;
  while (y > -38.0) {
    prevY = y;
    const step = d > 12.0 ? Math.min(9.0, d * 0.45) : 3.0;
    y = Math.max(-38.0, y - step);
    d = evalDensity(x, y, z, seed);
    if (d <= 0.0) {
      // Bracketed [lo (solid), hi (air)] -> 7 bisection steps (~2.3 cm precision)
      let lo = y;
      let hi = prevY;
      for (let i = 0; i < 7; i++) {
        const mid = 0.5 * (lo + hi);
        if (evalDensity(x, mid, z, seed) <= 0.0) {
          lo = mid;
        } else {
          hi = mid;
        }
      }
      return 0.5 * (lo + hi);
    }
  }
  return null;
}

// Find a guaranteed open-air spawn point above (x, z) with a great view
export function findSafeSpawnY(x, z, seed) {
  const { height } = evalMacroHeight(x, z, seed);
  let y = Math.max(22.0, Math.max(SEA_LEVEL, height) + 24.0);
  for (let iter = 0; iter < 40; iter++) {
    if (evalDensity(x, y, z, seed) > 10.0 && evalDensity(x, y - 5.0, z, seed) > 4.0) {
      return y;
    }
    y += 5.0;
  }
  return y;
}
