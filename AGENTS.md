---
description: Project workflow rule for sietede/exoplane — always build, commit, submit, and deploy to GitHub Pages after completing requested changes.
---

# Exoplane Project Rules

## Submit & Deploy After Every Change

Whenever the user asks to make changes in this project (`sietede/exoplane`), once the implementation and verification are complete, always submit and deploy the changes automatically without waiting to be asked:

1. **Rebuild single-file bundle:** Run `node build-singlefile.mjs` so `dist/index.html` stays in sync with `src/` and `index.html`.
2. **Verify WebGPU shaders & live rendering (mandatory):** Run `node verify-webgpu.mjs` before committing.
   - This runs JS syntax checks, static WGSL portability lint, and real headless Chrome + Dawn/Tint WebGPU (via SwiftShader Vulkan) across `/index.html`, `/dist/index.html`, and `/objects.html`.
   - Do **not** commit or push if `node verify-webgpu.mjs` reports any WGSL compilation error, WebGPU `uncapturederror` / pipeline validation error, JS exception, or black/blank canvas pixel failure.
   - Note: the sandboxed browser subagent has no WebGPU adapter (`Unable to acquire a WebGPU graphics adapter`), so always rely on `node verify-webgpu.mjs` (which uses Chrome's SwiftShader Vulkan ICD) to verify WebGPU shaders and rendered frames.
3. **WGSL shader hygiene:**
   - Because `src/shaders/common.wgsl.js` is prepended into other shader modules, whenever adding a helper function or struct to `common.wgsl.js`, search `src/shaders/` first to ensure no shader module already declares the same name (which breaks shader compilation with a redeclaration error and black-screens the canvas).
   - Avoid WGSL reserved keywords (e.g., `meta`) as struct fields or identifiers.
   - Keep `smoothstep(low, high, x)` strictly ascending (`low < high`; use `1.0 - smoothstep(low, high, x)` for descending ramps) and guard `pow(max(1e-5, base), exp)` for cross-driver WGSL portability.
4. **Commit & push to `main`:** Stage all intended changes, commit with a clear message, and push to `origin main`.
   - If direct push to `main` is blocked by policy (`HTTP 403`), push a feature branch, open a pull request targeting `main`, merge it if permitted, and share the PR link if manual merge is required.
5. **Verify GitHub Pages deployment:** GitHub Pages serves this repository from `main` at `/` (`https://sietede.github.io/exoplane/` and `https://sietede.github.io/exoplane/objects.html`). After pushing to `main`, check the triggered `pages-build-deployment` run via `gh run list -R sietede/exoplane --limit 3` to confirm the deployment succeeds, and include the commit/PR and live URLs in the final response.

