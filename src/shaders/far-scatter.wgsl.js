// GPU Compute Shader for Forward-Cone 2D Far-Terrain Flora, Anomaly & Airborne Creature Scattering.
// Evaluates a jittered 16x16 grid per 64x64 m tile directly on the 2.5D macro heightfield using
// identical biome blending, grove clumping, and fixed anomaly rules as chunk-scatter.wgsl.js,
// populating distant hillsides and skies out to 2x distance with seamless voxel-handoff continuity.

import { COMMON_WGSL, BIOME_EVAL_WGSL, EFFECT_EVAL_WGSL } from './common.wgsl.js';

export const FAR_SCATTER_WGSL = /* wgsl */ `
${COMMON_WGSL}

struct FarScatterBuildParams {
  tileCoord: vec4<i32>,   // x = tileX, y = tileZ, z = slot index, w = unused
  extra: vec4<u32>,       // x = worldSeed, y = biomeCount, z = ruleCount, w = effectCount
  scatter: vec4<f32>,     // x = scatterDensityScale, yzw = unused
};

// Matches SlotCountersRead layout in cull-instances.wgsl.js (instCount at u32 offset 1)
struct FarTileCounters {
  padVert: u32,
  instCount: atomic<u32>,
  pad0: u32,
  pad1: u32,
};

@group(0) @binding(0) var<uniform> farBuild: FarScatterBuildParams;
@group(0) @binding(1) var<storage, read> biomes: array<BiomeGpuData>;
@group(0) @binding(2) var<storage, read> scatterRules: array<ScatterRuleGpu>;
@group(0) @binding(3) var<storage, read> effects: array<EffectGpuData>;
@group(0) @binding(4) var<storage, read_write> tileCounters: array<FarTileCounters>;
@group(0) @binding(5) var<storage, read_write> tileInstances: array<InstanceGpuData>;

${BIOME_EVAL_WGSL}
${EFFECT_EVAL_WGSL}

@compute @workgroup_size(8, 8, 1)
fn scatterFarTile(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= FAR_SCATTER_GRID || gid.y >= FAR_SCATTER_GRID) {
    return;
  }

  let slot = u32(farBuild.tileCoord.z);
  let seed = farBuild.extra.x;
  let biomeCount = farBuild.extra.y;
  let effectCount = farBuild.extra.w;
  if (biomeCount == 0u) {
    return;
  }

  let densityScale = farBuild.scatter.x;
  let cellStep = FAR_SCATTER_TILE_SIZE / f32(FAR_SCATTER_GRID);

  let tx = farBuild.tileCoord.x;
  let tz = farBuild.tileCoord.y;
  let gx = tx * i32(FAR_SCATTER_GRID) + i32(gid.x);
  let gz = tz * i32(FAR_SCATTER_GRID) + i32(gid.y);

  let hPos = hash2i(gx, gz, seed ^ 0x4E2B7D91u);
  let jx = hashToFloat01(hPos);
  let jz = hashToFloat01(pcg32(hPos ^ 0x93C1A75Bu));

  let localX = (f32(gid.x) + 0.12 + jx * 0.76) * cellStep;
  let localZ = (f32(gid.y) + 0.12 + jz * 0.76) * cellStep;
  let wx = f32(tx) * FAR_SCATTER_TILE_SIZE + localX;
  let wz = f32(tz) * FAR_SCATTER_TILE_SIZE + localZ;

  // Evaluate 4-way biome blend & macro terrain height/normal matching far-terrain.wgsl.js
  let bl = evalBiomeBlend(wx, wz, seed, biomeCount);
  let tp = blendTerrain(bl);
  let macroH = evalMacroHeightWithParams(wx, wz, tp, seed);

  let eps: f32 = 6.0;
  let hL = evalMacroHeightWithParams(wx - eps, wz, tp, seed);
  let hR = evalMacroHeightWithParams(wx + eps, wz, tp, seed);
  let hD = evalMacroHeightWithParams(wx, wz - eps, tp, seed);
  let hU = evalMacroHeightWithParams(wx, wz + eps, tp, seed);
  let nrm = normalize(vec3<f32>(hL - hR, 2.0 * eps, hD - hU));

  // Identical world-space grove clumping field to chunk-scatter.wgsl.js for seamless forest alignment
  let groveRaw = fbm2D(wx * 0.026, wz * 0.026, seed ^ 0x8F3A1123u, 2);
  let groveMask = smoothstep(-0.18, 0.52, groveRaw);
  let clumpMult = 0.08 + groveMask * 1.65;

  // Probabilistic 4-way biome pick matching chunk-scatter.wgsl.js
  let invW = 1.0 / max(bl.w0 + bl.w1 + bl.w2 + bl.w3, 1e-5);
  let bRoll = hashToFloat01(hash2i(gx, gz, seed ^ 0x6C8E9CF5u));
  var chosenB = bl.b0;
  if (bRoll > bl.w0 * invW) {
    if (bRoll <= (bl.w0 + bl.w1) * invW) {
      chosenB = bl.b1;
    } else if (bRoll <= (bl.w0 + bl.w1 + bl.w2) * invW) {
      chosenB = bl.b2;
    } else {
      chosenB = bl.b3;
    }
  }
  chosenB = min(chosenB, biomeCount - 1u);
  let bio = biomes[chosenB];

  // Evaluate Fixed Regional Anomalies (Ichor Bloom blisters / flora suppression, Grav-Shear native levitation)
  var pEff: u32 = 0u;
  var effId0: u32 = 0u;
  var effW0: f32 = 0.0;
  var effId1: u32 = 0u;
  var effW1: f32 = 0.0;
  var floraSuppress: f32 = 0.0;
  var gravWeight: f32 = 0.0;
  if (effectCount > 0u) {
    pEff = evalStaticEffectBlendPacked(wx, wz, seed, effectCount);
    if (pEff != 0u) {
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
  }
  let gravT = smoothstep(0.06, 0.72, gravWeight);

  let h0 = hash2i(gx, gz, seed ^ 0x5A17C3E9u);
  let r0 = hashToFloat01(h0);
  let wantGround = nrm.y > 0.54 && macroH >= SEA_LEVEL + 0.15;

  // Flags in top byte of packedMeta: bit 1 (2u) = isFarTile, bit 2 (4u) = isFarGround, bits 3..7 = tileFade (31 = 1.0)
  let farGroundFlags: u32 = 2u | 4u | (31u << 3u);
  let farAirFlags: u32 = 2u | (31u << 3u);

  // 0. Regional Anomaly Surface Props (ichor blisters; also float if overlapping Grav-Shear)
  if (effectCount > 0u && pEff != 0u) {
    let hEff = hash2i(gx, gz, seed ^ 0x4A91E723u);
    let pickSecond = (effId1 > 0u && effW1 > 0.04) && (hashToFloat01(hEff) < effW1 / max(effW0 + effW1, 1e-4));
    let chosenEffP1 = select(effId0, effId1, pickSecond);
    let chosenEffW = select(effW0, effW1, pickSecond);

    if (chosenEffP1 > 0u && chosenEffW > 0.05) {
      let eff = effects[min(chosenEffP1 - 1u, effectCount - 1u)];

      let epStart = eff.meta0.y;
      let epCount = eff.meta0.z & 0xFFFFu;
      if (wantGround && epCount > 0u) {
        let rulePick = epStart + (pcg32(hEff ^ 0x2F4C6E8Au) % epCount);
        let rule = scatterRules[rulePick];
        let mode = rule.ruleMeta.y;
        let rEp = hashToFloat01(pcg32(hEff ^ 0x91A3B5C7u));
        if (mode == 0u && rEp < rule.params.x * 0.72 * densityScale * chosenEffW * (0.35 + groveMask * 1.15)) {
          let iSlot = atomicAdd(&tileCounters[slot].instCount, 1u);
          if (iSlot < MAX_FAR_INSTANCES_PER_TILE) {
            let h1 = pcg32(hEff ^ 0x55AA33CCu);
            let h2 = pcg32(h1 ^ 0x77119933u);
            let szT = pow(max(1e-5, hashToFloat01(h1)), 1.05);
            let scale = mix(rule.params.y * 0.90, rule.params.z * 1.18, szT) * (0.65 + 0.35 * chosenEffW);
            let yaw = hashToFloat01(h2) * 6.2831853;
            var pitchOrSpeed = (hashToFloat01(pcg32(h1 ^ 0x3C3Cu)) - 0.5) * 0.28;
            let phase = hashToFloat01(pcg32(h2 ^ 0x9933u)) * 6.2831853;
            let col = mix(rule.colorA.rgb, rule.colorB.rgb, hashToFloat01(pcg32(h2)));
            let meshId = rule.ruleMeta.x;
            var animMode = rule.ruleMeta.z;
            var orbitR: u32 = 0u;
            var flags: u32 = farGroundFlags;
            var spawnY: f32 = macroH - 0.55;
            var glowVal = rule.params.w;

            let effLiftRoll = hashToFloat01(pcg32(hEff ^ 0xA1B2C3D4u));
            if (gravWeight > 0.06 && gravT > effLiftRoll * 0.42) {
              let hLift = hashToFloat01(pcg32(h1 ^ 0x2222u));
              let liftH = mix(2.2, 5.5, gravT) + pow(max(1e-5, hLift), 0.85) * mix(6.0, 28.0, gravT);
              spawnY = macroH + liftH;
              animMode = 12u;
              let bobMeters = clamp(min(liftH * 0.26, mix(0.85, 3.2, gravT)), 0.45, 3.2);
              orbitR = u32(clamp(round(bobMeters * 2.0), 1.0, 8.0));
              pitchOrSpeed = mix(0.30, 0.66, hashToFloat01(pcg32(h2 ^ 0x55AAu)));
              flags = farAirFlags;
              glowVal = glowVal + 0.18 * gravT;
            }

            let packedMeta = (meshId & 0xFFu) | ((animMode & 0xFFu) << 8u) | ((orbitR & 0xFFu) << 16u) | (flags << 24u);
            tileInstances[slot * MAX_FAR_INSTANCES_PER_TILE + iSlot] = InstanceGpuData(
              vec4<f32>(localX, spawnY, localZ, scale),
              vec4<f32>(yaw, pitchOrSpeed, phase, bitcast<f32>(packedMeta)),
              vec4<f32>(col, glowVal)
            );
          }
          return;
        }
      }
    }
  }

  // 1. Biome Ground & Shore Flora / Crystals / Vents / Spires (plus levitated shallow reef flora in Grav-Shear rifts)
  let isRegionMode = farBuild.scatter.y > 0.5;
  var regionKey: u32 = seed;
  var hasRegionKey: bool = false;
  let biomeFloraScale = 1.0 - floraSuppress;

  let isSubmergedFar = !wantGround && gravWeight > 0.06 && nrm.y > 0.54 && macroH < SEA_LEVEL - 0.6 && macroH > SEA_LEVEL - 18.0;
  let propNiche = select(bio.niche0.x, bio.niche0.z, isSubmergedFar);
  let propSalt = select(0x1B873593u, 0xC2B2AE35u, isSubmergedFar);
  let propCount = (propNiche >> 16u) & 0xFFu;
  let effFloraScale = select(biomeFloraScale, 1.0, isSubmergedFar);
  if ((wantGround || isSubmergedFar) && propCount > 0u && r0 < 0.72 * densityScale * clumpMult * effFloraScale) {
    let liftRoll = hashToFloat01(pcg32(h0 ^ 0xA1B2C3D4u));
    let isLevitating = gravWeight > 0.06 && (gravT > liftRoll * 0.42);
    if (!isSubmergedFar || isLevitating) {
      if (isRegionMode && !hasRegionKey) {
        regionKey = evalPrimaryBiomeCellHash(wx, wz, seed);
        hasRegionKey = true;
      }
      let hPick = hash2i(gx, gz, seed ^ 0x1F2E3D4Cu);
      let rulePick = pickNicheRuleIndex(propNiche, bio.meta0.x, propSalt, regionKey, hPick, isRegionMode);
      let rule = scatterRules[rulePick];
      let mode = rule.ruleMeta.y;
      let modeOk = select((mode == 0u || mode == 4u), mode == 3u, isSubmergedFar);
      if (modeOk && r0 < rule.params.x * 0.66 * densityScale * clumpMult * effFloraScale) {
        let iSlot = atomicAdd(&tileCounters[slot].instCount, 1u);
        if (iSlot < MAX_FAR_INSTANCES_PER_TILE) {
          let h1 = hash2i(gx, gz, seed ^ 0x99887766u);
          let h2 = hash2i(gx, gz, seed ^ 0x44332211u);
          let szT = pow(max(1e-5, hashToFloat01(h1)), 1.05);
          let scale = mix(rule.params.y * 0.90, rule.params.z * 1.18, szT);
          let yaw = hashToFloat01(h2) * 6.2831853;
          var pitchOrSpeed = (hashToFloat01(pcg32(h0 ^ 0x3C3Cu)) - 0.5) * 0.30;
          let phase = hashToFloat01(pcg32(h1)) * 6.2831853;
          let col = mix(rule.colorA.rgb, rule.colorB.rgb, hashToFloat01(pcg32(h2)));
          let meshId = rule.ruleMeta.x;
          var animMode = rule.ruleMeta.z;
          var orbitR: u32 = 0u;
          var flags: u32 = farGroundFlags;
          // Root slightly deeper (-0.55 m) so plants never float over 12 m / 24 m clipmap chord error
          var spawnY: f32 = macroH - 0.55;
          var glowVal = rule.params.w;

          if (isLevitating) {
            let hLift = hashToFloat01(pcg32(h1 ^ 0x2222u));
            var liftH: f32 = 0.0;
            if (isSubmergedFar) {
              let clearFloor = max(macroH, SEA_LEVEL + 1.2);
              liftH = mix(2.0, 5.0, gravT) + pow(max(1e-5, hLift), 0.9) * mix(5.5, 26.0, gravT);
              spawnY = clearFloor + liftH;
            } else {
              liftH = mix(2.2, 5.5, gravT) + pow(max(1e-5, hLift), 0.85) * mix(6.0, 32.0, gravT);
              spawnY = macroH + liftH;
            }
            animMode = 12u; // ANIM_MODE.GRAV_FLOAT
            let bobMeters = clamp(min(liftH * 0.26, mix(0.85, 3.2, gravT)), 0.45, 3.2);
            orbitR = u32(clamp(round(bobMeters * 2.0), 1.0, 8.0));
            pitchOrSpeed = mix(0.30, 0.66, hashToFloat01(pcg32(h2 ^ 0x55AAu)));
            flags = farAirFlags;
            glowVal = glowVal + 0.18 * gravT;
          }

          let packedMeta = (meshId & 0xFFu) | ((animMode & 0xFFu) << 8u) | ((orbitR & 0xFFu) << 16u) | (flags << 24u);
          tileInstances[slot * MAX_FAR_INSTANCES_PER_TILE + iSlot] = InstanceGpuData(
            vec4<f32>(localX, spawnY, localZ, scale),
            vec4<f32>(yaw, pitchOrSpeed, phase, bitcast<f32>(packedMeta)),
            vec4<f32>(col, glowVal)
          );
        }
        return;
      }
    }
  }

  // 2. Airborne Ambient Creatures (sky-rays, leviathans, ribbon-wyrms, prism-kites, etc.; skip tiny motes & swimmers)
  let airNiche = bio.niche0.w;
  let airCount = (airNiche >> 16u) & 0xFFu;
  if (nrm.y > 0.35 && airCount > 0u) {
    let hAmb = hash2i(gx, gz, seed ^ 0x71B3D5F7u);
    let rAmb = hashToFloat01(pcg32(hAmb));
    if (rAmb < 0.045 * densityScale) {
      if (isRegionMode && !hasRegionKey) {
        regionKey = evalPrimaryBiomeCellHash(wx, wz, seed);
        hasRegionKey = true;
      }
      let rulePick = pickNicheRuleIndex(airNiche, bio.meta0.x, 0x27D4EB2Fu, regionKey, hAmb, isRegionMode);
      let rule = scatterRules[rulePick];
      let isWaterHabit = (rule.ruleMeta.w & 2u) != 0u;
      let animMode = rule.ruleMeta.z;
      if (!isWaterHabit && animMode != 5u) {
        if (rAmb < rule.params.x * 0.30 * densityScale) {
          let iSlot = atomicAdd(&tileCounters[slot].instCount, 1u);
          if (iSlot < MAX_FAR_INSTANCES_PER_TILE) {
            let h1 = pcg32(hAmb ^ 0x13572468u);
            let h2 = pcg32(h1 ^ 0x86427531u);
            let orbitR = clamp(rule.colorB.w, 0.0, 255.0);
            var clearFloor = max(macroH, SEA_LEVEL + 1.5);
            if (orbitR >= 8.0) {
              let rChk = orbitR;
              let oh1 = evalMacroHeightWithParams(wx + rChk, wz, blendTerrain(evalBiomeBlend(wx + rChk, wz, seed, biomeCount)), seed);
              let oh2 = evalMacroHeightWithParams(wx - rChk, wz, blendTerrain(evalBiomeBlend(wx - rChk, wz, seed, biomeCount)), seed);
              let oh3 = evalMacroHeightWithParams(wx, wz + rChk, blendTerrain(evalBiomeBlend(wx, wz + rChk, seed, biomeCount)), seed);
              let oh4 = evalMacroHeightWithParams(wx, wz - rChk, blendTerrain(evalBiomeBlend(wx, wz - rChk, seed, biomeCount)), seed);
              clearFloor = max(clearFloor, max(max(oh1, oh2), max(oh3, oh4)) + 4.5);
            }
            let minLift = 6.0 + min(14.0, orbitR * 0.45);
            let lift = minLift + hashToFloat01(pcg32(h1 ^ 0x2222u)) * 18.0;
            let scale = mix(rule.params.y, rule.params.z, hashToFloat01(h1));
            let yaw = hashToFloat01(h2) * 6.2831853;
            let speed = rule.colorA.w;
            let orbitRu = u32(orbitR);
            let col = mix(rule.colorA.rgb, rule.colorB.rgb, hashToFloat01(pcg32(h2)));
            let meshId = rule.ruleMeta.x;
            let packedMeta = (meshId & 0xFFu) | ((animMode & 0xFFu) << 8u) | ((orbitRu & 0xFFu) << 16u) | (farAirFlags << 24u);
            tileInstances[slot * MAX_FAR_INSTANCES_PER_TILE + iSlot] = InstanceGpuData(
              vec4<f32>(localX, clearFloor + lift, localZ, scale),
              vec4<f32>(yaw, speed, hashToFloat01(h0) * 6.2831853, bitcast<f32>(packedMeta)),
              vec4<f32>(col, rule.params.w)
            );
          }
        }
      }
    }
  }
}
`;
