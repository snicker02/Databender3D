// Module worker: runs bend passes off the main thread so the view keeps orbiting while a volume glitches.
// in:  { id, vol: {X,Y,Z,rgb}, src: {X,Y,Z,rgb} | null, pass }
// out: { id, progress: [done, total] } … then { id, vol } (rgb transferred) or { id, error }
// MIT License, Copyright (c) 2026 Brad Stefanov (snicker02)
import { runPass } from './bend.js?v=1.5.0';

self.onmessage = async e => {
  const { id, vol, src, pass } = e.data;
  try {
    const out = await runPass(vol, pass, src, { progress: (d, t) => self.postMessage({ id, progress: [d, t] }) });
    self.postMessage({ id, vol: out }, [out.rgb.buffer]);
  } catch (err) {
    self.postMessage({ id, error: String(err && err.stack || err) });
  }
};
self.postMessage({ ready: true });
