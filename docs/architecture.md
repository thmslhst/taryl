# Taryl: architecture plan

Status: all four steps are done. The tiles and ripple looks and the notes strip, which some of the steps below
mention, have been removed since; *Specimen* is the only look left. Tiles and the strip are last in commit
`3f3835d`, ripple in `90ee895`.

## Decision

**Restructure Taryl in place; don't start a second project.** Everything around the picture stays
the same for any future experiment: importing, the MIDI parser, the clip timeline, audio, export,
the Mac app. A second project would copy all of that, and each fix would then have to be made twice.

What changes per experiment is the picture. That becomes a **look**: one folder with its own
settings, logic and renderer. Version 1's tiles became the first look. That version stays
available as a git tag (`v1`).

A separate project would only make sense if you wanted today's Taryl to keep evolving on its own as
a different tool.

## What was in the way in v1

Line numbers refer to `index.html` at the tag `v1`. It worked well, but four things in it blocked a second visual or a second renderer:

| In v1 | Why it blocked |
| --- | --- |
| Sliders are the state: layout and drawing read them directly, e.g. `$('velOp').value` in `noteAlpha` (`index.html:429`) | Nothing can be drawn without this exact page |
| `render(t)` (`index.html:489`) draws the reel and also updates the time, seek bar, waveform and status | The reel can't be drawn on its own, e.g. for export |
| Each setting is declared in up to four places: HTML, `labels()`, `SAVED` and the listener lists (`index.html:695`–`746`) | Every new look means editing all of them |
| Export records the screen in real time (`index.html:658`) | A heavy shader that drops frames in preview drops them in the video too |

One part was already right: `place()` (`index.html:328`) turns notes into a plain list of tiles, and
drawing happened later from that list. That split is now the rule.

## Structure

```
src/
  core/      score (MIDI → notes), clip range, seeded random, stage geometry   no page, no canvas
  looks/
    specimen/  params.ts · plan.ts · webgpu.ts · specimen.wgsl · marks.ts (gizmos)
               recognize.ts, raster.ts (find the shapes) · study.ts, worker.ts (run that)
    webgpu.ts  helpers for any WebGPU look
    index.ts   the list of looks
  render/    draws the reel with a look; the WebGPU device
  export/    frame-by-frame MP4
  app/       sources, timeline, transport, settings panel, saved settings, save files
server.py, build-app.sh, icon.svg
```

Imports go one way: `app → export → render → looks → core`. A look never touches the page, the
audio player or saved settings. Adding one means adding a folder and one line in `looks/index.ts`.

### The look contract

The two concerns are separate halves of a look:

- **`plan`** is the visual idea: which note does what, where and when. It is plain data in, plain
  data out, with no drawing.
- **A renderer** puts that plan on a canvas, with Canvas 2D, WebGPU or anything else.

```ts
interface Look<Params, Plan, Study> {
  id: string; name: string;
  params: ParamSpecs<Params>;                      // the panel is generated from this
  study?(photo: ImageBitmap): Promise<Study>;      // what the plan needs to know about the photo
  plan(input: PlanInput, params: Params): Plan;    // same input + seed = same plan
  pick?(input: PlanInput, params: Params, point): Partial<Params> | null;   // a click on the picture
  describe?(plan: Plan, t: number): string;        // the line under the preview
  createRenderer(env: RenderEnv): Promise<Renderer<Params, Plan>>;
}

interface PlanInput { notes: Note[]; clip: Clip; stage: Stage; study: Study }   // notes of the whole song
interface Stage     { width; height; photo: Rect; background: string }
interface RenderEnv { photo: ImageBitmap; gpu(): Promise<GPUDevice> }

interface Renderer<Params, Plan> {
  canvas: OffscreenCanvas;                         // 1080 × 1920
  reset(plan: Plan, stage: Stage, params: Params): void;   // back to the first frame of the clip
  frame(t: number, params: Params): void;          // t in song seconds, never goes backwards
  dispose(): void;
}
```

The exact types are in `src/looks/look.ts`. The renderer gets the stage at each `reset`, not when it is
created, so moving a slider never recompiles a shader.

Choices behind it:

- **Each look has its own plan type.** A shared scene format would have to describe both copies of a shape and
  a fluid simulation, and would get in the way of every experiment.
- **Every renderer outputs a canvas.** `Reel` draws it with `drawImage`, so a look can use 2D or
  WebGPU, and preview and export share the same path.
- **`t` only moves forward; going back means `reset`.** Feedback or particle looks
  need this. Simulations advance in fixed steps, so the
  result doesn't depend on the preview's frame rate.
- **Renderers get the original photo, not the scaled one.** The reel is 1080 px wide while your imported
  photos are 4032 × 3024, so a look can zoom in with real detail.
- **Gizmos belong to the look**, because they draw its plan.

### Settings

Shared settings (frame, timing) are saved once; each look keeps its own. A param is
declared once and gives the control, label, default and saved value:

```ts
warp: range('Warp amount', { min: 0, max: 1, step: 0.05, default: 0.5, live: true })
```

