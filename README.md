# Exoplane — Infinite Procedural Alien Planet

A 100% client-side, zero-dependency **WebGPU + WGSL + Web Audio** procedural 3D alien world explorer inspired by *Abyssal Garden*.

**Live Demo (GitHub Pages):** https://sietede.github.io/alien-world/

## Highlights
- **True 3D Voxels / Surface Nets on GPU:** Real-time carved canyons, cliff overhangs, natural rock arches, and subterranean cave networks—geologically grounded with zero floating islands.
- **Infinite World, Flat Memory:** Fixed-capacity GPU chunk pool continuously recycles VRAM as you fly, with floating-origin coordinates and deterministic integer lattice hashing driven by an editable **World Seed** (synced to `?seed=`).
- **Modular Shifting Biomes:** Four isolated biome plugins (*Bioluminescent Fungal Basin*, *Crystalline Shatterlands*, *Ochre Arches & Cavern Reef*, *Veridian Overhangs*) blended smoothly via Domain-Warped Power-Voronoi + Rendezvous Hashing across widely varying region sizes (~150 m pockets to 2+ km expanses).
- **Toggleable Extended Horizon:** Switch live in the `[Esc]` menu between a world-locked 2.5 km nested square clipmap (`350 m` soft ceiling) and a pure-3D-voxel close-mist mode (`160 m` soft ceiling).
- **Always-Upright 6-DOF Flight & Steerable Autopilot:** Weightless hover physics with zero-memory CPU SDF sliding collision. Press **`A`** anytime to toggle smooth autonomous exploration (`<= 40 m` AGL) while still steering trajectory live with mouse or keys.
- **Atmosphere, Shadows, Life & Sound:** Physically ray-traced ringed gas giant with dual planet/ring shadows, volumetric sun shafts, HDR bloom + ACES tonemapping, cast & receive shadows on flora/structures/creatures, and a procedural Web Audio soundscape.

## Controls
| Input | Action |
| :--- | :--- |
| `Mouse` | Look / steer (also redirects Autopilot) |
| `W` / `S` / `ArrowUp` / `ArrowDown` | Fly forward / backward (or adjust Autopilot speed) |
| `ArrowLeft` / `ArrowRight` / `D` | Strafe left / right (or curve Autopilot heading) |
| `Space` / `Shift` | Ascend / descend (or nudge Autopilot altitude) |
| `Mouse Wheel` / `Ctrl` / `Right-Click` | Adjust cruise speed / boost |
| `A` | Toggle Autopilot ON / OFF |
| `H` | Toggle minimal HUD |
| `Esc` | Pause menu (World Seed, Quality Preset, Extended Horizon, Audio Mute) |

## Running Locally
Requires a WebGPU-capable modern browser (Chrome, Edge, Safari, or Firefox with WebGPU enabled):

```bash
python3 -m http.server 8181
# Open http://localhost:8181
```

To rebuild the standalone single-file bundle (`dist/index.html`):

```bash
node build-singlefile.mjs
```

See [plan.md](./plan.md) for the full architectural and shader specification.
