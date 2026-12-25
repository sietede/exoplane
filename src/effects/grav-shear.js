// Regional Effect 3: Grav-Shear Anomaly (Anti-Gravity Debris Field)
// Localized gravitational rift where fractured rock shards hang suspended mid-air,
// crevices glow with pale cyan-silver stress veins, and flight feels buoyantly light.

export default {
  id: 'grav-shear',
  name: 'Grav-Shear Anomaly',
  shortKind: 'Fixed Gravitational Rift',
  dynamic: false,
  accentColor: '#8cf5ff',
  description:
    'A localized gravitational distortion rift where shattered chunks of rock tear loose from the terrain and float lazily in mid-air. Rock crevices crackle with pale cyan-silver shear veins, high-altitude aurora shimmers overhead, and gentle updrafts lift your flight.',
  rarity: 1.35,

  // Compact-to-medium eerie rifts (~400 m pockets up to ~1.7 km fields)
  spatial: {
    scaleMin: 0.20,
    scaleMax: 0.56,
    aspectRatio: 1.12,
    coreFrac: 0.45,
  },

  surface: {
    mode: 3, // Glowing cyan-silver gravitational fracture seams in crevices
    strength: 0.88,
    colorA: [0.16, 0.24, 0.34],
    colorB: [0.42, 0.84, 0.98],
    roughness: -1.0, // Keep underlying rock roughness
    oozeSpeed: 0.0,
    emissiveColor: [0.58, 0.94, 1.00],
    emissiveStrength: 1.65,
  },

  floraSuppress: 0.22,

  atmosphere: {
    skyZenith: [0.04, 0.11, 0.26],
    skyHorizon: [0.24, 0.52, 0.68],
    fogColor: [0.14, 0.32, 0.46],
    skyBlend: 0.42,
    fogBlend: 0.36,
    fogDensityMult: 1.05,
    fogRangeScale: 0.96,
    sunTint: [0.84, 0.96, 1.00],
    sunBlend: 0.30,
    ambientSky: [0.24, 0.48, 0.64],
    ambientGround: [0.10, 0.22, 0.32],
    ambientBlend: 0.38,
    cloudCoverBoost: 0.12,
    dustHaze: 0.0,
    ashHaze: 0.0,
    gravAurora: 0.95,
    lightningRate: 0.0,
    postTint: [0.64, 0.94, 1.00],
    vignette: 0.16,
  },

  flight: {
    windPush: 0.0,
    turbulence: 0.45,
    buoyancy: 2.35,
  },

  audio: {
    stormWindGain: 0.015,
    stormWindCutoff: 520,
    droneDetune: 0.06,
    subRumble: 0.05,
    crackleRate: 0.0,
    choirResonanceRate: 0.0,
    oozePulse: 0.0,
    harmonicShimmer: 1.0,
  },

  props: [],

  ambientEntities: [
    {
      id: 'floatingShard',
      habitat: 'air',
      density: 0.20,
      scaleMin: 0.65,
      scaleMax: 2.60,
      colorA: [0.34, 0.42, 0.52],
      colorB: [0.58, 0.94, 1.00],
      glow: 1.65,
      speed: 0.55,
      orbitRadius: 4.0,
    },
    {
      id: 'sporeMote',
      habitat: 'air',
      density: 0.22,
      scaleMin: 0.10,
      scaleMax: 0.24,
      colorA: [0.64, 0.96, 1.00],
      colorB: [0.90, 0.94, 1.00],
      glow: 2.8,
      speed: 0.95,
      orbitRadius: 5.5,
    },
  ],

  statefulEntities: [],
};