`live: true` means a change only redraws; other changes rebuild the plan. The frame and timing in
`taryl:settings:v1` are migrated. With a single look, the picker is hidden.

A save file (`src/app/savefile.ts`) is JSON with those same settings, read with the same checks as the ones in the
browser, plus the names of the three source files. So a new param needs nothing extra: older saves get its default.
Raise `VERSION` there only for a change that older versions of Taryl can't read.

### Export

Export doesn't record the screen. `src/export/mp4.ts` draws frame 0, 1, 2… at exactly 30 fps on a canvas
of its own, encodes each one, then writes the MP4 with the audio clip. A slow look takes longer to export
but never drops a frame, and the page stays usable meanwhile.

Measured on an M2 in headless Chrome 159 with the former tiles look: a 45 s reel exports in about 8 s, with exactly
1,350 frames. Decoded frames match the preview at the same moment, and the sound is aligned to the
sample. The sound track ends about 30 ms after the picture, because AAC is written in fixed-size blocks.

The video bitrate is capped at 32 Mbps. Detailed close-ups use all of it (about 185 MB for 45 s)
and are visibly sharper than at 16 Mbps.

### WebGPU

`src/render/gpu.ts` keeps one device for all looks; a look asks for it with `gpu()`. If the device is lost,
the preview prepares the look again and a running export stops with an error instead of producing black
frames. If the browser has no WebGPU, the page says so.

### Shape recognition

The specimen look has to know the photo before it can plan, which is what `study` is for. It runs once per
photo, in a worker, and takes about 0.7 s. `recognize.ts` cuts the photo into small patches of even color,
merges the most similar neighbors step by step, scores every region made on the way (clear edge, even inside,
compact, unusual color) and redraws the edges of the best ones at a finer scale.

There is no trained model: nothing to download, and the same photo always gives the same shapes. It finds what
differs from its surroundings in color, light or texture, not what a thing *is*: one stone among similar stones,
or a strip of bark on bark, can be missed. A segmentation model (e.g. SAM) could replace it behind `study`
without touching the rest.

The copies are sheets of 32 × 32 cells bent in the vertex shader. Their outline comes from a distance map in the
fragment shader, so it follows the warp. The movement of a copy's center is written twice, in `specimen.wgsl` and
in `marks.ts`, because links and labels are placed on the CPU: change both together.

Everything is a function of `t`, so seeking gives the same pixels as playing. On the six photos in `imported/`,
a frame takes about 4 ms with the default settings and 13 ms with the heaviest ones.

### Tools

- **TypeScript + Vite**, no UI framework. You already use Vite in `phaun-studio` and `scalato`.
- **mediabunny** (MPL-2.0) to write the MP4. It is the only runtime dependency.
- **Plain WebGPU and WGSL** to start. A look that wants three.js can import it in its own folder.
- Node is needed to build Taryl, not to run it.

`server.py` keeps its API. It gains one thing: serving the built `dist/` folder instead of a single
page, with the same path checks as `imported/`. In development, Vite forwards `/api`, `/imported`
and `/thumb` to it, rewriting the `Host` header because the helper rejects unknown hosts.
`build-app.sh` runs the build, copies `dist/`, and includes it in the build id.

## Steps

Each step leaves a working app and is its own commit.

1. **Tooling.** ✓ Tag `v1`. Add Vite and TypeScript, move the page's script across unchanged, and update
   `server.py` and `build-app.sh`.
   *Done when* `Taryl.app` builds and behaves as before.
2. **Split and first look.** ✓ Create `core`, `app`, `overlays`, the compositor and `looks/tiles`, with
   the panel generated from params.
   *Done when* tiles match `v1`: same tile list across a set of settings and seeds, and same pixels at
   fixed times. The order of random calls in `place()` must be kept for this.
3. **Frame-by-frame export.** ✓ Replace the screen recording.
   *Done when* an exported clip has the exact frame count and length, and its audio lines up
   with the notes. AAC encoding can add a short delay at the start, so this is checked, not assumed.
4. **WebGPU and a second look.** ✓ Add the device setup and one real WebGPU look, plus a look picker.
   *Done when* it previews and exports, and adding it changed nothing in `core`, `export` or `looks/tiles`.
   If something there had to change, the contract gets fixed before a third look.

Export comes before WebGPU because heavier looks are what real-time recording handles worst.

## Left out until something needs it

- **Overlays that work over any look.** The notes strip was one.
- **Effects stacked over another look** (e.g. feedback). Looks already output a canvas that
  an effect could take as input; add this with the first such effect.
- **Looks driven by the sound itself** (loudness, frequencies). These must be computed from the decoded audio in
  advance, because a live analyser doesn't exist during export.
- **Other formats, plugins, a node editor.**

## Adding a look

1. Make a folder in `src/looks/` with its settings (`params.ts`), its `plan` and its renderer. `specimen`
   shows how with WebGPU; for Canvas 2D, see `src/looks/tiles` in commit `3f3835d`.
2. Export the look from the folder's `index.ts` and add it to the list in `src/looks/index.ts`.

The picker, the settings panel, saved settings, preview and export then work without further changes.
