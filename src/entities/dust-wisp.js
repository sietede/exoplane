// Ambient Phenomenon Plugin: Sandstorm Dust Streak (GPU-ambient only)
// Elongated wind-sheared ochre particulate ribbon whipping horizontally across Dust Maelstroms.

import { MeshBuilder, ANIM_MODE } from '../world/mesh-handle.js';

export default {
  id: 'dustWisp',
  habitat: 'air',
  ambientAnimMode: ANIM_MODE.WIND_STREAK,
  statefulAnimMode: ANIM_MODE.WIND_STREAK,

  buildMesh() {
    const m = new MeshBuilder();
    // Sleek crossed aerodynamic ribbon planes aligned along +Z (wind direction)
    const len = 1.65;
    const w = 0.085;
    const h0 = m.addVertex( 0,  0,  len, 0, 1, 0, 0.35, 1.0);
    const h1 = m.addVertex(-w,  0,  0.2, 0, 1, 0, 0.55, 0.7);
    const h2 = m.addVertex( w,  0,  0.2, 0, 1, 0, 0.55, 0.7);
    const h3 = m.addVertex( 0,  0, -len, 0, 1, 0, 0.20, 0.4);
    m.addTri(h0, h1, h2);
    m.addTri(h1, h3, h2);

    const v0 = m.addVertex(0,  0,  len, 1, 0, 0, 0.35, 1.0);
    const v1 = m.addVertex(0, -w,  0.2, 1, 0, 0, 0.55, 0.7);
    const v2 = m.addVertex(0,  w,  0.2, 1, 0, 0, 0.55, 0.7);
    const v3 = m.addVertex(0,  0, -len, 1, 0, 0, 0.20, 0.4);
    m.addTri(v0, v1, v2);
    m.addTri(v1, v3, v2);

    return m.build();
  },
};
