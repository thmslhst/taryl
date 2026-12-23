import { clipOf, timingParams } from '../core/clip.ts';
import { clamp } from '../core/math.ts';
import { parseMidi, type Note } from '../core/midi.ts';
import type { ParamSpec } from '../core/params.ts';
import { frameParams, REEL } from '../core/stage.ts';
import { exportMp4 } from '../export/mp4.ts';
import { looks } from '../looks/index.ts';
import type { AnyLook } from '../looks/look.ts';
import { Reel, type ReelSettings } from '../render/reel.ts';
import { $, el, fmtTime } from './dom.ts';
import { createLibrary, KINDS, type Kind, type SourceNames } from './library.ts';
import { buildControls, type Controls } from './panel.ts';
import { createPlayer } from './player.ts';
import { createSaveFile, type Save } from './savefile.ts';
import { loadSettings, lookOf, resetSettings, saveSettings } from './settings.ts';
import { describeReel, showStatus } from './status.ts';
import { createTimeline, readPeaks } from './timeline.ts';

const IG_MAX = 180; // Instagram reel max length (s)

const settings = loadSettings();
const player = createPlayer();
const view = $<HTMLCanvasElement>('view'), reel = new Reel(view);
const playButton = $<HTMLButtonElement>('play'), exportButton = $<HTMLButtonElement>('export'), seekBar = $<HTMLInputElement>('seek');

let photo: ImageBitmap | null = null;
let midi: Note[] = [];
let t = 0; // playhead, in song seconds
let playing = false, seeking = false, reviving = false;
let song: Blob | null = null;
const sources: SourceNames = {};
let exporting: AbortController | null = null;

const clip = () => clipOf(settings.timing, player.duration);
/** The notes in song seconds, MIDI offset applied. */
const songNotes = () => midi.map(n => ({ ...n, t: n.t + settings.timing.midiOffset }));
const reelSettings = (): ReelSettings => ({ frame: settings.frame, look: settings.looks[settings.look] });

// ---------- look and photo ----------
// Preparing a look for a photo takes a moment. Until it's ready the page keeps showing, and
// setting up, the previous one: `wanted` is what was asked for last.
let wanted: { look: AnyLook; photo: ImageBitmap | null } = { look: lookOf(settings), photo: null };
let problem = ''; // why the last one asked for couldn't be prepared

async function show(change: Partial<typeof wanted>): Promise<void> {
  const mine = wanted = { ...wanted, ...change };
  try {
    if (mine.photo && !await reel.load(mine.look, mine.photo)) return; // something else was asked for since
  } catch (e) {
    if (wanted !== mine) return;
    const previous = lookOf(settings);
    wanted = { ...mine, look: previous };
    lookPicker.value = previous.id;
    if (mine.look !== previous || previous === looks[0]) { problem = e instanceof Error ? e.message : String(e); throw e; }
    // the saved look doesn't work here: use the default one instead
    await show({ look: looks[0] });
    showStatus(`${previous.name}: ${e instanceof Error ? e.message : e}`, { warn: true, hold: 8 });
    return;
  }
  photo = mine.photo; problem = '';
  if (settings.look !== mine.look.id) { settings.look = mine.look.id; showLookControls(); }
  refresh();
}

// ---------- drawing ----------
function keepSettings() {
  saveSettings(settings);
  saveFile.changed();
}
/** Brings everything up to date after a change of file or setting. */
function refresh() {
  keepSettings();
  showClipInfo();
  const notes = songNotes();
  timeline.setNotes(notes);
  if (!photo || !midi.length || !player.duration) return;
  if (!playing) t = clamp(t, clip().start, clip().end);
  reel.update(notes, clip(), reelSettings());
  showFrameInfo();
}
let refreshQueued = false;
function refreshSoon() {
  if (refreshQueued) return;
  refreshQueued = true;
  requestAnimationFrame(() => { refreshQueued = false; refresh(); });
}
function onSetting(spec: ParamSpec) {
  if (!spec.live) return refresh();
  keepSettings();
  reel.restart(reelSettings());
}

