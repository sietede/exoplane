// Biome 1: Crystalline Shatterlands
// Dramatic dark obsidian spires, sharp ridges, luminous prismatic crystals, bismuth hoppers,
// frost-ferns, hanging icicles, darting crystal-moths, prism-kites, and crackling arc-wisps.

export default {
  id: 'crystal-shatter',
  name: 'Crystalline Shatterlands',
  accentColor: '#c06bff',
  rarity: 0.96,

  terrain: {
    baseHeight: 24.0,
    hillAmp: 36.0,
    hillFreq: 0.0044,
    ridgeWeight: 0.66,
    terraceStrength: 0.30,
    spireStrength: 0.62,
    overhangStrength: 0.42,
    archStrength: 0.35,
    caveDensity: 0.24,
    warpAmp: 14.0,
  },

  material: {
    rockPrimary:   [0.09, 0.07, 0.14],
    rockSecondary: [0.17, 0.11, 0.26],
    creviceColor:  [0.03, 0.02, 0.06],
    topCoverColor: [0.24, 0.18, 0.38],
    emissiveColor: [0.78, 0.32, 1.00],
    emissiveStrength: 1.85,
    roughness: 0.38,
    strataScale: 0.26,
  },

  atmosphere: {
    skyZenith:     [0.05, 0.04, 0.18],
    skyHorizon:    [0.26, 0.18, 0.44],
    fogColor:      [0.18, 0.12, 0.34],
    fogDensity:    0.00085,
    sunTint:       [0.98, 0.84, 0.96],
    ambientSky:    [0.24, 0.18, 0.42],
    ambientGround: [0.08, 0.05, 0.14],
  },

  ecology: {
    floraA:   [0.54, 0.22, 0.92],
    floraB:   [0.22, 0.82, 0.96],
    accentA:  [0.74, 0.26, 0.98],
    accentB:  [0.22, 0.86, 1.00],
    critterA: [0.46, 0.30, 0.86],
    critterB: [0.90, 0.42, 1.00],
    ventA:    [0.18, 0.12, 0.28],
    ventB:    [0.76, 0.36, 1.00],
    glowScale: 1.12,
  },

  compatible: {
    ground: [
      { id: 'crystalCluster', density: 0.50 },
      { id: 'bismuthHopper',  density: 0.34 },
      { id: 'frostFern',      density: 0.32 },
      { id: 'obsidianBlade',  density: 0.28 },
      { id: 'voltaicSpire',   density: 0.18 },
      { id: 'glowFungus',     density: 0.22 },
    ],
    ceiling: [
      { id: 'icicleCluster',  density: 0.46 },
      { id: 'hangingTendril', density: 0.32 },
    ],
    submerged: [],
    airCritters: [
      { id: 'crystalMoth', weight: 1.05 },
      { id: 'prismKite',   weight: 1.00 },
      { id: 'arcWisp',     weight: 0.90 },
      { id: 'skyRay',      weight: 0.75 },
    ],
    waterCritters: [],
    motes: [
      { id: 'sporeMote', density: 0.15 },
    ],
    structures: [
      { id: 'crystalMonolith' },
      { id: 'harmonicSundial' },
      { id: 'triSpireCairn' },
      { id: 'stoneRing' },
    ],
  },

  quotas: { ground: 3, ceiling: 1, submerged: 0, air: 2, water: 0, mote: 1, structure: 2 },

  audio: {
    baseFreq: 73.42, // D2
    chordRatios: [1.0, 1.5, 2.0, 2.5],
    windCutoff: 640,
    chimeRate: 0.55,
  },
};
