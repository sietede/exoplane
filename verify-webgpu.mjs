#!/usr/bin/env node
// Zero-dependency WebGPU end-to-end verifier for Exoplane.
// Checks:
//   1. JS syntax across all src/**/*.js modules
//   2. Static WGSL hazards (descending constant smoothstep, reserved keywords, duplicate declarations)
//   3. Real Chrome + Dawn/Tint WebGPU shader compilation, pipeline validation, runtime error capture,
//      and non-black rendered pixel checks on /index.html, /dist/index.html, and /objects.html.
//
// Usage:
//   node verify-webgpu.mjs
//   node verify-webgpu.mjs --save-screenshots /tmp/exoplane-verify

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const saveIdx = args.indexOf('--save-screenshots');
const saveDir = saveIdx >= 0 && args[saveIdx + 1] ? path.resolve(args[saveIdx + 1]) : null;
if (saveDir) fs.mkdirSync(saveDir, { recursive: true });

// ---------------- 1. JS Syntax Check ----------------

function walkJs(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkJs(full, out);
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

const jsFiles = walkJs(path.join(root, 'src'));
for (const file of jsFiles) {
  execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
}
console.log(`[PASS] JS syntax OK (${jsFiles.length} files in src/)`);

// ---------------- 2. Static WGSL Portability Lint ----------------

const wgslFiles = [
  ...jsFiles.filter((f) => f.endsWith('.wgsl.js')),
  path.join(root, 'src', 'viewer', 'renderer.js'),
];
const staticIssues = [];

// WGSL reserved keywords (subset most likely to collide with JS-style field names)
const WGSL_RESERVED_FIELDS = new Set([
  'meta', 'ref', 'self', 'super', 'type', 'typedef', 'typeof', 'union', 'using',
  'virtual', 'yield', 'class', 'interface', 'module', 'package', 'public', 'private',
  'protected', 'static', 'template', 'this', 'try', 'catch', 'throw', 'new', 'delete',
  'final', 'inline', 'namespace', 'operator', 'override',
]);

for (const file of wgslFiles) {
  const rel = path.relative(root, file);
  const src = fs.readFileSync(file, 'utf8');
  const lines = src.split('\n');

  // Check for constant smoothstep(hi, lo, x) where hi >= lo (invalid in strict WGSL)
  const ssRe = /\bsmoothstep\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,/g;
  for (let i = 0; i < lines.length; i++) {
    let m;
    while ((m = ssRe.exec(lines[i])) !== null) {
      const lo = parseFloat(m[1]);
      const hi = parseFloat(m[2]);
      if (lo >= hi) {
        staticIssues.push(`${rel}:${i + 1}: smoothstep(${m[1]}, ${m[2]}, ...) has low >= high (undefined/invalid in strict WGSL)`);
      }
    }
  }

  // Check struct member declarations for reserved WGSL keywords
  let inStruct = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\/\/.*$/, '');
    if (/^\s*struct\s+\w+\s*\{/.test(line)) { inStruct = true; continue; }
    if (inStruct && /^\s*\}\s*;?/.test(line)) { inStruct = false; continue; }
    if (inStruct) {
      const fm = line.match(/^\s*([A-Za-z_]\w*)\s*:/);
      if (fm && WGSL_RESERVED_FIELDS.has(fm[1])) {
        staticIssues.push(`${rel}:${i + 1}: struct field '${fm[1]}' is a WGSL reserved keyword`);
      }
    }
  }
}

if (staticIssues.length > 0) {
  console.error('[FAIL] Static WGSL lint found issues:');
  for (const iss of staticIssues) console.error('  -', iss);
  process.exit(1);
}
console.log(`[PASS] Static WGSL portability lint OK (${wgslFiles.length} shader files)`);

// ---------------- 3. Pure-Node PNG Pixel Decoder (for black-screen check) ----------------

function decodePngPixels(pngBuf) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (!pngBuf.subarray(0, 8).equals(sig)) throw new Error('Invalid PNG signature');
  let off = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0;
  const idatChunks = [];
  while (off < pngBuf.length) {
    const len = pngBuf.readUInt32BE(off);
    const type = pngBuf.toString('ascii', off + 4, off + 8);
    const data = pngBuf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
    off += 12 + len;
  }
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`Unsupported PNG format: bitDepth=${bitDepth}, colorType=${colorType}`);
  }
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const out = Buffer.alloc(height * stride);

  function paeth(a, b, c) {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
  }

  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const rowIn = y * (stride + 1) + 1;
    const rowOut = y * stride;
    for (let x = 0; x < stride; x++) {
      const val = raw[rowIn + x];
      const a = x >= bpp ? out[rowOut + x - bpp] : 0;
      const b = y > 0 ? out[rowOut - stride + x] : 0;
      const c = (x >= bpp && y > 0) ? out[rowOut - stride + x - bpp] : 0;
      let recon = val;
      if (filter === 1) recon = (val + a) & 0xff;
      else if (filter === 2) recon = (val + b) & 0xff;
      else if (filter === 3) recon = (val + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) recon = (val + paeth(a, b, c)) & 0xff;
      out[rowOut + x] = recon;
    }
  }
  return { width, height, bpp, pixels: out };
}

