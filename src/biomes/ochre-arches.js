// Biome 2: Ochre Arches & Cavern Reef
// Warm rust/terracotta canyons, sweeping sandstone mega-arches, 3D cave tunnels,
// coiled horn flora, sinter geysers, lantern-scarabs, plume-gliders, and weaving ribbon-wyrms.

export default {
  id: 'ochre-arches',
  name: 'Ochre Arches & Cavern Reef',
  accentColor: '#ff944d',
  rarity: 1.02,

  terrain: {
    baseHeight: 22.0,
    hillAmp: 34.0,
    hillFreq: 0.0042,
    ridgeWeight: 0.52,
    terraceStrength: 0.68,
    spireStrength: 0.34,
    overhangStrength: 0.62,
    archStrength: 0.90,
    caveDensity: 0.76,
    warpAmp: 17.0,
  },

  material: {
    rockPrimary:   [0.44, 0.19, 0.11],
    rockSecondary: [0.62, 0.33, 0.16],
    creviceColor:  [0.14, 0.06, 0.04],
    topCoverColor: [0.72, 0.48, 0.26],
    emissiveColor: [1.00, 0.56, 0.14],
    emissiveStrength: 1.45,
    roughness: 0.84,
    strataScale: 0.32,
  },

  atmosphere: {
    skyZenith:     [0.10, 0.16, 0.34],
    skyHorizon:    [0.64, 0.34, 0.18],
    fogColor:      [0.46, 0.26, 0.16],
    fogDensity:    0.00090,
    sunTint:       [1.00, 0.82, 0.58],
    ambientSky:    [0.36, 0.26, 0.24],
    ambientGround: [0.22, 0.11, 0.06],
  },

  ecology: {
    floraA:   [0.42, 0.20, 0.10],
    floraB:   [0.86, 0.48, 0.16],
    accentA:  [0.98, 0.48, 0.12],
    accentB:  [1.00, 0.76, 0.24],
    critterA: [0.74, 0.36, 0.18],
    critterB: [1.00, 0.72, 0.30],
    ventA:    [0.36, 0.16, 0.10],
    ventB:    [1.00, 0.46, 0.12],
    glowScale: 1.02,
  },

  compatible: {
    ground: [
      { id: 'spiralHornFlora', density: 0.36 },
      { id: 'sporeVent',       density: 0.30 },
      { id: 'sinterGeyser',    density: 0.24 },
      { id: 'crimsonCycad',    density: 0.28 },
      { id: 'crystalCluster',  density: 0.24 },
      { id: 'ashCairn',        density: 0.18 },
      { id: 'alienFrond',      density: 0.22 },
    ],
    ceiling: [
      { id: 'hangingTendril', density: 0.38 },
      { id: 'icicleCluster',  density: 0.34 },
    ],
    submerged: [],
    airCritters: [
      { id: 'skyRay',        weight: 1.00 },
      { id: 'lanternScarab', weight: 0.95 },
      { id: 'ribbonWyrm',    weight: 0.90 },
      { id: 'plumeGlider',   weight: 0.85 },
      { id: 'ashDrifter',    weight: 0.80 },
    ],
    waterCritters: [],
    motes: [
      { id: 'sporeMote', density: 0.19 },
    ],
    structures: [
      { id: 'stoneRing' },
      { id: 'sunkenRibVault' },
      { id: 'alienObelisk' },
      { id: 'triSpireCairn' },
    ],
  },

  quotas: { ground: 3, ceiling: 1, submerged: 0, air: 2, water: 0, mote: 1, structure: 2 },

  audio: {
    baseFreq: 55.0, // A1
    chordRatios: [1.0, 1.333, 1.5, 2.0],
    windCutoff: 520,
    chimeRate: 0.22,
  },
};
