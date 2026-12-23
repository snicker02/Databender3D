// Databender3D — the controls on the picture for Simple and My setup (main.js decides which show), the gallery of looks
// and the mutation grid. Every picture in them is a whole volume, glitched and drawn small.
// MIT License, Copyright (c) 2026 Brad Stefanov (snicker02)
import { h, buildBar, Gallery, MutationGrid, look, apart } from './simple.js?v=1.6.0';
import { Renderer } from './render.js?v=1.6.0';
import { LOOKS, PLAIN, lookState, lookCam } from '../engine/looks.js?v=1.6.0';
import { frame, points } from '../engine/look.js?v=1.6.0';
import { evolveLook, surpriseLook } from '../engine/evolve.js?v=1.6.0';

const $ = (id) => document.getElementById(id);
export const fileOf = (n) => n.toLowerCase().replace(/[^a-z0-9]+/g, '-');
const spread = (l) => { let m = 0, v = 0; const q = l.px, N = q.length / 4; for (let i = 0; i < q.length; i += 4) { const y = (q[i] + q[i + 1] + q[i + 2]) / 765; m += y; v += y * y; } return Math.sqrt(Math.max(0, v / N - (m / N) ** 2)); };
// the spread of colors inside it, away from the background in the corner
const inner = (l) => { const q = l.px, s = [0, 0, 0], t = [0, 0, 0]; let n = 0; for (let i = 0; i < q.length; i += 4) { if (Math.abs(q[i] - q[0]) + Math.abs(q[i + 1] - q[1]) + Math.abs(q[i + 2] - q[2]) < 40) continue; n++; for (let c = 0; c < 3; c++) { const v = q[i + c] / 255; s[c] += v; t[c] += v * v; } } return n < 9 ? 0 : Math.max(...s.map((a, c) => Math.sqrt(Math.max(0, t[c] / n - (a / n) ** 2)))); };
const worth = (l) => l.off > 0.1 && l.hot < 0.5 && spread(l) > 0.05 && inner(l) > 0.075;   // enough of it left, not burnt out, not one flat lump
const TURN = Math.PI * 2, near = (a, b) => Math.abs(((a - b) % TURN + TURN * 1.5) % TURN - Math.PI) < 0.01;

