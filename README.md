# Taryl

Taryl turns a photo, an audio track and a MIDI file into a vertical video reel (1080 × 1920).
With the *Tiles* look, the photo sits in a frame and each MIDI note places a tile, sampled from the
photo, in the border around it: lower notes make longer tiles, louder notes brighter ones, so the frame
fills in with the music. With the *Ripple* look, each note sends a wave through the photo. With the *Specimen* look, Taryl finds
a shape that stands out in the photo, outlines it, and each note sends out a warped copy of it. The result is exported frame by frame as an MP4.

![Taryl: settings on the left, the reel preview with tiles filling the border above and below the photo, and the audio waveform with the clip window below](docs/screenshot.jpg)

It runs locally on a Mac: a small Python helper serves the page and keeps your files in an
`imported/` folder, and the page opens in its own Chrome window.

## Requirements

- macOS
- Python 3 (e.g. `brew install python`)
- Node.js (e.g. `brew install node`), only to build Taryl or work on it, not to run it
- Google Chrome (used for the app window and to render the app icon; without it the page opens
  in your default browser)

## Build and run

```bash
./build-app.sh
```

This builds `Taryl.app` in this folder. Double-click it to open Taryl. Re-run the script after
editing the page (`index.html`, `src/`), `server.py` or `icon.svg`.

The files you import are copied into `imported/` next to `Taryl.app`. If you move the app
elsewhere, it falls back to the `imported/` folder of the project it was built from.

## Using it

1. **Sources**: pick an image, an audio file and a MIDI file. Drop files anywhere on the page, or
   use *Browse imported files → Import from computer…*, to copy them into `imported/`.
2. **Frame**: margin and background color around the photo.
3. **Timing**: where the clip starts in the audio, how long it lasts, and an offset to line the
   MIDI up with the audio.
4. **Look**: how the music changes the picture. Each look keeps its own settings.
   - **Tiles**: each note places a tile in the border. Fill order, density, orientation, sampling, gap,
     flash and velocity → opacity. Source lines show where each tile comes from.
   - **Ripple**: each note sends a wave through the photo, from a point set by its pitch. Height, length,
     speed and lifetime of the waves, shine, and what surrounds the photo. Needs WebGPU, which Chrome has.

   - **Specimen**: finds the shapes that stand out in the photo (a stone, a patch of moss, a hole) and starts
     with the clearest one. Click another in the preview to use it, or go through them with *Shape*; click
     again where several overlap. Each note sends out a copy, along a vine steered by the melody, around the
     shape, in a spiral, on a grid or scattered. Copies stretch on their way and keep warping: flow, twist, melt
     or bloom. Outline, contour rings, warp mesh, links and labels can each be faded out. Needs WebGPU.

   Change the seed for a different random layout.
5. **Overlays**: a notes strip at the top or bottom.
6. Press **Play** to preview, then **Export reel** to make and download the video (30 frames per second,
   H.264 and AAC). It exports the settings as they were when you clicked.

Your settings are saved in the browser. *Reset to defaults* restores them.

## Development

```bash
npm install
npm run dev
```

Then open http://127.0.0.1:5173/. This serves the page with live reload and starts the helper
(`server.py`) on port 8765 for the imported files. `npm run build` checks types and writes the
page to `dist/`, which is what `build-app.sh` puts in the app.

## Files

| File | What it is |
| --- | --- |
| `index.html`, `src/app/` | The page: files, settings panel, timeline, playback |
| `src/looks/` | The visuals, one folder each: settings, plan (what happens) and renderer (how it is drawn) |
| `src/overlays/` | What can go over any look: the notes strip |
| `src/render/`, `src/export/` | Puts look and overlays together; makes the MP4 |
| `src/core/` | MIDI, clip, frame geometry and settings types, with no drawing |
| `server.py` | Local helper: serves the page, lists and stores imported files, makes thumbnails |
| `build-app.sh` | Builds `Taryl.app` (launcher, icon, bundled page and helper) |
| `icon.svg` | App icon source |

[docs/architecture.md](docs/architecture.md) explains the structure and what comes next.
