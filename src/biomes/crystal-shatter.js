// Biome 1: Crystalline Shatterlands
// Dramatic dark obsidian spires, sharp ridges, luminous prismatic crystals, darting crystal-moths.

export default {
  id: 'crystal-shatter',
  name: 'Crystalline Shatterlands',
  accentColor: '#c06bff',
  rarity: 0.95,

  terrain: {
    baseHeight: 24.0,
    hillAmp: 36.0,
    hillFreq: 0.0044,
    ridgeWeight: 0.66,
    terraceStrength: 0.30,
    spireStrength: 0.62,
    overhangStrength: 0.42,
    archStrength: 0.35,
    caveDensity: 0.24,
    warpAmp: 14.0,
  },

  material: {
    rockPrimary:   [0.09, 0.07, 0.14],
    rockSecondary: [0.17, 0.11, 0.26],
    creviceColor:  [0.03, 0.02, 0.06],
    topCoverColor: [0.24, 0.18, 0.38],
    emissiveColor: [0.78, 0.32, 1.00],
    emissiveStrength: 1.85,
    roughness: 0.38,
    strataScale: 0.26,
  },

  atmosphere: {
    skyZenith:     [0.05, 0.04, 0.18],
    skyHorizon:    [0.26, 0.18, 0.44],
    fogColor:      [0.18, 0.12, 0.34],
    fogDensity:    0.00085,
    sunTint:       [0.98, 0.84, 0.96],
    ambientSky:    [0.24, 0.18, 0.42],
    ambientGround: [0.08, 0.05, 0.14],
  },

  props: [
    { id: 'crystalCluster', placement: 'ground',  density: 0.52, scaleMin: 0.9,  scaleMax: 3.4, colorA: [0.66, 0.20, 0.95], colorB: [0.16, 0.78, 0.96], glow: 1.65 },
    { id: 'glowFungus',     placement: 'ground',  density: 0.10, scaleMin: 0.6,  scaleMax: 1.6, colorA: [0.54, 0.22, 0.96], colorB: [0.90, 0.32, 0.80], glow: 1.45 },
    { id: 'hangingTendril', placement: 'ceiling', density: 0.20, scaleMin: 1.0,  scaleMax: 2.8, colorA: [0.72, 0.30, 0.98], colorB: [0.24, 0.86, 0.96], glow: 1.55 },
    // Rare storm-scarred / geothermal geological formations independent of weather fronts
    { id: 'voltaicSpire',   placement: 'ground',  density: 0.062, scaleMin: 1.1, scaleMax: 3.2, colorA: [0.22, 0.18, 0.44], colorB: [0.64, 0.82, 1.00], glow: 3.00 },
    { id: 'ashCairn',       placement: 'ground',  density: 0.032, scaleMin: 0.85, scaleMax: 2.2, colorA: [0.16, 0.13, 0.20], colorB: [0.96, 0.38, 0.16], glow: 1.95 },
  ],

  ambientEntities: [
    { id: 'crystalMoth', density: 0.065, scaleMin: 0.45, scaleMax: 1.05, colorA: [0.90, 0.42, 1.00], colorB: [0.35, 0.96, 1.00], glow: 2.9, speed: 1.35, orbitRadius: 11.0 },
    { id: 'sporeMote',   density: 0.14,  scaleMin: 0.10, scaleMax: 0.24, colorA: [0.85, 0.55, 1.00], colorB: [0.45, 0.92, 1.00], glow: 2.6, speed: 0.65, orbitRadius: 6.0 },
  ],

  statefulEntities: [
    { id: 'crystalMoth', weight: 1.0, colorA: [0.92, 0.45, 1.00], colorB: [0.32, 0.95, 1.00], glow: 3.0 },
    { id: 'skyRay',      weight: 0.4, colorA: [0.40, 0.30, 0.78], colorB: [0.85, 0.42, 1.00], glow: 1.6 },
  ],

  structures: [
    { id: 'crystalMonolith', weight: 1.0, colorA: [0.16, 0.10, 0.26], colorB: [0.84, 0.38, 1.00], glow: 2.8 },
    { id: 'stoneRing',       weight: 0.4, colorA: [0.14, 0.10, 0.22], colorB: [0.32, 0.92, 1.00], glow: 2.2 },
  ],

  audio: {
    baseFreq: 73.42, // D2
    chordRatios: [1.0, 1.5, 2.0, 2.5],
    windCutoff: 640,
    chimeRate: 0.55,
  },
};
