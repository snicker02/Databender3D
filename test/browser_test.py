# End-to-end test in headless Chrome:  python3 test/browser_test.py <shots_dir>
# SITE_DIR=<clone of snicker02.github.io> serves the kit, shelf and gradients from disk (offline); GoatCounter is stubbed.
# MIT License, Copyright (c) 2026 Brad Stefanov (snicker02)
import sys, os, re, json, threading, http.server, functools, mimetypes
from playwright.sync_api import sync_playwright

APP = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
SHOTS = sys.argv[1] if len(sys.argv) > 1 else '/tmp/db3d-shots'
SITE = os.environ.get('SITE_DIR')
os.makedirs(SHOTS, exist_ok=True)
class Quiet(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript', '.mjs': 'text/javascript'}
    def log_message(self, *a): pass
handler = functools.partial(Quiet, directory=APP)
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler)
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{srv.server_address[1]}/index.html'

passed = failed = 0
def ok(c, m):
    global passed, failed
    if c: passed += 1
    else: failed += 1; print('FAIL:', m)

ERRS = []
def setup(pg, errors):
    pg.on('console', lambda m: ERRS.append(m.type + ': ' + m.text))
    pg.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))
    pg.on('console', lambda m: errors.append('console: ' + m.text) if m.type == 'error' else None)
    if SITE:
        def site(route):
            path = route.request.url.split('snicker02.github.io/', 1)[1].split('?')[0] or 'index.html'
            f = os.path.join(SITE, path)
            if os.path.isfile(f): route.fulfill(path=f, content_type=mimetypes.guess_type(f)[0] or 'application/octet-stream')
            else: route.fulfill(status=404, body='')
        pg.route('https://snicker02.github.io/**', site)
    pg.route('**/gc.zgo.at/**', lambda r: r.fulfill(body='', content_type='application/javascript'))

def settle(pg, t=60000):
    try:
        pg.wait_for_function("() => window.__db3d && !window.__db3d.E.running && window.__db3d.E.scene", timeout=t)
    except Exception:
        print('settle timed out; page errors:', pg.evaluate("window.__errs || []"), ERRS[-6:]); raise
    pg.wait_for_function("() => window.__db3d && !window.__db3d.E.running && window.__db3d.E.scene", timeout=t)
    pg.wait_for_timeout(120)

def sig(pg):
    return pg.evaluate("""() => { const m = window.__db3d.E.mesh; let h = m.count; for (let i = 0; i < m.col.length; i += 101) h = (h * 31 + m.col[i]) >>> 0; return h; }""")

