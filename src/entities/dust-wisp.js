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
    // Clustered wind-sheared sandstorm ribbons + grit wisps aligned along +Z (wind direction)
    const addRibbon = (ox, oy, oz, len, w, tilt) => {
      const ct = Math.cos(tilt);
      const st = Math.sin(tilt);
      const wx = w * ct;
      const wy = w * st;
      const h0 = m.addVertex(ox,        oy,        oz + len,         0, 1, 0, 0.28, 1.0);
      const h1 = m.addVertex(ox - wx,   oy - wy,   oz + len * 0.14,  0, 1, 0, 0.52, 0.75);
      const h2 = m.addVertex(ox + wx,   oy + wy,   oz + len * 0.14,  0, 1, 0, 0.52, 0.75);
      const h3 = m.addVertex(ox,        oy,        oz - len,         0, 1, 0, 0.18, 0.35);
      m.addTri(h0, h1, h2);
      m.addTri(h1, h3, h2);

      const vx = -w * st;
      const vy =  w * ct;
      const v0 = m.addVertex(ox,        oy,        oz + len,         1, 0, 0, 0.28, 1.0);
      const v1 = m.addVertex(ox - vx,   oy - vy,   oz + len * 0.14,  1, 0, 0, 0.52, 0.75);
      const v2 = m.addVertex(ox + vx,   oy + vy,   oz + len * 0.14,  1, 0, 0, 0.52, 0.75);
      const v3 = m.addVertex(ox,        oy,        oz - len,         1, 0, 0, 0.18, 0.35);
      m.addTri(v0, v1, v2);
      m.addTri(v1, v3, v2);
    };

    // Main sweeping sand-veil ribbon + two staggered companion grit streaks
    addRibbon( 0.00,  0.00,  0.00, 2.45, 0.22, 0.00);
    addRibbon( 0.72,  0.34, -0.65, 1.65, 0.14, 0.42);
    addRibbon(-0.68, -0.28,  0.52, 1.50, 0.12, -0.35);

    return m.build();
  },
};