export class OnPicture {
  constructor(app) {
    this.app = app; this.rend = new Renderer(); this.made = new WeakMap(); this.busy = 0; this.refit = true;
    const view = $('viewer'), V = app.view; this.home(V);
    const { bar, btn } = buildBar(view, [
      ['photo', 'photo', 'Photo', 'Use your own photo', () => { if (!app.applied()) { $('file').click(); return; } this.stripEl.hidden = !this.stripEl.hidden; this.sync(); }],
      ['looks', 'pictures', 'Looks', 'Pick a look by its picture', () => this.openLooks()],
      ['more', 'more', 'More like this', 'See eight variations of this and pick the one you like', () => this.openGrid(true)],
      ['evolve', 'evolve', 'Evolve', 'Change this a little', () => this.evolve()],
      ['surprise', 'surprise', 'Surprise me', 'A brand-new look', () => this.surprise()],
      ['apply', 'apply', 'Apply', 'Make this picture your photo, and carry on from it', () => this.applyIt()],
      ['spin', 'spin', 'Spin', 'Turn it slowly', () => { app.spin(!app.spin()); this.sync(); }],
      ['view', 'view', 'Reset view', 'Center it again', () => { V.reset(); this.moved(); }]
    ]);
    this.bar = bar; this.btn = btn; btn.view.hidden = true;
    this.stripEl = h('div', { class: 'sb-strip', role: 'group', 'aria-label': 'Photo', hidden: true },
      h('button', { type: 'button', text: 'Choose a photo…', onclick: () => $('file').click() }), h('button', { type: 'button', text: 'Original photo', title: 'Go back to the photo you started from', onclick: () => this.original() }));
    this.wait = h('div', { class: 'sb-wait', role: 'status', hidden: true, text: 'Working…' });
    this.start = h('div', { class: 'sb-start' }, h('b', { text: 'Start with a picture' }),
      h('div', {}, h('button', { type: 'button', class: 'go', text: 'Choose a photo…', onclick: () => $('file').click() }), h('button', { type: 'button', text: 'Use this one', onclick: () => this.openLooks() })));
    view.append(this.stripEl, this.wait, this.start);
    this.gallery = new Gallery({ host: view, title: 'Looks', version: app.version, current: () => this.current, onPick: (n) => this.pick(n),
      groups: () => Object.entries(LOOKS).map(([g, l]) => [g, Object.keys(l).map((n) => ({ key: n, name: n, file: fileOf(n) }))]) });
    const open = this.gallery.open.bind(this.gallery), close = this.gallery.close.bind(this.gallery);
    this.gallery.open = () => { open(); if (!app.builtIn() || this.gallery.list.querySelector('canvas')) this.redraw(); };
    this.gallery.close = () => { close(); this.token = null; this.rend.drop(); };
    this.grid = new MutationGrid({ host: view, aspect: () => view.clientWidth / Math.max(1, view.clientHeight), parent: () => app.state(), breed: (p, s) => evolveLook(p, s),
      apply: (p) => { this.current = null; const r = this.made.get(p); if (r) this.show(p, r); else app.adopt(p); }, begin: () => this.rend.drop(), end: () => this.rend.drop(), frame: () => this.tiles() });
    // the other listeners on the view are for turning it: keep them from hearing presses on these
    for (const e of [bar, this.stripEl, this.start, this.gallery.root, this.grid.root]) for (const t of ['pointerdown', 'dblclick', 'wheel', 'touchstart']) e.addEventListener(t, (x) => x.stopPropagation(), { passive: true });
  }
  home(o) { this.app.view.home = this.home0 = { az: o.az, el: o.el, dist: o.dist, target: [...o.target] }; }
  camera(c) { const V = this.app.view, at = (o) => ({ az: o.az, el: o.el, dist: o.dist, target: [...o.target] }); if (!c) return { now: at(V), home: at(this.home0) }; this.refit = false; this.home(c.home); Object.assign(V, at(c.now)); V.redraw(); this.moved(); }
  open() { return this.gallery.isOpen || this.grid.isOpen; }
  loaded() { this.start.remove(); this.fresh = {}; this.refit = true; this.sync(); }
  // Apply: this picture becomes the photo, and stands there as a volume of its own, ready for the next look
  applyIt() { this.job(async () => {
    const p = this.app.takePicture(); if (!p) throw new Error('nothing could be drawn');
    const o = lookState(PLAIN), r = await this.rend.run(p.img, this.app.job(o)); this.app.spin(false); this.fresh = {}; this.show(o, r, [-0.2, 0.14], p);   // nearly from the front: what you saw, now with depth
    this.current = PLAIN; this.stripEl.hidden = false; this.sync(); this.app.toast('This is your photo now');
  }); }
  original() { this.job(async () => { this.app.originalPhoto(); }); }
  moved() { const V = this.app.view, o = this.home0; this.btn.view.hidden = (V.auto || near(V.az, o.az)) && Math.abs(V.el - o.el) < 0.01 && Math.abs(V.dist - o.dist) < 0.02 && !V.target.some((t, i) => Math.abs(t - o.target[i]) > 0.005); }
  sync() { if (!this.app.applied()) this.stripEl.hidden = true; this.btn.photo.classList.toggle('on', !this.stripEl.hidden); const on = !!this.app.spin(); this.btn.spin.classList.toggle('on', on); this.btn.spin.setAttribute('aria-pressed', String(on)); this.moved(); }
  // Runs one thing at a time, and says so when it takes a moment
  async job(fn) {
    if (this.busy) return; if (!this.app.ready()) { this.app.toast('Not ready yet'); return; }
    this.busy = 1; const t = setTimeout(() => { this.wait.hidden = false; }, 250);
    try { this.start.remove(); await fn(); } catch (e) { if (e.message !== 'dropped') { console.error(e); this.app.toast('That did not work: ' + e.message); } } finally { clearTimeout(t); this.wait.hidden = true; this.busy = 0; }
  }
  make(o) { return this.rend.run(this.app.image(), this.app.job(o)); }
  zoomed() { const V = this.app.view, o = this.home0; return Math.abs(V.dist - o.dist) > 0.02 || V.target.some((t, i) => Math.abs(t - o.target[i]) > 0.005); }
  room() { const b = this.inUse() ? this.bar.offsetHeight + 16 : 0; return Math.min(0.4, b / $('viewer').clientHeight); }
  // the first volume, or a new photo in the same look: make it fit too
  shown(scene, vol, thr) { if (!this.refit || !this.inUse()) return; this.refit = false; const V = this.app.view, to = this.from(points(scene, vol, thr), null, V.aspect(), this.room()); if (to.dist) { this.home(to); Object.assign(V, to, { target: [...to.target] }); V.redraw(); } }
  // where to look from: cam ([turned, tilted]) or as it is now, moved so that the whole thing fits. If you zoomed or moved it yourself, it stays.
  from(r, cam, aspect, lift = 0) { const V = this.app.view; return !cam && this.zoomed() ? {} : frame(r, cam ? cam[0] : V.az, cam ? cam[1] : V.el, aspect, V.fov, lift); }
  show(o, r, cam, photo) {
    const V = this.app.view, to = this.from(r, cam, V.aspect(), this.room()); this.app.adopt(o, r, photo);
    if (to.dist) { this.home(to); Object.assign(V, to, { target: [...to.target] }); V.redraw(); } this.sync();
  }
  inUse() { return document.body.matches('.sk-simple, .sk-mysetup'); }
  /** Draws a made look small into cv. */
  draw(o, r, cv, cam) {
    const c = this.app.view.still(r.scene, cv.width, cv.height, { ...this.app.seenAs(o), ...this.from(r, cam, cv.width / cv.height) }); if (!c) return false;
    cv.getContext('2d').drawImage(c, 0, 0); return true;
  }
  seen(o, r) { const c = this.probe || (this.probe = h('canvas', { width: 96, height: 96 })); return this.draw(o, r, c) ? look(c) : null; }

