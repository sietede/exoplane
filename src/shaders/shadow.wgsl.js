// Depth-only shadow pass for player-following orthographic directional shadow map.

import { COMMON_WGSL } from './common.wgsl.js';

export const SHADOW_WGSL = /* wgsl */ `
${COMMON_WGSL}

struct ChunkDrawUniform {
  offsetRel: vec4<f32>,
  worldChunk: vec4<i32>,
};

@group(0) @binding(0) var<uniform> u: GlobalUniforms;
@group(1) @binding(0) var<uniform> chunkDraw: ChunkDrawUniform;

@vertex
fn vs_main(@location(0) posAndAO: vec4<f32>) -> @builtin(position) vec4<f32> {
  let relPos = posAndAO.xyz + chunkDraw.offsetRel.xyz;
  return u.shadowViewProj * vec4<f32>(relPos, 1.0);
}
`;
