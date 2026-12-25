// Biome 4: Abyssal Archipelago
// Bioluminescent sapphire/teal ocean, glowing shallow coral shelves, towering basalt sea stacks,
// natural coastal rock arches, wave-skimming tide-gliders, and luminous reef swimmers.

export default {
  id: 'abyssal-ocean',
  name: 'Abyssal Archipelago',
  accentColor: '#22d0ff',
  rarity: 0.87, // ~11% world coverage via Rendezvous Hashing against 4 land biomes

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

  // Underwater coral/kelp visible through translucent shallows + coastal sea-stack flora
  props: [
    { id: 'giantKelp',      placement: 'submerged', density: 0.46, scaleMin: 1.4,  scaleMax: 3.4, colorA: [0.04, 0.42, 0.46], colorB: [0.14, 0.94, 0.86], glow: 1.45 },
    { id: 'coralFan',       placement: 'submerged', density: 0.54, scaleMin: 1.0,  scaleMax: 2.8, colorA: [0.10, 0.82, 0.98], colorB: [0.88, 0.26, 0.92], glow: 1.85 },
    { id: 'abyssalVent',    placement: 'submerged', density: 0.16, scaleMin: 1.1,  scaleMax: 2.5, colorA: [0.06, 0.14, 0.22], colorB: [0.16, 0.95, 1.00], glow: 1.95 },
    { id: 'coralFan',       placement: 'shore',     density: 0.30, scaleMin: 0.8,  scaleMax: 2.1, colorA: [0.08, 0.72, 0.86], colorB: [0.58, 0.32, 0.96], glow: 1.45 },
    { id: 'alienFrond',     placement: 'shore',     density: 0.28, scaleMin: 1.0,  scaleMax: 2.6, colorA: [0.04, 0.30, 0.34], colorB: [0.14, 0.78, 0.72], glow: 0.45 },
    { id: 'hangingTendril', placement: 'ceiling',   density: 0.34, scaleMin: 1.2,  scaleMax: 3.6, colorA: [0.12, 0.84, 1.00], colorB: [0.36, 0.96, 0.82], glow: 1.65 },
    // Rare storm-scarred / geothermal sea-stack formations independent of weather fronts
    { id: 'voltaicSpire',   placement: 'shore',     density: 0.048, scaleMin: 1.0, scaleMax: 2.7, colorA: [0.12, 0.18, 0.34], colorB: [0.48, 0.90, 1.00], glow: 2.80 },
    { id: 'ashCairn',       placement: 'shore',     density: 0.036, scaleMin: 0.85, scaleMax: 2.2, colorA: [0.12, 0.14, 0.18], colorB: [0.96, 0.40, 0.12], glow: 2.00 },
  ],

  // Surface sea-spray motes, wave-skimming gliders, and submerged glowing reef swimmers
  ambientEntities: [
    { id: 'reefSwimmer', habitat: 'water', density: 0.085, scaleMin: 0.65, scaleMax: 1.45, colorA: [0.14, 0.92, 1.00], colorB: [0.78, 0.36, 1.00], glow: 2.35, speed: 0.85, orbitRadius: 12.0 },
    { id: 'tideGlider',  habitat: 'air',   density: 0.032, scaleMin: 0.95, scaleMax: 1.65, colorA: [0.08, 0.38, 0.56], colorB: [0.24, 0.92, 1.00], glow: 1.45, speed: 0.90, orbitRadius: 26.0 },
    { id: 'sporeMote',   habitat: 'air',   density: 0.12,  scaleMin: 0.10, scaleMax: 0.22, colorA: [0.32, 0.94, 1.00], colorB: [0.70, 0.98, 1.00], glow: 2.20, speed: 0.50, orbitRadius: 6.5 },
  ],

  statefulEntities: [
    { id: 'tideGlider',  weight: 1.0,  colorA: [0.10, 0.48, 0.72], colorB: [0.28, 0.96, 1.00], glow: 1.65 },
    { id: 'reefSwimmer', weight: 0.85, colorA: [0.16, 0.88, 1.00], colorB: [0.84, 0.38, 1.00], glow: 2.40 },
    { id: 'jellyFloater',weight: 0.25, colorA: [0.18, 0.86, 1.00], colorB: [0.64, 0.32, 1.00], glow: 2.25 },
  ],

  structures: [
    { id: 'seaBeacon',    weight: 1.0, colorA: [0.08, 0.14, 0.22], colorB: [0.20, 0.96, 1.00], glow: 2.5 },
    { id: 'tidalArchway', weight: 0.7, colorA: [0.08, 0.16, 0.24], colorB: [0.34, 0.92, 0.98], glow: 2.0 },
  ],

  audio: {
    baseFreq: 58.27, // Bb1 — deep maritime harmonic drone
    chordRatios: [1.0, 1.5, 1.875, 2.25],
    windCutoff: 360,
    chimeRate: 0.32,
    surfStrength: 1.0, // Drives gentle rhythmic ocean swell/surf audio layer
  },
};
