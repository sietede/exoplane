// Biome 7: Bismuth Ziggurats
// Hyper-terraced geometric iridescent metallic plateaus, fine micro-banded gunmetal & bronze strata,
// stepped hopper crystals, harmonic sundials, and darting prism-kites & arc-wisps.

export default {
  id: 'bismuth-ziggurats',
  name: 'Bismuth Ziggurats',
  accentColor: '#e8b44c',
  rarity: 0.95,

  terrain: {
    baseHeight: 26.0,
    hillAmp: 30.0,
    hillFreq: 0.0044,
    ridgeWeight: 0.26,
    terraceStrength: 1.00,
    spireStrength: 0.46,
    overhangStrength: 0.10,
    archStrength: 0.22,
    caveDensity: 0.26,
    warpAmp: 9.0,
  },

  material: {
    rockPrimary:   [0.14, 0.16, 0.22], // Dark gunmetal metallic base
    rockSecondary: [0.44, 0.31, 0.20], // Iridescent oxidized bronze & rose-gold banding
    creviceColor:  [0.05, 0.07, 0.12], // Deep anodized indigo crevices
    topCoverColor: [0.22, 0.46, 0.48], // Peacock-teal iridescent metallic sheen
    emissiveColor: [1.00, 0.72, 0.24], // Warm amber-gold geometric seams
    emissiveStrength: 1.65,
    roughness: 0.20,
    strataScale: 0.56,
  },

  atmosphere: {
    skyZenith:     [0.07, 0.08, 0.20],
    skyHorizon:    [0.44, 0.34, 0.28],
    fogColor:      [0.26, 0.22, 0.24],
    fogDensity:    0.00072,
    sunTint:       [1.00, 0.90, 0.74],
    ambientSky:    [0.28, 0.26, 0.36],
    ambientGround: [0.14, 0.12, 0.10],
  },

  ecology: {
    floraA:   [0.20, 0.44, 0.46],
    floraB:   [0.86, 0.62, 0.24],
    accentA:  [0.98, 0.72, 0.24],
    accentB:  [0.26, 0.88, 0.90],
    critterA: [0.36, 0.50, 0.56],
    critterB: [1.00, 0.78, 0.30],
    ventA:    [0.18, 0.18, 0.24],
    ventB:    [1.00, 0.68, 0.22],
    glowScale: 1.05,
  },

  compatible: {
    ground: [
      { id: 'bismuthHopper',  density: 0.44 },
      { id: 'crystalCluster', density: 0.34 },
      { id: 'voltaicSpire',   density: 0.20 },
      { id: 'obsidianBlade',  density: 0.26 },
      { id: 'frostFern',      density: 0.24 },
      { id: 'sporeVent',      density: 0.18 },
    ],
    ceiling: [
      { id: 'icicleCluster', density: 0.42 },
    ],
    submerged: [],
    airCritters: [
      { id: 'prismKite',     weight: 1.05 },
      { id: 'arcWisp',       weight: 0.90 },
      { id: 'lanternScarab', weight: 0.90 },
      { id: 'crystalMoth',   weight: 0.85 },
      { id: 'skyRay',        weight: 0.75 },
    ],
    waterCritters: [],
    motes: [
      { id: 'sporeMote', density: 0.14 },
    ],
    structures: [
      { id: 'harmonicSundial' },
      { id: 'triSpireCairn' },
      { id: 'crystalMonolith' },
      { id: 'alienObelisk' },
    ],
  },

  quotas: { ground: 3, ceiling: 1, submerged: 0, air: 2, water: 0, mote: 1, structure: 2 },

  audio: {
    baseFreq: 65.41, // C2 — resonant metallic fifths
    chordRatios: [1.0, 1.5, 2.0, 3.0],
    windCutoff: 580,
    chimeRate: 0.58,
  },
};
