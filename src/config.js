// Core engine constants, view-distance presets, quality presets, and altitude limits.

export const CHUNK_VOXELS = 32;
export const DENSITY_GRID = 36; // [-1 .. 34] per axis for seam-free Surface Nets + central-diff normals
export const CELL_GRID = 33;    // [0 .. 32] vertex cells per axis
export const VOXEL_SIZE = 1.5;  // meters per voxel
export const CHUNK_WORLD_SIZE = CHUNK_VOXELS * VOXEL_SIZE; // 48.0 m

// Vertical planetary crust band: cy in [-1, 2] => Y in [-48 m, +144 m] (192 m of caves, canyons, arches, spires)
export const MIN_CHUNK_Y = -1;
export const MAX_CHUNK_Y = 2;

// Fixed per-slot GPU allocations (sized so even Far's 432 slots stay strictly under WebGPU's 128 MiB limit:
// 432 * 9216 * 32 B = 121.5 MiB vertex pool, 432 * 49152 * 4 B = 81.0 MiB index pool)
export const MAX_VERTS_PER_SLOT = 9216;
export const MAX_INDICES_PER_SLOT = 49152;
export const MAX_INSTANCES_PER_SLOT = 512;
export const MAX_VISIBLE_PER_MESH = 12288;

// Forward-cone GPU-cached 2D far-scatter tile pool (populates 2.5D far hills & sky out to 2x distance)
export const FAR_SCATTER_TILE_SIZE = 64.0;      // meters per 2D tile (4*16 m; exact GCD with 48 m chunks)
export const FAR_SCATTER_GRID = 16;             // 16x16 = 256 jittered samples per tile (4.0 m spacing)
export const MAX_FAR_INSTANCES_PER_TILE = 128;

// Terrain & biome macro geometry
export const SEA_LEVEL = 0.0;           // global ocean surface altitude (m)
export const BIOME_CELL_SIZE_MIN = 700.0;  // meters (mosaic worlds — rapid biome shifts)
export const BIOME_CELL_SIZE_MAX = 1850.0; // meters (continental worlds — vast sweeping expanses)
export const EFFECT_CELL_SIZE_MIN = 850.0; // meters (unaligned biome-independent anomaly/front cells)
export const EFFECT_CELL_SIZE_MAX = 1900.0; // meters (continental-scale weather fronts & corridors)
export const EFFECT_CELL_OCCUPANCY = 0.42; // legacy aggregate occupancy reference
export const STATIC_EFFECT_OCCUPANCY = 0.21; // ~10% world coverage for fixed terrain anomalies (Ichor Bloom, Grav-Shear)
export const MOVING_EFFECT_OCCUPANCY = 0.24; // ~21% world coverage for drifting weather fronts & sky migrations
export const MOVING_DRIFT_SPEED_MIN = 4.5; // m/s slow continental front drift (min per seed)
export const MOVING_DRIFT_SPEED_MAX = 7.5; // m/s slow continental front drift (max per seed)
export const STRUCTURE_CELL_SIZE = 220.0; // sparse deterministic POI grid spacing (m)
export const PLAYER_RADIUS = 2.2; // meters (SDF collision sphere)

// Flight speed, turn-rate, and altitude bounds (bounded turn/flight speeds allow forward-shifted 3D streaming)
export const MAX_FLIGHT_SPEED = 30.0; // m/s hard cap (cruise & boost)
export const MIN_FLIGHT_SPEED = 6.0;  // m/s
export const DEFAULT_CRUISE_SPEED = 15.0; // m/s
export const MAX_YAW_RATE = 1.35;   // rad/s (~77 deg/s => smooth ~2.3 s 180-deg turn)
export const MAX_PITCH_RATE = 1.05; // rad/s (~60 deg/s)

export const ALTITUDE_LIMITS = {
  softCeilingStart: 135.0,
  softCeilingMax: 160.0,
};

// Forward-shifted, GPU-cached 2.5D far-terrain & ocean clipmap constants
export const FAR_CLIPMAP_LEVELS = 5;
export const FAR_CLIPMAP_CACHE_N = 128;      // 128x128 toroidal GPU cache per level (power-of-2 bitmask wrap)
export const FAR_CLIPMAP_BLOCK_QUADS = 8;    // 8x8 quads per frustum-cullable patch block
export const FAR_CLIPMAP_BLOCKS_PER_SIDE = 14; // 14x14 blocks = 112x112 quads per level (child = exact 7x7 parent blocks)
export const FAR_CLIPMAP_BASE_STEP = 12.0;   // meters (levels: 12/24/48/96/192 m -> >9.2 km min forward/corner reach)
export const FAR_PLANET_RADIUS = 165000.0;   // gentle planetary curvature drop beyond voxel handoff (m)

