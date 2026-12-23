// Sets the app version everywhere it lives and stamps every relative ES-module import of the app's own files
// with ?v=<version>, so a deploy can never mix fresh and cached modules (GitHub Pages caches for 10 min).
// The vendored databender/ files keep Databender's own tag (tools/sync-databender.mjs manages those).
//   node tools/set-version.mjs 1.0.1
// MIT License, Copyright (c) 2026 Brad Stefanov (snicker02)
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const v = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(v || '')) { console.error('usage: node tools/set-version.mjs X.Y.Z'); process.exit(1); }
const edit = (rel, fn) => { const p = join(root, rel), a = readFileSync(p, 'utf8'), b = fn(a); if (a !== b) { writeFileSync(p, b); return 1; } return 0; };
let changed = 0, stamped = 0;
changed += edit('main.js', s => s.replace(/export const VERSION = '[^']*'/, `export const VERSION = '${v}'`));
changed += edit('index.html', s => s.replace(/((?:styles\.css|css\/simple\.css|kit\/snicker-kit\.(?:css|js)|main\.js)\?v=)\d+\.\d+\.\d+/g, `$1${v}`));
const OWN = /((?:from|import)\s*\(?\s*['"]|new URL\(\s*['"])(\.{1,2}\/(?!(?:\.\.\/)?databender\/)[^'"?]+\.js)(?:\?v=[^'"]*)?(['"])/g;
const files = ['main.js', ...['engine', 'render', 'ui', 'tools'].flatMap(d => { try { return readdirSync(join(root, d)).filter(f => /\.m?js$/.test(f)).map(f => d + '/' + f); } catch { return []; } }), 'test/engine.test.mjs'];
for (const f of files) changed += edit(f, s => s.replace(OWN, (m, a, path, z) => { stamped++; return `${a}${path}?v=${v}${z}`; }));
console.log(`version ${v}: ${stamped} imports stamped, ${changed} files changed`);
