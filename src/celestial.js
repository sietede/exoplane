// Deterministic seed-driven celestial system:
// Dynamic sun(s), moon(s) (ringed gas giants & rocky/icy moons), independent orbital trajectories,
// phase-accurate moonlight, dominant shadow-light selection, and day/twilight/night atmosphere blending.

import { MAX_SUNS, MAX_MOONS, DAY_CYCLE_DEFAULT_SECONDS } from './config.js';
import { pcg32, hashToFloat01 } from './seed.js';

export const SUN_SLOTS = Math.max(1, MAX_SUNS);
export const MOON_SLOTS = Math.max(1, MAX_MOONS);

// CelestialUniforms byte layout (all vec4-aligned, exact match to WGSL CelestialUniforms):
//   counts: vec4<u32>   (16 B)
//   env:    vec4<f32>   (16 B)
//   suns:   SUN_SLOTS  * 32 B (2 * vec4<f32> each)
//   moons:  MOON_SLOTS * 96 B (6 * vec4<f32> each)
export const CELESTIAL_BUFFER_BYTES = 32 + SUN_SLOTS * 32 + MOON_SLOTS * 96;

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

// Independent index-keyed PRNG helper so changing MAX_SUNS/MAX_MOONS preserves earlier body indices.
function bodyRand(seed, salt, bodyIdx, channel) {
  let h = (seed >>> 0) ^ (salt >>> 0);
  h = pcg32(h ^ Math.imul((bodyIdx + 1) | 0, 374761393));
  h = pcg32(h ^ Math.imul((channel + 1) | 0, 668265263));
  return hashToFloat01(h);
}

// Compute unit direction on a tilted orbital great circle at angle theta.
// theta = 0: rising on horizon; theta = pi/2: peak elevation cos(tilt); theta = pi: setting.
function evalOrbitDir(theta, tilt, azimuth) {
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const lx = c;
  const ly = s * Math.cos(tilt);
  const lz = s * Math.sin(tilt);
  const ca = Math.cos(azimuth);
  const sa = Math.sin(azimuth);
  return normalize3(
    lx * ca - lz * sa,
    ly,
    lx * sa + lz * ca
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
    // ~82% worlds have 1 moon; ~18% are darker moonless starlit worlds
    return r < 0.18 ? 0 : 1;
  }
  if (r < 0.14) return 0;
  const span = (r - 0.14) / 0.86;
  return 1 + Math.min(MAX_MOONS - 1, Math.floor(span * MAX_MOONS));
}

