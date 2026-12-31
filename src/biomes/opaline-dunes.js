// Biome 8: Opaline Dune Sea
// Wide, unobstructed, ultra-smooth rolling pastel apricot-and-lavender dunes,
// swaying feather-reeds, spiral horn flora, drifting sky-leviathans & gossamer seed-sprites.

export default {
  id: 'opaline-dunes',
  name: 'Opaline Dune Sea',
  accentColor: '#f6a8c8',
  rarity: 1.0,

  terrain: {
    baseHeight: 11.0,
    hillAmp: 20.0,
    hillFreq: 0.0026,
    ridgeWeight: 0.08,
    terraceStrength: 0.00,
    spireStrength: 0.00,
    overhangStrength: 0.04,
    archStrength: 0.00,
    caveDensity: 0.02,
    warpAmp: 6.0,
  },

  material: {
    rockPrimary:   [0.64, 0.44, 0.42], // Warm dusty rose-apricot dune sand
    rockSecondary: [0.52, 0.42, 0.54], // Soft lavender shadow strata
    creviceColor:  [0.26, 0.18, 0.28], // Deep lilac troughs
    topCoverColor: [0.84, 0.68, 0.60], // Pearlescent sunlit peach-ivory crests
    emissiveColor: [0.98, 0.64, 0.92], // Soft opal violet-pink shimmer
    emissiveStrength: 1.10,
    roughness: 0.64,
    strataScale: 0.12,
  },

  atmosphere: {
    skyZenith:     [0.18, 0.16, 0.36],
    skyHorizon:    [0.76, 0.56, 0.54],
    fogColor:      [0.60, 0.46, 0.48],
    fogDensity:    0.00070,
    sunTint:       [1.00, 0.90, 0.82],
    ambientSky:    [0.46, 0.36, 0.48],
    ambientGround: [0.28, 0.20, 0.20],
  },

  ecology: {
    floraA:   [0.62, 0.42, 0.46],
    floraB:   [0.94, 0.72, 0.66],
    accentA:  [0.96, 0.58, 0.86],
    accentB:  [0.72, 0.86, 1.00],
    critterA: [0.68, 0.52, 0.66],
    critterB: [1.00, 0.78, 0.88],
    glowScale: 0.95,
  },

  compatible: {
    ground: [
      { id: 'featherReed',     density: 0.34 },
      { id: 'spiralHornFlora', density: 0.22 },
      { id: 'saltPillar',      density: 0.14 },
      { id: 'crystalCluster',  density: 0.15 },
      { id: 'alienFrond',      density: 0.20 },
    ],
    ceiling: [],
    submerged: [],
    airCritters: [
      { id: 'skyLeviathan', weight: 0.85 },
      { id: 'skyRay',       weight: 1.00 },
      { id: 'plumeGlider',  weight: 0.90 },
      { id: 'aeroNautilus', weight: 0.80 },
      { id: 'jellyFloater', weight: 0.70 },
    ],
    waterCritters: [],
    motes: [
      { id: 'gossamerSprite', density: 0.18 },
      { id: 'sporeMote',      density: 0.14 },
    ],
    structures: [
      { id: 'harmonicSundial' },
      { id: 'stoneRing' },
      { id: 'triSpireCairn' },
      { id: 'alienObelisk' },
    ],
  },

  quotas: { ground: 2, ceiling: 0, submerged: 0, air: 2, water: 0, mote: 1, structure: 2 },

  audio: {
    baseFreq: 73.42, // D2 — dreamy open lydian wind-harp
    chordRatios: [1.0, 1.25, 1.5, 1.875],
    windCutoff: 460,
    chimeRate: 0.42,
  },
};