def open_sec(pg, sid):
    pg.evaluate("id => window.__kit.openSection(id, false)", sid)
    pg.wait_for_timeout(150)

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])

    # ---------------- desktop ----------------
    ctx = b.new_context(viewport={'width': 1440, 'height': 900}, accept_downloads=True)
    pg = ctx.new_page(); errors = []; setup(pg, errors)
    pg.add_init_script("try { localStorage.clear() } catch (e) {}")
    pg.goto(URL); settle(pg); pg.evaluate("__kit.setLevel('full')"); pg.wait_for_timeout(200)
    D = "window.__db3d"
    ok(pg.evaluate("document.querySelectorAll('.fx').length") >= 60, 'effect cards generated: %d' % pg.evaluate("document.querySelectorAll('.fx').length"))
    ok(pg.evaluate("document.querySelectorAll('.sk-rail .sk-ri').length") >= 15, 'rail sections')
    ok(pg.evaluate(D + ".E.mesh.count") > 1000, 'sample volume meshed')
    ok(pg.evaluate("!!document.querySelector('.sk-credit')"), 'Claude credit line under the rail')
    pg.screenshot(path=f'{SHOTS}/01-start.png')

    # every section opens without blank labels
    secs = pg.evaluate("[...document.querySelectorAll('.sk-pal')].map(p => p.dataset.sec)")
    blank, cut = [], []
    for s in secs:
        open_sec(pg, s)
        r = pg.evaluate("""s => { const p = document.querySelector('.sk-pal[data-sec="' + s + '"]'); const out = { blank: 0, cut: [] };
            p.querySelectorAll('.sk-cell').forEach(c => { if (c.offsetParent === null) return; const l = c.querySelector('.sk-lab');
              if (l && !l.textContent.trim() && !c.classList.contains('sk-btn')) out.blank++;
              if (l && l.scrollWidth > l.clientWidth + 1) out.cut.push(l.textContent); });
            return out; }""", s)
        if r['blank']: blank.append(s)
        cut += r['cut']
    ok(not blank, 'no blank labels: %s' % blank)
    ok(not cut, 'no cut-off labels: %s' % cut[:8])
    pg.evaluate("window.__kit && document.querySelectorAll('.sk-pal').forEach(p => { if (!p.hidden) p.querySelector('.sk-x').click(); })")

    # add an effect from the rack: Bytes → Noise → + Apply
    s0 = sig(pg)
    open_sec(pg, 'fx-bytes')
    pg.click('.fx[data-fx="noise"] .apply'); settle(pg)
    ok(pg.evaluate(D + ".S.passes[0].steps.length") == 1, 'Apply adds a step to pass 1')
    ok(sig(pg) != s0, 'noise changed the volume')
    ok(pg.evaluate("document.querySelectorAll('#stack .st').length") == 1, 'step list shows it')
    # dice on Pixel sort adds a second step
    open_sec(pg, 'fx-sort')
    pg.click('.fx[data-fx="pixelsort"] .fxdice'); settle(pg)
    ok(pg.evaluate(D + ".S.passes[0].steps.length") == 2, 'dice adds a step')

    # rotate, new pass on the view axis, glitch it in Volume mode
    pg.evaluate(D + ".view.az += 0.9; " + D + ".view.el = 0.5; " + D + ".view.redraw()")
    pg.keyboard.press('n'); pg.wait_for_timeout(200)
    ok(pg.evaluate(D + ".S.passes.length") == 2 and pg.evaluate(D + ".S.passes[1].axis") == 'view', 'N adds a view-axis pass')
    ok(pg.evaluate(D + ".S.passes[1].basis != null"), 'view basis captured')
    s1 = sig(pg)
    open_sec(pg, 'fx-displace')
    pg.click('.fx[data-fx="shift"] .apply'); settle(pg)
    ok(sig(pg) != s1, 'view pass changed the volume')
    pg.evaluate(D + ".S.passes[1].mode = 'volume'; " + D + ".applyNow()"); settle(pg)
    ok(pg.evaluate(D + ".E.vols.length") == 2, 'two pass results cached')
    ok(pg.evaluate(D + ".E.workerOk"), 'glitches ran in the worker')
    pg.screenshot(path=f'{SHOTS}/02-two-passes.png')

    # confirm mode: a source change waits for Apply / Enter
    ok(pg.evaluate("window.__kit.get('confirm')") is True, 'confirm mode on by default')
    pg.evaluate("window.__kit.set('res', 64)"); pg.wait_for_timeout(200)
    ok(pg.evaluate(D + ".E.pending") and pg.is_visible('#btnApply'), 'source change waits for Apply')
    ok(pg.evaluate(D + ".E.srcVol.X") == 96, 'not applied yet')
    pg.evaluate("document.activeElement && document.activeElement.blur()")
    pg.keyboard.press('Enter'); settle(pg)
    ok(pg.evaluate(D + ".E.srcVol.X") == 64 and not pg.is_visible('#btnApply'), 'Enter applies')
    pg.evaluate("window.__kit.set('res', 256)"); pg.click('#btnApply'); settle(pg, 120000)
    ok(pg.evaluate(D + ".E.srcVol.X") == 256 and pg.evaluate("window.__kit.get('res')") == 256, 'resolution goes to 256')
    pg.evaluate("window.__kit.set('render', 'volume')"); pg.wait_for_timeout(300)
    ok(pg.evaluate(D + ".E.scene.atlas != null"), 'volume atlas fits at 256')
    pg.evaluate("window.__kit.set('render', 'voxels'); window.__kit.set('res', 64)"); pg.click('#btnApply'); settle(pg)
    before = pg.evaluate("(() => { const r = window.__db3d.E.srcVol.rgb; let h = 0; for (let i = 0; i < r.length; i += 97) h = (h * 31 + r[i]) >>> 0; return h; })()")
    pg.evaluate("window.__kit.set('blur', 3)"); pg.wait_for_timeout(150)
    ok(pg.evaluate(D + ".E.pending"), 'pre-blur waits for Apply')
    pg.click('#btnApply'); settle(pg)
    after = pg.evaluate("(() => { const r = window.__db3d.E.srcVol.rgb; let h = 0; for (let i = 0; i < r.length; i += 97) h = (h * 31 + r[i]) >>> 0; return h; })()")
    ok(before != after, 'pre-blur rebuilds the source volume')
    pg.screenshot(path=f'{SHOTS}/02b-preblur.png')

    # every Show as mode, with Changed only and a cut-away; screenshots of each
    def scene_ok(tag):
        r = pg.evaluate("(() => { const sc = window.__db3d.E.scene; if (!sc) return 'none'; if (sc.type === 'mesh') return sc.parts.reduce((a, p) => a + p.mesh.count, 0); if (sc.type === 'volume') return sc.atlas ? sc.atlas.w : 0; return sc.count; })()")
        ok(isinstance(r, (int, float)) and r > 0, tag + ': scene ' + str(r))
    modes = pg.evaluate("[...document.querySelectorAll('.sk-cell')].length") and ['voxels', 'cubes', 'wire', 'points', 'surface', 'shells', 'volume', 'slices']
    for mode in modes:
        pg.evaluate("m => window.__kit.set('render', m)", mode); pg.wait_for_timeout(250)
        scene_ok(mode)
        open_sec(pg, 'display')
        labs = pg.evaluate("[...document.querySelectorAll('.sk-pal[data-sec=\"display\"] .sk-lab')].map(l => l.textContent)")
        ok('Cut-away' in labs, mode + ': Display shows Cut-away ' + str(labs))
        pg.screenshot(path=f'{SHOTS}/03-{mode}.png')
    for look in ['xray', 'smoke']:
        pg.evaluate("m => window.__kit.set('render', 'volume')", None)
        pg.evaluate("l => { window.__db3d.S.d.look = l; window.__kit.rebuild('display'); }", look); pg.evaluate(D + ".applyNow()"); settle(pg)
        pg.screenshot(path=f'{SHOTS}/03-volume-{look}.png')
    # fog, depth of field and AO in every kind of scene, live and in an export render
    for mode in ['voxels', 'surface', 'volume', 'slices']:
        pg.evaluate("m => { const k = window.__kit; k.set('render', m); k.set('fog', 0.6); k.set('dof', 0.7); k.set('focus', -0.3); k.set('ao', 1); }", mode)
        pg.wait_for_timeout(400)
        r = pg.evaluate("(() => { const c = window.__db3d.view.renderTo(320, 240, { box: false }); if (!c) return null; const d = c.getContext('2d').getImageData(0, 0, 320, 240).data; let s = 0, v = 0; for (let i = 0; i < d.length; i += 4) { s += d[i]; v += d[i] * d[i]; } const m = s / (d.length / 4); return [m, v / (d.length / 4) - m * m]; })()")
        ok(r is not None and r[1] > 5, mode + ': fog + DOF render has an image ' + str(r))
        pg.screenshot(path=f'{SHOTS}/03-fogdof-{mode}.png')
    pg.evaluate("window.__kit.set('fog', 0); window.__kit.set('dof', 0); window.__kit.set('focus', 0); window.__kit.set('ao', 0.6)")
    # model export is refused with a message where a mode has no geometry
    pg.evaluate("window.__kit.set('render', 'volume')"); pg.wait_for_timeout(150)
    pg.click('.sk-top button[title^="Export"]'); pg.wait_for_timeout(150); pg.click('.sk-xp .sk-btn:has-text("3D model PLY")'); pg.wait_for_timeout(200)
    ok('has no 3D model' in pg.evaluate("document.querySelector('.sk-toast') ? document.querySelector('.sk-toast').textContent : document.body.innerText"), 'volume refuses model export with a message')
    pg.keyboard.press('Escape')
    # Changed only + ghost, cut-away along the view
    pg.evaluate("window.__kit.set('render', 'voxels'); window.__kit.set('matter', 'changed')"); pg.wait_for_timeout(250)
    ok(pg.evaluate(D + ".E.scene.parts.length") == 2, 'changed only adds the ghost')
    labs = pg.evaluate("window.__kit.openSection('display', false), [...document.querySelectorAll('.sk-pal[data-sec=\"display\"] .sk-lab')].map(l => l.textContent)")
    ok('Change tolerance' in labs and 'Ghost unchanged' in labs, 'changed-only settings shown')
    pg.screenshot(path=f'{SHOTS}/03-changed.png')
    pg.evaluate("window.__kit.set('matter', 'color')")
    full = pg.evaluate(D + ".E.scene.parts[0].mesh.count")
    pg.evaluate("window.__db3d.S.d.clipAxis = 'view'; window.__db3d.S.d.clipPos = 0; window.__kit.rebuild('display')"); pg.evaluate(D + ".applyNow()"); settle(pg)
    cut = pg.evaluate(D + ".E.scene.parts[0].mesh.count")
    ok(cut != full and cut > 0, 'view cut-away changes the mesh (%d → %d)' % (full, cut))
    pg.evaluate("window.__db3d.view.az += 1.2; window.__db3d.view.redraw()")
    pg.mouse.move(900, 450); pg.mouse.down(); pg.mouse.move(905, 452); pg.mouse.up(); pg.wait_for_timeout(500)
    ok(pg.evaluate(D + ".E.scene.parts[0].mesh.count") != cut, 'view cut follows the camera after an orbit')
    pg.screenshot(path=f'{SHOTS}/03-cut.png')
    pg.evaluate("window.__db3d.S.d.clipAxis = 'off'; window.__kit.rebuild('display')"); pg.evaluate(D + ".applyNow()"); settle(pg)

    # undo / redo
    n = pg.evaluate(D + ".S.passes[1].steps.length")
    pg.evaluate("window.__kit.commit && 0"); pg.wait_for_timeout(400)
    pg.click('.sk-top button[title^="Undo"]'); settle(pg)
    undone = pg.evaluate(D + ".S.passes.length")
    pg.click('.sk-top button[title^="Redo"]'); settle(pg)
    ok(pg.evaluate("window.__kit.get('res')") == 64 and pg.evaluate(D + ".S.passes.length") == 2, 'redo restores (after undo: %s passes)' % undone)

    # recipe round trip
    rec = pg.evaluate("JSON.stringify({ app: 'Databender3D', version: '1.0.0', values: { res: 48 }, state: " + D + ".S })")
    pg.evaluate("t => " + D + ".loadRecipe(t)", rec); settle(pg)
    ok(pg.evaluate(D + ".E.srcVol.X") == 48 and pg.evaluate(D + ".S.passes.length") == 2, 'recipe loads')

    # exports: PNG at a picked size, turntable WebM + MP4, models
    pg.evaluate("window.__kit.set('recSec', 1); window.__kit.set('recFps', 24)")
    with pg.expect_download() as dl:
        pg.click('.sk-top button[title^="Export"]'); pg.wait_for_timeout(200)
        pg.fill('.sk-xp .sk-cell:has(.sk-lab:text-is("Width")) input', '640') if pg.query_selector('.sk-xp input') else None
        pg.click('.sk-xp .sk-primary')
    d = dl.value; ok(re.match(r'^Databender3D \d{10}( \d+)?\.png$', d.suggested_filename), 'PNG name: ' + d.suggested_filename)
    path = d.path(); ok(os.path.getsize(path) > 2000, 'PNG has content')
    pg.evaluate("window.__kit.set('render', 'voxels')"); pg.wait_for_timeout(200)
    for label, ext in [('Turntable WebM', 'webm'), ('Turntable MP4', 'mp4'), ('3D model PLY', 'ply'), ('3D model OBJ', 'obj'), ('3D model STL', 'stl')]:
        try:
            with pg.expect_download(timeout=90000) as dl:
                pg.click('.sk-top button[title^="Export"]'); pg.wait_for_timeout(200)
                pg.click(f'.sk-xp .sk-btn:has-text("{label}")')
            d = dl.value; size = os.path.getsize(d.path())
            ok(d.suggested_filename.endswith('.' + ext) and d.suggested_filename.startswith('Databender3D ') and size > 1000, f'{ext}: {d.suggested_filename} {size} B')
            if ext == 'mp4':
                head = open(d.path(), 'rb').read(12); ok(head[4:8] == b'ftyp', 'MP4 is an MP4')
        except Exception as e:
            ok(False, f'{ext} export: {e}')
    pg.screenshot(path=f'{SHOTS}/04-desktop-end.png')
    ok(not errors, 'desktop console clean: %s' % errors[:5])
    ctx.close()

    # ---------------- phones + themes ----------------
    for (w, h, name) in [(390, 844, 'portrait'), (844, 390, 'landscape')]:
        ctx = b.new_context(viewport={'width': w, 'height': h}, has_touch=True, is_mobile=True, device_scale_factor=2)
        pg = ctx.new_page(); errors = []; setup(pg, errors)
        pg.goto(URL); settle(pg); pg.evaluate("__kit.setLevel('full')"); pg.wait_for_timeout(200)
        ok(pg.evaluate("document.body.classList.contains('tabbed')"), name + ': tabbed layout')
        vb = pg.evaluate("(() => { const r = document.getElementById('gl').getBoundingClientRect(); return [r.width, r.height]; })()")
        ok(vb[0] > 150 and vb[1] > 150, name + ': docked view %s' % vb)
        tabs = pg.evaluate("[...document.querySelectorAll('.sk-tabbar button')].filter(b => !b.hidden).map(b => b.textContent)")
        ok(len(tabs) >= 15, name + ': tabs %d' % len(tabs))
        cut = []
        for t in ['Source', 'Passes', 'Display', 'Steps', 'View', 'Bytes', 'Mosh']:
            pg.evaluate("t => [...document.querySelectorAll('.sk-tabbar button')].find(b => b.textContent === t).click()", t); pg.wait_for_timeout(150)
            cut += pg.evaluate("""() => [...document.querySelectorAll('.sk-sec.tabon .sk-lab')].filter(l => l.offsetParent && l.scrollWidth > l.clientWidth + 1).map(l => l.textContent)""")
            if t in ('Passes', 'Bytes'): pg.screenshot(path=f'{SHOTS}/05-{name}-{t}.png')
        ok(not cut, name + ': no cut-off labels %s' % cut[:6])
        # touch: a one-finger drag orbits
        az = pg.evaluate("window.__db3d.view.az")
        pg.evaluate("""() => { const c = document.getElementById('gl'), r = c.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
            const ev = (t, dx) => c.dispatchEvent(new PointerEvent(t, { pointerId: 7, pointerType: 'touch', clientX: x + dx, clientY: y, bubbles: true, isPrimary: true }));
            ev('pointerdown', 0); ev('pointermove', 40); ev('pointermove', 80); ev('pointerup', 80); }""")
        ok(abs(pg.evaluate("window.__db3d.view.az") - az) > 0.2, name + ': touch drag orbits')
        ok(not errors, name + ': console clean %s' % errors[:4])
        ctx.close()

    for theme in ['dark', 'grey', 'midnight', 'light', 'sepia', 'contrast']:
        ctx = b.new_context(viewport={'width': 1280, 'height': 800})
        pg = ctx.new_page(); errors = []; setup(pg, errors)
        pg.add_init_script("t => { try { localStorage.setItem('snicker02.theme', t) } catch (e) {} }".replace('t =>', '(t =>') + ")('" + theme + "')")
        pg.goto(URL); settle(pg); pg.evaluate("__kit.setLevel('full')"); pg.wait_for_timeout(200)
        ok(not errors, theme + ': console clean %s' % errors[:3])
        if theme in ('light', 'grey'):
            open_sec(pg, 'passes'); pg.screenshot(path=f'{SHOTS}/06-theme-{theme}.png')
        ctx.close()
    # Apply: what you see becomes the photo; Undo, Redo and Original photo
    ctx = b.new_context(viewport={'width': 1280, 'height': 800}); pg = ctx.new_page(); errors = []; setup(pg, errors); pg.goto(URL); settle(pg); pg.evaluate("__kit.setLevel('simple')")
    P = "__db3d.E.photo."; tap = lambda t: (pg.locator('.sb-b', has_text=t).click(), pg.wait_for_timeout(300), pg.wait_for_function("document.querySelector('.sb-wait').hidden"), settle(pg)); one = pg.evaluate(P + 'id')
    tap('Apply'); two = pg.evaluate(P + 'id'); ok(two != one and pg.evaluate(P + 'first.id') == one, 'Apply makes a photo'); tap('Apply'); ok(pg.evaluate(P + 'first.id') == one, 'and remembers the first one')
    pg.locator('.sk-tb[title^=Undo]').click(); settle(pg); ok(pg.evaluate(P + 'id') == two, 'undo'); pg.locator('.sk-tb[title^=Redo]').click(); settle(pg)
    pg.locator('.sb-strip button', has_text='Original photo').click(); pg.wait_for_timeout(300); settle(pg); ok(pg.evaluate(P + 'id') == one and not pg.is_visible('.sb-strip'), 'original photo'); ok(not errors, 'Apply: console clean %s' % errors[:3]); ctx.close()
    b.close()

print(f'{passed} passed, {failed} failed')
sys.exit(1 if failed else 0)
