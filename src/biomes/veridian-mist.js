// Biome 3: Veridian Overhangs
// Layered jade limestone cliffs, misty valleys, swaying alien canopy fronds, gliding sky-rays.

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

  props: [
    { id: 'alienFrond',     placement: 'ground',  density: 0.60, scaleMin: 1.2,  scaleMax: 3.6, colorA: [0.06, 0.36, 0.18], colorB: [0.22, 0.76, 0.38], glow: 0.35 },
    { id: 'glowFungus',     placement: 'ground',  density: 0.23, scaleMin: 0.7,  scaleMax: 2.1, colorA: [0.18, 0.82, 0.44], colorB: [0.76, 0.88, 0.20], glow: 1.35 },
    { id: 'hangingTendril', placement: 'ceiling', density: 0.52, scaleMin: 1.5,  scaleMax: 4.5, colorA: [0.12, 0.64, 0.32], colorB: [0.42, 0.92, 0.50], glow: 1.25 },
    // Rare storm-scarred / geothermal geological formations independent of weather fronts
    { id: 'voltaicSpire',   placement: 'ground',  density: 0.032, scaleMin: 1.0, scaleMax: 2.7, colorA: [0.16, 0.22, 0.32], colorB: [0.54, 0.88, 0.98], glow: 2.60 },
    { id: 'ashCairn',       placement: 'ground',  density: 0.038, scaleMin: 0.85, scaleMax: 2.2, colorA: [0.16, 0.18, 0.16], colorB: [0.98, 0.42, 0.12], glow: 2.00 },
  ],

  ambientEntities: [
    { id: 'skyRay',    density: 0.036, scaleMin: 0.90, scaleMax: 1.65, colorA: [0.08, 0.36, 0.30], colorB: [0.24, 0.82, 0.60], glow: 1.1, speed: 0.75, orbitRadius: 24.0 },
    { id: 'sporeMote', density: 0.16,  scaleMin: 0.12, scaleMax: 0.26, colorA: [0.40, 0.96, 0.58], colorB: [0.85, 0.96, 0.36], glow: 2.0, speed: 0.40, orbitRadius: 5.5 },
  ],

  statefulEntities: [
    { id: 'skyRay',       weight: 1.0, colorA: [0.18, 0.66, 0.50], colorB: [0.52, 1.00, 0.76], glow: 1.5 },
    { id: 'jellyFloater', weight: 0.35, colorA: [0.30, 0.96, 0.68], colorB: [0.85, 1.00, 0.45], glow: 2.0 },
  ],

  structures: [
    { id: 'alienObelisk', weight: 0.8, colorA: [0.12, 0.24, 0.20], colorB: [0.40, 1.00, 0.65], glow: 2.1 },
    { id: 'stoneRing',    weight: 0.6, colorA: [0.14, 0.28, 0.22], colorB: [0.70, 1.00, 0.45], glow: 1.7 },
  ],

  audio: {
    baseFreq: 61.74, // B1
    chordRatios: [1.0, 1.5, 1.875, 2.25],
    windCutoff: 380,
    chimeRate: 0.30,
  },
};
