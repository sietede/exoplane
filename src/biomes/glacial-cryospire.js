// Biome 5: Glacial Cryo-Spire
// High-altitude razor alpine peaks, bright snowfields, glossy pale-blue glacier ice walls,
// crystalline frost-ferns, hanging icicle chandeliers, and soaring frost-tinted prism-kites.

export default {
  id: 'glacial-cryospire',
  name: 'Glacial Cryo-Spire',
  accentColor: '#9be7ff',
  rarity: 1.0,

  terrain: {
    baseHeight: 38.0,
    hillAmp: 46.0,
    hillFreq: 0.0040,
    ridgeWeight: 0.92,
    terraceStrength: 0.16,
    spireStrength: 0.70,
    overhangStrength: 0.34,
    archStrength: 0.24,
    caveDensity: 0.20,
    warpAmp: 12.0,
  },

  material: {
    rockPrimary:   [0.24, 0.36, 0.48], // Pale glacier slate-blue cliff rock
    rockSecondary: [0.46, 0.64, 0.78], // Sunlit frozen blue-ice strata
    creviceColor:  [0.06, 0.13, 0.26], // Deep cobalt glacial crevasses
    topCoverColor: [0.84, 0.91, 0.96], // Bright alpine snowfields
    emissiveColor: [0.48, 0.92, 1.00], // Refracted frost-cyan glacial glow
    emissiveStrength: 1.35,
    roughness: 0.24,
    strataScale: 0.24,
  },

  atmosphere: {
    skyZenith:     [0.07, 0.20, 0.46],
    skyHorizon:    [0.54, 0.74, 0.88],
    fogColor:      [0.42, 0.62, 0.78],
    fogDensity:    0.00062,
    sunTint:       [0.92, 0.98, 1.00],
    ambientSky:    [0.42, 0.56, 0.72],
    ambientGround: [0.16, 0.26, 0.38],
  },

  ecology: {
    floraA:   [0.58, 0.80, 0.92],
    floraB:   [0.86, 0.96, 1.00],
    accentA:  [0.42, 0.86, 1.00],
    accentB:  [0.82, 0.96, 1.00],
    critterA: [0.46, 0.72, 0.90],
    critterB: [0.76, 0.96, 1.00],
    ventA:    [0.24, 0.36, 0.48],
    ventB:    [0.50, 0.92, 1.00],
    glowScale: 1.05,
  },

  compatible: {
    ground: [
      { id: 'frostFern',      density: 0.48 },
      { id: 'crystalCluster', density: 0.38 },
      { id: 'saltPillar',     density: 0.26 },
      { id: 'voltaicSpire',   density: 0.14 },
      { id: 'featherReed',    density: 0.24, scaleMax: 2.2 },
    ],
    ceiling: [
      { id: 'icicleCluster',  density: 0.52 },
      { id: 'hangingTendril', density: 0.28 },
    ],
    submerged: [],
    airCritters: [
      { id: 'prismKite',    weight: 1.1 },
      { id: 'skyLeviathan', weight: 0.6 },
      { id: 'skyRay',       weight: 0.9 },
      { id: 'crystalMoth',  weight: 0.9 },
      { id: 'arcWisp',      weight: 0.7 },
    ],
    waterCritters: [],
    motes: [
      { id: 'gossamerSprite', density: 0.14 },
      { id: 'sporeMote',      density: 0.15 },
    ],
    structures: [
      { id: 'triSpireCairn' },
      { id: 'crystalMonolith' },
      { id: 'alienObelisk' },
      { id: 'harmonicSundial' },
    ],
  },

  quotas: { ground: 3, ceiling: 1, submerged: 0, air: 2, water: 0, mote: 1, structure: 2 },

  audio: {
    baseFreq: 82.41, // E2 — crisp high-altitude harmonic
    chordRatios: [1.0, 1.5, 2.0, 2.4],
    windCutoff: 780,
    chimeRate: 0.52,
  },
};
