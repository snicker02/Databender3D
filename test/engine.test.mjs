// Engine tests (no browser): node test/engine.test.mjs
// MIT License, Copyright (c) 2026 Brad Stefanov (snicker02)
import { buildVolume, sampleImage, occupancy, cloneVolume, fitImage, blurFitted } from '../engine/volume.js?v=1.6.0';
import { slicer, sliceList, runPass, passSig } from '../engine/bend.js?v=1.6.0';
import { voxelMesh, pointCloud, surfaceNets, mergeMeshes } from '../render/mesh.js?v=1.6.0';
import { toPLY, toOBJ, toSTL } from '../render/models.js?v=1.6.0';
import { buildScene, clipMask, changedMask, masks, MODES, MODEL_FORMATS } from '../render/scene.js?v=1.6.0';
import { EFFECT_LIST, randomParams } from '../databender/engine/effects.js?v=3.8.1';
import { makeStep } from '../databender/engine/pipeline.js?v=3.8.1';
import { mulberry32 } from '../databender/engine/util.js?v=3.8.1';
import { readFileSync, readdirSync } from 'node:fs';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
const img = sampleImage(128, 96);
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// --- image → volume, every shape
for (const shape of ['extrude', 'stack', 'cylinder', 'sphere']) {
  const v = buildVolume(img, { shape, res: 48, depth: 0.5, relief: 0.6, cutoff: 0.05 });
  const occ = occupancy(v, 24), n = occ.reduce((a, b) => a + b, 0);
  ok(v.rgb.length === v.X * v.Y * v.Z * 3, shape + ': size');
  ok(n > 50 && n < v.X * v.Y * v.Z, shape + ': has matter and space (' + n + ')');
}
const V = buildVolume(img, { shape: 'extrude', res: 40, depth: 0.6, relief: 0.8, cutoff: 0.02 });
ok(V.X === 40 && V.Y === 30, 'extrude keeps the image shape ' + V.X + '×' + V.Y + '×' + V.Z);

// --- pre-blur: off is a no-op, on smooths (less pixel-to-pixel change) and keeps the mean
{
  const F0 = fitImage(img, 64), F1 = blurFitted({ ...F0, rgb: F0.rgb.slice() }, 0), F2 = blurFitted({ ...F0, rgb: F0.rgb.slice() }, 2.5);
  ok(same(F0.rgb, F1.rgb), 'pre-blur 0 changes nothing');
  const rough = F => { let t = 0; for (let y = 0; y < F.h; y++) for (let x = 1; x < F.w; x++) t += Math.abs(F.rgb[(y * F.w + x) * 3] - F.rgb[(y * F.w + x - 1) * 3]); return t; };
  const mean = F => F.rgb.reduce((a, b) => a + b, 0) / F.rgb.length;
  ok(rough(F2) < rough(F0) * 0.6, 'pre-blur smooths: ' + (rough(F2) / rough(F0)).toFixed(2));
  ok(Math.abs(mean(F2) - mean(F0)) < 2, 'pre-blur keeps the mean brightness');
  const a = buildVolume(img, { shape: 'extrude', res: 48, blur: 0 }), b = buildVolume(img, { shape: 'extrude', res: 48, blur: 4 });
  ok(a.X === b.X && !same(a.rgb, b.rgb), 'pre-blur reaches the volume');
}

// --- surface colours come from matter at every smoothing level (no grey fallback specks)
{
  const Rv = cloneVolume(buildVolume(img, { shape: 'extrude', res: 64, depth: 0.5, relief: 0.7 }));
  for (let i = 0; i < Rv.rgb.length; i += 3) if (Rv.rgb[i] | Rv.rgb[i + 1] | Rv.rgb[i + 2]) { Rv.rgb[i] = 230; Rv.rgb[i + 1] = 20; Rv.rgb[i + 2] = 20; }
  const o2 = occupancy(Rv, 24);
  for (const smooth of [0, 1, 2, 3]) {
    const m = surfaceNets(Rv, o2, { smooth }); let bad = 0;
    for (let i = 0; i < m.count; i++) if (m.col[i * 3] !== 230 || m.col[i * 3 + 1] !== 20 || m.col[i * 3 + 2] !== 20) bad++;
    ok(m.count > 0 && bad === 0, `surface smooth ${smooth}: every vertex takes its colour from matter (${bad} off)`);
  }
}

