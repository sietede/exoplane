# Exoplane — Infinite Procedural Alien Planet

A 100% client-side, zero-dependency **WebGPU + WGSL + Web Audio** procedural 3D alien world explorer inspired by *Abyssal Garden*.

**Live Demo (GitHub Pages):** https://sietede.github.io/exoplane/

## Highlights
- **True 3D Voxels / Surface Nets on GPU:** Real-time carved canyons, cliff overhangs, natural rock arches, and subterranean cave networks—geologically grounded with zero floating islands.
- **Infinite World, Flat Memory:** Fixed-capacity GPU chunk pool continuously recycles VRAM as you fly, with floating-origin coordinates and deterministic integer lattice hashing driven by an editable **World Seed** (synced to `?seed=`).
- **Modular Shifting Biomes:** Four isolated biome plugins (*Bioluminescent Fungal Basin*, *Crystalline Shatterlands*, *Ochre Arches & Cavern Reef*, *Veridian Overhangs*) blended smoothly via Domain-Warped Power-Voronoi + Rendezvous Hashing across widely varying region sizes (~150 m pockets to 2+ km expanses).
- **Toggleable Extended Horizon:** Defaults to **Pure 3D Voxels** (`160 m` ceiling + atmospheric close mist), with a live `[Esc]` toggle to enable a world-locked 2.5 km nested square clipmap (`350 m` soft ceiling).
- **Always-Upright 6-DOF Flight & Steerable Autopilot:** Weightless hover physics (starting at `15 m/s`) with zero-memory CPU SDF sliding collision. Press **`A`** anytime to toggle smooth autonomous exploration (`<= 40 m` AGL); moving the mouse lets you freely look around without changing course, while `W`/`ArrowUp` steers toward where you're looking and `Arrows`/`Space`/`Shift` curve or adjust altitude just like manual flight.
- **Atmosphere, Shadows, Life & Sound:** Physically ray-traced ringed gas giant with dual planet/ring shadows, volumetric sun shafts, HDR bloom + ACES tonemapping, cast & receive shadows on flora/structures/creatures, and a procedural Web Audio soundscape.

## Controls
| Input | Action |
| :--- | :--- |
| `Mouse` | Look around (in Autopilot: free-look without altering course) |
| `W` / `ArrowUp` | Fly forward (in Autopilot: steer course toward where you're looking) |
| `S` / `ArrowDown` | Fly backward (in Autopilot: gently slow down) |
| `ArrowLeft` / `ArrowRight` / `D` | Strafe left / right (in Autopilot: curve trajectory left / right) |
| `Space` / `Shift` | Ascend / descend (in Autopilot: nudge cruising altitude) |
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
