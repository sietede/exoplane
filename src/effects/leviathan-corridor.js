// Regional Effect 2: Aether Leviathan Migration Corridor (Biome-Independent Megafauna)
// Elongated sky-highway where pods of colossal translucent Sky-Whales cruise serenely
// along a shared regional bearing, escorted by luminous remora-motes and distant harmonic calls.

export default {
  id: 'leviathan-corridor',
  name: 'Aether Leviathan Corridor',
  shortKind: 'Megafauna Migration',
  accentColor: '#5ce8ff',
  description:
    'A sweeping aerial migration lane cutting across continents and oceans alike, traveled by pods of colossal bioluminescent Aether Leviathans gliding along a shared bearing, surrounded by shimmering escort motes and resonant harmonic whale-song.',
  rarity: 1.28,

  // Elongated migration ribbon (~1.6–3.4 km long × ~600–1,300 m wide)
  spatial: {
    scaleMin: 0.56,
    scaleMax: 1.05,
    aspectRatio: 2.55,
    coreFrac: 0.38,
  },

  surface: {
    mode: 0, // Leaves native terrain untouched
    strength: 0.0,
    colorA: [0.15, 0.55, 0.72],
    colorB: [0.38, 0.92, 1.00],
    roughness: -1.0,
    oozeSpeed: 0.0,
    emissiveColor: [0.34, 0.92, 1.00],
    emissiveStrength: 0.0,
  },

  floraSuppress: 0.0,

  atmosphere: {
    skyZenith: [0.06, 0.16, 0.34],
    skyHorizon: [0.22, 0.56, 0.74],
    fogColor: [0.16, 0.40, 0.56],
    skyBlend: 0.22,
    fogBlend: 0.20,
    fogDensityMult: 0.94,
    fogRangeScale: 1.04,
    sunTint: [0.92, 0.98, 1.00],
    sunBlend: 0.18,
    ambientSky: [0.22, 0.44, 0.62],
    ambientGround: [0.08, 0.20, 0.28],
    ambientBlend: 0.20,
    cloudCoverBoost: 0.08,
    dustHaze: 0.0,
    ashHaze: 0.0,
    gravAurora: 0.12,
    lightningRate: 0.0,
    postTint: [0.42, 0.88, 1.00],
    vignette: 0.06,
  },

  flight: {
    windPush: 1.2,
    turbulence: 0.12,
    buoyancy: 0.4,
  },

  audio: {
    stormWindGain: 0.0,
    stormWindCutoff: 360,
    droneDetune: 0.02,
    subRumble: 0.03,
    crackleRate: 0.0,
    whaleCallRate: 1.0,
    oozePulse: 0.0,
    harmonicShimmer: 0.35,
  },

  props: [],

  ambientEntities: [
    {
      id: 'sporeMote',
      habitat: 'air',
      density: 0.26,
      scaleMin: 0.14,
      scaleMax: 0.30,
      colorA: [0.36, 0.94, 1.00],
      colorB: [0.72, 0.58, 1.00],
      glow: 2.8,
      speed: 0.65,
      orbitRadius: 9.0,
    },
  ],

  statefulEntities: [
    {
      id: 'aetherLeviathan',
      weight: 2.2,
      colorA: [0.24, 0.76, 0.96],
      colorB: [0.68, 0.48, 1.00],
      glow: 2.25,
    },
  ],
};
