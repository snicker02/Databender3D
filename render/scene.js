// Display scenes: which voxels show (threshold, keep shape, changed only, cut-away) and how (eight "Show as" modes).
// Pure — no DOM. buildScene() returns what render/view.js draws, plus the mesh that model export writes.
// MIT License, Copyright (c) 2026 Brad Stefanov (snicker02)
import { occupancy, lum3 } from '../engine/volume.js?v=1.4.0';
import { slicer } from '../engine/bend.js?v=1.4.0';
import { voxelMesh, pointCloud, surfaceNets, cubeMesh, wireMesh, mergeMeshes } from './mesh.js?v=1.4.0';

export const MODES = [
  { value: 'voxels', label: 'Voxels' }, { value: 'cubes', label: 'Sized cubes' }, { value: 'wire', label: 'Wireframe' }, { value: 'points', label: 'Points' },
  { value: 'surface', label: 'Surface' }, { value: 'shells', label: 'Shells' }, { value: 'volume', label: 'Volume' }, { value: 'slices', label: 'Exploded slices' },
];
/** Modes whose geometry exports as a 3D model, and the formats each allows. */
export const MODEL_FORMATS = { voxels: ['ply', 'obj', 'stl'], cubes: ['ply', 'obj', 'stl'], surface: ['ply', 'obj', 'stl'], shells: ['ply', 'obj', 'stl'], points: ['ply', 'obj'], wire: ['ply', 'obj'] };

const unit = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/**
 * Cut-away: 1 = keep. clip = { axis: 'off'|'x'|'y'|'z'|'view', pos: -1..1, flip }, toEye: unit vector toward the camera.
 * Removes the voxels on the plane's positive side (+X, top, front, or the side facing the camera); Flip swaps sides.
 */
export function clipMask(v, clip, toEye) {
  if (!clip || clip.axis === 'off' || !clip.axis) return null;
  let n = clip.axis === 'x' ? [1, 0, 0] : clip.axis === 'y' ? [0, 1, 0] : clip.axis === 'z' ? [0, 0, 1] : unit(toEye || [0, 0, 1]);
  if (clip.flip) n = [-n[0], -n[1], -n[2]];
  const { X, Y, Z } = v, cx = (X - 1) / 2, cy = (Y - 1) / 2, cz = (Z - 1) / 2;
  const half = 0.5 * (Math.abs(n[0]) * X + Math.abs(n[1]) * Y + Math.abs(n[2]) * Z), d = (clip.pos || 0) * half;
  const keep = new Uint8Array(X * Y * Z);
  for (let z = 0, q = 0; z < Z; z++) for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++, q++)
    keep[q] = (x - cx) * n[0] + (y - cy) * n[1] + (z - cz) * n[2] <= d ? 1 : 0;
  return keep;
}

/** Voxels whose colour differs from the source by more than `tol` (sum of |ΔR|+|ΔG|+|ΔB|). */
export function changedMask(v, src, tol) {
  const n = v.X * v.Y * v.Z, m = new Uint8Array(n);
  if (!src || src.X !== v.X || src.Y !== v.Y || src.Z !== v.Z) return m.fill(1);
  const A = v.rgb, B = src.rgb;
  for (let i = 0, k = 0; i < n; i++, k += 3) m[i] = Math.abs(A[k] - B[k]) + Math.abs(A[k + 1] - B[k + 1]) + Math.abs(A[k + 2] - B[k + 2]) > tol ? 1 : 0;
  return m;
}

/**
 * Which voxels show. o = { thr, matter: 'color'|'shape'|'changed', tol, clip, toEye, srcShape }
 * Returns { occ, ghost (unchanged matter, Changed only), allow (filter for any threshold, used by Shells) }.
 */
export function masks(v, src, o) {
  const n = v.X * v.Y * v.Z;
  const occ = occupancy(v, o.thr, o.matter === 'shape' ? o.srcShape : null);
  const clip = clipMask(v, o.clip, o.toEye);
  let ghost = null, allow = clip ? clip.slice() : null;
  if (o.matter === 'shape' && o.srcShape) { if (!allow) allow = new Uint8Array(n).fill(1); for (let i = 0; i < n; i++) allow[i] &= o.srcShape[i]; }
  if (o.matter === 'changed') {
    const ch = changedMask(v, src, o.tol || 0);
    ghost = new Uint8Array(n);
    for (let i = 0; i < n; i++) { if (occ[i] && !ch[i]) { ghost[i] = 1; occ[i] = 0; } }
    if (!allow) allow = ch.slice(); else for (let i = 0; i < n; i++) allow[i] &= ch[i];
  }
  if (clip) for (let i = 0; i < n; i++) { occ[i] &= clip[i]; if (ghost) ghost[i] &= clip[i]; }
  return { occ, ghost, allow };
}