export function createCelestialSystem(seed) {
  const s = seed >>> 0;
  const sunCount = pickSunCount(s);
  const moonCount = pickMoonCount(s);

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

    const periodScale = i === 0
      ? lerp(0.78, 1.45, bodyRand(s, 0xA11002, i, 0))
      : lerp(0.62, 1.75, bodyRand(s, 0xA11002, i, 0));
    const periodSec = DAY_CYCLE_DEFAULT_SECONDS * periodScale;

    // Primary sun starts comfortably above the horizon (heading toward afternoon/sunset)
    // so the world opens brightly lit and transitions smoothly into twilight & night.
    const initialPhase = i === 0
      ? lerp(0.55, 1.85, bodyRand(s, 0xA11002, i, 1))
      : bodyRand(s, 0xA11002, i, 1) * TWO_PI;

    // Tilt from zenith: 16 deg (high overhead) to 56 deg (sweeping low grazing arc)
    const tiltDeg = lerp(16.0, 56.0, bodyRand(s, 0xA11002, i, 2));
    const tilt = (tiltDeg * Math.PI) / 180.0;
    const azimuth = bodyRand(s, 0xA11002, i, 3) * TWO_PI;
    const direction = bodyRand(s, 0xA11002, i, 4) < 0.5 ? 1.0 : -1.0;

    // Larger reddish stars vs tighter crisp stars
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
      periodSec,
      initialPhase,
      tilt,
      azimuth,
      direction,
    });
  }

  const moons = [];
  const primarySun = suns[0] || null;
  for (let j = 0; j < moonCount; j++) {
    const isGasGiant = bodyRand(s, 0xB22001, j, 0) < 0.58;
    const hasRings = isGasGiant
      ? bodyRand(s, 0xB22001, j, 1) < 0.84
      : bodyRand(s, 0xB22001, j, 1) < 0.18;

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
      ? lerp(0.082, 0.125, bodyRand(s, 0xB22002, j, 0))
      : lerp(0.036, 0.072, bodyRand(s, 0xB22002, j, 0));
    const ringOpacity = hasRings
      ? (isGasGiant ? lerp(0.72, 0.94, bodyRand(s, 0xB22002, j, 1)) : lerp(0.32, 0.56, bodyRand(s, 0xB22002, j, 1)))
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

    // ~30% of ringed gas giants are tidally locked in the upper sky (like a moon orbiting a gas giant);
    // all other moons follow independent inclined orbits with their own speed & bearing.
    const tidallyLocked = isGasGiant && bodyRand(s, 0xB22003, j, 0) < 0.30;

    let fixedDir = null;
    let periodSec = DAY_CYCLE_DEFAULT_SECONDS * 1.15;
    let initialPhase = 0.0;
    let tilt = 0.5;
    let azimuth = 0.0;
    let direction = 1.0;

    if (tidallyLocked) {
      const az = (primarySun ? primarySun.azimuth + Math.PI * 0.72 : 0.0) +
        lerp(-1.1, 1.1, bodyRand(s, 0xB22003, j, 1));
      const elevDeg = lerp(18.0, 38.0, bodyRand(s, 0xB22003, j, 2));
      const elev = (elevDeg * Math.PI) / 180.0;
      fixedDir = normalize3(Math.cos(elev) * Math.cos(az), Math.sin(elev), Math.cos(elev) * Math.sin(az));
    } else {
      // Independent period (slower or faster than primary sun) so phases & eclipses evolve naturally
      const basePeriod = primarySun ? primarySun.periodSec : DAY_CYCLE_DEFAULT_SECONDS;
      const speedRatio = lerp(0.62, 1.68, bodyRand(s, 0xB22003, j, 1));
      // Avoid near-1.0 lockstep unless intentionally tidally locked
      const adjustedRatio = Math.abs(speedRatio - 1.0) < 0.14 ? speedRatio + 0.22 : speedRatio;
      periodSec = basePeriod * adjustedRatio;

      // Offset initial phase from primary sun so the primary moon rises prominently for night
      if (j === 0 && primarySun) {
        initialPhase = (primarySun.initialPhase + Math.PI + lerp(-0.65, 0.65, bodyRand(s, 0xB22003, j, 2))) % TWO_PI;
      } else {
        initialPhase = bodyRand(s, 0xB22003, j, 2) * TWO_PI;
      }

      // Tilt from zenith: 42-68 deg => peak elevation 22-48 deg so moons stay framed in the mid-sky
      const tiltDeg = lerp(42.0, 68.0, bodyRand(s, 0xB22003, j, 3));
      tilt = (tiltDeg * Math.PI) / 180.0;
      const sunAz = primarySun ? primarySun.azimuth : 0.0;
      azimuth = sunAz + lerp(0.35, TWO_PI - 0.35, bodyRand(s, 0xB22003, j, 4));
      direction = bodyRand(s, 0xB22003, j, 5) < 0.68 ? 1.0 : -1.0; // occasional retrograde moon
    }

    // Fixed 3D inertial spin axis / ring plane normal with realistic Saturn-like obliquity (14-26 deg)
    // relative to the primary sun's orbital plane. This guarantees |dot(sunDir, ringNormal)| <= 0.44
    // at all times so the planet's cylindrical shadow ALWAYS cuts cleanly across the rings instead of
    // missing them pole-on, while staying 100% constant in world space (zero ring twisting).
    const refDir = tidallyLocked && fixedDir ? fixedDir : evalOrbitDir(Math.PI * 0.5, tilt, azimuth);
    let ringNormal;
    if (primarySun) {
      const sunU0 = evalOrbitDir(0.0, primarySun.tilt, primarySun.azimuth);
      const sunU1 = evalOrbitDir(Math.PI * 0.5, primarySun.tilt, primarySun.azimuth);
      let eclNormal = normalize3(...cross3(sunU0, sunU1));
      if (eclNormal[1] < 0) eclNormal = [-eclNormal[0], -eclNormal[1], -eclNormal[2]];

      const obliqDeg = lerp(14.0, 26.0, bodyRand(s, 0xB22004, j, 0));
      const obliq = (obliqDeg * Math.PI) / 180.0;
      const obAz = bodyRand(s, 0xB22004, j, 1) * TWO_PI;
      let tiltDir = normalize3(
        sunU0[0] * Math.cos(obAz) + sunU1[0] * Math.sin(obAz),
        sunU0[1] * Math.cos(obAz) + sunU1[1] * Math.sin(obAz),
        sunU0[2] * Math.cos(obAz) + sunU1[2] * Math.sin(obAz)
      );

      // Ensure rings open into a clear 3D ellipse from the observer's mid-sky view (not edge-on)
      // by biasing tiltDir toward/away from refDir's in-plane projection when needed.
      let cand = normalize3(
        eclNormal[0] * Math.cos(obliq) + tiltDir[0] * Math.sin(obliq),
        eclNormal[1] * Math.cos(obliq) + tiltDir[1] * Math.sin(obliq),
        eclNormal[2] * Math.cos(obliq) + tiltDir[2] * Math.sin(obliq)
      );
      if (Math.abs(dot3(cand, refDir)) < 0.28) {
        const refProj = [
          refDir[0] - eclNormal[0] * dot3(refDir, eclNormal),
          refDir[1] - eclNormal[1] * dot3(refDir, eclNormal),
          refDir[2] - eclNormal[2] * dot3(refDir, eclNormal),
        ];
        if (Math.hypot(...refProj) > 0.05) {
          tiltDir = normalize3(...refProj);
          const sign = dot3(eclNormal, refDir) >= 0 ? 1.0 : -1.0;
          const boostObliq = (25.0 * Math.PI) / 180.0;
          cand = normalize3(
            eclNormal[0] * Math.cos(boostObliq) + sign * tiltDir[0] * Math.sin(boostObliq),
            eclNormal[1] * Math.cos(boostObliq) + sign * tiltDir[1] * Math.sin(boostObliq),
            eclNormal[2] * Math.cos(boostObliq) + sign * tiltDir[2] * Math.sin(boostObliq)
          );
        }
      }
      ringNormal = cand;
    } else {
      const ringTiltRight = lerp(-0.42, 0.42, bodyRand(s, 0xB22004, j, 0));
      const ringTiltFront = lerp(0.30, 0.54, bodyRand(s, 0xB22004, j, 1));
      const refUp = Math.abs(refDir[1]) > 0.94 ? [1.0, 0.0, 0.0] : [0.0, 1.0, 0.0];
      const rRight = normalize3(...cross3(refUp, refDir));
      const rUp = normalize3(...cross3(refDir, rRight));
      ringNormal = normalize3(
        rUp[0] * 0.86 + rRight[0] * ringTiltRight - refDir[0] * ringTiltFront,
        rUp[1] * 0.86 + rRight[1] * ringTiltRight - refDir[1] * ringTiltFront,
        rUp[2] * 0.86 + rRight[2] * ringTiltRight - refDir[2] * ringTiltFront
      );
    }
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
      tidallyLocked,
      fixedDir,
      periodSec,
      initialPhase,
      tilt,
      azimuth,
      direction,
      ringNormal,
      seedOffset,
    });
  }

  return {
    seed: s,
    sunCount,
    moonCount,
    suns,
    moons,
  };
}

