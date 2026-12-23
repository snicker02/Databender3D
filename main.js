// Databender3D — volume glitch engine. An image becomes a voxel volume; Databender's effect modules run on its
// slices (or on the whole volume as one byte stream); rotate it and run the next pass along the new view axis.
// MIT License, Copyright (c) 2026 Brad Stefanov (snicker02)
import { buildVolume, occupancy } from './engine/volume.js?v=1.6.0';
import { runPass, passSig } from './engine/bend.js?v=1.6.0';
import { buildScene, MODES, MODEL_FORMATS } from './render/scene.js?v=1.6.0';
import { createView } from './render/view.js?v=1.6.0';
import { toPLY, toOBJ, toSTL } from './render/models.js?v=1.6.0';
import { buildRack } from './databender/ui/panel.js?v=3.8.1';
import { createStack } from './databender/ui/stack.js?v=3.8.1';
import { recordVideo } from './databender/ui/record.js?v=3.8.1';
import { EFFECTS, GROUPS, randomParams } from './databender/engine/effects.js?v=3.8.1';
import { makeStep, randomSteps } from './databender/engine/pipeline.js?v=3.8.1';
import { mulberry32 } from './databender/engine/util.js?v=3.8.1';
import { OnPicture } from './ui/onpicture.js?v=1.6.0';
import { samplePicture } from './engine/sample.js?v=1.6.0';
import { lookNames } from './engine/looks.js?v=1.6.0';

