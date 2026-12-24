// Deterministic seed-driven celestial system based on a rotating player planet:
// The player's planet spins around a seed-derived celestial pole (`spinAxis`), rotating the
// entire celestial sphere (stars, nebula, sun(s), distant planets, and deep-sky objects)
// rigidly together. Distant giant planets and spiral galaxies stay pinned to the background
// stars, while smaller moons and comets share the planetary rotation plus slow multi-day drift.

import { MAX_SUNS, MAX_MOONS, DAY_CYCLE_DEFAULT_SECONDS } from './config.js';
import { pcg32, hashToFloat01 } from './seed.js';

export const SUN_SLOTS = Math.max(1, MAX_SUNS);
export const MOON_SLOTS = Math.max(1, MAX_MOONS);

// CelestialUniforms byte layout (all vec4-aligned, exact match to WGSL CelestialUniforms):
//   counts:     vec4<u32>   (16 B)
//   env:        vec4<f32>   (16 B)
//   celInvRow0: vec4<f32>   (16 B)  // xyz = row 0 of world->celestial 3x3 rotation matrix
//   celInvRow1: vec4<f32>   (16 B)  // xyz = row 1 of world->celestial 3x3 rotation matrix
//   celInvRow2: vec4<f32>   (16 B)  // xyz = row 2 of world->celestial 3x3 rotation matrix
//   suns:       SUN_SLOTS  * 32 B (2 * vec4<f32> each)
//   moons:      MOON_SLOTS * 112 B (7 * vec4<f32> each)
export const CELESTIAL_BUFFER_BYTES = 80 + SUN_SLOTS * 32 + MOON_SLOTS * 112;

const TWO_PI = Math.PI * 2.0;

// 8 distinct non-sun celestial object archetypes (2 original + 6 new):
// Only Ringed Gas Giants carry planetary rings; moons are ringless.
export const CELESTIAL_TYPES = [
  { id: 0, key: 'ringed_giant',  label: 'Ringed Giant',  depthLayer: 2, deepSky: false },
  { id: 1, key: 'rocky_moon',    label: 'Cratered Moon', depthLayer: 3, deepSky: false },
  { id: 2, key: 'ocean_world',   label: 'Ocean World',   depthLayer: 2, deepSky: false },
  { id: 3, key: 'volcanic_moon', label: 'Volcanic Moon', depthLayer: 3, deepSky: false },
  { id: 4, key: 'ice_moon',      label: 'Ice Moon',      depthLayer: 3, deepSky: false },
  { id: 5, key: 'storm_giant',   label: 'Storm Giant',   depthLayer: 2, deepSky: false },
  { id: 6, key: 'comet',         label: 'Great Comet',   depthLayer: 1, deepSky: true  },
  { id: 7, key: 'spiral_galaxy', label: 'Spiral Galaxy', depthLayer: 0, deepSky: true  },
];

// Star spectral palettes (linear RGB tints)
const SUN_PALETTES = [
  [1.00, 0.90, 0.72], // warm golden star
  [1.00, 0.74, 0.48], // amber-orange dwarf
  [0.98, 0.96, 0.92], // crisp ivory star
  [0.82, 0.94, 1.00], // pale cyan-white star
  [1.00, 0.80, 0.88], // rose-peach alien star
];

// Type 0 — Ringed gas giant palettes: [bandA, bandB, ringAlbedo]
const GAS_GIANT_PALETTES = [
  [[0.36, 0.30, 0.48], [0.78, 0.60, 0.48], [0.96, 0.88, 0.76]], // ochre-violet (classic)
  [[0.20, 0.38, 0.52], [0.58, 0.80, 0.76], [0.82, 0.94, 0.96]], // glacial teal-cyan
  [[0.46, 0.24, 0.34], [0.84, 0.54, 0.42], [0.94, 0.80, 0.72]], // crimson-amber storm
  [[0.28, 0.34, 0.54], [0.68, 0.64, 0.86], [0.88, 0.86, 0.96]], // lavender-cobalt
];

// Type 1 — Cratered rocky moon palettes: [mariaDark, highlandLight, ejectaRim]
const ROCKY_MOON_PALETTES = [
  [[0.44, 0.48, 0.56], [0.84, 0.87, 0.92], [0.94, 0.96, 1.00]], // silvery lunar regolith
  [[0.46, 0.36, 0.32], [0.82, 0.70, 0.60], [0.94, 0.84, 0.74]], // dusty sandstone
  [[0.30, 0.44, 0.42], [0.68, 0.82, 0.76], [0.82, 0.94, 0.90]], // pale jade-slate
  [[0.38, 0.32, 0.48], [0.74, 0.68, 0.84], [0.88, 0.84, 0.96]], // amethyst craterland
];

// Type 2 — Ocean & cloud exoplanet palettes: [deepOcean, continentLand, atmosphereTint]
const OCEAN_WORLD_PALETTES = [
  [[0.06, 0.20, 0.46], [0.24, 0.48, 0.26], [0.42, 0.78, 1.00]], // terran sapphire-emerald
  [[0.05, 0.28, 0.40], [0.58, 0.44, 0.26], [0.46, 0.88, 0.94]], // turquoise archipelago
  [[0.10, 0.14, 0.42], [0.34, 0.44, 0.50], [0.58, 0.72, 1.00]], // indigo-sage twin
  [[0.05, 0.24, 0.36], [0.46, 0.52, 0.24], [0.50, 0.84, 0.98]], // emerald-savanna super-earth
];

// Type 3 — Volcanic / magma moon palettes: [basaltCrust, scorchedHighland, moltenLava]
const VOLCANIC_MOON_PALETTES = [
  [[0.14, 0.12, 0.14], [0.42, 0.26, 0.20], [1.00, 0.36, 0.06]], // obsidian & molten orange
  [[0.20, 0.18, 0.12], [0.72, 0.58, 0.22], [1.00, 0.28, 0.05]], // Io sulfur & crimson calderas
  [[0.13, 0.14, 0.20], [0.34, 0.26, 0.38], [1.00, 0.26, 0.30]], // cinder & magenta-ember rift
];

// Type 4 — Glacial cracked ice moon palettes: [iceBase, frostHighlight, tectonicRift]
const ICE_MOON_PALETTES = [
  [[0.76, 0.86, 0.96], [0.95, 0.98, 1.00], [0.20, 0.48, 0.76]], // Europa sapphire rifts
  [[0.76, 0.80, 0.86], [0.96, 0.94, 0.92], [0.56, 0.32, 0.24]], // Europa rust-brine lineae
  [[0.64, 0.84, 0.94], [0.92, 0.98, 1.00], [0.14, 0.56, 0.74]], // Enceladus cyan tiger-stripes
];

