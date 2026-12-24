---
description: Project workflow rule for sietede/exoplane — always build, commit, submit, and deploy to GitHub Pages after completing requested changes.
---

# Exoplane Project Rules

## Submit & Deploy After Every Change

Whenever the user asks to make changes in this project (`sietede/exoplane`), once the implementation and verification are complete, always submit and deploy the changes automatically without waiting to be asked:

1. **Rebuild single-file bundle:** Run `node build-singlefile.mjs` so `dist/index.html` stays in sync with `src/` and `index.html`.
2. **Verify changes:** Run relevant checks (syntax/bundle/catalog/math verification, and browser check when applicable) before committing.
3. **Commit & push to `main`:** Stage all intended changes, commit with a clear message, and push to `origin main`.
   - If direct push to `main` is blocked by policy (`HTTP 403`), push a feature branch, open a pull request targeting `main`, merge it if permitted, and share the PR link if manual merge is required.
4. **Verify GitHub Pages deployment:** GitHub Pages serves this repository from `main` at `/` (`https://sietede.github.io/exoplane/` and `https://sietede.github.io/exoplane/objects.html`). After pushing to `main`, check the triggered `pages-build-deployment` run via `gh run list -R sietede/exoplane --limit 3` to confirm the deployment succeeds, and include the commit/PR and live URLs in the final response.
