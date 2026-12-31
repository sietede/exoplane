// Biome 10: Crimson Velvet Highlands
// Expansive scarlet-and-burgundy highland ridges, deep misty valleys, armored crimson cycads,
// swaying feather-reeds, soaring plume-gliders, and drifting sky-leviathans.

export default {
  id: 'crimson-highlands',
  name: 'Crimson Velvet Highlands',
  accentColor: '#ff4f72',
  rarity: 1.0,

  terrain: {
    baseHeight: 28.0,
    hillAmp: 38.0,
    hillFreq: 0.0034,
    ridgeWeight: 0.56,
    terraceStrength: 0.18,
    spireStrength: 0.22,
    overhangStrength: 0.36,
    archStrength: 0.30,
    caveDensity: 0.24,
    warpAmp: 15.0,
  },

  material: {
    rockPrimary:   [0.16, 0.12, 0.16], // Deep slate-charcoal highland rock
    rockSecondary: [0.34, 0.14, 0.18], // Russet-plum stratified cliffs
    creviceColor:  [0.06, 0.03, 0.05], // Dark shadowed valley fissures
    topCoverColor: [0.62, 0.14, 0.20], // Rich crimson & scarlet velvet moss
    emissiveColor: [1.00, 0.34, 0.52], // Warm rose-magenta bioluminescence
    emissiveStrength: 1.25,
    roughness: 0.78,
    strataScale: 0.20,
  },

  atmosphere: {
    skyZenith:     [0.09, 0.14, 0.28],
    skyHorizon:    [0.58, 0.34, 0.38],
    fogColor:      [0.40, 0.22, 0.28],
    fogDensity:    0.00084,
    sunTint:       [1.00, 0.86, 0.82],
    ambientSky:    [0.34, 0.24, 0.32],
    ambientGround: [0.22, 0.08, 0.10],
  },

  ecology: {
    floraA:   [0.48, 0.10, 0.16],
    floraB:   [0.92, 0.32, 0.38],
    accentA:  [1.00, 0.42, 0.56],
    accentB:  [1.00, 0.76, 0.38],
    critterA: [0.58, 0.16, 0.26],
    critterB: [1.00, 0.52, 0.62],
    ventA:    [0.18, 0.12, 0.16],
    ventB:    [1.00, 0.38, 0.28],
    glowScale: 1.00,
  },

  compatible: {
    ground: [
      { id: 'crimsonCycad',   density: 0.44 },
      { id: 'featherReed',    density: 0.52 },
      { id: 'canopyUmbrella', density: 0.24 },
      { id: 'bladderTree',    density: 0.26 },
      { id: 'glowFungus',     density: 0.28 },
      { id: 'ashCairn',       density: 0.12 },
    ],
    ceiling: [
      { id: 'lanternVine',    density: 0.42 },
      { id: 'hangingTendril', density: 0.36 },
    ],
    submerged: [],
    airCritters: [
      { id: 'plumeGlider',  weight: 1.10 },
      { id: 'skyLeviathan', weight: 0.65 },
      { id: 'skyRay',       weight: 0.90 },
      { id: 'crystalMoth',  weight: 0.85 },
      { id: 'ashDrifter',   weight: 0.75 },
    ],
    waterCritters: [],
    motes: [
      { id: 'gossamerSprite', density: 0.16 },
      { id: 'sporeMote',      density: 0.14 },
    ],
    structures: [
      { id: 'triSpireCairn' },
      { id: 'stoneRing' },
      { id: 'alienObelisk' },
      { id: 'sunkenRibVault' },
    ],
  },

  quotas: { ground: 3, ceiling: 1, submerged: 0, air: 2, water: 0, mote: 1, structure: 2 },

  audio: {
    baseFreq: 55.0, // A1 — sweeping highland minor ninth
    chordRatios: [1.0, 1.2, 1.5, 2.25],
    windCutoff: 490,
    chimeRate: 0.30,
  },
};
