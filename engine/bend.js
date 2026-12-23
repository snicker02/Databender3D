// Runs Databender's effect stack on a voxel volume. Pure — no DOM, safe in a worker.
//
// A pass slices the volume along an axis (X, Y, Z or the camera's view axis), encodes every slice as a real
// 24-bit BMP, runs the pass's Databender steps on those bytes and writes the decoded pixels back into the
// voxels. In Volume mode every slice in range is stacked into ONE tall BMP, so stream effects run through the
// whole volume as one byte stream and bleed from slice to slice.
//
// pass = { axis: 'x'|'y'|'z'|'view', basis: {r:[3], u:[3], f:[3]} (view only), mode: 'slices'|'volume',
//          vary (bool: new seed per slice), from, to (0..100 % of the slices), every (1..), partner (slice offset),
//          steps: [Databender steps] }
// MIT License, Copyright (c) 2026 Brad Stefanov (snicker02)
import { runSteps } from '../databender/engine/pipeline.js?v=3.8.1';
import { mixSeed } from '../databender/engine/util.js?v=3.8.1';
import { BMP_HEADER, geom } from '../databender/engine/bmp.js?v=3.8.1';
import { clamp } from './volume.js?v=1.6.0';

const norm3 = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/**
 * Slicing geometry for a volume. Returns { W, H, N, map(i, j, k) -> voxel index | -1, gather? }.
 * Slice pixels are in display order: i to the right, j down from the top; slice 0 is the one nearest the viewer.
 */
export function slicer(v, axis, basis) {
  const { X, Y, Z } = v;
  const at = (x, y, z) => (z * Y + y) * X + x;
  if (axis === 'x') return { W: Z, H: Y, N: X, map: (i, j, k) => at(X - 1 - k, Y - 1 - j, Z - 1 - i) };   // seen from +X
  if (axis === 'y') return { W: X, H: Z, N: Y, map: (i, j, k) => at(i, Y - 1 - k, j) };                   // seen from above
  if (axis !== 'view' || !basis) return { W: X, H: Y, N: Z, map: (i, j, k) => at(i, Y - 1 - j, Z - 1 - k) }; // seen from +Z (front)

  // view axis: a cube of slices aligned with the camera (right, up, forward), big enough to hold the volume at any angle
  const r = norm3(basis.r), u = norm3(basis.u), f = norm3(basis.f);
  const S = Math.ceil(Math.hypot(X, Y, Z)) + 1, h = (S - 1) / 2, cx = (X - 1) / 2, cy = (Y - 1) / 2, cz = (Z - 1) / 2;
  const map = (i, j, k) => {
    const a = i - h, b = h - j, c = k - h;
    const x = Math.round(cx + r[0] * a + u[0] * b + f[0] * c), y = Math.round(cy + r[1] * a + u[1] * b + f[1] * c), z = Math.round(cz + r[2] * a + u[2] * b + f[2] * c);
    return x < 0 || y < 0 || z < 0 || x >= X || y >= Y || z >= Z ? -1 : at(x, y, z);
  };
  // every voxel takes its colour from its nearest slice pixel (gather), so no voxel is skipped by the rotated grid
  const gather = () => {
    const n = X * Y * Z, K = new Int16Array(n), P = new Int32Array(n), count = new Int32Array(S + 1);
    for (let z = 0, q = 0; z < Z; z++) for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++, q++) {
      const dx = x - cx, dy = y - cy, dz = z - cz;
      const i = clamp(Math.round(dx * r[0] + dy * r[1] + dz * r[2] + h), 0, S - 1);
      const j = clamp(Math.round(h - (dx * u[0] + dy * u[1] + dz * u[2])), 0, S - 1);
      const k = clamp(Math.round(dx * f[0] + dy * f[1] + dz * f[2] + h), 0, S - 1);
      K[q] = k; P[q] = j * S + i;
    }
    // two voxel centres can round to the same grid cell: move the later one to a free cell next to it,
    // so (nearly) every voxel owns its own pixel and an effect that changes nothing changes no voxel
    const claim = new Uint8Array(S * S * S), NB = [];
    for (let dk = -1; dk <= 1; dk++) for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) if (di || dj || dk) NB.push([di, dj, dk]);
    NB.sort((a, b) => (a[0] * a[0] + a[1] * a[1] + a[2] * a[2]) - (b[0] * b[0] + b[1] * b[1] + b[2] * b[2]));
    for (let q = 0; q < n; q++) {
      let k = K[q], c = k * S * S + P[q];
      if (claim[c]) {
        const i0 = P[q] % S, j0 = (P[q] / S) | 0;
        for (const [di, dj, dk] of NB) {
          const i = i0 + di, j = j0 + dj, kk = k + dk;
          if (i < 0 || j < 0 || kk < 0 || i >= S || j >= S || kk >= S) continue;
          const c2 = kk * S * S + j * S + i; if (claim[c2]) continue;
          K[q] = k = kk; P[q] = j * S + i; c = c2; break;
        }
      }
      claim[c] = 1; count[K[q] + 1]++;
    }
    for (let k = 0; k < S; k++) count[k + 1] += count[k];
    const order = new Int32Array(n), fill = count.slice(0, S);
    for (let q = 0; q < n; q++) order[fill[K[q]]++] = q;
    return { start: count, order, P };          // voxels of slice k: order[start[k] .. start[k+1])
  };
  return { W: S, H: S, N: S, map, gather };
}

