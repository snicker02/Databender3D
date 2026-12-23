// The looks: how the photo becomes a volume, the passes that glitch it, and how it is shown. Anything a look doesn't
// name is at its default. Steps are [effect, settings]; the settings are made for slices about 100 voxels wide.
// MIT License, Copyright (c) 2026 Brad Stefanov (snicker02)
import { EFFECTS, defaultParams } from '../databender/engine/effects.js?v=3.8.1';
import { makeStep } from '../databender/engine/pipeline.js?v=3.8.1';
import { hashStr, mixSeed } from '../databender/engine/util.js?v=3.8.1';

export const PLAIN = 'Just the photo';
// what a look sets: the source and view settings (main.js has their ranges) …
export const VALUES = { shape: 'extrude', res: 96, depth: 0.5, relief: 0.6, blur: 0, cutoff: 0.04, from: 'lum', invert: false, grad: null, render: 'voxels', matter: 'color', thr: 24, bg: '#0b0d11', shadeAmt: 0.85, pt: 1.15, box: false,
  ao: 0.6, fog: 0, fogStart: 0.3, fogBg: true, fogColor: '#6b7a8c', dof: 0, focus: 0 };
// … the ones under Display …
export const DISPLAY = { smooth: 1, cubeSize: 0.8, cubeBright: 0.6, jitter: 0, shellCount: 3, shellOpacity: 0.35, look: 'glow', steps: 192, gain: 1, spread: 0.8, sliceStep: 2, tol: 12, ghost: 0.15, clipAxis: 'off', clipPos: 0, clipFlip: false };
// … and the passes
export const PASS = { on: true, axis: 'z', basis: null, mode: 'slices', vary: true, from: 0, to: 100, every: 1, partner: 0 };
const grad = (name, ...c) => ({ name, stops: c.map((x, i) => [i / (c.length - 1), x]) });
const same = { vary: false };   // every slice glitches alike, so shapes run straight through the depth

