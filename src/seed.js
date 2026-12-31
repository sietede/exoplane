// Deterministic integer lattice hashing & seed utilities.
// Exact bit-for-bit mirror of the WGSL hash functions in shaders/common.wgsl.js.

export function fnv1a32(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export function parseSeedInput(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return randomSeed();
  if (/^\d+$/.test(trimmed)) {
    return (Number(trimmed) >>> 0);
  }
  return fnv1a32(trimmed);
}

export function randomSeed() {
  return (100000 + Math.floor(Math.random() * 8999999)) >>> 0;
}

export function readSeedFromUrl(search = null) {
  try {
    const query = search !== null ? search : window.location.search;
    const params = new URLSearchParams(query);
    const s = params.get('seed') ?? params.get('SEED');
    if (s !== null && s.trim() !== '') {
      return parseSeedInput(s);
    }
  } catch {
    // Ignore when running under non-HTTP contexts
  }
  return null;
}

function parseFiniteParam(params, keys) {
  for (const key of keys) {
    const raw = params.get(key);
    if (raw === null) continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const num = Number(trimmed);
    if (Number.isFinite(num)) {
      return Object.is(num, -0) ? 0 : num;
    }
  }
  return null;
}

export function readCoordsFromUrl(maxCoord = 10_000_000, search = null) {
  try {
    const query = search !== null ? search : window.location.search;
    const params = new URLSearchParams(query);
    const rawX = parseFiniteParam(params, ['x', 'X']);
    const rawZ = parseFiniteParam(params, ['z', 'Z']);
    const rawY = parseFiniteParam(params, ['y', 'Y']);
    if (rawX === null && rawZ === null && rawY === null) {
      return null;
    }
    const clampAxis = (v) => {
      const clamped = Math.max(-maxCoord, Math.min(maxCoord, v));
      return Object.is(clamped, -0) ? 0 : clamped;
    };
    return {
      x: clampAxis(rawX ?? 0),
      z: clampAxis(rawZ ?? 0),
      y: rawY,
    };
  } catch {
    // Ignore when running under non-HTTP contexts
  }
  return null;
}

export function buildShareUrl({ seed, x = 0, z = 0, y = null, ecology = null }, baseHref = null) {
  const href = baseHref !== null ? baseHref : window.location.href;
  const url = new URL(href);
  const normInt = (v) => {
    const r = Math.round(Number(v) || 0);
    return String(Object.is(r, -0) ? 0 : r);
  };
  url.searchParams.delete('SEED');
  url.searchParams.delete('X');
  url.searchParams.delete('Y');
  url.searchParams.delete('Z');
  url.searchParams.delete('ECOLOGY');
  url.searchParams.set('seed', String(seed >>> 0));
  url.searchParams.set('x', normInt(x));
  url.searchParams.set('z', normInt(z));
  if (y !== null && Number.isFinite(Number(y))) {
    url.searchParams.set('y', normInt(y));
  } else {
    url.searchParams.delete('y');
  }
  if (ecology === 'seed') {
    url.searchParams.set('ecology', 'seed');
  } else {
    url.searchParams.delete('ecology');
  }
  return url.toString();
}

export function syncLocationToUrl({ seed, x = 0, z = 0, y = null, ecology = null }) {
  try {
    const nextUrl = buildShareUrl({ seed, x, z, y, ecology });
    window.history.replaceState(null, '', nextUrl);
    return nextUrl;
  } catch {
    // Ignore on file:// origins where replaceState may be restricted
    return null;
  }
}

export function syncSeedToUrl(seed) {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('seed', String(seed >>> 0));
    window.history.replaceState(null, '', url.toString());
  } catch {
    // Ignore on file:// origins where replaceState may be restricted
  }
}

export function clearSeedFromUrl() {
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has('seed')) {
      url.searchParams.delete('seed');
      window.history.replaceState(null, '', url.toString());
    }
  } catch {
    // Ignore on file:// origins where replaceState may be restricted
  }
}

// PCG-style 32-bit integer finalizer matching WGSL pcg32()
export function pcg32(v) {
  let state = (Math.imul(v >>> 0, 747796405) + 2891336453) >>> 0;
  const shift = ((state >>> 28) + 4) >>> 0;
  let word = Math.imul(((state >>> shift) ^ state) >>> 0, 277803737) >>> 0;
  return ((word >>> 22) ^ word) >>> 0;
}

export function hash2i(x, z, seed) {
  let h = (seed >>> 0) ^ Math.imul(x | 0, 374761393);
  h = pcg32(h >>> 0);
  h ^= Math.imul(z | 0, 668265263);
  return pcg32(h >>> 0);
}

