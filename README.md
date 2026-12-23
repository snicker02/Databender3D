# Databender3D

**Volume glitch engine.** Turn an image into a voxel volume, databend it with [Databender](https://github.com/snicker02/Databender)'s effects, rotate it, and glitch it again along the new view axis.

Live: https://snicker02.github.io/Databender3D/

## Simple, My setup, Full

Three buttons in the top bar set how much you see. They only show and hide things: your picture never changes.

- **Simple** (opens first) — **Photo**, **Looks**, **More like this**, **Evolve**, **Surprise me**, **Apply** (the picture becomes your photo; Photo → Original photo goes back) and **Spin** under the picture, with **Reset view** once you've turned it; Save, Undo / Redo, Theme, Shelf, Fullscreen and Help above it.
- **My setup** — starts as a copy of Simple. Tick what else you want: single effects, the passes, the view settings…
- **Full** — everything.

**Looks** are ready-made volumes, shown as pictures. With your own photo loaded, every picture is redrawn from it. A look is ordinary settings, passes and steps, so in Full you can take it apart. **More like this** shows eight changed copies to pick from, again and again; in Full it is the **Mutation grid** (Steps section) with a size and a strength. The camera moves so that each new look fits, unless you zoomed or moved it yourself.

## How it works

1. **Source** builds a voxel volume from an image (a built-in sample until you load one):
   - **Extrude**: brightness becomes height.
   - **Stack**: the image runs through the whole depth, and Relief tapers it.
   - **Cylinder** and **Sphere**: the image wraps around the shape, and brightness pushes the surface out.
   - **Pre-blur** smooths the image before it becomes a volume, for softer relief and fewer stray voxels. It's measured as a share of the long side, so it looks the same at any resolution.
   - **Color by depth** swaps the image colors for an Iris gradient.
2. A **pass** slices the volume along an axis and runs its **steps** (Databender effects) on every slice. Each slice is encoded as a real 24-bit BMP, so the effects edit real file bytes, exactly as in Databender.
   - **Slices** mode: each slice is its own BMP. **New seed per slice** decides whether the glitches line up through the depth or change from slice to slice.
   - **Volume** mode: every slice in range is stacked into one tall BMP. Stream effects then run through the whole volume as one byte stream and bleed from slice to slice.
   - **From / To / Every** limit a pass to part of the volume, or to every Nth slice for stripes.
   - **Partner offset**: Combine and Mosh effects that use Image B take a neighboring slice as their partner. Partner mosh's "original" is the unglitched source volume.
3. **Rotate the view and add a pass on the View axis** (button, or **N**). The new pass slices across the camera direction captured at that moment, so each slice looks like the view. That lets the next glitch cut through the volume in a new direction. Every voxel reads back from its own slice pixel, so the re-slicing itself never smears the volume.
4. **Matter**: a voxel is solid when its color is brighter than the threshold. Glitches can therefore carve holes and grow new matter. **Keep shape** keeps the source shape and lets glitches only recolor it.

Passes stack up and the app caches each result, so editing pass 3 doesn't recompute passes 1–2. Every step stays editable: click it in **Steps** and its effect card edits it live. **Show passes → Up to selected** previews the volume part-way through the stack.

**Confirm changes before applying** is on by default. With it on, changes to the source, a pass or an edited step wait for **Apply** (top bar) or **Enter**. Adding an effect, randomizing, Undo / Redo and loading a recipe always apply at once.

## View and export

**Show as** (View section), each with its own settings under **Display**:

| Mode | What it shows | Display settings |
|---|---|---|
| **Voxels** | The outside faces of the matter, as blocks | — |
| **Sized cubes** | One free-standing cube per surface voxel (two voxels deep), scaled by brightness: dark voxels shrink to gravel | Cube size, Size by brightness, Jitter |
| **Wireframe** | The voxel edges as lines | — |
| **Points** | One dot per surface voxel | Point size (View → Look) |
| **Surface** | A smooth solid skin (surface nets) | Smooth |
| **Shells** | 2–4 nested surfaces at rising brightness thresholds, the outer ones see-through | Shells, Outer opacity, Smooth |
| **Volume** | Raymarched through the whole block, so the glitched interior shows: **Glow** (brightness adds up as light), **X-ray** (brightest voxel on each ray), **Smoke** (dense matter hides what is behind it) | Look, Gain, Quality |
| **Exploded slices** | The slices of the selected pass, the BMPs the effects ran on, pulled apart along its axis | Spread, Every Nth slice |

These work with every mode:

- **Matter → Changed only**: shows only the voxels the glitches altered from the source. **Change tolerance** sets how big the change must be. **Ghost unchanged** draws the untouched matter faintly around it.
- **Cut-away** (Display): opens the volume along X, Y, Z or the view, with a position slider and Flip. A View cut follows the camera each time you stop orbiting.

**Atmosphere & lens** (View section) work in every mode, live and in exports and videos:

- **Ambient occlusion** darkens creases and inside corners on Voxels, Surface and Shells. It affects shading only, never exported model colors.
- **Fog** fades the far side into a fog color: the background by default, or your own color. **Fog start** moves where it begins, from the front of the volume to the back.
- **Depth of field** blurs what's nearer or farther than the focus. **Focus 0** is the orbit center, so panning moves the focus; negative values focus nearer and positive values farther. It renders the scene twice more (color and depth, then the blur), so it costs some speed.

- Camera controls:
  - Mouse: drag to orbit, right-drag or Shift-drag to pan, wheel to zoom, double-click to reset.
  - Touch: one finger orbits, pinch zooms, two fingers pan, double-tap resets.
- **Export** panel:
  - **PNG / JPG / WebP** at any size. The image is rendered offscreen and supersampled.
  - **Turntable MP4** and **Turntable WebM**. Length, FPS, turn and quality are set under View → Turntable video.
  - **3D models** of what is shown, with Changed only and Cut-away applied:
    - **PLY**: vertex colors. Points export a point cloud; Wireframe exports edges.
    - **OBJ**: vertex colors. Wireframe exports lines.
    - **STL**: z-up, for printing. Voxels, Sized cubes, Surface and Shells only.
  - Volume and Exploded slices are image and video only.
  - Models use 1 unit = 1 voxel (1 mm in a slicer).
- **Recipes** (Passes → Save / Load recipe) store the source settings and every pass and step. Load one on a new image to repeat a look.
- **Shelf**: send the view to other snicker02 apps, or take an image from the shelf as the new source.

## Files

| Path | What |
|---|---|
| `index.html`, `main.js`, `styles.css` | App and UI (snicker-kit sections, passes, steps, export) |
| `engine/volume.js` | Image → voxel volume, matter test |
| `engine/bend.js` | Slicing (X / Y / Z / view axis), BMP encode → Databender steps → decode, Volume mode |
| `engine/looks.js`, `engine/evolve.js` | The looks, changed copies of one, brand-new ones |
| `engine/look.js`, `engine/preview.js` | A whole look made at once (volume, passes, scene) and where to put the camera; the worker that makes them for the gallery and grid |
| `engine/sample.js` | The built-in picture |
| `ui/`, `css/simple.css` | The controls on the picture, the gallery, the mutation grid and their workers |
| `kit/` | Databender3D's own copy of snicker-kit, with the Simple / My setup / Full setups |
| `thumbs/` | The gallery's pictures, made by `python3 tools/thumbs.py` (run it after adding a look) |
| `engine/worker.js` | Runs passes in a module worker; falls back to the main thread |
| `render/scene.js` | What shows (threshold, Keep shape, Changed only, Cut-away) and the scene for each Show as mode, incl. the volume and slice atlases |
| `render/mesh.js` | Voxel faces, sized cubes, wireframe, point cloud, surface nets |
| `render/view.js` | WebGL1 viewer: lit meshes with ambient occlusion, lines, raymarched volume, slice planes, fog, depth of field; orbit / touch, offscreen render |
| `render/models.js` | PLY / OBJ / STL writers |
| `databender/` | Databender's `engine/` plus `ui/panel.js`, `ui/stack.js`, `ui/record.js`, vendored unchanged (see `databender/VENDOR.json`) |
| `snicker-ui.js` | Shared themes + export file names |

### Updating the Databender modules

```
node tools/sync-databender.mjs ../Databender
node test/engine.test.mjs
```

This copies Databender's current effect engine in unchanged and updates the `?v=` tags on this app's imports of it. New Databender effects then show up here on their own, because the effect cards are generated from Databender's registry.

### Version

`node tools/set-version.mjs X.Y.Z` stamps the version on `main.js`, `index.html` and every one of the app's own relative module imports (`?v=X.Y.Z`), so a deploy never mixes fresh and cached modules.

## Tests

```
node test/engine.test.mjs                       # volumes, slicers, every effect in both modes, meshes, model files, import tags
node tools/check-shaders.mjs                    # glslangValidator on the viewer's shaders
SITE_DIR=../snicker02.github.io python3 test/browser_test.py /tmp/shots   # headless Chrome: desktop, phones, themes, every export
```

## Roadmap

- **Mesh mode**: fold in databend-3D-models. Load an OBJ / STL and databend its vertex and index buffers next to the voxel passes.
- Masks per step (paint in 3D), animated glitch sweeps.

## UI themes & export file names

- **Theme picker** (◐): Default, Dark, Grey, Midnight, Light, Sepia, Contrast, shared by every snicker02 app.
- **Image and video exports** are named `Databender3D YYMMDDHHmm.<ext>`. 3D models and recipes use the same stamp.

## Changelog

- **1.6.0** — New **Apply** button: what you see becomes your photo and stands there as a new volume, so you can glitch it again from a new angle, as often as you like. **Original photo** (under Photo) goes back to the one you started from, and Undo now covers changes of photo too.
- **1.5.0** — **Simple, My setup and Full**: a plain view with a handful of buttons, one you put together yourself, and everything. New: 26 ready-made **Looks** shown as pictures of your own photo, **More like this**, **Evolve**, **Surprise me**, **Spin** and a new built-in picture.
- **1.4.0** — New **Atmosphere & lens** options: **Fog**, **Depth of field** with an adjustable focus, and **Ambient occlusion** for Voxels, Surface and Shells. They work in every mode, in image exports and in turntable videos.
- **1.3.1** — Fix: Surface and Shells no longer show grey specks when Smooth is above 0.
- **1.3.0** — **Resolution** now goes up to 256 voxels (was 160) for finer volumes; expect each step up to take longer.
- **1.2.0** — New **Pre-blur** in Source: smooth the image before it becomes a volume, for softer relief and fewer stray voxels.
- **1.1.0** — Six new ways to show the volume: **Sized cubes**, **Wireframe**, **Shells** and a raymarched **Volume** (Glow, X-ray, Smoke), which reveals the glitched interior, plus **Exploded slices**. **Changed only** isolates what the glitches touched, and **Cut-away** opens any mode along X, Y, Z or the view.
- **1.0.0** — First release: image → voxel volume (Extrude, Stack, Cylinder, Sphere), Databender's effects on every slice or on the whole volume as one byte stream, passes along X / Y / Z or the view axis, voxels / points / surface, PNG, MP4 + WebM turntables and PLY / OBJ / STL export.

## License

MIT — see [LICENSE](LICENSE).

Created with help from Claude AI.
