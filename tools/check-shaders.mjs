// Writes the viewer's GLSL ES 1.0 shaders to a temp folder and runs glslangValidator on each.
//   node tools/check-shaders.mjs
// MIT License, Copyright (c) 2026 Brad Stefanov (snicker02)
import { SHADERS } from '../render/view.js?v=1.4.0';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const dir = mkdtempSync(join(tmpdir(), 'db3d-')); let bad = 0;
for (const [name, src] of Object.entries(SHADERS)) {
  const f = join(dir, name.toLowerCase() + (name.endsWith('VS') ? '.vert' : '.frag'));
  writeFileSync(f, '#version 100\n' + src);
  try { execFileSync('glslangValidator', [f], { stdio: 'pipe' }); console.log('ok  ', name); }
  catch (e) { bad++; console.log('FAIL', name, String(e.stdout)); }
}
process.exit(bad ? 1 : 0);
