// Core engine constants, quality presets, and horizon-mode parameters.

export const CHUNK_VOXELS = 32;
export const DENSITY_GRID = 36; // [-1 .. 34] per axis for seam-free Surface Nets + central-diff normals
export const CELL_GRID = 33;    // [0 .. 32] vertex cells per axis
export const VOXEL_SIZE = 1.5;  // meters per voxel
export const CHUNK_WORLD_SIZE = CHUNK_VOXELS * VOXEL_SIZE; // 48.0 m

// Vertical planetary crust band: cy in [-1, 2] => Y in [-48 m, +144 m] (192 m of caves, canyons, arches, spires)
export const MIN_CHUNK_Y = -1;
export const MAX_CHUNK_Y = 2;

// Fixed per-slot GPU allocations (each buffer stays strictly under WebGPU's 128 MiB default limit)
export const MAX_VERTS_PER_SLOT = 12288;
export const MAX_INDICES_PER_SLOT = 57344;
export const MAX_INSTANCES_PER_SLOT = 512;
export const MAX_VISIBLE_PER_MESH = 6144;

// Terrain & biome macro geometry
export const BIOME_CELL_SIZE = 520.0; // meters (before variable power-radius & domain warping)
export const STRUCTURE_CELL_SIZE = 220.0; // sparse deterministic POI grid spacing (m)
export const PLAYER_RADIUS = 2.2; // meters (SDF collision sphere)

// Altitude ceilings & horizon parameters
export const HORIZON_MODES = {
  extended: {
    softCeilingStart: 320.0,
    softCeilingMax: 350.0,
    fogStartFactor: 0.95, // long-range aerial haze
    fogEnd: 2350.0,
    horizonOuterRadius: 2500.0,
  },
  pureVoxels: {
    softCeilingStart: 135.0,
    softCeilingMax: 160.0,
    fogStartFactor: 0.34, // smooth close mist dissolving outer 3D voxel edge before chunk cutoff
    fogEnd: 340.0,
    horizonOuterRadius: 0.0,
  },
};

export const QUALITY_PRESETS = {
  low: {
    label: 'Low',
    renderScale: 0.75,
    loadRadiusChunks: 4,   // ~192 m
    evictRadiusChunks: 5,  // ~240 m
    maxSlots: 140,
    shadowMapSize: 1024,
    chunksPerFrame: 4,
    scatterDensityScale: 0.60,
    statefulCreatures: 24,
    bloomEnabled: true,
    volumetricsSteps: 8,
  },
  medium: {
    label: 'Medium',
    renderScale: 1.0,
    loadRadiusChunks: 6,   // ~288 m
    evictRadiusChunks: 7,  // ~336 m
    maxSlots: 220,
    shadowMapSize: 2048,
    chunksPerFrame: 6,
    scatterDensityScale: 0.90,
    statefulCreatures: 40,
    bloomEnabled: true,
    volumetricsSteps: 12,
  },
  high: {
    label: 'High',
    renderScale: 1.0,
    loadRadiusChunks: 7,   // ~336 m
    evictRadiusChunks: 8,  // ~384 m
    maxSlots: 280,
    shadowMapSize: 4096,
    chunksPerFrame: 8,
    scatterDensityScale: 1.0,
    statefulCreatures: 56,
    bloomEnabled: true,
    volumetricsSteps: 16,
  },
};

// Default sun direction (sculptural 3/4 alien sunlight illuminating canyons & gibbous ringed gas giant)
export const SUN_DIRECTION = normalize3([0.68, 0.54, 0.49]);

function normalize3(v) {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}