  openLooks() { if (!this.gallery.isOpen) this.job(async () => this.gallery.open()); }
  async redraw() {   // the gallery's pictures from your own photo, the ones in sight first; kept until the photo changes
    const me = this.token = {}, kept = this.fresh || (this.fresh = {}), all = [...this.gallery.list.querySelectorAll('.sb-t')], box = this.gallery.list.getBoundingClientRect();
    const put = (b, cv) => { const old = b.querySelector('img, canvas'); if (old) old.replaceWith(cv); else b.prepend(cv); }, seen = (b) => { const r = b.getBoundingClientRect(); return r.bottom > box.top && r.top < box.bottom; };
    const todo = all.filter((b) => { const cv = kept[b.dataset.key]; if (cv) put(b, cv); return !cv; }); this.left = todo.length;
    await Promise.all([...todo.filter(seen), ...todo.filter((b) => !seen(b))].map(async (b) => {
      try {
        const n = b.dataset.key, o = lookState(n), r = await this.make(o), cv = h('canvas', { width: 240, height: 150 }); if (this.token !== me) return;
        if (this.draw(o, r, cv, lookCam(n))) { kept[n] = cv; put(b, cv); }
      } catch (e) { if (e.message !== 'dropped') console.error(e); } finally { if (this.token === me) this.left--; }
    }));
  }
  pick(n) { this.job(async () => {
    const o = lookState(n), r = await this.make(o); this.show(o, r, lookCam(n)); this.current = n; this.app.toast(n);
  }); }
  // tries a few and takes the first that shows something new
  async best(make, was, n = 6, cam = null) {
    let o, r; for (let i = 0; i < n; i++) { const a = make(i), b = await this.make(a), l = this.seen(a, b); if (!l) continue; o = a; r = b; if (worth(l) && (!was || apart(l, was) > 0.02)) break; }
    if (!r) throw new Error('no picture came out'); this.current = null; this.show(o, r, cam);
  }
  evolve() { this.job(async () => { const now = this.app.state(), was = this.seen(now, await this.make(now)); await this.best((i) => evolveLook(now, 0.4 + i * 0.09), was); }); }
  surprise() { this.job(async () => { await this.best(() => { const o = surpriseLook(), now = this.app.state(); return { v: { ...now.v, ...o.v }, s: o.s }; }, null, 6, [this.app.view.az, this.app.view.el]); }); }
  openGrid(simple) { this.job(async () => { this.grid.open(simple); }); }
  tiles() {
    const g = this.grid, home = g.tiles.find((t) => t.mine); if (!home) return; if (!this.app.ready()) { g.close(); return; }
    for (const t of home.seen ? g.tiles : [home]) {
      if (t.ready || !t.look || t.job === t.look) continue; if (this.rend.free < 1) return;
      const L = t.job = t.look;
      (async () => {
        try {
          const r = await this.make(L); if (!g.isOpen || t.look !== L) return;
          this.made.set(L, r); const l = this.draw(L, r, t.cv) ? look(t.cv) : null;
          if (t.mine) { t.seen = l || { px: [] }; g.ready(t); return; }
          if (t.tries < 4 && !(l && worth(l) && (!home.seen.px.length || apart(l, home.seen) > 0.02))) g.again(t); else g.ready(t);
        } catch (e) { if (t.look !== L) return; if (e.message === 'dropped') { t.job = null; return; } console.error(e); if (t.tries < 4) g.again(t); else g.ready(t); }
      })();
    }
  }
}
