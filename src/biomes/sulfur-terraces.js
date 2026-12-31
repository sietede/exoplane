// Biome 9: Sulfur Sinter Terraces
// Geothermal acid-gold travertine pool basins, blackened basalt rims, steaming sinter geysers,
// bladder-trees, soaring ash-drifters, and luminous thermal spring tube-gardens.

export default {
  id: 'sulfur-terraces',
  name: 'Sulfur Sinter Terraces',
  accentColor: '#e9f23b',
  rarity: 0.95,

  terrain: {
    baseHeight: 5.5,
    hillAmp: 19.0,
    hillFreq: 0.0048,
    ridgeWeight: 0.36,
    terraceStrength: 0.84,
    spireStrength: 0.30,
    overhangStrength: 0.24,
    archStrength: 0.32,
    caveDensity: 0.20,
    warpAmp: 14.0,
  },

  material: {
    rockPrimary:   [0.14, 0.14, 0.12], // Charcoal geothermal basalt
    rockSecondary: [0.58, 0.54, 0.18], // Sulfur-gold mineral ledges
    creviceColor:  [0.05, 0.05, 0.04], // Dark volcanic vents
    topCoverColor: [0.80, 0.78, 0.24], // Vivid canary-sulfur & bone sinter crust
    emissiveColor: [0.84, 1.00, 0.18], // Acid-chartreuse geothermal glow
    emissiveStrength: 1.70,
    roughness: 0.62,
    strataScale: 0.34,
  },

  atmosphere: {
    skyZenith:     [0.10, 0.16, 0.22],
    skyHorizon:    [0.54, 0.56, 0.28],
    fogColor:      [0.36, 0.40, 0.22],
    fogDensity:    0.00095,
    sunTint:       [1.00, 0.98, 0.74],
    ambientSky:    [0.34, 0.36, 0.24],
    ambientGround: [0.16, 0.16, 0.08],
  },

  ecology: {
    floraA:   [0.38, 0.42, 0.14],
    floraB:   [0.88, 0.86, 0.22],
    accentA:  [0.92, 1.00, 0.24],
    accentB:  [0.98, 0.64, 0.14],
    critterA: [0.34, 0.34, 0.22],
    critterB: [0.96, 0.94, 0.26],
    aquaticA: [0.32, 0.56, 0.18],
    aquaticB: [0.84, 1.00, 0.26],
    ventA:    [0.16, 0.16, 0.14],
    ventB:    [0.94, 0.96, 0.20],
    glowScale: 1.10,
  },

  compatible: {
    ground: [
      { id: 'sinterGeyser', density: 0.36 },
      { id: 'sporeVent',    density: 0.34 },
      { id: 'bladderTree',  density: 0.28 },
      { id: 'ashCairn',     density: 0.24 },
      { id: 'glowFungus',   density: 0.26 },
    ],
    ceiling: [
      { id: 'slimeDrip',      density: 0.38 },
      { id: 'hangingTendril', density: 0.30 },
    ],
    submerged: [
      { id: 'abyssalVent', density: 0.28 },
      { id: 'tubeGarden',  density: 0.40 },
      { id: 'coralFan',    density: 0.34 },
    ],
    airCritters: [
      { id: 'ashDrifter',    weight: 1.00 },
      { id: 'lanternScarab', weight: 0.95 },
      { id: 'jellyFloater',  weight: 0.85 },
      { id: 'aeroNautilus',  weight: 0.80 },
    ],
    waterCritters: [
      { id: 'reefSwimmer', weight: 0.95 },
      { id: 'abyssalEel',  weight: 0.85 },
    ],
    motes: [
      { id: 'sporeMote', density: 0.20 },
    ],
    structures: [
      { id: 'sunkenRibVault' },
      { id: 'stoneRing' },
      { id: 'alienObelisk' },
    ],
  },

  quotas: { ground: 3, ceiling: 1, submerged: 2, air: 2, water: 1, mote: 1, structure: 2 },

  audio: {
    baseFreq: 51.91, // G#1 — deep geothermal rumble
    chordRatios: [1.0, 1.333, 1.5, 1.875],
    windCutoff: 440,
    chimeRate: 0.28,
    surfStrength: 0.25,
  },
};