// Decoupled View Distance presets (forward-shifted 3D voxel streaming bubble + 2x forward-cone flora/life + multi-km far clipmap)
// Each preset shifts the loading circle forward by `leadChunks` along the camera's heading,
// giving ~45% farther forward 3D sightline and ~24% farther screen-edge coverage at zero extra VRAM,
// while FarScatterPool extends flora, crystals, ambient & stateful creatures, and landmarks to 2x distance.
export const VIEW_DISTANCES = {
  short: {
    label: 'Short',
    loadRadiusChunks: 5.0,  // 240 m circle radius
    evictRadiusChunks: 5.8, // 278 m hysteresis
    leadChunks: 2.2,        // +106 m forward shift => ~346 m forward / ~298 m corners / ~134 m rear cushion
    maxSlots: 224,
    fogStart: 120.0,
    fogEnd: 255.0,          // high-detail 3D voxel handoff radius (m)
    instanceEnd: 510.0,     // 2x forward flora, creature & landmark vista (m)
    farScatterMaxTiles: 160,
    farHorizonEnd: 4200.0,  // distant clipmap atmospheric horizon (m)
    farClip: 5200.0,
    shadowHalfExtent: 175.0,
    shadowLead: 90.0,       // ~265 m forward shadow reach (past fogEnd), ~85 m rear cushion
  },
  medium: {
    label: 'Medium',
    loadRadiusChunks: 6.2,  // 298 m circle radius
    evictRadiusChunks: 7.0, // 336 m hysteresis
    leadChunks: 2.7,        // +130 m forward shift => ~427 m forward / ~368 m corners / ~168 m rear cushion
    maxSlots: 320,
    fogStart: 145.0,
    fogEnd: 325.0,          // high-detail 3D voxel handoff radius (m)
    instanceEnd: 650.0,     // 2x forward flora, creature & landmark vista (m)
    farScatterMaxTiles: 224,
    farHorizonEnd: 5600.0,  // distant clipmap atmospheric horizon (m)
    farClip: 6800.0,
    shadowHalfExtent: 185.0,
    shadowLead: 96.0,       // ~281 m forward shadow reach, ~89 m rear cushion
  },
  far: {
    label: 'Far',
    loadRadiusChunks: 7.3,  // 350 m circle radius
    evictRadiusChunks: 8.0, // 384 m hysteresis
    leadChunks: 3.2,        // +154 m forward shift => ~504 m forward / ~434 m corners / ~197 m rear cushion
    maxSlots: 432,
    fogStart: 170.0,
    fogEnd: 390.0,          // high-detail 3D voxel handoff radius (m)
    instanceEnd: 780.0,     // 2x forward flora, creature & landmark vista (m)
    farScatterMaxTiles: 320,
    farHorizonEnd: 6600.0,  // distant clipmap atmospheric horizon (m)
    farClip: 7800.0,
    shadowHalfExtent: 200.0,
    shadowLead: 104.0,      // ~304 m forward shadow reach, ~96 m rear cushion
  },
};

// Quality presets control shading fidelity, resolution, shadows, and scatter density (independent of View Distance)
export const QUALITY_PRESETS = {
  low: {
    label: 'Low',
    renderScale: 0.75,
    shadowMapSize: 1024,
    chunksPerFrame: 6,
    scatterDensityScale: 0.60,
    statefulCreatures: 18,
    bloomEnabled: true,
    volumetricsSteps: 8,
  },
  medium: {
    label: 'Medium',
    renderScale: 1.0,
    shadowMapSize: 1536,
    chunksPerFrame: 8,
    scatterDensityScale: 0.90,
    statefulCreatures: 30,
    bloomEnabled: true,
    volumetricsSteps: 12,
  },
  high: {
    label: 'High',
    renderScale: 1.0,
    shadowMapSize: 2048,
    chunksPerFrame: 10,
    scatterDensityScale: 1.0,
    statefulCreatures: 44,
    bloomEnabled: true,
    volumetricsSteps: 16,
  },
};

// Celestial system caps (single source of truth shared with WGSL shaders and GPU buffers).
// Changing MAX_SUNS or MAX_MOONS scales body counts, GPU buffers, and shader loops automatically.
export const MAX_SUNS = 1;
export const MAX_MOONS = 2;
export const DAY_CYCLE_DEFAULT_SECONDS = 2400.0; // baseline ~40-min alien day at 1x (10x = ~4-min cycle)
