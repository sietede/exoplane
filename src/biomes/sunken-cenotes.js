// Biome 6: Sunken Cenote Fens
// Flooded limestone sinkholes, turquoise tidal lagoons, low water-skimming stone bridges,
// sunlit travertine overhangs, lantern vines, reef medusas, and aero-nautiluses.

export default {
  id: 'sunken-cenotes',
  name: 'Sunken Cenote Fens',
  accentColor: '#48f2a8',
  rarity: 0.95,

  terrain: {
    baseHeight: -2.5,
    hillAmp: 15.5,
    hillFreq: 0.0054,
    ridgeWeight: 0.28,
    terraceStrength: 0.34,
    spireStrength: 0.42,
    overhangStrength: 0.72,
    archStrength: 0.86,
    caveDensity: 0.78,
    warpAmp: 19.0,
  },

  material: {
    rockPrimary:   [0.34, 0.35, 0.29], // Pale warm travertine limestone
    rockSecondary: [0.48, 0.49, 0.38], // Sun-bleached sandy karst strata
    creviceColor:  [0.09, 0.14, 0.12], // Mossy shaded sinkhole crevices
    topCoverColor: [0.24, 0.56, 0.28], // Bright sunlit emerald-chartreuse moss
    emissiveColor: [0.22, 0.96, 0.76], // Bioluminescent turquoise cenote glow
    emissiveStrength: 1.50,
    roughness: 0.66,
    strataScale: 0.25,
  },

  atmosphere: {
    skyZenith:     [0.06, 0.24, 0.36],
    skyHorizon:    [0.32, 0.62, 0.54],
    fogColor:      [0.20, 0.46, 0.42],
    fogDensity:    0.00088,
    sunTint:       [0.98, 1.00, 0.88],
    ambientSky:    [0.26, 0.46, 0.44],
    ambientGround: [0.10, 0.22, 0.18],
  },

  ecology: {
    floraA:   [0.14, 0.46, 0.22],
    floraB:   [0.42, 0.84, 0.36],
    accentA:  [0.24, 0.94, 0.72],
    accentB:  [0.82, 0.98, 0.42],
    critterA: [0.18, 0.62, 0.52],
    critterB: [0.48, 0.98, 0.76],
    aquaticA: [0.10, 0.64, 0.58],
    aquaticB: [0.30, 0.98, 0.84],
    glowScale: 1.05,
  },

  compatible: {
    ground: [
      { id: 'canopyUmbrella', placement: 'shore', density: 0.30 },
      { id: 'alienFrond',     placement: 'shore', density: 0.48 },
      { id: 'featherReed',    placement: 'shore', density: 0.50 },
      { id: 'bladderTree',    placement: 'shore', density: 0.32 },
      { id: 'glowFungus',     placement: 'shore', density: 0.36 },
      { id: 'sinterGeyser',   placement: 'shore', density: 0.18 },
    ],
    ceiling: [
      { id: 'lanternVine',    density: 0.56 },
      { id: 'hangingTendril', density: 0.48 },
      { id: 'slimeDrip',      density: 0.28 },
    ],
    submerged: [
      { id: 'giantKelp',   density: 0.46 },
      { id: 'coralFan',    density: 0.48 },
      { id: 'seaAnemone',  density: 0.44 },
      { id: 'tubeGarden',  density: 0.36 },
    ],
    airCritters: [
      { id: 'aeroNautilus', weight: 1.0 },
      { id: 'jellyFloater', weight: 0.9 },
      { id: 'tideGlider',   weight: 0.9 },
      { id: 'ribbonWyrm',   weight: 0.8 },
    ],
    waterCritters: [
      { id: 'reefMedusa',  weight: 1.0 },
      { id: 'reefSwimmer', weight: 0.95 },
      { id: 'abyssalEel',  weight: 0.75 },
    ],
    motes: [
      { id: 'gossamerSprite', density: 0.16 },
      { id: 'sporeMote',      density: 0.16 },
    ],
    structures: [
      { id: 'tidalArchway' },
      { id: 'sunkenRibVault' },
      { id: 'seaBeacon' },
      { id: 'stoneRing' },
    ],
  },

  quotas: { ground: 3, ceiling: 1, submerged: 2, air: 2, water: 2, mote: 1, structure: 2 },

  audio: {
    baseFreq: 69.30, // C#2 — warm humid lagoon resonance
    chordRatios: [1.0, 1.25, 1.5, 1.875],
    windCutoff: 340,
    chimeRate: 0.36,
    surfStrength: 0.65,
  },
};
