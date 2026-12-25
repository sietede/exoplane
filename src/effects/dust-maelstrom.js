// Regional Effect 0: Ochre Dust Maelstrom (Sandstorm)
// Sweeping continental-scale dust wall with tight amber visibility, directional sand streaks,
// wind-dusted terrain, howling bandpass gusts, and gentle crosswind flight buffeting.

export default {
  id: 'dust-maelstrom',
  name: 'Ochre Dust Maelstrom',
  shortKind: 'Moving Weather Front',
  dynamic: true,
  accentColor: '#f2a94b',
  description:
    'A towering wall of sunlit ochre particulate drifting slowly across any terrain. Visibility tightens into warm amber haze, dense sheets of wind-streaked grit whip horizontally past cliffs and arches, and exposed rock gathers a temporary matte dust coat as the front passes.',
  rarity: 1.05,

  // Large sweeping continental weather front (~1.4 km to ~3.8 km wide)
  spatial: {
    scaleMin: 0.62,
    scaleMax: 1.10,
    aspectRatio: 1.35,
    coreFrac: 0.42,
  },

  surface: {
    mode: 1, // Matte wind-blown dust coat on exposed upward/windward rock
    strength: 0.82,
    colorA: [0.68, 0.44, 0.22],
    colorB: [0.46, 0.27, 0.13],
    roughness: 0.94,
    oozeSpeed: 0.0,
    emissiveColor: [0.95, 0.62, 0.24],
    emissiveStrength: 0.0,
  },

  floraSuppress: 0.0,

  atmosphere: {
    skyZenith: [0.48, 0.30, 0.14],
    skyHorizon: [0.88, 0.58, 0.28],
    fogColor: [0.80, 0.52, 0.25],
    skyBlend: 0.94,
    fogBlend: 0.96,
    fogDensityMult: 6.80,
    fogRangeScale: 0.34,
    sunTint: [1.0, 0.76, 0.44],
    sunBlend: 0.85,
    ambientSky: [0.62, 0.41, 0.22],
    ambientGround: [0.38, 0.23, 0.11],
    ambientBlend: 0.82,
    cloudCoverBoost: 0.88,
    dustHaze: 1.00,
    ashHaze: 0.0,
    gravAurora: 0.0,
    lightningRate: 0.0,
    postTint: [0.96, 0.64, 0.30],
    vignette: 0.54,
  },

  flight: {
    windPush: 4.2,
    turbulence: 2.05,
    buoyancy: 0.0,
  },

  audio: {
    stormWindGain: 0.115,
    stormWindCutoff: 840,
    droneDetune: -0.04,
    subRumble: 0.055,
    crackleRate: 0.0,
    choirResonanceRate: 0.0,
    oozePulse: 0.0,
    harmonicShimmer: 0.0,
  },

  props: [],

  ambientEntities: [
    {
      id: 'dustWisp',
      habitat: 'air',
      density: 0.92,
      scaleMin: 0.95,
      scaleMax: 2.55,
      colorA: [0.84, 0.56, 0.26],
      colorB: [1.00, 0.76, 0.44],
      glow: 0.38,
      speed: 2.8,
      orbitRadius: 18.0,
    },
  ],

  statefulEntities: [],
};
