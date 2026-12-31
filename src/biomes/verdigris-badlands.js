// Biome 13: Verdigris Badlands
// Deeply incised oxidized bronze gorges, malachite-turquoise copper patina cliffs,
// twisted canyon fins, coiled succulents, bismuth hoppers, and weaving ribbon-wyrms.

export default {
  id: 'verdigris-badlands',
  name: 'Verdigris Badlands',
  accentColor: '#3fd6b8',
  rarity: 1.0,

  terrain: {
    baseHeight: 24.0,
    hillAmp: 36.0,
    hillFreq: 0.0052,
    ridgeWeight: 0.78,
    terraceStrength: 0.48,
    spireStrength: 0.44,
    overhangStrength: 0.76,
    archStrength: 0.50,
    caveDensity: 0.40,
    warpAmp: 24.0,
  },

  material: {
    rockPrimary:   [0.30, 0.20, 0.12], // Oxidized raw umber & dark bronze cliffs
    rockSecondary: [0.16, 0.44, 0.38], // Streaked malachite/verdigris mineral veins
    creviceColor:  [0.09, 0.06, 0.05], // Deep weathered copper shadows
    topCoverColor: [0.22, 0.58, 0.48], // Bright oxidized turquoise patina crust
    emissiveColor: [0.28, 0.96, 0.78], // Luminous teal-copper mineral glow
    emissiveStrength: 1.45,
    roughness: 0.50,
    strataScale: 0.30,
  },

  atmosphere: {
    skyZenith:     [0.08, 0.18, 0.26],
    skyHorizon:    [0.52, 0.46, 0.32],
    fogColor:      [0.34, 0.36, 0.28],
    fogDensity:    0.00086,
    sunTint:       [1.00, 0.90, 0.68],
    ambientSky:    [0.28, 0.36, 0.34],
    ambientGround: [0.16, 0.12, 0.08],
  },

  ecology: {
    floraA:   [0.14, 0.44, 0.36],
    floraB:   [0.34, 0.86, 0.70],
    accentA:  [0.26, 0.96, 0.80],
    accentB:  [0.92, 0.62, 0.24],
    critterA: [0.42, 0.32, 0.20],
    critterB: [0.34, 0.96, 0.82],
    ventA:    [0.28, 0.18, 0.12],
    ventB:    [0.32, 0.96, 0.78],
    glowScale: 1.05,
  },

  compatible: {
    ground: [
      { id: 'spiralHornFlora', density: 0.38 },
      { id: 'bismuthHopper',   density: 0.30 },
      { id: 'obsidianBlade',   density: 0.26 },
      { id: 'crystalCluster',  density: 0.30 },
      { id: 'voltaicSpire',    density: 0.16 },
      { id: 'sporeVent',       density: 0.24 },
      { id: 'alienFrond',      density: 0.26 },
    ],
    ceiling: [
      { id: 'hangingTendril', density: 0.42 },
      { id: 'icicleCluster',  density: 0.36 },
    ],
    submerged: [],
    airCritters: [
      { id: 'ribbonWyrm',    weight: 1.00 },
      { id: 'lanternScarab', weight: 0.95 },
      { id: 'ashDrifter',    weight: 0.90 },
      { id: 'skyRay',        weight: 0.85 },
      { id: 'arcWisp',       weight: 0.75 },
    ],
    waterCritters: [],
    motes: [
      { id: 'sporeMote', density: 0.16 },
    ],
    structures: [
      { id: 'sunkenRibVault' },
      { id: 'stoneRing' },
      { id: 'alienObelisk' },
      { id: 'triSpireCairn' },
    ],
  },

  quotas: { ground: 3, ceiling: 1, submerged: 0, air: 2, water: 0, mote: 1, structure: 2 },

  audio: {
    baseFreq: 61.74, // B1 — warm brassy copper-gorge resonance
    chordRatios: [1.0, 1.333, 1.5, 2.25],
    windCutoff: 540,
    chimeRate: 0.34,
  },
};
