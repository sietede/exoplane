#!/usr/bin/env node
// Zero-dependency single-file HTML bundler.
// Resolves all ES module imports starting from src/main.js and outputs one
// self-contained dist/index.html file that can be hosted anywhere or opened directly.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const entryFile = path.join(root, 'src', 'main.js');
const htmlFile = path.join(root, 'index.html');
const distDir = path.join(root, 'dist');
const outFile = path.join(distDir, 'index.html');

// Topologically collect all local ES module files
const visited = new Set();
const ordered = [];

function resolveImport(fromFile, spec) {
  let target = path.resolve(path.dirname(fromFile), spec);
  if (!fs.existsSync(target) && fs.existsSync(target + '.js')) target += '.js';
  return target;
}

function walk(filePath) {
  const norm = path.resolve(filePath);
  if (visited.has(norm)) return;
  visited.add(norm);
  const src = fs.readFileSync(norm, 'utf8');
  const importRe = /^\s*import\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]\s*;?/gm;
  let m;
  while ((m = importRe.exec(src)) !== null) {
    const dep = resolveImport(norm, m[1]);
    walk(dep);
  }
  ordered.push({ filePath: norm, src });
}

walk(entryFile);

// Wrap each module in a tiny deterministic module registry so symbol names never collide
const idOf = new Map();
ordered.forEach((mod, idx) => idOf.set(mod.filePath, idx));

const chunks = [];
for (const mod of ordered) {
  const id = idOf.get(mod.filePath);
  let code = mod.src;

  // Rewrite relative imports into __req(depId)
  code = code.replace(
    /^\s*import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"]\s*;?/gm,
    (_, clause, spec) => {
      const depId = idOf.get(resolveImport(mod.filePath, spec));
      const trimmed = clause.trim();
      if (trimmed.startsWith('{')) {
        const mapped = trimmed
          .replace(/^\{|\}$/g, '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .map((s) => s.replace(/\s+as\s+/, ': '))
          .join(', ');
        return `const { ${mapped} } = __req(${depId});`;
      }
      if (trimmed.startsWith('* as ')) {
        const name = trimmed.slice(5).trim();
        return `const ${name} = __req(${depId});`;
      }
      return `const ${trimmed} = __req(${depId}).default;`;
    }
  );

  // Rewrite exports into __exp
  const exportNames = [];
  code = code.replace(/^\s*export\s+default\s+/gm, '__exp.default = ');
  code = code.replace(/^\s*export\s+(const|let|var)\s+([A-Za-z_$][\w$]*)/gm, (_, kw, name) => {
    exportNames.push(name);
    return `${kw} ${name}`;
  });
  code = code.replace(/^\s*export\s+(async\s+)?function\s+([A-Za-z_$][\w$]*)/gm, (_, asyncKw, name) => {
    exportNames.push(name);
    return `${asyncKw || ''}function ${name}`;
  });
  code = code.replace(/^\s*export\s+class\s+([A-Za-z_$][\w$]*)/gm, (_, name) => {
    exportNames.push(name);
    return `class ${name}`;
  });

  const exportFooter = exportNames.map((n) => `__exp.${n} = ${n};`).join(' ');
  const rel = path.relative(root, mod.filePath);
  chunks.push(`/* ${rel} */\n${id}: (__req, __exp) => {\n${code}\n${exportFooter}\n}`);
}

const entryId = idOf.get(path.resolve(entryFile));
const bundledJs = `(() => {\nconst __mods = {\n${chunks.join(',\n')}\n};\nconst __cache = {};\nfunction __req(id) {\n  if (__cache[id]) return __cache[id];\n  const exp = {};\n  __cache[id] = exp;\n  __mods[id](__req, exp);\n  return exp;\n}\n__req(${entryId});\n})();`;

const html = fs.readFileSync(htmlFile, 'utf8');
const bundledHtml = html.replace(
  /<script\s+type="module"\s+src="\.\/src\/main\.js"><\/script>/,
  () => `<script>\n${bundledJs}\n</script>`
);

fs.mkdirSync(distDir, { recursive: true });
fs.writeFileSync(outFile, bundledHtml, 'utf8');
const kb = (Buffer.byteLength(bundledHtml, 'utf8') / 1024).toFixed(1);
console.log(`Bundled ${ordered.length} modules -> ${path.relative(root, outFile)} (${kb} KB)`);
