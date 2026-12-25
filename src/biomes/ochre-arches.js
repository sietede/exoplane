// Biome 2: Ochre Arches & Cavern Reef
// Warm rust/terracotta canyons, sweeping sandstone mega-arches, 3D cave tunnels, amber fissures.

export default {
  id: 'ochre-arches',
  name: 'Ochre Arches & Cavern Reef',
  accentColor: '#ff944d',
  rarity: 1.05,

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

  props: [
    { id: 'sporeVent',      placement: 'ground',  density: 0.28, scaleMin: 1.0,  scaleMax: 2.6, colorA: [0.42, 0.18, 0.10], colorB: [0.98, 0.44, 0.10], glow: 1.70 },
    { id: 'crystalCluster', placement: 'ground',  density: 0.19, scaleMin: 0.7,  scaleMax: 2.1, colorA: [0.95, 0.46, 0.12], colorB: [1.00, 0.72, 0.20], glow: 1.50 },
    { id: 'alienFrond',     placement: 'ground',  density: 0.17, scaleMin: 0.9,  scaleMax: 2.2, colorA: [0.36, 0.20, 0.08], colorB: [0.76, 0.44, 0.14], glow: 0.25 },
    // Rare storm-scarred / geothermal geological formations independent of weather fronts
    { id: 'voltaicSpire',   placement: 'ground',  density: 0.045, scaleMin: 1.0, scaleMax: 2.8, colorA: [0.26, 0.18, 0.28], colorB: [0.68, 0.76, 1.00], glow: 2.75 },
    { id: 'ashCairn',       placement: 'ground',  density: 0.062, scaleMin: 0.9, scaleMax: 2.5, colorA: [0.20, 0.15, 0.14], colorB: [1.00, 0.40, 0.10], glow: 2.15 },
  ],

  ambientEntities: [
    { id: 'sporeMote', density: 0.20,  scaleMin: 0.12, scaleMax: 0.26, colorA: [1.00, 0.74, 0.34], colorB: [1.00, 0.45, 0.15], glow: 2.1, speed: 0.55, orbitRadius: 7.0 },
    { id: 'skyRay',    density: 0.025, scaleMin: 0.85, scaleMax: 1.55, colorA: [0.72, 0.36, 0.18], colorB: [1.00, 0.72, 0.30], glow: 1.1, speed: 0.85, orbitRadius: 22.0 },
  ],

  statefulEntities: [
    { id: 'skyRay', weight: 1.0, colorA: [0.76, 0.38, 0.18], colorB: [1.00, 0.72, 0.32], glow: 1.3 },
  ],

  structures: [
    { id: 'stoneRing',    weight: 0.9, colorA: [0.36, 0.17, 0.10], colorB: [1.00, 0.62, 0.18], glow: 2.2 },
    { id: 'alienObelisk', weight: 0.6, colorA: [0.32, 0.15, 0.09], colorB: [1.00, 0.74, 0.28], glow: 2.0 },
  ],

  audio: {
    baseFreq: 55.0, // A1
    chordRatios: [1.0, 1.333, 1.5, 2.0],
    windCutoff: 520,
    chimeRate: 0.22,
  },
};
