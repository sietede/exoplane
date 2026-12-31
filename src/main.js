// Main WebGPU Application Bootstrap, Multi-Pass Renderer, HUD & Menu Controller.

import {
  CHUNK_WORLD_SIZE,
  MAX_FAR_INSTANCES_PER_TILE,
  MAX_INSTANCES_PER_SLOT,
  MAX_VISIBLE_PER_MESH,
  QUALITY_PRESETS,
  SEA_LEVEL,
  VIEW_DISTANCES,
} from './config.js';
import {
  buildShareUrl,
  parseSeedInput,
  randomSeed,
  readCoordsFromUrl,
  readSeedFromUrl,
  syncLocationToUrl,
} from './seed.js';
import {
  CELESTIAL_BUFFER_BYTES,
  createCelestialSystem,
  evaluateCelestial,
  packCelestialBuffer,
} from './celestial.js';
import {
  REGISTERED_BIOMES,
  computeMaxBiomeRuleCount,
  packBiomesForGpu,
  evalBiomeBlend,
  blendAtmosphere,
} from './biomes/index.js';
import { ECOLOGY_MODES, ecologyResolver } from './ecology/index.js';
import {
  REGISTERED_EFFECTS,
  DISTANT_EFFECTS_BUFFER_BYTES,
  packEffectsForGpu,
  evalEffectBlend,
  evaluateActiveEffects,
  gatherDistantEffects,
  packDistantEffectsBuffer,
} from './effects/index.js';
import { MeshRegistry } from './world/mesh-handle.js';
import { registerAllProps } from './props/index.js';
import { registerAllEntities, StatefulEntityPool } from './entities/index.js';
import { registerAllStructures, gatherNearbyStructures, resetStructureCache } from './structures/index.js';
import { ChunkPool } from './world/chunk-pool.js';
import { FarScatterPool } from './world/far-scatter.js';
import { FarTerrainClipmap } from './world/far-clipmap.js';
import { evalCaveEnclosure, evalMacroHeight } from './world/density.js';
import { FlightController } from './flight.js';
import { ProceduralAudio } from './audio.js';
import {
  mat4PerspectiveZO,
  mat4LookAt,
  mat4Mul,
  mat4Invert,
  extractFrustumPlanesZO,
  buildSnappedShadowMatrix,
} from './math.js';

import { TERRAIN_WGSL } from './shaders/terrain.wgsl.js';
import { SHADOW_WGSL } from './shaders/shadow.wgsl.js';
import { INSTANCES_WGSL } from './shaders/instances.wgsl.js';
import { CULL_INSTANCES_WGSL } from './shaders/cull-instances.wgsl.js';
import { SKY_AND_POST_WGSL, POST_WGSL } from './shaders/sky-and-post.wgsl.js';
import { WATER_WGSL } from './shaders/water.wgsl.js';

const UNIFORM_ALIGN = 256;
const MAX_DYNAMIC_INSTANCES = 1024;
const MAX_TELEPORT_COORD = 10_000_000;

function readEcologyModeFromUrl() {
  try {
    const raw = new URLSearchParams(window.location.search).get('ecology');
    if (raw === ECOLOGY_MODES.SEED || raw === ECOLOGY_MODES.REGION) return raw;
  } catch { /* ignore */ }
  return ECOLOGY_MODES.REGION;
}

class AlienWorldApp {
  constructor() {
    this.canvas = document.getElementById('gpu-canvas');
    this.overlay = document.getElementById('menu-overlay');
    this.hud = document.getElementById('hud');
    this.errorBox = document.getElementById('webgpu-error');

    this.qualityKey = this._detectDefaultQuality();
    this.viewDistanceKey = 'far';
    this.hudVisible = true;
    const urlSeed = readSeedFromUrl();
    const urlCoords = readCoordsFromUrl(MAX_TELEPORT_COORD);
    this._hasUrlLocation = urlSeed !== null || urlCoords !== null;
    this.worldSeed = urlSeed ?? randomSeed();
    this.ecologyMode = readEcologyModeFromUrl();
    ecologyResolver.setSeed(this.worldSeed);
    ecologyResolver.setMode(this.ecologyMode);
    this._initialSpawn = urlCoords ?? { x: 0, z: 0, y: null };
    this.celestialSystem = createCelestialSystem(this.worldSeed);
    this.celestialTime = 0.0;
    this.timeScale = 1.0;
    this._lastCelestial = null;
    this._lastEffectBlend = null;

    this.time = 0;
    this.lastFrameTs = 0;
    this.fpsSmooth = 60;
    this.frameMsSmooth = 16.6;
    this.caveEnclosureSmooth = 0.0;
    this._hudTimer = 0;
    this._structTimer = 0;
    this._cachedStructures = [];
    this._lightningBolts = [];
    this._stormGusts = [];
    this._majorBoltTimer = 0.8;
    this._staticArcTimer = 0.25;
    this._prevEffectFlash = 0.0;
    this._activeStrikePos = [0, -9999, 0];
    this._activeStrikeFlash = 0.0;
    this._warmupFrames = 32; // Fast initial burst so opening view populates immediately

    this.audio = new ProceduralAudio();
    this.flight = new FlightController(
      this.canvas,
      () => this._showMenu(true),
      () => this._toggleHud(),
      () => this._updateAutoFlyHud(),
      (state) => this._updateSteerReticle(state)
    );
  }

  _detectDefaultQuality() {
    return 'high';
  }

  async init() {
    if (!navigator.gpu) {
      this._showWebGpuError('WebGPU is not supported in this browser. Please open in a modern Chrome, Edge, Safari, or Firefox build with WebGPU enabled.');
      return;
    }

    let adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) adapter = await navigator.gpu.requestAdapter();
    if (!adapter) adapter = await navigator.gpu.requestAdapter({ forceFallbackAdapter: true });
    if (!adapter) {
      this._showWebGpuError('Unable to acquire a WebGPU graphics adapter on this device.');
      return;
    }

    // Request device with safe default limits
    this.device = await adapter.requestDevice();
    this.device.addEventListener('uncapturederror', (e) => {
      console.error('WebGPU uncaptured error:', e.error?.message || e.error);
    });
    this._deviceLost = false;
    this.device.lost.then((info) => {
      this._deviceLost = true;
      const reason = String(info.message || 'unknown error').replace(/\.+$/, '');
      console.error('WebGPU device lost:', reason);
      this._showWebGpuError(`WebGPU device lost: ${reason}. Reload to recover.`);
    });

    this.context = this.canvas.getContext('webgpu');
    this.swapFormat = navigator.gpu.getPreferredCanvasFormat();

    // 1. Register all isolated MeshHandles (props, entities, structures)
    this.meshRegistry = new MeshRegistry();
    registerAllProps(this.meshRegistry);
    registerAllEntities(this.meshRegistry);
    registerAllStructures(this.meshRegistry);
    this.meshRegistry.uploadAll(this.device);
    this.meshCount = this.meshRegistry.list.length;

    // 2. Pack modular biome + regional effect registries & unified variable-length GPU rule table
    // Allocate ruleGpuBuffer once for the superset of both 'region' and 'seed' ecology modes
    // so live mode/seed toggles only require lightweight queue.writeBuffer calls.
    const packed = packBiomesForGpu(this.meshRegistry, this.worldSeed, this.ecologyMode);
    const packedEffects = packEffectsForGpu(this.meshRegistry, packed.ruleCount);
    const maxBiomeRules = computeMaxBiomeRuleCount(this.meshRegistry);
    const maxCombinedRuleBytes = Math.max(64, (maxBiomeRules + packedEffects.ruleCount + 4) * 64);

    this.biomeCount = packed.biomeCount;
    this.effectCount = packedEffects.effectCount;
    this.ruleCount = packed.ruleCount + packedEffects.ruleCount;

