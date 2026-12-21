// Exoplane Object Catalog Subpage Controller.
// Automatically lists every prop, creature, and structure registered in the engine,
// renders the selected object in a standalone square viewport, and displays its
// rarity, geometry, animation, and per-biome spawn properties.

import { buildObjectCatalog, rgb01ToHex, rgb01ToLinearCss } from './catalog.js';
import { ObjectViewerRenderer } from './renderer.js';

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function fmtNum(v, decimals = 2) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  return Number(v.toFixed(decimals)).toString();
}

function fmtPct(v, decimals = 1) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  return `${(v * 100).toFixed(decimals)}%`;
}

function mixRgb(a, b, t) {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

class ObjectCatalogApp {
  constructor() {
    this.catalog = buildObjectCatalog();
    this.activeCategory = 'all';
    this.searchQuery = '';
    this.selectedId = null;
    this.activeRuleIndex = 0;
    this.colorMix = 0.55;
    this.filteredItems = [...this.catalog.items];

    // DOM references
    this.elCounts = document.getElementById('topbar-counts');
    this.elSearch = document.getElementById('object-search');
    this.elTabs = Array.from(document.querySelectorAll('.filter-tab'));
    this.elList = document.getElementById('object-list');

    this.elTitle = document.getElementById('detail-title');
    this.elIdTag = document.getElementById('detail-id');
    this.elSub = document.getElementById('detail-sub');
    this.elRarityBadge = document.getElementById('detail-rarity-badge');

    this.elCanvas = document.getElementById('object-canvas');
    this.elBackendBadge = document.getElementById('viewport-backend');
    this.elDimsBadge = document.getElementById('viewport-dims');
    this.elViewportError = document.getElementById('viewport-error');
    this.elResetBtn = document.getElementById('btn-reset-view');

    this.elBtnLighting = document.getElementById('btn-lighting');
    this.elBtnAnimate = document.getElementById('btn-animate');
    this.elBtnSpin = document.getElementById('btn-spin');
    this.elBtnGround = document.getElementById('btn-ground');
    this.elBtnFullBounds = document.getElementById('btn-full-bounds');

    this.elBiomePills = document.getElementById('biome-pills');
    this.elMixRow = document.getElementById('mix-row');
    this.elMixSlider = document.getElementById('color-mix-slider');
    this.elTintHex = document.getElementById('tint-hex');
    this.elTintDot = document.getElementById('tint-dot');

    this.elRarityGrid = document.getElementById('rarity-grid');
    this.elGeometryGrid = document.getElementById('geometry-grid');
    this.elRulesTitle = document.getElementById('rules-section-title');
    this.elRulesList = document.getElementById('rules-list');

    this.renderer = new ObjectViewerRenderer(this.elCanvas, this.catalog.meshRegistry);
  }

  async init() {
    this._renderHeaderCounts();
    this._bindEvents();

    try {
      const backend = await this.renderer.init();
      this.elBackendBadge.textContent = backend === 'webgpu' ? 'WebGPU' : 'WebGL2';
    } catch (err) {
      this.elViewportError.textContent = err.message || 'Unable to initialize 3D renderer.';
      this.elViewportError.classList.remove('hidden');
      this.elBackendBadge.textContent = 'Unavailable';
    }

    this._renderList();

    // Support direct hash links like objects.html#seaBeacon
    const hashId = decodeURIComponent((window.location.hash || '').replace(/^#/, ''));
    const initial = this.catalog.items.find((i) => i.id === hashId) || this.catalog.items[0];
    if (initial) {
      this.selectObject(initial.id, { updateHash: false });
    }
  }

  _renderHeaderCounts() {
    const c = this.catalog.counts;
    this.elCounts.textContent = `${c.all} objects · ${c.prop} props · ${c.entity} creatures · ${c.structure} structures`;
    for (const tab of this.elTabs) {
      const cat = tab.dataset.category;
      const span = tab.querySelector('.filter-tab-count');
      if (span && typeof c[cat] === 'number') {
        span.textContent = String(c[cat]);
      }
    }
  }

  _bindEvents() {
    this.elSearch.addEventListener('input', () => {
      this.searchQuery = this.elSearch.value.trim().toLowerCase();
      this._renderList();
    });

    for (const tab of this.elTabs) {
      tab.addEventListener('click', () => {
        this.activeCategory = tab.dataset.category;
        for (const t of this.elTabs) t.classList.toggle('active', t === tab);
        this._renderList();
      });
    }

    this.elResetBtn.addEventListener('click', () => {
      this.renderer.resetCamera(false);
    });

    this.elBtnLighting.addEventListener('click', () => {
      const next = !this.renderer.nightMode;
      this.renderer.setNightMode(next);
      this.elBtnLighting.classList.toggle('active', next);
      this.elBtnLighting.textContent = next ? 'Night Glow' : 'Daylight';
    });

    this.elBtnAnimate.addEventListener('click', () => {
      const next = !this.renderer.animate;
      this.renderer.setAnimate(next);
      this.elBtnAnimate.classList.toggle('active', next);
      this.elBtnAnimate.textContent = next ? 'Animate: On' : 'Animate: Off';
    });

    this.elBtnSpin.addEventListener('click', () => {
      const next = !this.renderer.autoSpin;
      this.renderer.setAutoSpin(next);
      this.elBtnSpin.classList.toggle('active', next);
    });

    this.elBtnGround.addEventListener('click', () => {
      const next = !this.renderer.showGround;
      this.renderer.setShowGround(next);
      this.elBtnGround.classList.toggle('active', next);
    });

    this.elBtnFullBounds.addEventListener('click', () => {
      const next = !this.renderer.showFullBounds;
      this.renderer.setShowFullBounds(next);
      this.elBtnFullBounds.classList.toggle('active', next);
      this.elBtnFullBounds.textContent = next ? 'View: Full Mesh' : 'View: Surface';
    });

    this.elMixSlider.addEventListener('input', () => {
      this.colorMix = Number(this.elMixSlider.value);
      this._applyActiveAppearance();
    });

    // Arrow key navigation through the visible list
    window.addEventListener('keydown', (e) => {
      if (document.activeElement === this.elSearch) return;
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      if (this.filteredItems.length === 0) return;
      e.preventDefault();
      const idx = this.filteredItems.findIndex((i) => i.id === this.selectedId);
      const step = e.key === 'ArrowDown' ? 1 : -1;
      const nextIdx = idx < 0
        ? 0
        : (idx + step + this.filteredItems.length) % this.filteredItems.length;
      const nextItem = this.filteredItems[nextIdx];
      this.selectObject(nextItem.id);
      const btn = this.elList.querySelector(`[data-object-id="${CSS.escape(nextItem.id)}"]`);
      btn?.scrollIntoView({ block: 'nearest' });
    });

    window.addEventListener('hashchange', () => {
      const id = decodeURIComponent((window.location.hash || '').replace(/^#/, ''));
      if (id && id !== this.selectedId && this.catalog.items.some((i) => i.id === id)) {
        this.selectObject(id, { updateHash: false });
      }
    });
  }

  _matchesFilter(item) {
    if (this.activeCategory !== 'all' && item.category !== this.activeCategory) {
      return false;
    }
    if (!this.searchQuery) return true;
    const q = this.searchQuery;
    if (item.name.toLowerCase().includes(q)) return true;
    if (item.id.toLowerCase().includes(q)) return true;
    if (item.categoryLabel.toLowerCase().includes(q)) return true;
    if (item.rarity.tier.toLowerCase().includes(q)) return true;
    if (item.placements.some((p) => p.toLowerCase().includes(q))) return true;
    if (item.biomes.some((b) => b.name.toLowerCase().includes(q) || b.id.toLowerCase().includes(q))) return true;
    return false;
  }

  _renderList() {
    this.filteredItems = this.catalog.items.filter((i) => this._matchesFilter(i));
    this.elList.innerHTML = '';

    if (this.filteredItems.length === 0) {
      this.elList.innerHTML = `<div class="list-empty">No objects match "${escapeHtml(this.searchQuery)}".</div>`;
      return;
    }

    const showGroupHeaders = this.activeCategory === 'all';
    const order = ['prop', 'entity', 'structure'];
    const labels = {
      prop: 'Props & Flora',
      entity: 'Creatures & Ambient Life',
      structure: 'Structures & Landmarks',
    };

    const appendRow = (item) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'object-row' + (item.id === this.selectedId ? ' active' : '');
      btn.dataset.objectId = item.id;
      const biomeSummary = item.biomes.length > 0
        ? `${item.biomes.length}/${item.totalBiomes} biomes`
        : 'unplaced';
      btn.innerHTML = `
        <span class="object-swatch" style="background:${escapeHtml(item.swatchHex)};"></span>
        <span class="object-row-text">
          <span class="object-row-name">${escapeHtml(item.name)}</span>
          <span class="object-row-id">${escapeHtml(item.id)}</span>
        </span>
        <span class="object-row-meta">${escapeHtml(biomeSummary)}</span>
      `;
      btn.addEventListener('click', () => this.selectObject(item.id));
      this.elList.appendChild(btn);
    };

    if (showGroupHeaders) {
      for (const cat of order) {
        const group = this.filteredItems.filter((i) => i.category === cat);
        if (group.length === 0) continue;
        const hdr = document.createElement('div');
        hdr.className = 'list-group-label';
        hdr.textContent = `${labels[cat]} (${group.length})`;
        this.elList.appendChild(hdr);
        for (const item of group) appendRow(item);
      }
    } else {
      for (const item of this.filteredItems) appendRow(item);
    }
  }

  selectObject(id, { updateHash = true } = {}) {
    const item = this.catalog.items.find((i) => i.id === id);
    if (!item) return;

    this.selectedId = item.id;
    this.activeRuleIndex = 0;
    this.colorMix = item.category === 'structure' ? 1.0 : 0.55;
    this.elMixSlider.value = String(this.colorMix);

    if (updateHash && window.location.hash !== `#${item.id}`) {
      history.replaceState(null, '', `#${encodeURIComponent(item.id)}`);
    }

    // Update active state in list
    for (const row of this.elList.querySelectorAll('.object-row')) {
      row.classList.toggle('active', row.dataset.objectId === item.id);
    }

    // Reset full-bounds toggle when switching objects
    this.renderer.showFullBounds = false;
    this.elBtnFullBounds.classList.remove('active');
    this.elBtnFullBounds.textContent = 'View: Surface';
    this.elBtnFullBounds.classList.toggle('hidden', !item.geometry.hasDeepFoundation);

    this.renderer.setObject(item, { resetCamera: true });
    this._renderDetails(item);
    this._applyActiveAppearance();
  }

  _getCurrentItem() {
    return this.catalog.items.find((i) => i.id === this.selectedId) || null;
  }

  _applyActiveAppearance() {
    const item = this._getCurrentItem();
    if (!item) return;
    const rule = item.rules[this.activeRuleIndex] || null;

    let rgb;
    let glow;
    if (rule) {
      if (rule.kind === 'structure') {
        // Structures render using spec.colorB in src/structures/index.js
        rgb = mixRgb(rule.colorA, rule.colorB, this.colorMix);
      } else {
        rgb = mixRgb(rule.colorA, rule.colorB, this.colorMix);
      }
      glow = rule.glow;
    } else {
      rgb = mixRgb(item.defaultColorA, item.defaultColorB, this.colorMix);
      glow = item.defaultGlow;
    }

    this.renderer.setAppearance(rgb, glow);

    const hex = rgb01ToHex(rgb);
    this.elTintHex.textContent = `${hex} · glow ${fmtNum(glow, 2)}`;
    this.elTintDot.style.background = hex;

    for (const pill of this.elBiomePills.querySelectorAll('.biome-pill')) {
      pill.classList.toggle('active', Number(pill.dataset.ruleIndex) === this.activeRuleIndex);
    }
    for (const row of this.elRulesList.querySelectorAll('.rule-row')) {
      row.classList.toggle('active', Number(row.dataset.ruleIndex) === this.activeRuleIndex);
    }
  }

  _renderDetails(item) {
    // Header
    this.elTitle.textContent = item.name;
    this.elIdTag.textContent = item.id;
    const placementsStr = item.placements.length > 0 ? item.placements.join(' · ') : 'Unplaced';
    this.elSub.innerHTML = `
      <span>${escapeHtml(item.categoryLabel)}</span>
      <span class="dot-sep">•</span>
      <span>${escapeHtml(placementsStr)}</span>
      <span class="dot-sep">•</span>
      <span>Mesh #${item.meshId}</span>
    `;

    this.elRarityBadge.textContent = item.rarity.tier;
    this.elRarityBadge.dataset.tier = item.rarity.code;

    // Viewport dimensions overlay
    const b = item.geometry.fullBounds;
    this.elDimsBadge.textContent = `${fmtNum(b.width, 1)} × ${fmtNum(b.height, 1)} × ${fmtNum(b.depth, 1)} m`;

    // Biome tint pills
    this.elBiomePills.innerHTML = '';
    if (item.rules.length > 0) {
      item.rules.forEach((rule, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'biome-pill' + (idx === this.activeRuleIndex ? ' active' : '');
        btn.dataset.ruleIndex = String(idx);
        const suffix = item.rules.filter((r) => r.biome.id === rule.biome.id).length > 1
          ? ` (${rule.kind === 'prop' ? rule.placement : rule.kind})`
          : '';
        btn.innerHTML = `
          <span class="biome-dot" style="background:${escapeHtml(rule.biome.accentColor)};"></span>
          <span>${escapeHtml(rule.biome.name)}${escapeHtml(suffix)}</span>
        `;
        btn.addEventListener('click', () => {
          this.activeRuleIndex = idx;
          this._applyActiveAppearance();
        });
        this.elBiomePills.appendChild(btn);
      });
      this.elMixRow.classList.remove('hidden');
    } else {
      const span = document.createElement('span');
      span.className = 'kv-sub';
      span.textContent = 'Default preview tint (not assigned to any biome yet)';
      this.elBiomePills.appendChild(span);
      this.elMixRow.classList.remove('hidden');
    }

    // 1. Rarity & World Presence Grid
    const scaleText = item.scaleRange
      ? `${fmtNum(item.scaleRange[0], 2)}× – ${fmtNum(item.scaleRange[1], 2)}×`
      : (item.category === 'entity' ? 'Dynamic (AI / Rule)' : '1.0×');
    const glowText = item.glowRange[0] === item.glowRange[1]
      ? fmtNum(item.glowRange[0], 2)
      : `${fmtNum(item.glowRange[0], 2)} – ${fmtNum(item.glowRange[1], 2)}`;

    let spawnRateLabel = 'Peak Density';
    let spawnRateVal = '—';
    let spawnRateSub = 'Not spawned in any biome';

    if (item.rules.length > 0) {
      if (item.category === 'structure') {
        const cellM = item.rules[0].cellSizeMeters;
        const pct = fmtPct(item.rules[0].cellSpawnChance, 0);
        spawnRateLabel = 'POI Grid Spawn';
        spawnRateVal = `${pct} / ${cellM} m cell`;
        spawnRateSub = 'Grounded via full-footprint 3D SDF check';
      } else {
        const densities = item.rules.map((r) => r.density).filter((d) => typeof d === 'number');
        const weights = item.rules.map((r) => r.weight).filter((w) => typeof w === 'number');
        if (densities.length > 0) {
          const minD = Math.min(...densities);
          const maxD = Math.max(...densities);
          spawnRateLabel = 'Scatter Density';
          spawnRateVal = minD === maxD ? fmtNum(maxD, 3) : `${fmtNum(minD, 3)} – ${fmtNum(maxD, 3)}`;
          spawnRateSub = weights.length > 0
            ? `Also spawns as stateful creature (weight ${fmtNum(Math.max(...weights), 2)})`
            : (item.category === 'prop' ? 'Clumped via 2D grove noise' : 'GPU chunk-scattered ambient');
        } else if (weights.length > 0) {
          spawnRateLabel = 'Stateful Weight';
          spawnRateVal = fmtNum(Math.max(...weights), 2);
          spawnRateSub = 'CPU SDF-aware creature pool';
        }
      }
    }

    this.elRarityGrid.innerHTML = `
      <div class="kv-item">
        <span class="kv-label">Rarity Tier</span>
        <span class="kv-value">${escapeHtml(item.rarity.tier)}</span>
        <span class="kv-sub">${item.biomes.length} of ${item.totalBiomes} biomes</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">World Coverage</span>
        <span class="kv-value">${item.biomes.length > 0 ? '~' + fmtPct(item.worldCoverage, 1) : '0%'}</span>
        <span class="kv-sub">Sum of host biome shares</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">${escapeHtml(spawnRateLabel)}</span>
        <span class="kv-value">${escapeHtml(spawnRateVal)}</span>
        <span class="kv-sub">${escapeHtml(spawnRateSub)}</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">Scale &amp; Glow</span>
        <span class="kv-value">${escapeHtml(scaleText)} · glow ${escapeHtml(glowText)}</span>
        <span class="kv-sub">Across ${item.rules.length} biome rule${item.rules.length === 1 ? '' : 's'}</span>
      </div>
    `;

    // 2. Geometry & Behavior Grid
    const g = item.geometry;
    const spanSub = g.buriedDepth > 0.5
      ? `Includes ${fmtNum(g.buriedDepth, 1)} m buried foundation`
      : (item.isCeilingMounted ? 'Hangs downward from ceiling' : 'Base anchored near y = 0');

    const animExtra = item.statefulAnimModeLabel && item.statefulAnimMode !== item.animMode
      ? `Stateful: ${item.statefulAnimModeLabel}`
      : (item.hasStatefulAI ? 'Has SDF-aware CPU AI' : `Mode ID ${item.animMode} (${item.animModeName})`);

    this.elGeometryGrid.innerHTML = `
      <div class="kv-item">
        <span class="kv-label">Mesh Topology</span>
        <span class="kv-value">${g.vertexCount.toLocaleString()} verts · ${g.triangleCount.toLocaleString()} tris</span>
        <span class="kv-sub">Bounds radius ${fmtNum(g.boundsRadius, 2)} m</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">Dimensions (W × H × D)</span>
        <span class="kv-value">${fmtNum(b.width, 2)} × ${fmtNum(b.height, 2)} × ${fmtNum(b.depth, 2)} m</span>
        <span class="kv-sub">Base scale 1.0×</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">Vertical Span (Y)</span>
        <span class="kv-value">${fmtNum(b.minY, 2)} m → ${fmtNum(b.maxY, 2)} m</span>
        <span class="kv-sub">${escapeHtml(spanSub)}</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">Animation &amp; AI</span>
        <span class="kv-value">${escapeHtml(item.animModeLabel)}</span>
        <span class="kv-sub">${escapeHtml(animExtra)}</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">Vertex Glow Mask</span>
        <span class="kv-value">${fmtNum(g.glowRange[0], 2)} – ${fmtNum(g.glowRange[1], 2)}</span>
        <span class="kv-sub">Per-vertex bioluminescence channel</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">Vertex Anim Weight</span>
        <span class="kv-value">${fmtNum(g.animRange[0], 2)} – ${fmtNum(g.animRange[1], 2)}</span>
        <span class="kv-sub">${item.placements.length > 0 ? 'Placement: ' + item.placements.join(', ') : 'Unassigned'}</span>
      </div>
    `;

    // 3. Per-Biome Spawn Rules
    this.elRulesTitle.textContent = `Biome Spawn Rules (${item.rules.length})`;
    this.elRulesList.innerHTML = '';

    if (item.rules.length === 0) {
      this.elRulesList.innerHTML = `
        <div class="unplaced-note">
          This mesh is registered in the engine but not currently referenced by any biome in <code>src/biomes/</code>.
          Add its ID (<code>${escapeHtml(item.id)}</code>) to a biome's <code>props</code>, <code>ambientEntities</code>,
          <code>statefulEntities</code>, or <code>structures</code> array to spawn it in the world.
        </div>
      `;
      return;
    }

    item.rules.forEach((rule, idx) => {
      const card = document.createElement('div');
      card.className = 'rule-row' + (idx === this.activeRuleIndex ? ' active' : '');
      card.dataset.ruleIndex = String(idx);
      card.title = 'Click to preview this biome palette in the 3D window';

      const metrics = [];
      metrics.push({
        label: 'Biome Rarity',
        val: `${fmtNum(rule.biome.rarity, 2)} (~${fmtPct(rule.biomeWorldShare, 1)})`,
      });

      if (rule.kind === 'prop') {
        metrics.push({ label: 'Density', val: fmtNum(rule.density, 3) });
        metrics.push({ label: 'Scale', val: `${fmtNum(rule.scaleMin, 2)}–${fmtNum(rule.scaleMax, 2)}×` });
        metrics.push({ label: 'Glow', val: fmtNum(rule.glow, 2) });
      } else if (rule.kind === 'ambient') {
        metrics.push({ label: 'Density', val: fmtNum(rule.density, 3) });
        metrics.push({ label: 'Scale', val: `${fmtNum(rule.scaleMin, 2)}–${fmtNum(rule.scaleMax, 2)}×` });
        metrics.push({ label: 'Speed / Orbit', val: `${fmtNum(rule.speed, 2)} · ${fmtNum(rule.orbitRadius, 1)} m` });
        metrics.push({ label: 'Glow', val: fmtNum(rule.glow, 2) });
      } else if (rule.kind === 'stateful') {
        metrics.push({ label: 'Spawn Weight', val: `${fmtNum(rule.weight, 2)} (${fmtPct(rule.biomeWeightShare, 0)} share)` });
        metrics.push({ label: 'Habitat', val: rule.habitat });
        metrics.push({ label: 'Glow', val: fmtNum(rule.glow, 2) });
      } else if (rule.kind === 'structure') {
        metrics.push({ label: 'Config Weight', val: fmtNum(rule.weight, 2) });
        metrics.push({ label: 'Grid Chance', val: `${fmtPct(rule.cellSpawnChance, 0)} / ${rule.cellSizeMeters} m` });
        metrics.push({ label: 'Scale', val: `${fmtNum(rule.scaleMin, 2)}–${fmtNum(rule.scaleMax, 2)}×` });
        metrics.push({ label: 'Glow', val: fmtNum(rule.glow, 2) });
      }

      const hexA = rgb01ToHex(rule.colorA);
      const hexB = rgb01ToHex(rule.colorB);
      const cssA = rgb01ToLinearCss(rule.colorA);
      const cssB = rgb01ToLinearCss(rule.colorB);

      card.innerHTML = `
        <div class="rule-top">
          <span class="rule-biome-name">
            <span class="biome-dot" style="background:${escapeHtml(rule.biome.accentColor)};"></span>
            ${escapeHtml(rule.biome.name)}
          </span>
          <span class="rule-kind-tag">${escapeHtml(rule.kindLabel)}</span>
        </div>
        <div class="rule-metrics">
          ${metrics.map((m) => `
            <div>
              <div class="rule-metric-label">${escapeHtml(m.label)}</div>
              <div class="rule-metric-val">${escapeHtml(m.val)}</div>
            </div>
          `).join('')}
        </div>
        <div class="rule-palette">
          <span>${escapeHtml(hexA)}</span>
          <span class="palette-bar" style="background:linear-gradient(90deg, ${cssA}, ${cssB});"></span>
          <span>${escapeHtml(hexB)}</span>
        </div>
      `;

      card.addEventListener('click', () => {
        this.activeRuleIndex = idx;
        this._applyActiveAppearance();
      });

      this.elRulesList.appendChild(card);
    });
  }
}

const app = new ObjectCatalogApp();
app.init();
