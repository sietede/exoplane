# Infinite Procedural Alien Planet Explorer — Technical Plan

---

## 1. Brief Summary

This project is a browser-based, real-time 3D exploration experience of an **infinite procedural alien planet**, inspired by the demoscene-style browser demo *Abyssal Garden* (zero external image textures, 3D models, audio files, or third-party engines—everything is generated mathematically on the GPU and via Web Audio).

Players explore in **always-upright 6-DOF hover flight**—or toggle **Autopilot (`A`)** for smooth, human-like autonomous cruising with live user steering—with **no horizontal boundaries**, gliding through carved canyons, natural rock arches, broad sculpted monoliths, cliff overhangs, and underground cavern networks across **multiple seamlessly shifting alien biomes** of widely varying sizes. The entire universe is deterministically generated from world coordinates and a user-editable **World Seed**, while a **fixed-capacity GPU chunk pool** continuously recycles memory as the player moves—guaranteeing flat RAM/VRAM usage regardless of travel distance.

---

## 2. Project Description

### The Experience
When opening the page, the user sees a clean, translucent start overlay floating over the live-rendered alien landscape. They can keep the randomly generated **World Seed** or enter a known seed to revisit a specific universe, choose a **Quality Preset** (`Low` / `Medium` / `High`), toggle **Extended Horizon** mode (which switches between a high-altitude panoramic view with a ~2.5 km distant horizon and a lighter pure-3D-voxel close-mist mode), or mute the procedural soundscape.

Clicking **Explore** fades away the menu and hands over smooth, weightless 6-DOF hover flight (always upright so navigating caves and arches stays intuitive, with left-click-and-drag steering and no browser pointer capture). Pressing **`A`** at any time toggles **Autopilot**—a relaxed, non-deterministic autonomous explorer that glides smoothly within ~40 m of the surface, curves naturally around terrain, flies in the direction it is looking, and lets you redirect its trajectory live by click-dragging or pressing flight keys. A **minimal, toggleable (`H`) HUD** sits quietly in the screen corners displaying current biome, world seed, coordinates/altitude/compass/speed, live FPS + chunk-pool recycling telemetry, and the `[A] Autopilot · [H] HUD · [Esc] Menu` legend.

### The Alien World
Rather than a flat heightmap, the planet's surface is sculpted as **true 3D volumetric terrain** meshed in real time on the GPU via **Surface Nets**, allowing overhangs, natural rock bridges, sinkholes, and deep multi-level caves—all geologically grounded (no disconnected floating islands).

As you fly across the planet, the world smoothly transitions between distinct alien biomes whose areas vary dramatically—from compact ~150 m oasis pockets tucked inside canyon networks to sprawling multi-kilometer expanses. Both the **3D rock geology** and the **surrounding atmosphere** (sky color, haze, lighting warmth, flora, ambient creatures, and procedural soundscape) shift smoothly across borders:

1. **Bioluminescent Fungal Basin** — Deep indigo/teal carved canyons, overhanging shelves, glowing alien fungi, hanging luminous tendrils, and drifting translucent jelly-floaters.
2. **Crystalline Shatterlands** — Sculpted dark obsidian massifs, terraced ridges, natural rock bridges, glowing prismatic crystal clusters, and darting luminous crystal-moths.
3. **Ochre Arches & Cavern Reef** — Warm rust/terracotta sandstone-like mega-arches, winding 3D cave tunnels, golden dust haze, glowing amber spore vents, and rising dust motes.
4. **Veridian Overhangs** — Layered jade cliffs, misty sheltered valleys, swaying ribbed alien canopy fronds, and flocks of gliding manta-like sky-rays.

The entire architecture is **strictly modular and data-driven** across four isolated registries—**biomes**, **props**, **entities**, and **structures**. Adding a new biome, plant, creature, or alien landmark later requires dropping in a single isolated module and registering it—with zero shader edits.

### 100% Client-Side Execution & Static Hosting
Nothing is streamed over a network during gameplay. "Chunk streaming" refers purely to **local on-the-fly GPU generation and VRAM recycling** inside the browser. After downloading the tiny static app (~250 KB bundled), the planet runs 100% locally—even offline—and can be hosted on any static host (GitHub Pages, Cloudflare Pages, Netlify, Vercel, Firebase Hosting) or opened as a single bundled `dist/index.html` file.

