# Exoplane — Infinite Procedural Alien Planet

A 100% client-side, zero-dependency **WebGPU + WGSL + Web Audio** procedural 3D alien world explorer inspired by *Abyssal Garden*.

**Live Demo (GitHub Pages):** https://sietede.github.io/exoplane/

## Highlights
- **True 3D Voxels / Surface Nets on GPU:** Real-time carved canyons, cliff overhangs, natural rock arches, and subterranean cave networks—geologically grounded with zero floating islands.
- **Forward-Shifted Infinite 3D World, Flat Memory:** Fixed-capacity GPU chunk pool shifts its 3D loading bubble ahead of the camera with directional slot stealing, smooth per-chunk spawn dissolve, floating-origin coordinates, and deterministic integer lattice hashing driven by an editable **World Seed** and **Coordinates** (shareable via `?seed=<seed>&x=<x>&z=<z>`, with optional `&y=<alt>`).
- **Configurable View Distance & Quality:** Independently tune **View Distance** (`Short` / `Medium` / `Far`, defaulting to `Far` with ~390 m clear sky-matched vista and ~504 m forward 3D reach) and **Quality Preset** (`Low` / `Medium` / `High`, defaulting to `High`) in the `[Esc]` menu to fit any GPU.
- **Modular Shifting Biomes:** Five isolated biome plugins (*Bioluminescent Fungal Basin*, *Crystalline Shatterlands*, *Ochre Arches & Cavern Reef*, *Veridian Overhangs*, and the rarer *Abyssal Archipelago* bioluminescent ocean) blended smoothly via Domain-Warped Power-Voronoi + Rendezvous Hashing across widely varying region sizes (~150 m pockets to 2+ km expanses).
- **Virtual-Joystick Steering, Bounded Speed & Steerable Autopilot:** Weightless always-upright 6-DOF hover flight (`15 m/s` initial cruise, `6–30 m/s` bounded range) with zero-memory CPU SDF sliding collision and non-capturing **click-drag / touch-drag virtual joystick** steering. **Autopilot** is enabled by default for smooth autonomous exploration (`<= 40 m` AGL)—drag the virtual joystick (or use arrow/vertical keys) to redirect its course, or toggle it anytime with **`A`** or from the **`Esc`** menu.
- **Atmosphere, Shadows, Life & Sound:** Elevation-matched sky-dissolve horizon fog, physically ray-traced ringed gas giant with dual planet/ring shadows, volumetric sun shafts, HDR bloom + ACES tonemapping, cast & receive shadows on flora/structures/creatures, and a procedural Web Audio soundscape.

## Controls
| Input | Action |
| :--- | :--- |
| `Left-Click + Drag` (or right-side touch-drag) | Virtual-joystick smooth steering / redirect Autopilot course (pointer is never captured) |
| `W` / `S` / `ArrowUp` / `ArrowDown` | Fly forward / backward (in Autopilot: speed up / slow down) |
| `ArrowLeft` / `ArrowRight` / `D` | Strafe left / right (in Autopilot: curve trajectory left / right) |
| `Space` / `Shift` | Ascend / descend (in Autopilot: nudge cruising altitude, 160 m soft ceiling) |
| `Mouse Wheel` / `Ctrl` / `Right-Click` | Adjust cruise speed (`6–30 m/s`) / boost (capped at `30 m/s`) |
| `A` | Toggle Autopilot ON / OFF (ON by default) |
| `H` | Toggle minimal HUD |
| `Esc` | Pause menu (World Seed, Quality Preset, View Distance S/M/F, Autopilot, Audio Mute) |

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