/** Slice indices a pass touches. */
export function sliceList(N, from = 0, to = 100, every = 1) {
  const a = clamp(Math.floor(N * clamp(Math.min(from, to), 0, 100) / 100), 0, N), b = clamp(Math.ceil(N * clamp(Math.max(from, to), 0, 100) / 100), a, N);
  const out = [], e = Math.max(1, every | 0);
  for (let k = a; k < b; k += e) out.push(k);
  return out;
}

/** Slices k0..k0+n-1 of `vol` stacked top to bottom → bottom-up 24-bit BMP bytes, plus the env Databender expects. */
function encodeStack(vol, sl, ks, G) {
  const W = sl.W, H = sl.H * ks.length, { stride } = geom(W), size = BMP_HEADER + stride * H;
  const b = new Uint8Array(size), dv = new DataView(b.buffer), R = vol.rgb;
  b[0] = 0x42; b[1] = 0x4D;
  dv.setUint32(2, size, true); dv.setUint32(10, BMP_HEADER, true); dv.setUint32(14, 40, true);
  dv.setInt32(18, W, true); dv.setInt32(22, H, true); dv.setUint16(26, 1, true); dv.setUint16(28, 24, true);
  dv.setUint32(34, stride * H, true); dv.setInt32(38, 2835, true); dv.setInt32(42, 2835, true);
  for (let s = 0; s < ks.length; s++) {
    const k = ks[s];
    for (let j = 0; j < sl.H; j++) {
      const row = BMP_HEADER + (H - 1 - (s * sl.H + j)) * stride;     // display row → bottom-up storage row
      for (let i = 0; i < W; i++) {
        const q = sl.map(i, j, k); if (q < 0) continue;
        const o = row + i * 3, p = q * 3;
        b[o] = R[p + 2]; b[o + 1] = R[p + 1]; b[o + 2] = R[p];
      }
    }
    // view axis: each voxel's own colour goes to the pixel it reads back from (the sampled fill above covers the rest)
    if (G) for (let t = G.start[k]; t < G.start[k + 1]; t++) {
      const q = G.order[t], pix = G.P[q], i = pix % W, j = (pix / W) | 0;
      const o = BMP_HEADER + (H - 1 - (s * sl.H + j)) * stride + i * 3, p = q * 3;
      b[o] = R[p + 2]; b[o + 1] = R[p + 1]; b[o + 2] = R[p];
    }
  }
  return { bytes: b, env: { fmt: 'bmp', W, H, off: BMP_HEADER, stride, protect: true, scanStart: 0 } };
}

/** Display-order RGB of stacked slices (Databender's Image B / partner format). */
function rgbStack(vol, sl, ks, G) {
  const W = sl.W, out = new Uint8ClampedArray(W * sl.H * ks.length * 3), R = vol.rgb;
  for (let s = 0; s < ks.length; s++) {
    for (let j = 0; j < sl.H; j++) for (let i = 0; i < W; i++) {
      const q = sl.map(i, j, ks[s]); if (q < 0) continue;
      const o = ((s * sl.H + j) * W + i) * 3, p = q * 3;
      out[o] = R[p]; out[o + 1] = R[p + 1]; out[o + 2] = R[p + 2];
    }
    if (G) for (let t = G.start[ks[s]]; t < G.start[ks[s] + 1]; t++) {
      const q = G.order[t], o = (s * sl.H * W + G.P[q]) * 3, p = q * 3;
      out[o] = R[p]; out[o + 1] = R[p + 1]; out[o + 2] = R[p + 2];
    }
  }
  return out;
}

/**
 * Read a (possibly corrupted, possibly resized) BMP back into display-order RGB for W × H.
 * Tolerant like Databender's decoder: a broken offset falls back, short streams read as black.
 */
