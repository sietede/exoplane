// Biome 3: Veridian Overhangs
// Layered jade limestone cliffs, misty valleys, towering canopy umbrellas, swaying fronds,
// lantern vines, gliding sky-rays, plume-gliders, and sinuous ribbon-wyrms.

export default {
  id: 'veridian-mist',
  name: 'Veridian Overhangs',
  accentColor: '#4be886',
  rarity: 1.0,

  terrain: {
    baseHeight: 20.0,
    hillAmp: 32.0,
    hillFreq: 0.0044,
    ridgeWeight: 0.38,
    terraceStrength: 0.42,
    spireStrength: 0.25,
    overhangStrength: 0.84,
    archStrength: 0.62,
    caveDensity: 0.44,
    warpAmp: 21.0,
  },

  material: {
    rockPrimary:   [0.11, 0.22, 0.18],
    rockSecondary: [0.16, 0.32, 0.24],
    creviceColor:  [0.04, 0.09, 0.08],
    topCoverColor: [0.14, 0.50, 0.26],
    emissiveColor: [0.35, 1.00, 0.58],
    emissiveStrength: 1.15,
    roughness: 0.76,
    strataScale: 0.22,
  },

  atmosphere: {
    skyZenith:     [0.05, 0.18, 0.28],
    skyHorizon:    [0.20, 0.48, 0.44],
    fogColor:      [0.12, 0.34, 0.32],
    fogDensity:    0.00095,
    sunTint:       [0.92, 0.98, 0.84],
    ambientSky:    [0.20, 0.40, 0.36],
    ambientGround: [0.06, 0.16, 0.11],
  },

  ecology: {
    floraA:   [0.06, 0.38, 0.18],
    floraB:   [0.24, 0.80, 0.40],
    accentA:  [0.22, 0.86, 0.48],
    accentB:  [0.78, 0.94, 0.26],
    critterA: [0.12, 0.52, 0.42],
    critterB: [0.38, 0.96, 0.68],
    ventA:    [0.14, 0.20, 0.18],
    ventB:    [0.42, 0.96, 0.54],
    glowScale: 1.00,
  },

  compatible: {
    ground: [
      { id: 'canopyUmbrella', density: 0.36 },
      { id: 'alienFrond',     density: 0.58 },
      { id: 'crimsonCycad',   density: 0.40 },
      { id: 'featherReed',    density: 0.46 },
      { id: 'glowFungus',     density: 0.30 },
      { id: 'bladderTree',    density: 0.26 },
    ],
    ceiling: [
      { id: 'lanternVine',    density: 0.54 },
      { id: 'hangingTendril', density: 0.52 },
    ],
    submerged: [],
    airCritters: [
      { id: 'skyRay',       weight: 1.00 },
      { id: 'plumeGlider',  weight: 0.95 },
      { id: 'ribbonWyrm',   weight: 0.90 },
      { id: 'aeroNautilus', weight: 0.80 },
      { id: 'jellyFloater', weight: 0.70 },
    ],
    waterCritters: [],
    motes: [
      { id: 'gossamerSprite', density: 0.16 },
      { id: 'sporeMote',      density: 0.16 },
    ],
    structures: [
      { id: 'alienObelisk' },
      { id: 'stoneRing' },
      { id: 'triSpireCairn' },
    ],
  },

  quotas: { ground: 3, ceiling: 1, submerged: 0, air: 2, water: 0, mote: 1, structure: 2 },

  audio: {
    baseFreq: 61.74, // B1
    chordRatios: [1.0, 1.5, 1.875, 2.25],
    windCutoff: 380,
    chimeRate: 0.30,
  },
};
