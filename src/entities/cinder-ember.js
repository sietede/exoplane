// Ambient Phenomenon Plugin: Cinderfall Ember Flake (GPU-ambient only)
// Faceted glowing volcanic ash/ember particle spiraling lazily downward through Cinderfall Drifts.

import { MeshBuilder, ANIM_MODE } from '../world/mesh-handle.js';

export default {
  id: 'cinderEmber',
  habitat: 'air',
  ambientAnimMode: ANIM_MODE.EMBER_FALL,
  statefulAnimMode: ANIM_MODE.EMBER_FALL,

  buildMesh() {
    const m = new MeshBuilder();
    // Asymmetric irregular glowing ember shard
    const top = m.addVertex( 0.04,  0.72,  0.02,  0.0,  1.0,  0.0, 1.0, 1.0);
    const bot = m.addVertex(-0.04, -0.58, -0.02,  0.0, -1.0,  0.0, 0.85, 1.0);
    const p0  = m.addVertex( 0.62,  0.08,  0.12,  1.0,  0.1,  0.2, 1.0, 1.0);
    const p1  = m.addVertex(-0.10,  0.02,  0.54, -0.2,  0.0,  1.0, 0.92, 1.0);
    const p2  = m.addVertex(-0.58, -0.06, -0.14, -1.0, -0.1, -0.2, 0.95, 1.0);
    const p3  = m.addVertex( 0.14,  0.04, -0.48,  0.3,  0.1, -1.0, 1.0, 1.0);
    m.addTri(top, p0, p1); m.addTri(top, p1, p2); m.addTri(top, p2, p3); m.addTri(top, p3, p0);
    m.addTri(bot, p1, p0); m.addTri(bot, p2, p1); m.addTri(bot, p3, p2); m.addTri(bot, p0, p3);
    return m.build();
  },
};
