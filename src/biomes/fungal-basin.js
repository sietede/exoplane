// Biome 0: Bioluminescent Fungal Basin
// Deep indigo/teal canyons, overhanging shelves, glowing alien fungi, bladder-trees,
// lantern vines, pulsing jelly-floaters, aero-nautiluses, and ribbon-wyrms.

export default {
  id: 'fungal-basin',
  name: 'Bioluminescent Fungal Basin',
  accentColor: '#3bf4d1',
  rarity: 1.02,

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

  ecology: {
    floraA:   [0.05, 0.38, 0.36],
    floraB:   [0.14, 0.78, 0.72],
    accentA:  [0.08, 0.90, 0.84],
    accentB:  [0.84, 0.20, 0.92],
    critterA: [0.18, 0.92, 0.90],
    critterB: [0.92, 0.32, 0.88],
    ventA:    [0.12, 0.20, 0.28],
    ventB:    [0.14, 0.90, 0.84],
    glowScale: 1.08,
  },

  compatible: {
    ground: [
      { id: 'glowFungus',     density: 0.46 },
      { id: 'bladderTree',    density: 0.34 },
      { id: 'canopyUmbrella', density: 0.28 },
      { id: 'alienFrond',     density: 0.34 },
      { id: 'sporeVent',      density: 0.22 },
      { id: 'ichorBlister',   density: 0.18 },
      { id: 'voltaicSpire',   density: 0.09 },
    ],
    ceiling: [
      { id: 'hangingTendril', density: 0.46 },
      { id: 'lanternVine',    density: 0.48 },
      { id: 'slimeDrip',      density: 0.32 },
    ],
    submerged: [],
    airCritters: [
      { id: 'jellyFloater', weight: 1.05 },
      { id: 'aeroNautilus', weight: 1.00 },
      { id: 'ribbonWyrm',   weight: 0.85 },
      { id: 'crystalMoth',  weight: 0.80 },
    ],
    waterCritters: [],
    motes: [
      { id: 'sporeMote',      density: 0.18 },
      { id: 'gossamerSprite', density: 0.15 },
    ],
    structures: [
      { id: 'alienObelisk' },
      { id: 'stoneRing' },
      { id: 'sunkenRibVault' },
    ],
  },

  quotas: { ground: 3, ceiling: 1, submerged: 0, air: 2, water: 0, mote: 1, structure: 2 },

  audio: {
    baseFreq: 65.41, // C2
    chordRatios: [1.0, 1.5, 1.798, 2.25],
    windCutoff: 420,
    chimeRate: 0.38,
  },
};