function tick() {
  if (playing) {
    t = player.time;
    const { start, end } = clip();
    if (!timeline.dragging && (t >= end - 0.01 || t < start - 0.05)) player.time = t = start; // loops, like on Instagram
  }
  if (reel.lost) { // e.g. after a graphics driver crash: prepare the same look again
    if (!reviving) show({}).catch(e => showStatus(e.message, { warn: true, hold: 8 })).finally(() => { reviving = false; });
    reviving = true;
  } else if (reel.stage) {
    reel.draw(t);
    showTime();
    timeline.draw(t);
    if (!exporting) describeReel(reel.describe(t));
  }
  requestAnimationFrame(tick);
}

function showTime() {
  const { start, end } = clip();
  $('time').textContent = `${fmtTime(t - start)} / ${fmtTime(end - start)}`;
  if (!seeking) { seekBar.max = String(end - start); seekBar.value = String(t - start); }
}
function showFrameInfo() {
  const { photo: P } = reel.stage!, { width, height } = photo!;
  $('frameInfo').textContent = `Photo ${P.w}×${P.h}px` + (P.w < width ? ` (scaled from ${width}×${height})` : '')
    + ` · border ${P.x}px sides, ${P.y}px top/bottom.`;
}
function showClipInfo() {
  const { start, end } = clip(), len = end - start;
  $('clipInfo').replaceChildren(len > IG_MAX
    ? el('span', { className: 'warn', textContent: `Clip is ${fmtTime(len)} — Instagram reels max out at ${fmtTime(IG_MAX)}.` })
    : `Reel plays ${fmtTime(start)} → ${fmtTime(end)} of the song. Drag the window under the preview to move it.`);
}

// ---------- settings panel ----------
let timingControls: Controls;
function showControls() {
  buildControls($('frameParams'), 'frame', frameParams, settings.frame, onSetting);
  timingControls = buildControls($('timingParams'), 'timing', timingParams, settings.timing, onSetting);
  showLookControls();
}
const lookPicker = $<HTMLSelectElement>('look');
lookPicker.append(...looks.map(l => el('option', { value: l.id, textContent: l.name })));
lookPicker.hidden = looks.length < 2; // nothing to pick
lookPicker.onchange = () => show({ look: looks.find(l => l.id === lookPicker.value)! })
  .catch(e => showStatus(e.message, { warn: true, hold: 8 }));
function showLookControls() {
  const look = lookOf(settings);
  lookPicker.value = look.id;
  buildControls($('lookParams'), look.id, look.params, settings.looks[look.id], onSetting);
  view.style.cursor = look.pick ? 'crosshair' : '';
}
view.onclick = e => {
  const box = view.getBoundingClientRect();
  const change = reel.pick({ x: (e.clientX - box.x) / box.width * REEL.width, y: (e.clientY - box.y) / box.height * REEL.height });
  if (!change) return;
  Object.assign(settings.looks[settings.look], change);
  showLookControls();
  refresh();
};
showControls();
$('resetSettings').onclick = () => { resetSettings(); location.reload(); };

// ---------- timeline ----------
/** Moves the clip window, keeping the playhead at the same spot inside it. */
function setClip(start: number, length?: number) {
  const now = clip(), dur = player.duration;
  length = clamp(length ?? now.end - now.start, 1, dur);
  start = clamp(start, 0, dur - length);
  settings.timing.length = +length.toFixed(2); settings.timing.start = +start.toFixed(2);
  t = start + clamp(t - now.start, 0, length);
  timingControls.sync();
  refreshSoon();
}
const timeline = createTimeline($<HTMLCanvasElement>('wave'), {
  duration: () => player.duration,
  clip,
  setClip,
  release(clicked) { t = clamp(clicked ?? t, clip().start, clip().end); player.time = t; },
});

