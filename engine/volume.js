// Voxel volumes for Databender3D. Pure — no DOM, safe in a worker.
// A volume is { X, Y, Z, rgb: Uint8Array(X*Y*Z*3) }, voxel (x, y, z) at index ((z*Y + y)*X + x).
// x runs right, y runs up, z runs toward the viewer. Empty space is black: a voxel is matter when its
// colour is brighter than the matter threshold, so glitched bytes can carve holes and grow new matter.
// MIT License, Copyright (c) 2026 Brad Stefanov (snicker02)

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lum3 = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

export function makeVolume(X, Y, Z) { return { X, Y, Z, rgb: new Uint8Array(X * Y * Z * 3) }; }
export const cloneVolume = v => ({ X: v.X, Y: v.Y, Z: v.Z, rgb: v.rgb.slice() });

/** Lightest a matter voxel is lifted to, so dark image areas stay solid until a glitch empties them. */
export const MATTER_FLOOR = 40;

/** Largest resolution (voxels along any side). Memory and time grow with the cube of it. */
export const MAX_RES = 256;

/**
 * Fit an RGBA image {width, height, data} into a grid whose long side is `res`.
 * Returns { w, h, rgb: Uint8Array(w*h*3) } top-down, box-averaged.
 */
export function fitImage(img, res) {
  const W = img.width, H = img.height, s = res / Math.max(W, H);
  const w = Math.max(2, Math.round(W * s)), h = Math.max(2, Math.round(H * s));
  const rgb = new Uint8Array(w * h * 3), d = img.data;
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * H / h), y1 = Math.max(y0 + 1, Math.floor((y + 1) * H / h));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * W / w), x1 = Math.max(x0 + 1, Math.floor((x + 1) * W / w));
      let r = 0, g = 0, b = 0, n = 0;
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) { const i = (yy * W + xx) * 4; r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
      const o = (y * w + x) * 3; rgb[o] = r / n; rgb[o + 1] = g / n; rgb[o + 2] = b / n;
    }
  }
  return { w, h, rgb };
}

/**
 * Gaussian blur of a fitted image in place (separable, edges clamped). sigma in grid pixels (voxels).
 * Smooths the heights and colors before the volume is built, so noisy photos give clean relief.
 */
export function blurFitted(F, sigma) {
  if (!(sigma > 0.05)) return F;
  const { w, h } = F, r = Math.max(1, Math.ceil(sigma * 3)), K = new Float32Array(2 * r + 1);
  let sum = 0; for (let i = -r; i <= r; i++) sum += K[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma));
  for (let i = 0; i < K.length; i++) K[i] /= sum;
  const src = Float32Array.from(F.rgb), tmp = new Float32Array(src.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let a = 0, b = 0, c = 0;
    for (let i = -r; i <= r; i++) { const xx = x + i < 0 ? 0 : x + i >= w ? w - 1 : x + i, k = (y * w + xx) * 3, wt = K[i + r]; a += src[k] * wt; b += src[k + 1] * wt; c += src[k + 2] * wt; }
    const o = (y * w + x) * 3; tmp[o] = a; tmp[o + 1] = b; tmp[o + 2] = c;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let a = 0, b = 0, c = 0;
    for (let i = -r; i <= r; i++) { const yy = y + i < 0 ? 0 : y + i >= h ? h - 1 : y + i, k = (yy * w + x) * 3, wt = K[i + r]; a += tmp[k] * wt; b += tmp[k + 1] * wt; c += tmp[k + 2] * wt; }
    const o = (y * w + x) * 3; F.rgb[o] = a + 0.5; F.rgb[o + 1] = b + 0.5; F.rgb[o + 2] = c + 0.5;
  }
  return F;
}

function chanOf(src) { return src === 'r' ? (r, g, b) => r : src === 'g' ? (r, g, b) => g : src === 'b' ? (r, g, b) => b : lum3; }

/** Bilinear sample of the fitted image at u, v in [0,1] (v = 0 at the top). Writes into out[0..2]. */
function sample(F, u, v, out) {
  const fx = clamp(u, 0, 1) * (F.w - 1), fy = clamp(v, 0, 1) * (F.h - 1);
  const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(F.w - 1, x0 + 1), y1 = Math.min(F.h - 1, y0 + 1), ax = fx - x0, ay = fy - y0;
  const a = (y0 * F.w + x0) * 3, b = (y0 * F.w + x1) * 3, c = (y1 * F.w + x0) * 3, d = (y1 * F.w + x1) * 3, R = F.rgb;
  for (let k = 0; k < 3; k++) out[k] = (R[a + k] * (1 - ax) + R[b + k] * ax) * (1 - ay) + (R[c + k] * (1 - ax) + R[d + k] * ax) * ay;
  return out;
}

/** A colour for matter: the image colour lifted to the matter floor, or the gradient LUT at t. */
function paint(out, k, col, t, lut) {
  let r, g, b;
  if (lut) { const j = clamp(Math.round(t * 255), 0, 255) * 4; r = lut[j]; g = lut[j + 1]; b = lut[j + 2]; }
  else { r = col[0]; g = col[1]; b = col[2]; }
  const m = Math.max(r, g, b);
  if (m < MATTER_FLOOR) { if (m <= 0) { r = g = b = MATTER_FLOOR; } else { const f = MATTER_FLOOR / m; r *= f; g *= f; b *= f; } }
  out[k] = r; out[k + 1] = g; out[k + 2] = b;
}

