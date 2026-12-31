// Biome 14: Obsidian Rift Trench
// Steep glossy jet-black volcanic glass fjords plunging into dark deep-water channels,
// razor obsidian blade fans, ember-lit underwater vents, abyssal eels, and ash-drifters.

export default {
  id: 'obsidian-trench',
  name: 'Obsidian Rift Trench',
  accentColor: '#ff5c38',
  rarity: 0.94,

  terrain: {
    baseHeight: -8.5,
    hillAmp: 44.0,
    hillFreq: 0.0046,
    ridgeWeight: 0.86,
    terraceStrength: 0.22,
    spireStrength: 0.62,
    overhangStrength: 0.62,
    archStrength: 0.42,
    caveDensity: 0.52,
    warpAmp: 18.0,
  },

  material: {
    rockPrimary:   [0.04, 0.04, 0.06], // Glossy jet-black volcanic glass
    rockSecondary: [0.10, 0.11, 0.16], // Fractured dark slate-silver obsidian
    creviceColor:  [0.02, 0.02, 0.03], // Abyssal rift seams
    topCoverColor: [0.14, 0.10, 0.12], // Scorched dark charcoal ridge cap
    emissiveColor: [1.00, 0.32, 0.14], // Deep magma-crimson seabed & cavern veins
    emissiveStrength: 1.90,
    roughness: 0.18,
    strataScale: 0.24,
  },

  atmosphere: {
    skyZenith:     [0.03, 0.04, 0.12],
    skyHorizon:    [0.34, 0.15, 0.14],
    fogColor:      [0.20, 0.10, 0.12],
    fogDensity:    0.00084,
    sunTint:       [1.00, 0.78, 0.64],
    ambientSky:    [0.20, 0.16, 0.26],
    ambientGround: [0.12, 0.05, 0.04],
  },

  ecology: {
    floraA:   [0.14, 0.10, 0.12],
    floraB:   [0.98, 0.38, 0.16],
    accentA:  [1.00, 0.36, 0.16],
    accentB:  [1.00, 0.70, 0.24],
    critterA: [0.18, 0.14, 0.18],
    critterB: [1.00, 0.44, 0.18],
    aquaticA: [0.24, 0.10, 0.14],
    aquaticB: [1.00, 0.42, 0.18],
    ventA:    [0.08, 0.08, 0.10],
    ventB:    [1.00, 0.38, 0.12],
    glowScale: 1.15,
  },

  compatible: {
    ground: [
      { id: 'obsidianBlade',  placement: 'shore', density: 0.38 },
      { id: 'ashCairn',       placement: 'shore', density: 0.28 },
      { id: 'sinterGeyser',   placement: 'shore', density: 0.24 },
      { id: 'crystalCluster', placement: 'shore', density: 0.24 },
      { id: 'voltaicSpire',   placement: 'shore', density: 0.18 },
    ],
    ceiling: [
      { id: 'icicleCluster',  density: 0.42 },
      { id: 'hangingTendril', density: 0.36 },
    ],
    submerged: [
      { id: 'abyssalVent', density: 0.32 },
      { id: 'tubeGarden',  density: 0.42 },
      { id: 'giantKelp',   density: 0.36 },
      { id: 'seaAnemone',  density: 0.34 },
    ],
    airCritters: [
      { id: 'ashDrifter',  weight: 1.05 },
      { id: 'plumeGlider', weight: 0.90 },
      { id: 'tideGlider',  weight: 0.90 },
      { id: 'ribbonWyrm',  weight: 0.85 },
      { id: 'jellyFloater',weight: 0.70 },
    ],
    waterCritters: [
      { id: 'abyssalEel',  weight: 1.05 },
      { id: 'reefSwimmer', weight: 0.90 },
      { id: 'reefMedusa',  weight: 0.80 },
    ],
    motes: [
      { id: 'sporeMote', density: 0.16 },
    ],
    structures: [
      { id: 'sunkenRibVault' },
      { id: 'seaBeacon' },
      { id: 'tidalArchway' },
      { id: 'triSpireCairn' },
    ],
  },

  quotas: { ground: 3, ceiling: 1, submerged: 2, air: 2, water: 2, mote: 1, structure: 2 },

  audio: {
    baseFreq: 46.25, // F#1 — deep cavernous volcanic fjord bass
    chordRatios: [1.0, 1.5, 1.78, 2.0],
    windCutoff: 340,
    chimeRate: 0.24,
    surfStrength: 0.85,
  },
};