// --- ambient occlusion: voxels and surfaces carry it, flat open faces stay unshaded, creases darken
{
  const occA = occupancy(V, 24), vmA = voxelMesh(V, occA), snA = surfaceNets(V, occA, { smooth: 1 });
  ok(vmA.ao && vmA.ao.length >= vmA.count && snA.ao && snA.ao.length >= snA.count, 'meshes carry AO');
  let open = 0, dark = 0; for (let i = 0; i < vmA.count; i++) { if (vmA.ao[i] === 255) open++; if (vmA.ao[i] < 255) dark++; }
  ok(open > dark && dark > 0, `voxel AO: mostly open, some occluded (${open} / ${dark})`);
  // a single voxel: nothing around it, so every corner is open
  const one = { X: 3, Y: 3, Z: 3, rgb: new Uint8Array(81) }, o1 = new Uint8Array(27); o1[13] = 1; one.rgb.fill(200);
  ok(voxelMesh(one, o1).ao.every(a => a === 255), 'lone voxel is fully open');
  // an L-shaped step: the inner corner is darker than the open top
  const L = { X: 4, Y: 4, Z: 4, rgb: new Uint8Array(192).fill(200) }, oL = new Uint8Array(64);
  for (let z = 0; z < 4; z++) for (let x = 0; x < 4; x++) { oL[(z * 4 + 0) * 4 + x] = 1; if (x === 0) oL[(z * 4 + 1) * 4 + x] = 1; }
  ok(Math.min(...voxelMesh(L, oL).ao) <= 170, 'inner corner of a step is occluded');
  const mm = mergeMeshes([vmA, pointCloud(V, occA)]);
  ok(!mm || mm.kind === 'tri', 'merge keeps kind');
  const ms = mergeMeshes([snA, snA]); ok(ms.ao && ms.ao.length === ms.count && ms.ao[snA.count] === snA.ao[0], 'merge keeps AO');
}

// --- the resolution limit
{
  const big = buildVolume(img, { shape: 'extrude', res: 400, depth: 1.5 });
  ok(big.X === 256 && big.Z <= 256, 'resolution caps at 256: ' + big.X + '×' + big.Y + '×' + big.Z);
}

// --- slicers are bijections on axis-aligned slicing
for (const axis of ['x', 'y', 'z']) {
  const sl = slicer(V, axis), seen = new Uint8Array(V.X * V.Y * V.Z);
  for (let k = 0; k < sl.N; k++) for (let j = 0; j < sl.H; j++) for (let i = 0; i < sl.W; i++) { const q = sl.map(i, j, k); if (q >= 0) seen[q]++; }
  ok(seen.every(c => c === 1), axis + ': every voxel exactly once');
}
// view slicer: gather covers every voxel
{
  const c = Math.cos(0.6), s = Math.sin(0.6);
  const sl = slicer(V, 'view', { r: [c, 0, -s], u: [0, 1, 0], f: [s, 0, c] }), G = sl.gather();
  ok(G.start[sl.N] === V.X * V.Y * V.Z, 'view gather covers every voxel');
}
ok(JSON.stringify(sliceList(10, 0, 100, 1)) === '[0,1,2,3,4,5,6,7,8,9]', 'slice list full');
ok(JSON.stringify(sliceList(10, 20, 60, 2)) === '[2,4]', 'slice list range/every');

// --- a pass with no steps (or an identity step) leaves the volume as it is
const step = (fx, p, seed = 7) => makeStep(fx, p, seed);
const inv2 = [step('invert', {}), step('invert', {})];
for (const axis of ['x', 'y', 'z', 'view']) for (const mode of ['slices', 'volume']) {
  const basis = { r: [Math.cos(0.4), 0, -Math.sin(0.4)], u: [0, 1, 0], f: [Math.sin(0.4), 0, Math.cos(0.4)] };
  const out = await runPass(V, { axis, basis, mode, steps: inv2, from: 0, to: 100, every: 1 }, V);
  ok(same(out.rgb, V.rgb), `double invert is identity (${axis}, ${mode})`);
}
const inv1 = await runPass(V, { axis: 'z', mode: 'slices', steps: [step('invert', {})], from: 0, to: 100, every: 1 }, V);
ok(inv1.rgb.every((x, i) => x === 255 - V.rgb[i]), 'invert on every slice inverts every voxel');
const half = await runPass(V, { axis: 'z', mode: 'slices', steps: [step('invert', {})], from: 0, to: 50, every: 1 }, V);
let changed = 0; for (let i = 0; i < V.rgb.length; i++) if (half.rgb[i] !== V.rgb[i]) changed++;
ok(changed > 0 && changed < V.rgb.length, 'slice range limits the pass');