// Type 5 — Unringed storm giant palettes: [deepBelt, lightBelt, vortexEye]
const STORM_GIANT_PALETTES = [
  [[0.10, 0.22, 0.56], [0.38, 0.72, 0.96], [0.84, 0.96, 1.00]], // deep azure Neptune
  [[0.54, 0.28, 0.16], [0.90, 0.78, 0.60], [0.84, 0.22, 0.14]], // Jovian amber & red vortex
  [[0.09, 0.34, 0.32], [0.46, 0.84, 0.72], [0.96, 0.92, 0.70]], // emerald methane giant
  [[0.22, 0.14, 0.44], [0.64, 0.50, 0.88], [0.98, 0.74, 0.86]], // royal amethyst storm
];

// Type 6 — Great comet palettes: [comaCore, dustTail, ionTail]
const COMET_PALETTES = [
  [[0.88, 0.96, 1.00], [1.00, 0.90, 0.72], [0.32, 0.76, 1.00]], // Hale-Bopp golden dust + cyan ion
  [[0.78, 1.00, 0.92], [0.94, 0.92, 0.80], [0.24, 0.94, 0.78]], // emerald-cyan coma & ion
  [[1.00, 0.94, 0.86], [1.00, 0.78, 0.68], [0.52, 0.68, 1.00]], // rose-gold dust + cobalt ion
];

// Type 7 — Tilted spiral galaxy palettes: [warmBulge, spiralArms, h2Knots]
const SPIRAL_GALAXY_PALETTES = [
  [[1.00, 0.88, 0.68], [0.64, 0.80, 1.00], [0.98, 0.46, 0.72]], // Andromeda gold + sapphire + rose
  [[0.98, 0.90, 0.80], [0.46, 0.84, 0.98], [0.82, 0.46, 1.00]], // Whirlpool cyan + violet
  [[1.00, 0.82, 0.56], [0.62, 0.90, 0.88], [0.40, 0.96, 0.84]], // Sombrero amber + aqua
];

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function lerp3(a, b, t) {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

function normalize3(x, y, z) {
  const len = Math.hypot(x, y, z) || 1.0;
  return [x / len, y / len, z / len];
}

function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

// Shortest signed angular distance on circle in [-pi, pi]
function angleDiff(a, b) {
  let d = (a - b) % TWO_PI;
  if (d > Math.PI) d -= TWO_PI;
  if (d < -Math.PI) d += TWO_PI;
  return d;
}

// Rodrigues 3x3 rotation matrix around unit axis `k` by angle `a` (returns 3 row vectors).
function axisAngleMat3(k, a) {
  const c = Math.cos(a);
  const s = Math.sin(a);
  const t = 1.0 - c;
  const kx = k[0], ky = k[1], kz = k[2];
  return [
    [t * kx * kx + c,      t * kx * ky - s * kz, t * kx * kz + s * ky],
    [t * kx * ky + s * kz, t * ky * ky + c,      t * ky * kz - s * kx],
    [t * kx * kz - s * ky, t * ky * kz + s * kx, t * kz * kz + c],
  ];
}

function mulMat3Vec3(m, v) {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
  ];
}

function transposeMat3(m) {
  return [
    [m[0][0], m[1][0], m[2][0]],
    [m[0][1], m[1][1], m[2][1]],
    [m[0][2], m[1][2], m[2][2]],
  ];
}

// Independent index-keyed PRNG helper so changing MAX_SUNS/MAX_MOONS preserves earlier body indices.
function bodyRand(seed, salt, bodyIdx, channel) {
  let h = (seed >>> 0) ^ (salt >>> 0);
  h = pcg32(h ^ Math.imul((bodyIdx + 1) | 0, 374761393));
  h = pcg32(h ^ Math.imul((channel + 1) | 0, 668265263));
  return hashToFloat01(h);
}

// Convert right ascension `ra` and declination `dec` in the planet's celestial basis (e0, e1, spinAxis)
// into a unit 3D direction in the stationary celestial sphere frame.
function celRaDecToVec(ra, dec, e0, e1, spinAxis) {
  const cd = Math.cos(dec);
  const sd = Math.sin(dec);
  const cr = Math.cos(ra);
  const sr = Math.sin(ra);
  return normalize3(
    cd * (cr * e0[0] + sr * e1[0]) + sd * spinAxis[0],
    cd * (cr * e0[1] + sr * e1[1]) + sd * spinAxis[1],
    cd * (cr * e0[2] + sr * e1[2]) + sd * spinAxis[2]
  );
}

function pickSunCount(seed) {
  if (MAX_SUNS <= 0) return 0;
  if (MAX_SUNS === 1) return 1;
  const r = bodyRand(seed, 0x51A001, 0, 0);
  if (r < 0.56) return 1;
  if (MAX_SUNS === 2) return 2;
  if (r < 0.86) return 2;
  return 3 + Math.floor(((r - 0.86) / 0.14) * (MAX_SUNS - 2));
}

function pickMoonCount(seed) {
  if (MAX_MOONS <= 0) return 0;
  const r = bodyRand(seed, 0x60A002, 0, 0);
  if (MAX_MOONS === 1) {
    // ~82% worlds have 1 non-sun celestial object; ~18% are darker starlit worlds
    return r < 0.18 ? 0 : 1;
  }
  // For MAX_MOONS = 2: ~10% starlit/none, ~40% single object, ~50% pair of distinct objects
  if (MAX_MOONS === 2) {
    if (r < 0.10) return 0;
    return r < 0.50 ? 1 : 2;
  }
  if (r < 0.10) return 0;
  const span = (r - 0.10) / 0.90;
  return 1 + Math.min(MAX_MOONS - 1, Math.floor(span * MAX_MOONS));
}

