// Copies Databender's effect engine (and the three UI modules Databender3D reuses) into databender/,
// unchanged, and records where they came from in databender/VENDOR.json.
//   node tools/sync-databender.mjs <path to a clone of snicker02/Databender>
// Then run the tests. The files keep Databender's own ?v= tags, so they cache separately from this app's files.
// MIT License, Copyright (c) 2026 Brad Stefanov (snicker02)
import { readFileSync, writeFileSync, readdirSync, copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), src = process.argv[2];
if (!src) { console.error('usage: node tools/sync-databender.mjs <Databender clone>'); process.exit(1); }
const ver = (readFileSync(join(src, 'main.js'), 'utf8').match(/export const VERSION = '([^']+)'/) || [])[1] || '?';
let commit = '?'; try { commit = execFileSync('git', ['-C', src, 'rev-parse', 'HEAD']).toString().trim(); } catch { /* not a git clone */ }
const out = join(root, 'databender');
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'engine'), { recursive: true }); mkdirSync(join(out, 'ui'), { recursive: true });
const eng = readdirSync(join(src, 'engine')).filter(f => f.endsWith('.js'));
for (const f of eng) copyFileSync(join(src, 'engine', f), join(out, 'engine', f));
const UI = ['panel.js', 'stack.js', 'record.js'];
for (const f of UI) copyFileSync(join(src, 'ui', f), join(out, 'ui', f));
writeFileSync(join(out, 'VENDOR.json'), JSON.stringify({ from: 'https://github.com/snicker02/Databender', version: ver, commit, files: [...eng.map(f => 'engine/' + f), ...UI.map(f => 'ui/' + f)] }, null, 1) + '\n');
console.log(`Databender ${ver} (${commit.slice(0, 7)}): ${eng.length} engine + ${UI.length} ui files`);
if (ver !== '?') {
  // this app's imports of the vendored files follow Databender's version tag
  for (const f of ['main.js', 'engine/bend.js', 'test/engine.test.mjs']) {
    const p = join(root, f), s = readFileSync(p, 'utf8'), t = s.replace(/(\.\/(?:\.\.\/)?databender\/[^'"?]+\.js)\?v=[\d.]+/g, `$1?v=${ver}`).replace(/(\.\.\/databender\/[^'"?]+\.js)\?v=[\d.]+/g, `$1?v=${ver}`);
    if (s !== t) writeFileSync(p, t);
  }
}