// --- determinism, vary-per-slice, and every effect runs in both modes without throwing
const noise = [step('noise', { amt: 5 }, 99)];
const a = await runPass(V, { axis: 'y', mode: 'slices', steps: noise, vary: true }, V), b = await runPass(V, { axis: 'y', mode: 'slices', steps: noise, vary: true }, V);
ok(same(a.rgb, b.rgb), 'same seed, same result');
const r = mulberry32(5);
let ran = 0, threw = [];
for (const def of EFFECT_LIST) {
  if (!def.group) continue;
  for (const mode of ['slices', 'volume']) {
    try {
      const out = await runPass(V, { axis: mode === 'volume' ? 'view' : 'x', basis: { r: [1, 0, 0], u: [0, 1, 0], f: [0, 0, -1] }, mode, partner: 3, steps: [step(def.id, randomParams(def, r), 11)] }, V);
      if (out.rgb.length === V.rgb.length) ran++;
    } catch (e) { threw.push(def.id + '/' + mode + ': ' + e.message); }
  }
}
ok(!threw.length, 'every effect runs: ' + threw.join('; '));
console.log(`  ${ran} effect × mode runs`);
ok(passSig({ axis: 'z', steps: [] }) !== passSig({ axis: 'x', steps: [] }), 'signature sees the axis');

// --- meshing + model files
const occ = occupancy(V, 24);
const vm = voxelMesh(V, occ, { gap: 0 }), pc = pointCloud(V, occ), sn = surfaceNets(V, occ, { smooth: 1 });
ok(vm.count > 0 && vm.count % 3 === 0, 'voxel mesh has triangles ' + vm.count / 3);
ok(pc.count > 0, 'point cloud ' + pc.count);
ok(sn.count > 0 && sn.count % 3 === 0, 'surface nets ' + sn.count / 3);
const finite = m => { for (let i = 0; i < m.count * 3; i++) if (!Number.isFinite(m.pos[i]) || !Number.isFinite(m.nrm ? m.nrm[i] : 0)) return false; return true; };
ok(finite(vm) && finite(sn) && finite(pc), 'finite positions / normals');
// closed surface: every edge of the surface-net mesh is shared by exactly two triangles
{
  const key = (p, i) => p[i * 3].toFixed(4) + ',' + p[i * 3 + 1].toFixed(4) + ',' + p[i * 3 + 2].toFixed(4);
  const edges = new Map();
  for (let t = 0; t < sn.count; t += 3) for (let e = 0; e < 3; e++) {
    const a1 = key(sn.pos, t + e), b1 = key(sn.pos, t + (e + 1) % 3), k = a1 < b1 ? a1 + '|' + b1 : b1 + '|' + a1;
    edges.set(k, (edges.get(k) || 0) + 1);
  }
  let bad = 0; for (const c of edges.values()) if (c !== 2) bad++;
  ok(bad <= edges.size * 0.002, 'surface is (nearly) watertight: ' + bad + ' non-manifold edges of ' + edges.size);
}
const ply = toPLY(sn), obj = toOBJ(sn), stl = toSTL(sn), plyp = toPLY(pc);
ok(ply instanceof Uint8Array && new TextDecoder().decode(ply.slice(0, 3)) === 'ply', 'PLY header');
ok(obj.startsWith('#') && obj.includes('\nf '), 'OBJ faces');
ok(stl.length === 84 + 50 * (sn.count / 3), 'STL size');
ok(new TextDecoder().decode(plyp.slice(0, 400)).includes('element face 0'), 'point cloud PLY has no faces');