### Atmosphere, Life & Sound
The planet features a luminous **alien atmosphere** (not space-black darkness): Rayleigh/Mie sky scattering, a bright alien star with sunbeams/god rays, domain-warped wispy cirrus clouds, pinpoint stars, and a **physically ray-traced ringed gas giant** in gibbous phase (opaque planet occlusion, planet shadow cast cleanly across the rings, and Cassini-division ring shadows cast across the planet's cloud bands). Outdoor terrain, flora, crystals, structures, and nearby flying creatures both cast and receive soft directional shadows alongside hemisphere skylight and ground bounce, while deep underground caves darken dramatically to reveal sparkling bioluminescent mineral flecks and glowing hanging tendrils enhanced by balanced HDR bloom. Thousands of GPU-instanced plants, drifting spores, and small moving creatures animate on the GPU and fade smoothly into view without pop-in, complemented by a lightweight pool of nearby **stateful SDF-aware creatures** that navigate around rock walls and canyon floors. A synthesized **Web Audio** soundscape blends biome-reactive harmonic pads, delicate crystal chimes, cave acoustics, and a whisper-soft breeze.

---

## 3. Technical Specification, Decisions & Assumptions

This section defines the architectural decisions, data layouts, algorithms, shader passes, planning constraints, and assumptions required to implement the project from scratch.

### 3.1 Core Tech Stack, Hosting & Constraints
* **Graphics API:** Raw **WebGPU** with hand-written **WGSL** shaders.
  * *Rationale:* True 3D Voxels + Surface Nets local GPU streaming relies on compute shaders for sub-millisecond per-chunk density evaluation, meshing, scattering, and per-frame instance compaction without CPU-to-GPU upload bottlenecks.
  * *WebGPU Default-Limit Planning Constraints:* Target WebGPU's guaranteed baseline limits—specifically `maxStorageBuffersPerShaderStage = 8` and `maxStorageBufferBindingSize = 128 MiB`—so the app runs reliably without requiring elevated adapter limits. This directly drives splitting chunk generation into 4 focused compute passes (`<= 6` storage buffers each) and capping per-slot pool buffers strictly below `128 MiB` across all quality presets.
  * *Graceful Adapter Fallback & Diagnostics:* Attempt `high-performance`, default, and fallback adapters cleanly; if `navigator.gpu` is unavailable, render a clear diagnostic overlay explaining WebGPU browser requirements rather than failing silently.
* **Dependencies:** **Zero external libraries, zero external assets** (no Three.js, no texture images, no `.glb` meshes, no `.mp3/.wav` files). Pure ES modules (vanilla JS + WGSL + HTML/CSS + Web Audio API).
* **Hosting & Runtime Model:** 100% static client-side files (no backend, no database, no network streaming during gameplay). Requires a WebGPU-capable browser in a secure context (`https://`, `http://localhost`, or standalone bundled `dist/index.html` in Chromium).
* **Target Hardware:** Priority is modern desktop/laptop browsers (Chrome, Edge, Safari, Firefox with WebGPU). Lightweight touch controls + `Low` quality preset provide low-cost mobile support when touch input is detected.
* **Packaging:** Developed as clean modular ES files under `src/` with `.wgsl.js` shader modules (avoiding CORS/fetch issues on static hosts) and a zero-dependency Node script (`build-singlefile.mjs`) that inlines JS, WGSL, and CSS into a single self-contained `dist/index.html`.

---

### 3.2 Directory & Module Structure

```text
alien-world/
├── index.html                        # Shell canvas, HUD markup, start/pause overlay
├── build-singlefile.mjs              # Zero-dependency bundler → dist/index.html
└── src/
    ├── main.js                       # Bootstrap, WebGPU device/swapchain, main loop, quality presets, UI/HUD
    ├── config.js                     # Constants, quality preset tables, horizon mode parameters, sun direction
    ├── math.js                       # WebGPU [0,1] depth matrices, frustum extraction, world-locked shadow matrix
    ├── seed.js                       # Seed parsing (?seed= / random), integer lattice hashing (CPU mirror of WGSL)
    ├── flight.js                     # Always-upright 6-DOF hover physics, steerable Autopilot (A), SDF collision
    ├── audio.js                      # Procedural Web Audio (soft breeze, biome harmonic pad, chimes, cave filter)
    ├── biomes/                       # Isolated biome plugin modules
    │   ├── index.js                  # Biome registry, GPU packer (offset+count rule tables), Rendezvous Power-Voronoi
    │   ├── fungal-basin.js           # Biome 0: Bioluminescent Fungal Basin
    │   ├── crystal-shatter.js        # Biome 1: Crystalline Shatterlands
    │   ├── ochre-arches.js           # Biome 2: Ochre Arches & Cavern Reef
    │   └── veridian-mist.js          # Biome 3: Veridian Overhangs
    ├── props/                        # Isolated procedural flora & surface prop plugins (MeshHandle generators)
    │   └── index.js                  # Prop registry (glowFungus, alienFrond, crystalCluster, hangingTendril, sporeVent)
    ├── entities/                     # Isolated creature & ambient life plugins (GPU-ambient + CPU-stateful)
    │   ├── index.js                  # Entity registry + hybrid active-creature simulator (outer-ring recycling + SDF AI)
    │   ├── jelly-floater.js          # Hovering cave/basin bioluminescent jelly-floater
    │   ├── sky-ray.js                # Gliding curved-wing manta flock
    │   ├── crystal-moth.js           # Darting luminous twin-wing crystal-moth
    │   └── spore-mote.js             # Drifting bioluminescent spores / dust motes
    ├── structures/                   # Isolated procedural landmark / POI plugins
    │   └── index.js                  # Deterministic sparse POI grid + structure registry (obelisk, stoneRing, monolith)
    ├── world/
    │   ├── mesh-handle.js            # Standard MeshHandle abstraction + procedural MeshBuilder
    │   ├── density.js                # Deterministic macro height + 3D SDF density (exact CPU mirror of WGSL)
    │   ├── chunk-pool.js             # Fixed-capacity local GPU chunk pool, surface-first priority, recycling telemetry
    │   └── horizon-skirt.js          # Toggleable world-grid-locked 3-level nested square clipmap (to ~2,600 m)
    └── shaders/
        ├── common.wgsl.js            # Shared structs, integer hashes, smooth ridged/FBM noise, Power-Voronoi, SDF, fog
        ├── chunk-density.wgsl.js     # Compute Pass 1: 3D density + biome weights
        ├── chunk-surfacenets.wgsl.js # Compute Pass 2 & 3: Surface Nets vertices, normals, AO, quads, indirect args
        ├── chunk-scatter.wgsl.js     # Compute Pass 4: GPU surface & ambient scattering with organic grove clumping
        ├── cull-instances.wgsl.js    # Per-frame GPU instance frustum culling & per-MeshHandle indirect compaction
        ├── terrain.wgsl.js           # Vertex/Fragment: 3D procedural bump, irregular strata, PCF shadows, cave flecks, fog
        ├── horizon.wgsl.js           # Vertex/Fragment: immutable clipmap horizon, per-fragment 3-way biome blend & bump
        ├── instances.wgsl.js         # Vertex/Fragment + vs_shadow: animated props/structures/creatures with cast & receive shadows
        ├── shadow.wgsl.js            # Depth-only terrain shadow pass for world-locked directional shadow map
        └── sky-and-post.wgsl.js      # Physically ray-traced ringed planet sky dome, volumetric sun shafts, HDR bloom, ACES
```

---

### 3.3 Coordinate System, Floating Origin & Deterministic Hashing

* **Coordinate Convention:** Right-handed Y-up (`+X` East, `+Y` Up, `-Z` North; `Y = 0` is planetary sea level).
* **Floating Origin (Limitless Horizontal Precision):**
  * World position is stored in **integer chunk coordinates + local float offset**:
    ```js
    player.chunkX // integer (passed as i32 to WGSL: ±2.1e9 chunks ≈ ±100 billion km)
    player.chunkY // integer
    player.chunkZ // integer
    player.local  // Float32Array[3] in [0, CHUNK_WORLD_SIZE)
    ```
  * Whenever `local[i] < 0` or `local[i] >= CHUNK_WORLD_SIZE`, wrap `local[i]` into `[0, CHUNK_WORLD_SIZE)` and increment/decrement `chunk{X,Y,Z}`.
  * Every frame, render offsets are computed relative to `(player.chunkX, player.chunkY, player.chunkZ)` as `vec3<f32>(chunkCoord - originChunk) * CHUNK_WORLD_SIZE`. GPU vertex positions never exceed a few thousand meters, eliminating 32-bit float jitter at arbitrary distances.
  * Material coordinates wrap periodically (`chunkCoord & 63`) so 3D procedural rock grain and strata remain razor-sharp millions of kilometers from origin.
  * HUD displays absolute coordinates in meters via JS `Float64` (`chunkX * CHUNK_WORLD_SIZE + localX`).
* **World Seed:**
  * Stored as an unsigned 32-bit integer `worldSeed` (`u32`; string inputs hashed via FNV-1a to `u32`).
  * Initialized from URL query param `?seed=<value>` if present; otherwise a random 6-digit integer.
  * Updating the seed in the overlay resets the chunk pool and entity/structure caches, updates the URL (`history.replaceState`), finds a safe open-air spawn above `(0, 0)`, and streams the new universe.
* **Infinite-Range Integer Lattice Hashing (No Float-Precision Noise Drift):**
  * Both `seed.js` and `common.wgsl.js` implement identical **32-bit integer PCG32** lattice hashes (`hash2i`, `hash3i`) and value/FBM/ridged noise functions, guaranteeing identical, artifact-free terrain at `X = 0` and `X = 10,000,000`.

---

### 3.4 Chunk Streaming & Fixed-Pool GPU Memory Recycling

#### Chunk Geometry Dimensions
* **Voxel Resolution:** `CHUNK_VOXELS = 32` active cells per axis (`32 × 32 × 32`).
* **Voxel Size:** `VOXEL_SIZE = 1.5` meters → **`CHUNK_WORLD_SIZE = 48.0` meters**.
* **Padding Apron:** Density field evaluated on a **`36 × 36 × 36`** grid (`[-1 .. 34]` per axis):
  * Cells `[0 .. 32]` (`33³`) let Surface Nets place vertices on the `+1` neighbor boundary so adjacent chunks share exact vertex positions across faces with **zero cracks**.
  * Extra apron samples support exact central-difference surface normals (`∇density`) and local voxel ambient occlusion on boundary vertices with **zero normal seams**.
* **Vertical Planetary Band:**
  * Terrain chunks stream across vertical chunk indices `cy ∈ [-1, 2]` (4 vertical layers = **192 m** vertical crust, spanning `Y ∈ [-48 m, +144 m]`).

#### Fixed-Capacity GPU Buffer Pool (Zero Runtime Allocation)
All chunk GPU memory is pre-allocated once at startup (or when changing Quality Preset) in `maxSlots` slots, sized so every individual storage buffer stays strictly under WebGPU's `128 MiB` default binding limit:

| Quality Preset | Render Scale | Voxel Radius `R_load` | Evict Radius `R_evict` | Max Pool Slots | Shadow Map | Chunks / Frame Budget | Stateful Creatures |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Low** (mobile / iGPU) | `0.75×` | `4 chunks` (~192 m) | `5 chunks` (~240 m) | `140` | `1024²` | `4` | `24` |
| **Medium** (default laptop) | `1.0×` | `6 chunks` (~288 m) | `7 chunks` (~336 m) | `220` | `2048²` | `6` | `40` |
| **High** (discrete GPU) | `1.0×` | `7 chunks` (~336 m) | `8 chunks` (~384 m) | `280` | `4096²` | `8` | `56` |

* **Per-Slot Pre-Allocated Slices (inside contiguous GPU buffers):**
  * **Vertices:** `MAX_VERTS_PER_SLOT = 12,288` × `32 bytes` (`posAndAO: vec4<f32>`, `normalAndBiome: vec4<f32>`) → `393 KB / slot` (`280 slots = 110 MB < 128 MiB`). Sizing vertex/index limits generously prevents complex cave/overhang chunks from truncating mid-mesh.
  * **Indices:** `MAX_INDICES_PER_SLOT = 57,344` × `u32` (4 bytes) → `229 KB / slot` (`280 slots = 64 MB < 128 MiB`).
  * **Instances (Flora/Props/Ambient Critters):** `MAX_INSTANCES_PER_SLOT = 512` × `48 bytes` (`posScale`, `rotAndMeta`, `colorGlow`) → `24 KB / slot`.
  * **Indirect Draw Args & Atomic Counters:** 20 bytes/slot (`DrawIndexedIndirectParameters`) + 16 bytes/slot (`vertCount`, `instCount`).
* **Shared Scratch Compute Buffers (reused sequentially across chunks built in the same frame):**
  * Density scratch buffer: `36³ × 8 bytes` (`density: f32`, `packedBiome: u32`) ≈ `373 KB`.
  * Cell-to-vertex index lookup table: `33³ × 4 bytes` (`u32`) ≈ `144 KB`.
* **Eviction, Surface-First Priority & Recycling Policy:**
  * Hysteresis prevents thrashing on chunk borders: load chunks within horizontal radius `<= R_load`, evict only when distance `> R_evict`.
  * **Fast CPU sky/underground skip:** Conservatively skip pure open-sky chunks (`minY > hMax + 26 m`) and pure solid bedrock (`maxY < -42 m`) so they occupy **0 GPU slots**. Furthermore, when flying above ground (`playerChunkY >= 0`), prioritize visible surface chunks (`cy >= 0`) ahead of subterranean layers (`cy < 0`) and skip deep buried underground chunks beyond ~170 m whose surface never dips near sea level—preventing unseen underground caves from starving outer visible surface terrain slots.
  * Track `activeSlots`, `maxSlots`, and monotonic `recycledCount` for HUD telemetry.
  * Pending coordinates are direction-weighted so chunks ahead of the camera stream first, with a brief startup/seed-change warmup burst (`24 frames` at up to `8 chunks/frame`).

---

### 3.5 GPU Surface Nets, Scattering & Instance Compaction Pipeline

For each chunk popped from the streaming queue (up to `chunksPerFrame` per frame), four focused compute passes run sequentially—each using `<= 6` storage buffers to stay within WebGPU's guaranteed 8-buffer-per-stage default limit:

1. **Compute Pass 1 — `chunk-density.wgsl.js`** (`36³` grid):
   * Evaluates **Domain-Warped Power-Voronoi biome weights** `(b0, b1, b2, w0, w1, w2)` and blended **grounded 3D SDF density** `d` + subsurface `caveFactor`, writing `(density, packedBiome)` to the density scratch buffer.
2. **Compute Pass 2 — `chunk-surfacenets.wgsl.js` (`buildVertices`, `33³` cells):**
   * Checks the 8 cell corners for sign changes; averages all zero-crossing edge interpolations for smooth Surface Nets vertex placement.
   * Computes smooth gradients for normals, 4-tap local voxel ambient occlusion, and writes `TerrainVertex` + cell-to-vertex lookup index.
3. **Compute Pass 3 — `chunk-surfacenets.wgsl.js` (`buildQuads`, `32³` active cells):**
   * Inspects the 3 shared edges per cell (`+X`, `+Y`, `+Z`), emits winding-correct quads (6 indices) into the slot's index slice, and atomically increments `terrainIndirect[slot].indexCount`.
4. **Compute Pass 4 — `chunk-scatter.wgsl.js` (over emitted vertices):**
   * Uses 2D world-space **grove clumping noise** to form natural organic clusters of flora and crystal beds separated by rocky clearings, with skewed size variation (abundant small/medium formations plus occasional dramatic hero props), subtle organic tilt, and slightly sunk roots (`-0.34 m` along surface normal) so props stay firmly planted on steep ridges.
   * Reads the dominant biome's variable-length prop and ambient-entity slices from the flat `scatterRules` buffer to scatter ground flora, hanging cave tendrils, and hovering ambient critters/spores.
5. **Per-Frame Compute Pass — `cull-instances.wgsl.js`:**
   * Transforms chunk-scattered instances (`cullChunkInstances`) and dynamic CPU-stateful creatures + nearby structures (`appendDynamic`) into camera-relative space, performs distance + frustum culling (with generous shadow-caster margin within `175 m` so overhead flying creatures just outside screen edges still cast shadows into view), and compacts survivors into contiguous per-`MeshHandle` slices with indirect draw counts so ALL props, landmarks, and creatures render in only `M` `drawIndexedIndirect` calls.

---

### 3.6 Extensible Biome System & Variable-Size Deterministic Picking

#### Biome Module Contract (`src/biomes/<name>.js`)
Every biome is an isolated ES module exporting a standardized object. Adding a new biome requires only creating `src/biomes/<name>.js` and adding it to `REGISTERED_BIOMES` in `src/biomes/index.js`:

```js
export default {
  id: 'fungal-basin',
  name: 'Bioluminescent Fungal Basin',
  accentColor: '#3bf4d1', // HUD indicator dot
  rarity: 1.05,           // Optional Rendezvous rarity weight (default 1.0)

  terrain: {
    baseHeight: 10.0,       // Macro sea-level elevation offset (m)
    hillAmp: 30.0,          // Primary macro terrain amplitude (m)
    hillFreq: 0.0048,       // Macro horizontal frequency
    ridgeWeight: 0.28,      // 0..1 ridged mountain/canyon weight
    terraceStrength: 0.14,  // 0..1 stepped cliff ledges
    spireStrength: 0.12,    // 0..1 broad monumental rock massifs/buttes
    overhangStrength: 0.72, // 0..1 3D domain-warped cliff overhangs & ledges
    archStrength: 0.45,     // 0..1 natural 3D rock bridges & carved spans
    caveDensity: 0.58,      // 0..1 subterranean & canyon-wall tunnel carving
    warpAmp: 19.0,          // 3D lateral warp amplitude (m)
  },

  material: {
    rockPrimary:   [0.08, 0.11, 0.19],
    rockSecondary: [0.05, 0.20, 0.26],
    creviceColor:  [0.02, 0.04, 0.09],
    topCoverColor: [0.06, 0.36, 0.35],
    emissiveColor: [0.15, 0.96, 0.88], // Deep-cave bioluminescent mineral flecks
    emissiveStrength: 1.55,
    roughness: 0.70,
    strataScale: 0.17,
  },

  atmosphere: {
    skyZenith:     [0.03, 0.08, 0.22],
    skyHorizon:    [0.10, 0.34, 0.42],
    fogColor:      [0.07, 0.24, 0.32],
    fogDensity:    0.00095,
    sunTint:       [0.84, 0.96, 1.00],
    ambientSky:    [0.14, 0.32, 0.42],
    ambientGround: [0.05, 0.11, 0.14],
  },

  // Variable-length references into src/props/, src/entities/, and src/structures/
  props: [
    { id: 'glowFungus',     placement: 'ground',  density: 0.34, scaleMin: 0.8, scaleMax: 2.7, colorA: [0.08, 0.88, 0.82], colorB: [0.82, 0.18, 0.92], glow: 1.75 },
    { id: 'alienFrond',     placement: 'ground',  density: 0.22, scaleMin: 1.0, scaleMax: 2.8, colorA: [0.05, 0.36, 0.36], colorB: [0.14, 0.72, 0.64], glow: 0.35 },
    { id: 'hangingTendril', placement: 'ceiling', density: 0.32, scaleMin: 1.2, scaleMax: 4.0, colorA: [0.14, 0.86, 0.92], colorB: [0.64, 0.24, 0.96], glow: 1.65 },
  ],
  ambientEntities: [
    { id: 'sporeMote',    density: 0.18,  scaleMin: 0.14, scaleMax: 0.30, colorA: [0.25, 1.00, 0.92], colorB: [0.92, 0.36, 1.00], glow: 2.8, speed: 0.45, orbitRadius: 5.0 },
    { id: 'jellyFloater', density: 0.032, scaleMin: 0.85, scaleMax: 1.85, colorA: [0.22, 0.95, 0.92], colorB: [0.94, 0.32, 0.86], glow: 2.4, speed: 0.55, orbitRadius: 9.0 },
  ],
  statefulEntities: [
    { id: 'jellyFloater', weight: 1.0, colorA: [0.20, 0.95, 0.92], colorB: [0.92, 0.30, 0.88], glow: 2.5 },
  ],
  structures: [
    { id: 'alienObelisk', weight: 0.7, colorA: [0.12, 0.18, 0.26], colorB: [0.20, 0.96, 0.88], glow: 2.2 },
    { id: 'stoneRing',    weight: 0.5, colorA: [0.10, 0.16, 0.24], colorB: [0.75, 0.30, 0.98], glow: 1.8 },
  ],

  audio: {
    baseFreq: 65.41, // C2
    chordRatios: [1.0, 1.5, 1.798, 2.25],
    windCutoff: 420,
    chimeRate: 0.38,
  },
};
```

#### GPU Buffer Packing & Variable-Length Rule Tables (`src/biomes/index.js`)
* `packBiomesForGpu(meshRegistry)` serializes all registered biomes into a 16-byte-aligned `BiomeGpuData[]` storage buffer plus flat variable-length `ScatterRuleGpu[]` tables referenced by `offset + count` slices (`propRuleStart/Count`, `ambientStart/Count`). Each biome can register any number of props/entities without shader changes.
* Each biome stores a stable 32-bit FNV-1a hash of its string `id` (`idHash: u32`) and optional `rarity` weight for Rendezvous Hashing.

#### Variable-Size Seed-Stable Biome Picking: Domain-Warped Power Diagram + Rendezvous Hashing
1. **Macro Domain Warp:** Warp `(x, z)` by smooth 2-octave 2D FBM (`warpFreq = 0.00072`, `warpAmp = 185.0 m`) for organic, curving geological borders.
2. **Macro Grid:** Tile the warped plane into `BIOME_CELL_SIZE = 520.0 m` cells.
3. **Per-Cell Site, Rendezvous Pick & Variable Power Radius:**
   * Jittered site center inside `[0.15, 0.85]` of each cell.
   * **Rendezvous Hashing (Highest Random Weight):** Pick the biome `b` maximizing `hashToFloat01(hash3i(rx, rz, biome[b].idHash, worldSeed)) * biome[b].rarity`. Adding a new biome later preserves ~`(N / (N + 1))` of existing seeds' explored landscapes while organically integrating the new biome across the rest.
   * Skewed **power radius** `r = pow(randR, 1.35) * 0.65 * BIOME_CELL_SIZE` yields wildly variable biome sizes (~150 m pockets to 2+ km expanses), with adjacent same-biome cells fusing seamlessly.
4. **3×3 Power Distance & Smooth 3-Way Blending:**
   * Power score `dot(p - site_i) - r_i²`; keep top 3 scores `(s0 <= s1 <= s2)`, convert score gaps to normalized exponential blend weights (`blendScale = 75.0 * BIOME_CELL_SIZE`), merge duplicate biome IDs, and blend all terrain, material, atmosphere, and audio properties smoothly (`C¹`).

---

### 3.7 Grounded 3D Terrain Density Formula (No Floating Islands)

Both `common.wgsl.js` and `src/world/density.js` evaluate the exact same signed distance approximation `density(x, y, z)` (`< 0` = solid rock, `> 0` = air):

1. **Macro Surface Elevation `evalMacroHeightWithParams(x, z, tp, seed)`** (shared identically with the Horizon Clipmap):
   * Blends 4-octave smooth `fbm2D` and **smooth-crested `ridged2D`** (`clamp((1 - sqrt(raw² + 0.036)) / 0.81, 0, 1)`—using a hyperbolic abs instead of sharp `abs()` so mountain crests form sculpted geological arêtes rather than knife-edge spikes).
   * Optional smooth step-terracing (`terraceStrength`).
   * **Broad monumental spires/buttes** (`spireStrength`): broad-wavelength ridged mask (`freq = 0.0064`) shaped with `smoothstep(0.46, 0.96, sp)` and soft summit compression (`raw / (1 + raw * 0.011)`) so tall peaks form grand craggy massifs rather than narrow needle cones; clamped to `[-24 m, +126 m]`.
2. **Base Ground SDF with Overhangs:**
   * Laterally warped horizontal coordinates `(wx, wz) = (x, z) + fbm3D(x, y, z) * warpAmp * overhangStrength * overhangEnvelope(y)`.
   * Because `overhangEnvelope(y)` tapers cleanly to `0` above peak height and lateral shear never spawns detached blobs in mid-air, all overhangs stay geologically anchored (zero floating islands).
   * Fine 3D cliff roughness (`fbm3D`) tapered smoothly above the surface.
3. **3D Natural Rock Arches & Subterranean Caves (Smooth `smax` Carving):**
   * Carves natural ridge bridges (`archStrength`) and interconnected subterranean worm tunnels (`caveDensity`) using **polynomial smooth-max (`smax(d, carve, k = 3.2)`)** with guaranteed roof thickness margins below `macroH`. Using smooth `smax` with solid roof margins avoids sharp grazing cuts that would otherwise puncture thin hilltop voxel crusts into pinhole lattices.
4. **Bedrock Floor Clamp:**
   * Forces solid bedrock cleanly below `Y = -36 m` (`d = min(d, y + 36.0)`).

---

### 3.8 Toggleable Extended Horizon Clipmap (High Altitude vs. Pure 3D Voxels)

Controlled by a live boolean toggle `extendedHorizon` in the start/`Esc` menu:

* **When `extendedHorizon === false` (Default — Pure 3D Voxels Close Mist Mode):**
  * Skips the `horizon.wgsl.js` pass completely for lower GPU overhead and crisp pure-3D-voxel atmosphere.
  * **Soft Flight Ceiling:** `160 m` (damping from `135 m` to `160 m`).
  * **Fog Range:** Atmospheric mist dissolves the outer 3D voxel ring cleanly before chunk cutoff (`loadRad * 0.34 → loadRad - 1.05 chunks`).
* **When `extendedHorizon === true` (Optional — High Altitude Panoramic Mode):**
  * **Soft Flight Ceiling:** `350 m` above sea level (gentle damping from `320 m` to `350 m`).
  * **World-Grid-Locked 3-Level Nested Square Clipmap (`src/world/horizon-skirt.js` & `horizon.wgsl.js`, `< 1.5 MB` VRAM):**
    * Uses 3 concentric Cartesian grid rings at fixed global world spacings (`12 m`, `24 m`, `48 m`) spanning from just inside the loaded 3D voxel bubble (`innerChunks = max(1, loadRadius - 2) * 48 m`) out to `~2,600 m`, with watertight 2-to-1 border stitching (eliminating T-junction cracks).
    * **Zero mountain swimming or morphing:** The clipmap snaps strictly to exact integer `48 m` (`= 1 CHUNK_WORLD_SIZE`) global world grid points—an exact multiple of `12 m`, `24 m`, and `48 m`—so overlapping vertices stay pinned to immutable `(worldX, worldZ)` coordinates as you fly. `evalHorizonHeight` evaluates pure world-coordinate `evalMacroHeightWithParams` with **zero camera-distance height morphing** and a fixed `8.0 m` central-difference normal step, so distant mountains never grow, boil, or shift shape as you approach.
    * **Seamless shading:** Evaluates 3-way `evalBiomeBlend` **per-fragment** (preventing blocky triangle stair-step biome borders), applies matching multi-harmonic rock strata and distance-fading procedural bump relief, and tucks only the innermost hidden border curtain (`-6.5 m`) beneath the loaded 3D voxel ring.
    * *Architectural tradeoff:* Distant macro silhouettes remain 100% locked and swim-free at `< 1.5 MB` VRAM, while true 3D overhangs and rock arches (which a 2D distant heightmap cannot express) resolve once a ridge enters the `~288–336 m` 3D voxel bubble.
  * **Fog Range:** Long-range aerial perspective fading smoothly into the horizon sky (`260 m → 2,350 m`).

---

### 3.9 Always-Upright 6-DOF Flight, Steerable Autopilot & Zero-Memory Collision (`src/flight.js`)

* **Controls (Desktop — No Browser Pointer Capture):**
  * The browser pointer is **never locked/captured**; **Left-Click + Drag** smoothly steers yaw (unbounded) and pitch (clamped to `±84°`, camera always upright with world `up = (0, 1, 0)`). Simply moving the mouse without dragging never rotates the view or alters Autopilot course.
  * `W / S` / `ArrowUp / ArrowDown` — Fly forward / backward along view direction (3D pitch-following flight).
  * `ArrowLeft / ArrowRight` (and `D`) — Strafe left / right horizontally.
  * `Space` / `E` — Ascend vertically (`+Y`); `Shift` / `Q` / `C` — Descend vertically (`-Y`).
  * `Ctrl` or `Right-Click` — Speed boost; `Mouse Wheel` adjusts base cruise speed (`6..95 m/s`, **default `15 m/s`**).
  * **`A` — Toggle Autopilot ON / OFF** directly in-flight (**ON by default**, reflected in both the bottom-right HUD legend and the `Esc` menu).
  * `H` — Toggle minimal HUD visibility.
  * `Esc` — Pause flight & open overlay (seed, quality [High default], Autopilot toggle, Extended Horizon toggle, audio mute).
* **Controls (Mobile Touch — auto-shown only on touch devices):**
  * Left-side translucent thumbpad for movement + right-side drag to steer + vertical up/down touch pills + top Menu pill.
* **Steerable Autonomous Exploration — Autopilot (`A`, ON by default):**
  * **Smooth human-like flight (non-deterministic):** Always moves in the direction it is looking, cruising mostly straight for scenic stretches (`4.5–11 s`) interspersed with eased random sweeping curves and subtle organic speed cadence.
  * **Low-altitude silky contour following (`<= 40 m` AGL):** Smoothly varies target height between `13–32 m` above ground using 4-point look-ahead terrain averaging plus double-stage exponential smoothing on target altitude and vertical velocity—producing calm, Steadicam-like altitude transitions without vertical bobbing.
  * **Proactive 3D SDF cliff avoidance:** Casts forward/left/right CPU SDF feelers (`evalDensity`) to curve smoothly around spires, ridges, and canyon walls well before collision.
  * **Click-drag & key trajectory steering:** Simply moving the mouse without clicking has zero effect on course. **Left-Click + Drag** steers Autopilot directly onto your chosen heading (and drag pitch gently guides height); `ArrowLeft`/`ArrowRight` (or `Q`/`D`) curves left/right, `Space`/`Shift` nudges cruising height, `W`/`S` speeds up/slows down, and Mouse Wheel adjusts base cruise speed.
* **Smooth Flight Physics & Zero-Memory SDF Sliding Collision:**
  * `dt`-independent exponential acceleration and hover damping.
  * Player collision sphere (`PLAYER_RADIUS = 2.2 m`, substepped at high speeds) queries `evalDensity(pos)` on CPU (`src/world/density.js`), pushes out along `∇density`, and removes inward velocity so the player glides cleanly along walls, arches, and cave ceilings without snagging.
  * **Safe Spawn Finder:** Steps upward from `evalMacroHeight(0, 0)` until confirmed open air (`evalDensity > 10.0`).

---

### 3.10 Rendering, Lighting, Atmosphere, Moving Entities & Audio

#### `MeshHandle` Abstraction & Isolated Registries (`src/world/mesh-handle.js`, `src/props/`, `src/entities/`, `src/structures/`)
Every renderable prop, creature, or structure registers a standardized **`MeshHandle`**:
```js
{ id, meshId, animMode, vertexBuffer, indexBuffer, indexCount, boundsRadius }
```
* Buffers are generated procedurally via `MeshBuilder` (supporting sculpted multi-part geometry, V-folded ribbed blades, twin-cap fungi, faceted crystals, curved-wing mantas, and vertex glow/animation weights), while cleanly accommodating future glTF/GLB loaders with zero renderer changes.
* **Props (`src/props/`):** `glowFungus`, `alienFrond`, `crystalCluster`, `hangingTendril`, `sporeVent`.
* **Entities (`src/entities/`):** `jellyFloater`, `skyRay`, `crystalMoth`, `sporeMote`.
* **Structures (`src/structures/`):** Sparse deterministic POI grid (`220 m` cells, gathered strictly inside the loaded 3D voxel radius so landmarks never float on the horizon skirt) spawning biome-matched `alienObelisk`, `stoneRing`, and `crystalMonolith` grounded onto `evalMacroHeight` / `evalDensity`.

#### Hybrid Moving Entity Architecture (`instances.wgsl.js` + `src/entities/index.js`)
* **Layer 1 — Stateless GPU-Animated Ambient Life (zero CPU cost):**
  * Ground flora wind sway, ceiling tendril sway, pulsing jelly-floaters, orbiting wing-flapping sky-rays/crystal-moths, and continuous harmonic drifting spore motes (no discontinuous wrapping teleports).
  * Smooth outer-distance scale-in (`outerFade`) in `instances.wgsl.js` ensures distant props and ambient life emerge gracefully from the mist instead of popping in at chunk edges.
* **Layer 2 — Stateful SDF-Aware Active Creatures (`src/entities/index.js`, 24–56 active creatures):**
  * Fixed-size CPU pool querying `evalDensity()` + `evalDensityNormal()` to steer around cliffs, canyons, and arches while cruising at natural canyon heights (`10–34 m` AGL).
  * **Zero pop-in recycling:** Initial spawn spreads creatures gently across `58–195 m`; during live flight, despawned creatures strictly recycle in the far outer mist ring (`165–205 m`, biased ahead of flight direction) with a smooth 2-second age fade-in and outer-edge distance fade.

#### Lighting, Shadows & Atmospheric Rendering
1. **Shadow Pass (`shadow.wgsl.js` + `instances.wgsl.js::vs_shadow`):**
   * Orthographic directional shadow map (`1024²` / `2048²` / `4096²`) centered near the camera (`±165 m`), **snapped in continuous world-modulo coordinates** (`(originChunk & 63) * 48 + camLocal`) so shadows never shimmer or jump when crossing chunk boundaries.
   * Renders both **3D terrain chunks** and **all instanced flora, crystals, structures, and animated flying creatures** (`vs_shadow` shares exact vertex animations).
   * Tiny luminous `sporeMote`s are excluded from casting opaque shadows, and flying critter shadow casters are slimmed (`0.60×`) and smoothly diffused between `75–135 m` camera distance so high-altitude flight never shows oversized dark critter silhouettes across distant valleys.
2. **Main HDR Pass (`rgba16float` color + `depth32float`):**
   * **Terrain (`terrain.wgsl.js`):**
     * Multi-scale 3D procedural bump mapping (angular fractures, irregular multi-harmonic geological bedding without repetitive sine stripes, fine mineral grit), slope-based upward alien moss/cover, and crevice darkening.
     * Directional alien sun (`32.7°` sculptural elevation, 3×3 PCF soft shadows) + Hemisphere sky/ground bounce modulated by voxel AO & cave depth + subtle Fresnel silhouette rim + specular mineral glints.
     * **Deep-cave bioluminescence:** Subtle crystalline mineral flecks (`pow(max(0, noise3D), 4.5)`) gated strictly inside deep caves (`cave > 0.45`)—avoiding artificial glowing contour lines on outdoor shaded hillsides.
     * Height-modulated exponential aerial perspective fog with Mie sunward forward-scattering glow.
   * **Horizon Clipmap (`horizon.wgsl.js`):** Rendered when `extendedHorizon` is ON with matching biome shading, rock relief, and aerial fog.
   * **Instances (`instances.wgsl.js`):** Receive real directional shadows (`sampleInstShadow`), wrap lighting, crystal specular glints, soft Fresnel translucent rim light, base-to-tip root darkening, and hue-preserving curved emissive accents so glowing fungi, crystals, and creatures stay richly saturated instead of bleaching white.
   * **Alien Sky Dome (`sky-and-post.wgsl.js`):**
     * Smooth Rayleigh zenith-to-horizon gradient, alien sun + balanced Mie halo, faint upper-sky nebula, jittered circular pinpoint stars, and domain-warped wispy cirrus clouds with solar silver-lining.
     * **Physically Ray-Traced Ringed Gas Giant:** Composited strictly back-to-front in space radiance (`stars → back ring → opaque planet sphere → front ring`) *before* adding foreground daytime atmospheric transmission—guaranteeing zero back-ring bleed-through and zero grey sky smudging in shadowed rings. Features gibbous solar illumination, cylindrical planet umbra cast across the back-left ring, and Cassini/Encke ring shadows cast across the planet's swirling cloud bands.
3. **Post-Processing Pass (`sky-and-post.wgsl.js`):**
   * **Balanced HDR Bloom:** High bright-pass threshold (`1.38`) → half-res separable 9-tap Gaussian blur → controlled additive blend (`0.28`) so glowing accents sparkle without washing out colors.
   * **Screen-Space Volumetric Sun Shafts:** 8–16 step jittered radial depth-occlusion god rays streaming past rock arches and spires.
   * **ACES Filmic Tonemapping** (`exposure = 0.90`) + sRGB conversion + subtle screen-space dithering.

#### Procedural Web Audio (`src/audio.js`)
* Started cleanly on first user interaction ("Explore").
* **Whisper-Soft Breeze:** Warm low-pass filtered stereo pink noise (`<= 480 Hz`, gentle gain) adding subtle air motion without harsh rushing friction noise.
* **Biome Harmonic Pad & Chimes:** 4 detuned sine/triangle voices crossfading smoothly across biome chord ratios, accented by delicate harmonic chimes.
* **Cave Acoustics:** Samples 6 surrounding CPU SDF probes (`evalCaveEnclosure`) to gently dampen highs and swell subtle deep sub-bass cavern resonance when flying inside enclosed caves and under mega-arches.

---

### 3.11 Minimal HUD & Overlay Design (`index.html` + `src/main.js`)

* **Pre-Flight / Pause Overlay (`Esc`):**
  * Clean glassmorphic card over the live-rendered animated world:
    * Title + brief tagline
    * **World Seed** text/number input + Randomize (`↻`) button
    * **Quality Preset** segmented toggle: `Low` | `Medium` | `High` (**`High` default**)
    * **Autopilot** toggle (**`ON` default**, stays synced with the in-flight `A` shortcut and HUD badge)
    * **Extended Horizon** toggle (`ON`: 350 m ceiling + 2.5 km vista / **`OFF` default**: 160 m ceiling + pure 3D voxels)
    * **Mute Soundscape** toggle
    * Compact keybind legend (`W/S/Arrows` Fly · `Click-Drag` Steer · `Space/Shift` Up/Down · `A` Autopilot · `Scroll` Speed · `H` HUD · `Esc` Menu)
    * Primary button: **Explore Planet** / **Resume Flight**
* **In-Flight Minimal HUD (toggleable via `H`, crisp monospace, translucent, zero obstruction):**
  * **Top-Left:** Biome accent dot + **Biome Name** (`Biome A → Biome B` during transitions) + `SEED <id>`.
  * **Bottom-Left:** Coordinates `X / Z` (meters), Altitude `ALT` (meters), Compass Heading (`N / NE / ... · 045°`), Speed (`m/s`).
  * **Top-Right:** `FPS` + frame time (`ms`), Chunk Pool telemetry (`Slots <active>/<max> · Recycled <count>`).
  * **Bottom-Right:** `[A] Autopilot · [H] HUD · [Esc] Menu` (highlights in cyan as `[A] Autopilot ON` when active).

---

### 3.12 Phased Implementation & Verification Plan

1. **Phase 1 — WebGPU Core, Streaming Pool & 3D Surface Nets:**
   * Implement `config.js`, `math.js`, `seed.js`, `biomes/` (4 biome plugins + GPU packer + Rendezvous Power-Voronoi), `world/density.js`, `shaders/common.wgsl.js`, `chunk-density.wgsl.js`, `chunk-surfacenets.wgsl.js`, `terrain.wgsl.js`, `world/chunk-pool.js`, and `flight.js` (upright 6-DOF + steerable Autopilot + SDF collision).
   * *Milestone check:* Fly infinitely through seamless 3D caves/arches/canyons with zero cracks, smooth wall-sliding collision, and verify `Slots` never exceeds `maxSlots` while `Recycled` climbs steadily.
2. **Phase 2 — Multi-Biome Shading, Shadows, Alien Sky & Clipmap Horizon:**
   * Complete all 4 biome palettes, 3D bump & irregular strata shading, world-locked directional shadow map (`shadow.wgsl.js`), physically ray-traced ringed planet sky dome, aerial perspective fog, and toggleable world-locked nested clipmap (`horizon-skirt.js` + `horizon.wgsl.js`) with automatic ceiling + fog adaptation.
   * *Milestone check:* Confirm smooth visual transitions across variable-size biomes, zero midground horizon morphing/swimming during flight, crisp sunlit landscapes + glowing deep caves, and seamless live toggling of Extended Horizon ON/OFF.
3. **Phase 3 — Procedural Life, Instanced Shadows, Moving Entities & HDR Post-Processing:**
   * Implement `world/mesh-handle.js`, `props/`, `entities/`, `structures/`, `chunk-scatter.wgsl.js`, `cull-instances.wgsl.js`, `instances.wgsl.js` (animated flora/crystals/landmarks/creatures with cast & receive shadows and outer-distance fade-in), and `sky-and-post.wgsl.js` (HDR bloom, volumetric sun shafts, ACES tonemapping).
   * *Milestone check:* Verify thousands of animated flora/creatures render at high FPS, cast proportional grounded shadows, recycle cleanly with zero near-camera pop-in, and stay strictly within WebGPU default limits.
4. **Phase 4 — HUD, Overlay, Audio, Mobile Fallback, Polish & Single-File Bundler:**
   * Implement minimal toggleable HUD (`H`), `[A]` Autopilot toggle & live steering, `[Esc]` overlay with live Seed switching & URL `?seed=` sync, `audio.js`, touch controls for mobile, Low/Med/High preset tuning, visual/telemetry verification, and `build-singlefile.mjs` packager.

---

### 3.13 Explicit Assumptions & Non-Goals
* **Assumptions:**
  * User runs on a WebGPU-capable modern desktop/laptop browser (Chrome 113+, Edge 113+, Safari 26+/TP, or Firefox with WebGPU); mobile is supported on a best-effort basis via `Low` preset + touch overlay.
  * Coordinate range stays within 32-bit signed chunk indices (`±2.1 × 10⁹` chunks ≈ `±100 billion km` horizontally), effectively infinite for human exploration.
  * CPU `density.js` / `seed.js` and WGSL `common.wgsl.js` stay mathematically synchronized so SDF collision, spawning, and creature steering always match rendered rock surfaces.
  * Because biomes use **Rendezvous Hashing** (weighted by each biome's stable `idHash` and `rarity`), adding a new biome file later preserves roughly `(N / (N + 1))` of existing seeds' explored landscapes while organically integrating the new biome across the rest. Keeping the same biome set guarantees 100% reproducible universes per seed.
* **Non-Goals (for this version):**
  * No terrain destruction/building, inventory, combat, multiplayer, or persistent disk save state (deterministic generation from coordinates + seed makes disk saving unnecessary).
  * No orbital/outer-space flight (altitude softly caps at `350 m` with Extended Horizon ON or `160 m` with it OFF).
  * No disconnected floating islands (all 3D structures are geologically anchored).
