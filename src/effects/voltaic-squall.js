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
    mode: 3, // Ionized crackling ridge/crevice seams + rain-slick sheen
    strength: 0.68,
    colorA: [0.10, 0.09, 0.24],
    colorB: [0.56, 0.48, 1.00],
    roughness: 0.20, // Rain-slick damp sheen catching lightning flashes
    oozeSpeed: 0.0,
    emissiveColor: [0.62, 0.68, 1.00],
    emissiveStrength: 1.65,
  },

  floraSuppress: 0.10,

  atmosphere: {
    skyZenith: [0.025, 0.035, 0.12],
    skyHorizon: [0.13, 0.15, 0.34],
    fogColor: [0.09, 0.11, 0.26],
    skyBlend: 0.84,
    fogBlend: 0.78,
    fogDensityMult: 2.25,
    fogRangeScale: 0.62,
    sunTint: [0.64, 0.74, 1.00],
    sunBlend: 0.72,
    ambientSky: [0.14, 0.17, 0.35],
    ambientGround: [0.05, 0.06, 0.15],
    ambientBlend: 0.74,
    cloudCoverBoost: 0.96,
    dustHaze: 0.0,
    ashHaze: 0.0,
    gravAurora: 0.18,
    lightningRate: 1.0,
    postTint: [0.58, 0.68, 1.00],
    vignette: 0.36,
  },

  flight: {
    windPush: 2.4,
    turbulence: 1.45,
    buoyancy: 0.0,
  },

  audio: {
    stormWindGain: 0.075,
    stormWindCutoff: 650,
    droneDetune: -0.05,
    subRumble: 0.12,
    crackleRate: 1.35,
    choirResonanceRate: 0.0,
    oozePulse: 0.0,
    harmonicShimmer: 0.22,
  },

  props: [
    {
      id: 'voltaicSpire',
      placement: 'ground',
      density: 0.52,
      scaleMin: 1.10,
      scaleMax: 3.30,
      colorA: [0.22, 0.20, 0.46],
      colorB: [0.64, 0.82, 1.00],
      glow: 3.20,
    },
  ],

  ambientEntities: [
    {
      id: 'arcWisp',
      habitat: 'air',
      density: 0.38,
      scaleMin: 0.65,
      scaleMax: 1.45,
      colorA: [0.58, 0.52, 1.00],
      colorB: [0.46, 0.96, 1.00],
      glow: 3.6,
      speed: 2.1,
      orbitRadius: 14.0,
    },
  ],

  statefulEntities: [
    {
      id: 'arcWisp',
      weight: 3.4,
      colorA: [0.62, 0.54, 1.00],
      colorB: [0.48, 0.98, 1.00],
      glow: 3.6,
    },
  ],

  dynamicPhenomena: [
    {
      id: 'voltaicBolt',
      habitat: 'air',
      scaleMin: 0.5,
      scaleMax: 13.5,
      colorA: [0.76, 0.84, 1.00],
      colorB: [0.54, 0.96, 1.00],
      glow: 5.5,
    },
  ],
};