    this.biomeGpuBuffer = this.device.createBuffer({
      label: 'biome-data-buffer',
      size: Math.max(192, packed.biomeData.byteLength),
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.effectGpuBuffer = this.device.createBuffer({
      label: 'effect-data-buffer',
      size: Math.max(96, packedEffects.effectData.byteLength),
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.ruleGpuBuffer = this.device.createBuffer({
      label: 'scatter-rule-buffer',
      size: Math.max(maxCombinedRuleBytes, packed.ruleData.byteLength + packedEffects.ruleData.byteLength),
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this._syncEcologyGpuBuffers();

    // 3. Shared uniforms, instance culling buffers, and static samplers
    this._createCoreBuffers();
    this._createPipelines();

    // 3b. Forward-shifted, GPU-cached far-terrain & distant ocean clipmap (4 nested LOD rings up to ~7.5 km)
    this.farClipmap = new FarTerrainClipmap(
      this.device,
      this.biomeGpuBuffer,
      this.globalUniformBuffer,
      this.celestialUniformBuffer
    );

    // 4. Create quality-dependent resources (ChunkPool, ShadowMap, Stateful Entities)
    this.statefulPool = new StatefulEntityPool(this.meshRegistry, QUALITY_PRESETS[this.qualityKey].statefulCreatures);
    this._applyQualityResources();

    // 5. Configure canvas & offscreen HDR/Bloom targets
    this._resize();
    window.addEventListener('resize', () => this._resize());

    // 6. Bind UI overlay, mobile touch controls & screen wake lock
    this._bindWakeLock();
    this._bindMenuUi();
    this._bindTouchControls();

    // 7. Spawn player safely above world origin (or URL-supplied coordinates)
    this.flight.spawnAt(
      this._initialSpawn.x,
      this._initialSpawn.z,
      this.worldSeed,
      this._initialSpawn.y
    );
    this._syncCoordsUi();

    this.lastFrameTs = performance.now();
    requestAnimationFrame((ts) => this._frame(ts));
  }

  _showWebGpuError(msg) {
    this._setWakeLockWanted?.(false);
    this.overlay.classList.add('hidden');
    this.hud.classList.add('hidden');
    document.getElementById('mobile-actions')?.classList.add('hidden');
    this.errorBox.textContent = msg;
    this.errorBox.classList.remove('hidden');
  }

  _createCoreBuffers() {
    const dev = this.device;

    // GlobalUniforms: 464 bytes (29 x vec4)
    this.globalUniformBuffer = dev.createBuffer({
      label: 'global-uniforms',
      size: 464,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this._globalCpu = new ArrayBuffer(464);
    this._globalF32 = new Float32Array(this._globalCpu);
    this._globalI32 = new Int32Array(this._globalCpu);
    this._globalU32 = new Uint32Array(this._globalCpu);

    // CelestialUniforms: auto-sized from MAX_SUNS / MAX_MOONS
    this.celestialUniformBuffer = dev.createBuffer({
      label: 'celestial-uniforms',
      size: CELESTIAL_BUFFER_BYTES,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this._celestialCpu = new ArrayBuffer(CELESTIAL_BUFFER_BYTES);
    this._celestialF32 = new Float32Array(this._celestialCpu);
    this._celestialU32 = new Uint32Array(this._celestialCpu);

    // DistantEffectsUniforms: 400 bytes (8 sky-reaching distant storm/anomaly indicators)
    this.distantEffectsUniformBuffer = dev.createBuffer({
      label: 'distant-effects-uniforms',
      size: DISTANT_EFFECTS_BUFFER_BYTES,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this._distantEffectsCpu = new ArrayBuffer(DISTANT_EFFECTS_BUFFER_BYTES);
    this._distantEffectsF32 = new Float32Array(this._distantEffectsCpu);

    // Instance culling uniforms (128 bytes: 4 u32 + 4 f32 + 6*vec4)
    this.cullUniformBuffer = dev.createBuffer({
      label: 'cull-uniforms',
      size: 128,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this._cullCpu = new ArrayBuffer(128);
    this._cullU32 = new Uint32Array(this._cullCpu);
    this._cullF32 = new Float32Array(this._cullCpu);

    // Far-scatter tile culling uniforms (128 bytes; shares cullBGL with zero extra bindings)
    this.farCullUniformBuffer = dev.createBuffer({
      label: 'far-cull-uniforms',
      size: 128,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this._farCullCpu = new ArrayBuffer(128);
    this._farCullU32 = new Uint32Array(this._farCullCpu);
    this._farCullF32 = new Float32Array(this._farCullCpu);

    // Active chunks metadata buffer for GPU instance culler (max 512 chunks * 32 bytes)
    this.activeChunksMetaBuffer = dev.createBuffer({
      label: 'active-chunks-meta',
      size: 512 * 32,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this._activeMetaCpu = new ArrayBuffer(512 * 32);
    this._activeMetaF32 = new Float32Array(this._activeMetaCpu);
    this._activeMetaU32 = new Uint32Array(this._activeMetaCpu);

    // Dynamic CPU instances buffer (stateful creatures + nearby structures)
    this.dynamicInstancesBuffer = dev.createBuffer({
      label: 'dynamic-instances',
      size: MAX_DYNAMIC_INSTANCES * 48,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this._dynInstCpu = new ArrayBuffer(MAX_DYNAMIC_INSTANCES * 48);
    this._dynInstF32 = new Float32Array(this._dynInstCpu);
    this._dynInstU32 = new Uint32Array(this._dynInstCpu);

    // Compacted visible instances buffer (meshCount * MAX_VISIBLE_PER_MESH * 48 bytes)
    this.visibleInstancesBuffer = dev.createBuffer({
      label: 'visible-instances',
      size: this.meshCount * MAX_VISIBLE_PER_MESH * 48,
      usage: GPUBufferUsage.STORAGE,
    });

    // Per-mesh indirect draw args (meshCount * 20 bytes)
    this.meshIndirectBuffer = dev.createBuffer({
      label: 'mesh-indirect-args',
      size: this.meshCount * 20,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_DST,
    });
    this._meshIndirectReset = new Int32Array(this.meshCount * 5);
    for (let m = 0; m < this.meshCount; m++) {
      this._meshIndirectReset[m * 5 + 0] = this.meshRegistry.list[m].indexCount;
      this._meshIndirectReset[m * 5 + 1] = 0; // instanceCount reset every frame
      this._meshIndirectReset[m * 5 + 2] = 0;
      this._meshIndirectReset[m * 5 + 3] = 0;
      this._meshIndirectReset[m * 5 + 4] = 0;
    }

    // Per-mesh baseInstanceOffset dynamic uniform buffer (meshCount * 256 bytes)
    this.meshDrawUniformBuffer = dev.createBuffer({
      label: 'mesh-draw-uniforms',
      size: this.meshCount * UNIFORM_ALIGN,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const mdu = new Uint32Array((this.meshCount * UNIFORM_ALIGN) / 4);
    for (let m = 0; m < this.meshCount; m++) {
      mdu[(m * UNIFORM_ALIGN) / 4] = m * MAX_VISIBLE_PER_MESH;
    }
    dev.queue.writeBuffer(this.meshDrawUniformBuffer, 0, mdu);

    // Post-processing uniform ring (4 passes * 256 bytes: bright, blurH, blurV, composite)
    this.postUniformBuffer = dev.createBuffer({
      label: 'post-uniforms',
      size: 4 * UNIFORM_ALIGN,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this._postCpu = new Float32Array((4 * UNIFORM_ALIGN) / 4);

    // Samplers & 1x1 dummy texture (avoids read-write hazards on unused bindings)
    this.linearSampler = dev.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
    });
    this.shadowSampler = dev.createSampler({
      compare: 'less',
      magFilter: 'linear',
      minFilter: 'linear',
    });
    this.dummyTex = dev.createTexture({
      label: 'dummy-1x1',
      size: [1, 1],
      format: 'rgba16float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    this.dummyView = this.dummyTex.createView();

    // Concentric radially-graded ocean surface mesh (dense swells near camera, smooth out to horizon)
    const angSegs = 72;
    const radRings = 48;
    const waterVerts = new Float32Array((1 + radRings * angSegs) * 2);
    waterVerts[0] = 0.0;
    waterVerts[1] = 0.0;
    let vOff = 2;
    for (let r = 1; r <= radRings; r++) {
      const t = r / radRings;
      const rad = Math.pow(t, 2.15);
      for (let a = 0; a < angSegs; a++) {
        const ang = (a / angSegs) * Math.PI * 2;
        waterVerts[vOff++] = Math.cos(ang) * rad;
        waterVerts[vOff++] = Math.sin(ang) * rad;
      }
    }
    const waterIdx = [];
    // Inner fan connecting center vertex 0 to first ring
    for (let a = 0; a < angSegs; a++) {
      const next = (a + 1) % angSegs;
      waterIdx.push(0, 1 + next, 1 + a);
    }
    // Concentric rings
    for (let r = 0; r < radRings - 1; r++) {
      const row0 = 1 + r * angSegs;
      const row1 = 1 + (r + 1) * angSegs;
      for (let a = 0; a < angSegs; a++) {
        const next = (a + 1) % angSegs;
        waterIdx.push(row0 + a, row0 + next, row1 + next);
        waterIdx.push(row0 + a, row1 + next, row1 + a);
      }
    }
    const waterIdxArr = new Uint32Array(waterIdx);
    this.waterIndexCount = waterIdxArr.length;
    this.waterVB = dev.createBuffer({
      label: 'ocean-water-vb',
      size: waterVerts.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    dev.queue.writeBuffer(this.waterVB, 0, waterVerts);
    this.waterIB = dev.createBuffer({
      label: 'ocean-water-ib',
      size: waterIdxArr.byteLength,
      usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
    });
    dev.queue.writeBuffer(this.waterIB, 0, waterIdxArr);
  }

  _createPipelines() {
    const dev = this.device;

    // 1. Shared Chunk Draw BindGroupLayout (@group(1) for terrain + shadow)
    this.chunkDrawBGL = dev.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform', hasDynamicOffset: true } },
      ],
    });

    // 2. Shadow Pass Pipeline
    const shadowMod = dev.createShaderModule({ label: 'shadow-mod', code: SHADOW_WGSL });
    const shadowGlobalBGL = dev.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } }],
    });
    this.shadowGlobalBG = dev.createBindGroup({
      layout: shadowGlobalBGL,
      entries: [{ binding: 0, resource: { buffer: this.globalUniformBuffer } }],
    });
    this.shadowPipeline = dev.createRenderPipeline({
      label: 'shadow-pipeline',
      layout: dev.createPipelineLayout({ bindGroupLayouts: [shadowGlobalBGL, this.chunkDrawBGL] }),
      vertex: {
        module: shadowMod,
        entryPoint: 'vs_main',
        buffers: [{
          arrayStride: 32,
          attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x4' }],
        }],
      },
      primitive: { topology: 'triangle-list', cullMode: 'back' },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
    });

    // 3. Terrain Render Pipelines (HDR rgba16float):
    //    - terrainOpaquePipeline: NO discard => full hardware Early-Z
    //    - terrainFadePipeline: Bayer dither dissolve only for actively spawning / horizon-edge chunks
    const terrainMod = dev.createShaderModule({ label: 'terrain-mod', code: TERRAIN_WGSL });
    this.terrainGlobalBGL = dev.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'comparison' } },
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 5, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
      ],
    });
    const terrainPL = dev.createPipelineLayout({ bindGroupLayouts: [this.terrainGlobalBGL, this.chunkDrawBGL] });
    const terrainVertex = {
      module: terrainMod,
      entryPoint: 'vs_main',
      buffers: [{
        arrayStride: 32,
        attributes: [
          { shaderLocation: 0, offset: 0, format: 'float32x4' },
          { shaderLocation: 1, offset: 16, format: 'uint32x4' },
        ],
      }],
    };
    this.terrainOpaquePipeline = dev.createRenderPipeline({
      label: 'terrain-opaque-pipeline',
      layout: terrainPL,
      vertex: terrainVertex,
      fragment: {
        module: terrainMod,
        entryPoint: 'fs_main_opaque',
        targets: [{ format: 'rgba16float' }],
      },
      primitive: { topology: 'triangle-list', cullMode: 'back' },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
    });
    this.terrainFadePipeline = dev.createRenderPipeline({
      label: 'terrain-fade-pipeline',
      layout: terrainPL,
      vertex: terrainVertex,
      fragment: {
        module: terrainMod,
        entryPoint: 'fs_main_fade',
        targets: [{ format: 'rgba16float' }],
      },
      primitive: { topology: 'triangle-list', cullMode: 'back' },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
    });

    // 4. GPU Instance Culling Compute Pipelines
    const cullMod = dev.createShaderModule({ label: 'cull-mod', code: CULL_INSTANCES_WGSL });
    this.cullBGL = dev.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 6, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 7, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
      ],
    });
    const cullPL = dev.createPipelineLayout({ bindGroupLayouts: [this.cullBGL] });
    this.cullChunksPipeline = dev.createComputePipeline({
      label: 'cull-chunks-pipeline',
      layout: cullPL,
      compute: { module: cullMod, entryPoint: 'cullChunkInstances' },
    });
    this.cullFarTilesPipeline = dev.createComputePipeline({
      label: 'cull-far-tiles-pipeline',
      layout: cullPL,
      compute: { module: cullMod, entryPoint: 'cullFarTileInstances' },
    });
    this.appendDynamicPipeline = dev.createComputePipeline({
      label: 'append-dynamic-pipeline',
      layout: cullPL,
      compute: { module: cullMod, entryPoint: 'appendDynamic' },
    });

    // 6. Unified Instanced Render & Shadow-Caster Pipelines
    const instMod = dev.createShaderModule({ label: 'instances-mod', code: INSTANCES_WGSL });
    const instVertexLayout = [{
      arrayStride: 32,
      attributes: [
        { shaderLocation: 0, offset: 0,  format: 'float32x3' },
        { shaderLocation: 1, offset: 12, format: 'float32x3' },
        { shaderLocation: 2, offset: 24, format: 'float32x2' },
      ],
    }];
    this.instGlobalBGL = dev.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'comparison' } },
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      ],
    });
    const instShadowGlobalBGL = dev.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
      ],
    });
    const instMeshBGL = dev.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform', hasDynamicOffset: true } },
      ],
    });
    this.instShadowGlobalBG = dev.createBindGroup({
      layout: instShadowGlobalBGL,
      entries: [
        { binding: 0, resource: { buffer: this.globalUniformBuffer } },
        { binding: 1, resource: { buffer: this.visibleInstancesBuffer } },
      ],
    });
    this.instMeshBG = dev.createBindGroup({
      layout: instMeshBGL,
      entries: [{ binding: 0, resource: { buffer: this.meshDrawUniformBuffer, size: 16 } }],
    });
    const instShadowPL = dev.createPipelineLayout({ bindGroupLayouts: [instShadowGlobalBGL, instMeshBGL] });
    this.instShadowPipeline = dev.createRenderPipeline({
      label: 'instances-shadow-pipeline',
      layout: instShadowPL,
      vertex: {
        module: instMod,
        entryPoint: 'vs_shadow',
        buffers: instVertexLayout,
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
    });
    this.instShadowCullPipeline = dev.createRenderPipeline({
      label: 'instances-shadow-cull-pipeline',
      layout: instShadowPL,
      vertex: {
        module: instMod,
        entryPoint: 'vs_shadow',
        buffers: instVertexLayout,
      },
      primitive: { topology: 'triangle-list', cullMode: 'back' },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
    });
    const instMainPL = dev.createPipelineLayout({ bindGroupLayouts: [this.instGlobalBGL, instMeshBGL] });
    this.instancesPipeline = dev.createRenderPipeline({
      label: 'instances-pipeline',
      layout: instMainPL,
      vertex: {
        module: instMod,
        entryPoint: 'vs_main',
        buffers: instVertexLayout,
      },
      fragment: {
        module: instMod,
        entryPoint: 'fs_main',
        targets: [{ format: 'rgba16float' }],
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
    });
    this.instancesCullPipeline = dev.createRenderPipeline({
      label: 'instances-cull-pipeline',
      layout: instMainPL,
      vertex: {
        module: instMod,
        entryPoint: 'vs_main',
        buffers: instVertexLayout,
      },
      fragment: {
        module: instMod,
        entryPoint: 'fs_main',
        targets: [{ format: 'rgba16float' }],
      },
      primitive: { topology: 'triangle-list', cullMode: 'back' },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
    });

    // 7. Alien Sky Dome Pipeline
    const skyMod = dev.createShaderModule({ label: 'sky-mod', code: SKY_AND_POST_WGSL });
    const skyBGL = dev.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      ],
    });
    this.skyBG = dev.createBindGroup({
      layout: skyBGL,
      entries: [
        { binding: 0, resource: { buffer: this.globalUniformBuffer } },
        { binding: 1, resource: { buffer: this.celestialUniformBuffer } },
      ],
    });
    this.skyPipeline = dev.createRenderPipeline({
      label: 'sky-pipeline',
      layout: dev.createPipelineLayout({ bindGroupLayouts: [skyBGL] }),
      vertex: { module: skyMod, entryPoint: 'vs_fullscreen' },
      fragment: { module: skyMod, entryPoint: 'fs_sky', targets: [{ format: 'rgba16float' }] },
      primitive: { topology: 'triangle-list' },
      depthStencil: { format: 'depth32float', depthWriteEnabled: false, depthCompare: 'less-equal' },
    });

    // 7b. Bioluminescent Ocean Water Surface Pipeline (reads scene color copy + depth for refraction & foam)
    const waterMod = dev.createShaderModule({ label: 'water-mod', code: WATER_WGSL });
    this.waterBGL = dev.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'comparison' } },
        { binding: 5, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 6, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },
        { binding: 7, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
      ],
    });
    this.waterPipeline = dev.createRenderPipeline({
      label: 'water-pipeline',
      layout: dev.createPipelineLayout({ bindGroupLayouts: [this.waterBGL] }),
      vertex: {
        module: waterMod,
        entryPoint: 'vs_water',
        buffers: [{
          arrayStride: 8,
          attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x2' }],
        }],
      },
      fragment: {
        module: waterMod,
        entryPoint: 'fs_water',
        targets: [{ format: 'rgba16float' }],
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      // Read-only hardware depth test gives free Early-Z culling behind mountains/sea-stacks while still sampling sceneDepthTex!
      depthStencil: { format: 'depth32float', depthWriteEnabled: false, depthCompare: 'less' },
    });

    // 8. HDR Post-Processing Pipelines (Quarter-Res Bright/Blur/Shafts, Half-Res Distant Volumetrics, Full-Res Composite)
    const postMod = dev.createShaderModule({ label: 'post-mod', code: POST_WGSL });
    this.postBGL = dev.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform', hasDynamicOffset: true } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },
        { binding: 5, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
        { binding: 6, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 7, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      ],
    });
    const postPL = dev.createPipelineLayout({ bindGroupLayouts: [this.postBGL] });
    this.brightPipeline = dev.createRenderPipeline({
      label: 'post-bright',
      layout: postPL,
      vertex: { module: postMod, entryPoint: 'vs_post' },
      fragment: { module: postMod, entryPoint: 'fs_bright', targets: [{ format: 'rgba16float' }] },
      primitive: { topology: 'triangle-list' },
    });
    this.blurPipeline = dev.createRenderPipeline({
      label: 'post-blur',
      layout: postPL,
      vertex: { module: postMod, entryPoint: 'vs_post' },
      fragment: { module: postMod, entryPoint: 'fs_blur', targets: [{ format: 'rgba16float' }] },
      primitive: { topology: 'triangle-list' },
    });
    this.blurAndShaftsPipeline = dev.createRenderPipeline({
      label: 'post-blur-shafts',
      layout: postPL,
      vertex: { module: postMod, entryPoint: 'vs_post' },
      fragment: { module: postMod, entryPoint: 'fs_blur_and_shafts', targets: [{ format: 'rgba16float' }] },
      primitive: { topology: 'triangle-list' },
    });
    this.distantVolPipeline = dev.createRenderPipeline({
      label: 'post-distant-vol',
      layout: postPL,
      vertex: { module: postMod, entryPoint: 'vs_post' },
      fragment: { module: postMod, entryPoint: 'fs_distant_vol', targets: [{ format: 'rgba16float' }] },
      primitive: { topology: 'triangle-list' },
    });
    this.compositePipeline = dev.createRenderPipeline({
      label: 'post-composite',
      layout: postPL,
      vertex: { module: postMod, entryPoint: 'vs_post' },
      fragment: { module: postMod, entryPoint: 'fs_composite', targets: [{ format: this.swapFormat }] },
      primitive: { topology: 'triangle-list' },
    });
  }

  _syncEcologyGpuBuffers() {
    ecologyResolver.setSeed(this.worldSeed);
    ecologyResolver.setMode(this.ecologyMode);
    const packed = packBiomesForGpu(this.meshRegistry, this.worldSeed, this.ecologyMode);
    const packedEffects = packEffectsForGpu(this.meshRegistry, packed.ruleCount);
    this.biomeCount = packed.biomeCount;
    this.effectCount = packedEffects.effectCount;
    this.ruleCount = packed.ruleCount + packedEffects.ruleCount;

    this.device.queue.writeBuffer(this.biomeGpuBuffer, 0, packed.biomeData);
    this.device.queue.writeBuffer(this.effectGpuBuffer, 0, packedEffects.effectData);

    const biomeRuleBytes = packed.ruleCount * 64;
    const combinedRules = new Uint8Array(Math.max(64, biomeRuleBytes + packedEffects.ruleData.byteLength));
    if (biomeRuleBytes > 0) {
      combinedRules.set(packed.ruleData.subarray(0, biomeRuleBytes), 0);
    }
    if (packedEffects.ruleData.byteLength > 0) {
      combinedRules.set(packedEffects.ruleData, biomeRuleBytes);
    }
    this.device.queue.writeBuffer(this.ruleGpuBuffer, 0, combinedRules);

    if (this.chunkPool) {
      this.chunkPool.ruleCount = this.ruleCount;
      this.chunkPool.ecologyMode = this.ecologyMode;
    }
    if (this.farScatterPool) {
      this.farScatterPool.ruleCount = this.ruleCount;
      this.farScatterPool.ecologyMode = this.ecologyMode;
    }
  }

  _applyQualityResources() {
    const preset = QUALITY_PRESETS[this.qualityKey];
    const viewPreset = VIEW_DISTANCES[this.viewDistanceKey];
    if (this.chunkPool) this.chunkPool.destroy();
    if (this.farScatterPool) this.farScatterPool.destroy();
    if (this.shadowTex) this.shadowTex.destroy();

    this.chunkPool = new ChunkPool(
      this.device,
      preset,
      viewPreset,
      this.biomeGpuBuffer,
      this.ruleGpuBuffer,
      this.biomeCount,
      this.ruleCount,
      this.effectGpuBuffer,
      this.effectCount,
      this.ecologyMode
    );

    this.farScatterPool = new FarScatterPool(
      this.device,
      preset,
      viewPreset,
      this.biomeGpuBuffer,
      this.ruleGpuBuffer,
      this.biomeCount,
      this.ruleCount,
      this.effectGpuBuffer,
      this.effectCount,
      this.ecologyMode
    );

    this.shadowSize = preset.shadowMapSize;
    this.shadowTex = this.device.createTexture({
      label: 'shadow-map',
      size: [this.shadowSize, this.shadowSize],
      format: 'depth32float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.shadowView = this.shadowTex.createView();

    // Bind groups referencing ChunkPool, FarScatterPool & ShadowMap
    this.chunkDrawBG = this.device.createBindGroup({
      layout: this.chunkDrawBGL,
      entries: [{ binding: 0, resource: { buffer: this.chunkPool.chunkDrawUniformBuffer, size: 32 } }],
    });
    this.terrainGlobalBG = this.device.createBindGroup({
      layout: this.terrainGlobalBGL,
      entries: [
        { binding: 0, resource: { buffer: this.globalUniformBuffer } },
        { binding: 1, resource: { buffer: this.biomeGpuBuffer } },
        { binding: 2, resource: this.shadowView },
        { binding: 3, resource: this.shadowSampler },
        { binding: 4, resource: { buffer: this.celestialUniformBuffer } },
        { binding: 5, resource: { buffer: this.effectGpuBuffer } },
      ],
    });
    this.instGlobalBG = this.device.createBindGroup({
      layout: this.instGlobalBGL,
      entries: [
        { binding: 0, resource: { buffer: this.globalUniformBuffer } },
        { binding: 1, resource: { buffer: this.visibleInstancesBuffer } },
        { binding: 2, resource: this.shadowView },
        { binding: 3, resource: this.shadowSampler },
        { binding: 4, resource: { buffer: this.celestialUniformBuffer } },
      ],
    });
    this.cullBG = this.device.createBindGroup({
      layout: this.cullBGL,
      entries: [
        { binding: 0, resource: { buffer: this.globalUniformBuffer } },
        { binding: 1, resource: { buffer: this.cullUniformBuffer } },
        { binding: 2, resource: { buffer: this.activeChunksMetaBuffer } },
        { binding: 3, resource: { buffer: this.chunkPool.slotInstancesBuffer } },
        { binding: 4, resource: { buffer: this.dynamicInstancesBuffer } },
        { binding: 5, resource: { buffer: this.visibleInstancesBuffer } },
        { binding: 6, resource: { buffer: this.meshIndirectBuffer } },
        { binding: 7, resource: { buffer: this.chunkPool.slotCountersBuffer } },
      ],
    });
    this.farCullBG = this.device.createBindGroup({
      layout: this.cullBGL,
      entries: [
        { binding: 0, resource: { buffer: this.globalUniformBuffer } },
        { binding: 1, resource: { buffer: this.farCullUniformBuffer } },
        { binding: 2, resource: { buffer: this.farScatterPool.activeTilesMetaBuffer } },
        { binding: 3, resource: { buffer: this.farScatterPool.tileInstancesBuffer } },
        { binding: 4, resource: { buffer: this.dynamicInstancesBuffer } },
        { binding: 5, resource: { buffer: this.visibleInstancesBuffer } },
        { binding: 6, resource: { buffer: this.meshIndirectBuffer } },
        { binding: 7, resource: { buffer: this.farScatterPool.tileCountersBuffer } },
      ],
    });

    this.statefulPool.resize(preset.statefulCreatures);
    this._rebuildWaterBindGroup();
    this._warmupFrames = 32;
  }

  _rebuildWaterBindGroup() {
    if (!this.waterBGL || !this.shadowView || !this.sceneCopyView || !this.depthView) return;
    this.waterBG = this.device.createBindGroup({
      layout: this.waterBGL,
      entries: [
        { binding: 0, resource: { buffer: this.globalUniformBuffer } },
        { binding: 1, resource: { buffer: this.biomeGpuBuffer } },
        { binding: 2, resource: { buffer: this.celestialUniformBuffer } },
        { binding: 3, resource: this.shadowView },
        { binding: 4, resource: this.shadowSampler },
        { binding: 5, resource: this.sceneCopyView },
        { binding: 6, resource: this.depthView },
        { binding: 7, resource: this.linearSampler },
      ],
    });
  }

  _resize() {
    const preset = QUALITY_PRESETS[this.qualityKey];
    const maxDpr = this.qualityKey === 'high' ? 1.5 : (this.qualityKey === 'medium' ? 1.25 : 1.0);
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr) * preset.renderScale;
    const w = Math.max(320, Math.floor(window.innerWidth * dpr));
    const h = Math.max(200, Math.floor(window.innerHeight * dpr));
    if (this.width === w && this.height === h) return;

    this.width = w;
    this.height = h;
    this.canvas.width = w;
    this.canvas.height = h;

    this.context.configure({
      device: this.device,
      format: this.swapFormat,
      alphaMode: 'opaque',
    });

    if (this.hdrTex) this.hdrTex.destroy();
    if (this.sceneCopyTex) this.sceneCopyTex.destroy();
    if (this.depthTex) this.depthTex.destroy();
    if (this.bloomATex) this.bloomATex.destroy();
    if (this.bloomBTex) this.bloomBTex.destroy();
    if (this.distVolTex) this.distVolTex.destroy();

    this.hdrTex = this.device.createTexture({
      label: 'hdr-color',
      size: [w, h],
      format: 'rgba16float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
    });
    this.hdrView = this.hdrTex.createView();

    this.sceneCopyTex = this.device.createTexture({
      label: 'hdr-scene-copy',
      size: [w, h],
      format: 'rgba16float',
      usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.sceneCopyView = this.sceneCopyTex.createView();

    this.depthTex = this.device.createTexture({
      label: 'main-depth',
      size: [w, h],
      format: 'depth32float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.depthView = this.depthTex.createView();

    // Quarter-res bloom & sun shafts (4x fewer pixels vs half-res, wider softer glow via 5-tap bilinear Gaussian)
    this.bloomW = Math.max(96, Math.floor(w / 4));
    this.bloomH = Math.max(60, Math.floor(h / 4));
    this.bloomATex = this.device.createTexture({
      label: 'bloom-a',
      size: [this.bloomW, this.bloomH],
      format: 'rgba16float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.bloomAView = this.bloomATex.createView();

    this.bloomBTex = this.device.createTexture({
      label: 'bloom-b',
      size: [this.bloomW, this.bloomH],
      format: 'rgba16float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.bloomBView = this.bloomBTex.createView();

    // Half-res distant volumetric phenomena target (4x fewer raymarching pixels with conservative 2x2 depth)
    this.volW = Math.max(160, Math.floor(w / 2));
    this.volH = Math.max(100, Math.floor(h / 2));
    this.distVolTex = this.device.createTexture({
      label: 'distant-vol-half',
      size: [this.volW, this.volH],
      format: 'rgba16float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.distVolView = this.distVolTex.createView();

    // Post-processing bind groups (explicitly non-overlapping src/dst textures)
    this.postBrightBG = this.device.createBindGroup({
      layout: this.postBGL,
      entries: [
        { binding: 0, resource: { buffer: this.globalUniformBuffer } },
        { binding: 1, resource: { buffer: this.postUniformBuffer, size: 32 } },
        { binding: 2, resource: this.hdrView },
        { binding: 3, resource: this.dummyView },
        { binding: 4, resource: this.depthView },
        { binding: 5, resource: this.linearSampler },
        { binding: 6, resource: { buffer: this.distantEffectsUniformBuffer } },
        { binding: 7, resource: this.dummyView },
      ],
    });
    this.postBlurHBG = this.device.createBindGroup({
      layout: this.postBGL,
      entries: [
        { binding: 0, resource: { buffer: this.globalUniformBuffer } },
        { binding: 1, resource: { buffer: this.postUniformBuffer, size: 32 } },
        { binding: 2, resource: this.bloomAView },
        { binding: 3, resource: this.dummyView },
        { binding: 4, resource: this.depthView },
        { binding: 5, resource: this.linearSampler },
        { binding: 6, resource: { buffer: this.distantEffectsUniformBuffer } },
        { binding: 7, resource: this.dummyView },
      ],
    });
    this.postBlurVBG = this.device.createBindGroup({
      layout: this.postBGL,
      entries: [
        { binding: 0, resource: { buffer: this.globalUniformBuffer } },
        { binding: 1, resource: { buffer: this.postUniformBuffer, size: 32 } },
        { binding: 2, resource: this.bloomBView },
        { binding: 3, resource: this.dummyView },
        { binding: 4, resource: this.depthView },
        { binding: 5, resource: this.linearSampler },
        { binding: 6, resource: { buffer: this.distantEffectsUniformBuffer } },
        { binding: 7, resource: this.dummyView },
      ],
    });
    this.postDistVolBG = this.device.createBindGroup({
      layout: this.postBGL,
      entries: [
        { binding: 0, resource: { buffer: this.globalUniformBuffer } },
        { binding: 1, resource: { buffer: this.postUniformBuffer, size: 32 } },
        { binding: 2, resource: this.dummyView },
        { binding: 3, resource: this.dummyView },
        { binding: 4, resource: this.depthView },
        { binding: 5, resource: this.linearSampler },
        { binding: 6, resource: { buffer: this.distantEffectsUniformBuffer } },
        { binding: 7, resource: this.dummyView },
      ],
    });
    this.postCompositeBG = this.device.createBindGroup({
      layout: this.postBGL,
      entries: [
        { binding: 0, resource: { buffer: this.globalUniformBuffer } },
        { binding: 1, resource: { buffer: this.postUniformBuffer, size: 32 } },
        { binding: 2, resource: this.hdrView },
        { binding: 3, resource: this.bloomAView },
        { binding: 4, resource: this.depthView },
        { binding: 5, resource: this.linearSampler },
        { binding: 6, resource: { buffer: this.distantEffectsUniformBuffer } },
        { binding: 7, resource: this.distVolView },
      ],
    });

    this._rebuildWaterBindGroup();
  }

  _bindMenuUi() {
    const seedInput = document.getElementById('seed-input');
    const seedRandBtn = document.getElementById('seed-rand');
    const coordXInput = document.getElementById('coord-x-input');
    const coordZInput = document.getElementById('coord-z-input');
    const coordsMoveBtn = document.getElementById('coords-move-btn');
    const qualityBtns = document.querySelectorAll('[data-quality]');
    const viewDistBtns = document.querySelectorAll('[data-view-distance]');
    const viewDistDesc = document.getElementById('view-dist-desc');
    const timeScaleBtns = document.querySelectorAll('[data-timescale]');
    const celestialSummary = document.getElementById('celestial-summary');
    const ecologyBtns = document.querySelectorAll('[data-ecology-mode]');
    const ecologyModeDesc = document.getElementById('ecology-mode-desc');
    const autopilotToggle = document.getElementById('autopilot-toggle');
    const muteToggle = document.getElementById('mute-toggle');
    const exploreBtn = document.getElementById('explore-btn');
    const shareLinkBtn = document.getElementById('share-link-btn');

    this._coordXInput = coordXInput;
    this._coordZInput = coordZInput;
    this._syncedCoordX = '0';
    this._syncedCoordZ = '0';

    seedInput.value = String(this.worldSeed);

    const updateCelestialSummary = () => {
      if (!celestialSummary) return;
      const sc = this.celestialSystem.sunCount;
      const bodies = this.celestialSystem.moons;
      const sunTxt = sc === 1 ? '1 Sun' : `${sc} Suns`;
      const bodyTxt = bodies.length === 0
        ? 'Deep Starfield'
        : bodies.map((m) => m.typeLabel).join(' + ');
      celestialSummary.textContent = `${sunTxt} · ${bodyTxt}`;
    };
    updateCelestialSummary();

    const setActiveTimeScaleBtn = () => {
      timeScaleBtns.forEach((btn) => {
        btn.classList.toggle('active', Number(btn.dataset.timescale) === this.timeScale);
      });
    };
    setActiveTimeScaleBtn();

    const setActiveEcologyBtn = () => {
      ecologyBtns.forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.ecologyMode === this.ecologyMode);
      });
      if (ecologyModeDesc) {
        ecologyModeDesc.textContent = this.ecologyMode === ECOLOGY_MODES.REGION
          ? 'Per-Region · unique per biome pocket'
          : 'Per-Seed · consistent planet-wide';
      }
    };
    setActiveEcologyBtn();

    const applyEcologyMode = (nextMode) => {
      const normalized = nextMode === ECOLOGY_MODES.SEED ? ECOLOGY_MODES.SEED : ECOLOGY_MODES.REGION;
      if (normalized === this.ecologyMode) return;
      this.ecologyMode = normalized;
      setActiveEcologyBtn();
      this._syncEcologyGpuBuffers();
      resetStructureCache();
      this._cachedStructures = [];
      this._structTimer = 0;
      if (this.chunkPool) this.chunkPool.reset();
      if (this.farScatterPool) this.farScatterPool.reset();
      if (this.statefulPool) this.statefulPool.clear();
      this._warmupFrames = 24;
      if (this._hasUrlLocation) {
        this._syncUrlLocation();
      }
    };
    this._applyEcologyMode = applyEcologyMode;

    const setActiveQualityBtn = () => {
      qualityBtns.forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.quality === this.qualityKey);
      });
    };
    setActiveQualityBtn();

    const setActiveViewDistBtn = () => {
      const vp = VIEW_DISTANCES[this.viewDistanceKey];
      viewDistBtns.forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.viewDistance === this.viewDistanceKey);
      });
      if (viewDistDesc) {
        viewDistDesc.textContent = `${vp.label} · ${(vp.farHorizonEnd / 1000).toFixed(1)} km horizon · ${Math.round(vp.instanceEnd)} m flora/life`;
      }
    };
    setActiveViewDistBtn();
    this._updateAutoFlyHud();

    const applySeed = (raw, { syncUrl = true } = {}) => {
      const nextSeed = parseSeedInput(raw);
      seedInput.value = String(nextSeed);
      if (nextSeed === this.worldSeed) return;
      this.worldSeed = nextSeed;
      this.celestialSystem = createCelestialSystem(this.worldSeed);
      this.celestialTime = 0.0;
      updateCelestialSummary();
      this._syncEcologyGpuBuffers();
      resetStructureCache();
      this._cachedStructures = [];
      this._structTimer = 0;
      this.chunkPool.reset();
      if (this.farScatterPool) this.farScatterPool.reset();
      if (this.farClipmap) this.farClipmap.reset();
      this._teleportTo(0, 0, { syncUrl: false });
      if (syncUrl || this._hasUrlLocation) {
        this._hasUrlLocation = true;
        this._syncUrlLocation();
      }
    };

    const parseCoordValue = (input) => {
      const raw = input.value.trim();
      if (!raw) return null;
      const num = Number(raw);
      if (!Number.isFinite(num)) return null;
      return Math.max(-MAX_TELEPORT_COORD, Math.min(MAX_TELEPORT_COORD, num));
    };

    const applyCoords = ({ syncUrl = true } = {}) => {
      if (!coordXInput || !coordZInput) return false;
      const nextX = parseCoordValue(coordXInput);
      const nextZ = parseCoordValue(coordZInput);
      const xField = coordXInput.closest('.coord-field');
      const zField = coordZInput.closest('.coord-field');
      xField?.classList.toggle('invalid', nextX === null);
      zField?.classList.toggle('invalid', nextZ === null);
      if (nextX === null) {
        coordXInput.focus();
        return false;
      }
      if (nextZ === null) {
        coordZInput.focus();
        return false;
      }
      if (nextX === Number(this._syncedCoordX) && nextZ === Number(this._syncedCoordZ)) {
        this._syncCoordsUi();
        if (syncUrl) {
          this._hasUrlLocation = true;
          this._syncUrlLocation();
        }
        return true;
      }
      this._teleportTo(nextX, nextZ, { syncUrl });
      return true;
    };

    const copyText = async (text) => {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        try {
          await navigator.clipboard.writeText(text);
          return true;
        } catch {
          // Fall back to legacy textarea copy below
        }
      }
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        ta.style.pointerEvents = 'none';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return ok;
      } catch {
        return false;
      }
    };

    seedRandBtn.addEventListener('click', () => {
      applySeed(randomSeed(), { syncUrl: false });
    });
    seedInput.addEventListener('change', () => {
      applySeed(seedInput.value, { syncUrl: true });
    });

    if (coordXInput && coordZInput && coordsMoveBtn) {
      const clearInvalid = (el) => el.closest('.coord-field')?.classList.remove('invalid');
      const onCoordKeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          applyCoords({ syncUrl: true });
        }
      };
      coordXInput.addEventListener('input', () => clearInvalid(coordXInput));
      coordZInput.addEventListener('input', () => clearInvalid(coordZInput));
      coordXInput.addEventListener('keydown', onCoordKeydown);
      coordZInput.addEventListener('keydown', onCoordKeydown);
      coordsMoveBtn.addEventListener('click', () => applyCoords({ syncUrl: true }));
    }

    let shareFeedbackTimer = null;
    if (shareLinkBtn) {
      shareLinkBtn.addEventListener('click', async () => {
        applySeed(seedInput.value, { syncUrl: false });
        if (coordXInput && coordZInput) {
          const xRaw = coordXInput.value.trim();
          const zRaw = coordZInput.value.trim();
          if (xRaw !== this._syncedCoordX || zRaw !== this._syncedCoordZ) {
            if (!applyCoords({ syncUrl: false })) return;
          }
        }
        const shareUrl = this._getShareUrl();
        this._hasUrlLocation = true;
        this._syncUrlLocation();
        const copied = await copyText(shareUrl);
        shareLinkBtn.textContent = copied ? 'Link Copied ✓' : 'URL Updated ✓';
        shareLinkBtn.classList.add('copied');
        if (shareFeedbackTimer) clearTimeout(shareFeedbackTimer);
        shareFeedbackTimer = setTimeout(() => {
          shareLinkBtn.textContent = 'Copy Share Link';
          shareLinkBtn.classList.remove('copied');
          shareFeedbackTimer = null;
        }, 2000);
      });
    }

    qualityBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const q = btn.dataset.quality;
        if (q === this.qualityKey) return;
        this.qualityKey = q;
        setActiveQualityBtn();
        this._applyQualityResources();
        this.width = 0; // force resize with new renderScale
        this._resize();
      });
    });

    viewDistBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const vd = btn.dataset.viewDistance;
        if (!VIEW_DISTANCES[vd] || vd === this.viewDistanceKey) return;
        this.viewDistanceKey = vd;
        setActiveViewDistBtn();
        this._applyQualityResources();
        this._structTimer = 0;
      });
    });

    timeScaleBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        this.timeScale = Number(btn.dataset.timescale) || 0;
        setActiveTimeScaleBtn();
      });
    });

    ecologyBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        applyEcologyMode(btn.dataset.ecologyMode);
      });
    });

    autopilotToggle.addEventListener('change', () => {
      this.flight.setAutoFlight(autopilotToggle.checked);
    });

    muteToggle.checked = this.audio.muted;
    muteToggle.addEventListener('change', () => {
      this.audio.setMuted(muteToggle.checked);
      if (!muteToggle.checked) {
        this.audio.start();
      }
    });

    exploreBtn.addEventListener('click', () => {
      applySeed(seedInput.value, { syncUrl: true });
      if (coordXInput && coordZInput) {
        const xRaw = coordXInput.value.trim();
        const zRaw = coordZInput.value.trim();
        if (xRaw !== this._syncedCoordX || zRaw !== this._syncedCoordZ) {
          if (!applyCoords({ syncUrl: true })) return;
        }
      }
      if (!this.audio.muted) {
        this.audio.start();
      }
      this.flight.requestControl();
      this._showMenu(false);
      exploreBtn.textContent = 'Resume Flight';
    });

    // Expose a clean debug hook on window for automated telemetry verification
    window.__alienWorld = {
      getTelemetry: () => ({
        seed: this.worldSeed,
        ecologyMode: this.ecologyMode,
        quality: this.qualityKey,
        viewDistance: this.viewDistanceKey,
        autoFlight: this.flight.autoFlight,
        worldX: this.flight.worldX,
        worldY: this.flight.worldY,
        worldZ: this.flight.worldZ,
        activeSlots: this.chunkPool.active.size,
        maxSlots: this.chunkPool.maxSlots,
        recycledCount: this.chunkPool.recycledCount,
        totalGenerated: this.chunkPool.totalGenerated,
        fps: Math.round(this.fpsSmooth),
        biomeCount: this.biomeCount,
        biomeId: REGISTERED_BIOMES[evalBiomeBlend(this.flight.worldX, this.flight.worldZ, this.worldSeed).b0].id,
        effectCount: this.effectCount,
        effectId: this._lastEffectBlend && this._lastEffectBlend.e0 >= 0 && this._lastEffectBlend.w0 >= 0.12
          ? REGISTERED_EFFECTS[this._lastEffectBlend.e0].id
          : null,
        effectIntensity: this._lastEffectBlend ? Number(this._lastEffectBlend.w0.toFixed(3)) : 0,
        celestialTime: this.celestialTime,
        timeScale: this.timeScale,
        sunCount: this.celestialSystem.sunCount,
        moonCount: this.celestialSystem.moonCount,
        celestialTypes: this.celestialSystem.moons.map((m) => m.typeKey),
        phaseLabel: this._lastCelestial?.phaseLabel ?? 'Day',
        daylight: this._lastCelestial?.daylight ?? 1.0,
        waterRendered: !!this._lastWaterRendered,
        farVisibleBlocks: this.farClipmap ? this.farClipmap.visibleBlockCount : 0,
        farStripUpdates: this.farClipmap ? this.farClipmap.lastStripUpdates : 0,
        instanceViewEnd: VIEW_DISTANCES[this.viewDistanceKey].instanceEnd,
        farScatterTiles: this.farScatterPool ? this.farScatterPool.active.size : 0,
        farScatterMaxTiles: this.farScatterPool ? this.farScatterPool.maxTiles : 0,
        farVisibleTiles: this.farScatterPool ? this.farScatterPool.visibleTileCount : 0,
        wakeLockWanted: !!this._wakeLockWanted,
        wakeLockActive: !!(this._wakeLock && !this._wakeLock.released),
      }),
      setEcologyMode: (mode) => applyEcologyMode(mode),
      getShareUrl: () => this._getShareUrl(),
      teleport: (wx, wz, wy = null) => {
        this._teleportTo(wx, wz, { wy });
      },
      findBiome: (targetId, step = 180, maxRings = 40) => {
        const targetIdx = REGISTERED_BIOMES.findIndex((b) => b.id === targetId);
        if (targetIdx < 0) return null;
        for (let r = 0; r <= maxRings; r++) {
          for (let dz = -r; dz <= r; dz++) {
            for (let dx = -r; dx <= r; dx++) {
              if (r > 0 && Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
              const wx = dx * step;
              const wz = dz * step;
              const bl = evalBiomeBlend(wx, wz, this.worldSeed);
              if (bl.b0 === targetIdx && bl.w0 > 0.88) {
                return { wx, wz, w0: bl.w0 };
              }
            }
          }
        }
        return null;
      },
      findEffect: (targetId, step = 180, maxRings = 50) => {
        const targetIdx = REGISTERED_EFFECTS.findIndex((e) => e.id === targetId);
        if (targetIdx < 0) return null;
        for (let r = 0; r <= maxRings; r++) {
          for (let dz = -r; dz <= r; dz++) {
            for (let dx = -r; dx <= r; dx++) {
              if (r > 0 && Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
              const wx = dx * step;
              const wz = dz * step;
              const eb = evalEffectBlend(wx, wz, this.worldSeed, this.time);
              if (eb.e0 === targetIdx && eb.w0 > 0.78) {
                return { wx, wz, w0: eb.w0 };
              }
              if (eb.e1 === targetIdx && eb.w1 > 0.78) {
                return { wx, wz, w0: eb.w1 };
              }
            }
          }
        }
        return null;
      },
      setViewDistance: (val) => {
        if (!VIEW_DISTANCES[val]) return;
        this.viewDistanceKey = val;
        setActiveViewDistBtn();
        this._applyQualityResources();
      },
      setCelestialTime: (sec) => {
        this.celestialTime = Number(sec) || 0;
      },
      setTime: (sec) => {
        this.time = Number(sec) || 0;
      },
      setTimeScale: (scale) => {
        this.timeScale = Number(scale) || 0;
        setActiveTimeScaleBtn();
      },
    };
  }

  _bindWakeLock() {
    this._wakeLock = null;
    this._wakeLockWanted = false;
    this._wakeLockPending = false;

    const retryIfNeeded = () => {
      if (this._wakeLockWanted && !this._wakeLock && !this._wakeLockPending && document.visibilityState === 'visible') {
        this._acquireWakeLock();
      }
    };

    // Mobile browsers automatically release wake locks when backgrounded; re-acquire on return if still flying
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        retryIfNeeded();
      } else {
        this._releaseWakeLock();
      }
    });

    // Fallback re-acquire on next tap/pointer if OS temporarily rejected wake lock on visibility return
    window.addEventListener('pointerdown', retryIfNeeded, { passive: true });
    window.addEventListener('pagehide', () => this._releaseWakeLock());
  }

  _setWakeLockWanted(wanted) {
    this._wakeLockWanted = !!wanted;
    if (this._wakeLockWanted) {
      this._acquireWakeLock();
    } else {
      this._releaseWakeLock();
    }
  }

  async _acquireWakeLock() {
    if (!this._wakeLockWanted || this._wakeLock || this._wakeLockPending) return;
    if (typeof navigator === 'undefined' || !navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') return;
    if (document.visibilityState !== 'visible') return;

    this._wakeLockPending = true;
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      this._wakeLockPending = false;
      // Guard against async race if user opened the menu or hid the tab while request() was in flight
      if (!this._wakeLockWanted || document.visibilityState !== 'visible') {
        sentinel.release().catch(() => {});
        return;
      }
      this._wakeLock = sentinel;
      sentinel.addEventListener('release', () => {
        if (this._wakeLock === sentinel) {
          this._wakeLock = null;
        }
      });
    } catch {
      this._wakeLockPending = false;
    }
  }

  _releaseWakeLock() {
    const sentinel = this._wakeLock;
    this._wakeLock = null;
    if (sentinel && !sentinel.released) {
      sentinel.release().catch(() => {});
    }
  }

  _bindTouchControls() {
    document.body.classList.toggle('is-touch', this.flight.isTouchDevice);

    const mobAuto = document.getElementById('mob-auto');
    const mobHud = document.getElementById('mob-hud');
    const mobMenu = document.getElementById('mob-menu');
    const hudTl = document.getElementById('hud-tl');

    if (mobAuto) {
      mobAuto.addEventListener('click', () => {
        this.flight.toggleAutoFlight();
      });
    }
    if (mobHud) {
      mobHud.addEventListener('click', () => {
        this._toggleHud();
      });
    }
    if (mobMenu) {
      mobMenu.addEventListener('click', () => {
        this.flight.releaseControl();
        this._showMenu(true);
      });
    }
    if (hudTl) {
      const toggleTelemetry = () => {
        const open = this.hud.classList.toggle('telemetry-open');
        hudTl.setAttribute('aria-expanded', String(open));
      };
      hudTl.addEventListener('click', toggleTelemetry);
      hudTl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggleTelemetry();
        }
      });
    }
  }

  _syncCoordsUi() {
    if (!this._coordXInput || !this._coordZInput) return;
    const xStr = String(Math.round(this.flight.worldX));
    const zStr = String(Math.round(this.flight.worldZ));
    this._syncedCoordX = xStr;
    this._syncedCoordZ = zStr;
    this._coordXInput.value = xStr;
    this._coordZInput.value = zStr;
    this._coordXInput.closest('.coord-field')?.classList.remove('invalid');
    this._coordZInput.closest('.coord-field')?.classList.remove('invalid');
  }

  _getShareUrl() {
    return buildShareUrl({
      seed: this.worldSeed,
      x: this.flight.worldX,
      z: this.flight.worldZ,
      ecology: this.ecologyMode,
    });
  }

  _syncUrlLocation() {
    syncLocationToUrl({
      seed: this.worldSeed,
      x: this.flight.worldX,
      z: this.flight.worldZ,
      ecology: this.ecologyMode,
    });
  }

  _teleportTo(wx, wz, { syncUrl = false, wy = null } = {}) {
    this.flight.spawnAt(wx, wz, this.worldSeed, wy);
    this.statefulPool.clear();
    this._cachedStructures = [];
    this._lightningBolts = [];
    this._stormGusts = [];
    this._activeStrikeFlash = 0.0;
    this._majorBoltTimer = 0.45;
    this._staticArcTimer = 0.15;
    this._structTimer = 0;
    this._warmupFrames = 32;
    this._hudTimer = 0;
    this._syncCoordsUi();
    if (syncUrl || this._hasUrlLocation) {
      if (syncUrl) this._hasUrlLocation = true;
      this._syncUrlLocation();
    }
  }

  _showMenu(show) {
    if (show) this._syncCoordsUi();
    this.overlay.classList.toggle('hidden', !show);
    this._setWakeLockWanted(!show && !this._deviceLost);
  }

  _toggleHud() {
    this.hudVisible = !this.hudVisible;
    this.hud.classList.toggle('hidden', !this.hudVisible);
    const mobActions = document.getElementById('mobile-actions');
    if (mobActions) mobActions.classList.toggle('hud-hidden', !this.hudVisible);
    const mobHud = document.getElementById('mob-hud');
    if (mobHud) {
      mobHud.classList.toggle('active', this.hudVisible);
      mobHud.setAttribute('aria-pressed', String(this.hudVisible));
    }
  }

  _updateAutoFlyHud() {
    const hudHint = document.getElementById('hud-br');
    if (hudHint) {
      hudHint.textContent = this.flight.autoFlight
        ? '[A] Autopilot ON · [H] HUD · [Esc] Menu'
        : '[A] Autopilot · [H] HUD · [Esc] Menu';
      hudHint.style.color = this.flight.autoFlight ? '#4cf2d6' : '';
    }
    const autopilotToggle = document.getElementById('autopilot-toggle');
    if (autopilotToggle) {
      autopilotToggle.checked = this.flight.autoFlight;
    }
    const mobAuto = document.getElementById('mob-auto');
    if (mobAuto) {
      mobAuto.classList.toggle('active', this.flight.autoFlight);
      mobAuto.setAttribute('aria-pressed', String(this.flight.autoFlight));
    }
  }

  _updateSteerReticle(state) {
    const svg = document.getElementById('steer-reticle');
    if (!svg) return;
    if (!state.active) {
      svg.classList.remove('visible', 'thrust');
      return;
    }
    svg.classList.add('visible');
    svg.classList.toggle('thrust', Boolean(state.forward));
    const ax = state.anchorX.toFixed(1);
    const ay = state.anchorY.toFixed(1);
    const kx = state.knobX.toFixed(1);
    const ky = state.knobY.toFixed(1);
    const ring = document.getElementById('steer-ring');
    const line = document.getElementById('steer-line');
    const anchor = document.getElementById('steer-anchor');
    const knob = document.getElementById('steer-knob');
    ring.setAttribute('cx', ax); ring.setAttribute('cy', ay);
    anchor.setAttribute('cx', ax); anchor.setAttribute('cy', ay);
    line.setAttribute('x1', ax); line.setAttribute('y1', ay);
    line.setAttribute('x2', kx); line.setAttribute('y2', ky);
    knob.setAttribute('cx', kx); knob.setAttribute('cy', ky);
  }

  _updateStormPhenomena(dt, wx, wy, wz, forward, effectState, openAir, effectBlend = null, densityScale = 1.0) {
    // 1. Advance active Voltaic Squall 3D lightning bolts & nearby crackling static arcs
    const boltHandle = this.meshRegistry.get('voltaicBolt');
    const elecRate = (effectState.lightningRate || 0) * openAir;
    let boltFlash = 0.0;

    for (let i = this._lightningBolts.length - 1; i >= 0; i--) {
      const b = this._lightningBolts[i];
      b.age += dt;
      if (b.age >= b.duration) {
        this._lightningBolts.splice(i, 1);
        continue;
      }
      const u = b.age / b.duration;
      // Crisp double-flicker discharge envelope (bright strike -> rapid dip -> secondary re-strike -> decay)
      const p1 = Math.exp(-u * 6.2);
      const p2 = u > 0.28 ? Math.exp(-(u - 0.28) * 8.5) * 0.82 : 0.0;
      const env = Math.min(1.0, (p1 + p2) * (1.0 - u * u));
      b.liveScale = Math.max(0.05, b.scale * (0.65 + 0.35 * env));
      b.liveGlow = b.glow * (0.45 + 0.95 * env);
      if (b.isMajor && env > boltFlash) {
        boltFlash = env;
        this._activeStrikePos[0] = b.wx;
        this._activeStrikePos[1] = b.wy + 20.0;
        this._activeStrikePos[2] = b.wz;
      }
    }

    if (boltHandle && elecRate > 0.08) {
      const fwdAng = Math.atan2(forward[2], forward[0]);
      const spawnMajorStrike = () => {
        // Place major cloud-to-ground strike 34..150 m ahead within forward view cone
        const ang = fwdAng + (Math.random() - 0.5) * 2.05;
        const dist = 34.0 + Math.random() * 116.0;
        const sx = wx + Math.cos(ang) * dist;
        const sz = wz + Math.sin(ang) * dist;
        const { height } = evalMacroHeight(sx, sz, this.worldSeed);
        const sy = Math.max(height, SEA_LEVEL) - 1.5;
        const scale = 8.5 + Math.random() * 5.2;
        const dur = 0.24 + Math.random() * 0.14;
        const cyanMix = Math.random();
        const col = [
          0.74 - cyanMix * 0.20,
          0.82 + cyanMix * 0.14,
          1.00,
        ];
        this._lightningBolts.push({
          meshId: boltHandle.meshId,
          animMode: boltHandle.ambientAnimMode,
          wx: sx, wy: sy, wz: sz,
          scale, liveScale: scale,
          yaw: Math.random() * Math.PI * 2,
          pitch: (Math.random() - 0.5) * 0.16,
          phase: Math.random() * Math.PI * 2,
          orbitRadius: 0,
          color: col,
          glow: 5.8, liveGlow: 5.8,
          age: 0, duration: dur,
          isMajor: true,
        });
        // Often fork a companion leader from the upper storm cloud for a multi-branched strike
        if (Math.random() < 0.65) {
          this._lightningBolts.push({
            meshId: boltHandle.meshId,
            animMode: boltHandle.ambientAnimMode,
            wx: sx + (Math.random() - 0.5) * 14.0,
            wy: sy + 14.0 + Math.random() * 18.0,
            wz: sz + (Math.random() - 0.5) * 14.0,
            scale: scale * (0.55 + Math.random() * 0.30),
            liveScale: scale * 0.65,
            yaw: Math.random() * Math.PI * 2,
            pitch: (Math.random() - 0.5) * 0.42,
            phase: Math.random() * Math.PI * 2,
            orbitRadius: 0,
            color: [0.58, 0.92, 1.00],
            glow: 5.0, liveGlow: 5.0,
            age: 0, duration: dur * 0.85,
            isMajor: false,
          });
        }
        this._activeStrikePos[0] = sx;
        this._activeStrikePos[1] = sy + 20.0;
        this._activeStrikePos[2] = sz;
        boltFlash = Math.max(boltFlash, Math.min(1.0, 0.72 + elecRate * 0.32));
      };

      // Synchronize with deterministic regional flash onset + own nearby strike cadence
      const flashRising = effectState.lightningFlash > 0.35 && this._prevEffectFlash <= 0.35;
      this._majorBoltTimer -= dt * (0.55 + elecRate * 0.95);
      if (flashRising || this._majorBoltTimer <= 0) {
        this._majorBoltTimer = 1.5 + Math.random() * 2.1;
        if (this._lightningBolts.length < 24) {
          spawnMajorStrike();
        }
      }

      // Continuous nearby crackling air-to-air static arcs snapping 10..56 m around the player
      this._staticArcTimer -= dt * (0.50 + elecRate * 1.35);
      if (this._staticArcTimer <= 0) {
        this._staticArcTimer = 0.14 + Math.random() * 0.28;
        if (this._lightningBolts.length < 32) {
          const ang = fwdAng + (Math.random() - 0.5) * 2.6;
          const dist = 10.0 + Math.random() * 46.0;
          const ax = wx + Math.cos(ang) * dist;
          const az = wz + Math.sin(ang) * dist;
          const ay = Math.max(SEA_LEVEL + 2.5, wy + (Math.random() - 0.45) * 28.0);
          const scale = 0.55 + Math.random() * 1.45;
          const dur = 0.12 + Math.random() * 0.14;
          this._lightningBolts.push({
            meshId: boltHandle.meshId,
            animMode: boltHandle.ambientAnimMode,
            wx: ax, wy: ay, wz: az,
            scale, liveScale: scale,
            yaw: Math.random() * Math.PI * 2,
            pitch: (Math.random() - 0.5) * 2.4,
            phase: Math.random() * Math.PI * 2,
            orbitRadius: 0,
            color: Math.random() < 0.5 ? [0.50, 0.96, 1.00] : [0.76, 0.62, 1.00],
            glow: 4.8, liveGlow: 4.8,
            age: 0, duration: dur,
            isMajor: false,
          });
        }
      }
    } else {
      this._majorBoltTimer = Math.min(this._majorBoltTimer, 0.6);
      this._staticArcTimer = Math.min(this._staticArcTimer, 0.2);
    }

    this._prevEffectFlash = effectState.lightningFlash;
    this._activeStrikeFlash = boltFlash;

    // 2. World-anchored 3D dynamic ambient particles & storm sprites for all active Moving Fronts
    // (dust gusts, falling volcanic embers, orbiting Arc-Wisps, and astral migration opal motes)
    this._stormGusts.length = 0;
    if (!effectBlend || openAir <= 0.04) return;

    const movingSlots = [
      [effectBlend.movingE0, effectBlend.movingW0],
      [effectBlend.movingE1, effectBlend.movingW1],
    ];

    for (let si = 0; si < movingSlots.length; si++) {
      const [ei, rawW] = movingSlots[si];
      if (ei < 0 || rawW <= 0.05) continue;
      const eff = REGISTERED_EFFECTS[ei];
      if (!eff || !eff.dynamic || !eff.ambientEntities || eff.ambientEntities.length === 0) continue;

      const wEff = Math.min(1.0, rawW) * openAir;
      if (wEff <= 0.05) continue;
      const frontFade = Math.min(1.0, (wEff - 0.05) / 0.30);

      for (let ri = 0; ri < eff.ambientEntities.length; ri++) {
        const rule = eff.ambientEntities[ri];
        const handle = this.meshRegistry.get(rule.id);
        if (!handle) continue;

        let cellXZ = 15.0;
        let cellY = 12.0;
        let radXZ = 2;
        let radY = 1;
        let baseKeep = 0.20;
        let weightKeep = 0.55;
        let checkTerrain = false;
        let minClearance = 1.5;

        if (rule.id === 'dustWisp') {
          cellXZ = 14.0; cellY = 12.0; radXZ = 2; radY = 1;
          baseKeep = 0.25; weightKeep = 0.70;
        } else if (rule.id === 'cinderEmber') {
          cellXZ = 14.0; cellY = 12.0; radXZ = 3; radY = 1;
          baseKeep = 0.20; weightKeep = 0.62;
        } else if (rule.id === 'arcWisp') {
          cellXZ = 26.0; cellY = 18.0; radXZ = 2; radY = 1;
          baseKeep = 0.14; weightKeep = 0.38;
          checkTerrain = true;
          minClearance = 6.5;
        } else if (rule.id === 'sporeMote') {
          cellXZ = 16.0; cellY = 14.0; radXZ = 3; radY = 1;
          baseKeep = 0.16; weightKeep = 0.52;
        }

        const cx0 = Math.floor(wx / cellXZ);
        const cy0 = Math.floor(wy / cellY);
        const cz0 = Math.floor(wz / cellXZ);
        const keepProb = Math.min(0.95, (baseKeep + wEff * weightKeep) * Math.max(0.45, densityScale));
        const maxDist = (radXZ + 0.65) * cellXZ;
        const fadeInner = maxDist * 0.62;
        const salt = ((eff.idHash ^ (ri * 0x9E3779B9) ^ 0x51A7E3C1) | 0);

        for (let dz = -radXZ; dz <= radXZ; dz++) {
          for (let dx = -radXZ; dx <= radXZ; dx++) {
            const gx = cx0 + dx;
            const gz = cz0 + dz;
            let colFloor = SEA_LEVEL + minClearance;
            if (checkTerrain) {
              const colX = (gx + 0.5) * cellXZ;
              const colZ = (gz + 0.5) * cellXZ;
              const { height } = evalMacroHeight(colX, colZ, this.worldSeed);
              colFloor = Math.max(height, SEA_LEVEL) + minClearance;
            }

            for (let dy = -radY; dy <= radY; dy++) {
              const gy = cy0 + dy;
              // Fast deterministic integer hash per 3D world cell (world-anchored, zero camera-stick)
              let h = Math.imul(gx, 374761393) ^ Math.imul(gy, 668265263) ^ Math.imul(gz, 2147483647) ^ salt;
              h = Math.imul(h ^ (h >>> 13), 1274126177);
              h = (h ^ (h >>> 16)) >>> 0;
              if ((h / 4294967296) > keepProb) continue;

              const h1 = (Math.imul(h ^ 0x27D4EB2D, 2246822519) >>> 0) / 4294967296;
              const h2 = (Math.imul(h ^ 0x165667B1, 3266489917) >>> 0) / 4294967296;
              const h3 = (Math.imul(h ^ 0x85EBCA77, 668265263) >>> 0) / 4294967296;
              const h4 = (Math.imul(h ^ 0xC2B2AE3D, 2654435761) >>> 0) / 4294967296;

              const px = (gx + h1) * cellXZ;
              const py = (gy + h2) * cellY;
              const pz = (gz + h3) * cellXZ;
              if (py < colFloor) continue;

              const horizDist = Math.hypot(px - wx, pz - wz);
              if (horizDist >= maxDist) continue;
              const edgeT = Math.max(0.0, Math.min(1.0, (maxDist - horizDist) / Math.max(1.0, maxDist - fadeInner)));
              const edgeFade = edgeT * edgeT * (3.0 - 2.0 * edgeT);
              const visScale = frontFade * edgeFade;
              if (visScale <= 0.02) continue;

              const baseScale = rule.scaleMin + (rule.scaleMax - rule.scaleMin) * Math.pow(Math.max(1e-4, h4), 1.2);
              const colT = h1;
              const col = [
                rule.colorA[0] + (rule.colorB[0] - rule.colorA[0]) * colT,
                rule.colorA[1] + (rule.colorB[1] - rule.colorA[1]) * colT,
                rule.colorA[2] + (rule.colorB[2] - rule.colorA[2]) * colT,
              ];
              const animSpeed = rule.id === 'dustWisp'
                ? (2.3 + h3 * 1.4)
                : ((rule.speed ?? 1.0) * (0.82 + h3 * 0.36));

              this._stormGusts.push({
                meshId: handle.meshId,
                animMode: handle.animMode,
                wx: px, wy: py, wz: pz,
                scale: baseScale * (0.35 + 0.65 * visScale),
                yaw: h2 * Math.PI * 2,
                pitch: animSpeed,
                phase: h4 * Math.PI * 2,
                orbitRadius: Math.min(255, Math.round(rule.orbitRadius ?? 8)),
                color: col,
                glow: rule.glow ?? 1.5,
              });
            }
          }
        }
      }
    }
  }

  _uploadDynamicInstances(originChunkX, originChunkY, originChunkZ) {
    let count = 0;
    const ox = originChunkX * CHUNK_WORLD_SIZE;
    const oy = originChunkY * CHUNK_WORLD_SIZE;
    const oz = originChunkZ * CHUNK_WORLD_SIZE;

    const pushInst = (e, fogDissolve = false) => {
      if (count >= MAX_DYNAMIC_INSTANCES) return;
      const o = count * 12;
      this._dynInstF32[o + 0] = e.wx - ox;
      this._dynInstF32[o + 1] = e.wy - oy;
      this._dynInstF32[o + 2] = e.wz - oz;
      this._dynInstF32[o + 3] = e.liveScale ?? e.scale;

      this._dynInstF32[o + 4] = e.yaw;
      this._dynInstF32[o + 5] = e.pitch;
      this._dynInstF32[o + 6] = e.phase;
      const flags = fogDissolve ? 1 : 0;
      const packedMeta = ((e.meshId & 0xFF) | ((e.animMode & 0xFF) << 8) | ((e.orbitRadius & 0xFF) << 16) | (flags << 24)) >>> 0;
      this._dynInstU32[o + 7] = packedMeta;

      this._dynInstF32[o + 8]  = e.color[0];
      this._dynInstF32[o + 9]  = e.color[1];
      this._dynInstF32[o + 10] = e.color[2];
      this._dynInstF32[o + 11] = e.liveGlow ?? e.glow;
      count++;
    };

    for (const s of this._cachedStructures) pushInst(s, true);
    for (const e of this.statefulPool.entities) pushInst(e, true);
    for (const b of this._lightningBolts) pushInst(b, true);
    for (const g of this._stormGusts) pushInst(g, true);

    if (count > 0) {
      this.device.queue.writeBuffer(this.dynamicInstancesBuffer, 0, this._dynInstCpu, 0, count * 48);
    }
    return count;
  }

  _frame(ts) {
    if (this._deviceLost) return;
    requestAnimationFrame((t) => this._frame(t));

    const rawDt = (ts - this.lastFrameTs) * 0.001;
    this.lastFrameTs = ts;
    const dt = Math.min(0.05, Math.max(0.001, rawDt));
    const paused = !this.flight.active;
    if (!paused) {
      this.time += dt;
      this.celestialTime += dt * this.timeScale;
    }

    // Smooth FPS / frame time telemetry
    const instMs = Math.max(0.5, rawDt * 1000);
    this.frameMsSmooth = this.frameMsSmooth * 0.92 + instMs * 0.08;
    this.fpsSmooth = 1000 / this.frameMsSmooth;

    // 1. Update upright 6-DOF flight + virtual-joystick steering + zero-memory SDF collision
    // (When menu is open, flight.update keeps only the gentle scenic camera yaw drift.)
    const openAir = Math.max(0.0, 1.0 - this.caveEnclosureSmooth * 0.85);
    const flightForces = this._lastEffectFlight
      ? {
          windX: this._lastEffectFlight.windX * openAir,
          windZ: this._lastEffectFlight.windZ * openAir,
          turbulence: this._lastEffectFlight.turbulence * openAir,
          buoyancy: this._lastEffectFlight.buoyancy * openAir,
        }
      : null;
    this.flight.update(dt, this.worldSeed, flightForces);

    const wx = this.flight.worldX;
    const wy = this.flight.worldY;
    const wz = this.flight.worldZ;
    const originX = this.flight.chunkX;
    const originY = this.flight.chunkY;
    const originZ = this.flight.chunkZ;
    const camLocal = [this.flight.local[0], this.flight.local[1], this.flight.local[2]];
    const { forward, up } = this.flight.getBasis();

    // 2. Evaluate player biome blend, dual-layer regional effects (fixed anomalies + moving fronts), celestial cycle, atmosphere, cave & audio
    const preset = QUALITY_PRESETS[this.qualityKey];
    const viewPreset = VIEW_DISTANCES[this.viewDistanceKey];
    const forwardReachMeters = (viewPreset.loadRadiusChunks + viewPreset.leadChunks) * CHUNK_WORLD_SIZE;
    const biomeBlend = evalBiomeBlend(wx, wz, this.worldSeed);
    const effectBlend = evalEffectBlend(wx, wz, this.worldSeed, this.time);
    this._lastEffectBlend = effectBlend;
    const baseAtm = blendAtmosphere(biomeBlend);
    const celState = evaluateCelestial(this.celestialSystem, this.celestialTime, baseAtm);
    this._lastCelestial = celState;
    const effectState = evaluateActiveEffects(effectBlend, celState.atmosphere, this.time, celState.daylight);
    this._lastEffectFlight = effectState.flight;
    const atm = effectState.atmosphere;
    const targetCave = evalCaveEnclosure(wx, wy, wz, this.worldSeed);
    this.caveEnclosureSmooth += (targetCave - this.caveEnclosureSmooth) * Math.min(1.0, dt * 3.5);
    this._updateStormPhenomena(
      paused ? 0 : dt, wx, wy, wz, forward, effectState, openAir, effectBlend, preset.scatterDensityScale
    );
    const effectiveFlash = Math.min(1.0, Math.max(effectState.lightningFlash, this._activeStrikeFlash));
    const extraFlash = Math.max(0.0, effectiveFlash - effectState.lightningFlash) * openAir;
    if (extraFlash > 0.01) {
      atm.ambientSky[0] += 0.55 * extraFlash;
      atm.ambientSky[1] += 0.62 * extraFlash;
      atm.ambientSky[2] += 1.05 * extraFlash;
      atm.skyHorizon[0] += 0.45 * extraFlash;
      atm.skyHorizon[1] += 0.52 * extraFlash;
      atm.skyHorizon[2] += 0.90 * extraFlash;
      atm.fogColor[0] += 0.30 * extraFlash;
      atm.fogColor[1] += 0.36 * extraFlash;
      atm.fogColor[2] += 0.68 * extraFlash;
      atm.bloomStrength += 0.24 * extraFlash;
    }
    effectState.audio.lightningFlash = effectiveFlash;
    this.audio.update(dt, this.flight.speed, biomeBlend, this.caveEnclosureSmooth, wy, effectState.audio);

    // 3. Compute stable 3D voxel handoff radius, 2x flora/life vista, and multi-kilometer planetary horizon range
    const effRangeScale = 1.0 + (effectState.fogRangeScale - 1.0) * (1.0 - this.caveEnclosureSmooth * 0.7);
    const dustNearPull = 1.0 - (effectState.dustHaze || 0) * 0.52 * openAir;
    const fogStart = viewPreset.fogStart * Math.max(0.45, effRangeScale * dustNearPull);
    const fogEnd = viewPreset.fogEnd; // rock-steady 3D voxel-to-clipmap handoff radius (m)
    const instanceEnd = viewPreset.instanceEnd; // 2x forward flora, creature & landmark vista (m)
    const fogDensity = (atm.fogDensity * 1.15) / Math.max(0.55, effRangeScale);
    const farHorizonEnd = viewPreset.farHorizonEnd * Math.max(0.55, effRangeScale);

    if (!paused || this.statefulPool.entities.length === 0) {
      this.statefulPool.update(paused ? 0 : dt, this.time, wx, wy, wz, this.worldSeed, forward, instanceEnd, fogEnd);
    }
    this._structTimer -= dt;
    if (this._structTimer <= 0) {
      // Keep landmark gather radius well past the 2x instanceEnd dissolve ring (+ flight travel cushion)
      // so landmarks always resolve before entering visible range instead of popping in.
      const structRad = Math.max(220.0, instanceEnd * 1.15 + 45.0);
      const maxNewCells = this._warmupFrames > 0 ? Infinity : 2;
      const progress = { pending: false };
      this._cachedStructures = gatherNearbyStructures(
        wx, wz, structRad, this.worldSeed, this.meshRegistry, maxNewCells, progress
      );
      this._structTimer = progress.pending ? 0.04 : 0.25;
    }

    // 4. Camera & Shadow matrices (WebGPU [0, 1] clip depth; near=0.5 keeps depth32float crisp out to ~7.8 km)
    const near = 0.5;
    const far = viewPreset.farClip;
    const aspect = this.width / Math.max(1, this.height);
    const proj = mat4PerspectiveZO((64 * Math.PI) / 180, aspect, near, far);
    const target = [camLocal[0] + forward[0], camLocal[1] + forward[1], camLocal[2] + forward[2]];
    const view = mat4LookAt(camLocal, target, up);
    const viewProj = mat4Mul(proj, view);
    const invViewProj = mat4Invert(viewProj);
    const frustumPlanes = extractFrustumPlanesZO(viewProj);
    // Forward-shift the shadow frustum along camera heading (matching forward-shifted voxel streaming)
    // and cap vertical center to the crust band so high-altitude flight never wastes shadow coverage on sky.
    const shadowHalfExtent = viewPreset.shadowHalfExtent;
    const shadowLead = viewPreset.shadowLead;
    const camWorldY = originY * CHUNK_WORLD_SIZE + camLocal[1];
    const shadowCenterLocal = [
      camLocal[0] + forward[0] * shadowLead,
      Math.min(camWorldY, 90.0) - originY * CHUNK_WORLD_SIZE,
      camLocal[2] + forward[2] * shadowLead,
    ];
    const shadowViewProj = buildSnappedShadowMatrix(
      shadowCenterLocal, celState.shadowDir, shadowHalfExtent, this.shadowSize, [originX, originY, originZ], CHUNK_WORLD_SIZE
    );
    const shadowFrustumPlanes = celState.shadowEnabled ? extractFrustumPlanesZO(shadowViewProj) : null;
    const shadowMaxDist = shadowHalfExtent + Math.hypot(forward[0], forward[2]) * shadowLead;

    // 5. Gather distant storms/anomalies & upload GlobalUniforms (464 bytes), CelestialUniforms, DistantEffectsUniforms
    const distMeta = { anyMovingNearTerrain: false };
    const distantEffects = gatherDistantEffects(
      wx, wz, this.worldSeed, this.time, forward[0], forward[2], 4200.0, forwardReachMeters + 180.0, distMeta
    );
    const hasMovingNearTerrain = distMeta.anyMovingNearTerrain || (effectBlend.movingW0 > 0.001);
    const fHorizLen = Math.hypot(forward[0], forward[2]) || 1.0;

    // Precompute minimum distance from camera to any non-entered distant effect ellipse once on CPU
    // (replaces a 24-iteration per-pixel approaching-effect loop in fs_distant_vol)
    let minDistEffEdge = 1e9;
    for (let i = 0; i < distantEffects.length; i++) {
      const it = distantEffects[i];
      if (it.localCellW >= 0.88) continue;
      const rad = Math.max(it.radius, 1.0);
      const asp = Math.max(1.0, it.aspectRatio);
      const hPerpX = -it.dirZ;
      const hPerpZ = it.dirX;
      const along = (-it.relX * it.dirX - it.relZ * it.dirZ) / rad;
      const across = ((-it.relX * hPerpX - it.relZ * hPerpZ) * asp) / rad;
      const qE = Math.hypot(along, across);
      const edgeD = qE <= 1.0 ? 0.0 : (1.0 - 1.0 / Math.max(qE, 1e-4)) * Math.hypot(it.relX, it.relZ);
      if (edgeD < minDistEffEdge) minDistEffEdge = edgeD;
    }

    const gf = this._globalF32;
    const gi = this._globalI32;
    const gu = this._globalU32;
    gf.set(viewProj, 0);
    gf.set(invViewProj, 16);
    gf.set(shadowViewProj, 32);

    gf[48] = camLocal[0]; gf[49] = camLocal[1]; gf[50] = camLocal[2]; gf[51] = this.time;
    gi[52] = originX;     gi[53] = originY;     gi[54] = originZ;
    gi[55] = ((this.effectCount & 0xFFFF) | (hasMovingNearTerrain ? (1 << 16) : 0)) | 0;
    gf[56] = celState.primaryDir[0]; gf[57] = celState.primaryDir[1]; gf[58] = celState.primaryDir[2]; gf[59] = celState.primaryPower;
    gf[60] = fogStart;    gf[61] = fogEnd;      gf[62] = fogDensity;  gf[63] = shadowMaxDist;
    gf[64] = this.width;  gf[65] = this.height; gf[66] = near;        gf[67] = far;
    gu[68] = this.worldSeed >>> 0; gu[69] = this.biomeCount >>> 0; gu[70] = this.ruleCount >>> 0; gu[71] = preset.volumetricsSteps >>> 0;

    gf[72] = atm.skyZenith[0];    gf[73] = atm.skyZenith[1];    gf[74] = atm.skyZenith[2];    gf[75] = this.caveEnclosureSmooth;
    gf[76] = atm.skyHorizon[0];   gf[77] = atm.skyHorizon[1];   gf[78] = atm.skyHorizon[2];   gf[79] = farHorizonEnd;
    gf[80] = atm.fogColor[0];     gf[81] = atm.fogColor[1];     gf[82] = atm.fogColor[2];     gf[83] = celState.shadowEnabled ? 1.0 : 0.0;
    gf[84] = atm.sunTint[0];      gf[85] = atm.sunTint[1];      gf[86] = atm.sunTint[2];      gf[87] = atm.bloomStrength;
    gf[88] = atm.ambientSky[0];   gf[89] = atm.ambientSky[1];   gf[90] = atm.ambientSky[2];   gf[91] = atm.exposure;
    gf[92] = atm.ambientGround[0];gf[93] = atm.ambientGround[1];gf[94] = atm.ambientGround[2];gf[95] = preset.scatterDensityScale;
    gf[96] = effectState.windDirX;        gf[97]  = effectState.windDirZ;        gf[98]  = effectState.stormIntensity; gf[99]  = effectiveFlash;
    gf[100] = effectState.cloudCoverBoost;gf[101] = effectState.gravAurora;      gf[102] = effectState.ashHaze;        gf[103] = effectState.dustHaze;
    gf[104] = effectState.postTint[0];    gf[105] = effectState.postTint[1];     gf[106] = effectState.postTint[2];    gf[107] = effectState.vignette;
    gf[108] = this._activeStrikePos[0] - originX * CHUNK_WORLD_SIZE;
    gf[109] = this._activeStrikePos[1] - originY * CHUNK_WORLD_SIZE;
    gf[110] = this._activeStrikePos[2] - originZ * CHUNK_WORLD_SIZE;
    gf[111] = effectState.lightningRate || 0.0;
    gf[112] = instanceEnd;
    gf[113] = forward[0] / fHorizLen;
    gf[114] = forward[2] / fHorizLen;
    gf[115] = minDistEffEdge;
    this.device.queue.writeBuffer(this.globalUniformBuffer, 0, this._globalCpu);

    packCelestialBuffer(celState, this._celestialF32, this._celestialU32);
    this.device.queue.writeBuffer(this.celestialUniformBuffer, 0, this._celestialCpu);

    packDistantEffectsBuffer(distantEffects, celState.daylight, celState.nightVis, 4200.0, this._distantEffectsF32);
    this.device.queue.writeBuffer(this.distantEffectsUniformBuffer, 0, this._distantEffectsCpu);

    // 6. Begin GPU Command Encoder
    const encoder = this.device.createCommandEncoder({ label: 'frame-encoder' });

    // 6a. Local GPU Chunk Streaming & Recycling (Forward-shifted Compute Passes 0-4)
    const boostBuild = this._warmupFrames > 0;
    if (this._warmupFrames > 0) this._warmupFrames--;
    this.chunkPool.update(encoder, originX, originY, originZ, forward, this.worldSeed, dt, boostBuild);

    // 6a1. Forward-Cone 2D Far-Scatter Tile Streaming (flora, anomalies & airborne life out to 2x distance)
    this.farScatterPool.update(encoder, wx, wz, forward, this.worldSeed, dt, boostBuild);

    // 6a2. Forward-Shifted Far-Terrain & Distant Ocean Clipmap (incremental toroidal compute strip updates)
    this.farClipmap.update(encoder, wx, wz, forward[0], forward[2], this.worldSeed, this.biomeCount);

    // 6b. Frustum-cull active chunks, far-scatter tiles & far-clipmap patch blocks
    const { visibleOpaque, visibleFade, instVisible: instChunks, shadowVisible, anyWaterChunk } = this.chunkPool.prepareDrawList(
      originX, originY, originZ, frustumPlanes, dt, camLocal, fogEnd, shadowFrustumPlanes, celState.shadowDir
    );
    const farVisibleTiles = this.farScatterPool.prepareDrawList(
      originX, originY, originZ, frustumPlanes, dt
    );
    this.farClipmap.updateVoxelCoverage(this.chunkPool, originX, originZ, this.worldSeed);
    this.farClipmap.prepareDrawList(
      originX, originY, originZ, frustumPlanes, camLocal, fogEnd, farHorizonEnd
    );

    // 6c. GPU Instance Culling & Compaction (Part 1: near 3D chunks + dynamic entities/landmarks before shadow pass,
    //     so shadowPass never launches vertex threads for distant far-scatter tiles!)
    const dynCount = this._uploadDynamicInstances(originX, originY, originZ);
    const activeCount = Math.min(512, instChunks.length);
    for (let i = 0; i < activeCount; i++) {
      const c = instChunks[i];
      const o = i * 8;
      this._activeMetaF32[o + 0] = c.ox;
      this._activeMetaF32[o + 1] = c.oy;
      this._activeMetaF32[o + 2] = c.oz;
      this._activeMetaF32[o + 3] = c.fade ?? 1.0;
      this._activeMetaU32[o + 4] = c.slot >>> 0;
      this._activeMetaU32[o + 5] = 0;
      this._activeMetaU32[o + 6] = 0;
      this._activeMetaU32[o + 7] = 0;
    }
    if (activeCount > 0) {
      this.device.queue.writeBuffer(this.activeChunksMetaBuffer, 0, this._activeMetaCpu, 0, activeCount * 32);
    }

    this._cullU32[0] = activeCount;
    this._cullU32[1] = dynCount;
    this._cullU32[2] = this.meshCount;
    this._cullU32[3] = 0;
    this._cullF32[4] = fogEnd + 24.0;
    for (let p = 0; p < 6; p++) {
      this._cullF32[8 + p * 4 + 0] = frustumPlanes[p][0];
      this._cullF32[8 + p * 4 + 1] = frustumPlanes[p][1];
      this._cullF32[8 + p * 4 + 2] = frustumPlanes[p][2];
      this._cullF32[8 + p * 4 + 3] = frustumPlanes[p][3];
    }
    this.device.queue.writeBuffer(this.cullUniformBuffer, 0, this._cullCpu);

    if (farVisibleTiles > 0) {
      this._farCullU32[0] = farVisibleTiles;
      this._farCullU32[1] = 0;
      this._farCullU32[2] = this.meshCount;
      this._farCullU32[3] = 0;
      this._farCullF32[4] = instanceEnd + 24.0;
      for (let p = 0; p < 6; p++) {
        this._farCullF32[8 + p * 4 + 0] = frustumPlanes[p][0];
        this._farCullF32[8 + p * 4 + 1] = frustumPlanes[p][1];
        this._farCullF32[8 + p * 4 + 2] = frustumPlanes[p][2];
        this._farCullF32[8 + p * 4 + 3] = frustumPlanes[p][3];
      }
      this.device.queue.writeBuffer(this.farCullUniformBuffer, 0, this._farCullCpu);
    }

    this.device.queue.writeBuffer(this.meshIndirectBuffer, 0, this._meshIndirectReset);

    if (activeCount > 0 || dynCount > 0) {
      const cullPass = encoder.beginComputePass({ label: 'cull-near-instances-pass' });
      if (activeCount > 0) {
        cullPass.setPipeline(this.cullChunksPipeline);
        cullPass.setBindGroup(0, this.cullBG);
        cullPass.dispatchWorkgroups(Math.ceil(MAX_INSTANCES_PER_SLOT / 64), activeCount, 1);
      }
      if (dynCount > 0) {
        cullPass.setPipeline(this.appendDynamicPipeline);
        cullPass.setBindGroup(0, this.cullBG);
        cullPass.dispatchWorkgroups(Math.ceil(dynCount / 64), 1, 1);
      }
      cullPass.end();
    }

    // 7. Shadow Depth Pass (skipped automatically on moonless nights when no directional light is up)
    if (celState.shadowEnabled) {
      const shadowPass = encoder.beginRenderPass({
        label: 'shadow-pass',
        colorAttachments: [],
        depthStencilAttachment: {
          view: this.shadowView,
          depthClearValue: 1.0,
          depthLoadOp: 'clear',
          depthStoreOp: 'store',
        },
      });
      if (shadowVisible.length > 0) {
        shadowPass.setPipeline(this.shadowPipeline);
        shadowPass.setBindGroup(0, this.shadowGlobalBG);
        shadowPass.setVertexBuffer(0, this.chunkPool.vertexPoolBuffer);
        shadowPass.setIndexBuffer(this.chunkPool.indexPoolBuffer, 'uint32');
        for (let i = 0; i < shadowVisible.length; i++) {
          const s = shadowVisible[i].slot;
          shadowPass.setBindGroup(1, this.chunkDrawBG, [s * UNIFORM_ALIGN]);
          shadowPass.drawIndexedIndirect(this.chunkPool.terrainIndirectBuffer, s * 20);
        }
      }
      // Cast crisp animated shadows from crystals, fungi, fronds, landmarks & flying creatures (skip tiny glowing dust motes & bolts)
      // Grouped by backface culling (closed solid meshes vs double-sided fronds/wings) for minimal pipeline switches
      shadowPass.setBindGroup(0, this.instShadowGlobalBG);
      shadowPass.setPipeline(this.instShadowCullPipeline);
      for (let m = 0; m < this.meshCount; m++) {
        const h = this.meshRegistry.list[m];
        if (!h.cullBack || h.id === 'sporeMote' || h.id === 'gossamerSprite' || h.id === 'dustWisp' || h.id === 'cinderEmber' || h.id === 'voltaicBolt') continue;
        shadowPass.setBindGroup(1, this.instMeshBG, [m * UNIFORM_ALIGN]);
        shadowPass.setVertexBuffer(0, h.vertexBuffer);
        shadowPass.setIndexBuffer(h.indexBuffer, 'uint32');
        shadowPass.drawIndexedIndirect(this.meshIndirectBuffer, m * 20);
      }
      shadowPass.setPipeline(this.instShadowPipeline);
      for (let m = 0; m < this.meshCount; m++) {
        const h = this.meshRegistry.list[m];
        if (h.cullBack || h.id === 'sporeMote' || h.id === 'gossamerSprite' || h.id === 'dustWisp' || h.id === 'cinderEmber' || h.id === 'voltaicBolt') continue;
        shadowPass.setBindGroup(1, this.instMeshBG, [m * UNIFORM_ALIGN]);
        shadowPass.setVertexBuffer(0, h.vertexBuffer);
        shadowPass.setIndexBuffer(h.indexBuffer, 'uint32');
        shadowPass.drawIndexedIndirect(this.meshIndirectBuffer, m * 20);
      }
      shadowPass.end();
    }

    // 7b. GPU Instance Culling Part 2: append 2x forward-cone far-scatter tiles AFTER shadowPass (zero far shadow work!)
    if (farVisibleTiles > 0) {
      const farCullPass = encoder.beginComputePass({ label: 'cull-far-tiles-pass' });
      farCullPass.setPipeline(this.cullFarTilesPipeline);
      farCullPass.setBindGroup(0, this.farCullBG);
      farCullPass.dispatchWorkgroups(Math.ceil(MAX_FAR_INSTANCES_PER_TILE / 64), farVisibleTiles, 1);
      farCullPass.end();
    }

    // 8. Main HDR Scene Pass (3D Surface Nets Terrain -> Unified Instances -> Alien Sky Dome)
    const mainPass = encoder.beginRenderPass({
      label: 'main-hdr-pass',
      colorAttachments: [{
        view: this.hdrView,
        clearValue: { r: 0, g: 0, b: 0, a: 1 },
        loadOp: 'clear',
        storeOp: 'store',
      }],
      depthStencilAttachment: {
        view: this.depthView,
        depthClearValue: 1.0,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
    });

    // 8a. 3D Surface Nets Terrain Chunks (front-to-back Early-Z opaque pass first, then fading/horizon chunks)
    if (visibleOpaque.length > 0 || visibleFade.length > 0) {
      mainPass.setBindGroup(0, this.terrainGlobalBG);
      mainPass.setVertexBuffer(0, this.chunkPool.vertexPoolBuffer);
      mainPass.setIndexBuffer(this.chunkPool.indexPoolBuffer, 'uint32');

      if (visibleOpaque.length > 0) {
        mainPass.setPipeline(this.terrainOpaquePipeline);
        for (let i = 0; i < visibleOpaque.length; i++) {
          const s = visibleOpaque[i].slot;
          mainPass.setBindGroup(1, this.chunkDrawBG, [s * UNIFORM_ALIGN]);
          mainPass.drawIndexedIndirect(this.chunkPool.terrainIndirectBuffer, s * 20);
        }
      }
      if (visibleFade.length > 0) {
        mainPass.setPipeline(this.terrainFadePipeline);
        for (let i = 0; i < visibleFade.length; i++) {
          const s = visibleFade[i].slot;
          mainPass.setBindGroup(1, this.chunkDrawBG, [s * UNIFORM_ALIGN]);
          mainPass.drawIndexedIndirect(this.chunkPool.terrainIndirectBuffer, s * 20);
        }
      }
    }

    // 8b. Unified Instanced Flora, Crystals, Structures & Moving Creatures (backface-culled closed meshes first, then double-sided)
    mainPass.setBindGroup(0, this.instGlobalBG);
    mainPass.setPipeline(this.instancesCullPipeline);
    for (let m = 0; m < this.meshCount; m++) {
      const h = this.meshRegistry.list[m];
      if (!h.cullBack) continue;
      mainPass.setBindGroup(1, this.instMeshBG, [m * UNIFORM_ALIGN]);
      mainPass.setVertexBuffer(0, h.vertexBuffer);
      mainPass.setIndexBuffer(h.indexBuffer, 'uint32');
      mainPass.drawIndexedIndirect(this.meshIndirectBuffer, m * 20);
    }
    mainPass.setPipeline(this.instancesPipeline);
    for (let m = 0; m < this.meshCount; m++) {
      const h = this.meshRegistry.list[m];
      if (h.cullBack) continue;
      mainPass.setBindGroup(1, this.instMeshBG, [m * UNIFORM_ALIGN]);
      mainPass.setVertexBuffer(0, h.vertexBuffer);
      mainPass.setIndexBuffer(h.indexBuffer, 'uint32');
      mainPass.drawIndexedIndirect(this.meshIndirectBuffer, m * 20);
    }

    // 8c. Forward-Shifted Far-Terrain & Distant Ocean Clipmap (single instanced draw call, Early-Z behind voxels)
    if (this.farClipmap) {
      this.farClipmap.draw(mainPass);
    }

    // 8d. Alien Sky Dome (depthCompare: less-equal at z = 1.0)
    mainPass.setPipeline(this.skyPipeline);
    mainPass.setBindGroup(0, this.skyBG);
    mainPass.draw(3);
    mainPass.end();

    // 8e. Ocean Water Surface: skip full-res HDR copy + water pass entirely when strictly over dry highlands;
    //     otherwise run with hardware read-only Early-Z depth test against main depth buffer.
    const renderWater = this.waterBG && this._hasPotentialWaterInView(wx, wy, wz, forward, fogEnd, anyWaterChunk);
    this._lastWaterRendered = !!renderWater;
    if (renderWater) {
      encoder.copyTextureToTexture(
        { texture: this.hdrTex },
        { texture: this.sceneCopyTex },
        [this.width, this.height, 1]
      );
      const waterPass = encoder.beginRenderPass({
        label: 'ocean-water-pass',
        colorAttachments: [{
          view: this.hdrView,
          loadOp: 'load',
          storeOp: 'store',
        }],
        depthStencilAttachment: {
          view: this.depthView,
          depthReadOnly: true,
        },
      });
      waterPass.setPipeline(this.waterPipeline);
      waterPass.setBindGroup(0, this.waterBG);
      waterPass.setVertexBuffer(0, this.waterVB);
      waterPass.setIndexBuffer(this.waterIB, 'uint32');
      waterPass.drawIndexed(this.waterIndexCount);
      waterPass.end();
    }

    // 9. Post-Processing Passes (Quarter-Res Bright/Blur/Shafts -> Half-Res Distant Volumetrics -> Full-Res Composite + ACES)
    const renderDistVol = distantEffects.length > 0 && openAir > 0.02;
    this._writePostUniforms(viewProj, camLocal, forward, preset.volumetricsSteps, celState, renderDistVol);

    // 9a. Quarter-res bright extraction
    const brightPass = encoder.beginRenderPass({
      label: 'bloom-bright',
      colorAttachments: [{ view: this.bloomAView, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } }],
    });
    brightPass.setPipeline(this.brightPipeline);
    brightPass.setBindGroup(0, this.postBrightBG, [0 * UNIFORM_ALIGN]);
    brightPass.draw(3);
    brightPass.end();

    // 9b. Quarter-res horizontal 5-tap bilinear Gaussian blur
    const blurHPass = encoder.beginRenderPass({
      label: 'bloom-blur-h',
      colorAttachments: [{ view: this.bloomBView, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } }],
    });
    blurHPass.setPipeline(this.blurPipeline);
    blurHPass.setBindGroup(0, this.postBlurHBG, [1 * UNIFORM_ALIGN]);
    blurHPass.draw(3);
    blurHPass.end();

    // 9c. Quarter-res vertical 5-tap bilinear Gaussian blur + radial volumetric sun shafts
    const blurVPass = encoder.beginRenderPass({
      label: 'bloom-blur-v-shafts',
      colorAttachments: [{ view: this.bloomAView, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } }],
    });
    blurVPass.setPipeline(this.blurAndShaftsPipeline);
    blurVPass.setBindGroup(0, this.postBlurVBG, [2 * UNIFORM_ALIGN]);
    blurVPass.draw(3);
    blurVPass.end();

    // 9c2. Half-res depth-aware distant volumetric storms/anomalies (skipped when none active or deep in cave)
    if (renderDistVol) {
      const distVolPass = encoder.beginRenderPass({
        label: 'distant-vol-half',
        colorAttachments: [{ view: this.distVolView, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } }],
      });
      distVolPass.setPipeline(this.distantVolPipeline);
      distVolPass.setBindGroup(0, this.postDistVolBG, [3 * UNIFORM_ALIGN]);
      distVolPass.draw(3);
      distVolPass.end();
    }

    // 9d. Final Composite to Swapchain
    const swapView = this.context.getCurrentTexture().createView();
    const compPass = encoder.beginRenderPass({
      label: 'post-composite',
      colorAttachments: [{ view: swapView, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } }],
    });
    compPass.setPipeline(this.compositePipeline);
    compPass.setBindGroup(0, this.postCompositeBG, [3 * UNIFORM_ALIGN]);
    compPass.draw(3);
    compPass.end();

    this.device.queue.submit([encoder.finish()]);

    // 10. Update Minimal HUD (~10 Hz to avoid DOM churn)
    this._hudTimer -= dt;
    if (this._hudTimer <= 0 && this.hudVisible) {
      this._hudTimer = 0.10;
      this._updateHud(wx, wy, wz, biomeBlend, celState, effectBlend);
    }
  }

  // Conservative water visibility probe: avoids full-res HDR copy & water pass over purely dry highlands
  _hasPotentialWaterInView(wx, wy, wz, forward, fogEnd, anyWaterChunk) {
    if (anyWaterChunk || wy < SEA_LEVEL + 6.0 || this.caveEnclosureSmooth > 0.15) return true;
    const fLen = Math.hypot(forward[0], forward[2]) || 1.0;
    const fx = forward[0] / fLen;
    const fz = forward[2] / fLen;
    const rx = -fz;
    const rz = fx;
    const seed = this.worldSeed;
    const farDist = Math.min(fogEnd + 25.0, 400.0);
    const midDist = farDist * 0.55;

    // Sample under camera + 6 forward frustum fan points out to horizon
    if (evalMacroHeight(wx, wz, seed).height < SEA_LEVEL + 2.5) return true;
    const probes = [
      [wx + fx * midDist, wz + fz * midDist],
      [wx + fx * farDist, wz + fz * farDist],
      [wx + (fx * 0.64 + rx * 0.77) * midDist, wz + (fz * 0.64 + rz * 0.77) * midDist],
      [wx + (fx * 0.64 - rx * 0.77) * midDist, wz + (fz * 0.64 - rz * 0.77) * midDist],
      [wx + (fx * 0.64 + rx * 0.77) * farDist, wz + (fz * 0.64 + rz * 0.77) * farDist],
      [wx + (fx * 0.64 - rx * 0.77) * farDist, wz + (fz * 0.64 - rz * 0.77) * farDist],
    ];
    for (let i = 0; i < probes.length; i++) {
      if (evalMacroHeight(probes[i][0], probes[i][1], seed).height < SEA_LEVEL + 2.5) {
        return true;
      }
    }
    return false;
  }

  _writePostUniforms(viewProj, camLocal, forward, shaftSteps, celState, renderDistVol = false) {
    // Project active shaft-casting sun/moon direction into screen UV for volumetric god rays
    let sunU = 0.5, sunV = 0.5, sunVis = 0.0;
    const shaftDir = celState.shaftDir;
    if (shaftDir && celState.shaftStrength > 0.01 && shaftDir[1] > -0.02) {
      const sx = camLocal[0] + shaftDir[0] * 1000.0;
      const sy = camLocal[1] + shaftDir[1] * 1000.0;
      const sz = camLocal[2] + shaftDir[2] * 1000.0;
      const cx = viewProj[0] * sx + viewProj[4] * sy + viewProj[8]  * sz + viewProj[12];
      const cy = viewProj[1] * sx + viewProj[5] * sy + viewProj[9]  * sz + viewProj[13];
      const cw = viewProj[3] * sx + viewProj[7] * sy + viewProj[11] * sz + viewProj[15];

      const sunDot = forward[0] * shaftDir[0] + forward[1] * shaftDir[1] + forward[2] * shaftDir[2];
      if (cw > 0.001 && sunDot > 0.15) {
        sunU = (cx / cw) * 0.5 + 0.5;
        sunV = 0.5 - (cy / cw) * 0.5;
        sunVis = Math.max(0.0, Math.min(1.0, (sunDot - 0.15) / 0.55)) * celState.shaftStrength;
      }
    }

    const p = this._postCpu;
    const s0 = 0;
    p[s0 + 0] = 0; p[s0 + 1] = 0; p[s0 + 2] = 1.38; p[s0 + 3] = 0;

    const s1 = (1 * UNIFORM_ALIGN) / 4;
    p[s1 + 0] = 1.15 / this.bloomW; p[s1 + 1] = 0; p[s1 + 2] = 0; p[s1 + 3] = 1;

    const s2 = (2 * UNIFORM_ALIGN) / 4;
    p[s2 + 0] = 0; p[s2 + 1] = 1.15 / this.bloomH; p[s2 + 2] = 0; p[s2 + 3] = 2;
    p[s2 + 4] = sunU; p[s2 + 5] = sunV; p[s2 + 6] = sunVis; p[s2 + 7] = shaftSteps;

    const s3 = (3 * UNIFORM_ALIGN) / 4;
    p[s3 + 0] = 0; p[s3 + 1] = 0; p[s3 + 2] = renderDistVol ? 1.0 : 0.0; p[s3 + 3] = 3;

    this.device.queue.writeBuffer(this.postUniformBuffer, 0, p);
  }

  _updateHud(wx, wy, wz, blend, celState, effectBlend = null) {
    const b0 = REGISTERED_BIOMES[blend.b0];
    const b1 = REGISTERED_BIOMES[blend.b1];
    const transition = blend.w0 < 0.78 && blend.b1 !== blend.b0;

    document.getElementById('hud-biome-dot').style.background = b0.accentColor;
    document.getElementById('hud-biome-name').textContent = transition
      ? `${b0.name} → ${b1.name}`
      : b0.name;
    const effRow = document.getElementById('hud-effect-row');
    if (effRow) {
      if (effectBlend && effectBlend.e0 >= 0 && effectBlend.w0 >= 0.12) {
        const e0 = REGISTERED_EFFECTS[effectBlend.e0];
        const pct = Math.round(effectBlend.w0 * 100);
        document.getElementById('hud-effect-dot').style.background = e0.accentColor;
        let label = `${e0.name} · ${pct}%`;
        if (effectBlend.e1 >= 0 && effectBlend.w1 >= 0.12 && effectBlend.e1 !== effectBlend.e0) {
          const e1 = REGISTERED_EFFECTS[effectBlend.e1];
          label += ` + ${e1.name}`;
        }
        document.getElementById('hud-effect-name').textContent = label;
        effRow.classList.remove('hidden');
      } else {
        effRow.classList.add('hidden');
      }
    }

    const bodies = this.celestialSystem.moons;
    const skyTag = bodies.length === 0
      ? 'Deep Starfield'
      : bodies.map((m) => m.typeLabel).join(' + ');
    document.getElementById('hud-seed').textContent =
      `SEED ${this.worldSeed} · ${celState.phaseLabel} · ${skyTag}`;

    const deg = (((-this.flight.yaw * 180) / Math.PI) % 360 + 360) % 360;
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    const compass = dirs[Math.round(deg / 45) % 8];

    document.getElementById('hud-coords').textContent =
      `X ${Math.round(wx)} m · Z ${Math.round(wz)} m · ALT ${Math.round(wy)} m`;
    document.getElementById('hud-nav').textContent =
      `${compass} ${String(Math.round(deg)).padStart(3, '0')}° · ${Math.round(this.flight.speed)} m/s`;

    document.getElementById('hud-fps').textContent =
      `${Math.round(this.fpsSmooth)} FPS · ${this.frameMsSmooth.toFixed(1)} ms`;
    document.getElementById('hud-pool').textContent =
      `Slots ${this.chunkPool.active.size}/${this.chunkPool.maxSlots} · Recycled ${this.chunkPool.recycledCount}`;
  }
}

const app = new AlienWorldApp();
app.init().catch((err) => {
  console.error('Initialization failed:', err);
  const box = document.getElementById('webgpu-error');
  if (box) {
    box.textContent = `Initialization error: ${err?.message || err}`;
    box.classList.remove('hidden');
  }
});
