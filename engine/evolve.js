// Changed copies of a look (Evolve, More like this) and brand-new ones (Surprise me). Pure, no DOM.
// The first half, for the steps, follows Databender's engine/evolve.js; slices are always BMPs here.
// MIT License, Copyright (c) 2026 Brad Stefanov (snicker02)
import { EFFECTS, randomParams } from '../databender/engine/effects.js?v=3.8.1';
import { makeStep, cloneSteps } from '../databender/engine/pipeline.js?v=3.8.1';
import { VALUES, DISPLAY, PASS } from './looks.js?v=1.5.0';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), fit = (q, v) => { const st = q.step || 1; return +clamp(Math.round((v - q.min) / st) * st + q.min, q.min, q.max).toFixed(4); };

// what Surprise me draws from: one that moves things, then maybe a color, then maybe a finish
const has = (l) => l.filter((id) => EFFECTS[id]);
export const PARTS = {
  move: has(['datamosh', 'flowmelt', 'blocktrails', 'quadmosh', 'wavelet', 'pixelsort', 'drip', 'glitchbands', 'pixelstretch', 'wave', 'datasmear', 'kaleido', 'twirl', 'selfdisplace', 'crystal', 'quadtree',
    'blockshuffle', 'sliceshuffle', 'rowstutter', 'aecho', 'packetloss']),
  color: has(['rgbshift', 'channelswap', 'huerotate', 'gradmap', 'duotone', 'solarcurve', 'chromableed', 'palette']),
  finish: has(['bloom', 'contour', 'halftone', 'neon', 'radialchroma'])
};
// settings in pixels: Databender's ranges are for whole photos, slices are about 100 across
const PX = { motion: 9, size: 26, copies: 18, scale: 60, len: 34, amp: 12, dx: 24, dy: 24, px: 9, shift: 10, height: 20, max: 24, min: 4, cell: 7, rad: 8, speed: 2.5, frames: 10, steps: 16, step: 4, count: 10, blur: 4, blk: 16 };
const small = (def, p) => { for (const q of def.params) if (q.t === 'range' && PX[q.k] !== undefined && q.max > PX[q.k] * 2 && !(def.id === 'pixelstretch' && q.k === 'len') && !(def.id === 'twirl' && q.k === 'rad')) { const top = Math.max(q.min, PX[q.k]); if (Math.abs(p[q.k]) > top) p[q.k] = fit(q, Math.sign(p[q.k]) * (top * (0.4 + 0.6 * ((Math.abs(p[q.k]) * 7.31) % 1)))); } return p; };
const kindOf = (fx) => Object.keys(PARTS).find((k) => PARTS[k].includes(fx));
const NEEDS_B = { partner: 'b', colour: 'b', source: 'b', mode: 'phaseb' };   // Image B stays out unless you chose it
const seedOf = (r) => (r() * 4294967296) >>> 0, pick = (a, r) => a[Math.floor(r() * a.length)];

function newStep(kind, r) {
  const def = EFFECTS[pick(PARTS[kind], r)], p = randomParams(def, r);
  for (const q of def.params) if (NEEDS_B[q.k] && p[q.k] === NEEDS_B[q.k]) p[q.k] = q.def;
  if (def.id === 'gradmap' && p.pal === 'iris') p.pal = q0(def, 'pal');
  return makeStep(def.id, small(def, p), seedOf(r));
}
const q0 = (def, k) => def.params.find((q) => q.k === k).def;

/** A changed copy of `steps`. strength 0..1. Masks, selections, switched-off steps and hand-edited bytes are kept. */
export function evolveSteps(steps, strength, r = Math.random) {
  const o = cloneSteps(steps), k = Math.max(0.05, Math.min(1, strength));
  for (const s of o) {
    const def = EFFECTS[s.fx]; if (!s.on || def.raw) continue;
    if (r() < 0.15 + 0.4 * k) s.seed = seedOf(r);
    for (const q of def.params) {
      if (q.t === 'range') {
        if (r() > 0.4 + 0.35 * k) continue;
        const [lo, hi] = q.rnd || [q.min, q.max], v = +s.p[q.k];
        s.p[q.k] = fit(q, Math.max(Math.min(lo, v), Math.min(Math.max(hi, v), v + (r() + r() - 1) * Math.min(hi - lo, PX[q.k] ? PX[q.k] * 1.5 : 1e9) * (0.15 + 0.65 * k))));
      } else if ((q.t === 'seg' || q.t === 'select') && q.k !== 'fmt' && r() < 0.2 * k && s.p[q.k] !== 'iris') {
        const opts = (q.rndOpts || q.opts).map((x) => x[0]).filter((x) => x !== NEEDS_B[q.k] && x !== 'iris'); if (opts.length) s.p[q.k] = pick(opts, r);
      }
    }
  }
  const live = o.map((s, i) => (s.on && !EFFECTS[s.fx].raw ? i : -1)).filter((i) => i >= 0), d = r();
  if (d < 0.38 * k && live.length < 5) {   // one more step, of a kind it hasn't got if there is one
    const have = new Set(live.map((i) => kindOf(o[i].fx))), miss = ['color', 'finish', 'move'].filter((x) => !have.has(x)), kind = miss.length ? pick(miss, r) : pick(['color', 'finish', 'move'], r);
    const st = newStep(kind, r); if (kind === 'finish') o.push(st); else o.splice(kind === 'move' ? live[0] : live[live.length - 1] + 1, 0, st);
  } else if (d < 0.55 * k && live.length > 1) o.splice(pick(live, r), 1);
  else if (d < 0.7 * k && live.length > 1) { const i = pick(live, r), n = newStep(kindOf(o[i].fx) || 'color', r); n.sel = o[i].sel; n.mask = o[i].mask; o[i] = n; }
  return o;
}