// --- display scenes: every Show as mode, Changed only, Cut-away
{
  const G = await runPass(V, { axis: 'z', mode: 'slices', steps: [step('invert', {})], from: 0, to: 40, every: 1 }, V);
  const basis = { r: [Math.cos(0.5), 0, -Math.sin(0.5)], u: [0, 1, 0], f: [Math.sin(0.5), 0, Math.cos(0.5)] };
  for (const { value: mode } of MODES) for (const matter of ['color', 'shape', 'changed']) for (const clipAxis of ['off', 'x', 'view']) {
    const sc = buildScene(G, V, { mode, thr: 24, matter, srcShape: matter === 'shape' ? occupancy(V, 24) : null, tol: 12, ghostAmt: 0.2,
      clip: { axis: clipAxis, pos: 0.1, flip: false }, toEye: [0.3, 0.4, 0.86], smooth: 1, cube: { size: 0.7, bright: 0.5, jitter: 0.2 },
      shells: { count: 3, opacity: 0.3 }, vol: { look: 'smoke', steps: 128, gain: 1 }, slices: { axis: clipAxis === 'view' ? 'view' : 'y', basis, spread: 1.5, step: 2 }, maxTex: 4096 });
    const tag = `${mode}/${matter}/${clipAxis}`;
    if (sc.type === 'mesh') {
      ok(sc.parts.length >= 1 && sc.parts.every(pt => pt.mesh.count >= 0), tag + ': parts');
      ok(!!MODEL_FORMATS[mode] && (!sc.model || finite(sc.model)), tag + ': model');
      if (sc.model && sc.model.kind === 'lines') ok(sc.model.count % 2 === 0, tag + ': line pairs');
      if (matter === 'changed') ok(sc.parts.length === 2 || mode === 'shells' || !sc.parts[0].mesh.count, tag + ': ghost part');
    } else if (sc.type === 'volume') {
      ok(sc.atlas && sc.atlas.data.length === sc.atlas.w * sc.atlas.h * 4 && sc.atlas.cols * G.X <= sc.atlas.w, tag + ': volume atlas');
    } else {
      ok(sc.count > 0 && sc.quads.length >= sc.count * 30 && sc.atlas.w <= 4096 && sc.atlas.h <= 4096, tag + ': slices ' + sc.count);
      ok(sc.dims.every(x => x > 0 && Number.isFinite(x)), tag + ': slice extents');
    }
  }
  // cut-away removes about half at pos 0, and flip keeps the other half
  const c0 = clipMask(V, { axis: 'z', pos: 0 }), c1 = clipMask(V, { axis: 'z', pos: 0, flip: true });
  let a0 = 0, both = 0; for (let i = 0; i < c0.length; i++) { a0 += c0[i]; if (c0[i] && c1[i]) both++; }
  ok(Math.abs(a0 / c0.length - 0.5) < 0.1, 'cut at 0 keeps about half: ' + (a0 / c0.length).toFixed(2));
  ok(both < c0.length * 0.05, 'flip keeps the other side');
  ok(clipMask(V, { axis: 'off' }) === null, 'cut off: no mask');
  // changed only: the first 40% of z slices were inverted, so changed voxels are exactly in those slices
  const ch = changedMask(G, V, 12); let inFront = 0, behind = 0;
  for (let z = 0, q = 0; z < V.Z; z++) for (let y = 0; y < V.Y; y++) for (let x = 0; x < V.X; x++, q++) if (ch[q]) { if (z >= V.Z - Math.ceil(V.Z * 0.4)) inFront++; else behind++; }
  ok(inFront > 0 && behind === 0, `changed mask follows the glitched slices (${inFront} / ${behind})`);
  const M = masks(G, V, { thr: 24, matter: 'changed', tol: 12 });
  let overlap = 0; for (let i = 0; i < M.occ.length; i++) if (M.occ[i] && M.ghost[i]) overlap++;
  ok(overlap === 0, 'changed and ghost never overlap');
  const wire = buildScene(V, V, { mode: 'wire', thr: 24, matter: 'color' }).model;
  const wply = toPLY(wire), wobj = toOBJ(wire);
  ok(new TextDecoder().decode(wply.slice(0, 400)).includes('element edge ' + wire.count / 2), 'wire PLY has edges');
  ok(/\nl \d+ \d+\n/.test(wobj), 'wire OBJ has lines');
}

