// Biome 11: Alabaster Karst Labyrinth
// High-frequency bleached ivory limestone towers, hollow arches, sunlit matte chalk walls,
// coiled horn flora, salt hoodoos, weaving ribbon-wyrms, and darting lantern-scarabs.

export default {
  id: 'alabaster-karst',
  name: 'Alabaster Karst Labyrinth',
  accentColor: '#e8e4d4',
  rarity: 1.0,

  terrain: {
    baseHeight: 16.0,
    hillAmp: 24.0,
    hillFreq: 0.0068,
    ridgeWeight: 0.48,
    terraceStrength: 0.36,
    spireStrength: 0.92,
    overhangStrength: 0.65,
    archStrength: 0.74,
    caveDensity: 0.62,
    warpAmp: 22.0,
  },

  material: {
    rockPrimary:   [0.72, 0.70, 0.64], // Sun-bleached chalk & parchment limestone
    rockSecondary: [0.56, 0.56, 0.54], // Cool dusty warm-grey karst bands
    creviceColor:  [0.20, 0.23, 0.28], // Crisp cool-slate eroded crevices
    topCoverColor: [0.84, 0.82, 0.74], // Pale alabaster caprock
    emissiveColor: [0.24, 0.88, 0.84], // Soft warm-turquoise cave mineral glow
    emissiveStrength: 1.20,
    roughness: 0.88,
    strataScale: 0.28,
  },

  atmosphere: {
    skyZenith:     [0.10, 0.28, 0.56],
    skyHorizon:    [0.64, 0.74, 0.80],
    fogColor:      [0.54, 0.64, 0.70],
    fogDensity:    0.00068,
    sunTint:       [1.00, 0.97, 0.90],
    ambientSky:    [0.44, 0.54, 0.66],
    ambientGround: [0.28, 0.28, 0.26],
  },

  ecology: {
    floraA:   [0.26, 0.48, 0.42],
    floraB:   [0.54, 0.82, 0.72],
    accentA:  [0.24, 0.88, 0.86],
    accentB:  [0.96, 0.80, 0.44],
    critterA: [0.36, 0.62, 0.68],
    critterB: [0.38, 0.96, 0.90],
    ventA:    [0.52, 0.50, 0.46],
    ventB:    [0.32, 0.90, 0.86],
    glowScale: 0.95,
  },

  compatible: {
    ground: [
      { id: 'spiralHornFlora', density: 0.36 },
      { id: 'saltPillar',      density: 0.30 },
      { id: 'crimsonCycad',    density: 0.30 },
      { id: 'alienFrond',      density: 0.34 },
      { id: 'crystalCluster',  density: 0.24 },
      { id: 'sporeVent',       density: 0.18 },
    ],
    ceiling: [
      { id: 'icicleCluster',  density: 0.46 },
      { id: 'lanternVine',    density: 0.42 },
      { id: 'hangingTendril', density: 0.38 },
    ],
    submerged: [],
    airCritters: [
      { id: 'ribbonWyrm',    weight: 1.05 },
      { id: 'lanternScarab', weight: 0.95 },
      { id: 'prismKite',     weight: 0.90 },
      { id: 'skyRay',        weight: 0.85 },
      { id: 'crystalMoth',   weight: 0.80 },
    ],
    waterCritters: [],
    motes: [
      { id: 'gossamerSprite', density: 0.15 },
      { id: 'sporeMote',      density: 0.14 },
    ],
    structures: [
      { id: 'harmonicSundial' },
      { id: 'triSpireCairn' },
      { id: 'stoneRing' },
      { id: 'alienObelisk' },
    ],
  },

  quotas: { ground: 3, ceiling: 1, submerged: 0, air: 2, water: 0, mote: 1, structure: 2 },

  audio: {
    baseFreq: 77.78, // Eb2 — bright sunlit open-fifth karst
    chordRatios: [1.0, 1.5, 2.0, 2.5],
    windCutoff: 620,
    chimeRate: 0.44,
  },
};
