// Regional Effect 2: Astral Spindle Migration (Biome-Independent Alien Procession)
// Elongated high-altitude procession corridor where colossal floating crystalline Astral Spindles
// drift serenely upright with counter-rotating gyroscopic halos, prism-vane sails, iridescent motes,
// and eerie harmonic alien choir chords.

export default {
  id: 'astral-migration',
  name: 'Astral Spindle Migration',
  shortKind: 'Moving Sky Procession',
  dynamic: true,
  accentColor: '#ff7be5',
  description:
    'A slow-drifting high-altitude procession corridor cutting across every biome, traveled by colossal hovering Astral Spindles—faceted crystalline monolith-beings ringed by counter-rotating detached halos and tri-radial prism-vanes, trailed by radiant opal motes and haunting chordal alien harmonics.',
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
    colorA: [0.68, 0.32, 0.84],
    colorB: [1.00, 0.78, 0.46],
    roughness: -1.0,
    oozeSpeed: 0.0,
    emissiveColor: [1.00, 0.52, 0.90],
    emissiveStrength: 0.0,
  },

  floraSuppress: 0.0,

  atmosphere: {
    skyZenith: [0.18, 0.08, 0.30],
    skyHorizon: [0.62, 0.34, 0.56],
    fogColor: [0.46, 0.28, 0.48],
    skyBlend: 0.22,
    fogBlend: 0.20,
    fogDensityMult: 0.96,
    fogRangeScale: 1.03,
    sunTint: [1.00, 0.92, 0.96],
    sunBlend: 0.16,
    ambientSky: [0.54, 0.34, 0.58],
    ambientGround: [0.22, 0.14, 0.24],
    ambientBlend: 0.18,
    cloudCoverBoost: 0.06,
    dustHaze: 0.0,
    ashHaze: 0.0,
    gravAurora: 0.26,
    lightningRate: 0.0,
    postTint: [0.96, 0.52, 0.88],
    vignette: 0.07,
  },

  flight: {
    windPush: 1.1,
    turbulence: 0.08,
    buoyancy: 0.55,
  },

  audio: {
    stormWindGain: 0.0,
    stormWindCutoff: 360,
    droneDetune: 0.025,
    subRumble: 0.04,
    crackleRate: 0.0,
    choirResonanceRate: 1.0,
    oozePulse: 0.0,
    harmonicShimmer: 0.48,
  },

  props: [],

  ambientEntities: [
    {
      id: 'sporeMote',
      habitat: 'air',
      density: 0.26,
      scaleMin: 0.14,
      scaleMax: 0.30,
      colorA: [1.00, 0.48, 0.88],
      colorB: [1.00, 0.84, 0.46],
      glow: 2.8,
      speed: 0.60,
      orbitRadius: 9.0,
    },
  ],

  statefulEntities: [
    {
      id: 'astralSpindle',
      weight: 2.5,
      colorA: [0.84, 0.36, 0.94],
      colorB: [1.00, 0.82, 0.46],
      glow: 2.35,
    },
  ],
};