// Compute a Saturn-style fixed ringNormal in celestial space so both the viewing ellipse
// (`|dot(ringNormal, -celDir)| in [0.34, 0.52]`) and solar illumination angle
// (`dot(ringNormal, sunCelDir) in [0.18, 0.36]`) stay crisp and constant as the planet rotates.
function buildCelestialRingNormal(celDir, sunCelDir, rand0, rand1) {
  const uDir = celDir;
  if (!sunCelDir) {
    const refUp = Math.abs(uDir[1]) > 0.94 ? [1.0, 0.0, 0.0] : [0.0, 1.0, 0.0];
    const rRight = normalize3(...cross3(refUp, uDir));
    const rUp = normalize3(...cross3(uDir, rRight));
    const tiltR = lerp(-0.42, 0.42, rand0);
    const tiltF = lerp(0.34, 0.52, rand1);
    return normalize3(
      rUp[0] * 0.84 + rRight[0] * tiltR - uDir[0] * tiltF,
      rUp[1] * 0.84 + rRight[1] * tiltR - uDir[1] * tiltF,
      rUp[2] * 0.84 + rRight[2] * tiltR - uDir[2] * tiltF
    );
  }

  const cosPsi = dot3(uDir, sunCelDir);
  const sPerpRaw = [
    sunCelDir[0] - uDir[0] * cosPsi,
    sunCelDir[1] - uDir[1] * cosPsi,
    sunCelDir[2] - uDir[2] * cosPsi,
  ];
  const sinPsi = Math.hypot(sPerpRaw[0], sPerpRaw[1], sPerpRaw[2]);

  if (sinPsi < 0.12) {
    const refUp = Math.abs(uDir[1]) > 0.94 ? [1.0, 0.0, 0.0] : [0.0, 1.0, 0.0];
    const u1 = normalize3(...cross3(refUp, uDir));
    const u2 = normalize3(...cross3(uDir, u1));
    const a = -lerp(0.36, 0.52, rand0);
    const ang = rand1 * TWO_PI;
    const rem = Math.sqrt(Math.max(0.05, 1.0 - a * a));
    return normalize3(
      a * uDir[0] + rem * (Math.cos(ang) * u1[0] + Math.sin(ang) * u2[0]),
      a * uDir[1] + rem * (Math.cos(ang) * u1[1] + Math.sin(ang) * u2[1]),
      a * uDir[2] + rem * (Math.cos(ang) * u1[2] + Math.sin(ang) * u2[2])
    );
  }

  const uSunPerp = [sPerpRaw[0] / sinPsi, sPerpRaw[1] / sinPsi, sPerpRaw[2] / sinPsi];
  const uBinorm = normalize3(...cross3(uDir, uSunPerp));

  const a = -lerp(0.34, 0.52, rand0);
  const targetSunSide = lerp(0.18, 0.36, rand1);
  const maxB = Math.sqrt(Math.max(0.04, 0.94 - a * a));
  const b = clamp((targetSunSide - a * cosPsi) / sinPsi, -maxB, maxB);
  const cSign = rand1 < 0.5 ? 1.0 : -1.0;
  const c = cSign * Math.sqrt(Math.max(0.06, 1.0 - a * a - b * b));

  return normalize3(
    a * uDir[0] + b * uSunPerp[0] + c * uBinorm[0],
    a * uDir[1] + b * uSunPerp[1] + c * uBinorm[1],
    a * uDir[2] + b * uSunPerp[2] + c * uBinorm[2]
  );
}

// Build a tilted axis/plane normal in celestial space with opening angle `dot(n, -celDir) in [minOpen, maxOpen]`
// and full 360-deg sky roll orientation (used for tilted spiral galaxies & planetary spin poles).
function buildTiltedPlaneNormal(celDir, minOpen, maxOpen, rand0, rand1) {
  const refUp = Math.abs(celDir[1]) > 0.94 ? [1.0, 0.0, 0.0] : [0.0, 1.0, 0.0];
  const u1 = normalize3(...cross3(refUp, celDir));
  const u2 = normalize3(...cross3(celDir, u1));
  const open = lerp(minOpen, maxOpen, rand0);
  const roll = rand1 * TWO_PI;
  const rem = Math.sqrt(Math.max(0.05, 1.0 - open * open));
  return normalize3(
    -open * celDir[0] + rem * (Math.cos(roll) * u1[0] + Math.sin(roll) * u2[0]),
    -open * celDir[1] + rem * (Math.cos(roll) * u1[1] + Math.sin(roll) * u2[1]),
    -open * celDir[2] + rem * (Math.cos(roll) * u1[2] + Math.sin(roll) * u2[2])
  );
}

function jitterColor(raw, jitter, lo = 0.04, hi = 1.0) {
  return [
    clamp(raw[0] + jitter, lo, hi),
    clamp(raw[1] - jitter * 0.35, lo, hi),
    clamp(raw[2] - jitter * 0.85, lo, hi),
  ];
}

// Select a distinct archetype from the 8 celestial object types.
// Guarantees no duplicate types in the same sky and ensures multi-object skies always include
// at least one solid world (not two deep-sky-only objects together).
function pickCelestialType(seed, j, usedTypeIds, hasDeepSky) {
  const candidates = CELESTIAL_TYPES.filter((t) => {
    if (usedTypeIds.has(t.id)) return false;
    if (hasDeepSky && t.deepSky) return false;
    return true;
  });
  const pool = candidates.length > 0 ? candidates : CELESTIAL_TYPES;
  const r = bodyRand(seed, 0xB22001, j, 0);
  return pool[Math.min(pool.length - 1, Math.floor(r * pool.length))];
}

