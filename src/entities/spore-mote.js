// Entity Plugin: Drifting Bioluminescent Spore / Dust Mote
// Lightweight glowing octahedral particle floating through alien canyons and sunbeams.

import { MeshBuilder, ANIM_MODE } from '../world/mesh-handle.js';

export default {
  id: 'sporeMote',
  ambientAnimMode: ANIM_MODE.SPORE_DRIFT,
  statefulAnimMode: ANIM_MODE.SPORE_DRIFT,

  buildMesh() {
    const m = new MeshBuilder();
    const top = m.addVertex( 0,  1,  0,  0,  1,  0, 1.0, 1.0);
    const bot = m.addVertex( 0, -1,  0,  0, -1,  0, 1.0, 1.0);
    const px  = m.addVertex( 1,  0,  0,  1,  0,  0, 1.0, 1.0);
    const nx  = m.addVertex(-1,  0,  0, -1,  0,  0, 1.0, 1.0);
    const pz  = m.addVertex( 0,  0,  1,  0,  0,  1, 1.0, 1.0);
    const nz  = m.addVertex( 0,  0, -1,  0,  0, -1, 1.0, 1.0);

    m.addTri(top, pz, px); m.addTri(top, px, nz);
    m.addTri(top, nz, nx); m.addTri(top, nx, pz);
    m.addTri(bot, px, pz); m.addTri(bot, nz, px);
    m.addTri(bot, nx, nz); m.addTri(bot, pz, nx);
    return m.build();
  },
};
