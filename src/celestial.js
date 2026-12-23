// Deterministic seed-driven celestial system based on a rotating player planet:
// The player's planet spins around a seed-derived celestial pole (`spinAxis`), rotating the
// entire celestial sphere (stars, nebula, sun(s), and ringed gas giant(s)) rigidly together.
// Ringed gas giants stay pinned to the background stars with constant ring viewing angles
// (with a `driftRateRadPerSec` hook ready for optional ultra-slow multi-day drift), while
// smaller rocky/icy moons share the planetary rotation plus a slow multi-day orbital drift.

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
//   moons:      MOON_SLOTS * 96 B (6 * vec4<f32> each)
export const CELESTIAL_BUFFER_BYTES = 80 + SUN_SLOTS * 32 + MOON_SLOTS * 96;

const TWO_PI = Math.PI * 2.0;

// Star spectral palettes (linear RGB tints)
const SUN_PALETTES = [
  [1.00, 0.90, 0.72], // warm golden star
  [1.00, 0.74, 0.48], // amber-orange dwarf
  [0.98, 0.96, 0.92], // crisp ivory star
  [0.82, 0.94, 1.00], // pale cyan-white star
  [1.00, 0.80, 0.88], // rose-peach alien star
];

// Ringed gas giant palettes: [bandA, bandB, ringAlbedo]
const GAS_GIANT_PALETTES = [
  [[0.36, 0.30, 0.48], [0.78, 0.60, 0.48], [0.96, 0.88, 0.76]], // ochre-violet (classic)
  [[0.20, 0.38, 0.52], [0.58, 0.80, 0.76], [0.82, 0.94, 0.96]], // glacial teal-cyan
  [[0.46, 0.24, 0.34], [0.84, 0.54, 0.42], [0.94, 0.80, 0.72]], // crimson-amber storm
  [[0.28, 0.34, 0.54], [0.68, 0.64, 0.86], [0.88, 0.86, 0.96]], // lavender-cobalt
];

// Rocky / icy moon palettes: [baseA, baseB, ringAlbedo]
const ROCKY_MOON_PALETTES = [
  [[0.56, 0.60, 0.68], [0.84, 0.88, 0.94], [0.82, 0.88, 0.96]], // silvery ice
  [[0.52, 0.44, 0.42], [0.80, 0.70, 0.62], [0.88, 0.78, 0.70]], // dusty sandstone
  [[0.36, 0.50, 0.48], [0.68, 0.84, 0.78], [0.76, 0.90, 0.86]], // pale jade-frost
  [[0.44, 0.38, 0.52], [0.74, 0.68, 0.82], [0.84, 0.80, 0.92]], // amethyst regolith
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
    // ~82% worlds have 1 moon/planet; ~18% are darker moonless starlit worlds
    return r < 0.18 ? 0 : 1;
  }
  if (r < 0.14) return 0;
  const span = (r - 0.14) / 0.86;
  return 1 + Math.min(MAX_MOONS - 1, Math.floor(span * MAX_MOONS));
}

