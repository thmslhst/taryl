import type { Clip } from '../core/clip.ts';
import { clamp } from '../core/math.ts';
import type { Note } from '../core/midi.ts';
import { fmtTime } from './dom.ts';

const IG_MAX = 180; // Instagram reel max length (s)

interface Hooks {
  duration(): number;
  clip(): Clip;
  setClip(start: number, length?: number): void;
  /** The pointer was released; `t` is set if it was a plain click inside the clip. */
  release(t: number | null): void;
}
type Drag = { mode: 'start' | 'end'; clip: Clip } | { mode: 'move'; grab: number; x0: number; moved: boolean };

/** Waveform and MIDI notes of the whole song, with a clip window to drag. */
export function createTimeline(canvas: HTMLCanvasElement, hooks: Hooks) {
  const ctx = canvas.getContext('2d')!;
  let peaks: Float32Array | null = null, notes: Note[] = [];
  let background: HTMLCanvasElement | null = null; // waveform and notes, redrawn only when they change
  let drag: Drag | null = null;

  function resize() {
    const r = canvas.getBoundingClientRect(), d = devicePixelRatio || 1;
    canvas.width = Math.round(r.width * d); canvas.height = Math.round(r.height * d);
    background = null;
  }
  addEventListener('resize', resize);
  resize();

  function drawBackground(peaks: Float32Array) {
    const c = document.createElement('canvas'); c.width = canvas.width; c.height = canvas.height;
    const g = c.getContext('2d')!, W = c.width, H = c.height, d = devicePixelRatio || 1, dur = hooks.duration();
    const band = 12 * d, mid = (H - band) / 2, amp = mid - 4 * d;
    g.fillStyle = '#1d1d1b'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#a3a3a0';
    for (let x = 0; x < W; x++) {
      const h = Math.max(d, (peaks[Math.floor(x / W * peaks.length)] || 0) * amp);
      g.fillRect(x, mid - h, 1, h * 2);
    }
    // one tick per MIDI note, brighter when louder: shows where the reel will be busy
    g.fillStyle = '#e9e6df';
    for (const n of notes) {
      const x = n.t / dur * W;
      if (x < 0 || x > W) continue;
      g.globalAlpha = 0.15 + 0.6 * n.vel / 127; g.fillRect(x, H - band, Math.max(1, d), band);
    }
    return c;
  }

  function draw(t: number) {
    const dur = hooks.duration();
    if (!peaks || !dur || !canvas.width) return;
    background ??= drawBackground(peaks);
    const W = canvas.width, H = canvas.height, d = devicePixelRatio || 1;
    const { start: a, end: b } = hooks.clip(), xa = a / dur * W, xb = b / dur * W;
    ctx.drawImage(background, 0, 0);
    ctx.fillStyle = 'rgba(10,10,10,.68)';
    ctx.fillRect(0, 0, xa, H); ctx.fillRect(xb, 0, W - xb, H);
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2 * d;
    ctx.strokeRect(xa + d, d, xb - xa - 2 * d, H - 2 * d);
    ctx.fillStyle = '#ffffff';                        // edge grips
    for (const x of [xa, xb]) ctx.fillRect(x - 2 * d, H / 2 - 12 * d, 4 * d, 24 * d);
    ctx.font = `${11 * d}px ui-sans-serif, system-ui, sans-serif`; ctx.textBaseline = 'top';
    const label = `${fmtTime(a)} – ${fmtTime(b)} · ${Math.round(b - a)}s`
      + (b - a > IG_MAX ? ` · Instagram reels max out at ${fmtTime(IG_MAX)}` : '');
    const lw = ctx.measureText(label).width + 10 * d, lx = clamp(xa + 4 * d, 0, W - lw);
    ctx.fillStyle = 'rgba(18,18,18,.85)'; ctx.fillRect(lx, 4 * d, lw, 16 * d);
    ctx.fillStyle = '#e9e6df'; ctx.fillText(label, lx + 5 * d, 6.5 * d);
    ctx.fillStyle = '#fff'; ctx.fillRect(t / dur * W - d / 2, 0, d, H); // playhead
  }

  const timeAt = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    return clamp((e.clientX - r.left) / r.width, 0, 1) * hooks.duration();
  };
  function hit(e: PointerEvent) {
    const r = canvas.getBoundingClientRect(), { start, end } = hooks.clip(), x = e.clientX;
    const px = (s: number) => r.left + s / hooks.duration() * r.width;
    if (Math.abs(x - px(end)) < 8) return 'end';
    if (Math.abs(x - px(start)) < 8) return 'start';
    return x > px(start) && x < px(end) ? 'inside' : 'outside';
  }

  canvas.addEventListener('pointerdown', e => {
    if (!hooks.duration()) return;
    canvas.setPointerCapture(e.pointerId);
    const t = timeAt(e), clip = hooks.clip(), where = hit(e);
    if (where === 'end' || where === 'start') drag = { mode: where, clip };
    else if (where === 'inside') drag = { mode: 'move', grab: t - clip.start, x0: e.clientX, moved: false };
    else { // outside: bring the clip here
      const half = (clip.end - clip.start) / 2;
      hooks.setClip(t - half);
      drag = { mode: 'move', grab: half, x0: e.clientX, moved: true };
    }
  });
  canvas.addEventListener('pointermove', e => {
    if (!hooks.duration()) return;
    if (!drag) {
      const where = hit(e);
      canvas.style.cursor = where === 'inside' ? 'grab' : where === 'outside' ? 'pointer' : 'ew-resize';
      return;
    }
    const t = timeAt(e);
    if (drag.mode === 'move') {
      if (Math.abs(e.clientX - drag.x0) > 3) drag.moved = true;
      if (drag.moved) { canvas.style.cursor = 'grabbing'; hooks.setClip(t - drag.grab); }
    } else if (drag.mode === 'end') {
      hooks.setClip(drag.clip.start, Math.max(1, Math.round(t - drag.clip.start)));
    } else {
      const len = Math.max(1, Math.round(drag.clip.end - t));
      hooks.setClip(drag.clip.end - len, len);
    }
  });
  canvas.addEventListener('pointerup', e => {
    if (!drag) return;
    const clicked = drag.mode === 'move' && !drag.moved;
    drag = null;
    hooks.release(clicked ? timeAt(e) : null);
  });

  return {
    draw,
    get dragging() { return drag !== null; },
    setPeaks(p: Float32Array | null) { peaks = p; background = null; },
    /** `n` in song seconds */
    setNotes(n: Note[]) { notes = n; background = null; },
  };
}

/** Loudness along the whole song, 0 to 1. */
export async function readPeaks(file: ArrayBuffer): Promise<Float32Array> {
  const song = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(file);
  const N = 1800, step = Math.max(1, Math.floor(song.length / N)), peaks = new Float32Array(N);
  let max = 1e-6;
  for (let c = 0; c < song.numberOfChannels; c++) {
    const data = song.getChannelData(c);
    for (let i = 0; i < N; i++) {
      for (let j = i * step, e = Math.min(data.length, j + step); j < e; j += 2) peaks[i] = Math.max(peaks[i], Math.abs(data[j]));
      max = Math.max(max, peaks[i]);
    }
  }
  return peaks.map(v => v / max);
}
