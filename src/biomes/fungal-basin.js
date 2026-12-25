// Biome 0: Bioluminescent Fungal Basin
// Deep indigo/teal canyons, overhanging shelves, glowing alien fungi, hanging tendrils, jelly-floaters.

export default {
  id: 'fungal-basin',
  name: 'Bioluminescent Fungal Basin',
  accentColor: '#3bf4d1',
  rarity: 1.05,

  terrain: {
    baseHeight: 18.0,
    hillAmp: 28.0,
    hillFreq: 0.0048,
    ridgeWeight: 0.28,
    terraceStrength: 0.14,
    spireStrength: 0.12,
    overhangStrength: 0.72,
    archStrength: 0.45,
    caveDensity: 0.58,
    warpAmp: 19.0,
  },

  material: {
    rockPrimary:   [0.08, 0.11, 0.19],
    rockSecondary: [0.05, 0.20, 0.26],
    creviceColor:  [0.02, 0.04, 0.09],
    topCoverColor: [0.06, 0.36, 0.35],
    emissiveColor: [0.15, 0.96, 0.88],
    emissiveStrength: 1.55,
    roughness: 0.70,
    strataScale: 0.17,
  },

  atmosphere: {
    skyZenith:     [0.03, 0.08, 0.22],
    skyHorizon:    [0.10, 0.34, 0.42],
    fogColor:      [0.07, 0.24, 0.32],
    fogDensity:    0.00095,
    sunTint:       [0.84, 0.96, 1.00],
    ambientSky:    [0.14, 0.32, 0.42],
    ambientGround: [0.05, 0.11, 0.14],
  },

  // References into src/props/, src/entities/, and src/structures/
  props: [
    { id: 'glowFungus',     placement: 'ground',  density: 0.44, scaleMin: 0.8,  scaleMax: 2.7, colorA: [0.08, 0.88, 0.82], colorB: [0.82, 0.18, 0.92], glow: 1.75 },
    { id: 'alienFrond',     placement: 'ground',  density: 0.28, scaleMin: 1.0,  scaleMax: 2.8, colorA: [0.05, 0.36, 0.36], colorB: [0.14, 0.72, 0.64], glow: 0.35 },
    { id: 'sporeVent',      placement: 'ground',  density: 0.11, scaleMin: 1.0,  scaleMax: 2.2, colorA: [0.12, 0.20, 0.28], colorB: [0.14, 0.88, 0.82], glow: 1.25 },
    { id: 'hangingTendril', placement: 'ceiling', density: 0.42, scaleMin: 1.2,  scaleMax: 4.0, colorA: [0.14, 0.86, 0.92], colorB: [0.64, 0.24, 0.96], glow: 1.65 },
    // Rare storm-scarred / geothermal geological formations independent of weather fronts
    { id: 'voltaicSpire',   placement: 'ground',  density: 0.036, scaleMin: 1.0, scaleMax: 2.8, colorA: [0.14, 0.18, 0.34], colorB: [0.44, 0.88, 1.00], glow: 2.70 },
    { id: 'ashCairn',       placement: 'ground',  density: 0.042, scaleMin: 0.85, scaleMax: 2.2, colorA: [0.14, 0.14, 0.18], colorB: [0.96, 0.42, 0.14], glow: 2.00 },
  ],

  ambientEntities: [
    { id: 'sporeMote',    density: 0.18, scaleMin: 0.14, scaleMax: 0.30, colorA: [0.25, 1.00, 0.92], colorB: [0.92, 0.36, 1.00], glow: 2.8, speed: 0.45, orbitRadius: 5.0 },
    { id: 'jellyFloater', density: 0.032, scaleMin: 0.85, scaleMax: 1.85, colorA: [0.22, 0.95, 0.92], colorB: [0.94, 0.32, 0.86], glow: 2.4, speed: 0.55, orbitRadius: 9.0 },
  ],

  statefulEntities: [
    { id: 'jellyFloater', weight: 1.0, colorA: [0.20, 0.95, 0.92], colorB: [0.92, 0.30, 0.88], glow: 2.5 },
  ],

  structures: [
    { id: 'alienObelisk', weight: 0.7, colorA: [0.12, 0.18, 0.26], colorB: [0.20, 0.96, 0.88], glow: 2.2 },
    { id: 'stoneRing',    weight: 0.5, colorA: [0.10, 0.16, 0.24], colorB: [0.75, 0.30, 0.98], glow: 1.8 },
  ],

  audio: {
    baseFreq: 65.41, // C2
    chordRatios: [1.0, 1.5, 1.798, 2.25],
    windCutoff: 420,
    chimeRate: 0.38,
  },
};
