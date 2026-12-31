// Entity Plugin: Gossamer Seed-Sprite (GPU-ambient atmospheric life)
// Delicate tri-petal floating alien dandelion/pollen sprite drifting lazily through skies.

import { MeshBuilder, ANIM_MODE } from '../world/mesh-handle.js';

export default {
  id: 'gossamerSprite',
  ambientAnimMode: ANIM_MODE.SPORE_DRIFT,
  statefulAnimMode: ANIM_MODE.SPORE_DRIFT,

  buildMesh() {
    const m = new MeshBuilder();
    // Glowing central seed core + 3 radiating translucent gossamer sails
    m.addLathe([
      { y: -0.32, r: 0.02, glow: 0.75, anim: 0.0 },
      { y:  0.00, r: 0.14, glow: 1.00, anim: 0.0 },
      { y:  0.22, r: 0.04, glow: 0.92, anim: 0.0 },
    ], 5);

    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const tx = -sa, tz = ca;
      const p0 = m.addVertex(0.0, 0.14, 0.0, 0, 1, 0, 0.85, 0.1);
      const p1 = m.addVertex(ca * 0.55 - tx * 0.18, 0.42, sa * 0.55 - tz * 0.18, ca * 0.3, 0.92, sa * 0.3, 0.95, 0.6);
      const p2 = m.addVertex(ca * 0.82,             0.54, sa * 0.82,             ca * 0.3, 0.92, sa * 0.3, 1.00, 1.0);
      const p3 = m.addVertex(ca * 0.55 + tx * 0.18, 0.42, sa * 0.55 + tz * 0.18, ca * 0.3, 0.92, sa * 0.3, 0.95, 0.6);
      m.addTri(p0, p1, p2);
      m.addTri(p0, p2, p3);
    }
    return m.build();
  },
};