// --- looks, Evolve and Surprise me: settings in range, a picture for each, and a camera that fits what is shown
{
  const { existsSync } = await import('node:fs');
  const { LOOKS, PLAIN, VALUES, DISPLAY, lookNames, lookState } = await import('../engine/looks.js?v=1.6.0'), { PARTS, evolveLook, surpriseLook } = await import('../engine/evolve.js?v=1.6.0'), { previewLook, frame } = await import('../engine/look.js?v=1.6.0');
  const { EFFECTS } = await import('../databender/engine/effects.js?v=3.8.1');
  const step = s => EFFECTS[s.fx] && EFFECTS[s.fx].params.every(q => q.t === 'range' ? s.p[q.k] >= q.min - 1e-6 && s.p[q.k] <= q.max + 1e-6 : !q.opts || q.opts.some(o => o[0] === s.p[q.k]));
  const fine = o => Object.keys(o.v).every(k => k in VALUES) && Object.keys(o.s.d).every(k => k in DISPLAY) && o.v.depth >= 0.05 && o.v.depth <= 1.5 && o.v.relief >= 0 && o.v.relief <= 1 && o.s.passes.length >= 1 && o.s.passes.length <= 3 && o.s.cur < o.s.passes.length
    && ['extrude', 'stack', 'cylinder', 'sphere'].includes(o.v.shape) && MODES.some(m => m.value === o.v.render) && o.s.passes.every(p => 'xyz'.includes(p.axis) && p.steps.every(step));
  const names = lookNames(); ok(new Set(names).size === names.length && names[0] === PLAIN && !lookState(PLAIN).s.passes[0].steps.length, 'look names are unique, the first is the plain photo');
  for (const n of names) { ok(fine(lookState(n)), n + ' in range'); ok(JSON.stringify(lookState(n)) === JSON.stringify(lookState(n)), n + ' always the same'); ok(existsSync(new URL('../thumbs/' + n.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.jpg', import.meta.url)), 'picture for ' + n); }
  for (const g of Object.values(LOOKS)) for (const [n, L] of Object.entries(g)) for (const [, ...st] of L.passes || []) ok(st.every(([fx, p]) => EFFECTS[fx] && Object.keys(p).every(k => EFFECTS[fx].params.some(q => q.k === k))), n + ': known effects and settings');
  ok(Object.values(PARTS).every(l => l.length > 4), 'Surprise me has effects to draw from');
  let bad = 0, moved = 0, same = 0;
  for (let i = 0; i < 3000; i++) { const p = i % 3 ? lookState(names[i % names.length]) : surpriseLook(), was = JSON.stringify(p), e = evolveLook(p, i / 3000); if (!fine(p) || !fine(e)) bad++; if (JSON.stringify(p) !== was) moved++; if (JSON.stringify(e) === was) same++; }
  ok(!bad && !moved && !same, `evolved looks: ${bad} out of range, ${moved} changed the original, ${same} unchanged of 3000`);
  const keep = lookState('Skyline'); keep.s.passes[0].axis = 'view'; keep.s.passes[0].basis = { r: [1, 0, 0], u: [0, 1, 0], f: [0, 0, -1] }; ok([...Array(200)].every(() => evolveLook(keep, 1).s.passes.some(p => p.axis === 'view')), 'a pass on its own view axis keeps it');
  for (const n of names) {
    const { v, s } = lookState(n), d = s.d, job = { src: { ...v, lut: null, res: 40 }, passes: s.passes, scene: { mode: v.render, thr: v.thr, matter: v.matter, tol: d.tol, ghostAmt: d.ghost, clip: { axis: d.clipAxis, pos: d.clipPos }, toEye: [0, 0, 1], smooth: d.smooth, cube: { size: d.cubeSize, bright: d.cubeBright, jitter: d.jitter }, shells: { count: d.shellCount, opacity: d.shellOpacity }, vol: d, slices: { axis: s.passes[s.cur].axis, spread: d.spread, step: d.sliceStep }, maxTex: 4096 } };
    const r = await previewLook(img, job, null), w = await runPass(r.src, s.passes[0], r.src); ok(w.rgb.every((x, i) => x === r.vols[0].rgb[i]), n + ' made beside the page equals the app\'s own');
    for (const a of [0.5, 1.6]) { const c = frame(r, 0.55, 0.38, a, 0.68); ok(c.dist >= 1.2 && c.dist <= 9 && c.target.every(Number.isFinite), n + ' can be framed at ' + a); }
  }
}

// --- every relative import carries a version tag
const files = ['main.js', ...['engine', 'render', 'ui'].flatMap(d => readdirSync(new URL('../' + d, import.meta.url)).filter(f => f.endsWith('.js')).map(f => d + '/' + f))];
const bad = [];
for (const f of files) {
  const s = readFileSync(new URL('../' + f, import.meta.url), 'utf8');
  for (const m of s.matchAll(/(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g)) if (!/\?v=\d+\.\d+\.\d+$/.test(m[1])) bad.push(f + ': ' + m[1]);
  for (const m of s.matchAll(/new URL\(['"](\.{1,2}\/[^'"]+)['"]/g)) if (!/\?v=\d+\.\d+\.\d+$/.test(m[1])) bad.push(f + ': ' + m[1]);
}
ok(!bad.length, 'version-tagged imports: ' + bad.join(', '));
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8'), ver = readFileSync(new URL('../main.js?v=1.6.0', import.meta.url), 'utf8').match(/VERSION = '([^']+)'/)[1];
ok(['styles.css', 'css/simple.css', 'kit/snicker-kit.css', 'kit/snicker-kit.js', 'main.js'].every(f => html.includes(f + '?v=' + ver)), 'index.html loads its files at ?v=' + ver);

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