export function evaluateCelestial(system, timeSec, baseAtm) {
  // 1. Evaluate all suns
  const evalSuns = [];
  let maxSunY = -1.0;
  let totalDaylight = 0.0;
  let twilightPeak = 0.0;
  let dominantSunTint = [baseAtm.sunTint[0], baseAtm.sunTint[1], baseAtm.sunTint[2]];
  let dominantSunWeight = 0.0;

  for (let i = 0; i < system.suns.length; i++) {
    const sun = system.suns[i];
    const theta = sun.initialPhase + sun.direction * TWO_PI * (timeSec / sun.periodSec);
    const dir = evalOrbitDir(theta, sun.tilt, sun.azimuth);
    const y = dir[1];
    if (y > maxSunY) maxSunY = y;

    // Sky/atmospheric daylight contribution ramps up across twilight
    const skyDay = smoothstep(-0.12, 0.22, y);
    totalDaylight = Math.max(totalDaylight, skyDay * clamp(sun.intensity, 0.35, 1.0));

    // Twilight peaks cleanly around sunrise & sunset (y near 0)
    const tw = Math.exp(-Math.pow((y - 0.015) / 0.115, 2.0)) * clamp(sun.intensity, 0.4, 1.0);
    if (tw > twilightPeak) twilightPeak = tw;

    // Horizon reddening for low solar angles (atmospheric Rayleigh extinction)
    const lowSun = 1.0 - smoothstep(0.02, 0.34, y);
    const horizonShift = [1.0, 0.56, 0.30];
    // Harmonize seed sun tint with biome's natural sunTint
    const blendedBase = lerp3(baseAtm.sunTint, sun.color, 0.52);
    const tinted = lerp3(blendedBase, horizonShift, lowSun * 0.58);

    // Direct illumination fades cleanly to zero right as the sun dips below the horizon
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

  // 2. Evaluate all moons (positions, ring planes, phase lighting from all suns)
  const evalMoons = [];
  let totalMoonAmbient = [0.0, 0.0, 0.0];
  let totalMoonBoost = 0.0;

  for (let j = 0; j < system.moons.length; j++) {
    const moon = system.moons[j];
    let dir;
    if (moon.tidallyLocked && moon.fixedDir) {
      dir = moon.fixedDir;
    } else {
      const theta = moon.initialPhase + moon.direction * TWO_PI * (timeSec / moon.periodSec);
      dir = evalOrbitDir(theta, moon.tilt, moon.azimuth);
    }

    // Fixed inertial 3D ring plane normal (constant in world space as the moon orbits)
    const ringNormal = moon.ringNormal;

    // Phase illumination from all suns (or fallback subtle starlight if MAX_SUNS === 0)
    let phaseSum = 0.0;
    let lightTint = [0.0, 0.0, 0.0];
    if (evalSuns.length > 0) {
      for (let i = 0; i < evalSuns.length; i++) {
        const sd = evalSuns[i];
        // Full moon when moon is opposite sun (dot = -1), new moon when aligned (dot = +1)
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
    // Keep a gentle planetshine/crescent floor so a visible moon always softly aids night visibility
    const phaseCurve = 0.20 + 0.80 * Math.pow(phaseFrac, 0.65);

    // Combine moon albedo with cool nocturnal tint + reflecting sun color
    const avgAlbedo = lerp3(moon.colorA, moon.colorB, 0.55);
    const moonHue = lerp3(
      [avgAlbedo[0] * lightTint[0], avgAlbedo[1] * lightTint[1], avgAlbedo[2] * lightTint[2]],
      [0.68, 0.78, 0.98],
      0.34
    );

    // Effective directional moonlight strength (strongest at night, softly scaled down in full daylight)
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

  // Sort moons back-to-front by angularRadius (smaller/farther first, larger/closer last)
  // so overlapping moons in multi-moon configs composite cleanly in fs_sky without GPU sorting.
  evalMoons.sort((a, b) => a.angularRadius - b.angularRadius);

  // 3. Pick the single dominant directional shadow-casting body (sun by day, moon by night)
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

  // Clamp shadow matrix elevation so grazing horizon angles never stretch/break shadow ortho bounds,
  // while primaryRgb smoothly fades toward zero near the horizon.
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

  // Nighttime sky, horizon & fog targets (deep atmospheric nocturnal palette tinted by biome)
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

  // Twilight accent colors (harmonized with dominant sun color + biome)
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

  // Night ambient floor: starlight + alien airglow keeps moonless nights readable,
  // while moon(s) lift ambient bounce and add soft directional moonlight.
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

  // Gently lift exposure & bloom at night so moonlight silhouettes and bioluminescence shine
  const exposure = lerp(1.04 - moonAirglow * 0.04, 0.90, daylight);
  const bloomStrength = lerp(0.36, 0.28, daylight);

  // Human-readable time-of-day label for HUD
  let phaseLabel = 'Night';
  if (daylight > 0.62) {
    phaseLabel = 'Day';
  } else if (twilight > 0.28) {
    // Check whether primary sun is rising or setting
    const s0 = system.suns[0];
    if (s0) {
      const th = (((s0.initialPhase + s0.direction * TWO_PI * (timeSec / s0.periodSec)) % TWO_PI) + TWO_PI) % TWO_PI;
      const rising = (s0.direction > 0 ? Math.cos(th) > 0 : Math.cos(th) < 0);
      phaseLabel = rising ? 'Dawn' : 'Dusk';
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
  // Header: counts (vec4<u32>) + env (vec4<f32>)
  u32[0] = state.sunCount >>> 0;
  u32[1] = state.moonCount >>> 0;
  u32[2] = state.primaryIdx >>> 0;
  u32[3] = state.primaryIsMoon >>> 0;

  f32[4] = state.daylight;
  f32[5] = state.twilight;
  f32[6] = state.nightVis;
  f32[7] = state.shadowEnabled ? 1.0 : 0.0;

  // Suns array: SUN_SLOTS * 8 floats starting at float index 8
  const sunBase = 8;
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
