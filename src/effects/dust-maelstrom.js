// Regional Effect 0: Ochre Dust Maelstrom (Sandstorm)
// Sweeping continental-scale dust wall with tight amber visibility, directional sand streaks,
// wind-dusted terrain, howling bandpass gusts, and gentle crosswind flight buffeting.

export default {
  id: 'dust-maelstrom',
  name: 'Ochre Dust Maelstrom',
  shortKind: 'Weather Front',
  accentColor: '#f2a94b',
  description:
    'A towering wall of sunlit ochre particulate sweeping across any terrain. Visibility tightens into warm amber haze, dense sheets of wind-streaked grit whip horizontally past cliffs and arches, and exposed rock gathers a fine matte dust coat.',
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

  floraSuppress: 0.15,

  atmosphere: {
    skyZenith: [0.44, 0.28, 0.14],
    skyHorizon: [0.84, 0.56, 0.28],
    fogColor: [0.74, 0.48, 0.24],
    skyBlend: 0.72,
    fogBlend: 0.82,
    fogDensityMult: 2.35,
    fogRangeScale: 0.58,
    sunTint: [1.0, 0.78, 0.48],
    sunBlend: 0.65,
    ambientSky: [0.56, 0.38, 0.22],
    ambientGround: [0.34, 0.21, 0.11],
    ambientBlend: 0.65,
    cloudCoverBoost: 0.55,
    dustHaze: 0.90,
    ashHaze: 0.0,
    gravAurora: 0.0,
    lightningRate: 0.0,
    postTint: [0.95, 0.66, 0.32],
    vignette: 0.42,
  },

  flight: {
    windPush: 3.4,
    turbulence: 1.65,
    buoyancy: 0.0,
  },

  audio: {
    stormWindGain: 0.095,
    stormWindCutoff: 780,
    droneDetune: -0.04,
    subRumble: 0.04,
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
      density: 0.46,
      scaleMin: 0.75,
      scaleMax: 1.85,
      colorA: [0.86, 0.60, 0.30],
      colorB: [1.00, 0.78, 0.46],
      glow: 0.45,
      speed: 2.2,
      orbitRadius: 14.0,
    },
  ],

  statefulEntities: [],
};
