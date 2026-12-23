import { clipOf, timingParams } from '../core/clip.ts';
import { clamp } from '../core/math.ts';
import { parseMidi, type Note } from '../core/midi.ts';
import type { ParamSpec } from '../core/params.ts';
import { frameParams } from '../core/stage.ts';
import { record, type Recording } from '../export/record.ts';
import { stripParams } from '../overlays/notes-strip.ts';
import { Reel, type ReelSettings } from '../render/reel.ts';
import { $, el, fmtTime } from './dom.ts';
import { createLibrary, type Kind } from './library.ts';
import { buildControls } from './panel.ts';
import { createPlayer } from './player.ts';
import { loadSettings, lookOf, resetSettings, saveSettings } from './settings.ts';
import { describeReel, showStatus } from './status.ts';
import { createTimeline, readPeaks } from './timeline.ts';

const IG_MAX = 180; // Instagram reel max length (s)

const settings = loadSettings();
const player = createPlayer();
const reel = new Reel($<HTMLCanvasElement>('view'));
const playButton = $<HTMLButtonElement>('play'), exportButton = $<HTMLButtonElement>('export'), seekBar = $<HTMLInputElement>('seek');

let photo: ImageBitmap | null = null;
let midi: Note[] = [];
let t = 0; // playhead, in song seconds
let playing = false, seeking = false;
let recording: Recording | null = null;

const clip = () => clipOf(settings.timing, player.duration);
const reelSettings = (): ReelSettings => ({ frame: settings.frame, strip: settings.strip, look: settings.looks[settings.look] });

// ---------- drawing ----------
/** Brings everything up to date after a change of file or setting. */
function refresh() {
  saveSettings(settings);
  showClipInfo();
  const notes = midi.map(n => ({ ...n, t: n.t + settings.timing.midiOffset }));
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
  saveSettings(settings);
  reel.restart(reelSettings());
}

function tick() {
  if (playing) {
    t = player.time;
    const { start, end } = clip();
    if (recording) { if (t >= end - 0.01) stopExport(); }
    else if (!timeline.dragging && (t >= end - 0.01 || t < start - 0.05)) player.time = t = start; // loops, like on Instagram
  }
  if (reel.stage) {
    reel.draw(t);
    showTime();
    timeline.draw(t);
    if (!recording) describeReel(reel.describe(t));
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
const look = lookOf(settings);
$('lookName').textContent = look.name;
buildControls($('frameParams'), 'frame', frameParams, settings.frame, onSetting);
const timingControls = buildControls($('timingParams'), 'timing', timingParams, settings.timing, onSetting);
buildControls($('lookParams'), look.id, look.params, settings.looks[look.id], onSetting);
buildControls($('stripParams'), 'strip', stripParams, settings.strip, onSetting);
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
  locked: () => recording !== null,
  setClip,
  release(clicked) { t = clamp(clicked ?? t, clip().start, clip().end); player.time = t; },
});

// ---------- transport ----------
async function play() {
  await player.unlock();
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
  if (playing) pause();
  const sound = await player.unlock();
  const { start, end } = clip();
  await player.seek(start);
  t = start;
  reel.restart(reelSettings()); reel.draw(t);
  recording = record(reel.canvas, sound);
  recording.done.then(({ blob, ext }) => {
    const name = `reel-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.${ext}`;
    el('a', { href: URL.createObjectURL(blob), download: name }).click();
    showStatus(`Saved ${name}` + (ext === 'webm' ? ' — convert to mp4 with ffmpeg before posting.' : ''), { hold: 8 });
    exportButton.textContent = 'Export reel'; playButton.disabled = false;
  });
  await player.play();
  playing = true;
  exportButton.textContent = 'Stop'; playButton.disabled = true;
  showStatus(`Recording ${fmtTime(end - start)} in real time (${recording.type}). Keep this tab visible.`, { warn: true });
}
function stopExport() {
  player.pause();
  playing = false; playButton.textContent = 'Play';
  recording?.stop();
  recording = null;
}
exportButton.onclick = () => recording ? stopExport() : startExport();

// ---------- files ----------
const openers: Record<Kind, (blob: Blob, name: string) => Promise<void>> = {
  async img(blob, name) {
    const loaded = await createImageBitmap(blob);
    if (!await reel.load(lookOf(settings), loaded)) return;
    photo = loaded;
    $('nameImg').textContent = name;
    refresh();
  },
  async audio(blob, name) {
    if (playing) pause();
    $('nameAudio').textContent = name;
    await player.load(blob);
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
const library = createLibrary((kind, blob, name) => openers[kind](blob, name));

// ---------- start ----------
showClipInfo();
requestAnimationFrame(tick);
await library.reopenLast();
const missing = [!photo && 'an image', !player.duration && 'an audio file', !midi.length && 'a MIDI file'].filter(Boolean);
if (missing.length) showStatus(`Pick ${missing.join(', ')} with Change, or drop files on the page.`, { warn: true });