export const VERSION = '1.6.0';
const APP = 'Databender3D';
const $ = id => document.getElementById(id);
const rseed = () => (Math.random() * 4294967296) >>> 0;
const store = { get(k, d) { try { const v = localStorage.getItem(APP + '.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(APP + '.' + k, JSON.stringify(v)); } catch { /* private mode */ } } };

// ------------------------------------------------------------------ state
const AXES = { z: 'Z (front)', x: 'X (side)', y: 'Y (top)', view: 'View' };
const passLabel = p => (p.on ? '' : 'off · ') + AXES[p.axis] + ' axis · ' + (p.mode === 'volume' ? 'whole volume' : 'slices') + ' · ' + p.steps.length + ' step' + (p.steps.length === 1 ? '' : 's');
const newPass = (o = {}) => ({ id: rseed(), on: true, axis: 'z', basis: null, mode: 'slices', vary: true, from: 0, to: 100, every: 1, partner: 0, steps: [], ...o });
// display settings for the Show as modes, Changed only and Cut-away
const DISPLAY = { smooth: 1, cubeSize: 0.8, cubeBright: 0.6, jitter: 0, shellCount: 3, shellOpacity: 0.35, look: 'glow', steps: 192, gain: 1,
  spread: 0.8, sliceStep: 2, tol: 12, ghost: 0.15, clipAxis: 'off', clipPos: 0, clipFlip: false };
let S = { passes: [newPass()], cur: 0, d: { ...DISPLAY } };   // the app's own data: Undo / Redo and recipes cover it
let editIdx = -1;                                    // step of the current pass being edited live (-1: none)
const cur = () => S.passes[Math.min(S.cur, S.passes.length - 1)];

const E = { img: null, imgName: 'sample', srcVol: null, srcSig: '', vols: [], sigs: [], shape: null, shapeSig: '',
  job: 0, running: false, mesh: null, meshInfo: '', pending: false, worker: null, workerOk: true, restoring: false };

// ------------------------------------------------------------------ view
const canvas = $('gl');
const view = createView(canvas, {
  onDraw: () => { if (cur().axis === 'view') hud(); },
  // a cut along the view axis follows the camera: re-cut when an orbit ends (or while auto-rotate turns it)
  onCameraEnd: () => { pic.moved(); if (S.d.clipAxis === 'view') remeshSoon(); },
  onCamera: () => { if (view.auto && S.d.clipAxis === 'view') remeshSoon(400); },
});
// ---------- photos ----------
// The one in use, and those that Undo or Original photo may need again: { id, img, name, builtIn, first }.
// first: the one you started from, on a photo made with Apply.
const photos = new Map(); let photoN = 0;
function addPhoto(p) { p.id = ++photoN; photos.set(p.id, p); return p; }
function usePhoto(p) { if (E.photo) E.photo.cam = pic.camera(); E.photo = p; E.img = p.img; E.imgName = p.name; E.builtIn = !!p.builtIn; E.srcSig = ''; }
function photo() { if (!E.img) usePhoto(addPhoto({ img: samplePicture(480, 320), name: 'sample', builtIn: true })); return E.photo; }
function prunePhotos() {
  const id = s => parseInt(s, 10);
  while (H.i > 1 && new Set(H.list.map(id)).size > 10) { H.list.shift(); H.i--; }   // at most ten in the history
  const used = new Set([E.photo, ...H.list.map(s => photos.get(id(s)))]); for (const p of [...used]) if (p && p.first) used.add(p.first);
  for (const [k, p] of photos) if (!used.has(p)) photos.delete(k);
}
// what you see, as a photo: cut to what is there, on black when the background is dark (dark means empty in a volume)
function takePicture() {
  const k = 1600 / Math.max(canvas.width, canvas.height), w = Math.round(canvas.width * k), h = Math.round(canvas.height * k), bg = view.bg, n = parseInt(String(bg).slice(1), 16);
  const dark = ((n >> 16) * 0.3 + (n >> 8 & 255) * 0.59 + (n & 255) * 0.11) < 50;
  if (dark) view.bg = '#000000'; let c; try { c = view.renderTo(w, h, { box: false }); } finally { view.bg = bg; } if (!c) return null;
  const px = c.getContext('2d').getImageData(0, 0, w, h).data; let x0 = 0, y0 = 0, x1 = w, y1 = h;
  if (dark) {
    x0 = w; y0 = h; x1 = y1 = 0; for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) if (px[i] + px[i + 1] + px[i + 2] > 24) { if (x < x0) x0 = x; if (x >= x1) x1 = x + 1; if (y < y0) y0 = y; if (y >= y1) y1 = y + 1; }
    if (x1 - x0 < 8 || y1 - y0 < 8) return null;
  }
  const s = Math.min(1, 1024 / Math.max(x1 - x0, y1 - y0)), o = document.createElement('canvas'); o.width = Math.max(1, Math.round((x1 - x0) * s)); o.height = Math.max(1, Math.round((y1 - y0) * s));
  const g = o.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(c, x0, y0, x1 - x0, y1 - y0, 0, 0, o.width, o.height);
  const now = photo(); return addPhoto({ img: g.getImageData(0, 0, o.width, o.height), name: now.name, first: now.first || now });
}
function originalPhoto() {   // in the look you have now
  if (!photo().first) { kit.toast('This is the original'); return; }
  clearTimeout(commitT); commit(); usePhoto(E.photo.first); pic.loaded(); commit(); applyNow(); kit.toast('Back to the original photo');
}
// ---------- the controls on the picture (ui/onpicture.js) ----------
const pic = new OnPicture({
  view, version: VERSION, toast: m => kit.toast(m), image: () => photo().img, builtIn: () => !!E.builtIn, applied: () => !!(E.photo && E.photo.first), takePicture, originalPhoto, ready: () => !view.lost && glOk && !E.recording,
  state: () => { const v = { ...kit.values }; delete v.confirm; return JSON.parse(JSON.stringify({ v, s: S })); },
  // what engine/look.js needs to make a look, and what render/view.js needs to draw it small
  job: o => ({ src: srcOpts(k => o.v[k]), passes: JSON.parse(JSON.stringify(o.s.passes)), scene: sceneOpts(k => o.v[k], o.s.d, o.s.passes[Math.min(o.s.cur, o.s.passes.length - 1)]) }),
  seenAs: o => ({ bg: o.v.bg, shade: o.v.shadeAmt, pt: o.v.pt, ao: o.v.ao, fog: o.v.fog, fogStart: o.v.fogStart, fogBg: o.v.fogBg, fogColor: o.v.fogColor, dof: o.v.dof, focus: o.v.focus }),
  // made: the finished volumes, when they were already made beside the page
  // photo: from Apply, the picture they were made from
  adopt(o, made, photo) {
    clearTimeout(commitT); commit(); if (photo) usePhoto(photo); E.restoring = true;
    try { const { auto, spin, ...v } = o.v; kit.setAll(v, { nocommit: true }); } finally { E.restoring = false; }
    S = JSON.parse(JSON.stringify(o.s)); editIdx = -1; E.pending = false;
    if (made) { if (E.running) { killWorker(); E.running = false; busy(false); } E.srcVol = made.src; E.srcSig = srcSig(); E.vols = made.vols; E.sigs = S.passes.map(passSig); E.shapeSig = ''; }
    syncLook(); kit.rebuild('passes'); kit.rebuild('display'); renderSteps(); syncEditing(); commit(); applyNow();
  },
  spin(on) { if (on === undefined) return kit.get('auto'); kit.set('auto', on); onParam('auto', on); },
});
const glOk = view.init();
if (!glOk) $('nogl').hidden = false;
const coarse = matchMedia('(pointer: coarse)').matches;
$('hint').textContent = coarse ? 'drag orbit · pinch zoom · two fingers pan · double-tap reset' : 'drag orbit · right / Shift-drag pan · wheel zoom · double-click reset';

// ------------------------------------------------------------------ kit
const GROUP_ICONS = { bytes: 'dot', displace: 'warp', channels: 'color', sort: 'layers', codec: 'render', mosh: 'anim', combine: 'swap', signal: 'light',
  artcolour: 'color', artform: 'shape', find: 'search', mangle: 'random', struct: 'tidy', chunk: 'crop', audio: 'curve' };
const SOURCE_IDS = new Set(['shape', 'res', 'depth', 'relief', 'blur', 'cutoff', 'from', 'invert', 'grad']);
const MESH_IDS = new Set(['render', 'matter', 'thr', 'upto']);

const rack = buildRack($('fxRack'), {
  onApply: (fx, p) => addStep(fx, p),
  onParam: (fx, p) => {
    const st = cur().steps[editIdx];
    if (!st || st.fx !== fx) return;
    st.p = { ...p }; renderSteps(); commitSoon(); request();
  },
  onFocusFx: () => {},
  onDice: (fx, onlyControls) => {
    const def = EFFECTS[fx], p = randomParams(def, mulberry32(rseed()));
    rack.set(fx, p);
    const st = cur().steps[editIdx];
    if (st && st.fx === fx) { st.p = { ...rack.get(fx) }; if (!onlyControls) st.seed = rseed(); renderSteps(); commit(); onlyControls ? request() : applyNow(); return; }
    if (!onlyControls) addStep(fx, rack.get(fx));
  },
});
const groupDetails = [...$('fxRack').querySelectorAll('details.fxgroup')];
groupDetails.forEach(d => d.classList.add('sk-legacy'));
const groupName = Object.fromEntries(GROUPS.map(g => [g[0], g[1]]));

const stack = createStack($('stack'), {
  select: i => { editIdx = editIdx === i ? -1 : i; syncEditing(); renderSteps(); },
  toggle: i => { const s = cur().steps[i]; s.on = !s.on; renderSteps(); commit(); applyNow(); },
  remove: i => { cur().steps.splice(i, 1); if (editIdx === i) editIdx = -1; else if (editIdx > i) editIdx--; syncEditing(); renderSteps(); commit(); applyNow(); },
  move: (i, d) => { const a = cur().steps, j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; if (editIdx === i) editIdx = j; else if (editIdx === j) editIdx = i; renderSteps(); commit(); applyNow(); },
  reseed: i => { cur().steps[i].seed = rseed(); renderSteps(); commit(); applyNow(); },
});

const confirmDefault = store.get('confirm', true);
const sections = [
  { id: 'source', title: 'Source', icon: 'open', params: [
    { id: 'load', label: 'Load image…', icon: 'open', run: () => $('file').click() },
    { id: 'use', label: 'Apply as photo', icon: 'swap', wide: true, tip: 'The picture as it is now becomes your photo, and the look starts over from it', run: () => pic.applyIt() },
    { id: 'orig', label: 'Original photo', icon: 'undo', wide: true, tip: 'Go back to the photo you started from; the look stays', run: () => originalPhoto() },
    { id: 'shape', label: 'Shape', value: 'extrude', wide: true, dropdown: true, options: [{ value: 'extrude', label: 'Extrude' }, { value: 'stack', label: 'Stack' }, { value: 'cylinder', label: 'Cylinder' }, { value: 'sphere', label: 'Sphere' }],
      tip: 'Extrude: brightness is height. Stack: the image runs through the depth, Relief tapers it. Cylinder / Sphere: the image wraps around, brightness pushes the surface out.' },
    { id: 'res', label: 'Resolution', value: 96, min: 32, max: 256, int: true, unit: ' vox', tip: 'Voxels along the long side (up to 256). Time and memory grow with the cube of this: 256 is about 4× the work of 160, and a View-axis pass on a 256 sphere takes several seconds.' },
    { id: 'depth', label: 'Depth', value: 0.5, min: 0.05, max: 1.5, step: 0.01, tip: 'Depth of Extrude / Stack volumes, as a fraction of the resolution' },
    { id: 'relief', label: 'Relief', value: 0.6, min: 0, max: 1, step: 0.01 },
    { id: 'blur', label: 'Pre-blur', value: 0, min: 0, max: 10, step: 0.1, unit: '%', tip: 'Smooth the image before it becomes a volume: softer relief, fewer stray voxels. Measured as a share of the long side, so it looks the same at any resolution.' },
    { id: 'cutoff', label: 'Cutoff', value: 0.04, min: 0, max: 0.95, step: 0.01, tip: 'Pixels darker than this make no matter' },
    { id: 'from', wide: true, label: 'Height from', value: 'lum', options: [{ value: 'lum', label: 'Lum' }, { value: 'r', label: 'R' }, { value: 'g', label: 'G' }, { value: 'b', label: 'B' }] },
    { id: 'invert', label: 'Invert height', value: false },
    { id: 'grad', label: 'Color by depth', type: 'gradient', value: null, clearTip: 'Use the image colors', tip: 'An Iris gradient colors the volume by depth instead of the image colors' },
    { type: 'group', label: 'Apply' },
    { id: 'confirm', label: 'Confirm changes before applying', value: confirmDefault, norand: true, tip: 'On: changes to the volume, a pass or an edited step wait for Apply (or Enter). Effects you add apply at once.' },
  ] },
  { id: 'passes', title: 'Passes', icon: 'layers', build: buildPasses },
  { id: 'display', title: 'Display', icon: 'render', build: buildDisplay },
  { id: 'steps', title: 'Steps', icon: 'batch', el: $('secSteps') },
  { id: 'view', title: 'View', icon: 'camera', params: [
    { id: 'render', wide: true, dropdown: true, label: 'Show as', value: 'voxels', options: MODES, tip: 'Each mode has its own settings under Display' },
    { id: 'matter', wide: true, dropdown: true, label: 'Matter', value: 'color', options: [{ value: 'color', label: 'Glitched' }, { value: 'shape', label: 'Keep shape' }, { value: 'changed', label: 'Changed only' }],
      tip: 'Glitched: any voxel brighter than the threshold is matter, so glitches carve holes and grow new matter. Keep shape: the source shape stays, glitches only recolor it. Changed only: just the voxels the glitches altered (tolerance and ghost under Display).' },
    { id: 'thr', label: 'Threshold', value: 24, min: 0, max: 200, int: true, tip: 'How bright a voxel must be to count as matter' },
    { id: 'upto', wide: true, label: 'Show passes', value: 'all', options: [{ value: 'all', label: 'All' }, { value: 'cur', label: 'Up to selected' }] },
    { type: 'group', label: 'Look' },
    { id: 'bg', label: 'Background', value: '#0b0d11' },
    { id: 'shadeAmt', label: 'Shading', value: 0.85, min: 0, max: 1, step: 0.01 },
    { id: 'pt', label: 'Point size', value: 1.15, min: 0.3, max: 4, step: 0.05 },
    { id: 'box', label: 'Bounding box', value: true },
    { id: 'auto', label: 'Auto-rotate', value: false },
    { id: 'spin', label: 'Spin speed', value: 0.25, min: 0.02, max: 1.5, step: 0.01 },
    { id: 'reset', label: 'Reset view', icon: 'reset', run: () => view.reset() },
    { type: 'group', label: 'Atmosphere & lens' },
    { id: 'ao', label: 'Ambient occlusion', value: 0.6, min: 0, max: 1, step: 0.01, tip: 'Darken creases and corners where matter crowds in (Voxels, Surface, Shells)' },
    { id: 'fog', label: 'Fog', value: 0, min: 0, max: 1, step: 0.01, tip: 'Fade the far side of the volume into the fog color' },
    { id: 'fogStart', label: 'Fog start', value: 0.3, min: 0, max: 1, step: 0.01, tip: 'Where the fog begins: 0 at the front of the volume, 1 at the back' },
    { id: 'fogBg', label: 'Fog matches background', value: true },
    { id: 'fogColor', label: 'Fog color', value: '#6b7a8c' },
    { id: 'dof', label: 'Depth of field', value: 0, min: 0, max: 1, step: 0.01, tip: 'Blur what is nearer or farther than the focus. Turning it on costs two extra render passes.' },
    { id: 'focus', label: 'Focus', value: 0, min: -1, max: 1, step: 0.01, tip: '0 focuses on the orbit center (pan to move it); below 0 is nearer, above 0 is farther' },
    { type: 'group', label: 'Turntable video' },
    { id: 'recSec', label: 'Seconds', value: 6, min: 1, max: 30, step: 0.5 },
    { id: 'recFps', wide: true, label: 'FPS', value: 30, options: [24, 30, 60] },
    { id: 'recTurn', label: 'Turn', value: 360, min: 0, max: 720, int: true, unit: '°' },
    { id: 'recQ', wide: true, label: 'Quality', value: 'high', options: [{ value: 'standard', label: 'Std' }, { value: 'high', label: 'High' }, { value: 'max', label: 'Max' }] },
  ] },
  ...groupDetails.map(d => ({ id: 'fx-' + d.dataset.group, title: groupName[d.dataset.group] || d.dataset.group, icon: GROUP_ICONS[d.dataset.group] || 'warp', el: d })),
];

// own history (so Undo / Redo always apply at once, even in confirm mode)
const H = { list: [], i: -1 };
const snap = () => { const v = { ...kit.values }; delete v.confirm; return photo().id + '|' + JSON.stringify({ v, s: S }); };   // which photo, and the settings
function commit() {
  if (E.restoring) return;
  clearTimeout(commitT);
  const s = snap(); if (H.i >= 0 && H.list[H.i] === s) return;
  H.list = H.list.slice(0, H.i + 1); H.list.push(s); if (H.list.length > 200) H.list.shift(); H.i = H.list.length - 1; prunePhotos();
  kit.syncHistory();
}
let commitT = 0;
const commitSoon = () => { clearTimeout(commitT); commitT = setTimeout(commit, 350); };
function restore(s) {
  const cut = s.indexOf('|'), ph = photos.get(+s.slice(0, cut)), o = JSON.parse(s.slice(cut + 1));
  if (ph && ph !== E.photo) { usePhoto(ph); pic.loaded(); if (ph.cam) pic.camera(ph.cam); }   // seen from where you left it
  E.restoring = true;
  try { kit.setAll(o.v, { nocommit: true }); S = o.s; editIdx = -1; } finally { E.restoring = false; }
  if (!S.d) S.d = { ...DISPLAY };
  syncLook(); kit.rebuild('passes'); kit.rebuild('display'); renderSteps(); syncEditing(); applyNow();
}

// what each setup shows: every effect is one item, and so is each row of buttons
for (const n of document.querySelectorAll('#fxRack .fx')) { n.dataset.item = 'fx.' + n.dataset.fx; n.dataset.itemLabel = n.querySelector('.fxname').textContent; }
{ const name = (n, id, label) => { n.dataset.item = id; n.dataset.itemLabel = label; }; name($('stack'), 'stack', 'List of steps'); name($('bRandSteps').parentElement, 'steps.random', 'Random steps, Clear'); }
const B = pic.btn, onPic = 'On the picture';
const levels = {
  simple: ['top.undo', 'top.export', 'bar.photo', 'bar.looks', 'bar.more', 'bar.evolve', 'bar.surprise', 'bar.apply', 'bar.spin', 'bar.view', 'hint'],
  labels: { export: 'Save' },
  save: () => { const r = Math.min(2, 2560 / Math.max(canvas.width, canvas.height)); exportImage({ w: Math.round(canvas.width * r), h: Math.round(canvas.height * r), ext: 'png', mime: 'image/png' }); },
  items: [
    { id: 'bar.photo', label: 'Photo', group: onPic, tip: 'Use your own photo', els: [B.photo] },
    { id: 'bar.looks', label: 'Looks', group: onPic, tip: 'Every look as a picture', els: [B.looks] },
    { id: 'bar.more', label: 'More like this', group: onPic, tip: 'Eight variations to pick from', els: [B.more] },
    { id: 'bar.evolve', label: 'Evolve', group: onPic, tip: 'Change it a little', els: [B.evolve] },
    { id: 'bar.surprise', label: 'Surprise me', group: onPic, tip: 'A brand-new look', els: [B.surprise] },
    { id: 'bar.apply', label: 'Apply', group: onPic, tip: 'The picture becomes your photo; Photo has the way back', els: [B.apply] },
    { id: 'bar.spin', label: 'Spin', group: onPic, tip: 'Turn it slowly', els: [B.spin] },
    { id: 'bar.view', label: 'Reset view', group: onPic, tip: 'Shows once you have moved', els: [B.view] },
    { id: 'hint', label: 'Mouse and touch hint', group: onPic, els: [$('hint')] },
    { id: 'hud', label: 'Size and pass', group: onPic, tip: 'In the corner', els: [$('hud')] },
  ],
  note: false,   // every look sets dozens of values: "hidden in use" would always be on
  onChange: () => { if (E.pending && !kit.itemShown('confirm')) applyNow(); },
};
// without the Apply switch in sight nothing may wait for it
const waits = () => kit.get('confirm') && kit.itemShown('confirm');

const kit = window.SnickerKit.create({
  app: APP, version: VERSION, viewer: $('viewer'), sections, levels,
  presets: lookNames().map(n => ({ name: n, run: () => pic.pick(n) })), presetFiles: false,
  history: {
    undo: () => { commit(); if (H.i > 0) restore(H.list[--H.i]); kit.syncHistory(); },
    redo: () => { if (H.i < H.list.length - 1) restore(H.list[++H.i]); kit.syncHistory(); },
    state: () => ({ undo: H.i > 0, redo: H.i < H.list.length - 1 }),
  },
  actions: {
    open: () => $('file').click(),
    random: () => randomStepsNow(),
    reset: () => { S = { passes: [newPass()], cur: 0, d: { ...DISPLAY } }; editIdx = -1; view.reset(); syncLook(); kit.rebuild('passes'); kit.rebuild('display'); renderSteps(); syncEditing(); commit(); applyNow(); },
    shelf: window.SnickerShelf ? () => $('btnShelf').click() : null,
  },
  export: {
    formats: ['png', 'jpg', 'webp'],
    source: () => [canvas.width || 1280, canvas.height || 720],
    maxSize: 8192,
    run: o => exportImage(o),
    extra: [
      { label: 'Turntable MP4', icon: 'anim', run: o => exportVideo('mp4', o) },
      { label: 'Turntable WebM', icon: 'anim', run: o => exportVideo('webm', o) },
      { label: '3D model PLY (colors)', icon: 'shape', run: () => exportModel('ply') },
      { label: '3D model OBJ (colors)', icon: 'shape', run: () => exportModel('obj') },
      { label: '3D model STL (print)', icon: 'shape', run: () => exportModel('stl') },
    ],
  },
  keys: [['R', 'Random steps in the selected pass'], ['N', 'New pass on the view axis'], ['Enter', 'Apply (confirm mode)'], ['Double-click', 'Reset the view']],
  about: 'Databender3D turns an image into a voxel volume and databends it with Databender’s effects. A pass slices the volume along an axis and runs its steps on every slice as a real BMP — or, in Volume mode, on the whole volume as one byte stream. Rotate the view, add a pass on the View axis, and the next glitch runs across the new direction. Voxels, points or a solid surface; PNG, MP4 / WebM turntables and PLY / OBJ / STL models.',
  onChange: (id, v) => onParam(id, v),
});
window.__kit = kit;
// long labels get the full row
for (const c of document.querySelectorAll('.sk-cell')) { const l = c.querySelector('.sk-lab'); if (l && l.textContent.length > 12) c.classList.add('wide'); }

const applyBtn = document.createElement('button');
applyBtn.type = 'button'; applyBtn.id = 'btnApply'; applyBtn.textContent = 'Apply'; applyBtn.hidden = true;
applyBtn.title = 'Apply the waiting changes (Enter)';
applyBtn.addEventListener('click', applyNow);
kit.addTop(applyBtn);

function onParam(id, v) {
  if (id === 'confirm') { store.set('confirm', !!v); if (!v && E.pending) applyNow(); return; }
  if (E.restoring) return;
  if (SOURCE_IDS.has(id)) { commitSoon(); request(); return; }
  if (MESH_IDS.has(id)) { commitSoon(); if (id === 'render' || id === 'matter') kit.rebuild('display'); remesh(); return; }
  syncLook(); commitSoon();
}
function syncLook() {
  const g = k => kit.get(k);
  view.bg = g('bg'); view.shade = g('shadeAmt'); view.pt = g('pt'); view.box = g('box'); view.auto = g('auto'); view.spin = g('spin');
  view.ao = g('ao'); view.fog = g('fog'); view.fogStart = g('fogStart'); view.fogBg = g('fogBg'); view.fogColor = g('fogColor'); view.dof = g('dof'); view.focus = g('focus');
  view.redraw();
}

// ------------------------------------------------------------------ confirm mode
function request() {
  if (waits()) { E.pending = true; syncApply(); return; }
  recompute();
}
function applyNow() { E.pending = false; syncApply(); recompute(); }
function syncApply() { applyBtn.hidden = !E.pending; applyBtn.classList.toggle('pending', E.pending); }
addEventListener('keydown', e => {
  if (e.key !== 'Enter' || !E.pending) return;
  const t = e.target; if (t && (t.tagName === 'BUTTON' || t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && !/^(range|checkbox|radio)$/.test(t.type)))) return;
  e.preventDefault(); applyNow();
});
addEventListener('keydown', e => {
  const t = e.target; if (e.ctrlKey || e.metaKey || e.altKey || (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && !/^(range|checkbox|radio)$/.test(t.type))) return;
  if (pic.open()) return;
  const simple = document.body.classList.contains('sk-simple');
  if (e.key === 'r' || e.key === 'R') { e.preventDefault(); simple ? pic.surprise() : randomStepsNow(); }
  else if (!simple && (e.key === 'n' || e.key === 'N')) { e.preventDefault(); newViewPass(); }
});

// ------------------------------------------------------------------ steps / passes
function addStep(fx, p) {
  const ps = cur();
  ps.steps.push(makeStep(fx, p, rseed()));
  editIdx = ps.steps.length - 1;
  syncEditing(); renderSteps(); commit(); applyNow();
}
function randomStepsNow() {
  const r = mulberry32(rseed()), n = 2 + Math.floor(r() * 3);
  cur().steps.push(...randomSteps(r, n, 'bmp', rseed()));
  editIdx = -1; syncEditing(); renderSteps(); commit(); applyNow();
}
$('bRandSteps').addEventListener('click', randomStepsNow);
$('bLooks').addEventListener('click', () => pic.openLooks());
$('bGrid').addEventListener('click', () => pic.openGrid(false));
$('bClearSteps').addEventListener('click', () => { if (!cur().steps.length) return; cur().steps = []; editIdx = -1; syncEditing(); renderSteps(); commit(); applyNow(); });

function syncEditing() {
  const st = cur().steps[editIdx];
  if (st) { rack.set(st.fx, st.p); rack.setEditing(st.fx, editIdx); } else rack.setEditing(null, -1);
}
function renderSteps() {
  const ps = cur();
  stack.render(ps.steps, { fmt: 'bmp' }, editIdx);
  $('stepsFor').textContent = 'Pass ' + (S.cur + 1) + ' · ' + passLabel(ps);
}

const capBasis = () => { const b = view.basis(), r = a => a.map(x => +x.toFixed(4)); return { r: r(b.r), u: r(b.u), f: r(b.f) }; };
function selectPass(i) { S.cur = i; editIdx = -1; syncEditing(); kit.rebuild('passes'); renderSteps(); hud(); if (kit.get('upto') === 'cur' || kit.get('render') === 'slices') remesh(); }
function newViewPass() {
  S.passes.push(newPass({ axis: 'view', basis: capBasis() }));
  selectPass(S.passes.length - 1); commit(); kit.toast('New pass along the view axis — add effects to it');
}

function buildPasses(grid, k) {
  S.passes.forEach((p, i) => {
    const isCur = i === S.cur;
    grid.appendChild(k.block({
      title: 'Pass ' + (i + 1), sub: passLabel(p), folded: !isCur,
      onFold: () => selectPass(i), menu: () => selectPass(i), menuTip: 'Select this pass: new effects go into it',
      tools: [
        { text: p.on ? '●' : '○', tip: p.on ? 'Turn this pass off' : 'Turn this pass on', on: p.on, run: () => { p.on = !p.on; kit.rebuild('passes'); renderSteps(); commit(); applyNow(); } },
        { icon: 'up', tip: 'Move earlier', disabled: i === 0, run: () => { const a = S.passes; [a[i - 1], a[i]] = [a[i], a[i - 1]]; S.cur = i - 1; editIdx = -1; kit.rebuild('passes'); renderSteps(); commit(); applyNow(); } },
        { icon: 'close', tip: 'Delete this pass', disabled: S.passes.length < 2, run: () => { S.passes.splice(i, 1); S.cur = Math.max(0, Math.min(S.cur, S.passes.length - 1)); editIdx = -1; syncEditing(); kit.rebuild('passes'); renderSteps(); commit(); applyNow(); } },
      ],
    }));
    if (!isCur) return;
    const set = (key, rebuild) => v => { p[key] = v; if (key === 'axis' && v === 'view' && !p.basis) p.basis = capBasis(); if (rebuild) kit.rebuild('passes'); renderSteps(); hud(); commitSoon(); request(); };
    grid.appendChild(k.field({ label: 'Slice axis', value: 'z', wide: true, options: Object.entries(AXES).map(([value, label]) => ({ value, label: value === 'view' ? 'View' : value.toUpperCase() })),
      tip: 'X, Y, Z: the volume’s own axes. View: across the camera direction captured for this pass (each slice looks like the view).' }, () => p.axis, set('axis', true)));
    grid.appendChild(k.field({ label: 'Mode', value: 'slices', wide: true, options: [{ value: 'slices', label: 'Slices' }, { value: 'volume', label: 'Volume' }],
      tip: 'Slices: every slice is its own BMP. Volume: all slices in range are one tall BMP, so stream effects run through the whole volume.' }, () => p.mode, set('mode', true)));
    if (p.mode === 'slices') grid.appendChild(k.field({ label: 'New seed per slice', value: true, tip: 'Off: every slice gets the same random choices, so glitches line up through the depth' }, () => p.vary, set('vary')));
    grid.appendChild(k.field({ label: 'From', value: 0, min: 0, max: 100, int: true, unit: '%' }, () => p.from, set('from')));
    grid.appendChild(k.field({ label: 'To', value: 100, min: 0, max: 100, int: true, unit: '%' }, () => p.to, set('to')));
    grid.appendChild(k.field({ label: 'Every', value: 1, min: 1, max: 12, int: true, unit: ' slice', tip: 'Glitch every Nth slice only: stripes through the volume' }, () => p.every, set('every')));
    grid.appendChild(k.field({ label: 'Partner offset', value: 0, min: -48, max: 48, int: true, unit: ' sl.',
      tip: 'Combine and Mosh effects that use Image B take it from the slice this many steps away (0: no partner)' }, () => p.partner, set('partner')));
    if (p.axis === 'view') grid.appendChild(k.field({ label: 'Recapture view axis', icon: 'camera', run: () => { p.basis = capBasis(); renderSteps(); commit(); applyNow(); kit.toast('Pass ' + (i + 1) + ' now slices along the current view'); } }, () => 0, () => {}));
  });
  grid.appendChild(k.field({ label: '+ New pass on view axis (N)', icon: 'camera', accent: true, wide: true, run: newViewPass }, () => 0, () => {}));
  grid.appendChild(k.field({ label: '+ New pass (Z axis)', icon: 'layers', run: () => { S.passes.push(newPass()); selectPass(S.passes.length - 1); commit(); } }, () => 0, () => {}));
  grid.appendChild(k.field({ label: 'Look along slice axis', icon: 'camera', wide: true, run: lookAlong }, () => 0, () => {}));
  grid.appendChild(k.field({ label: 'Save recipe', icon: 'export', run: saveRecipe }, () => 0, () => {}));
  grid.appendChild(k.field({ label: 'Load recipe', icon: 'open', run: () => $('file').click() }, () => 0, () => {}));
}
// ------------------------------------------------------------------ Display: settings of the current Show as mode,
// Changed only and Cut-away (only the ones that apply are shown)
function buildDisplay(grid, k) {
  const d = S.d, mode = k.get('render'), add = (def, key, live = true) => grid.appendChild(k.field(def, () => d[key], v => {
    d[key] = v; commitSoon();
    if (key === 'clipAxis') k.rebuild('display');
    live ? remeshSoon(key === 'gain' || key === 'steps' || key === 'look' ? 30 : 90) : 0;
  }));
  if (mode === 'surface') add({ label: 'Smooth', value: 1, min: 0, max: 3, int: true, tip: 'Blur the matter field before meshing' }, 'smooth');
  if (mode === 'cubes') {
    add({ label: 'Cube size', value: 0.8, min: 0.1, max: 1, step: 0.01 }, 'cubeSize');
    add({ label: 'Size by brightness', value: 0.6, min: 0, max: 1, step: 0.01, tip: 'Dark voxels shrink to gravel, bright ones stay full blocks' }, 'cubeBright');
    add({ label: 'Jitter', value: 0, min: 0, max: 0.5, step: 0.01, tip: 'Push each cube off its grid position' }, 'jitter');
  }
  if (mode === 'shells') {
    add({ label: 'Shells', value: 3, min: 2, max: 4, int: true, tip: 'Nested surfaces at rising brightness thresholds, from the matter threshold up' }, 'shellCount');
    add({ label: 'Outer opacity', value: 0.35, min: 0.05, max: 1, step: 0.01 }, 'shellOpacity');
    add({ label: 'Smooth', value: 1, min: 0, max: 3, int: true }, 'smooth');
  }
  if (mode === 'volume') {
    add({ label: 'Look', value: 'glow', wide: true, options: [{ value: 'glow', label: 'Glow' }, { value: 'xray', label: 'X-ray' }, { value: 'smoke', label: 'Smoke' }],
      tip: 'Glow: brightness adds up as light. X-ray: the brightest voxel along each ray. Smoke: brightness absorbs, so dense matter hides what is behind it.' }, 'look');
    add({ label: 'Gain', value: 1, min: 0.1, max: 4, step: 0.01 }, 'gain');
    add({ label: 'Quality', value: 192, min: 48, max: 512, int: true, unit: ' steps', tip: 'Samples along each ray: higher is smoother and slower' }, 'steps');
  }
  if (mode === 'slices') {
    add({ label: 'Spread', value: 0.8, min: 0, max: 6, step: 0.05, tip: 'Gap between the slices, in voxels. The slices follow the selected pass’s axis.' }, 'spread');
    add({ label: 'Every', value: 2, min: 1, max: 12, int: true, unit: ' slice', tip: 'Show every Nth slice (raised on its own when the slices would not fit the GPU)' }, 'sliceStep');
  }
  if (mode === 'points') grid.appendChild(k.field({ label: 'Point size is under View → Look', run: () => k.openSection('view'), icon: 'camera', wide: true }, () => 0, () => {}));
  if (k.get('matter') === 'changed') {
    add({ label: 'Change tolerance', value: 12, min: 0, max: 120, int: true, tip: 'How much a voxel’s color must differ from the source (sum of R, G, B differences) to count as changed' }, 'tol');
    add({ label: 'Ghost unchanged', value: 0.15, min: 0, max: 0.6, step: 0.01, tip: 'Show the untouched matter faintly around the changes (0: hide it)' }, 'ghost');
  }
  add({ label: 'Cut-away', value: 'off', wide: true, options: [{ value: 'off', label: 'Off' }, { value: 'x', label: 'X' }, { value: 'y', label: 'Y' }, { value: 'z', label: 'Z' }, { value: 'view', label: 'View' }],
    tip: 'Cut the volume open to see inside. View cuts across the camera direction and follows it when you stop orbiting.' }, 'clipAxis');
  if (d.clipAxis !== 'off') {
    add({ label: 'Cut position', value: 0, min: -1, max: 1, step: 0.01 }, 'clipPos');
    add({ label: 'Flip side', value: false }, 'clipFlip');
  }
}

function lookAlong() {
  const p = cur();
  const dir = p.axis === 'view' && p.basis ? p.basis.f : p.axis === 'x' ? [-1, 0, 0] : p.axis === 'y' ? [0, -1, 0] : [0, 0, -1];
  // the eye sits opposite the forward direction
  view.el = Math.asin(Math.max(-0.999, Math.min(0.999, -dir[1])));
  view.az = Math.atan2(-dir[0], -dir[2]); view.target = [0, 0, 0]; view.redraw(); hud();
}

// ------------------------------------------------------------------ recipes
function saveRecipe() {
  const v = { ...kit.values }; delete v.confirm;
  const blob = new Blob([JSON.stringify({ app: APP, version: VERSION, values: v, state: S }, null, 1)], { type: 'application/json' });
  download(blob, APP + ' recipe ' + (window.SnickerUI ? SnickerUI.stamp() : '') + '.json');
}
function loadRecipe(text) {
  const j = JSON.parse(text);
  if (!j || j.app !== APP || !j.state || !Array.isArray(j.state.passes)) throw new Error('not a ' + APP + ' recipe');
  const passes = j.state.passes.map(p => newPass({ ...p, steps: (p.steps || []).filter(s => s && EFFECTS[s.fx]).map(s => {
    const def = EFFECTS[s.fx], q = {}; for (const d of def.params) q[d.k] = s.p && s.p[d.k] !== undefined ? s.p[d.k] : d.def;
    return { fx: s.fx, p: q, seed: (s.seed >>> 0) || 1, on: s.on !== false, sel: null, mask: null };
  }) }));
  E.restoring = true;
  try { kit.setAll(j.values || {}, { nocommit: true }); } finally { E.restoring = false; }
  S = { passes: passes.length ? passes : [newPass()], cur: Math.min(j.state.cur | 0, Math.max(0, passes.length - 1)), d: { ...DISPLAY, ...(j.state.d || {}) } };
  editIdx = -1; syncLook(); kit.rebuild('passes'); kit.rebuild('display'); renderSteps(); syncEditing(); commit(); applyNow();
  kit.toast('Recipe loaded: ' + S.passes.length + ' pass' + (S.passes.length === 1 ? '' : 'es'));
}

// ------------------------------------------------------------------ image in
async function loadFile(file) {
  if (!file) return;
  if (/\.json$/i.test(file.name) || file.type === 'application/json') {
    try { loadRecipe(await file.text()); } catch (e) { kit.toast('Could not load: ' + e.message); }
    return;
  }
  try {
    const bmp = await createImageBitmap(file);
    const s = Math.min(1, 1024 / Math.max(bmp.width, bmp.height)), w = Math.max(1, Math.round(bmp.width * s)), h = Math.max(1, Math.round(bmp.height * s));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'); g.drawImage(bmp, 0, 0, w, h);
    clearTimeout(commitT); commit(); usePhoto(addPhoto({ img: g.getImageData(0, 0, w, h), name: file.name || 'image' })); pic.loaded(); commit();
    applyNow(); kit.toast('Loaded ' + E.imgName);
  } catch (e) { kit.toast('Could not read that image'); }
}
$('file').addEventListener('change', e => { loadFile(e.target.files[0]); e.target.value = ''; });
const vw = $('viewer');
vw.addEventListener('dragover', e => { e.preventDefault(); $('drop').hidden = false; });
vw.addEventListener('dragleave', e => { if (!vw.contains(e.relatedTarget)) $('drop').hidden = true; });
vw.addEventListener('drop', e => { e.preventDefault(); $('drop').hidden = true; loadFile(e.dataTransfer.files[0]); });

if (window.SnickerShelf) {
  window.SnickerShelf.mount({
    app: APP, button: $('btnShelf'),
    onImage: file => loadFile(file),
    getImage: () => view.renderTo(canvas.width || 1024, canvas.height || 1024, { box: false }),
  });
}

// ------------------------------------------------------------------ compute
const srcOpts = (g = k => kit.get(k)) => ({ shape: g('shape'), res: g('res'), depth: g('depth'), relief: g('relief'), blur: g('blur'), cutoff: g('cutoff'),
  from: g('from'), invert: g('invert'), lut: g('grad') ? window.SnickerKit.gradLut(g('grad'), 256) : null });
const srcSig = () => JSON.stringify([E.photo ? E.photo.id : 0, E.imgName, E.img ? E.img.width + 'x' + E.img.height : 0, kit.get('shape'), kit.get('res'), kit.get('depth'), kit.get('relief'), kit.get('blur'), kit.get('cutoff'), kit.get('from'), kit.get('invert'), kit.get('grad')]);

function worker() {
  if (!E.workerOk) return null;
  if (E.worker) return E.worker;
  try {
    const w = new Worker(new URL('./engine/worker.js?v=1.6.0', import.meta.url), { type: 'module' });
    w.addEventListener('error', ev => { ev.preventDefault(); if (!w.__ready) { E.workerOk = false; E.worker = null; w.terminate(); if (w.__fail) w.__fail(new Error('worker')); } });
    w.addEventListener('message', ev => { if (ev.data && ev.data.ready) w.__ready = true; });
    E.worker = w; return w;
  } catch { E.workerOk = false; return null; }
}
function killWorker() { if (E.worker) { E.worker.terminate(); E.worker = null; } }

function runInWorker(vol, pass, src, onProg) {
  const w = worker();
  if (!w) return null;
  return new Promise((res, rej) => {
    const id = rseed();
    w.__fail = rej;
    const on = ev => {
      const d = ev.data; if (!d || d.id !== id) return;
      if (d.progress) { onProg(d.progress[0], d.progress[1]); return; }
      w.removeEventListener('message', on);
      if (d.error) rej(new Error(d.error)); else res(d.vol);
    };
    w.addEventListener('message', on);
    w.postMessage({ id, vol: { X: vol.X, Y: vol.Y, Z: vol.Z, rgb: vol.rgb }, src: src ? { X: src.X, Y: src.Y, Z: src.Z, rgb: src.rgb } : null, pass });
  });
}

function busy(on, text, frac) {
  $('busy').hidden = !on;
  if (text) $('busyT').textContent = text;
  if (frac != null) $('busyB').style.width = Math.round(frac * 100) + '%';
}
$('busyX').addEventListener('click', () => { if (E.recording) { E.recording.cancel = true; return; } E.job++; killWorker(); busy(false); E.running = false; kit.toast('Stopped'); });

async function recompute() {
  const job = ++E.job;
  photo();
  const ss = srcSig();
  if (ss !== E.srcSig || !E.srcVol) {
    E.srcVol = buildVolume(E.img, srcOpts()); E.srcSig = ss; E.vols = []; E.sigs = []; E.shapeSig = '';
  }
  if (E.running) killWorker();               // a newer request replaces the one in flight
  E.running = true;
  let shown = false;
  try {
    for (let i = 0; i < S.passes.length; i++) {
      const p = S.passes[i], sig = passSig(p);
      if (E.sigs[i] === sig && E.vols[i]) continue;
      E.vols.length = i; E.sigs.length = i;
      const input = i ? E.vols[i - 1] : E.srcVol;
      const active = p.on !== false && p.steps.some(s => s.on !== false);
      let out;
      if (!active) out = input;
      else {
        if (!shown) { busy(true, 'Glitching…', 0); shown = true; }
        const label = (d, t) => busy(true, 'Pass ' + (i + 1) + '/' + S.passes.length + ' · ' + AXES[p.axis] + (p.mode === 'volume' ? ' · whole volume' : ' · slice ' + d + '/' + t), t ? d / t : 0);
        label(0, 0);
        const plain = JSON.parse(JSON.stringify(p));
        let pr = runInWorker(input, plain, E.srcVol, label);
        if (pr) { try { out = await pr; } catch (e) { if (job !== E.job) return; if (E.workerOk) throw e; pr = null; } }
        if (!pr) out = await runPass(input, plain, E.srcVol, { progress: label, tick: () => new Promise(r => setTimeout(r, 0)), cancelled: () => job !== E.job });
      }
      if (job !== E.job) return;
      if (!out) return;
      E.vols[i] = out; E.sigs[i] = sig;
    }
    E.vols.length = S.passes.length; E.sigs.length = S.passes.length;
  } catch (e) {
    if (job === E.job) { console.error(e); kit.toast('Glitch failed: ' + String(e.message || e).split('\n')[0]); }
  } finally {
    if (job === E.job) { E.running = false; busy(false); }
  }
  if (job === E.job) remesh();
}

function shownVol() {
  if (!E.srcVol) return null;
  const n = kit.get('upto') === 'cur' ? Math.min(S.cur + 1, E.vols.length) : E.vols.length;
  for (let i = n - 1; i >= 0; i--) if (E.vols[i]) return E.vols[i];
  return E.srcVol;
}
// settings for buildScene
function sceneOpts(g, d, p) {
  const B = view.basis();
  return { mode: g('render'), thr: g('thr'), matter: g('matter'), tol: d.tol, ghostAmt: d.ghost,
    clip: { axis: d.clipAxis, pos: d.clipPos, flip: d.clipFlip }, toEye: [-B.f[0], -B.f[1], -B.f[2]],
    smooth: d.smooth, cube: { size: d.cubeSize, bright: d.cubeBright, jitter: d.jitter }, shells: { count: d.shellCount, opacity: d.shellOpacity },
    vol: { look: d.look, steps: d.steps, gain: d.gain }, slices: { axis: p.axis, basis: p.basis, spread: d.spread, step: d.sliceStep }, maxTex: view.maxTex };
}
function remesh() {
  clearTimeout(remeshT);
  const v = shownVol(); if (!v || !glOk) { hud(); return; }
  const thr = kit.get('thr');
  let shape = null;
  if (kit.get('matter') === 'shape') {
    const sig = E.srcSig + '|' + thr;
    if (E.shapeSig !== sig) { E.shape = occupancy(E.srcVol, thr); E.shapeSig = sig; }
    shape = E.shape;
  }
  const sc = buildScene(v, E.srcVol, { ...sceneOpts(k => kit.get(k), S.d, cur()), srcShape: shape });
  E.scene = sc; E.mesh = sc.model; E.dims = sc.dims; E.meshInfo = sc.info;
  view.upload(sc); pic.shown(sc, v, thr);
  hud();
}
let remeshT = 0;
const remeshSoon = (ms = 120) => { clearTimeout(remeshT); remeshT = setTimeout(remesh, ms); };
function hud() {
  const p = cur(), v = shownVol();
  const dims = v ? v.X + '×' + v.Y + '×' + v.Z : '';
  let axis = AXES[p.axis];
  if (p.axis === 'view' && p.basis) {
    const b = view.basis(), d = b.f[0] * p.basis.f[0] + b.f[1] * p.basis.f[1] + b.f[2] * p.basis.f[2];
    axis += d > 0.995 ? ' (this view)' : ' (' + Math.round(Math.acos(Math.max(-1, Math.min(1, d))) * 180 / Math.PI) + '° from here)';
  }
  $('hud').innerHTML = '<b>' + dims + '</b> ' + E.meshInfo + '\npass <b>' + (S.cur + 1) + '/' + S.passes.length + '</b> · ' + axis + (E.pending ? ' · <em>waiting for Apply</em>' : '');
}

// ------------------------------------------------------------------ export
function download(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function exportImage(o) {
  const c = view.renderTo(o.w, o.h, { box: false });
  if (!c) { kit.toast('Nothing to export'); return; }
  c.toBlob(b => { if (!b) { kit.toast('Export failed'); return; } download(b, APP + '.' + o.ext); kit.toast('Exported ' + o.w + ' × ' + o.h + ' ' + o.ext.toUpperCase()); }, o.mime, o.quality);
}
async function exportVideo(kind, o) {
  if (E.recording) return;
  const w = Math.max(2, o.w & ~1), h = Math.max(2, o.h & ~1);
  const fps = +kit.get('recFps'), frames = Math.max(2, Math.round(kit.get('recSec') * fps)), turn = kit.get('recTurn') * Math.PI / 180;
  const az0 = view.az, auto = view.auto, rec = { cancel: false };
  E.recording = rec; view.auto = false;
  try {
    busy(true, 'Recording ' + kind.toUpperCase() + '…', 0);
    const blob = await recordVideo(kind, w, h, fps, async push => {
      for (let k = 0; k < frames; k++) {
        if (rec.cancel) throw new Error('cancelled');
        view.az = az0 + turn * k / frames;
        const c = view.renderTo(w, h, { box: false, ss: 1.5 });
        if (!c) throw new Error('WebGL is not available');
        await push(c);
        if (k % 4 === 0) busy(true, 'Recording ' + kind.toUpperCase() + ' · frame ' + (k + 1) + '/' + frames, (k + 1) / frames);
      }
    }, kit.get('recQ'));
    download(blob, APP + '.' + kind);
    kit.toast('Saved ' + kind.toUpperCase() + ' · ' + w + ' × ' + h + ' · ' + frames + ' frames');
  } catch (e) {
    kit.toast(e.message === 'cancelled' ? 'Recording stopped' : 'Recording failed: ' + e.message);
  } finally {
    view.az = az0; view.auto = auto; view.redraw(); E.recording = null; busy(false);
  }
}
function exportModel(fmt) {
  const mode = kit.get('render'), ok = MODEL_FORMATS[mode] || [], name = (MODES.find(m => m.value === mode) || {}).label || mode;
  if (!ok.length) { kit.toast(name + ' has no 3D model — switch View → Show as to Voxels, Sized cubes, Surface, Shells, Points or Wireframe'); return; }
  if (!ok.includes(fmt)) { kit.toast(name + ' exports as ' + ok.map(f => f.toUpperCase()).join(' or ') + ' (STL holds triangles only)'); return; }
  const m = E.mesh;
  if (!m || !m.count) { kit.toast('Nothing to export'); return; }
  const data = fmt === 'ply' ? toPLY(m) : fmt === 'obj' ? toOBJ(m) : toSTL(m);
  const type = fmt === 'obj' ? 'text/plain' : 'application/octet-stream';
  download(new Blob([data], { type }), APP + ' ' + (window.SnickerUI ? SnickerUI.stamp() : '') + '.' + fmt);
  kit.toast('Saved ' + fmt.toUpperCase() + ' · ' + E.meshInfo + ' · 1 unit = 1 voxel');
}

// ------------------------------------------------------------------ start
syncLook(); renderSteps(); syncEditing();
view.start();
applyNow();
commit();
window.__db3d = { E, get S() { return S; }, view, kit, pic, recompute, applyNow, loadFile, loadRecipe, VERSION };
