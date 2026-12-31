// Biome 4: Abyssal Archipelago
// Bioluminescent sapphire/teal ocean, glowing shallow coral & anemone shelves, towering basalt
// sea stacks, coastal arches, wave-skimming tide-gliders, sky-leviathans, and marine swimmers.

export default {
  id: 'abyssal-ocean',
  name: 'Abyssal Archipelago',
  accentColor: '#22d0ff',
  rarity: 0.95,

  terrain: {
    baseHeight: -16.5,
    hillAmp: 12.5,
    hillFreq: 0.0056,
    ridgeWeight: 0.44,
    terraceStrength: 0.24,
    spireStrength: 1.15,     // Towering anchored basalt sea stacks & archipelago islets
    overhangStrength: 0.56,  // Sea-carved cliff overhangs
    archStrength: 0.86,      // Natural coastal sea arches spanning headlands & stacks
    caveDensity: 0.14,       // Occasional sea grottos without hollowing deep seafloor
    warpAmp: 15.5,
  },

  material: {
    rockPrimary:   [0.06, 0.10, 0.16], // Dark wet marine basalt
    rockSecondary: [0.09, 0.21, 0.27], // Blue-slate sea cliff strata
    creviceColor:  [0.02, 0.04, 0.08], // Deep abyssal rock fissures
    topCoverColor: [0.08, 0.36, 0.42], // Sea-spray teal lichen / shallow coral crust
    emissiveColor: [0.12, 0.86, 1.00], // Bioluminescent cyan seabed & grotto veins
    emissiveStrength: 1.75,
    roughness: 0.48,
    strataScale: 0.20,
  },

  atmosphere: {
    skyZenith:     [0.02, 0.11, 0.28],
    skyHorizon:    [0.14, 0.44, 0.56],
    fogColor:      [0.08, 0.28, 0.40],
    fogDensity:    0.00082,
    sunTint:       [0.92, 0.98, 1.00],
    ambientSky:    [0.18, 0.40, 0.52],
    ambientGround: [0.04, 0.14, 0.22],
  },

  ecology: {
    floraA:   [0.04, 0.34, 0.38],
    floraB:   [0.14, 0.84, 0.80],
    accentA:  [0.10, 0.86, 1.00],
    accentB:  [0.84, 0.28, 0.94],
    critterA: [0.10, 0.44, 0.68],
    critterB: [0.26, 0.96, 1.00],
    aquaticA: [0.06, 0.54, 0.62],
    aquaticB: [0.16, 0.94, 1.00],
    ventA:    [0.06, 0.14, 0.22],
    ventB:    [0.16, 0.95, 1.00],
    glowScale: 1.08,
  },

  compatible: {
    ground: [
      { id: 'coralFan',       placement: 'shore', density: 0.34 },
      { id: 'alienFrond',     placement: 'shore', density: 0.32 },
      { id: 'saltPillar',     placement: 'shore', density: 0.18 },
      { id: 'voltaicSpire',   placement: 'shore', density: 0.12 },
      { id: 'canopyUmbrella', placement: 'shore', density: 0.20 },
    ],
    ceiling: [
      { id: 'hangingTendril', density: 0.38 },
      { id: 'lanternVine',    density: 0.34 },
    ],
    submerged: [
      { id: 'giantKelp',   density: 0.48 },
      { id: 'coralFan',    density: 0.54 },
      { id: 'seaAnemone',  density: 0.48 },
      { id: 'tubeGarden',  density: 0.40 },
      { id: 'abyssalVent', density: 0.22 },
    ],
    airCritters: [
      { id: 'tideGlider',   weight: 1.05 },
      { id: 'skyLeviathan', weight: 0.70 },
      { id: 'jellyFloater', weight: 0.75 },
      { id: 'skyRay',       weight: 0.80 },
    ],
    waterCritters: [
      { id: 'reefSwimmer', weight: 1.00 },
      { id: 'abyssalEel',  weight: 0.90 },
      { id: 'reefMedusa',  weight: 0.90 },
    ],
    motes: [
      { id: 'sporeMote', density: 0.13 },
    ],
    structures: [
      { id: 'seaBeacon' },
      { id: 'tidalArchway' },
      { id: 'sunkenRibVault' },
    ],
  },

  quotas: { ground: 2, ceiling: 1, submerged: 3, air: 2, water: 2, mote: 1, structure: 2 },

  audio: {
    baseFreq: 58.27, // Bb1 — deep maritime harmonic drone
    chordRatios: [1.0, 1.5, 1.875, 2.25],
    windCutoff: 360,
    chimeRate: 0.32,
    surfStrength: 1.0, // Drives gentle rhythmic ocean swell/surf audio layer
  },
};
