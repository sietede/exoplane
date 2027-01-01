// Compute Pass 4: GPU Variable-Rule Prop & Ambient Life Scattering.
// Uses only 5 storage buffers (strictly within WebGPU's guaranteed 8-per-stage default limit).

import { COMMON_WGSL, BIOME_EVAL_WGSL } from './common.wgsl.js';

export const CHUNK_SCATTER_WGSL = /* wgsl */ `
${COMMON_WGSL}

struct ChunkBuildParams {
  chunkCoord: vec4<i32>,  // xyz = integer chunk coord, w = slot index
  extra: vec4<u32>,       // x = worldSeed, y = biomeCount, z = ruleCount, w = effectCount
  scatter: vec4<f32>,     // x = scatterDensityScale, yzw = unused
};

struct SlotCounters {
  vertCount: atomic<u32>,
  instCount: atomic<u32>,
  pad0: u32,
  pad1: u32,
};

@group(0) @binding(0) var<uniform> buildParams: ChunkBuildParams;
@group(0) @binding(1) var<storage, read> biomes: array<BiomeGpuData>;
@group(0) @binding(2) var<storage, read> scatterRules: array<ScatterRuleGpu>;
@group(0) @binding(3) var<storage, read> vertexPool: array<TerrainVertex>;
@group(0) @binding(4) var<storage, read_write> slotCounters: array<SlotCounters>;
@group(0) @binding(5) var<storage, read_write> slotInstances: array<InstanceGpuData>;
@group(0) @binding(6) var<storage, read> effects: array<EffectGpuData>;

${BIOME_EVAL_WGSL}

@compute @workgroup_size(64)
fn scatterProps(@builtin(global_invocation_id) gid: vec3<u32>) {
  let slot = u32(buildParams.chunkCoord.w);
  let totalVerts = min(atomicLoad(&slotCounters[slot].vertCount), MAX_VERTS_PER_SLOT);
  let vIdx = gid.x;
  if (vIdx >= totalVerts) {
    return;
  }

  let v = vertexPool[slot * MAX_VERTS_PER_SLOT + vIdx];
  let pos = v.posAndAO.xyz;
  if (pos.x >= CHUNK_WORLD_SIZE || pos.y >= CHUNK_WORLD_SIZE || pos.z >= CHUNK_WORLD_SIZE) {
    return;
  }

  let nrm = unpackNormalOct(v.packedData.x);
  let seed = buildParams.extra.x;
  let biomeCount = buildParams.extra.y;
  let effectCount = buildParams.extra.w;
  if (biomeCount == 0u) {
    return;
  }

  let densityScale = buildParams.scatter.x;
  let vx = buildParams.chunkCoord.x * i32(CHUNK_VOXELS) + i32(floor(pos.x / VOXEL_SIZE));
  let vy = buildParams.chunkCoord.y * i32(CHUNK_VOXELS) + i32(floor(pos.y / VOXEL_SIZE));
  let vz = buildParams.chunkCoord.z * i32(CHUNK_VOXELS) + i32(floor(pos.z / VOXEL_SIZE));

  // World-space coordinates for clumping, biome blending & sea-level habitat filtering
  let wxM = f32(buildParams.chunkCoord.x) * CHUNK_WORLD_SIZE + pos.x;
  let wyM = f32(buildParams.chunkCoord.y) * CHUNK_WORLD_SIZE + pos.y;
  let wzM = f32(buildParams.chunkCoord.z) * CHUNK_WORLD_SIZE + pos.z;
  let groveRaw = fbm2D(wxM * 0.026, wzM * 0.026, seed ^ 0x8F3A1123u, 2);
  let groveMask = smoothstep(-0.18, 0.52, groveRaw);
  let clumpMult = 0.08 + groveMask * 1.65;

  // Probabilistic 4-way biome pick directly from baked vertex biome blend (zero redundant Voronoi!)
  let pIds = v.packedData.y;
  let pWts = v.packedData.z;
  let w0 = f32(pWts & 0xFFu) * (1.0 / 255.0);
  let w1 = f32((pWts >> 8u) & 0xFFu) * (1.0 / 255.0);
  let w2 = f32((pWts >> 16u) & 0xFFu) * (1.0 / 255.0);
  let w3 = max(0.0, 1.0 - w0 - w1 - w2);
  let invW = 1.0 / max(w0 + w1 + w2 + w3, 1e-5);
  let bRoll = hashToFloat01(hash3i(vx, vy, vz, seed ^ 0x6C8E9CF5u));
  var chosenB = pIds & 0xFFu;
  if (bRoll > w0 * invW) {
    if (bRoll <= (w0 + w1) * invW) {
      chosenB = (pIds >> 8u) & 0xFFu;
    } else if (bRoll <= (w0 + w1 + w2) * invW) {
      chosenB = (pIds >> 16u) & 0xFFu;
    } else {
      chosenB = (pIds >> 24u) & 0xFFu;
    }
  }
  chosenB = min(chosenB, biomeCount - 1u);

  // Unpack pre-baked biome-independent regional effects from v.packedData.w
  let pEff = v.packedData.w;
  var effId0: u32 = 0u;
  var effW0: f32 = 0.0;
  var effId1: u32 = 0u;
  var effW1: f32 = 0.0;
  var floraSuppress: f32 = 0.0;
  var gravWeight: f32 = 0.0;
  if (effectCount > 0u && pEff != 0u) {
    effId0 = pEff & 0xFFu;
    effW0 = f32((pEff >> 8u) & 0xFFu) * (1.0 / 255.0);
    effId1 = (pEff >> 16u) & 0xFFu;
    effW1 = f32((pEff >> 24u) & 0xFFu) * (1.0 / 255.0);
    if (effId0 > 0u && effW0 > 0.01) {
      let e0 = effects[min(effId0 - 1u, effectCount - 1u)];
      floraSuppress = floraSuppress + e0.shape.y * effW0;
      gravWeight = gravWeight + f32((e0.meta0.z >> 24u) & 0xFFu) * (1.0 / 255.0) * effW0;
    }
    if (effId1 > 0u && effW1 > 0.01) {
      let e1 = effects[min(effId1 - 1u, effectCount - 1u)];
      floraSuppress = floraSuppress + e1.shape.y * effW1;
      gravWeight = gravWeight + f32((e1.meta0.z >> 24u) & 0xFFu) * (1.0 / 255.0) * effW1;
    }
    floraSuppress = clamp(floraSuppress, 0.0, 0.92);
    gravWeight = clamp(gravWeight, 0.0, 1.0);
  }
  let caveFactor = f32((pWts >> 24u) & 0xFFu) * (1.0 / 255.0);
  let gravT = smoothstep(0.06, 0.72, gravWeight);

  let h0 = hash3i(vx, vy, vz, seed ^ 0x5A17C3E9u);
  let r0 = hashToFloat01(h0);
  let bio = biomes[chosenB];
  let wantGround = nrm.y > 0.54;
  let wantCeil = nrm.y < -0.45;

  // 0. Regional Effect Surface Props & Ambient Particles (biome-independent overlays)
  if (effectCount > 0u && pEff != 0u) {
    let hEff = hash3i(vx, vy, vz, seed ^ 0x4A91E723u);
    let pickSecond = (effId1 > 0u && effW1 > 0.04) && (hashToFloat01(hEff) < effW1 / max(effW0 + effW1, 1e-4));
    let chosenEffP1 = select(effId0, effId1, pickSecond);
    let chosenEffW = select(effW0, effW1, pickSecond);

    if (chosenEffP1 > 0u && chosenEffW > 0.05) {
      let eff = effects[min(chosenEffP1 - 1u, effectCount - 1u)];

      // 0a. Fixed Anomaly Surface Props (ichor blisters, dripping slime; also float if overlapping Grav-Shear)
      let epStart = eff.meta0.y;
      let epCount = eff.meta0.z & 0xFFFFu;
      if ((wantGround || wantCeil) && epCount > 0u) {
        let rulePick = epStart + (pcg32(hEff ^ 0x2F4C6E8Au) % epCount);
        let rule = scatterRules[rulePick];
        let mode = rule.ruleMeta.y;
        let modeOk =
          (wantGround && mode == 0u && wyM >= SEA_LEVEL - 0.3) ||
          (wantCeil && mode == 1u && wyM >= SEA_LEVEL + 0.5);
        let rEp = hashToFloat01(pcg32(hEff ^ 0x91A3B5C7u));
        if (modeOk && rEp < rule.params.x * 0.14 * densityScale * chosenEffW * (0.35 + groveMask * 1.15)) {
          let iSlot = atomicAdd(&slotCounters[slot].instCount, 1u);
          if (iSlot < MAX_INSTANCES_PER_SLOT) {
            let h1 = pcg32(hEff ^ 0x55AA33CCu);
            let h2 = pcg32(h1 ^ 0x77119933u);
            let szT = pow(max(1e-5, hashToFloat01(h1)), 1.25);
            let scale = mix(rule.params.y * 0.82, rule.params.z * 1.12, szT) * (0.65 + 0.35 * chosenEffW);
            let yaw = hashToFloat01(h2) * 6.2831853;
            var pitchOrSpeed = (hashToFloat01(pcg32(h1 ^ 0x3C3Cu)) - 0.5) * 0.30;
            let phase = hashToFloat01(pcg32(h2 ^ 0x9933u)) * 6.2831853;
            let col = mix(rule.colorA.rgb, rule.colorB.rgb, hashToFloat01(pcg32(h2)));
            let meshId = rule.ruleMeta.x;
            var animMode = rule.ruleMeta.z;
            var orbitR: u32 = 0u;
            var spawnPos = pos - nrm * 0.28;
            var glowVal = rule.params.w;

            let effLiftRoll = hashToFloat01(pcg32(hEff ^ 0xA1B2C3D4u));
            if (gravWeight > 0.06 && gravT > effLiftRoll * 0.42) {
              let hLift = hashToFloat01(pcg32(h1 ^ 0x2222u));
              let caveDamp = mix(1.0, 0.20, smoothstep(0.12, 0.48, caveFactor));
              var liftH: f32 = 0.0;
              if (mode == 1u) {
                liftH = 1.2 + hLift * (2.6 * gravT);
                spawnPos = vec3<f32>(pos.x, pos.y - liftH, pos.z);
              } else {
                liftH = (mix(2.2, 5.5, gravT) + pow(max(1e-5, hLift), 0.85) * mix(6.0, 28.0, gravT)) * caveDamp;
                spawnPos = vec3<f32>(pos.x, pos.y + liftH, pos.z);
              }
              animMode = 12u;
              let bobMeters = clamp(min(liftH * 0.26, mix(0.85, 3.2, gravT)), 0.45, 3.2);
              orbitR = u32(clamp(round(bobMeters * 2.0), 1.0, 8.0));
              pitchOrSpeed = mix(0.30, 0.66, hashToFloat01(pcg32(h2 ^ 0x55AAu)));
              glowVal = glowVal + 0.18 * gravT;
            }

            let packedMeta = (meshId & 0xFFu) | ((animMode & 0xFFu) << 8u) | ((orbitR & 0xFFu) << 16u);
            slotInstances[slot * MAX_INSTANCES_PER_SLOT + iSlot] = InstanceGpuData(
              vec4<f32>(spawnPos, scale),
              vec4<f32>(yaw, pitchOrSpeed, phase, bitcast<f32>(packedMeta)),
              vec4<f32>(col, glowVal)
            );
          }
          return;
        }
      }

      // 0b. Effect Ambient Particles & Storm Sprites (works over land AND ocean)
      let eaStart = eff.meta0.w & 0xFFFFu;
      let eaCount = (eff.meta0.w >> 16u) & 0xFFFFu;
      if (nrm.y > 0.28 && eaCount > 0u) {
        let hEa = pcg32(hEff ^ 0x61C88647u);
        let rulePick = eaStart + (hEa % eaCount);
        let rule = scatterRules[rulePick];
        let rEa = hashToFloat01(pcg32(hEa));
        let eaAnimMode = rule.ruleMeta.z;
        let eaDensityMult = select(0.085, 0.19, eaAnimMode == 11u);
        if (rEa < rule.params.x * eaDensityMult * densityScale * chosenEffW) {
          let iSlot = atomicAdd(&slotCounters[slot].instCount, 1u);
          if (iSlot < MAX_INSTANCES_PER_SLOT) {
            let h1 = pcg32(hEa ^ 0x13572468u);
            let h2 = pcg32(h1 ^ 0x86427531u);
            let animMode = eaAnimMode;
            let scale = mix(rule.params.y, rule.params.z, pow(max(1e-5, hashToFloat01(h1)), 1.25));
            let yaw = hashToFloat01(h2) * 6.2831853;
            let speed = rule.colorA.w;
            let orbitR = u32(clamp(rule.colorB.w, 0.0, 255.0));

            let clearFloor = max(wyM, SEA_LEVEL + 1.5);
            let minLift = select(5.0, 2.0, animMode == 11u);
            let liftSpan = select(select(28.0, 34.0, animMode == 13u), 64.0, animMode == 11u);
            let lift = minLift + hashToFloat01(pcg32(h1 ^ 0x2222u)) * liftSpan;
            let spawnY = (clearFloor + lift) - f32(buildParams.chunkCoord.y) * CHUNK_WORLD_SIZE;

            let col = mix(rule.colorA.rgb, rule.colorB.rgb, hashToFloat01(pcg32(h2)));
            let meshId = rule.ruleMeta.x;
            let packedMeta = (meshId & 0xFFu) | ((animMode & 0xFFu) << 8u) | ((orbitR & 0xFFu) << 16u);
            slotInstances[slot * MAX_INSTANCES_PER_SLOT + iSlot] = InstanceGpuData(
              vec4<f32>(pos.x, spawnY, pos.z, scale),
              vec4<f32>(yaw, speed, hashToFloat01(hEa) * 6.2831853, bitcast<f32>(packedMeta)),
              vec4<f32>(col, rule.params.w)
            );
          }
          return;
        }
      }
    }
  }

  // 1. Surface props (ground/shore, ceiling, or submerged reef) via niche-grouped deterministic ecology
  let isRegionMode = buildParams.scatter.y > 0.5;
  var regionKey: u32 = seed;
  var hasRegionKey: bool = false;
  let biomeFloraScale = 1.0 - floraSuppress;

  let isSubmergedVert = wantGround && wyM < SEA_LEVEL - 0.6 && wyM > SEA_LEVEL - 18.0;
  let isDryGroundVert = wantGround && wyM >= SEA_LEVEL - 0.5;
  let isCeilVert = wantCeil && wyM >= SEA_LEVEL + 0.5;

  var propNiche: u32 = 0u;
  var propSalt: u32 = 0x1B873593u;
  var isSubNiche: bool = false;
  if (isDryGroundVert) {
    propNiche = bio.niche0.x;
    propSalt = 0x1B873593u;
  } else if (isCeilVert) {
    propNiche = bio.niche0.y;
    propSalt = 0x85EBCA6Bu;
  } else if (isSubmergedVert) {
    propNiche = bio.niche0.z;
    propSalt = 0xC2B2AE35u;
    isSubNiche = true;
  }

  let nichePropCount = (propNiche >> 16u) & 0xFFu;
  // Fast upper-bound pre-filter avoids Voronoi cell hash on ~88% of vertices in Per-Region mode!
  let effFloraScale = select(biomeFloraScale, 1.0, isSubNiche);
  let maxPropProb = 0.13 * densityScale * clumpMult * effFloraScale;
  if (nichePropCount > 0u && r0 < maxPropProb) {
    if (isRegionMode && !hasRegionKey) {
      regionKey = evalPrimaryBiomeCellHash(wxM, wzM, seed);
      hasRegionKey = true;
    }
    let hPick = hash3i(vx, vy, vz, seed ^ 0x1F2E3D4Cu);
    let rulePick = pickNicheRuleIndex(propNiche, bio.meta0.x, propSalt, regionKey, hPick, isRegionMode);
    let rule = scatterRules[rulePick];
    let mode = rule.ruleMeta.y;
    let modeOk =
      (isDryGroundVert && (mode == 0u || mode == 4u)) ||
      (isCeilVert && mode == 1u) ||
      (isSubmergedVert && mode == 3u);
    if (modeOk && r0 < rule.params.x * 0.12 * densityScale * clumpMult * effFloraScale) {
      let iSlot = atomicAdd(&slotCounters[slot].instCount, 1u);
      if (iSlot < MAX_INSTANCES_PER_SLOT) {
        let h1 = hash3i(vx, vy, vz, seed ^ 0x99887766u);
        let h2 = hash3i(vx, vy, vz, seed ^ 0x44332211u);
        // Skewed size distribution: many small/medium props + occasional dramatic hero formations
        let szT = pow(max(1e-5, hashToFloat01(h1)), 1.35);
        var scale = mix(rule.params.y * 0.8, rule.params.z * 1.15, szT);
        let liftRoll = hashToFloat01(pcg32(h0 ^ 0xA1B2C3D4u));
        let isLevitating = gravWeight > 0.06 && (gravT > liftRoll * 0.42);
        if (mode == 3u && !isLevitating) {
          // Keep tall submerged kelp & reef props cleanly beneath the water surface
          let subClearance = max(0.32, (SEA_LEVEL - wyM - 0.95) / 4.0);
          scale = min(scale, subClearance);
        }
        let yaw = hashToFloat01(h2) * 6.2831853;
        var pitchOrSpeed = (hashToFloat01(pcg32(h0 ^ 0x3C3Cu)) - 0.5) * 0.34;
        let phase = hashToFloat01(pcg32(h1)) * 6.2831853;
        let col = mix(rule.colorA.rgb, rule.colorB.rgb, hashToFloat01(pcg32(h2)));
        let meshId = rule.ruleMeta.x;
        var animMode = rule.ruleMeta.z;
        var orbitR: u32 = 0u;
        var spawnPos = pos - nrm * 0.34;
        var glowVal = rule.params.w;

        if (isLevitating) {
          let hLift = hashToFloat01(pcg32(h1 ^ 0x2222u));
          let caveDamp = mix(1.0, 0.20, smoothstep(0.12, 0.48, caveFactor));
          var liftH: f32 = 0.0;
          if (isCeilVert) {
            // Detach cave ceiling flora & icicles downward into open cavern air
            liftH = 1.2 + hLift * (2.6 * gravT);
            spawnPos = vec3<f32>(pos.x, pos.y - liftH, pos.z);
          } else if (isSubmergedVert) {
            // Pull shallow reef kelp, coral & vents out of the water into the anti-gravity sky
            let clearFloor = max(wyM, SEA_LEVEL + 1.2);
            liftH = mix(2.0, 5.0, gravT) + pow(max(1e-5, hLift), 0.9) * mix(5.5, 26.0, gravT);
            let spawnY = (clearFloor + liftH) - f32(buildParams.chunkCoord.y) * CHUNK_WORLD_SIZE;
            spawnPos = vec3<f32>(pos.x, spawnY, pos.z);
          } else {
            // Lift native ground & shore flora, crystals, pillars and formations mid-air
            liftH = (mix(2.2, 5.5, gravT) + pow(max(1e-5, hLift), 0.85) * mix(6.0, 32.0, gravT)) * caveDamp;
            spawnPos = vec3<f32>(pos.x, pos.y + liftH, pos.z);
          }
          animMode = 12u; // ANIM_MODE.GRAV_FLOAT
          let bobMeters = clamp(min(liftH * 0.26, mix(0.85, 3.2, gravT)), 0.45, 3.2);
          orbitR = u32(clamp(round(bobMeters * 2.0), 1.0, 8.0));
          pitchOrSpeed = mix(0.30, 0.66, hashToFloat01(pcg32(h2 ^ 0x55AAu)));
          glowVal = glowVal + 0.18 * gravT;
        }

        let packedMeta = (meshId & 0xFFu) | ((animMode & 0xFFu) << 8u) | ((orbitR & 0xFFu) << 16u);
        slotInstances[slot * MAX_INSTANCES_PER_SLOT + iSlot] = InstanceGpuData(
          vec4<f32>(spawnPos, scale),
          vec4<f32>(yaw, pitchOrSpeed, phase, bitcast<f32>(packedMeta)),
          vec4<f32>(col, glowVal)
        );
      }
      return;
    }
  }

  // 2. Ambient moving creatures & spores (airborne critters, underwater swimmers, or atmospheric motes)
  if (nrm.y > 0.35) {
    let airNiche = bio.niche0.w;
    let waterNiche = bio.niche1.x;
    let moteNiche = bio.niche1.y;
    let airCount = (airNiche >> 16u) & 0xFFu;
    let waterCount = (waterNiche >> 16u) & 0xFFu;
    let moteCount = (moteNiche >> 16u) & 0xFFu;

    let hAmb = hash3i(vx, vy, vz, seed ^ 0x71B3D5F7u);
    let rAmb = hashToFloat01(pcg32(hAmb));
    // Fast upper-bound pre-filter avoids Voronoi cell hash on >96% of vertices!
    if (rAmb < 0.032 * densityScale) {
      let inWaterZone = wyM < SEA_LEVEL - 3.5 && wyM > SEA_LEVEL - 22.0;
      let laneRoll = hashToFloat01(pcg32(hAmb ^ 0x294A6B8Cu));

      var chosenNiche: u32 = 0u;
      var chosenSalt: u32 = 0x27D4EB2Fu;
      var isWaterPick: bool = false;
      var laneScale: f32 = 1.0;

      if (inWaterZone && waterCount > 0u && laneRoll < 0.45) {
        chosenNiche = waterNiche;
        chosenSalt = 0x165667B1u;
        isWaterPick = true;
        laneScale = 0.068;
      } else if (moteCount > 0u && (airCount == 0u || laneRoll >= 0.52)) {
        chosenNiche = moteNiche;
        chosenSalt = 0x9E3779B9u;
        laneScale = 0.055;
      } else if (airCount > 0u) {
        chosenNiche = airNiche;
        chosenSalt = 0x27D4EB2Fu;
        laneScale = 0.055;
      }

      let activeCount = (chosenNiche >> 16u) & 0xFFu;
      if (activeCount > 0u) {
        if (isRegionMode && !hasRegionKey) {
          regionKey = evalPrimaryBiomeCellHash(wxM, wzM, seed);
          hasRegionKey = true;
        }
        let rulePick = pickNicheRuleIndex(chosenNiche, bio.meta0.x, chosenSalt, regionKey, hAmb, isRegionMode);
        let rule = scatterRules[rulePick];
        let isWaterHabit = isWaterPick || ((rule.ruleMeta.w & 2u) != 0u);
        if (rAmb < rule.params.x * laneScale * densityScale) {
          let h1 = pcg32(hAmb ^ 0x13572468u);
          let h2 = pcg32(h1 ^ 0x86427531u);
          var validSpawn = true;
          var spawnY = pos.y;
          if (isWaterHabit) {
            // Spawn glowing pelagic swimmers & medusas in open shallow/mid water visible from above the surface
            let waterDepth = SEA_LEVEL - wyM;
            if (waterDepth < 3.5 || waterDepth > 22.0) {
              validSpawn = false;
            } else {
              let swimR = max(5.0, clamp(rule.colorB.w, 0.0, 255.0)) * 0.72;
              let blP = evalBiomeBlend(wxM + swimR, wzM, seed, biomeCount);
              let hP1 = evalMacroHeightWithParams(wxM + swimR, wzM, blendTerrain(blP), seed);
              let blM = evalBiomeBlend(wxM - swimR, wzM, seed, biomeCount);
              let hP2 = evalMacroHeightWithParams(wxM - swimR, wzM, blendTerrain(blM), seed);
              let blZ1 = evalBiomeBlend(wxM, wzM + swimR, seed, biomeCount);
              let hP3 = evalMacroHeightWithParams(wxM, wzM + swimR, blendTerrain(blZ1), seed);
              let blZ2 = evalBiomeBlend(wxM, wzM - swimR, seed, biomeCount);
              let hP4 = evalMacroHeightWithParams(wxM, wzM - swimR, blendTerrain(blZ2), seed);
              let maxFloor = max(wyM, max(max(hP1, hP2), max(hP3, hP4)));
              if (maxFloor > SEA_LEVEL - 2.6) {
                validSpawn = false;
              } else {
                let safeWaterDepth = SEA_LEVEL - maxFloor;
                let depthFrac = 0.22 + hashToFloat01(pcg32(h1 ^ 0x2222u)) * 0.45;
                let targetWorldY = min(SEA_LEVEL - 1.6, maxFloor + safeWaterDepth * depthFrac);
                spawnY = targetWorldY - f32(buildParams.chunkCoord.y) * CHUNK_WORLD_SIZE;
              }
            }
          } else {
            // Keep airborne ambient life cleanly above both terrain slopes across its entire orbit ring and ocean surface
            let orbitR = clamp(rule.colorB.w, 0.0, 255.0);
            var clearFloor = max(wyM, SEA_LEVEL + 1.5);
            if (orbitR >= 8.0) {
              let rChk = orbitR;
              let h1 = evalMacroHeightWithParams(wxM + rChk, wzM, blendTerrain(evalBiomeBlend(wxM + rChk, wzM, seed, biomeCount)), seed);
              let h2 = evalMacroHeightWithParams(wxM - rChk, wzM, blendTerrain(evalBiomeBlend(wxM - rChk, wzM, seed, biomeCount)), seed);
              let h3 = evalMacroHeightWithParams(wxM, wzM + rChk, blendTerrain(evalBiomeBlend(wxM, wzM + rChk, seed, biomeCount)), seed);
              let h4 = evalMacroHeightWithParams(wxM, wzM - rChk, blendTerrain(evalBiomeBlend(wxM, wzM - rChk, seed, biomeCount)), seed);
              clearFloor = max(clearFloor, max(max(h1, h2), max(h3, h4)) + 4.0);
            }
            let minLift = 5.5 + min(14.0, orbitR * 0.45);
            let lift = minLift + hashToFloat01(pcg32(h1 ^ 0x2222u)) * 16.0;
            spawnY = (clearFloor + lift) - f32(buildParams.chunkCoord.y) * CHUNK_WORLD_SIZE;
          }

          if (validSpawn) {
            let iSlot = atomicAdd(&slotCounters[slot].instCount, 1u);
            if (iSlot < MAX_INSTANCES_PER_SLOT) {
              let scale = mix(rule.params.y, rule.params.z, hashToFloat01(h1));
              let yaw = hashToFloat01(h2) * 6.2831853;
              let speed = rule.colorA.w;
              let orbitR = u32(clamp(rule.colorB.w, 0.0, 255.0));
              let col = mix(rule.colorA.rgb, rule.colorB.rgb, hashToFloat01(pcg32(h2)));
              let meshId = rule.ruleMeta.x;
              let animMode = rule.ruleMeta.z;
              let packedMeta = (meshId & 0xFFu) | ((animMode & 0xFFu) << 8u) | ((orbitR & 0xFFu) << 16u);

              let spawnPos = vec3<f32>(pos.x, spawnY, pos.z);
              slotInstances[slot * MAX_INSTANCES_PER_SLOT + iSlot] = InstanceGpuData(
                vec4<f32>(spawnPos, scale),
                vec4<f32>(yaw, speed, hashToFloat01(h0) * 6.2831853, bitcast<f32>(packedMeta)),
                vec4<f32>(col, rule.params.w)
              );
            }
          }
        }
      }
    }
  }
}
`;
