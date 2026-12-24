// Lightweight 4x4 column-major matrix & frustum math tailored for WebGPU [0, 1] clip depth.

export function mat4PerspectiveZO(fovY, aspect, near, far) {
  const f = 1.0 / Math.tan(fovY * 0.5);
  const nf = 1.0 / (near - far);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = far * nf;
  m[11] = -1.0;
  m[14] = far * near * nf;
  return m;
}

export function mat4OrthoZO(left, right, bottom, top, near, far) {
  const lr = 1.0 / (left - right);
  const bt = 1.0 / (bottom - top);
  const nf = 1.0 / (near - far);
  const m = new Float32Array(16);
  m[0] = -2.0 * lr;
  m[5] = -2.0 * bt;
  m[10] = nf;
  m[12] = (left + right) * lr;
  m[13] = (top + bottom) * bt;
  m[14] = near * nf;
  m[15] = 1.0;
  return m;
}

export function mat4LookAt(eye, target, up) {
  let zx = eye[0] - target[0];
  let zy = eye[1] - target[1];
  let zz = eye[2] - target[2];
  let len = Math.hypot(zx, zy, zz) || 1.0;
  zx /= len; zy /= len; zz /= len;

  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  len = Math.hypot(xx, xy, xz) || 1.0;
  xx /= len; xy /= len; xz /= len;

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  const m = new Float32Array(16);
  m[0] = xx; m[1] = yx; m[2] = zx; m[3] = 0;
  m[4] = xy; m[5] = yy; m[6] = zy; m[7] = 0;
  m[8] = xz; m[9] = yz; m[10] = zz; m[11] = 0;
  m[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  m[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  m[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  m[15] = 1;
  return m;
}

export function mat4Mul(a, b) {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    const b0 = b[col * 4 + 0];
    const b1 = b[col * 4 + 1];
    const b2 = b[col * 4 + 2];
    const b3 = b[col * 4 + 3];
    out[col * 4 + 0] = a[0] * b0 + a[4] * b1 + a[8]  * b2 + a[12] * b3;
    out[col * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9]  * b2 + a[13] * b3;
    out[col * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[col * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

export function mat4Invert(m) {
  const inv = new Float32Array(16);
  const a00 = m[0],  a01 = m[1],  a02 = m[2],  a03 = m[3];
  const a10 = m[4],  a11 = m[5],  a12 = m[6],  a13 = m[7];
  const a20 = m[8],  a21 = m[9],  a22 = m[10], a23 = m[11];
  const a30 = m[12], a31 = m[13], a32 = m[14], a33 = m[15];

  const b00 = a00 * a11 - a01 * a10;
  const b01 = a00 * a12 - a02 * a10;
  const b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11;
  const b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30;
  const b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31;
  const b10 = a21 * a33 - a23 * a31;
  const b11 = a22 * a33 - a23 * a32;

  let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (Math.abs(det) < 1e-12) return inv;
  det = 1.0 / det;

  inv[0]  = (a11 * b11 - a12 * b10 + a13 * b09) * det;
  inv[1]  = (a02 * b10 - a01 * b11 - a03 * b09) * det;
  inv[2]  = (a31 * b05 - a32 * b04 + a33 * b03) * det;
  inv[3]  = (a22 * b04 - a21 * b05 - a23 * b03) * det;
  inv[4]  = (a12 * b08 - a10 * b11 - a13 * b07) * det;
  inv[5]  = (a00 * b11 - a02 * b08 + a03 * b07) * det;
  inv[6]  = (a32 * b02 - a30 * b05 - a33 * b01) * det;
  inv[7]  = (a20 * b05 - a22 * b02 + a23 * b01) * det;
  inv[8]  = (a10 * b10 - a11 * b08 + a13 * b06) * det;
  inv[9]  = (a01 * b08 - a00 * b10 - a03 * b06) * det;
  inv[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det;
  inv[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
  inv[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det;
  inv[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
  inv[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det;
  inv[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
  return inv;
}

// Extract 6 normalized frustum planes for WebGPU [0, 1] clip depth
export function extractFrustumPlanesZO(m) {
  const row = (r) => [m[r], m[4 + r], m[8 + r], m[12 + r]];
  const r0 = row(0), r1 = row(1), r2 = row(2), r3 = row(3);
  const raw = [
    [r3[0] + r0[0], r3[1] + r0[1], r3[2] + r0[2], r3[3] + r0[3]], // Left
    [r3[0] - r0[0], r3[1] - r0[1], r3[2] - r0[2], r3[3] - r0[3]], // Right
    [r3[0] + r1[0], r3[1] + r1[1], r3[2] + r1[2], r3[3] + r1[3]], // Bottom
    [r3[0] - r1[0], r3[1] - r1[1], r3[2] - r1[2], r3[3] - r1[3]], // Top
    [r2[0],         r2[1],         r2[2],         r2[3]],         // Near (z >= 0)
    [r3[0] - r2[0], r3[1] - r2[1], r3[2] - r2[2], r3[3] - r2[3]], // Far  (z <= w)
  ];
  return raw.map((p) => {
    const len = Math.hypot(p[0], p[1], p[2]) || 1.0;
    return [p[0] / len, p[1] / len, p[2] / len, p[3] / len];
  });
}

// Build texel-snapped orthographic directional shadow viewProj locked continuously in world space
export function buildSnappedShadowMatrix(centerLocal, sunDir, halfExtent, shadowMapSize, originChunk = [0, 0, 0], chunkSize = 48.0) {
  const lightDist = 380.0;
  const up = Math.abs(sunDir[1]) > 0.96 ? [1, 0, 0] : [0, 1, 0];

  // World-modulo position stays continuous across integer chunk boundary wraps (zero shadow jitter!)
  const wx = (originChunk[0] & 63) * chunkSize + centerLocal[0];
  const wy = (originChunk[1] & 63) * chunkSize + centerLocal[1];
  const wz = (originChunk[2] & 63) * chunkSize + centerLocal[2];

  const baseView = mat4LookAt([sunDir[0] * lightDist, sunDir[1] * lightDist, sunDir[2] * lightDist], [0, 0, 0], up);
  const lx = baseView[0] * wx + baseView[4] * wy + baseView[8]  * wz;
  const ly = baseView[1] * wx + baseView[5] * wy + baseView[9]  * wz;
  const lz = baseView[2] * wx + baseView[6] * wy + baseView[10] * wz;

  const texelWorld = (2.0 * halfExtent) / shadowMapSize;
  const sx = Math.round(lx / texelWorld) * texelWorld;
  const sy = Math.round(ly / texelWorld) * texelWorld;

  // Convert snapped world-modulo center back into camera-relative (originChunk) space
  const snapWx = baseView[0] * sx + baseView[1] * sy + baseView[2] * lz;
  const snapWy = baseView[4] * sx + baseView[5] * sy + baseView[6] * lz;
  const snapWz = baseView[8] * sx + baseView[9] * sy + baseView[10] * lz;

  const cx = centerLocal[0] + (snapWx - wx);
  const cy = centerLocal[1] + (snapWy - wy);
  const cz = centerLocal[2] + (snapWz - wz);

  const eye = [cx + sunDir[0] * lightDist, cy + sunDir[1] * lightDist, cz + sunDir[2] * lightDist];
  const view = mat4LookAt(eye, [cx, cy, cz], up);
  // 370 m upwind reach (tall peaks at low sun never near-clip) + 320 m downwind reach
  const proj = mat4OrthoZO(-halfExtent, halfExtent, -halfExtent, halfExtent, 10.0, 700.0);
  return mat4Mul(proj, view);
}