export function createCelestialSystem(seed) {
  const s = seed >>> 0;
  const sunCount = pickSunCount(s);
  const moonCount = pickMoonCount(s);

  // Player planet rotation parameters (the whole celestial sphere rotates rigidly around `spinAxis`)
  const dayPeriodSec = DAY_CYCLE_DEFAULT_SECONDS * lerp(0.78, 1.45, bodyRand(s, 0xC00101, 0, 0));
  const latDeg = lerp(14.0, 44.0, bodyRand(s, 0xC00101, 0, 1));
  const lat = (latDeg * Math.PI) / 180.0;
  const poleAz = bodyRand(s, 0xC00101, 0, 2) * TWO_PI;
  const spinDir = bodyRand(s, 0xC00101, 0, 3) < 0.5 ? 1.0 : -1.0;

  // Celestial pole unit vector (elevated by planet latitude) + celestial equatorial basis (celE0, celE1)
  const spinAxis = normalize3(Math.cos(lat) * Math.cos(poleAz), Math.sin(lat), Math.cos(lat) * Math.sin(poleAz));
  const celE0 = normalize3(...cross3([0.0, 1.0, 0.0], spinAxis)); // due East on horizon (y = 0)
  const celE1 = normalize3(...cross3(spinAxis, celE0));           // highest point of celestial equator

  // Start the planet's rotation so the primary sun opens comfortably above the horizon (late morning/afternoon)
  const initialRotAngle = lerp(0.62, 1.88, bodyRand(s, 0xC00101, 0, 4));

  const suns = [];
  for (let i = 0; i < sunCount; i++) {
    const palIdx = Math.floor(bodyRand(s, 0xA11001, i, 0) * SUN_PALETTES.length);
    const basePal = SUN_PALETTES[palIdx];
    const hueShift = (bodyRand(s, 0xA11001, i, 1) - 0.5) * 0.12;
    const color = [
      clamp(basePal[0] + hueShift, 0.55, 1.0),
      clamp(basePal[1] - hueShift * 0.35, 0.55, 1.0),
      clamp(basePal[2] - hueShift, 0.42, 1.0),
    ];

    const celRa = i === 0 ? 0.0 : lerp(0.35, TWO_PI - 0.35, bodyRand(s, 0xA11002, i, 0));
    const maxDecDeg = Math.min(20.0, latDeg - 18.0);
    const minDecDeg = Math.max(-22.0, latDeg - 60.0);
    const decDeg = lerp(minDecDeg, maxDecDeg, bodyRand(s, 0xA11002, i, 1));
    const celDec = (decDeg * Math.PI) / 180.0;
    const celDir = celRaDecToVec(celRa, celDec, celE0, celE1, spinAxis);

    const warmth = clamp((color[0] - color[2]) * 1.6, 0.0, 1.0);
    const angularRadius = lerp(0.024, 0.044, warmth * 0.55 + bodyRand(s, 0xA11003, i, 0) * 0.45);
    const intensity = i === 0
      ? lerp(0.94, 1.12, bodyRand(s, 0xA11003, i, 1))
      : lerp(0.42, 0.78, bodyRand(s, 0xA11003, i, 1));

    suns.push({
      index: i,
      color,
      angularRadius,
      intensity,
      celRa,
      celDec,
      celDir,
      driftRateRadPerSec: 0.0,
      driftDir: 1.0,
    });
  }

  const moons = [];
  const primarySun = suns[0] || null;
  const usedTypeIds = new Set();
  let hasDeepSky = false;

  for (let j = 0; j < moonCount; j++) {
    const typeSpec = pickCelestialType(s, j, usedTypeIds, hasDeepSky);
    usedTypeIds.add(typeSpec.id);
    if (typeSpec.deepSky) hasDeepSky = true;

    const bodyType = typeSpec.id;
    const rPal = bodyRand(s, 0xB22001, j, 2);
    const tintJitter = (bodyRand(s, 0xB22001, j, 3) - 0.5) * 0.09;
    const rSize = bodyRand(s, 0xB22002, j, 0);
    const rA = bodyRand(s, 0xB22002, j, 1);
    const rB = bodyRand(s, 0xB22002, j, 2);
    const rC = bodyRand(s, 0xB22002, j, 3);
    const rD = bodyRand(s, 0xB22002, j, 4);
    const rE = bodyRand(s, 0xB22005, j, 0);
    const rF = bodyRand(s, 0xB22005, j, 1);

    let colorA, colorB, ringColor;
    let angularRadius, ringOpacity, featureFreq, reflectivity;
    let auxParams = [0.0, 0.0, 0.0, 0.0];
    let driftRateRadPerSec = 0.0;
    const orbitDays = lerp(8.0, 20.0, bodyRand(s, 0xB22003, j, 3));
    const driftDir = bodyRand(s, 0xB22003, j, 4) < 0.72 ? 1.0 : -1.0;

    if (bodyType === 0) {
      // 0: Ringed Gas Giant (Saturn-style, the ONLY type with rings)
      const [rawA, rawB, rawRing] = GAS_GIANT_PALETTES[Math.floor(rPal * GAS_GIANT_PALETTES.length)];
      colorA = jitterColor(rawA, tintJitter, 0.12, 0.95);
      colorB = jitterColor(rawB, tintJitter, 0.25, 0.98);
      ringColor = [rawRing[0], rawRing[1], rawRing[2]];
      angularRadius = lerp(0.082, 0.118, rSize);
      ringOpacity = lerp(0.74, 0.94, rA);
      featureFreq = lerp(14.0, 24.0, rC);
      reflectivity = lerp(0.30, 0.44, rD);
      driftRateRadPerSec = 0.0;
    } else if (bodyType === 1) {
      // 1: Cratered Rocky Moon (ringless, realistic airless regolith + multi-scale Voronoi craters)
      const [rawA, rawB, rawRim] = ROCKY_MOON_PALETTES[Math.floor(rPal * ROCKY_MOON_PALETTES.length)];
      colorA = jitterColor(rawA, tintJitter, 0.14, 0.90);
      colorB = jitterColor(rawB, tintJitter, 0.35, 0.98);
      ringColor = [rawRim[0], rawRim[1], rawRim[2]];
      angularRadius = lerp(0.040, 0.072, rSize);
      ringOpacity = 0.0;
      featureFreq = lerp(5.2, 8.4, rC);
      reflectivity = lerp(0.24, 0.38, rD);
      auxParams = [lerp(0.70, 1.00, rA), lerp(0.70, 1.00, rB), lerp(0.20, 0.42, rE), 0.0];
      driftRateRadPerSec = TWO_PI / (dayPeriodSec * orbitDays);
    } else if (bodyType === 2) {
      // 2: Ocean & Cloud Exoplanet (continents, specular ocean glint, polar ice caps, Rayleigh halo)
      const [rawA, rawB, rawAtm] = OCEAN_WORLD_PALETTES[Math.floor(rPal * OCEAN_WORLD_PALETTES.length)];
      colorA = jitterColor(rawA, tintJitter * 0.6, 0.04, 0.72);
      colorB = jitterColor(rawB, tintJitter * 0.8, 0.14, 0.82);
      ringColor = [rawAtm[0], rawAtm[1], rawAtm[2]];
      angularRadius = lerp(0.068, 0.104, rSize);
      ringOpacity = 0.0;
      featureFreq = lerp(2.4, 3.8, rC);
      reflectivity = lerp(0.32, 0.45, rD);
      auxParams = [
        lerp(0.36, 0.60, rA),   // cloudCover
        lerp(-0.07, 0.08, rB),  // oceanLevel
        lerp(0.75, 0.87, rE),   // polarCapThreshold
        lerp(0.75, 1.05, rF),   // atmHaloStrength
      ];
      driftRateRadPerSec = 0.0;
    } else if (bodyType === 3) {
      // 3: Volcanic / Magma Moon (Io / Mustafar style glowing lava fissures visible on nightside!)
      const [rawA, rawB, rawLava] = VOLCANIC_MOON_PALETTES[Math.floor(rPal * VOLCANIC_MOON_PALETTES.length)];
      colorA = jitterColor(rawA, tintJitter * 0.4, 0.08, 0.40);
      colorB = jitterColor(rawB, tintJitter * 0.6, 0.22, 0.82);
      ringColor = [rawLava[0], rawLava[1], rawLava[2]];
      angularRadius = lerp(0.044, 0.078, rSize);
      ringOpacity = 0.0;
      featureFreq = lerp(3.4, 5.2, rC);
      reflectivity = lerp(0.18, 0.28, rD);
      auxParams = [
        lerp(1.30, 1.90, rA),   // lavaGlowIntensity
        lerp(0.83, 0.90, rB),   // fissureThreshold
        lerp(0.42, 0.56, rE),   // calderaThreshold
        lerp(0.25, 0.52, rF),   // sulfurHazeStrength
      ];
      driftRateRadPerSec = TWO_PI / (dayPeriodSec * lerp(6.0, 15.0, bodyRand(s, 0xB22003, j, 3)));
    } else if (bodyType === 4) {
      // 4: Glacial Cracked Ice Moon (Europa / Enceladus style crisscrossing tectonic lineae & cryo-mist)
      const [rawA, rawB, rawRift] = ICE_MOON_PALETTES[Math.floor(rPal * ICE_MOON_PALETTES.length)];
      colorA = jitterColor(rawA, tintJitter * 0.5, 0.55, 0.98);
      colorB = jitterColor(rawB, tintJitter * 0.3, 0.82, 1.00);
      ringColor = [rawRift[0], rawRift[1], rawRift[2]];
      angularRadius = lerp(0.042, 0.074, rSize);
      ringOpacity = 0.0;
      featureFreq = lerp(3.6, 5.6, rC);
      reflectivity = lerp(0.36, 0.48, rD);
      auxParams = [
        lerp(0.68, 1.00, rA),   // riftDepth
        lerp(0.45, 0.85, rB),   // frostSheen
        lerp(0.35, 0.75, rE),   // plumeStrength
        0.0,
      ];
      driftRateRadPerSec = TWO_PI / (dayPeriodSec * lerp(7.0, 18.0, bodyRand(s, 0xB22003, j, 3)));
    } else if (bodyType === 5) {
      // 5: Unringed Storm Giant (Neptune / Jupiter style turbulent bands + Great Storm Vortex eye)
      const [rawA, rawB, rawVortex] = STORM_GIANT_PALETTES[Math.floor(rPal * STORM_GIANT_PALETTES.length)];
      colorA = jitterColor(rawA, tintJitter * 0.7, 0.07, 0.76);
      colorB = jitterColor(rawB, tintJitter * 0.7, 0.34, 0.96);
      ringColor = [rawVortex[0], rawVortex[1], rawVortex[2]];
      angularRadius = lerp(0.080, 0.122, rSize);
      ringOpacity = 0.0;
      featureFreq = lerp(11.0, 19.0, rC);
      reflectivity = lerp(0.30, 0.44, rD);
      const vSign = rA < 0.5 ? 1.0 : -1.0;
      auxParams = [
        vSign * lerp(0.22, 0.50, rB), // vortexLat (rad)
        lerp(-0.36, 0.36, rE),        // vortexLonOffset (rad, centered on visible face)
        lerp(0.22, 0.33, rF),         // vortexRadius
        lerp(0.55, 0.85, rD),         // atmHaloStrength
      ];
      driftRateRadPerSec = 0.0;
    } else if (bodyType === 6) {
      // 6: Great Comet (non-spherical! Glowing coma + straight anti-solar ion tail + curved dust tail)
      const [rawComa, rawDust, rawIon] = COMET_PALETTES[Math.floor(rPal * COMET_PALETTES.length)];
      colorA = [rawComa[0], rawComa[1], rawComa[2]];
      colorB = [rawDust[0], rawDust[1], rawDust[2]];
      ringColor = [rawIon[0], rawIon[1], rawIon[2]];
      angularRadius = lerp(0.017, 0.025, rSize); // glowing coma angular radius
      ringOpacity = 0.0;
      featureFreq = lerp(0.26, 0.42, rC);        // tail angular length (rad)
      reflectivity = 0.0;                        // does not cast moonlight terrain shadows
      const curveSign = rE < 0.5 ? 1.0 : -1.0;
      auxParams = [
        lerp(2.0, 2.9, rA),                      // dustSpread
        lerp(0.90, 1.32, rB),                    // ionBrightness
        curveSign * lerp(0.09, 0.17, rF),        // dustCurve (signed rad)
        lerp(0.80, 1.18, rD),                    // dustBrightness
      ];
      driftRateRadPerSec = TWO_PI / (dayPeriodSec * lerp(28.0, 55.0, bodyRand(s, 0xB22003, j, 3)));
    } else {
      // 7: Tilted Spiral Galaxy (non-spherical! Andromeda-style golden core + logarithmic spiral arms)
      const [rawCore, rawArms, rawKnots] = SPIRAL_GALAXY_PALETTES[Math.floor(rPal * SPIRAL_GALAXY_PALETTES.length)];
      colorA = [rawCore[0], rawCore[1], rawCore[2]];
      colorB = [rawArms[0], rawArms[1], rawArms[2]];
      ringColor = [rawKnots[0], rawKnots[1], rawKnots[2]];
      angularRadius = lerp(0.072, 0.108, rSize); // disk radius scale (outer arms extend to ~2.1x)
      ringOpacity = 0.0;
      featureFreq = rC < 0.55 ? 2.0 : (rC < 0.85 ? 3.0 : 4.0); // spiral arm count
      reflectivity = 0.0;                        // deep-sky light; does not cast terrain shadows
      const chiral = rE < 0.5 ? 1.0 : -1.0;
      auxParams = [
        lerp(2.7, 3.6, rA),                      // bulgeSharpness
        lerp(0.42, 0.62, rB),                    // dustLaneStrength
        chiral * lerp(3.4, 5.2, rF),             // armTwist (signed winding)
        lerp(0.60, 1.00, rD),                    // knotStrength
      ];
      driftRateRadPerSec = 0.0;
    }

    // Place on the celestial sphere with guaranteed angular separation between multiple bodies
    // and comfortable phase angle away from the primary sun.
    const sunRa = primarySun ? primarySun.celRa : 0.0;
    let celRa;
    let zenithDistDeg;
    if (j === 0) {
      if (primarySun) {
        const side = bodyRand(s, 0xB22003, j, 0) < 0.5 ? 1.0 : -1.0;
        const offset = side * lerp(1.75, 2.75, bodyRand(s, 0xB22003, j, 1));
        celRa = (sunRa + offset + TWO_PI) % TWO_PI;
      } else {
        celRa = bodyRand(s, 0xB22003, j, 1) * TWO_PI;
      }
      zenithDistDeg = lerp(42.0, 64.0, bodyRand(s, 0xB22003, j, 2));
    } else {
      // Frame the second body 46-95 deg away from body 0 while keeping >= 38 deg away from the sun
      const prev = moons[j - 1];
      const deltaMag = lerp(0.80, 1.65, bodyRand(s, 0xB22003, j, 1));
      const prefSide = bodyRand(s, 0xB22003, j, 0) < 0.5 ? 1.0 : -1.0;
      const candA = (prev.celRa + prefSide * deltaMag + TWO_PI) % TWO_PI;
      const candB = (prev.celRa - prefSide * deltaMag + TWO_PI) % TWO_PI;
      if (primarySun) {
        const distA = Math.abs(angleDiff(candA, sunRa));
        const distB = Math.abs(angleDiff(candB, sunRa));
        celRa = distA >= 0.72 ? candA : (distB >= 0.72 ? candB : (distA >= distB ? candA : candB));
      } else {
        celRa = candA;
      }
      // Offset peak elevation from body 0 so both sit at staggered heights in the sky
      const prevZd = latDeg - (prev.celDec * 180.0) / Math.PI;
      const shiftDir = prevZd > 52.0 ? -1.0 : 1.0;
      zenithDistDeg = clamp(prevZd + shiftDir * lerp(12.0, 22.0, bodyRand(s, 0xB22003, j, 2)), 30.0, 68.0);
    }

    const celDec = ((latDeg - zenithDistDeg) * Math.PI) / 180.0;
    const celDir = celRaDecToVec(celRa, celDec, celE0, celE1, spinAxis);

    // Fixed orientation normal in celestial space (rotates rigidly with planetary spin + orbital drift)
    let celRingNormal;
    if (bodyType === 0) {
      celRingNormal = buildCelestialRingNormal(
        celDir,
        primarySun ? primarySun.celDir : null,
        bodyRand(s, 0xB22004, j, 0),
        bodyRand(s, 0xB22004, j, 1)
      );
    } else if (bodyType === 7) {
      // Andromeda-style elliptical tilt (22-43 deg opening)
      celRingNormal = buildTiltedPlaneNormal(
        celDir,
        0.38,
        0.68,
        bodyRand(s, 0xB22004, j, 0),
        bodyRand(s, 0xB22004, j, 1)
      );
    } else {
      // Planetary spin pole / reference axis tilted gracefully across the sky
      celRingNormal = buildTiltedPlaneNormal(
        celDir,
        0.14,
        0.44,
        bodyRand(s, 0xB22004, j, 0),
        bodyRand(s, 0xB22004, j, 1)
      );
    }
    const seedOffset = Math.floor(bodyRand(s, 0xB22004, j, 2) * 10000);

    moons.push({
      index: j,
      bodyType,
      typeKey: typeSpec.key,
      typeLabel: typeSpec.label,
      depthLayer: typeSpec.depthLayer,
      deepSky: typeSpec.deepSky,
      isGasGiant: bodyType === 0 || bodyType === 5,
      hasRings: bodyType === 0,
      ringOpacity,
      colorA,
      colorB,
      ringColor,
      angularRadius,
      bandFreq: featureFreq,
      auxParams,
      reflectivity,
      celRa,
      celDec,
      celDir,
      celRingNormal,
      driftRateRadPerSec,
      driftDir,
      seedOffset,
    });
  }

  return {
    seed: s,
    dayPeriodSec,
    lat,
    poleAz,
    spinDir,
    spinAxis,
    celE0,
    celE1,
    initialRotAngle,
    sunCount,
    moonCount,
    suns,
    moons,
  };
}