export const LOOKS = {
  '': { [PLAIN]: { v: { blur: 0.6 } } },
  'Carved relief': {
    'Datamosh Block': { v: { depth: 0.6 }, passes: [[same, ['datamosh', { blk: 8, motion: 7, frames: 9, cover: 75, flow: 'swirl' }]]] },
    'Melting Wax': { v: { render: 'surface', blur: 1.2, relief: 0.8 }, d: { smooth: 2 }, passes: [[same, ['flowmelt', { field: 'curl', speed: 1.5, steps: 12, scale: 40, interp: 'sharp' }]], [{ axis: 'x', vary: false }, ['flowmelt', { field: 'curl', speed: 1, steps: 8, scale: 34, interp: 'sharp' }]]] },
    'Skyline': { v: { depth: 0.6, relief: 1, ao: 0.8, thr: 78 }, passes: [[same, ['quadtree', { min: 3, max: 16, detail: 70, outline: 'none' }]]] },
    'Shuffled Bricks': { v: { depth: 0.6, relief: 0.8 }, passes: [[{ axis: 'y' }, ['blockshuffle', { inten: 32 }]]] },
    'Torn Layers': { v: { depth: 0.7 }, passes: [[{ axis: 'x', vary: true, every: 3 }, ['rowstutter', { inten: 70 }]], [same, ['rgbshift', { ch: 2, px: 4 }]]] },
    'Stretched Taffy': { v: { depth: 0.7, blur: 0.8 }, passes: [[same, ['pixelstretch', { dir: 'right', pos: 38, len: 90, slits: 7 }]], [{ axis: 'x', vary: false }, ['pixelstretch', { dir: 'down', pos: 40, len: 55, slits: 5 }]]] },
    'Gravel': { v: { render: 'cubes', depth: 0.6, relief: 0.9 }, d: { cubeSize: 0.85, cubeBright: 0.8, jitter: 0.3 }, passes: [[same, ['selfdisplace', { amt: 14, axis: 'both', src: 'lum' }]]] }
  },
  'Round things': {
    'Glitch Planet': { v: { shape: 'sphere', relief: 0.5, blur: 0.8 }, passes: [[{ axis: 'y', vary: true, every: 2 }, ['slant', { bands: 3, slant: 1, height: 30 }]], [same, ['datamosh', { blk: 8, motion: 5, frames: 5, cover: 45, flow: 'chaos' }]]] },
    'Melted Globe': { v: { shape: 'sphere', relief: 0.6, blur: 1.4, render: 'surface' }, d: { smooth: 2 }, passes: [[{ axis: 'z', vary: false }, ['flowmelt', { field: 'vortex', speed: 1.5, steps: 16, scale: 44, interp: 'sharp' }]]] },
    'Broken Vase': { v: { shape: 'cylinder', relief: 0.45, blur: 0.8 }, passes: [[{ axis: 'x', vary: false }, ['sliceshuffle', { inten: 45 }]]] },
    'Twisted Column': { v: { shape: 'cylinder', relief: 0.5, blur: 1, render: 'surface' }, d: { smooth: 1 }, passes: [[{ axis: 'z', vary: false }, ['wave', { amp: 9, freq: 0.12 }]], [{ axis: 'x', vary: false }, ['wave', { amp: 6, freq: 0.09 }]]] },
    'Mandala Stone': { v: { shape: 'stack', depth: 0.45, relief: 0.75, blur: 0.8, render: 'surface' }, d: { smooth: 1 }, cam: [0.3, 0.2], passes: [[same, ['kaleido', { mode: 'kal', n: 8, rot: 15, cx: 42, cy: 42 }]]] },
    'Shattered Gem': { v: { shape: 'sphere', relief: 0.4, blur: 1 }, passes: [[{ axis: 'z', vary: false }, ['crystal', { size: 15, jit: 90, mode: 'shatter', shat: 9, grout: 0.5 }]], [{ axis: 'y', vary: false }, ['crystal', { size: 18, jit: 90, mode: 'shatter', shat: 7, grout: 0 }]]] }
  },
  'Light and smoke': {
    'X-ray': { v: { render: 'volume', depth: 0.7, blur: 0.8 }, d: { look: 'xray', gain: 0.9 }, passes: [[{ axis: 'x' }, ['datamosh', { blk: 8, motion: 8, frames: 8, cover: 70, flow: 'swirl' }]]] },
    'Glowing Cloud': { v: { render: 'volume', depth: 0.8, blur: 1.2, relief: 1 }, d: { look: 'glow', gain: 0.6 }, passes: [[same, ['flowmelt', { field: 'curl', speed: 2, steps: 14, scale: 36, interp: 'soft' }]], [{ axis: 'y', vary: false }, ['huerotate', { deg: 60 }]]] },
    'Smoke Bomb': { v: { render: 'volume', shape: 'sphere', relief: 0.9, blur: 1.5 }, d: { look: 'smoke', gain: 0.6 }, passes: [[{ axis: 'x', vary: false }, ['flowmelt', { field: 'bloom', speed: 2, steps: 16, scale: 40, interp: 'soft' }]]] },
    'Star Dust': { v: { render: 'points', depth: 0.9, relief: 1, pt: 0.75 }, passes: [[{ axis: 'y' }, ['wave', { amp: 7, freq: 0.16 }], ['datasmear', { amt: 25 }]]] },
    'Glass Shells': { v: { render: 'shells', shape: 'sphere', relief: 0.8, blur: 1.6 }, d: { shellCount: 4, shellOpacity: 0.28, smooth: 2 }, passes: [[{ axis: 'y', vary: false }, ['twirl', { str: 140, rad: 90, cx: 50, cy: 50 }]]] }
  },
  'Taken apart': {
    'Exploded': { v: { render: 'slices', shape: 'stack', depth: 0.5, relief: 0.35, blur: 0.5 }, d: { spread: 2.2, sliceStep: 5 }, cam: [0.8, 0.3], passes: [[{}, ['glitchbands', { count: 7, shift: 14, height: 14, split: 3, hits: 'off' }]]] },
    'Data Stream': { v: { depth: 0.6 }, passes: [[{ mode: 'volume' }, ['aecho', { px: 30, rows: 4, decay: 60, fmt: 'u8', mode: 'clip' }], ['burst', { rate: 14, len: 900, dens: 20, type: 'zero' }]]] },
    'Cut Open': { v: { shape: 'sphere', relief: 0.5, blur: 0.8 }, d: { clipAxis: 'x', clipPos: 0.05 }, passes: [[{ axis: 'x', vary: false }, ['contour', { bands: 7, mode: 'over', ink: 'dark', w: 1 }]], [{ axis: 'z' }, ['quadmosh', { max: 24, min: 4, detail: 45, motion: 6, frames: 4, cover: 60, flow: 'chaos', size: 'big', grid: 0 }]]] },
    'Only the Damage': { v: { depth: 0.7, matter: 'changed' }, d: { tol: 30, ghost: 0.12 }, passes: [[{ axis: 'x' }, ['blocktrails', { count: 6, size: 16, copies: 14, step: 3, curve: 40, dir: 'random', order: 'head' }]]] }
  },
  'Color and mood': {
    'Heat Map': { v: { depth: 0.8, relief: 1, blur: 1, grad: grad('Heat', '#1b0c42', '#6a1f6e', '#c8374a', '#f98c0a', '#fcf6a0') }, passes: [[same, ['pixelsort', { amt: 55, dir: 1 }]]] },
    'Neon Wire': { v: { render: 'wire', depth: 0.6, relief: 0.9, bg: '#07030f', grad: grad('Neon', '#2b1cff', '#ff2bd6', '#12e0ff') }, passes: [[same, ['quadtree', { min: 4, max: 16, detail: 60, outline: 'none' }]]] },
    'Foggy Ruins': { v: { depth: 1, relief: 1, fog: 0.75, fogStart: 0.2, fogBg: true, bg: '#5d6b7a', dof: 0.35 }, cam: [0.75, 0.3], passes: [[{ axis: 'x', every: 2 }, ['drip', { len: 24, dens: 45, thr: 45, dir: 'down', fade: 'off' }]], [same, ['blockshuffle', { inten: 18 }]]] },
    'Candy': { v: { render: 'cubes', shape: 'stack', depth: 0.4, relief: 0.6, bg: '#f4e9dc' }, d: { cubeSize: 0.9, cubeBright: 0.25, jitter: 0 }, passes: [[same, ['palette', { n: 7, mode: 'offset', amt: 40 }], ['huerotate', { deg: 300 }]]] }
  }
};
export const lookNames = () => Object.values(LOOKS).flatMap((g) => Object.keys(g));
const find = (n) => { for (const g of Object.values(LOOKS)) if (g[n]) return g[n]; return null; };
export const lookCam = (n) => (find(n) || {}).cam || [0.55, 0.38];   // turned, tilted
/** A look as { v, s }: the settings, and the app's own data ({ passes, cur, d }). Always the same for the same name. */
export function lookState(name) {
  const L = find(name) || {}, base = hashStr(name);
  const passes = (L.passes || [[{}]]).map(([p, ...steps], i) => ({ id: mixSeed(base, 1000 + i), ...PASS, ...p, steps: steps.map(([fx, q], j) => makeStep(fx, { ...defaultParams(EFFECTS[fx]), ...q }, mixSeed(base, i * 100 + j + 1))) }));
  return { v: { ...VALUES, ...L.v }, s: { passes, cur: passes.length - 1, d: { ...DISPLAY, ...L.d } } };
}
