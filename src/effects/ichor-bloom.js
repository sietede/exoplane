// Regional Effect 1: Xenomycelial Ichor Bloom (Living Alien Goo)
// Glossy, iridescent biological slime blanketing any biome's rock, arches, and caves
// with slow-oozing specular surfaces, pulsing bioluminescent veins, and bulbous slime blisters.

export default {
  id: 'ichor-bloom',
  name: 'Xenomycelial Ichor Bloom',
  shortKind: 'Fixed Surface Infestation',
  dynamic: false,
  accentColor: '#a6ff3b',
  description:
    'An invasive, ultra-glossy alien ichor that colonizes any biome beneath it—smothering sandstone, crystal, and limestone alike in a wet, slowly oozing obsidian-emerald membrane laced with pulsing bioluminescent veins, bulbous blisters, and dripping ceiling slime.',
  rarity: 1.22,

  // Wide size variety: from eerie ~450 m localized outbreaks up to ~2.8 km infested basins
  spatial: {
    scaleMin: 0.22,
    scaleMax: 0.88,
    aspectRatio: 1.15,
    coreFrac: 0.46,
  },

  surface: {
    mode: 2, // Glossy animated oozing goo membrane + pulsing veins
    strength: 0.94,
    colorA: [0.04, 0.14, 0.10],
    colorB: [0.12, 0.05, 0.18],
    roughness: 0.11,
    oozeSpeed: 0.36,
    emissiveColor: [0.54, 1.00, 0.24],
    emissiveStrength: 1.35,
  },

  floraSuppress: 0.82, // Smothers most native biome flora inside the core

  atmosphere: {
    skyZenith: [0.06, 0.14, 0.10],
    skyHorizon: [0.22, 0.40, 0.20],
    fogColor: [0.14, 0.28, 0.15],
    skyBlend: 0.36,
    fogBlend: 0.54,
    fogDensityMult: 1.45,
    fogRangeScale: 0.82,
    sunTint: [0.84, 1.00, 0.72],
    sunBlend: 0.35,
    ambientSky: [0.18, 0.34, 0.20],
    ambientGround: [0.08, 0.18, 0.08],
    ambientBlend: 0.50,
    cloudCoverBoost: 0.20,
    dustHaze: 0.0,
    ashHaze: 0.0,
    gravAurora: 0.0,
    lightningRate: 0.0,
    postTint: [0.52, 0.96, 0.34],
    vignette: 0.22,
  },

  flight: {
    windPush: 0.0,
    turbulence: 0.25,
    buoyancy: 0.0,
  },

  audio: {
    stormWindGain: 0.0,
    stormWindCutoff: 320,
    droneDetune: -0.07,
    subRumble: 0.06,
    crackleRate: 0.0,
    choirResonanceRate: 0.0,
    oozePulse: 1.0,
    harmonicShimmer: 0.0,
  },

  props: [
    {
      id: 'ichorBlister',
      placement: 'ground',
      density: 0.44,
      scaleMin: 0.75,
      scaleMax: 2.35,
      colorA: [0.08, 0.24, 0.14],
      colorB: [0.56, 1.00, 0.22],
      glow: 1.85,
    },
    {
      id: 'slimeDrip',
      placement: 'ceiling',
      density: 0.42,
      scaleMin: 1.0,
      scaleMax: 3.4,
      colorA: [0.10, 0.34, 0.18],
      colorB: [0.64, 1.00, 0.28],
      glow: 1.75,
    },
  ],

  ambientEntities: [
    {
      id: 'sporeMote',
      habitat: 'air',
      density: 0.22,
      scaleMin: 0.14,
      scaleMax: 0.32,
      colorA: [0.52, 1.00, 0.26],
      colorB: [0.80, 0.34, 0.96],
      glow: 2.5,
      speed: 0.35,
      orbitRadius: 4.5,
    },
  ],

  statefulEntities: [],
};
