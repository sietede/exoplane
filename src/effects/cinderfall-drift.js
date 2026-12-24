// Regional Effect 5: Cinderfall Drift (Volcanic Ash Blanket & Ember Swarms)
// Hushed smoky expanse blanketed in pale matte volcanic ash, smoldering ember crevices,
// drifting glowing embers, charred ash cairns, and soaring armored Ash-Drifters.

export default {
  id: 'cinderfall-drift',
  name: 'Cinderfall Drift',
  shortKind: 'Ash & Ember Fall',
  accentColor: '#ff6438',
  description:
    'A haunting, smoky expanse where pale volcanic ash blankets upward-facing rock across every biome like dark snow while warm glowing embers spiral lazily downward. Smoldering cairns vent glowing cinders and armored Ash-Drifters ride the warm thermals.',
  rarity: 0.98,

  // Sweeping ashfall plumes (~1.2 km to ~3.4 km wide)
  spatial: {
    scaleMin: 0.50,
    scaleMax: 1.04,
    aspectRatio: 1.45,
    coreFrac: 0.42,
  },

  surface: {
    mode: 4, // Pale matte charcoal-grey ash blanket on upward slopes + smoldering ember cracks
    strength: 0.90,
    colorA: [0.30, 0.29, 0.31],
    colorB: [0.11, 0.09, 0.10],
    roughness: 0.95,
    oozeSpeed: 0.0,
    emissiveColor: [1.00, 0.36, 0.08],
    emissiveStrength: 1.45,
  },

  floraSuppress: 0.45,

  atmosphere: {
    skyZenith: [0.14, 0.12, 0.14],
    skyHorizon: [0.42, 0.28, 0.24],
    fogColor: [0.28, 0.22, 0.21],
    skyBlend: 0.64,
    fogBlend: 0.72,
    fogDensityMult: 1.65,
    fogRangeScale: 0.76,
    sunTint: [1.00, 0.68, 0.46],
    sunBlend: 0.55,
    ambientSky: [0.30, 0.24, 0.24],
    ambientGround: [0.18, 0.11, 0.09],
    ambientBlend: 0.58,
    cloudCoverBoost: 0.62,
    dustHaze: 0.18,
    ashHaze: 0.88,
    gravAurora: 0.0,
    lightningRate: 0.0,
    postTint: [1.00, 0.48, 0.24],
    vignette: 0.28,
  },

  flight: {
    windPush: 0.7,
    turbulence: 0.35,
    buoyancy: 0.65, // Gentle warm ash thermals
  },

  audio: {
    stormWindGain: 0.025,
    stormWindCutoff: 340,
    droneDetune: -0.06,
    subRumble: 0.07,
    crackleRate: 0.55,
    choirResonanceRate: 0.0,
    oozePulse: 0.0,
    harmonicShimmer: 0.0,
  },

  props: [
    {
      id: 'ashCairn',
      placement: 'ground',
      density: 0.22,
      scaleMin: 0.90,
      scaleMax: 2.50,
      colorA: [0.18, 0.16, 0.18],
      colorB: [1.00, 0.40, 0.10],
      glow: 2.15,
    },
  ],

  ambientEntities: [
    {
      id: 'cinderEmber',
      habitat: 'air',
      density: 0.38,
      scaleMin: 0.14,
      scaleMax: 0.36,
      colorA: [1.00, 0.42, 0.10],
      colorB: [1.00, 0.82, 0.32],
      glow: 2.9,
      speed: 0.75,
      orbitRadius: 7.0,
    },
  ],

  statefulEntities: [
    {
      id: 'ashDrifter',
      weight: 1.5,
      colorA: [0.24, 0.20, 0.22],
      colorB: [1.00, 0.44, 0.12],
      glow: 2.1,
    },
  ],
};
