// Biome 12: Mirror Salt Flats
// Ultra-flat flooded rose-white evaporite plains with mirror-glossy crystalline crust,
// isolated salt monoliths, brine coral pools, skimming tide-gliders, and drifting leviathans.

export default {
  id: 'mirror-salars',
  name: 'Mirror Salt Flats',
  accentColor: '#ffb5d8',
  rarity: 0.92,

  terrain: {
    baseHeight: 0.8,
    hillAmp: 6.5,
    hillFreq: 0.0040,
    ridgeWeight: 0.22,
    terraceStrength: 0.62,
    spireStrength: 0.42,
    overhangStrength: 0.06,
    archStrength: 0.08,
    caveDensity: 0.00,
    warpAmp: 6.0,
  },

  material: {
    rockPrimary:   [0.74, 0.64, 0.68], // Pearl-rose crystalline evaporite
    rockSecondary: [0.84, 0.78, 0.80], // Sunlit pale salt crust
    creviceColor:  [0.34, 0.24, 0.34], // Dusty mauve brine seams
    topCoverColor: [0.90, 0.82, 0.86], // Mirror-bright blush-white salt flats
    emissiveColor: [1.00, 0.46, 0.78], // Bioluminescent magenta-coral brine pools
    emissiveStrength: 1.45,
    roughness: 0.14,
    strataScale: 0.38,
  },

  atmosphere: {
    skyZenith:     [0.06, 0.10, 0.28],
    skyHorizon:    [0.78, 0.54, 0.62],
    fogColor:      [0.62, 0.44, 0.54],
    fogDensity:    0.00060,
    sunTint:       [1.00, 0.92, 0.94],
    ambientSky:    [0.44, 0.36, 0.52],
    ambientGround: [0.34, 0.26, 0.30],
  },

  ecology: {
    floraA:   [0.74, 0.52, 0.64],
    floraB:   [0.98, 0.76, 0.88],
    accentA:  [1.00, 0.46, 0.78],
    accentB:  [0.62, 0.88, 1.00],
    critterA: [0.70, 0.44, 0.62],
    critterB: [1.00, 0.72, 0.88],
    aquaticA: [0.68, 0.32, 0.58],
    aquaticB: [1.00, 0.52, 0.82],
    glowScale: 1.00,
  },

  compatible: {
    ground: [
      { id: 'saltPillar',     placement: 'shore', density: 0.26 },
      { id: 'crystalCluster', placement: 'shore', density: 0.22 },
      { id: 'frostFern',      placement: 'shore', density: 0.22 },
      { id: 'bismuthHopper',  placement: 'shore', density: 0.18 },
      { id: 'featherReed',    placement: 'shore', density: 0.22 },
    ],
    ceiling: [],
    submerged: [
      { id: 'coralFan',    density: 0.42 },
      { id: 'seaAnemone',  density: 0.38 },
      { id: 'abyssalVent', density: 0.18 },
    ],
    airCritters: [
      { id: 'tideGlider',   weight: 1.05 },
      { id: 'prismKite',    weight: 0.95 },
      { id: 'skyLeviathan', weight: 0.70 },
      { id: 'skyRay',       weight: 0.85 },
      { id: 'crystalMoth',  weight: 0.85 },
    ],
    waterCritters: [
      { id: 'reefMedusa',  weight: 1.00 },
      { id: 'reefSwimmer', weight: 0.90 },
    ],
    motes: [
      { id: 'sporeMote',      density: 0.13 },
      { id: 'gossamerSprite', density: 0.12 },
    ],
    structures: [
      { id: 'harmonicSundial' },
      { id: 'seaBeacon' },
      { id: 'tidalArchway' },
      { id: 'crystalMonolith' },
    ],
  },

  quotas: { ground: 2, ceiling: 0, submerged: 2, air: 2, water: 1, mote: 1, structure: 2 },

  audio: {
    baseFreq: 87.31, // F2 — ethereal reflective harmonic stillness
    chordRatios: [1.0, 1.5, 2.0, 2.25],
    windCutoff: 410,
    chimeRate: 0.56,
    surfStrength: 0.40,
  },
};