function decodeStack(b, W, H) {
  const len = b.length, { stride } = geom(W), out = new Uint8Array(W * H * 3);
  let off = len >= 14 ? (b[10] | (b[11] << 8) | (b[12] << 16) | (b[13] << 24)) >>> 0 : BMP_HEADER;
  if (!(off >= 14 && off < len)) off = BMP_HEADER;
  for (let y = 0; y < H; y++) {
    const base = off + (H - 1 - y) * stride, o = y * W * 3;
    for (let x = 0; x < W; x++) {
      const p = base + x * 3; if (p + 2 >= len) continue;
      const q = o + x * 3; out[q] = b[p + 2]; out[q + 1] = b[p + 1]; out[q + 2] = b[p];
    }
  }
  return out;
}

function writeBack(out, sl, ks, rgb, G) {
  const W = sl.W, R = out.rgb;
  for (let s = 0; s < ks.length; s++) {
    const k = ks[s], base = s * sl.H * W * 3;
    if (G) {
      for (let t = G.start[k]; t < G.start[k + 1]; t++) { const q = G.order[t], p = base + G.P[q] * 3, o = q * 3; R[o] = rgb[p]; R[o + 1] = rgb[p + 1]; R[o + 2] = rgb[p + 2]; }
    } else {
      for (let j = 0; j < sl.H; j++) for (let i = 0; i < W; i++) {
        const q = sl.map(i, j, k); if (q < 0) continue;
        const p = base + (j * W + i) * 3, o = q * 3; R[o] = rgb[p]; R[o + 1] = rgb[p + 1]; R[o + 2] = rgb[p + 2];
      }
    }
  }
}

const stepsFor = (steps, k, vary) => steps.map(s => ({ ...s, seed: vary ? mixSeed(s.seed >>> 0, k + 1) : s.seed }));

/**
 * Run one pass. vol: the pass's input; src: the unglitched source volume (Partner mosh "original").
 * hooks: { progress(done, total), tick() -> Promise (yield on the main thread), cancelled() -> bool }
 * Returns a new volume.
 */
export async function runPass(vol, pass, src, hooks = {}) {
  const out = { X: vol.X, Y: vol.Y, Z: vol.Z, rgb: vol.rgb.slice() };
  const steps = (pass.steps || []).filter(s => s && s.on !== false);
  if (!steps.length || pass.on === false) return out;
  const sl = slicer(vol, pass.axis, pass.basis);
  const ks = sliceList(sl.N, pass.from, pass.to, pass.every);
  if (!ks.length) return out;
  const G = sl.gather ? sl.gather() : null;
  const srcOk = src && src.X === vol.X && src.Y === vol.Y && src.Z === vol.Z;
  const off = pass.partner | 0, wrap = k => ((k + off) % sl.N + sl.N) % sl.N;
  const prog = hooks.progress || (() => {}), tick = hooks.tick || null, gone = hooks.cancelled || (() => false);

  if (pass.mode === 'volume') {
    const { bytes, env } = encodeStack(vol, sl, ks, G);
    if (srcOk) env.base = encodeStack(src, sl, ks, G).bytes;
    if (off) env.partner = rgbStack(vol, sl, ks.map(wrap), G);
    prog(0, 1); if (tick) await tick();
    const res = runSteps(bytes, stepsFor(steps, 0, false), env);
    writeBack(out, sl, ks, decodeStack(res, env.W, env.H), G);
    prog(1, 1);
    return out;
  }

  for (let n = 0; n < ks.length; n++) {
    if (gone()) return null;
    const k = ks[n], one = [k];
    const { bytes, env } = encodeStack(vol, sl, one, G);
    if (srcOk) env.base = encodeStack(src, sl, one, G).bytes;
    if (off) env.partner = rgbStack(vol, sl, [wrap(k)], G);
    const res = runSteps(bytes, stepsFor(steps, k, pass.vary !== false), env);
    writeBack(out, sl, one, decodeStack(res, env.W, env.H), G);
    if ((n & 7) === 7 || n === ks.length - 1) { prog(n + 1, ks.length); if (tick) await tick(); }
  }
  return out;
}

/** Signature of a pass: what its result depends on (not its id or its name). */
export const passSig = p => JSON.stringify([p.on !== false, p.axis, p.axis === 'view' ? p.basis : 0, p.mode, p.vary !== false, p.from, p.to, p.every, p.partner | 0,
  (p.steps || []).map(s => [s.fx, s.p, s.seed, s.on])]);
