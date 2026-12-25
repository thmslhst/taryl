# Taryl

Taryl turns a photo, an audio track and a MIDI file into a vertical video reel (1080 × 1920).
It is made for close-ups of natural things: Taryl finds a shape that stands out in the photo, such as a
stone or a patch of moss, and outlines it. Each MIDI note then sends out a warped copy of that shape.
The result is exported frame by frame as an MP4.

![Taryl: settings on the left, the reel preview with copies of a dandelion growing out of the photo, and the audio waveform with the clip window below](docs/screenshot.jpg)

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
3. **Clip**: drag the window on the waveform to choose which part of the song the reel plays, and its edges
   to change the length.
4. **Look**: how the music changes the picture.
   - **Shape**: Taryl starts with the clearest shape it found (a stone, a patch of moss, a hole). Click another
     in the preview to use it, or go through them with *Shape*; click again where several overlap. With more
     *Shapes used*, low notes copy the largest.
   - **Copies**: they grow along a vine steered by the melody, go around the shape, or fill a spiral, a grid or
     a random scatter. They stretch on their way and keep warping: flow, twist, melt or bloom.
   - **Original image**: show the whole photo behind the copies, only the shape, or none of it. What is masked
     takes the background color from *Frame*.
   - **Lines**: outline and warp mesh can each be faded out.
   - Change the seed for a different random layout.

   This needs WebGPU, which Chrome has.
5. Press **Play** to preview, then **Export reel** to make and download the video (30 frames per second,
   H.264 and AAC). It exports the settings as they were when you clicked.

Taryl reopens with your latest settings and files. *Reset to defaults* puts the settings back to how they were at first.

### Save files

To keep several versions, or go back to one later, save to a file: **Save** (⌘S), **Save as…** (⇧⌘S) and
**Open…** (⌘O), or drop a save file on the page. You choose where the file goes. *edited* next to its name means
there are changes that aren't in it yet.

A `.taryl` file is a small text file with all the settings and the *names* of the image, audio and MIDI. The
files themselves stay in `imported/`, so keep them there. If one is missing, Taryl says which, and opens the rest.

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
| `index.html`, `src/app/` | The page: files, settings panel, timeline, playback, save files |
| `src/looks/` | The visuals, one folder each: settings, plan (what happens) and renderer (how it is drawn). For now there is one, *Specimen* |
| `src/render/`, `src/export/` | Draws the reel with a look; makes the MP4 |
| `src/core/` | MIDI, clip, frame geometry and settings types, with no drawing |
| `server.py` | Local helper: serves the page, lists and stores imported files, makes thumbnails |
| `build-app.sh` | Builds `Taryl.app` (launcher, icon, bundled page and helper) |
| `icon.svg` | App icon source |

[docs/architecture.md](docs/architecture.md) explains the structure and what comes next.