/** RGBA atlas of the z slices: rgb = colour, a = density. Linear filtering samples it as a 3D texture. */
export function volumeAtlas(v, occ, ghost, ghostAmt, maxTex = 4096) {
  const { X, Y, Z } = v, R = v.rgb;
  let cols = Math.max(1, Math.ceil(Math.sqrt(Z * Y / X)));
  while (X * cols > maxTex && cols > 1) cols--;
  const rows = Math.ceil(Z / cols);
  if (Y * rows > maxTex) return null;
  const W = X * cols, H = Y * rows, data = new Uint8Array(W * H * 4);
  for (let z = 0; z < Z; z++) {
    const ox = (z % cols) * X, oy = Math.floor(z / cols) * Y;
    for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++) {
      const q = (z * Y + y) * X + x, k = q * 3, o = ((oy + y) * W + ox + x) * 4;
      const l = lum3(R[k], R[k + 1], R[k + 2]) / 255;
      const d = occ[q] ? 0.22 + 0.78 * l : ghost && ghost[q] ? l * ghostAmt * 0.6 : 0;
      if (d <= 0) continue;
      data[o] = R[k]; data[o + 1] = R[k + 1]; data[o + 2] = R[k + 2]; data[o + 3] = Math.max(1, Math.round(d * 255));
    }
  }
  return { w: W, h: H, data, cols, rows };
}

/** Model-space position (voxel units, centred) of slice pixel (i, j) in slice k — the slicer's map without rounding. */
function pixelPlace(v, axis, basis, sl) {
  const { X, Y, Z } = v, cx = (X - 1) / 2, cy = (Y - 1) / 2, cz = (Z - 1) / 2;
  if (axis === 'x') return (i, j, k) => [X - 1 - k - cx, Y - 1 - j - cy, Z - 1 - i - cz];
  if (axis === 'y') return (i, j, k) => [i - cx, Y - 1 - k - cy, j - cz];
  if (axis === 'view' && basis) {
    const r = unit(basis.r), u = unit(basis.u), f = unit(basis.f), h = (sl.N - 1) / 2;
    return (i, j, k) => { const a = i - h, b = h - j, c = k - h; return [r[0] * a + u[0] * b + f[0] * c, r[1] * a + u[1] * b + f[1] * c, r[2] * a + u[2] * b + f[2] * c]; };
  }
  return (i, j, k) => [i - cx, Y - 1 - j - cy, Z - 1 - k - cz];
}

/**
 * Exploded slices along a pass's axis. o = { axis, basis, spread (0..4), step (1..), maxTex }
 * Returns { atlas, quads: Float32Array (x,y,z,u,v ×6 per slice), frames (lines mesh), count, dims, step }.
 */
export function sliceScene(v, occ, ghost, o) {
  const axis = o.axis === 'view' && !o.basis ? 'z' : o.axis;
  const sl = slicer(v, axis, o.basis), maxTex = o.maxTex || 4096, R = v.rgb;
  let step = Math.max(1, o.step | 0), m, cols, rows;
  for (;;) {
    m = Math.ceil(sl.N / step); cols = Math.max(1, Math.ceil(Math.sqrt(m * sl.H / sl.W)));
    while (sl.W * cols > maxTex && cols > 1) cols--;
    rows = Math.ceil(m / cols);
    if (sl.W * cols <= maxTex && sl.H * rows <= maxTex) break;
    step++;
  }
  const AW = sl.W * cols, AH = sl.H * rows, data = new Uint8Array(AW * AH * 4);
  const place = pixelPlace(v, axis, o.basis, sl), spread = o.spread || 0;
  const kc = (sl.N - 1) / 2, p0 = place(0, 0, 0), p1 = place(0, 0, 1), nrm = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
  const quads = new Float32Array(m * 6 * 5), F = [], FC = [];
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  let drawn = 0;
  let s = 0;
  for (let k = 0; k < sl.N; k += step, s++) {
    const ox = (s % cols) * sl.W, oy = Math.floor(s / cols) * sl.H;
    let i0 = sl.W, i1 = -1, j0 = sl.H, j1 = -1;            // the part of the slice inside the volume
    for (let j = 0; j < sl.H; j++) for (let i = 0; i < sl.W; i++) {
      const q = sl.map(i, j, k); if (q < 0) continue;
      if (i < i0) i0 = i; if (i > i1) i1 = i; if (j < j0) j0 = j; if (j > j1) j1 = j;
      const a = occ[q] ? 255 : ghost && ghost[q] ? 128 : 0; if (!a) continue;
      const o4 = ((oy + j) * AW + ox + i) * 4, p = q * 3;
      data[o4] = R[p]; data[o4 + 1] = R[p + 1]; data[o4 + 2] = R[p + 2]; data[o4 + 3] = a;
    }
    if (i1 < 0) continue;                                  // a view-axis slice that misses the volume
    const off = (k - kc) * spread, sh = c => [c[0] + nrm[0] * off, c[1] + nrm[1] * off, c[2] + nrm[2] * off];
    const a0 = i0 - 0.5, a1 = i1 + 0.5, b0 = j0 - 0.5, b1 = j1 + 0.5;
    const C = [sh(place(a0, b0, k)), sh(place(a1, b0, k)), sh(place(a1, b1, k)), sh(place(a0, b1, k))];
    const U0 = (ox + i0) / AW, U1 = (ox + i1 + 1) / AW, V0 = (oy + j0) / AH, V1 = (oy + j1 + 1) / AH;
    const UV = [[U0, V0], [U1, V0], [U1, V1], [U0, V1]];
    [0, 1, 2, 0, 2, 3].forEach((c, t) => quads.set([...C[c], ...UV[c]], (drawn * 6 + t) * 5));
    drawn++;
    for (let e = 0; e < 4; e++) { F.push(...C[e], ...C[(e + 1) % 4]); FC.push(160, 170, 185, 160, 170, 185); }
    for (const c of C) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], c[a]); hi[a] = Math.max(hi[a], c[a]); }
  }
  if (!drawn) { lo.fill(0); hi.fill(1); }
  // each plane covers only the part of its slice that lies inside the volume (view-axis slices are a larger cube)
  return { atlas: { w: AW, h: AH, data }, quads, count: drawn, frames: { kind: 'lines', count: F.length / 3, pos: Float32Array.from(F), nrm: null, col: Uint8Array.from(FC) },
    dims: [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]], step, N: sl.N };
}

