import { pitchesOf, type Note } from '../core/midi.ts';
import { range, select, type Values } from '../core/params.ts';
import type { Stage } from '../core/stage.ts';

export const stripParams = {
  position: select('Notes strip', { options: { top: 'Top', bottom: 'Bottom', off: 'Off' }, default: 'top' }),
  height: range('Strip height', { min: 40, max: 320, step: 4, default: 100, format: v => `${v}px` }),
  background: select('Strip background', { options: { frame: 'Frame color', none: 'Transparent' }, default: 'frame', live: true }),
};
export type StripParams = Values<typeof stripParams>;

/** The part of the stage the strip needs for itself. */
export const stripReserve = (p: StripParams) => p.position === 'off' ? null : { edge: p.position, height: p.height };

export type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const PAST = 1.5, SPAN = 6; // seconds shown left of the playhead, and in all
const MAX_DUR = 4;          // seconds: a longer note can disappear before its end

/** Small scrolling piano roll: one lane per pitch, notes glide in from the right. `notes` are sorted. */
export function createNotesStrip(notes: Note[], stage: Stage) {
  const lanes = new Map(pitchesOf(notes).map((pitch, i) => [pitch, i]));

  return (ctx: Ctx2D, t: number, params: StripParams) => {
    const v = stage.reserved;
    if (!v || !notes.length) return;
    if (params.background === 'frame') { ctx.fillStyle = stage.background; ctx.fillRect(v.x, v.y, v.w, v.h); }
    const pad = Math.min(18, v.h * 0.18), x0 = v.x + pad, y0 = v.y + pad, w = v.w - 2 * pad, h = v.h - 2 * pad;
    const px = x0 + w * PAST / SPAN, sec = w / SPAN, laneH = h / lanes.size;
    ctx.save();
    ctx.beginPath(); ctx.rect(x0, v.y, w, v.h); ctx.clip();
    ctx.fillStyle = '#fff';
    if (lanes.size <= 12) {
      ctx.globalAlpha = 0.12;
      for (const i of lanes.values()) ctx.fillRect(x0, y0 + h - (i + .5) * laneH - 0.5, w, 1);
    }
    // binary-search the first note that can still be visible
    let lo = 0, hi = notes.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (notes[m].t < t - PAST - MAX_DUR) lo = m + 1; else hi = m; }
    for (let i = lo; i < notes.length && notes[i].t <= t + SPAN - PAST; i++) {
      const n = notes[i], dur = Math.max(n.dur, 0.06), xa = px + (n.t - t) * sec, xb = xa + dur * sec;
      if (xb < x0) continue;
      const cy = y0 + h - (lanes.get(n.pitch)! + .5) * laneH, vel = n.vel / 127, glow = Math.max(dur, 0.15);
      let th = Math.max(3, laneH * 0.16), a = 0.3 + 0.5 * vel;
      if (n.t <= t && t < n.t + glow) {
        const e = 1 - (t - n.t) / glow;
        th = Math.max(5 + 5 * vel, laneH * (0.3 + 0.45 * vel)) * (0.6 + 0.4 * e); a = 1;
      } else if (n.t + dur < t) a *= 0.35;
      ctx.globalAlpha = a;
      ctx.fillRect(xa, cy - th / 2, Math.max(2, xb - xa), th);
    }
    ctx.globalAlpha = 0.8; ctx.fillRect(px - 0.5, y0, 1, h);
    ctx.restore();
  };
}
