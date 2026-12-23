// One look from start to finish, for engine/preview.js or, without workers, the page. Pure, no DOM.
// MIT License, Copyright (c) 2026 Brad Stefanov (snicker02)
import { buildVolume, occupancy } from './volume.js?v=1.5.0';
import { runPass } from './bend.js?v=1.5.0';
import { buildScene } from '../render/scene.js?v=1.5.0';
// some of the points on show, in the viewer's units: enough to tell where to put the camera
export function points(scene, v, thr) {
  const k = 2 / Math.max(...scene.dims, 1), out = [], add = (a, n, every) => { const st = Math.max(1, Math.floor(n / 1500)); for (let i = 0; i < n; i += st) out.push(a[i * every] * k, a[i * every + 1] * k, a[i * every + 2] * k); };
  if (scene.type === 'mesh') { for (const p of scene.parts) if (p.mesh && p.mesh.count && p.alpha > 0.2) add(p.mesh.pos, p.mesh.count, 3); }
  else if (scene.type === 'slices') add(scene.quads, scene.count * 6, 5);
  else { const n = v.X * v.Y * v.Z, st = Math.max(1, Math.floor(n / 12000)) | 1; for (let q = 0; q < n; q += st) { const o = q * 3; if (0.299 * v.rgb[o] + 0.587 * v.rgb[o + 1] + 0.114 * v.rgb[o + 2] > thr) out.push((q % v.X - v.X / 2) * k, (Math.floor(q / v.X) % v.Y - v.Y / 2) * k, (Math.floor(q / v.X / v.Y) - v.Z / 2) * k); } }
  const trim = scene.type === 'volume' ? 0.001 : 0.015;   // stray bits may stick out; inside a solid the edge is a small part of it
  return { pts: out, trim };
}
/** Where to look from so that the points fill the view: { az, el, dist, target }. lift: 0..1, room kept at the bottom. */
export function frame({ pts, trim: lose }, az, el, aspect, fov, lift = 0) {
  const n = pts.length / 3; if (n < 3) return { az, el, dist: 3.1, target: [0, 0, 0] };
  const ce = Math.cos(el), se = Math.sin(el), sa = Math.sin(az), ca = Math.cos(az), F = [-ce * sa, -se, -ce * ca], R = [ca, 0, -sa], U = [-se * sa, ce, -se * ca], on = (d) => { const a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = pts[i * 3] * d[0] + pts[i * 3 + 1] * d[1] + pts[i * 3 + 2] * d[2]; return a; };
  const x = on(R), y = on(U), z = on(F), mid = (a) => { const s = Float32Array.from(a).sort(); return (s[Math.floor(n * lose)] + s[Math.ceil(n * (1 - lose)) - 1]) / 2; }, cx = mid(x), cy = mid(y), cz = mid(z);
  const ty = Math.tan(fov / 2) * (1 - lift), tx = Math.tan(fov / 2) * aspect, need = new Float32Array(n);
  for (let i = 0; i < n; i++) need[i] = Math.max(Math.abs(x[i] - cx) / tx, Math.abs(y[i] - cy) / ty) - (z[i] - cz);
  const dist = Math.max(1.2, Math.min(9, need.sort()[Math.ceil(n * (1 - lose)) - 1] * 1.1)), down = lift * dist * Math.tan(fov / 2);
  return { az, el, dist, target: [0, 1, 2].map((i) => R[i] * cx + U[i] * (cy - down) + F[i] * cz) };
}
/** job: { src: options for buildVolume, passes, scene: options for buildScene }; last: { key, vol } from the run before */
export async function previewLook(img, job, last) {
  const key = JSON.stringify([job.src, job.src.lut ? Array.from(job.src.lut.subarray(0, 64)) : 0]), src = last && last.key === key ? last.vol : buildVolume(img, job.src), copy = (v) => ({ ...v, rgb: v.rgb.slice() });
  const vols = []; let v = src; for (const p of job.passes) { const live = p.on !== false && p.steps.some((s) => s.on !== false); if (live) v = await runPass(v, p, src); vols.push(v); }
  const scene = buildScene(v, src, { ...job.scene, srcShape: job.scene.matter === 'shape' ? occupancy(src, job.scene.thr) : null });
  return { keep: { key, vol: src }, src: copy(src), vols: vols.map(copy), scene, ...points(scene, v, job.scene.thr) };
}