/**
 * Build the scene for a mode. o = masks options + { mode, smooth, ghostAmt, cube: {size, bright, jitter},
 *   shells: {count, opacity}, vol: {look, steps, gain}, slices: {axis, basis, spread, step}, maxTex }
 * Returns { type: 'mesh'|'volume'|'slices', parts?, atlas?, ..., dims, model (exportable mesh | null), info }.
 */
export function buildScene(v, src, o) {
  const dims = [v.X, v.Y, v.Z];
  const { occ, ghost, allow } = masks(v, src, o);
  const ghostAmt = o.matter === 'changed' ? (o.ghostAmt == null ? 0.15 : o.ghostAmt) : 0;
  const ghostPart = () => ghost && ghostAmt > 0 ? { mesh: pointCloud(v, ghost), alpha: ghostAmt } : null;
  const tris = m => (m.count / 3).toLocaleString() + ' triangles' + (m.capped ? ' (capped)' : '');
  const mode = o.mode || 'voxels';

  if (mode === 'volume') {
    const atlas = volumeAtlas(v, occ, ghost, ghostAmt, o.maxTex);
    let n = 0; for (let i = 0; i < occ.length; i++) n += occ[i];
    return { type: 'volume', atlas, dims, vol: { X: v.X, Y: v.Y, Z: v.Z }, look: (o.vol && o.vol.look) || 'glow', steps: (o.vol && o.vol.steps) || 192, gain: (o.vol && o.vol.gain) || 1,
      model: null, info: atlas ? 'volume · ' + n.toLocaleString() + ' voxels' : 'volume too large for this GPU' };
  }
  if (mode === 'slices') {
    const s = sliceScene(v, occ, ghost, { ...(o.slices || {}), maxTex: o.maxTex });
    return { type: 'slices', ...s, dims: s.dims, model: null, info: s.count + ' slices' + (s.step > 1 ? ' (every ' + s.step + ')' : '') };
  }
  if (mode === 'shells') {
    const cnt = Math.max(2, Math.min(4, (o.shells && o.shells.count) || 3)), op = o.shells && o.shells.opacity != null ? o.shells.opacity : 0.35;
    const parts = [], meshes = [];
    for (let s = cnt - 1; s >= 0; s--) {                  // innermost (brightest) first, opaque; the outer shells over it, see-through
      const t = o.thr + (255 - o.thr) * s / cnt * 0.85;
      const m0 = occupancy(v, t, null);
      if (allow) for (let i = 0; i < m0.length; i++) m0[i] &= allow[i];
      const m = surfaceNets(v, m0, { smooth: o.smooth });
      meshes.push(m); parts.push({ mesh: m, alpha: s === cnt - 1 ? 1 : op });
    }
    const model = mergeMeshes(meshes);
    return { type: 'mesh', parts, dims, model, info: cnt + ' shells · ' + (model ? tris(model) : '0 triangles') };
  }
  let m;
  if (mode === 'points') m = pointCloud(v, occ);
  else if (mode === 'surface') m = surfaceNets(v, occ, { smooth: o.smooth });
  else if (mode === 'cubes') m = cubeMesh(v, occ, o.cube || {});
  else if (mode === 'wire') m = wireMesh(v, occ);
  else m = voxelMesh(v, occ);
  const parts = [{ mesh: m, alpha: 1 }], g = ghostPart(); if (g) parts.push(g);
  const info = m.kind === 'points' ? m.count.toLocaleString() + ' points' : m.kind === 'lines' ? (m.count / 2).toLocaleString() + ' edges' + (m.capped ? ' (capped)' : '') : tris(m);
  return { type: 'mesh', parts, dims, model: m, info };
}