// ---------- transport ----------
async function play() {
  const { start, end } = clip();
  await player.seek(t < start || t >= end - 0.05 ? start : t);
  await player.play();
  playing = true; playButton.textContent = 'Pause';
}
function pause() {
  player.pause();
  playing = false; t = player.time; playButton.textContent = 'Play';
}
playButton.onclick = () => playing ? pause() : play();
seekBar.addEventListener('input', () => { seeking = true; player.time = t = clip().start + +seekBar.value; });
seekBar.addEventListener('change', () => { seeking = false; });

// ---------- export ----------
async function startExport() {
  if (!photo || !song || !midi.length) return showMissing();
  if (playing) pause();
  exporting = new AbortController();
  exportButton.textContent = 'Cancel';
  const progress = (done: number) => showStatus(`Exporting… ${Math.floor(done * 100)}%`);
  progress(0);
  try {
    const video = await exportMp4(
      { look: lookOf(settings), photo, notes: songNotes(), clip: clip(), settings: reelSettings(), song }, progress, exporting.signal);
    const name = `reel-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.mp4`;
    const href = URL.createObjectURL(video);
    el('a', { href, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(href), 60_000); // by then the browser has saved it
    showStatus(`Saved ${name}`, { hold: 8 });
  } catch (e) {
    if (exporting.signal.aborted) showStatus('Export canceled', { hold: 3 });
    else showStatus(`Export failed: ${e instanceof Error ? e.message : e}`, { warn: true, hold: 15 });
  }
  exporting = null;
  exportButton.textContent = 'Export reel';
}
exportButton.onclick = () => exporting ? exporting.abort() : startExport();

// ---------- files ----------
const openers: Record<Kind, (blob: Blob, name: string) => Promise<void>> = {
  async img(blob, name) {
    await show({ photo: await createImageBitmap(blob) });
    $('nameImg').textContent = name;
  },
  async audio(blob, name) {
    if (playing) pause();
    $('nameAudio').textContent = name;
    await player.load(blob);
    song = blob;
    timeline.setPeaks(null);
    playButton.disabled = false; exportButton.disabled = false;
    setClip(settings.timing.start); // keeps the saved clip, inside this song
    t = clip().start;
    refresh();
    blob.arrayBuffer().then(readPeaks).then(timeline.setPeaks)
      .catch(e => showStatus('Waveform: ' + e.message, { warn: true }));
  },
  async midi(blob, name) {
    midi = parseMidi(await blob.arrayBuffer());
    $('nameMidi').textContent = name;
    refresh();
  },
};
const library = createLibrary(async (kind, blob, name) => {
  await openers[kind](blob, name);
  sources[kind] = name;
  saveFile.changed();
}, file => saveFile.openDropped(file));

// ---------- save file ----------
/** Switches to the settings and files of a save. A file that can't be used leaves the current one in place. */
async function applySave(save: Save): Promise<string[]> {
  if (playing) pause();
  // replaced, not modified: the reel keeps drawing with the old ones until the new photo is ready
  Object.assign(settings, save.settings);
  showControls();
  if (wanted.look !== lookOf(settings)) await show({ look: lookOf(settings) });
  const problems: string[] = [];
  for (const [kind] of KINDS) {
    const name = save.files[kind];
    if (name) await library.openImported(kind, name).catch(e => problems.push(e instanceof Error ? e.message : String(e)));
  }
  refresh();
  return problems;
}
const saveFile = createSaveFile({ contents: () => ({ files: sources, settings }), apply: applySave });

// ---------- start ----------
function showMissing() {
  if (problem) return showStatus(problem, { warn: true });
  const missing = [!photo && 'an image', !song && 'an audio file', !midi.length && 'a MIDI file'].filter(Boolean);
  if (missing.length) showStatus(`Pick ${missing.join(', ')} with Change, or drop files on the page.`, { warn: true });
}
showClipInfo();
requestAnimationFrame(tick);
await library.reopenLast();
await saveFile.start();
showMissing();
