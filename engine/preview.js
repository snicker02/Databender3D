// Module worker: a whole look at once — the volume, its passes and the scene to draw — for the gallery, the grid and
// trying things out. in: { img } once, then { id, src, passes, scene }; out: { ready }, { id, src, vols, scene } or { id, error }
// MIT License, Copyright (c) 2026 Brad Stefanov (snicker02)
import { previewLook } from './look.js?v=1.6.0';
let img = null, last = null;   // last: the volume before any glitch, kept while the source settings stay the same
self.onmessage = async (e) => {
  const d = e.data; if (d.img) { img = d.img; last = null; return; }
  try {
    const r = await previewLook(img, d, last); last = r.keep; delete r.keep;
    const bufs = new Set(), walk = (o) => { if (!o || typeof o !== 'object') return; if (ArrayBuffer.isView(o)) { bufs.add(o.buffer); return; } for (const k in o) walk(o[k]); }; walk(r);
    self.postMessage({ id: d.id, ...r }, [...bufs]);
  } catch (err) { self.postMessage({ id: d.id, error: String(err && err.message || err) }); }
};
self.postMessage({ ready: true });
