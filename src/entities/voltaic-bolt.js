// Phenomenon Mesh Plugin: 3D Forked Voltaic Lightning Bolt & Static Arc
// Jagged multi-branching electrical plasma discharge rendered dynamically during Voltaic Squalls
// both as towering cloud-to-ground lightning strikes and close-range crackling air-to-air static arcs.

import { MeshBuilder, ANIM_MODE } from '../world/mesh-handle.js';

function addJaggedBranch(m, points, baseRadius, tipRadius, baseAnim = 0.0) {
  const segs = 4;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const t0 = i / Math.max(1, points.length - 1);
    const t1 = (i + 1) / Math.max(1, points.length - 1);
    const r0 = baseRadius + (tipRadius - baseRadius) * t0;
    const r1 = baseRadius + (tipRadius - baseRadius) * t1;
    const a0 = Math.min(1.0, baseAnim + t0 * (1.0 - baseAnim));
    const a1 = Math.min(1.0, baseAnim + t1 * (1.0 - baseAnim));

    const dx = p1[0] - p0[0];
    const dy = p1[1] - p0[1];
    const dz = p1[2] - p0[2];
    const len = Math.hypot(dx, dy, dz) || 1.0;
    const tx = dx / len, ty = dy / len, tz = dz / len;

    // Construct an orthonormal cross-section frame around segment tangent
    const refX = Math.abs(ty) < 0.9 ? 0 : 1;
    const refY = Math.abs(ty) < 0.9 ? 1 : 0;
    const refZ = 0;
    let ux = ty * refZ - tz * refY;
    let uy = tz * refX - tx * refZ;
    let uz = tx * refY - ty * refX;
    const uLen = Math.hypot(ux, uy, uz) || 1.0;
    ux /= uLen; uy /= uLen; uz /= uLen;
    const vx = ty * uz - tz * uy;
    const vy = tz * ux - tx * uz;
    const vz = tx * uy - ty * ux;

    const ring0 = [];
    const ring1 = [];
    for (let s = 0; s < segs; s++) {
      const ang = (s / segs) * Math.PI * 2 + 0.39;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const nx = ux * ca + vx * sa;
      const ny = uy * ca + vy * sa;
      const nz = uz * ca + vz * sa;
      ring0.push(m.addVertex(p0[0] + nx * r0, p0[1] + ny * r0, p0[2] + nz * r0, nx, ny, nz, 1.0, a0));
      ring1.push(m.addVertex(p1[0] + nx * r1, p1[1] + ny * r1, p1[2] + nz * r1, nx, ny, nz, 1.0, a1));
    }
    for (let s = 0; s < segs; s++) {
      const sn = (s + 1) % segs;
      m.addQuad(ring0[s], ring0[sn], ring1[sn], ring1[s]);
    }
  }
}

export default {
  id: 'voltaicBolt',
  habitat: 'air',
  ambientAnimMode: ANIM_MODE.VOLTAIC_ARC,
  statefulAnimMode: ANIM_MODE.VOLTAIC_ARC,

  buildMesh() {
    const m = new MeshBuilder();

    // Primary jagged lightning channel rising 10.0 units from strike point (y=0) toward cloud deck (y=10)
    const trunk = [
      [ 0.00,  0.00,  0.00],
      [ 0.14,  0.72, -0.09],
      [-0.18,  1.58,  0.14],
      [ 0.24,  2.42,  0.22],
      [-0.08,  3.35, -0.16],
      [-0.34,  4.28,  0.12],
      [ 0.19,  5.25, -0.24],
      [ 0.36,  6.22,  0.16],
      [-0.15,  7.25,  0.28],
      [ 0.22,  8.30, -0.14],
      [-0.08,  9.20,  0.08],
      [ 0.06, 10.00, -0.04],
    ];
    addJaggedBranch(m, trunk, 0.145, 0.065, 0.08);

    // Fork 1: dramatic mid-high downward-splitting leader
    addJaggedBranch(m, [
      [ 0.36, 6.22,  0.16],
      [ 0.84, 5.45,  0.52],
      [ 1.32, 4.55,  0.24],
      [ 1.66, 3.65,  0.62],
    ], 0.082, 0.022, 0.45);

    // Fork 2: opposing mid-altitude arc branch
    addJaggedBranch(m, [
      [-0.34, 4.28,  0.12],
      [-0.92, 3.55, -0.34],
      [-1.36, 2.75, -0.10],
      [-1.72, 1.98, -0.46],
    ], 0.078, 0.020, 0.40);

    // Fork 3: high cloud-feeder tendril
    addJaggedBranch(m, [
      [-0.15, 7.25,  0.28],
      [-0.68, 7.95,  0.68],
      [-1.18, 8.75,  0.42],
    ], 0.068, 0.020, 0.65);

    // Fork 4: low-altitude ground-strike splash fork
    addJaggedBranch(m, [
      [ 0.24, 2.42,  0.22],
      [ 0.66, 1.62, -0.28],
      [ 0.96, 0.85, -0.08],
    ], 0.064, 0.018, 0.25);

    // Impact plasma corona prongs right at the strike base
    addJaggedBranch(m, [[0.0, 0.05, 0.0], [ 0.52, 0.32,  0.34]], 0.070, 0.015, 0.20);
    addJaggedBranch(m, [[0.0, 0.05, 0.0], [-0.48, 0.28,  0.38]], 0.070, 0.015, 0.20);
    addJaggedBranch(m, [[0.0, 0.05, 0.0], [ 0.12, 0.30, -0.56]], 0.070, 0.015, 0.20);

    return m.build();
  },
};