// Compute a Saturn-style fixed ringNormal in celestial space so both the viewing ellipse
// (`|dot(ringNormal, -celDir)| in [0.34, 0.54]`) and solar illumination angle
// (`dot(ringNormal, sunCelDir) in [0.16, 0.36]`) stay crisp and constant as the planet rotates.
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
    // Fallback if sun and planet are nearly collinear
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

  // Negative `a` => dot(ringNormal, -uDir) = +0.34..0.52 (classic open 20-31 deg ring ellipse)
  const a = -lerp(0.34, 0.52, rand0);
  // Target solar elevation above the visible sunlit ring face (10-21 deg => shadow cuts all the way through rings)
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

    // Primary sun sits at reference RA = 0; companion suns get offset RA on the celestial sphere
    const celRa = i === 0 ? 0.0 : lerp(0.35, TWO_PI - 0.35, bodyRand(s, 0xA11002, i, 0));
    // Declination chosen so peak sun elevation stays between ~30 and ~72 deg and sets cleanly at night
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
      driftRateRadPerSec: 0.0, // hook for optional multi-day seasonal/binary drift
      driftDir: 1.0,
    });
  }

  const moons = [];
  const primarySun = suns[0] || null;
  for (let j = 0; j < moonCount; j++) {
    const isGasGiant = bodyRand(s, 0xB22001, j, 0) < 0.58;
    const hasRings = isGasGiant
      ? bodyRand(s, 0xB22001, j, 1) < 0.86
      : bodyRand(s, 0xB22001, j, 1) < 0.16;

    const palTable = isGasGiant ? GAS_GIANT_PALETTES : ROCKY_MOON_PALETTES;
    const palIdx = Math.floor(bodyRand(s, 0xB22001, j, 2) * palTable.length);
    const [rawA, rawB, rawRing] = palTable[palIdx];
    const tintJitter = (bodyRand(s, 0xB22001, j, 3) - 0.5) * 0.10;
    const colorA = [
      clamp(rawA[0] + tintJitter, 0.12, 0.95),
      clamp(rawA[1] - tintJitter * 0.4, 0.12, 0.95),
      clamp(rawA[2] - tintJitter, 0.15, 0.98),
    ];
    const colorB = [
      clamp(rawB[0] + tintJitter, 0.25, 0.98),
      clamp(rawB[1] - tintJitter * 0.3, 0.25, 0.98),
      clamp(rawB[2] - tintJitter, 0.25, 0.98),
    ];
    const ringColor = [rawRing[0], rawRing[1], rawRing[2]];

    const angularRadius = isGasGiant
      ? lerp(0.082, 0.122, bodyRand(s, 0xB22002, j, 0))
      : lerp(0.036, 0.070, bodyRand(s, 0xB22002, j, 0));
    const ringOpacity = hasRings
      ? (isGasGiant ? lerp(0.74, 0.94, bodyRand(s, 0xB22002, j, 1)) : lerp(0.32, 0.56, bodyRand(s, 0xB22002, j, 1)))
      : 0.0;
    const surfaceStyle = isGasGiant
      ? lerp(0.78, 1.0, bodyRand(s, 0xB22002, j, 2))
      : lerp(0.0, 0.32, bodyRand(s, 0xB22002, j, 2));
    const bandFreq = isGasGiant
      ? lerp(14.0, 24.0, bodyRand(s, 0xB22002, j, 3))
      : lerp(4.0, 9.0, bodyRand(s, 0xB22002, j, 3));
    const reflectivity = isGasGiant
      ? lerp(0.30, 0.44, bodyRand(s, 0xB22002, j, 4))
      : lerp(0.24, 0.38, bodyRand(s, 0xB22002, j, 4));

    // Place on the celestial sphere:
    // - RA offset from primary sun so body rises prominently at dusk/night in a sculptural gibbous/quarter phase.
    // - Declination chosen so peak elevation sits in the dramatic 22-48 deg mid-sky band during level flight.
    const sunRa = primarySun ? primarySun.celRa : 0.0;
    let celRa;
    if (j === 0 && primarySun) {
      // Offset ~115-245 deg from sun => dramatic gibbous/quarter-plus phase + crisp planet-on-ring shadow
      const side = bodyRand(s, 0xB22003, j, 0) < 0.5 ? 1.0 : -1.0;
      const offset = side * lerp(1.85, 2.75, bodyRand(s, 0xB22003, j, 1));
      celRa = (sunRa + offset + TWO_PI) % TWO_PI;
    } else {
      celRa = bodyRand(s, 0xB22003, j, 1) * TWO_PI;
    }

    // Peak elevation = 90 deg - (latDeg - decDeg) => decDeg = latDeg - zenithDistDeg
    const zenithDistDeg = lerp(42.0, 66.0, bodyRand(s, 0xB22003, j, 2));
    const celDec = ((latDeg - zenithDistDeg) * Math.PI) / 180.0;
    const celDir = celRaDecToVec(celRa, celDec, celE0, celE1, spinAxis);

    // Ringed gas giants stay locked to the background stars (`driftRateRadPerSec = 0` for now;
    // changing this single rate enables an ultra-slow multi-day planetary drift automatically).
    // Rocky/icy moons orbit very slowly relative to the stars (8-20 alien days per full orbit).
    const orbitDays = lerp(8.0, 20.0, bodyRand(s, 0xB22003, j, 3));
    const driftRateRadPerSec = isGasGiant ? 0.0 : (TWO_PI / (dayPeriodSec * orbitDays));
    const driftDir = bodyRand(s, 0xB22003, j, 4) < 0.72 ? 1.0 : -1.0;

    // Fixed ring normal in celestial space (rotates rigidly with the planet & stars via R_celToWorld)
    const celRingNormal = buildCelestialRingNormal(
      celDir,
      primarySun ? primarySun.celDir : null,
      bodyRand(s, 0xB22004, j, 0),
      bodyRand(s, 0xB22004, j, 1)
    );
    const seedOffset = Math.floor(bodyRand(s, 0xB22004, j, 2) * 10000);

    moons.push({
      index: j,
      isGasGiant,
      hasRings,
      ringOpacity,
      colorA,
      colorB,
      ringColor,
      angularRadius,
      surfaceStyle,
      bandFreq,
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

  // 2. Evaluate all planets & moons (ringed giants locked rigidly to stars; rocky moons drift slowly)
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
    // Rotate celestial ring normal rigidly with both planetary spin and orbital drift
    // so the ring viewing opening angle NEVER shifts or collapses edge-on over time.
    const ringNormal = normalize3(...mulMat3Vec3(bodyToWorld, moon.celRingNormal));

    // Phase illumination from all suns (invariant when locked to stars, slowly evolving for drifting moons)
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

    const avgAlbedo = lerp3(moon.colorA, moon.colorB, 0.55);
    const moonHue = lerp3(
      [avgAlbedo[0] * lightTint[0], avgAlbedo[1] * lightTint[1], avgAlbedo[2] * lightTint[2]],
      [0.68, 0.78, 0.98],
      0.34
    );

    const sizeBoost = clamp(moon.angularRadius / 0.085, 0.72, 1.32);
    const moonPower = moon.reflectivity * phaseCurve * altVis * sizeBoost * (0.35 + 0.65 * nightVis);
    const directRgb = [
      moonHue[0] * moonPower,
      moonHue[1] * moonPower,
      moonHue[2] * moonPower,
    ];

    totalMoonAmbient[0] += moonHue[0] * moonPower * 0.26;
    totalMoonAmbient[1] += moonHue[1] * moonPower * 0.26;
    totalMoonAmbient[2] += moonHue[2] * moonPower * 0.26;
    totalMoonBoost = Math.max(totalMoonBoost, moonPower);

    evalMoons.push({
      index: moon.index,
      dir,
      celDir,
      angularRadius: moon.angularRadius,
      ringNormal,
      ringOpacity: moon.ringOpacity,
      colorA: moon.colorA,
      colorB: moon.colorB,
      ringColor: moon.ringColor,
      surfaceStyle: moon.surfaceStyle,
      bandFreq: moon.bandFreq,
      seedOffset: moon.seedOffset,
      phaseFrac,
      altVis,
      directPower: moonPower,
      directRgb,
    });
  }

  // Sort back-to-front by angularRadius so overlapping bodies composite cleanly without GPU sorting
  evalMoons.sort((a, b) => a.angularRadius - b.angularRadius);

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

  // Moons array: MOON_SLOTS * 24 floats starting after suns
  const moonBase = sunBase + SUN_SLOTS * 8;
  for (let m = 0; m < MOON_SLOTS; m++) {
    const o = moonBase + m * 24;
    if (m < state.moons.length) {
      const mn = state.moons[m];
      f32[o + 0] = mn.dir[0];
      f32[o + 1] = mn.dir[1];
      f32[o + 2] = mn.dir[2];
      f32[o + 3] = mn.angularRadius;

      f32[o + 4] = mn.ringNormal[0];
      f32[o + 5] = mn.ringNormal[1];
      f32[o + 6] = mn.ringNormal[2];
      f32[o + 7] = mn.ringOpacity;

      f32[o + 8]  = mn.colorA[0];
      f32[o + 9]  = mn.colorA[1];
      f32[o + 10] = mn.colorA[2];
      f32[o + 11] = mn.bandFreq;

      f32[o + 12] = mn.colorB[0];
      f32[o + 13] = mn.colorB[1];
      f32[o + 14] = mn.colorB[2];
      f32[o + 15] = mn.surfaceStyle;

      f32[o + 16] = mn.ringColor[0];
      f32[o + 17] = mn.ringColor[1];
      f32[o + 18] = mn.ringColor[2];
      f32[o + 19] = mn.seedOffset;

      f32[o + 20] = mn.directRgb[0];
      f32[o + 21] = mn.directRgb[1];
      f32[o + 22] = mn.directRgb[2];
      f32[o + 23] = mn.altVis * mn.phaseFrac;
    } else {
      for (let k = 0; k < 24; k++) f32[o + k] = 0;
      f32[o + 1] = -1;
      f32[o + 3] = 0.05;
      f32[o + 5] = 1;
    }
  }
}
