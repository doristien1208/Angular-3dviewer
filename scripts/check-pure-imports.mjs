// Fails when an entry point of the library imports something its layer does not allow.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const ROOT = 'projects/mki-ng/m3d';
// `allow` lists package names (exact) and package prefixes (ending in "/"). Relative imports are
// always allowed as long as they stay inside the entry point.
const LAYERS = [
  { entry: 'data', allow: [] },
  { entry: 'seamless', allow: [] },
  { entry: 'engine', allow: ['three', 'three/addons/', 'three-mesh-bvh', '@mki-ng/m3d/data', '@mki-ng/m3d/seamless'] },
  {
    entry: 'viewer',
    allow: ['@angular/core', '@angular/common', '@angular/cdk/', '@mki-ng/m3d/data', '@mki-ng/m3d/engine', 'three', 'three/addons/'],
  },
  // The toolbar draws no 3D: it takes types and constants from the engine and nothing from three.js.
  { entry: 'toolbar', allow: ['@angular/core', '@angular/common', '@angular/cdk/', '@mki-ng/m3d/engine'] },
  // The editor draws its preview through the engine and takes nothing from three.js itself.
  { entry: 'material-editor', allow: ['@angular/core', '@angular/common', '@mki-ng/m3d/data', '@mki-ng/m3d/engine'] },
];
const IMPORT = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

const problems = [];
for (const { entry, allow } of LAYERS) {
  const entryDir = resolve(ROOT, entry);
  for (const file of walk(entryDir)) {
    if (!file.endsWith('.ts') || file.endsWith('.spec.ts')) continue;
    for (const match of readFileSync(file, 'utf8').matchAll(IMPORT)) {
      const specifier = match[1] ?? match[2] ?? match[3];
      const where = relative('.', file);
      if (specifier.startsWith('.')) {
        if (relative(entryDir, resolve(dirname(file), specifier)).startsWith('..')) {
          problems.push(`${where}: "${specifier}" leaves the ${entry} entry point`);
        }
      } else if (!allow.some((name) => (name.endsWith('/') ? specifier.startsWith(name) : specifier === name))) {
        problems.push(`${where}: "${specifier}" is not allowed in the ${entry} entry point`);
      }
    }
  }
}

if (problems.length > 0) {
  console.error('Layer rules broken:\n' + problems.join('\n'));
  process.exit(1);
}
console.log(`Layer rules hold for: ${LAYERS.map((layer) => layer.entry).join(', ')}.`);