export function evaluateCelestial(system, timeSec, baseAtm) {
  // Rigid rotation of the celestial sphere caused by the player's planet spinning around `spinAxis`
  const rotAngle = system.initialRotAngle + system.spinDir * TWO_PI * (timeSec / system.dayPeriodSec);
  const celToWorld = axisAngleMat3(system.spinAxis, rotAngle);
  const worldToCel = transposeMat3(celToWorld);

  // 1. Evaluate all suns (rotating rigidly with the celestial sphere)
  const evalSuns = [];
  let maxSunY = -1.0;
  let totalDaylight = 0.0;
  let twilightPeak = 0.0;
  let dominantSunTint = [baseAtm.sunTint[0], baseAtm.sunTint[1], baseAtm.sunTint[2]];
  let dominantSunWeight = 0.0;

  for (let i = 0; i < system.suns.length; i++) {
    const sun = system.suns[i];
    const celDir = sun.driftRateRadPerSec !== 0.0
      ? celRaDecToVec(sun.celRa + sun.driftDir * sun.driftRateRadPerSec * timeSec, sun.celDec, system.celE0, system.celE1, system.spinAxis)
      : sun.celDir;
    const dir = normalize3(...mulMat3Vec3(celToWorld, celDir));
    const y = dir[1];
    if (y > maxSunY) maxSunY = y;

    const skyDay = smoothstep(-0.12, 0.22, y);
    totalDaylight = Math.max(totalDaylight, skyDay * clamp(sun.intensity, 0.35, 1.0));

    const tw = Math.exp(-Math.pow((y - 0.015) / 0.115, 2.0)) * clamp(sun.intensity, 0.4, 1.0);
    if (tw > twilightPeak) twilightPeak = tw;

    const lowSun = 1.0 - smoothstep(0.02, 0.34, y);
    const horizonShift = [1.0, 0.56, 0.30];
    const blendedBase = lerp3(baseAtm.sunTint, sun.color, 0.52);
    const tinted = lerp3(blendedBase, horizonShift, lowSun * 0.58);

    const directVis = smoothstep(-0.025, 0.085, y);
    const skyVis = smoothstep(-0.08, 0.04, y);
    const effPower = sun.intensity * directVis;

    if (effPower + tw * 0.25 > dominantSunWeight) {
      dominantSunWeight = effPower + tw * 0.25;
      dominantSunTint = tinted;
    }

    evalSuns.push({
      index: sun.index,
      dir,
      celDir,
      angularRadius: sun.angularRadius,
      color: tinted,
      rawColor: sun.color,
      intensity: sun.intensity,
      skyVis: sun.intensity * skyVis,
      directPower: effPower,
      directRgb: [tinted[0] * effPower, tinted[1] * effPower, tinted[2] * effPower],
    });
  }

  const daylight = clamp(totalDaylight, 0.0, 1.0);
  const twilight = clamp(twilightPeak * (1.0 - daylight * 0.55), 0.0, 1.0);
  const nightVis = clamp(1.0 - smoothstep(-0.08, 0.20, maxSunY), 0.0, 1.0);

  // 2. Evaluate all non-sun celestial objects
  const evalMoons = [];
  let totalMoonAmbient = [0.0, 0.0, 0.0];
  let totalMoonBoost = 0.0;

  for (let j = 0; j < system.moons.length; j++) {
    const moon = system.moons[j];
    const hasDrift = moon.driftRateRadPerSec !== 0.0;
    const driftAngle = hasDrift ? moon.driftDir * moon.driftRateRadPerSec * timeSec : 0.0;
    const celDir = hasDrift
      ? celRaDecToVec(moon.celRa + driftAngle, moon.celDec, system.celE0, system.celE1, system.spinAxis)
      : moon.celDir;
    const bodyToWorld = hasDrift
      ? axisAngleMat3(system.spinAxis, rotAngle + driftAngle)
      : celToWorld;
    const dir = normalize3(...mulMat3Vec3(celToWorld, celDir));
    // Rotate orientation normal rigidly with both planetary spin and orbital drift
    const ringNormal = normalize3(...mulMat3Vec3(bodyToWorld, moon.celRingNormal));

    // Phase illumination from all suns
    let phaseSum = 0.0;
    let lightTint = [0.0, 0.0, 0.0];
    if (evalSuns.length > 0) {
      for (let i = 0; i < evalSuns.length; i++) {
        const sd = evalSuns[i];
        const phase = clamp(0.5 * (1.0 - dot3(dir, sd.dir)), 0.0, 1.0);
        const contrib = phase * sd.intensity;
        phaseSum += contrib;
        lightTint[0] += sd.rawColor[0] * contrib;
        lightTint[1] += sd.rawColor[1] * contrib;
        lightTint[2] += sd.rawColor[2] * contrib;
      }
      const norm = Math.max(phaseSum, 1e-4);
      lightTint[0] /= norm;
      lightTint[1] /= norm;
      lightTint[2] /= norm;
    } else {
      phaseSum = 0.75;
      lightTint = [0.76, 0.84, 1.0];
    }

    const phaseFrac = clamp(phaseSum, 0.0, 1.0);
    const altVis = smoothstep(-0.02, 0.14, dir[1]);
    const phaseCurve = 0.20 + 0.80 * Math.pow(phaseFrac, 0.65);

    let moonPower = 0.0;
    let directRgb = [0.0, 0.0, 0.0];
    if (!moon.deepSky && moon.reflectivity > 0.001) {
      let avgAlbedo = lerp3(moon.colorA, moon.colorB, 0.55);
      // Volcanic moons add a subtle warm ember tint to their faint moonlight
      if (moon.bodyType === 3) {
        avgAlbedo = lerp3(avgAlbedo, moon.ringColor, 0.26);
      }
      const moonHue = lerp3(
        [avgAlbedo[0] * lightTint[0], avgAlbedo[1] * lightTint[1], avgAlbedo[2] * lightTint[2]],
        [0.68, 0.78, 0.98],
        0.32
      );
      const sizeBoost = clamp(moon.angularRadius / 0.085, 0.72, 1.32);
      moonPower = moon.reflectivity * phaseCurve * altVis * sizeBoost * (0.35 + 0.65 * nightVis);
      directRgb = [
        moonHue[0] * moonPower,
        moonHue[1] * moonPower,
        moonHue[2] * moonPower,
      ];
      totalMoonAmbient[0] += moonHue[0] * moonPower * 0.26;
      totalMoonAmbient[1] += moonHue[1] * moonPower * 0.26;
      totalMoonAmbient[2] += moonHue[2] * moonPower * 0.26;
      totalMoonBoost = Math.max(totalMoonBoost, moonPower);
    }

    evalMoons.push({
      index: moon.index,
      bodyType: moon.bodyType,
      typeKey: moon.typeKey,
      typeLabel: moon.typeLabel,
      depthLayer: moon.depthLayer,
      deepSky: moon.deepSky,
      dir,
      celDir,
      angularRadius: moon.angularRadius,
      ringNormal,
      ringOpacity: moon.ringOpacity,
      colorA: moon.colorA,
      colorB: moon.colorB,
      ringColor: moon.ringColor,
      bandFreq: moon.bandFreq,
      auxParams: moon.auxParams,
      seedOffset: moon.seedOffset,
      phaseFrac,
      altVis,
      haloVis: moon.deepSky ? 0.0 : altVis * phaseFrac,
      directPower: moonPower,
      directRgb,
    });
  }

  // Sort physically back-to-front (galaxies -> comets -> giant planets -> moons) so closer
  // opaque worlds cleanly eclipse distant galaxies, comets, or background planets.
  evalMoons.sort((a, b) => (a.depthLayer - b.depthLayer) || (a.angularRadius - b.angularRadius));

  // 3. Pick the single dominant directional shadow-casting body (sun by day, moon/planet by night)
  let primaryIsMoon = 2; // 0 = sun, 1 = moon, 2 = none (moonless night)
  let primaryIdx = 0;
  let primaryScore = 0.0;
  let primaryDir = [0.0, 1.0, 0.0];
  let primaryRgb = [0.0, 0.0, 0.0];
  let shaftDir = null;
  let shaftStrength = 0.0;

  for (let i = 0; i < evalSuns.length; i++) {
    const s = evalSuns[i];
    if (s.directPower > primaryScore) {
      primaryScore = s.directPower;
      primaryIsMoon = 0;
      primaryIdx = i;
      primaryDir = s.dir;
      primaryRgb = s.directRgb;
      shaftDir = s.dir;
      shaftStrength = clamp(s.directPower, 0.0, 1.0);
    }
  }
  for (let m = 0; m < evalMoons.length; m++) {
    const mn = evalMoons[m];
    if (mn.directPower > primaryScore) {
      primaryScore = mn.directPower;
      primaryIsMoon = 1;
      primaryIdx = m;
      primaryDir = mn.dir;
      primaryRgb = mn.directRgb;
      shaftDir = mn.dir;
      shaftStrength = clamp(mn.directPower * 0.55, 0.0, 0.35);
    }
  }

  const shadowEnabled = primaryScore > 0.015 && primaryDir[1] > 0.01;
  let shadowDir = primaryDir;
  if (shadowEnabled && primaryDir[1] < 0.16) {
    const horizLen = Math.hypot(primaryDir[0], primaryDir[2]) || 1.0;
    const minY = 0.16;
    const hScale = Math.sqrt(1.0 - minY * minY) / horizLen;
    shadowDir = [primaryDir[0] * hScale, minY, primaryDir[2] * hScale];
  }

  // 4. Modulate biome atmosphere smoothly across Day -> Twilight -> Night (never pitch black!)
  const moonAirglow = clamp(totalMoonBoost * 2.1, 0.0, 1.0);

  const nightZenith = [
    0.007 + baseAtm.skyZenith[0] * 0.14 + totalMoonAmbient[0] * 0.06,
    0.011 + baseAtm.skyZenith[1] * 0.14 + totalMoonAmbient[1] * 0.07,
    0.028 + baseAtm.skyZenith[2] * 0.16 + totalMoonAmbient[2] * 0.10,
  ];
  const nightHorizon = [
    0.020 + baseAtm.skyHorizon[0] * 0.10 + totalMoonAmbient[0] * 0.18,
    0.032 + baseAtm.skyHorizon[1] * 0.12 + totalMoonAmbient[1] * 0.22,
    0.064 + baseAtm.skyHorizon[2] * 0.16 + totalMoonAmbient[2] * 0.30,
  ];
  const nightFog = [
    0.018 + baseAtm.fogColor[0] * 0.10 + totalMoonAmbient[0] * 0.16,
    0.028 + baseAtm.fogColor[1] * 0.12 + totalMoonAmbient[1] * 0.20,
    0.056 + baseAtm.fogColor[2] * 0.16 + totalMoonAmbient[2] * 0.28,
  ];

  const twilightHorizon = lerp3(
    [0.72 * dominantSunTint[0], 0.34 * dominantSunTint[1], 0.26 * dominantSunTint[2] + 0.12],
    baseAtm.skyHorizon,
    0.28
  );
  const twilightZenith = lerp3(
    [0.05, 0.06, 0.18],
    baseAtm.skyZenith,
    0.45
  );
  const twilightFog = lerp3(twilightHorizon, nightFog, 0.32);

  let skyZenith = lerp3(nightZenith, baseAtm.skyZenith, daylight);
  let skyHorizon = lerp3(nightHorizon, baseAtm.skyHorizon, daylight);
  let fogColor = lerp3(nightFog, baseAtm.fogColor, daylight);

  skyZenith = lerp3(skyZenith, twilightZenith, twilight * 0.58);
  skyHorizon = lerp3(skyHorizon, twilightHorizon, twilight * 0.72);
  fogColor = lerp3(fogColor, twilightFog, twilight * 0.56);

  const starlightSky = [
    0.052 + baseAtm.ambientSky[0] * 0.16 + totalMoonAmbient[0] * 0.95,
    0.070 + baseAtm.ambientSky[1] * 0.18 + totalMoonAmbient[1] * 1.05,
    0.118 + baseAtm.ambientSky[2] * 0.22 + totalMoonAmbient[2] * 1.25,
  ];
  const starlightGround = [
    0.026 + baseAtm.ambientGround[0] * 0.18 + totalMoonAmbient[0] * 0.45,
    0.034 + baseAtm.ambientGround[1] * 0.20 + totalMoonAmbient[1] * 0.50,
    0.052 + baseAtm.ambientGround[2] * 0.22 + totalMoonAmbient[2] * 0.62,
  ];

  const ambientSky = lerp3(starlightSky, baseAtm.ambientSky, daylight);
  const ambientGround = lerp3(starlightGround, baseAtm.ambientGround, daylight);

  const exposure = lerp(1.04 - moonAirglow * 0.04, 0.90, daylight);
  const bloomStrength = lerp(0.36, 0.28, daylight);

  // Human-readable time-of-day label for HUD
  let phaseLabel = 'Night';
  if (daylight > 0.62) {
    phaseLabel = 'Day';
  } else if (twilight > 0.28) {
    const s0 = evalSuns[0];
    if (s0) {
      // Velocity of sun on the celestial sphere: omega * (spinAxis x dir) -> y component > 0 means rising!
      const velY = system.spinDir * (system.spinAxis[2] * s0.dir[0] - system.spinAxis[0] * s0.dir[2]);
      phaseLabel = velY >= 0 ? 'Dawn' : 'Dusk';
    } else {
      phaseLabel = 'Twilight';
    }
  } else if (daylight > 0.20) {
    phaseLabel = 'Twilight';
  }

  return {
    sunCount: evalSuns.length,
    moonCount: evalMoons.length,
    suns: evalSuns,
    moons: evalMoons,
    worldToCel,
    primaryIsMoon,
    primaryIdx,
    primaryDir,
    primaryRgb,
    primaryPower: primaryScore,
    shadowEnabled,
    shadowDir,
    shaftDir,
    shaftStrength,
    daylight,
    twilight,
    nightVis,
    phaseLabel,
    atmosphere: {
      skyZenith,
      skyHorizon,
      fogColor,
      sunTint: primaryRgb,
      ambientSky,
      ambientGround,
      fogDensity: baseAtm.fogDensity,
      exposure,
      bloomStrength,
    },
  };
}