export function hash3i(x, y, z, seed) {
  let h = (seed >>> 0) ^ Math.imul(x | 0, 374761393);
  h = pcg32(h >>> 0);
  h ^= Math.imul(y | 0, 668265263);
  h = pcg32(h >>> 0);
  h ^= Math.imul(z | 0, 2147483647);
  return pcg32(h >>> 0);
}

export function hashToFloat01(u) {
  return (u >>> 8) * (1.0 / 16777216.0);
}

export function hashToSigned(u) {
  return hashToFloat01(u) * 2.0 - 1.0;
}

// Smooth quintic interpolation curve
function fade(t) {
  return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
}

function fadeDeriv(t) {
  return 30.0 * t * t * (t * (t - 2.0) + 1.0);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

// Integer-lattice 2D value noise in [-1, 1], immune to large-coordinate precision loss
export function noise2D(x, z, seed) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fade(fx);
  const uz = fade(fz);

  const a = hashToSigned(hash2i(ix, iz, seed));
  const b = hashToSigned(hash2i(ix + 1, iz, seed));
  const c = hashToSigned(hash2i(ix, iz + 1, seed));
  const d = hashToSigned(hash2i(ix + 1, iz + 1, seed));

  return lerp(lerp(a, b, ux), lerp(c, d, ux), uz);
}

// Analytical 2D value noise + exact spatial gradient [val, dn/dx, dn/dz] (mirror of WGSL noise2DGrad)
export function noise2DGrad(x, z, seed) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const tx = x - ix;
  const tz = z - iz;
  const ux = fade(tx);
  const uz = fade(tz);
  const dux = fadeDeriv(tx);
  const duz = fadeDeriv(tz);

  const a = hashToSigned(hash2i(ix, iz, seed));
  const b = hashToSigned(hash2i(ix + 1, iz, seed));
  const c = hashToSigned(hash2i(ix, iz + 1, seed));
  const d = hashToSigned(hash2i(ix + 1, iz + 1, seed));

  const k0 = a;
  const k1 = b - a;
  const k2 = c - a;
  const k3 = a - b - c + d;

  const val = k0 + k1 * ux + k2 * uz + k3 * ux * uz;
  const dx = dux * (k1 + k3 * uz);
  const dz = duz * (k2 + k3 * ux);
  return [val, dx, dz];
}

// Integer-lattice 3D value noise in [-1, 1]
export function noise3D(x, y, z, seed) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fade(fx);
  const uy = fade(fy);
  const uz = fade(fz);

  const n000 = hashToSigned(hash3i(ix, iy, iz, seed));
  const n100 = hashToSigned(hash3i(ix + 1, iy, iz, seed));
  const n010 = hashToSigned(hash3i(ix, iy + 1, iz, seed));
  const n110 = hashToSigned(hash3i(ix + 1, iy + 1, iz, seed));
  const n001 = hashToSigned(hash3i(ix, iy, iz + 1, seed));
  const n101 = hashToSigned(hash3i(ix + 1, iy, iz + 1, seed));
  const n011 = hashToSigned(hash3i(ix, iy + 1, iz + 1, seed));
  const n111 = hashToSigned(hash3i(ix + 1, iy + 1, iz + 1, seed));

  const nx00 = lerp(n000, n100, ux);
  const nx10 = lerp(n010, n110, ux);
  const nx01 = lerp(n001, n101, ux);
  const nx11 = lerp(n011, n111, ux);

  const nxy0 = lerp(nx00, nx10, uy);
  const nxy1 = lerp(nx01, nx11, uy);

  return lerp(nxy0, nxy1, uz);
}

export function fbm2D(x, z, seed, octaves = 4) {
  let sum = 0.0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0.0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise2D(x * freq, z * freq, (seed + i * 1013) >>> 0);
    norm += amp;
    freq *= 2.03;
    amp *= 0.5;
  }
  return sum / norm;
}

export function ridged2D(x, z, seed, octaves = 4) {
  let sum = 0.0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0.0;
  for (let i = 0; i < octaves; i++) {
    const raw = noise2D(x * freq, z * freq, (seed + i * 1571) >>> 0);
    const n = Math.max(0.0, Math.min(1.0, (1.0 - Math.sqrt(raw * raw + 0.036)) / 0.81));
    sum += amp * n * n;
    norm += amp;
    freq *= 2.07;
    amp *= 0.5;
  }
  return sum / norm;
}

export function fbm3D(x, y, z, seed, octaves = 3) {
  let sum = 0.0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0.0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise3D(x * freq, y * freq, z * freq, (seed + i * 2027) >>> 0);
    norm += amp;
    freq *= 2.02;
    amp *= 0.5;
  }
  return sum / norm;
}
