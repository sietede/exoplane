// Exoplane Object Catalog Subpage Controller.
// Automatically lists every prop, creature, structure, and biome-independent regional effect
// registered in the engine, renders the selected item in a standalone square 3D viewport,
// and displays its rarity, geometry/scale, animation, and spawn properties.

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

function fmtMeters(m) {
  if (typeof m !== 'number' || !Number.isFinite(m)) return '—';
  return m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${Math.round(m)} m`;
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
    this._renderList();

    try {
      const backend = await this.renderer.init();
      this.elBackendBadge.textContent = backend === 'webgpu' ? 'WebGPU' : 'WebGL2';
    } catch (err) {
      this.elViewportError.textContent = err.message || 'Unable to initialize 3D renderer.';
      this.elViewportError.classList.remove('hidden');
      this.elBackendBadge.textContent = 'Unavailable';
    }

    // Support direct hash links like objects.html#astralSpindle or objects.html#ichor-bloom
    const hashId = decodeURIComponent((window.location.hash || '').replace(/^#/, ''));
    const initial = this.catalog.items.find((i) => i.id === hashId) || this.catalog.items[0];
    if (initial) {
      this.selectObject(initial.id, { updateHash: false });
    }
  }

  _renderHeaderCounts() {
    const c = this.catalog.counts;
    this.elCounts.textContent = `${c.all} items · ${c.prop} props · ${c.entity} creatures · ${c.structure} structures · ${c.effect} effects`;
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
        for (const t of this.elTabs) {
          t.classList.toggle('active', t === tab);
          t.setAttribute('aria-selected', String(t === tab));
        }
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
    if (item.effects && item.effects.some((e) => e.name.toLowerCase().includes(q) || e.id.toLowerCase().includes(q))) return true;
    if (item.effectSpec && item.effectSpec.description.toLowerCase().includes(q)) return true;
    return false;
  }

  _renderList() {
    this.filteredItems = this.catalog.items.filter((i) => this._matchesFilter(i));
    this.elList.innerHTML = '';

    if (this.filteredItems.length === 0) {
      this.elList.innerHTML = `<div class="list-empty">No items match "${escapeHtml(this.searchQuery)}".</div>`;
      return;
    }

    const showGroupHeaders = this.activeCategory === 'all';
    const order = ['prop', 'entity', 'structure', 'effect'];
    const labels = {
      prop: 'Props & Flora',
      entity: 'Creatures & Ambient Life',
      structure: 'Structures & Landmarks',
      effect: 'Biome-Independent Effects',
    };

    const appendRow = (item) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'object-row' + (item.id === this.selectedId ? ' active' : '');
      btn.dataset.objectId = item.id;

      let metaSummary;
      if (item.category === 'effect') {
        metaSummary = `~${fmtPct(item.worldCoverage, 1)}`;
      } else if (item.biomes.length > 0 && item.effects.length > 0) {
        metaSummary = `${item.biomes.length}B + ${item.effects.length}E`;
      } else if (item.biomes.length > 0) {
        metaSummary = `${item.biomes.length}/${item.totalBiomes} biomes`;
      } else if (item.effects.length > 0) {
        metaSummary = `${item.effects.length} effect${item.effects.length === 1 ? '' : 's'}`;
      } else {
        metaSummary = 'unplaced';
      }

      const swatchCls = item.category === 'effect' ? 'object-swatch diamond' : 'object-swatch';
      btn.innerHTML = `
        <span class="${swatchCls}" style="background:${escapeHtml(item.swatchHex)};"></span>
        <span class="object-row-text">
          <span class="object-row-name">${escapeHtml(item.name)}</span>
          <span class="object-row-id">${escapeHtml(item.id)}</span>
        </span>
        <span class="object-row-meta">${escapeHtml(metaSummary)}</span>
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
    this.colorMix = item.category === 'structure' ? 1.0 : (item.category === 'effect' ? 0.65 : 0.55);
    this.elMixSlider.value = String(this.colorMix);

    if (updateHash && window.location.hash !== `#${item.id}`) {
      history.replaceState(null, '', `#${encodeURIComponent(item.id)}`);
    }

    for (const row of this.elList.querySelectorAll('.object-row')) {
      row.classList.toggle('active', row.dataset.objectId === item.id);
    }

    this.renderer.showFullBounds = false;
    this.elBtnFullBounds.classList.remove('active');
    this.elBtnFullBounds.textContent = 'View: Surface';
    this.elBtnFullBounds.classList.toggle('hidden', !item.geometry.hasDeepFoundation);

    this.renderer.setObject(item, { resetCamera: true });
    if (item.category === 'effect') {
      this._renderEffectDetails(item);
    } else {
      this._renderDetails(item);
    }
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
      rgb = mixRgb(rule.colorA, rule.colorB, this.colorMix);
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

  _renderEffectDetails(item) {
    const eff = item.effectSpec;
    const st = item.effectStats;
    const gm = item.effectGridMeta;

    this.elTitle.textContent = item.name;
    this.elIdTag.textContent = item.id;
    const motionBadge = gm.isDynamic
      ? `Continental Drift (${fmtNum(gm.driftSpeedMin, 1)}–${fmtNum(gm.driftSpeedMax, 1)} m/s)`
      : 'Fixed Geographic Anomaly';
    this.elSub.innerHTML = `
      <span>${escapeHtml(item.categoryLabel)}</span>
      <span class="dot-sep">•</span>
      <span>Biome-Independent Overlay</span>
      <span class="dot-sep">•</span>
      <span>${escapeHtml(motionBadge)}</span>
    `;

    this.elRarityBadge.textContent = item.rarity.tier;
    this.elRarityBadge.dataset.tier = item.rarity.code;
    this.elDimsBadge.textContent = `${fmtMeters(st.minDiameterMeters)} – ${fmtMeters(st.maxDiameterMeters)} span`;

    // Palette preview pill for the effect itself
    this.elBiomePills.innerHTML = '';
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'biome-pill active';
    pill.innerHTML = `
      <span class="biome-dot diamond" style="background:${escapeHtml(eff.accentColor)};"></span>
      <span>${escapeHtml(eff.name)} Palette</span>
    `;
    this.elBiomePills.appendChild(pill);
    this.elMixRow.classList.remove('hidden');

    // 1. Scale, Size Distribution & World Coverage
    const crossSecMin = Math.round(st.avgWidthMeters / 30);
    const crossSecMax = Math.round(st.avgDiameterMeters / 15);
    const shapeDesc = st.aspectRatio > 1.5
      ? `Elongated ${fmtNum(st.aspectRatio, 2)}:1 corridor`
      : (st.aspectRatio > 1.1 ? `Warped ${fmtNum(st.aspectRatio, 2)}:1 front` : 'Organic warped blob');
    const motionTitle = gm.isDynamic ? 'Front Drift' : 'Flight Crossing';
    const motionValue = gm.isDynamic
      ? `${fmtNum(gm.driftSpeedMin, 1)} – ${fmtNum(gm.driftSpeedMax, 1)} m/s`
      : `~${crossSecMin}s – ${crossSecMax}s`;
    const motionSub = gm.isDynamic
      ? `Slow drift · ~${crossSecMin}–${crossSecMax}s flight crossing`
      : 'Fixed to terrain · 15–30 m/s crossing';

    this.elRarityGrid.innerHTML = `
      <div class="kv-item">
        <span class="kv-label">World Coverage</span>
        <span class="kv-value">~${fmtPct(item.worldCoverage, 1)} of planet</span>
        <span class="kv-sub">Rarity ${fmtNum(eff.rarity, 2)} · ${fmtPct(gm.occupancy, 0)} layer cells</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">Diameter Range</span>
        <span class="kv-value">${fmtMeters(st.minDiameterMeters)} – ${fmtMeters(st.maxDiameterMeters)}</span>
        <span class="kv-sub">Avg ${fmtMeters(st.avgDiameterMeters)} · fuses across cells</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">Shape &amp; Scale</span>
        <span class="kv-value">${escapeHtml(shapeDesc)}</span>
        <span class="kv-sub">Cell grid ${Math.round(gm.cellMin)}–${Math.round(gm.cellMax)} m (unaligned)</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">${escapeHtml(motionTitle)}</span>
        <span class="kv-value">${escapeHtml(motionValue)}</span>
        <span class="kv-sub">${escapeHtml(motionSub)}</span>
      </div>
    `;

    // 2. Surface, Atmosphere, Flight & Audio Modifiers
    const atm = eff.atmosphere;
    const fl = eff.flight;
    const au = eff.audio;
    const flightParts = [];
    if (fl.windPush > 0.1) flightParts.push(`Wind ${fmtNum(fl.windPush, 1)} m/s²`);
    if (fl.turbulence > 0.1) flightParts.push(`Turb ${fmtNum(fl.turbulence, 1)}`);
    if (fl.buoyancy > 0.1) flightParts.push(`Updraft +${fmtNum(fl.buoyancy, 1)}`);

    const audioParts = [];
    if (au.stormWindGain > 0.01) audioParts.push('Storm wind');
    if (au.choirResonanceRate > 0.1) audioParts.push('Alien choir harmonics');
    if (au.crackleRate > 0.1) audioParts.push('Static & thunder');
    if (au.oozePulse > 0.1) audioParts.push('Organic sub-pulse');
    if (au.harmonicShimmer > 0.1) audioParts.push('Harmonic shimmer');
    if (audioParts.length === 0) audioParts.push('Ambient drone shift');

    const skyTags = [];
    if (atm.cloudCoverBoost > 0.25) skyTags.push(`Cloud cover +${fmtPct(atm.cloudCoverBoost, 0)}`);
    if (atm.gravAurora > 0.2) skyTags.push('Sky aurora');
    if (atm.lightningRate > 0.1) skyTags.push('Sheet lightning');
    if (atm.dustHaze > 0.2) skyTags.push('Dust haze');
    if (atm.ashHaze > 0.2) skyTags.push('Smoky ash');

    const surfaceSub = eff.gravLift > 0.05
      ? 'Levitates native flora, formations & landmarks'
      : eff.floraSuppress > 0.05
        ? `Suppresses ${fmtPct(eff.floraSuppress, 0)} native flora`
        : (gm.isDynamic ? 'Live dynamic overlay · clears after front passes' : 'Preserves native biome flora');

    this.elGeometryGrid.innerHTML = `
      <div class="kv-item">
        <span class="kv-label">Surface Shader</span>
        <span class="kv-value">${escapeHtml(item.surfaceModeLabel)}</span>
        <span class="kv-sub">${escapeHtml(surfaceSub)}</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">Fog &amp; Visibility</span>
        <span class="kv-value">${fmtNum(atm.fogDensityMult, 2)}× density · ${fmtPct(atm.fogRangeScale, 0)} range</span>
        <span class="kv-sub">${escapeHtml(skyTags.length > 0 ? skyTags.join(' · ') : 'Subtle tint overlay')}</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">Aerodynamics</span>
        <span class="kv-value">${escapeHtml(flightParts.length > 0 ? flightParts.join(' · ') : 'Calm air')}</span>
        <span class="kv-sub">Sheltered automatically inside caves</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">Soundscape</span>
        <span class="kv-value">${escapeHtml(audioParts.join(' · '))}</span>
        <span class="kv-sub">Procedural Web Audio synthesis</span>
      </div>
    `;

    // 3. Description + Clickable Spawned Assets List
    const spawned = item.spawnedObjects || [];
    this.elRulesTitle.textContent = `Phenomenon Overview & Spawned Assets (${spawned.length})`;
    this.elRulesList.innerHTML = '';

    const descEl = document.createElement('div');
    descEl.className = 'effect-desc-box';
    descEl.textContent = eff.description;
    this.elRulesList.appendChild(descEl);

    if (spawned.length === 0) {
      const note = document.createElement('div');
      note.className = 'unplaced-note';
      note.textContent = 'Pure atmospheric / terrain phenomenon (no additional meshes spawned).';
      this.elRulesList.appendChild(note);
      return;
    }

    for (const sp of spawned) {
      const swatchHex = rgb01ToHex(mixRgb(sp.colorA, sp.colorB, 0.55));
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'asset-link-card';
      card.title = `Inspect ${sp.name} in the Object Catalog`;
      card.innerHTML = `
        <span class="asset-link-left">
          <span class="object-swatch" style="background:${escapeHtml(swatchHex)};"></span>
          <span class="object-row-text">
            <span class="object-row-name">${escapeHtml(sp.name)}</span>
            <span class="object-row-id">${escapeHtml(sp.id)}</span>
          </span>
        </span>
        <span class="asset-link-meta">${escapeHtml(sp.role)} →</span>
      `;
      card.addEventListener('click', () => {
        if (this.activeCategory === 'effect') {
          this.activeCategory = 'all';
          for (const t of this.elTabs) {
            const isAll = t.dataset.category === 'all';
            t.classList.toggle('active', isAll);
            t.setAttribute('aria-selected', String(isAll));
          }
          this._renderList();
        }
        this.selectObject(sp.id);
      });
      this.elRulesList.appendChild(card);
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

    const b = item.geometry.fullBounds;
    this.elDimsBadge.textContent = `${fmtNum(b.width, 1)} × ${fmtNum(b.height, 1)} × ${fmtNum(b.depth, 1)} m`;

    // Biome & Regional Effect tint pills
    this.elBiomePills.innerHTML = '';
    if (item.rules.length > 0) {
      item.rules.forEach((rule, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'biome-pill' + (idx === this.activeRuleIndex ? ' active' : '');
        btn.dataset.ruleIndex = String(idx);
        const src = rule.source;
        const dupCount = item.rules.filter((r) => r.source.id === src.id).length;
        const suffix = dupCount > 1
          ? ` (${rule.kind === 'prop' ? rule.placement : rule.kind})`
          : '';
        const dotCls = rule.sourceType === 'effect' ? 'biome-dot diamond' : 'biome-dot';
        btn.innerHTML = `
          <span class="${dotCls}" style="background:${escapeHtml(src.accentColor)};"></span>
          <span>${escapeHtml(src.name)}${escapeHtml(suffix)}</span>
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
      span.textContent = 'Default preview tint (not assigned yet)';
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
    let spawnRateSub = 'Not spawned in any biome or effect';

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
            : (item.hasOnlyEffects ? 'GPU effect-weighted chunk scatter' : (item.category === 'prop' ? 'Clumped via 2D grove noise' : 'GPU chunk-scattered ambient'));
        } else if (weights.length > 0) {
          spawnRateLabel = 'Stateful Weight';
          spawnRateVal = fmtNum(Math.max(...weights), 2);
          spawnRateSub = item.hasOnlyEffects ? 'Biome-independent regional AI spawn' : 'CPU SDF-aware creature pool';
        }
      }
    }

    const hostSummary = item.hasOnlyEffects
      ? `${item.effects.length} regional effect${item.effects.length === 1 ? '' : 's'} (any biome)`
      : (item.effects.length > 0
          ? `${item.biomes.length}/${item.totalBiomes} biomes + ${item.effects.length} effect${item.effects.length === 1 ? '' : 's'}`
          : `${item.biomes.length} of ${item.totalBiomes} biomes`);

    this.elRarityGrid.innerHTML = `
      <div class="kv-item">
        <span class="kv-label">Rarity Tier</span>
        <span class="kv-value">${escapeHtml(item.rarity.tier)}</span>
        <span class="kv-sub">${escapeHtml(hostSummary)}</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">World Coverage</span>
        <span class="kv-value">${item.rules.length > 0 ? '~' + fmtPct(item.worldCoverage, 1) : '0%'}</span>
        <span class="kv-sub">${item.hasOnlyEffects ? 'Biome-independent anomaly coverage' : 'Combined host world coverage'}</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">${escapeHtml(spawnRateLabel)}</span>
        <span class="kv-value">${escapeHtml(spawnRateVal)}</span>
        <span class="kv-sub">${escapeHtml(spawnRateSub)}</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">Scale &amp; Glow</span>
        <span class="kv-value">${escapeHtml(scaleText)} · glow ${escapeHtml(glowText)}</span>
        <span class="kv-sub">Across ${item.rules.length} spawn rule${item.rules.length === 1 ? '' : 's'}</span>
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

    // 3. Per-Biome & Regional Effect Spawn Rules
    const rulesHeader = item.effects.length > 0 && item.biomes.length > 0
      ? `Biome & Effect Spawn Rules (${item.rules.length})`
      : (item.hasOnlyEffects
          ? `Regional Effect Spawn Rules (${item.rules.length})`
          : `Biome Spawn Rules (${item.rules.length})`);
    this.elRulesTitle.textContent = rulesHeader;
    this.elRulesList.innerHTML = '';

    if (item.rules.length === 0) {
      this.elRulesList.innerHTML = `
        <div class="unplaced-note">
          This mesh is registered in the engine but not currently referenced by any biome or regional effect.
        </div>
      `;
      return;
    }

    item.rules.forEach((rule, idx) => {
      const card = document.createElement('div');
      card.className = 'rule-row' + (idx === this.activeRuleIndex ? ' active' : '');
      card.dataset.ruleIndex = String(idx);
      card.title = 'Click to preview this palette in the 3D window';

      const src = rule.source;
      const isEff = rule.sourceType === 'effect';
      const metrics = [];
      metrics.push({
        label: isEff ? 'Effect Coverage' : 'Biome Rarity',
        val: isEff
          ? `~${fmtPct(rule.sourceWorldShare, 1)} (any biome)`
          : `${fmtNum(src.rarity, 2)} (~${fmtPct(rule.sourceWorldShare, 1)})`,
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
        metrics.push({ label: 'Spawn Weight', val: isEff ? `${fmtNum(rule.weight, 2)} (effect-boosted)` : `${fmtNum(rule.weight, 2)} (${fmtPct(rule.biomeWeightShare, 0)} share)` });
        metrics.push({ label: 'Habitat', val: rule.habitat });
        metrics.push({ label: 'Glow', val: fmtNum(rule.glow, 2) });
      } else if (rule.kind === 'structure') {
        metrics.push({ label: 'Config Weight', val: fmtNum(rule.weight, 2) });
        metrics.push({ label: 'Grid Chance', val: `${fmtPct(rule.cellSpawnChance, 0)} / ${rule.cellSizeMeters} m` });
        metrics.push({ label: 'Scale', val: `${fmtNum(rule.scaleMin, 2)}–${fmtNum(rule.scaleMax, 2)}×` });
        metrics.push({ label: 'Glow', val: fmtNum(rule.glow, 2) });
      } else if (rule.kind === 'dynamic') {
        metrics.push({ label: 'Scale', val: `${fmtNum(rule.scaleMin, 2)}–${fmtNum(rule.scaleMax, 2)}×` });
        metrics.push({ label: 'Habitat', val: rule.habitat });
        metrics.push({ label: 'Glow', val: fmtNum(rule.glow, 2) });
      }

      const hexA = rgb01ToHex(rule.colorA);
      const hexB = rgb01ToHex(rule.colorB);
      const cssA = rgb01ToLinearCss(rule.colorA);
      const cssB = rgb01ToLinearCss(rule.colorB);
      const dotCls = isEff ? 'biome-dot diamond' : 'biome-dot';

      card.innerHTML = `
        <div class="rule-top">
          <span class="rule-biome-name">
            <span class="${dotCls}" style="background:${escapeHtml(src.accentColor)};"></span>
            ${escapeHtml(src.name)}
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