export function packCelestialBuffer(state, f32, u32) {
  // Header: counts (vec4<u32>) + env (vec4<f32>) + worldToCel rows 0..2 (3 * vec4<f32>) = 20 floats (80 B)
  u32[0] = state.sunCount >>> 0;
  u32[1] = state.moonCount >>> 0;
  u32[2] = state.primaryIdx >>> 0;
  u32[3] = state.primaryIsMoon >>> 0;

  f32[4] = state.daylight;
  f32[5] = state.twilight;
  f32[6] = state.nightVis;
  f32[7] = state.shadowEnabled ? 1.0 : 0.0;

  const w2c = state.worldToCel;
  f32[8]  = w2c[0][0]; f32[9]  = w2c[0][1]; f32[10] = w2c[0][2]; f32[11] = 0.0;
  f32[12] = w2c[1][0]; f32[13] = w2c[1][1]; f32[14] = w2c[1][2]; f32[15] = 0.0;
  f32[16] = w2c[2][0]; f32[17] = w2c[2][1]; f32[18] = w2c[2][2]; f32[19] = 0.0;

  // Suns array: SUN_SLOTS * 8 floats starting at float index 20
  const sunBase = 20;
  for (let i = 0; i < SUN_SLOTS; i++) {
    const o = sunBase + i * 8;
    if (i < state.suns.length) {
      const s = state.suns[i];
      f32[o + 0] = s.dir[0];
      f32[o + 1] = s.dir[1];
      f32[o + 2] = s.dir[2];
      f32[o + 3] = s.angularRadius;
      f32[o + 4] = s.rawColor[0];
      f32[o + 5] = s.rawColor[1];
      f32[o + 6] = s.rawColor[2];
      f32[o + 7] = s.intensity;
    } else {
      f32[o + 0] = 0; f32[o + 1] = -1; f32[o + 2] = 0; f32[o + 3] = 0.03;
      f32[o + 4] = 0; f32[o + 5] = 0;  f32[o + 6] = 0; f32[o + 7] = 0;
    }
  }

  // Moons / celestial objects array: MOON_SLOTS * 28 floats (112 B each) starting after suns
  const moonBase = sunBase + SUN_SLOTS * 8;
  for (let m = 0; m < MOON_SLOTS; m++) {
    const o = moonBase + m * 28;
    if (m < state.moons.length) {
      const mn = state.moons[m];
      f32[o + 0]  = mn.dir[0];
      f32[o + 1]  = mn.dir[1];
      f32[o + 2]  = mn.dir[2];
      f32[o + 3]  = mn.angularRadius;

      f32[o + 4]  = mn.ringNormal[0];
      f32[o + 5]  = mn.ringNormal[1];
      f32[o + 6]  = mn.ringNormal[2];
      f32[o + 7]  = mn.ringOpacity;

      f32[o + 8]  = mn.colorA[0];
      f32[o + 9]  = mn.colorA[1];
      f32[o + 10] = mn.colorA[2];
      f32[o + 11] = mn.bandFreq;

      f32[o + 12] = mn.colorB[0];
      f32[o + 13] = mn.colorB[1];
      f32[o + 14] = mn.colorB[2];
      f32[o + 15] = mn.bodyType;

      f32[o + 16] = mn.ringColor[0];
      f32[o + 17] = mn.ringColor[1];
      f32[o + 18] = mn.ringColor[2];
      f32[o + 19] = mn.seedOffset;

      f32[o + 20] = mn.directRgb[0];
      f32[o + 21] = mn.directRgb[1];
      f32[o + 22] = mn.directRgb[2];
      f32[o + 23] = mn.haloVis;

      f32[o + 24] = mn.auxParams[0];
      f32[o + 25] = mn.auxParams[1];
      f32[o + 26] = mn.auxParams[2];
      f32[o + 27] = mn.auxParams[3];
    } else {
      for (let k = 0; k < 28; k++) f32[o + k] = 0;
      f32[o + 1] = -1;
      f32[o + 3] = 0.05;
      f32[o + 5] = 1;
    }
  }
}