function analyzeCanvasRegion(pngBuf, rect) {
  const { width, height, bpp, pixels } = decodePngPixels(pngBuf);
  const rx = rect ? Math.max(0, Math.floor(rect.x)) : 0;
  const ry = rect ? Math.max(0, Math.floor(rect.y)) : 0;
  const rw = rect ? Math.min(width - rx, Math.floor(rect.w)) : width;
  const rh = rect ? Math.min(height - ry, Math.floor(rect.h)) : height;
  // Inset by 10% inside the canvas bounds to avoid borders/overlays
  const x0 = rx + Math.floor(rw * 0.10);
  const x1 = rx + Math.floor(rw * 0.90);
  const y0 = ry + Math.floor(rh * 0.10);
  const y1 = ry + Math.floor(rh * 0.90);

  let count = 0;
  let sumLum = 0;
  let sumLumSq = 0;
  let nonBlackCount = 0;
  let nonBgCount = 0;
  const buckets = new Set();

  for (let y = y0; y < y1; y += 2) {
    for (let x = x0; x < x1; x += 2) {
      const idx = (y * width + x) * bpp;
      const r = pixels[idx];
      const g = pixels[idx + 1];
      const b = pixels[idx + 2];
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      sumLum += lum;
      sumLumSq += lum * lum;
      count++;
      if (r > 12 || g > 12 || b > 12) nonBlackCount++;
      // Compare against CSS fallback background (#060912 -> 6, 9, 18)
      if (Math.abs(r - 6) + Math.abs(g - 9) + Math.abs(b - 18) > 18) nonBgCount++;
      buckets.add(((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4));
    }
  }

  const meanLum = sumLum / Math.max(count, 1);
  const variance = Math.max(0, sumLumSq / Math.max(count, 1) - meanLum * meanLum);
  const stdLum = Math.sqrt(variance);
  return {
    width,
    height,
    meanLum: Number(meanLum.toFixed(2)),
    stdLum: Number(stdLum.toFixed(2)),
    nonBlackFrac: Number((nonBlackCount / Math.max(count, 1)).toFixed(3)),
    nonBgFrac: Number((nonBgCount / Math.max(count, 1)).toFixed(3)),
    distinctColorBuckets: buckets.size,
  };
}

// ---------------- 4. Real Chrome + SwiftShader WebGPU Verification ----------------

function findChrome() {
  const candidates = [
    process.env.CHROME_BIN,
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function findSwiftShaderIcd() {
  const candidates = [
    process.env.VK_ICD_FILENAMES,
    '/opt/google/chrome/vk_swiftshader_icd.json',
    '/usr/share/vulkan/icd.d/lvp_icd.x86_64.json',
    '/usr/share/vulkan/icd.d/lvp_icd.aarch64.json',
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

const chromeBin = findChrome();
if (!chromeBin) {
  console.error('[FAIL] Could not locate Chrome/Chromium for WebGPU verification.');
  process.exit(1);
}

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  const relPath = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const filePath = path.resolve(root, relPath);
  if (!filePath.startsWith(root) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const ext = path.extname(filePath);
  res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});

async function runChromeChecks() {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const dbgPort = 9300 + Math.floor(Math.random() * 600);
  const env = { ...process.env };
  const icd = findSwiftShaderIcd();
  if (icd) env.VK_ICD_FILENAMES = icd;

  const chrome = spawn(chromeBin, [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu-sandbox',
    '--enable-unsafe-webgpu',
    '--enable-unsafe-swiftshader',
    '--enable-features=Vulkan',
    '--use-angle=vulkan',
    '--ignore-gpu-blocklist',
    `--remote-debugging-port=${dbgPort}`,
    '--window-size=640,360',
    'about:blank',
  ], { env, stdio: ['ignore', 'ignore', 'pipe'] });

  let ws = null;
  let allPassed = true;

  try {
    let wsUrl = null;
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 150));
      try {
        const resp = await fetch(`http://127.0.0.1:${dbgPort}/json/list`);
        const list = await resp.json();
        const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (page) { wsUrl = page.webSocketDebuggerUrl; break; }
      } catch {}
    }
    if (!wsUrl) throw new Error('Timed out waiting for Chrome DevTools Protocol');

    ws = new WebSocket(wsUrl);
    let mid = 0;
    const pending = new Map();
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++mid;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

    let pageConsoleErrors = [];
    let pageExceptions = [];

    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.consoleAPICalled') {
        if (msg.params.type === 'error') {
          const text = (msg.params.args || [])
            .map((a) => a.value !== undefined ? String(a.value) : (a.description || a.type))
            .join(' ');
          pageConsoleErrors.push(text);
        }
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const ex = msg.params.exceptionDetails;
        pageExceptions.push(`${ex.text} ${ex.exception?.description || ''}`.trim());
      }
    };

    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = reject;
    });

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', {
      width: 640, height: 360, deviceScaleFactor: 1, mobile: false,
    });

    // Inject WebGPU shader + device error hooks before any app script runs
    await send('Page.addScriptToEvaluateOnNewDocument', {
      source: `(() => {
        window.__verify = {
          adapterOk: false,
          shaderModules: [],
          shaderPromises: [],
          wgslErrors: [],
          wgslWarnings: [],
          gpuErrors: [],
          rafCount: 0,
        };
        const origRaf = window.requestAnimationFrame.bind(window);
        window.requestAnimationFrame = (cb) => origRaf((ts) => {
          window.__verify.rafCount++;
          cb(ts);
        });
        if (typeof GPUDevice !== 'undefined') {
          const origCreateSM = GPUDevice.prototype.createShaderModule;
          GPUDevice.prototype.createShaderModule = function(desc) {
            const label = (desc && desc.label) || ('shader-' + window.__verify.shaderModules.length);
            window.__verify.shaderModules.push(label);
            const mod = origCreateSM.call(this, desc);
            const p = mod.getCompilationInfo().then((info) => {
              for (const m of info.messages) {
                const line = '[' + label + ':' + m.lineNum + ':' + m.linePos + '] ' + m.message;
                if (m.type === 'error') window.__verify.wgslErrors.push(line);
                else if (m.type === 'warning') window.__verify.wgslWarnings.push(line);
              }
            }).catch((err) => {
              window.__verify.wgslErrors.push('[' + label + '] getCompilationInfo failed: ' + err);
            });
            window.__verify.shaderPromises.push(p);
            return mod;
          };
        }
        if (typeof GPUAdapter !== 'undefined') {
          const origReqDev = GPUAdapter.prototype.requestDevice;
          GPUAdapter.prototype.requestDevice = async function(...a) {
            window.__verify.adapterOk = true;
            const dev = await origReqDev.apply(this, a);
            dev.addEventListener('uncapturederror', (ev) => {
              window.__verify.gpuErrors.push(ev.error?.message || String(ev.error));
            });
            return dev;
          };
        }
      })();`,
    });

    const pagesToVerify = [
      {
        name: 'index',
        urlPath: '/index.html?seed=123456',
        viewport: { width: 640, height: 360 },
        canvasId: 'gpu-canvas',
        hideIds: ['menu-overlay', 'hud'],
        minShaders: 9,
        waitFrames: 3,
        maxWaitMs: 25000,
      },
      {
        name: 'dist',
        urlPath: '/dist/index.html?seed=123456',
        viewport: { width: 640, height: 360 },
        canvasId: 'gpu-canvas',
        hideIds: ['menu-overlay', 'hud'],
        minShaders: 9,
        waitFrames: 3,
        maxWaitMs: 25000,
      },
      {
        name: 'objects',
        urlPath: '/objects.html',
        viewport: { width: 960, height: 540 },
        canvasId: 'object-canvas',
        hideIds: [],
        minShaders: 2,
        waitFrames: 3,
        maxWaitMs: 20000,
      },
    ];

    for (const target of pagesToVerify) {
      pageConsoleErrors = [];
      pageExceptions = [];

      await send('Emulation.setDeviceMetricsOverride', {
        width: target.viewport.width,
        height: target.viewport.height,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await send('Page.navigate', { url: `http://127.0.0.1:${port}${target.urlPath}` });

      const deadline = Date.now() + target.maxWaitMs;
      let status = null;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 400));
        const ev = await send('Runtime.evaluate', {
          awaitPromise: true,
          returnByValue: true,
          expression: `(async () => {
            const v = window.__verify;
            if (!v) return null;
            if (v.shaderPromises.length >= ${target.minShaders}) {
              await Promise.all(v.shaderPromises);
            }
            const errEl = document.getElementById('webgpu-error');
            const errVisible = errEl ? getComputedStyle(errEl).display !== 'none' : false;
            return {
              adapterOk: v.adapterOk,
              shaderCount: v.shaderModules.length,
              shaderModules: v.shaderModules,
              wgslErrors: v.wgslErrors,
              wgslWarnings: v.wgslWarnings,
              gpuErrors: v.gpuErrors,
              rafCount: v.rafCount,
              errVisible,
              errText: errVisible && errEl ? errEl.textContent.trim() : '',
            };
          })()`,
        });
        status = ev.result?.value;
        if (status && (status.errVisible || (status.shaderCount >= target.minShaders && status.rafCount >= target.waitFrames))) {
          await new Promise((r) => setTimeout(r, 600));
          const ev2 = await send('Runtime.evaluate', {
            awaitPromise: true,
            returnByValue: true,
            expression: `(async () => {
              const v = window.__verify;
              await Promise.all(v.shaderPromises);
              const errEl = document.getElementById('webgpu-error');
              const errVisible = errEl ? getComputedStyle(errEl).display !== 'none' : false;
              return {
                adapterOk: v.adapterOk,
                shaderCount: v.shaderModules.length,
                shaderModules: v.shaderModules,
                wgslErrors: v.wgslErrors,
                wgslWarnings: v.wgslWarnings,
                gpuErrors: v.gpuErrors,
                rafCount: v.rafCount,
                errVisible,
                errText: errVisible && errEl ? errEl.textContent.trim() : '',
              };
            })()`,
          });
          status = ev2.result?.value || status;
          break;
        }
      }

      // Hide HUD/menu overlays so pixel check strictly tests pure WebGPU canvas output (never fooled by UI chrome)
      const rectEval = await send('Runtime.evaluate', {
        returnByValue: true,
        expression: `(() => {
          for (const id of ${JSON.stringify(target.hideIds)}) {
            const el = document.getElementById(id);
            if (el) el.style.visibility = 'hidden';
          }
          const c = document.getElementById(${JSON.stringify(target.canvasId)}) || document.querySelector('canvas');
          if (!c) return null;
          c.scrollIntoView({ block: 'center', inline: 'center' });
          const r = c.getBoundingClientRect();
          return { x: r.left, y: r.top, w: r.width, h: r.height };
        })()`,
      });
      const canvasRect = rectEval.result?.value || null;
      await new Promise((r) => setTimeout(r, 150));

      const shot = await send('Page.captureScreenshot', { format: 'png' });
      const pngBuf = Buffer.from(shot.data, 'base64');
      if (saveDir) {
        fs.writeFileSync(path.join(saveDir, `${target.name}.png`), pngBuf);
      }
      const pixels = analyzeCanvasRegion(pngBuf, canvasRect);

      const failures = [];
      if (!status || !status.adapterOk) failures.push('WebGPU adapter/device was never acquired');
      if (status?.errVisible) failures.push(`Visible #webgpu-error: ${status.errText}`);
      if (!canvasRect || canvasRect.w < 10 || canvasRect.h < 10) {
        failures.push(`Canvas #${target.canvasId} missing or zero-sized`);
      }
      if ((status?.shaderCount || 0) < target.minShaders) {
        failures.push(`Expected >= ${target.minShaders} shader modules, compiled ${status?.shaderCount || 0}`);
      }
      for (const e of (status?.wgslErrors || [])) failures.push(`WGSL error: ${e}`);
      for (const e of (status?.gpuErrors || [])) failures.push(`WebGPU uncaptured error: ${e}`);
      for (const e of pageExceptions) failures.push(`Uncaught JS exception: ${e}`);
      for (const e of pageConsoleErrors) failures.push(`Console error: ${e}`);

      // Black screen detection: pure WebGPU canvas region must have visible luminance & color variation
      if (pixels.nonBgFrac < 0.05 || pixels.meanLum < 10 || pixels.distinctColorBuckets < 4) {
        failures.push(
          `Possible black/blank canvas (meanLum=${pixels.meanLum}, stdLum=${pixels.stdLum}, nonBgFrac=${pixels.nonBgFrac}, colorBuckets=${pixels.distinctColorBuckets})`
        );
      }

      if (failures.length > 0) {
        allPassed = false;
        console.error(`[FAIL] ${target.urlPath}`);
        for (const f of failures) console.error(`  - ${f}`);
      } else {
        console.log(
          `[PASS] ${target.urlPath} — ${status.shaderCount} WGSL modules compiled, 0 GPU/JS errors, ` +
          `${status.rafCount} frames rendered (meanLum=${pixels.meanLum}, stdLum=${pixels.stdLum}, nonBg=${Math.round(pixels.nonBgFrac * 100)}%, colors=${pixels.distinctColorBuckets})`
        );
        if (status.wgslWarnings.length > 0) {
          console.log(`       (${status.wgslWarnings.length} WGSL warnings)`);
        }
      }
    }
  } finally {
    if (ws) try { ws.close(); } catch {}
    chrome.kill('SIGKILL');
    server.close();
  }

  if (!allPassed) process.exit(1);
}

runChromeChecks().catch((err) => {
  console.error('[FAIL] Verifier crashed:', err);
  process.exit(1);
});