/**
 * Image → volume.
 * o = { shape: 'extrude'|'stack'|'cylinder'|'sphere', res, depth (0.1..1.5 of res), relief (0..1), blur (0..10 % of the long side),
 *       cutoff (0..1), from: 'lum'|'r'|'g'|'b', invert, lut: Uint8ClampedArray RGBA×256 | null }
 */
export function buildVolume(img, o) {
  const res = clamp(Math.round(o.res || 96), 16, MAX_RES);
  const F = blurFitted(fitImage(img, res), (o.blur || 0) / 100 * res), ch = chanOf(o.from), inv = !!o.invert, lut = o.lut || null;
  const relief = clamp(o.relief == null ? 0.6 : o.relief, 0, 1), cut = clamp(o.cutoff || 0, 0, 1);
  const hv = (c) => { let h = ch(c[0], c[1], c[2]) / 255; return inv ? 1 - h : h; };
  const col = [0, 0, 0];
  const shape = o.shape || 'extrude';

  if (shape === 'cylinder' || shape === 'sphere') {
    const N = res, X = N, Z = N, Y = shape === 'sphere' ? N : Math.max(8, Math.round(N * F.h / F.w * Math.PI / 2));
    const v = makeVolume(X, Y, Z), R = v.rgb, cx = (X - 1) / 2, cz = (Z - 1) / 2, cy = (Y - 1) / 2, rMax = (N - 1) / 2;
    const r0 = rMax * (1 - relief * 0.7) * 0.82;                       // inner radius; relief pushes the surface outward
    for (let z = 0; z < Z; z++) for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++) {
      const dx = x - cx, dz = z - cz;
      let u, vv, rad, t;
      if (shape === 'cylinder') { rad = Math.hypot(dx, dz); u = (Math.atan2(dz, dx) / (2 * Math.PI) + 1) % 1; vv = 1 - y / (Y - 1); }
      else { const dy = y - cy; rad = Math.hypot(dx, dy, dz); u = (Math.atan2(dz, dx) / (2 * Math.PI) + 1) % 1; vv = rad > 0 ? Math.acos(clamp(dy / rad, -1, 1)) / Math.PI : 0.5; }
      sample(F, u, vv, col);
      const h = hv(col);
      if (h < cut) continue;
      const outer = r0 + (rMax - r0) * h;
      if (rad > outer || rad < r0 - 1.5) continue;
      t = (rad - r0 + 1.5) / Math.max(1, outer - r0 + 1.5);
      paint(R, ((z * Y + y) * X + x) * 3, col, lut ? h : t, lut);
    }
    return v;
  }

  const X = F.w, Y = F.h, Z = clamp(Math.round(res * clamp(o.depth == null ? 0.5 : o.depth, 0.05, 1.5)), 2, MAX_RES);
  const v = makeVolume(X, Y, Z), R = v.rgb;
  for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++) {
    const p = ((Y - 1 - y) * X + x) * 3; col[0] = F.rgb[p]; col[1] = F.rgb[p + 1]; col[2] = F.rgb[p + 2];
    const h = hv(col);
    if (shape === 'stack') {
      // the image runs through the whole depth; Relief tapers it (deeper layers need brighter pixels)
      for (let z = 0; z < Z; z++) {
        const f = 1 - z / Math.max(1, Z - 1);                          // 0 at the front face, 1 at the back
        if (h < cut + relief * (1 - cut) * f) continue;
        paint(R, ((z * Y + y) * X + x) * 3, col, z / Math.max(1, Z - 1), lut);
      }
    } else {
      // extrude: a relief whose height is the pixel's value; a one-voxel base keeps it in one piece
      if (h < cut) continue;
      const top = Math.max(1, Math.round(1 + (Z - 1) * h * relief));
      for (let z = 0; z < Math.min(Z, top); z++) paint(R, ((z * Y + y) * X + x) * 3, col, lut ? z / Math.max(1, Z - 1) : 0, lut);
    }
  }
  return v;
}

/** Matter test per voxel. mode 'color': bright enough; 'shape': also inside the shape mask (source matter). */
export function occupancy(v, threshold, shapeMask = null) {
  const n = v.X * v.Y * v.Z, occ = new Uint8Array(n), R = v.rgb, t = threshold;
  for (let i = 0, k = 0; i < n; i++, k += 3) {
    if (shapeMask) occ[i] = shapeMask[i];
    else occ[i] = (R[k] > t || R[k + 1] > t || R[k + 2] > t) && lum3(R[k], R[k + 1], R[k + 2]) > t * 0.6 ? 1 : 0;
  }
  return occ;
}

/** Shape mask of a volume at a threshold (used for 'Keep shape'). */
export const shapeOf = (v, threshold) => occupancy(v, threshold, null);

/** A small built-in sample image (RGBA) so the app shows something before a picture is loaded. */
export function sampleImage(W = 256, H = 256) {
  const d = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = x / W - 0.5, v = y / H - 0.5, r = Math.hypot(u, v), a = Math.atan2(v, u);
    const ring = 0.5 + 0.5 * Math.cos(r * 38 - a * 3);
    const blob = Math.max(0, 1 - r * 2.1);
    const k = (y * W + x) * 4, t = blob * (0.35 + 0.65 * ring);
    d[k] = 255 * clamp(t * (1.1 + 0.6 * Math.sin(a * 2)), 0, 1);
    d[k + 1] = 255 * clamp(t * t * 1.3 + 0.15 * ring * blob, 0, 1);
    d[k + 2] = 255 * clamp(t * (0.6 + 0.6 * Math.cos(a * 5 + r * 9)), 0, 1);
    d[k + 3] = 255;
  }
  return { width: W, height: H, data: d };
}
