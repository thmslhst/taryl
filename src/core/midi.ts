/** A MIDI note. `t` and `dur` are in seconds; `pitch` and `vel` are 0–127. */
export interface Note { t: number; dur: number; pitch: number; vel: number }

/** Reads the notes of a MIDI file, all tracks together, sorted by start time. */
export function parseMidi(buf: ArrayBuffer): Note[] {
  const d = new DataView(buf), u8 = new Uint8Array(buf);
  const tag = (o: number) => String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);
  if (tag(0) !== 'MThd') throw new Error('Not a MIDI file');
  const div = d.getUint16(12);
  if (div & 0x8000) throw new Error('SMPTE-timed MIDI is not supported');

  const tempos: { tick: number; us: number; sec: number }[] = [];
  const raw: { t0: number; t1: number; pitch: number; vel: number }[] = [];
  let p = 8 + d.getUint32(4);
  while (p + 8 <= u8.length) {
    const len = d.getUint32(p + 4), isTrack = tag(p) === 'MTrk';
    let i = p + 8;
    const end = Math.min(i + len, u8.length);
    p = i + len;
    if (!isTrack) continue;

    let tick = 0, running = 0;
    const open = new Map<number, { tick: number; vel: number }[]>();
    const varLen = () => { let v = 0, b; do { b = u8[i++]; v = (v << 7) | (b & 127); } while (b & 128); return v; };
    while (i < end) {
      tick += varLen();
      let s = u8[i];
      if (s === 0xFF) { // meta event: only tempo changes matter
        const type = u8[i + 1]; i += 2;
        const l = varLen();
        if (type === 0x51) tempos.push({ tick, us: (u8[i] << 16) | (u8[i + 1] << 8) | u8[i + 2], sec: 0 });
        i += l;
        continue;
      }
      if (s === 0xF0 || s === 0xF7) { i++; i += varLen(); continue; }
      if (s & 0x80) { running = s; i++; } else s = running;
      const type = s & 0xF0, ch = s & 15;
      if (type === 0xC0 || type === 0xD0) { i += 1; continue; }
      const a = u8[i], b = u8[i + 1]; i += 2;
      const key = ch * 128 + a;
      if (type === 0x90 && b > 0) {
        if (!open.has(key)) open.set(key, []);
        open.get(key)!.push({ tick, vel: b });
      } else if (type === 0x80 || type === 0x90) {
        const on = open.get(key)?.shift();
        if (on) raw.push({ t0: on.tick, t1: tick, pitch: a, vel: on.vel });
      }
    }
  }

  tempos.sort((a, b) => a.tick - b.tick);
  if (!tempos.length || tempos[0].tick > 0) tempos.unshift({ tick: 0, us: 500000, sec: 0 }); // default 120 bpm
  let sec = 0;
  tempos.forEach((T, k) => {
    if (k) sec += (T.tick - tempos[k - 1].tick) * tempos[k - 1].us / 1e6 / div;
    T.sec = sec;
  });
  const toSec = (tick: number) => {
    let k = tempos.length - 1;
    while (k > 0 && tempos[k].tick > tick) k--;
    const T = tempos[k];
    return T.sec + (tick - T.tick) * T.us / 1e6 / div;
  };
  return raw
    .map(n => ({ t: toSec(n.t0), dur: toSec(n.t1) - toSec(n.t0), pitch: n.pitch, vel: n.vel }))
    .sort((a, b) => a.t - b.t);
}

/** Every pitch used, low to high. */
export const pitchesOf = (notes: Note[]) => [...new Set(notes.map(n => n.pitch))].sort((a, b) => a - b);