const MODES = ['voxels', 'voxels', 'surface', 'cubes', 'volume', 'points', 'shells', 'wire', 'slices'], SHAPES = ['extrude', 'extrude', 'stack', 'cylinder', 'sphere'], AXES = ['x', 'y', 'z'];
const wob = (v, lo, hi, k, r) => +clamp(v + (r() + r() - 1) * (hi - lo) * k, lo, hi).toFixed(2);
const newPass = (r, n) => ({ id: seedOf(r), ...PASS, axis: pick(AXES, r), vary: r() < 0.3, every: r() < 0.2 ? 2 : 1, steps: Array.from({ length: n }, (_, i) => newStep(i ? 'color' : 'move', r)) });
function dress(o, r) {   // the settings a way of showing needs to look like something
  const { v, s } = o;
  if (v.render === 'surface' || v.render === 'shells') { v.blur = Math.max(v.blur, 1); s.d.smooth = Math.max(1, s.d.smooth); }
  if (v.render === 'volume') { s.d.look = pick(['glow', 'glow', 'xray', 'smoke'], r); s.d.gain = s.d.look === 'glow' ? 0.4 : 0.8; }
  if (v.render === 'slices') { s.d.spread = +(1.5 + r() * 2.5).toFixed(2); s.d.sliceStep = 4; }
  if (v.render === 'cubes') { s.d.cubeSize = +(0.65 + r() * 0.3).toFixed(2); s.d.jitter = +(r() * r() * 0.4).toFixed(2); }
  return o;
}
/** A changed copy of a look ({ v, s }). strength 0..1. The camera, a pass's own view axis and switched-off steps are kept. */
export function evolveLook(look, strength, r = Math.random) {
  const o = JSON.parse(JSON.stringify(look)), { v, s } = o, k = Math.max(0.05, Math.min(1, strength)), live = s.passes.filter((p) => p.on && p.steps.some((x) => x.on));
  if (!live.length) { const p = s.passes[0]; if (p.steps.length) s.passes.push(newPass(r, 1)); else s.passes[0] = newPass(r, 1); s.cur = s.passes.length - 1; }
  for (const p of live) {
    p.steps = evolveSteps(p.steps, k, r);
    if (p.axis !== 'view' && r() < 0.22 * k) p.axis = pick(AXES, r);
    if (r() < 0.15 * k) p.vary = !p.vary; if (p.mode === 'slices' && r() < 0.15 * k) p.every = 1 + Math.floor(r() * 3);
  }
  if (r() < 0.6 * k) { v.depth = wob(v.depth, 0.2, 1, 0.6 * k, r); v.relief = wob(v.relief, 0.3, 1, 0.6 * k, r); }
  if (r() < 0.22 * k) v.shape = pick(SHAPES, r);
  if (r() < 0.35 * k) { v.render = pick(MODES, r); dress(o, r); }
  const d = r(); if (d < 0.22 * k && s.passes.length < 3) s.passes.push(newPass(r, 1)); else if (d < 0.36 * k && live.length > 1) s.passes.splice(s.passes.indexOf(pick(live, r)), 1);
  s.cur = clamp(s.cur, 0, s.passes.length - 1); return JSON.stringify(o) === JSON.stringify(look) ? evolveLook(look, k + 0.2, r) : o;
}
/** A brand-new look: a shape, one or two passes and a way of showing it. */
export function surpriseLook(r = Math.random) {
  const s = { passes: [newPass(r, r() < 0.5 ? 2 : 1)], cur: 0, d: { ...DISPLAY } }; if (r() < 0.45) { s.passes.push(newPass(r, 1)); s.cur = 1; }
  return dress({ v: { ...VALUES, shape: pick(SHAPES, r), depth: +(0.4 + r() * 0.5).toFixed(2), relief: +(0.5 + r() * 0.5).toFixed(2), blur: +(0.4 + r()).toFixed(1), render: pick(MODES, r) }, s }, r);
}
