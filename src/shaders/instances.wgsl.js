// Unified Instanced Renderer for all MeshHandles:
// Procedural flora, glowing crystals, alien structures, GPU-ambient critters & CPU-stateful creatures.
// Supports 8 GPU animation modes with zero per-instance CPU overhead.

import { COMMON_WGSL } from './common.wgsl.js';

export const INSTANCES_WGSL = /* wgsl */ `
${COMMON_WGSL}

struct MeshDrawUniform {
  baseInstanceOffset: u32,
  pad0: u32,
  pad1: u32,
  pad2: u32,
};

@group(0) @binding(0) var<uniform> u: GlobalUniforms;
@group(0) @binding(1) var<storage, read> visibleInstances: array<InstanceGpuData>;
@group(0) @binding(2) var shadowMap: texture_depth_2d;
@group(0) @binding(3) var shadowSampler: sampler_comparison;
@group(0) @binding(4) var<uniform> cel: CelestialUniforms;
@group(1) @binding(0) var<uniform> meshDraw: MeshDrawUniform;

struct VSIn {
  @location(0) pos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) glowAnim: vec2<f32>, // x = glowMask, y = animWeight
};

struct VSOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) relPos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) color: vec3<f32>,
  @location(3) glowInfo: vec4<f32>, // x = glowMask, y = glowStrength, z = height/rootShade (0..1), w = ditherAlpha
  @location(4) worldY: f32,
  @location(5) emissiveTint: vec3<f32>,
};

struct InstTransform {
  relPos: vec3<f32>,
  normal: vec3<f32>,
  color: vec3<f32>,
  glow: f32,
  ditherAlpha: f32,
};

fn rotY(v: vec3<f32>, a: f32) -> vec3<f32> {
  let c = cos(a);
  let s = sin(a);
  return vec3<f32>(v.x * c + v.z * s, v.y, -v.x * s + v.z * c);
}

fn rotX(v: vec3<f32>, a: f32) -> vec3<f32> {
  let c = cos(a);
  let s = sin(a);
  return vec3<f32>(v.x, v.y * c - v.z * s, v.y * s + v.z * c);
}

fn rotZ(v: vec3<f32>, a: f32) -> vec3<f32> {
  let c = cos(a);
  let s = sin(a);
  return vec3<f32>(v.x * c - v.y * s, v.x * s + v.y * c, v.z);
}

fn evalInstanceTransform(v: VSIn, instIdx: u32, forShadow: bool) -> InstTransform {
  let inst = visibleInstances[meshDraw.baseInstanceOffset + instIdx];
  let t = u.cameraLocal.w;

  let basePos = inst.posScale.xyz;
  let toCam = basePos - u.cameraLocal.xyz;
  let camDist = length(toCam);
  let hDist = length(toCam.xz);

  var yaw = inst.rotAndMeta.x;
  var pitch = inst.rotAndMeta.y;
  let phase = inst.rotAndMeta.z;
  let packedMeta = bitcast<u32>(inst.rotAndMeta.w);
  let animMode = (packedMeta >> 8u) & 0xFFu;
  let orbitR = f32((packedMeta >> 16u) & 0xFFu);
  let instFlags = (packedMeta >> 24u) & 0xFFu;

  let isDynamic = ((instFlags & 1u) != 0u) || (animMode == 6u || animMode == 7u || animMode == 9u || animMode == 14u);
  let isFarTile = (instFlags & 2u) != 0u;
  let isFarGround = (instFlags & 4u) != 0u;
  let tileFade = f32((instFlags >> 3u) & 31u) * (1.0 / 31.0);

  let voxelEdge = u.fogParams.y;
  let instanceEnd = max(u.farInstanceParams.x, voxelEdge);

  // Align far-scatter flora/creatures and distant landmarks to the curved 2.5D far-terrain clipmap
  var effBasePos = basePos;
  if (isFarTile || isDynamic) {
    let planetDrop = evalPlanetDrop(hDist, voxelEdge);
    var overlapTuck: f32 = 0.0;
    if (isFarGround) {
      overlapTuck = (1.0 - smoothstep(voxelEdge - 58.0, voxelEdge + 8.0, hDist)) * 4.2;
    }
    effBasePos.y = effBasePos.y - planetDrop - overlapTuck;
  }

  // Synchronized Bayer cross-dissolve between near 3D voxel instances and far 2D hill instances,
  // extending flora, creatures & landmarks smoothly out to 2x distance (instanceEnd).
  var ditherAlpha: f32 = 1.0;
  var outerFade: f32 = 1.0;
  if (isFarTile) {
    let innerIn = smoothstep(voxelEdge - 34.0, voxelEdge + 10.0, hDist);
    let outerOut = 1.0 - smoothstep(instanceEnd * 0.80, instanceEnd, hDist);
    ditherAlpha = innerIn * outerOut * tileFade;
    outerFade = select(1.0, 0.0, ditherAlpha <= 0.002);
  } else if (isDynamic) {
    ditherAlpha = 1.0 - smoothstep(instanceEnd * 0.84, instanceEnd, camDist);
    outerFade = 1.0 - smoothstep(instanceEnd, instanceEnd * 1.06, camDist);
  } else {
    ditherAlpha = 1.0 - smoothstep(voxelEdge - 36.0, voxelEdge + 10.0, hDist);
    outerFade = select(1.0, 0.0, ditherAlpha <= 0.002);
  }
  var scale = inst.posScale.w * outerFade;

  if (forShadow) {
    // Skip far-tile instances (strictly outside near shadow box), tiny motes/streaks, embers, and bolts
    if (isFarTile || animMode == 5u || animMode == 11u || animMode == 13u || (animMode == 15u && inst.colorGlow.w > 3.8)) {
      scale = 0.0;
    } else if (animMode >= 3u && animMode != 10u && animMode != 12u && animMode != 15u) {
      // Flying critters cast sleek proportional shadows nearby that diffuse smoothly when viewed from high altitude
      let highFade = 1.0 - smoothstep(75.0, 135.0, camDist);
      scale = scale * 0.60 * highFade;
    }
  }

  var localP = v.pos;
  var localN = v.normal;
  var worldOffset = vec3<f32>(0.0);
  var bankRoll: f32 = 0.0;
  let aw = v.glowAnim.y;

  // Animation Mode 1: Ground flora wind sway
  if (animMode == 1u) {
    let w1 = sin(t * 1.9 + phase + basePos.x * 0.12) * 0.18 * aw;
    let w2 = cos(t * 1.4 + phase * 1.3 + basePos.z * 0.12) * 0.14 * aw;
    localP.x = localP.x + w1;
    localP.z = localP.z + w2;
  }
  // Animation Mode 2: Ceiling hanging tendril sway
  else if (animMode == 2u) {
    let sw = sin(t * 1.35 + phase) * 0.24 * aw;
    let sw2 = cos(t * 1.05 + phase * 1.7) * 0.18 * aw;
    localP.x = localP.x + sw;
    localP.z = localP.z + sw2;
  }
  // Animation Mode 3: Hovering pulsing jelly-floater / leviathan / underwater reef-medusa (GPU-ambient)
  else if (animMode == 3u) {
    let spd = max(pitch, 0.3);
    let pulse = sin(t * 2.6 * spd + phase);
    localP.x = localP.x * (1.0 + pulse * 0.14 * aw);
    localP.z = localP.z * (1.0 + pulse * 0.14 * aw);
    localP.y = localP.y * (1.0 - pulse * 0.08 * aw);
    let ang = t * 0.35 * spd + phase;
    let baseWorldY = effBasePos.y + f32(u.originChunk.y) * CHUNK_WORLD_SIZE;
    let bobAmp = select(2.4, 0.55, baseWorldY < SEA_LEVEL);
    worldOffset = vec3<f32>(
      cos(ang) * orbitR * 0.45,
      sin(t * 1.25 * spd + phase) * bobAmp,
      sin(ang * 1.3) * orbitR * 0.45
    );
    pitch = 0.0;
  }
  // Animation Mode 4: Looping wing-flapping sky-ray / crystal-moth / arc-wisp (GPU-ambient)
  else if (animMode == 4u) {
    let spd = max(pitch, 0.4);
    let flapFreq = select(5.5, 16.0, inst.posScale.w < 1.15);
    localP.y = localP.y + sin(t * flapFreq + phase) * 0.36 * aw;
    let ang = t * 0.42 * spd + phase;
    let rad = max(orbitR, 6.0);
    worldOffset = vec3<f32>(
      cos(ang) * rad,
      sin(ang * 2.0 + phase) * 3.2,
      sin(ang) * rad
    );
    let vx = -sin(ang) * rad;
    let vz =  cos(ang) * rad;
    yaw = atan2(vx, vz);
    pitch = -cos(ang * 2.0 + phase) * 0.14;
    bankRoll = 0.28;
  }
  // Animation Mode 5: Continuous harmonic drifting spore / dust mote (zero fract() teleport!)
  else if (animMode == 5u) {
    let spd = max(pitch, 0.3);
    let rad = max(orbitR, 3.0);
    worldOffset = vec3<f32>(
      sin(t * 0.52 * spd + phase) * rad * 0.62,
      sin(t * 0.68 * spd + phase * 1.9) * 2.6 + cos(t * 0.31 * spd + phase * 0.7) * 1.8,
      cos(t * 0.46 * spd + phase * 1.3) * rad * 0.62
    );
    pitch = 0.0;
  }
  // Animation Mode 6: CPU-stateful winged creature (position/yaw/pitch driven by SDF-aware AI)
  else if (animMode == 6u) {
    let flapFreq = select(5.0, 17.0, inst.posScale.w < 1.1);
    localP.y = localP.y + sin(t * flapFreq + phase) * 0.42 * aw;
  }
  // Animation Mode 7: CPU-stateful pulsing floating creature
  else if (animMode == 7u) {
    let pulse = sin(t * 2.4 + phase);
    localP.x = localP.x * (1.0 + pulse * 0.14 * aw);
    localP.z = localP.z * (1.0 + pulse * 0.14 * aw);
  }
  // Animation Mode 8: GPU-ambient underwater swimming shoal (smooth orbit + lateral tail S-wave)
  else if (animMode == 8u) {
    let spd = max(pitch, 0.45);
    localP.x = localP.x + sin(t * 6.5 * spd - localP.z * 2.4 + phase) * 0.24 * aw;
    let ang = t * 0.36 * spd + phase;
    let rad = max(orbitR, 5.0);
    worldOffset = vec3<f32>(
      cos(ang) * rad * 0.72,
      sin(ang * 2.0 + phase) * 0.65,
      sin(ang) * rad * 0.72
    );
    let vx = -sin(ang) * rad;
    let vz =  cos(ang) * rad;
    yaw = atan2(vx, vz);
    pitch = -cos(ang * 2.0 + phase) * 0.08;
    bankRoll = 0.12;
  }
  // Animation Mode 9: CPU-stateful underwater swimmer (lateral body/fin undulation)
  else if (animMode == 9u) {
    localP.x = localP.x + sin(t * 5.8 - localP.z * 2.1 + phase) * 0.28 * aw;
  }
  // Animation Mode 10: Organic surface blister pulse (in-place breathing/throbbing swell)
  else if (animMode == 10u) {
    let p1 = sin(t * 2.2 + phase);
    localP.x = localP.x * (1.0 + p1 * 0.11 * aw);
    localP.z = localP.z * (1.0 + p1 * 0.11 * aw);
    localP.y = localP.y * (1.0 + p1 * 0.09 * aw);
  }
  // Animation Mode 11: Fast directional sandstorm dust streak with smooth wrap-fade
  else if (animMode == 11u) {
    let spd = max(pitch, 1.2);
    let span = max(orbitR, 14.0);
    let windDir = normalize(vec2<f32>(u.effectWindAndFlash.x, u.effectWindAndFlash.y) + vec2<f32>(1e-4, 0.0));
    let cyc = fract(t * 0.32 * spd + phase * 0.15915494);
    let fadeEnv = sin(cyc * 3.14159265);
    scale = scale * fadeEnv;
    let travel = (cyc - 0.5) * span * 2.2;
    let cross = sin(t * 1.4 + phase * 2.3) * 1.8;
    worldOffset = vec3<f32>(
      windDir.x * travel - windDir.y * cross,
      sin(t * 2.1 + phase) * 1.15 - (cyc - 0.5) * 2.0,
      windDir.y * travel + windDir.x * cross
    );
    yaw = atan2(windDir.x, windDir.y);
    pitch = 0.08;
    bankRoll = 0.0;
  }
  // Animation Mode 12: Anti-gravity levitating native flora, formations & landmarks
  else if (animMode == 12u) {
    let spd = max(pitch, 0.22);
    let bobAmp = select(clamp(orbitR * 0.45, 0.45, 3.6), 2.2, orbitR < 0.5);
    let driftAmp = bobAmp * 0.42;
    let tiltAmp = clamp(0.14 + bobAmp * 0.09, 0.14, 0.44);
    // Keep subtle organic frond/canopy sway while suspended weightlessly
    localP.x = localP.x + sin(t * 1.45 + phase) * 0.09 * aw;
    localP.z = localP.z + cos(t * 1.15 + phase * 1.3) * 0.07 * aw;
    worldOffset = vec3<f32>(
      sin(t * 0.26 * spd + phase) * driftAmp,
      sin(t * 0.58 * spd + phase * 1.3) * (bobAmp * 0.72) + cos(t * 0.29 * spd + phase) * (bobAmp * 0.28),
      cos(t * 0.22 * spd + phase * 1.7) * driftAmp
    );
    yaw = yaw + t * 0.14 * spd;
    let baseTilt = sin(phase * 3.7) * tiltAmp * 0.65;
    let baseRoll = cos(phase * 2.9) * tiltAmp * 0.65;
    pitch = baseTilt + sin(t * 0.24 * spd + phase) * (tiltAmp * 0.55);
    bankRoll = baseRoll + cos(t * 0.20 * spd + phase * 1.4) * (tiltAmp * 0.50);
  }
  // Animation Mode 13: Helical downward drifting volcanic ash & glowing embers with smooth wrap-fade
  else if (animMode == 13u) {
    let spd = max(pitch, 0.5);
    let rad = max(orbitR, 5.0);
    let cyc = fract(t * 0.11 * spd + phase * 0.15915494);
    let fadeEnv = sin(cyc * 3.14159265);
    scale = scale * fadeEnv;
    let ang = t * 0.9 * spd + phase;
    worldOffset = vec3<f32>(
      cos(ang) * rad * 0.42 + u.effectWindAndFlash.x * (cyc - 0.5) * 6.0,
      (0.5 - cyc) * 16.0,
      sin(ang) * rad * 0.42 + u.effectWindAndFlash.y * (cyc - 0.5) * 6.0
    );
    yaw = ang;
    pitch = sin(t * 1.6 + phase) * 0.55;
    bankRoll = cos(t * 1.3 + phase) * 0.45;
  }
  // Animation Mode 14: Alien Astral Spindle — counter-rotating detached halos & breathing prism-vanes
  else if (animMode == 14u) {
    let bob = sin(t * 1.35 + phase) * 0.35;
    if (aw > 0.30 && aw < 0.62) {
      // Inner gyroscopic halo: clockwise orbital precession
      let spin = t * 0.90 + phase;
      let cs = cos(spin);
      let sn = sin(spin);
      localP = vec3<f32>(localP.x * cs + localP.z * sn, localP.y + bob * 0.40, -localP.x * sn + localP.z * cs);
      localN = vec3<f32>(localN.x * cs + localN.z * sn, localN.y, -localN.x * sn + localN.z * cs);
    } else if (aw >= 0.62 && aw < 0.88) {
      // Outer armillary halo: slower counter-clockwise precession + gentle harmonic tilt
      let spin = -t * 0.55 + phase * 1.3;
      let cs = cos(spin);
      let sn = sin(spin);
      let tilt = sin(t * 0.85 + phase) * 0.14;
      let ct = cos(tilt);
      let st = sin(tilt);
      let rp = vec3<f32>(localP.x * cs + localP.z * sn, localP.y, -localP.x * sn + localP.z * cs);
      let rn = vec3<f32>(localN.x * cs + localN.z * sn, localN.y, -localN.x * sn + localN.z * cs);
      localP = vec3<f32>(rp.x, rp.y * ct - rp.z * st + bob * 0.55, rp.y * st + rp.z * ct);
      localN = vec3<f32>(rn.x, rn.y * ct - rn.z * st, rn.y * st + rn.z * ct);
    } else if (aw >= 0.88) {
      // Tri-radial prism-vanes, detached crown shards & trailing satellites: harmonic breathing pulse
      let breath = sin(t * 1.85 + phase + localP.y * 0.32);
      localP.x = localP.x * (1.0 + breath * 0.10);
      localP.z = localP.z * (1.0 + breath * 0.10);
      localP.y = localP.y + breath * 0.28 + bob;
    } else {
      // Central monolith spindle core: serene vertical hover hum
      localP.y = localP.y + bob * 0.72;
    }
  }
  // Animation Mode 15: High-frequency crackling electrical arcs & lightning bolts
  else if (animMode == 15u) {
    if (aw > 0.02) {
      if (forShadow) {
        localP = vec3<f32>(0.0);
      } else {
        let snapT = floor(t * 28.0 + phase * 5.0);
        let jx = sin(snapT * 19.7 + localP.y * 3.8 + phase) * 0.16 * aw;
        let jz = cos(snapT * 23.3 + localP.y * 4.3 + phase * 1.7) * 0.16 * aw;
        let arcWidth = 0.78 + 0.42 * abs(sin(snapT * 11.3 + phase));
        localP.x = localP.x * arcWidth + jx;
        localP.z = localP.z * arcWidth + jz;
      }
    }
  }

  localP = rotY(rotX(rotZ(localP, bankRoll), pitch), yaw) * scale;
  localN = normalize(rotY(rotX(rotZ(localN, bankRoll), pitch), yaw));

  return InstTransform(effBasePos + worldOffset + localP, localN, inst.colorGlow.rgb, inst.colorGlow.w, ditherAlpha);
}

// Depth-only shadow caster pass for all flora, crystals, structures & animated flying creatures
@vertex
fn vs_shadow(v: VSIn, @builtin(instance_index) instIdx: u32) -> @builtin(position) vec4<f32> {
  let inst = visibleInstances[meshDraw.baseInstanceOffset + instIdx];
  let packedMeta = bitcast<u32>(inst.rotAndMeta.w);
  let instFlags = (packedMeta >> 24u) & 0xFFu;
  if ((instFlags & 2u) != 0u) {
    return vec4<f32>(2.0, 2.0, 2.0, 1.0);
  }
  let tr = evalInstanceTransform(v, instIdx, true);
  return u.shadowViewProj * vec4<f32>(tr.relPos, 1.0);
}

@vertex
fn vs_main(v: VSIn, @builtin(instance_index) instIdx: u32) -> VSOut {
  let tr = evalInstanceTransform(v, instIdx, false);
  let worldY = tr.relPos.y + f32(u.originChunk.y) * CHUNK_WORLD_SIZE;
  let rootShade = clamp(abs(v.pos.y) * 0.55 + 0.28, 0.22, 1.0);
  let flashSurge = select(1.0, 1.0 + u.effectWindAndFlash.w * 0.95, tr.glow > 2.6);
  let vividTint = pow(max(tr.color, vec3<f32>(0.02)), vec3<f32>(1.15));

  var out: VSOut;
  out.clipPos = u.viewProj * vec4<f32>(tr.relPos, 1.0);
  out.relPos = tr.relPos;
  out.normal = tr.normal;
  out.color = tr.color;
  out.glowInfo = vec4<f32>(v.glowAnim.x, tr.glow, rootShade, tr.ditherAlpha);
  out.worldY = worldY;
  out.emissiveTint = vividTint * (min(tr.glow, 6.0) * 0.62 * flashSurge);
  return out;
}

fn instBayer4x4(pos: vec2<u32>) -> f32 {
  let idx = ((pos.y & 3u) << 2u) | (pos.x & 3u);
  var m: u32 = 0u;
  switch (idx) {
    case 0u:  { m = 0u; }  case 1u:  { m = 8u; }  case 2u:  { m = 2u; }  case 3u:  { m = 10u; }
    case 4u:  { m = 12u; } case 5u:  { m = 4u; }  case 6u:  { m = 14u; } case 7u:  { m = 6u; }
    case 8u:  { m = 3u; }  case 9u:  { m = 11u; } case 10u: { m = 1u; }  case 11u: { m = 9u; }
    case 12u: { m = 15u; } case 13u: { m = 7u; }  case 14u: { m = 13u; } default:  { m = 5u; }
  }
  return (f32(m) + 0.5) / 16.0;
}

fn sampleInstShadow(relPos: vec3<f32>, nrm: vec3<f32>, dist: f32) -> f32 {
  let shadowMaxDist = u.fogParams.w;
  if (u.fogColor.w < 0.5 || dist >= shadowMaxDist) {
    return 1.0;
  }
  let biasedPos = relPos + nrm * 0.28 + u.sunDir.xyz * 0.32;
  let sc = u.shadowViewProj * vec4<f32>(biasedPos, 1.0);
  let ndc = sc.xyz / sc.w;
  let uv = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
  let depth = ndc.z;

  let edgeDist = max(abs(ndc.x), abs(ndc.y));
  if (edgeDist >= 0.99 || depth <= 0.0 || depth >= 1.0) {
    return 1.0;
  }
  let sampleUV = clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0));
  let s = textureSampleCompareLevel(shadowMap, shadowSampler, sampleUV, depth - 0.00195);
  let edgeFade = smoothstep(0.75, 0.98, edgeDist);
  let distFade = smoothstep(shadowMaxDist * 0.68, shadowMaxDist * 0.97, dist);
  let depthFade = smoothstep(0.95, 1.0, depth);
  let shadowVis = (1.0 - edgeFade) * (1.0 - distFade) * (1.0 - depthFade);
  return mix(1.0, s, shadowVis);
}

@fragment
fn fs_main(in: VSOut) -> @location(0) vec4<f32> {
  if (in.glowInfo.w < 0.999) {
    if (in.glowInfo.w <= instBayer4x4(vec2<u32>(in.clipPos.xy))) {
      discard;
    }
  }
  let nrm = normalize(in.normal);
  let toCam = u.cameraLocal.xyz - in.relPos;
  let dist = length(toCam);
  let viewDir = -toCam / max(dist, 0.001);

  let sunDir = u.sunDir.xyz;
  let shadow = sampleInstShadow(in.relPos, nrm, dist);
  let wrap = max(0.0, (dot(nrm, sunDir) + 0.38) / 1.38);
  var backlit: f32 = 0.0;
  var spec: f32 = 0.0;
  if (shadow > 0.005) {
    backlit = pow(max(1e-5, dot(viewDir, sunDir)), 3.2) * 0.34;
    let halfVec = safeNormalize(sunDir - viewDir);
    spec = pow(max(1e-5, dot(nrm, halfVec)), 44.0) * 0.58 * shadow;
  }

  // Soft translucent rim light gives sky-rays, jellyfish & flora dimensional silhouettes from below
  let fresnel = pow(max(1e-5, 1.0 - abs(dot(nrm, -viewDir))), 2.8);
  let rim = (in.color * 0.55 + u.skyHorizon.rgb * 0.45) * fresnel * 0.40;

  let hemiT = nrm.y * 0.5 + 0.5;
  let ambient = mix(u.ambientGround.rgb * 1.15, u.ambientSky.rgb, hemiT) * 0.72;

  // Base-to-tip root darkening gives rooted 3D volume (dark stalks/bases, bright tips)
  let rootAO = in.glowInfo.z;
  let baseAlbedo = in.color * (0.34 + 0.66 * rootAO);
  var directTerm = u.sunTint.rgb * (wrap * 1.32 + backlit) * shadow;

  // Secondary unshadowed celestial fill lights (automatically scales with MAX_SUNS / MAX_MOONS)
  if (MAX_SUNS > 0u) {
    let sunCount = min(cel.counts.x, MAX_SUNS);
    for (var si: u32 = 0u; si < sunCount; si = si + 1u) {
      if (cel.counts.w == 0u && si == cel.counts.z) { continue; }
      let sDir = cel.suns[si].dirAndRadius.xyz;
      let sVis = smoothstep(-0.025, 0.085, sDir.y) * cel.suns[si].colorAndPower.w;
      if (sVis > 0.005) {
        let sWrap = max(0.0, (dot(nrm, sDir) + 0.38) / 1.38);
        directTerm = directTerm + cel.suns[si].colorAndPower.rgb * (sWrap * 1.10 * sVis);
      }
    }
  }
  if (MAX_MOONS > 0u) {
    let moonCount = min(cel.counts.y, MAX_MOONS);
    for (var mi: u32 = 0u; mi < moonCount; mi = mi + 1u) {
      if (cel.counts.w == 1u && mi == cel.counts.z) { continue; }
      let mCol = cel.moons[mi].lightAndPhase.rgb;
      if (mCol.r + mCol.g + mCol.b > 0.005) {
        let mDir = cel.moons[mi].dirAndRadius.xyz;
        let mWrap = max(0.0, (dot(nrm, mDir) + 0.38) / 1.38);
        directTerm = directTerm + mCol * (mWrap * 1.10);
      }
    }
  }

  var flashLight = vec3<f32>(0.55, 0.65, 1.15) * (u.effectWindAndFlash.w * 0.95);
  if (u.effectWindAndFlash.w > 0.01) {
    let toStrike = u.effectElectric.xyz - in.relPos;
    let sDistSq = dot(toStrike, toStrike);
    let sAtten = 1.0 / (1.0 + sDistSq * 0.00055);
    let sDir = toStrike / max(sqrt(sDistSq), 0.5);
    let sWrap = max(0.20, (dot(nrm, sDir) + 0.35) / 1.35);
    flashLight = flashLight + vec3<f32>(0.90, 1.05, 1.85) * (u.effectWindAndFlash.w * sAtten * sWrap * 2.4);
  }
  let baseLit = baseAlbedo * (directTerm + ambient + flashLight) + u.sunTint.rgb * spec + rim;

  // Saturated hue-preserving bioluminescent & electrical plasma glow (shines vividly in shadows and at night!)
  let glowMask = pow(max(1e-5, in.glowInfo.x), 2.15);
  let pulse = 0.86 + 0.14 * sin(u.cameraLocal.w * 2.0 + in.relPos.x * 0.22);
  let nightLift = 1.0 + cel.env.z * 0.30;
  let hotCore = select(vec3<f32>(0.0), vec3<f32>(0.92, 0.96, 1.00) * ((in.glowInfo.y - 3.6) * 0.65), in.glowInfo.y > 3.6);
  let emissive = (in.emissiveTint * nightLift + hotCore) * (glowMask * pulse);

  let instEnd = max(u.farInstanceParams.x, u.fogParams.y);
  let horizonDiss = evalHorizonDissolve(dist, u.fogParams.x, instEnd);
  var color = baseLit * (1.0 - glowMask * 0.36) + emissive * (1.0 - horizonDiss * 0.85);
  color = applyAerialFog(color, dist, viewDir, in.worldY, u, cel);
  return vec4<f32>(color, 1.0);
}
`;
