// Regional Effect 4: Voltaic Squall & Arc-Wisps (Electrical Storm)
// Brooding electrically charged storm front with periodic deterministic sheet lightning,
// fulgurite spires on exposed ridges, darting Arc-Wisp creatures, and rolling thunder.

export default {
  id: 'voltaic-squall',
  name: 'Voltaic Squall',
  shortKind: 'Electrical Storm',
  accentColor: '#9b7bff',
  description:
    'A brooding ionized cloudbank that dims daylight into deep storm-indigo and periodically erupts with flashes of sheet lightning, briefly illuminating cliff faces and cloud decks. Crackling fulgurite spires sprout on ridges while erratic Arc-Wisps dart between peaks.',
  rarity: 1.0,

  // Large storm cells (~1.1 km to ~3.2 km wide)
  spatial: {
    scaleMin: 0.46,
    scaleMax: 0.98,
    aspectRatio: 1.25,
    coreFrac: 0.40,
  },

  surface: {
    mode: 3, // Subtle ionized ridge/crevice sheen
    strength: 0.42,
    colorA: [0.10, 0.09, 0.22],
    colorB: [0.54, 0.42, 1.00],
    roughness: 0.26, // Rain-slick damp sheen
    oozeSpeed: 0.0,
    emissiveColor: [0.64, 0.56, 1.00],
    emissiveStrength: 0.95,
  },

  floraSuppress: 0.10,

  atmosphere: {
    skyZenith: [0.03, 0.04, 0.13],
    skyHorizon: [0.14, 0.16, 0.34],
    fogColor: [0.10, 0.12, 0.26],
    skyBlend: 0.78,
    fogBlend: 0.72,
    fogDensityMult: 1.75,
    fogRangeScale: 0.74,
    sunTint: [0.64, 0.72, 1.00],
    sunBlend: 0.65,
    ambientSky: [0.14, 0.17, 0.34],
    ambientGround: [0.05, 0.06, 0.14],
    ambientBlend: 0.70,
    cloudCoverBoost: 0.92,
    dustHaze: 0.0,
    ashHaze: 0.0,
    gravAurora: 0.15,
    lightningRate: 1.0,
    postTint: [0.62, 0.68, 1.00],
    vignette: 0.34,
  },

  flight: {
    windPush: 2.1,
    turbulence: 1.25,
    buoyancy: 0.0,
  },

  audio: {
    stormWindGain: 0.065,
    stormWindCutoff: 620,
    droneDetune: -0.05,
    subRumble: 0.10,
    crackleRate: 1.0,
    choirResonanceRate: 0.0,
    oozePulse: 0.0,
    harmonicShimmer: 0.18,
  },

  props: [
    {
      id: 'voltaicSpire',
      placement: 'ground',
      density: 0.24,
      scaleMin: 0.85,
      scaleMax: 2.55,
      colorA: [0.22, 0.20, 0.44],
      colorB: [0.62, 0.76, 1.00],
      glow: 2.35,
    },
  ],

  ambientEntities: [
    {
      id: 'arcWisp',
      habitat: 'air',
      density: 0.12,
      scaleMin: 0.45,
      scaleMax: 1.05,
      colorA: [0.58, 0.48, 1.00],
      colorB: [0.46, 0.94, 1.00],
      glow: 3.0,
      speed: 1.75,
      orbitRadius: 12.0,
    },
  ],

  statefulEntities: [
    {
      id: 'arcWisp',
      weight: 1.8,
      colorA: [0.62, 0.52, 1.00],
      colorB: [0.48, 0.96, 1.00],
      glow: 3.0,
    },
  ],
};
