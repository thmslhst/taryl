// ---------- constants ----------
const W = 1080, H = 1920;
// Files live in the imported folder, which Taryl's helper (server.py, started by Taryl.app) lists,
// serves and saves into. The names of the last image / audio / MIDI you used are kept in this
// browser and reopened from imported next time.
const LIB = location.protocol.startsWith('http');   // false when the page is opened as a plain file
const FILES_STORE = 'taryl:files:v2';
const lastFiles = () => { try { return JSON.parse(localStorage.getItem(FILES_STORE) || '{}'); } catch { return {}; } };
const rememberFile = (kind, name) => { const o = lastFiles(); o[kind] = name; try { localStorage.setItem(FILES_STORE, JSON.stringify(o)); } catch {} };
const FLASH_LEN = 0.35; // seconds
const GIZMO_LEN = 0.6;  // seconds a source line stays visible
const IG_MAX = 180;     // Instagram reel max length (s)

const $ = id => document.getElementById(id);
const view = $('view'), ctx = view.getContext('2d');
const audio = $('audio');

const state = {
  img: null, notes: [], pitches: [],
  base: null, frame: null, placements: [], totalCells: 0,
  acc: null, accCtx: null, accIdx: 0, accTime: -1,
  t: 0, playing: false, recorder: null, actx: null, dest: null,
};

// ---------- helpers ----------
const fmt = s => { s = Math.max(0, s || 0); const m = Math.floor(s / 60); return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const noteName = p => ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'][p % 12] + (Math.floor(p / 12) - 1);
function mulberry32(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const status = (msg, cls = '') => { const el = $('status'); el.textContent = msg; el.className = 'status ' + cls; };

// ---------- MIDI ----------
function parseMidi(buf) {
  const d = new DataView(buf), u8 = new Uint8Array(buf);
  const tag = o => String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);
  if (tag(0) !== 'MThd') throw new Error('Not a MIDI file');
  const div = d.getUint16(12);
  if (div & 0x8000) throw new Error('SMPTE-timed MIDI is not supported');
  const tempos = [], raw = [];
  let p = 8 + d.getUint32(4);
  while (p + 8 <= u8.length) {
    const len = d.getUint32(p + 4), isTrack = tag(p) === 'MTrk';
    let i = p + 8; const end = Math.min(i + len, u8.length); p = i + len;
    if (!isTrack) continue;
    let tick = 0, rs = 0; const open = new Map();
    const vlq = () => { let v = 0, b; do { b = u8[i++]; v = (v << 7) | (b & 127); } while (b & 128); return v; };
    while (i < end) {
      tick += vlq();
      let s = u8[i];
      if (s === 0xFF) { const type = u8[i + 1]; i += 2; const l = vlq();
        if (type === 0x51) tempos.push({ tick, us: (u8[i] << 16) | (u8[i + 1] << 8) | u8[i + 2] });
        i += l; continue; }
      if (s === 0xF0 || s === 0xF7) { i++; i += vlq(); continue; }
      if (s & 0x80) { rs = s; i++; } else s = rs;
      const type = s & 0xF0, ch = s & 15;
      if (type === 0xC0 || type === 0xD0) { i += 1; continue; }
      const a = u8[i], b = u8[i + 1]; i += 2;
      const key = ch * 128 + a;
      if (type === 0x90 && b > 0) { if (!open.has(key)) open.set(key, []); open.get(key).push({ tick, vel: b }); }
      else if (type === 0x80 || (type === 0x90 && b === 0)) {
        const q = open.get(key); if (q && q.length) { const o = q.shift(); raw.push({ t0: o.tick, t1: tick, pitch: a, vel: o.vel }); }
      }
    }
  }
  tempos.sort((a, b) => a.tick - b.tick);
  if (!tempos.length || tempos[0].tick > 0) tempos.unshift({ tick: 0, us: 500000 }); // default 120 bpm
  let sec = 0;
  tempos.forEach((T, k) => { if (k) sec += (T.tick - tempos[k - 1].tick) * tempos[k - 1].us / 1e6 / div; T.sec = sec; });
  const toSec = tk => { let k = tempos.length - 1; while (k > 0 && tempos[k].tick > tk) k--; const T = tempos[k]; return T.sec + (tk - T.tick) * T.us / 1e6 / div; };
  return raw.map(n => ({ t: toSec(n.t0), dur: toSec(n.t1) - toSec(n.t0), pitch: n.pitch, vel: n.vel })).sort((a, b) => a.t - b.t);
}

// ---------- frame: photo at its own size (scaled down only if too big), grey fills the rest ----------
function buildFrame() {
  const img = state.img, grey = $('grey').value;
  const base = document.createElement('canvas'); base.width = W; base.height = H;
  const b = base.getContext('2d');
  // margin = minimum border on every side; the photo is never enlarged past its own size
  const m = Math.round(W * (+$('margin').value) / 100);
  const s = Math.min(1, (W - 2 * m) / img.width, (H - 2 * m) / img.height);
  const pw = Math.round(img.width * s), ph = Math.round(img.height * s);
  const P = { x: Math.round((W - pw) / 2), y: Math.round((H - ph) / 2), w: pw, h: ph };
  b.fillStyle = grey; b.fillRect(0, 0, W, H);
  b.imageSmoothingQuality = 'high';
  b.drawImage(img, P.x, P.y, pw, ph);

  const strips = [];
  if (P.x > 0) strips.push({ x: 0, y: 0, w: P.x, h: H, axis: 'v' });
  if (W - P.x - P.w > 0) strips.push({ x: P.x + P.w, y: 0, w: W - P.x - P.w, h: H, axis: 'v' });
  if (P.y > 0) strips.push({ x: P.x, y: 0, w: P.w, h: P.y, axis: 'h' });
  if (H - P.y - P.h > 0) strips.push({ x: P.x, y: P.y + P.h, w: P.w, h: H - P.y - P.h, axis: 'h' });

  state.base = base;
  state.frame = { photo: P, grey, strips: strips.filter(r => r.w >= 6 && r.h >= 6) };
  $('frameInfo').textContent = `Photo ${pw}×${ph}px` + (s < 1 ? ` (scaled from ${img.width}×${img.height})` : '')
    + ` · border ${P.x}px sides, ${P.y}px top/bottom.`;
}

// ---------- layout: one tile per MIDI note ----------
function clipRange() {
  const dur = audio.duration || 0;
  const len = clamp(+$('clipLen').value || 45, 1, Math.max(1, dur));
  const a = clamp(+$('clipIn').value || 0, 0, Math.max(0, dur - len));
  return [a, Math.min(dur, a + len)];
}
// move the clip window, keeping the playhead at the same spot inside it
function setClip(start, len) {
  const dur = audio.duration || 0, [a0, b0] = clipRange(), rel = state.t - a0;
  len = clamp(len ?? (b0 - a0), 1, dur);
  start = clamp(start, 0, dur - len);
  $('clipLen').value = +len.toFixed(2); $('clipIn').value = +start.toFixed(2);
  state.t = start + clamp(rel, 0, len);
  refreshSoon();
}
// tiles are 1 cell thick; lower notes make longer tiles (8 cells for the lowest pitch, 2 for the highest)
function shapeOf(p) {
  const ps = state.pitches, lo = ps[0], hi = ps[ps.length - 1];
  const f = hi > lo ? (p - lo) / (hi - lo) : 0.5;
  return [1, Math.round(8 - 6 * f)];
}

// the notes strip sits on the top or bottom edge of the video; tiles keep the rest of that border
function vizLayout() {
  const pos = $('vizPos').value, { photo: P, strips } = state.frame;
  if (pos === 'off') return { viz: null, strips };
  const top = pos === 'top', h = +$('vizH').value;
  const viz = { x: P.x, y: top ? 0 : H - h, w: P.w, h };
  const rest = [];
  for (const s of strips) {
    if (s.axis !== 'h' || (top ? s.y !== 0 : s.y === 0)) { rest.push(s); continue; }
    const left = s.h - h;
    if (left >= 6) rest.push(top ? { ...s, y: s.y + h, h: left } : { ...s, h: left });
  }
  return { viz, strips: rest };
}

function layout() {
  if (!state.frame || !state.notes.length) return;
  const { viz, strips } = vizLayout();
  state.viz = viz;
  const [cin, cout] = clipRange(), off = +$('offset').value || 0;
  const notes = state.notes.map(n => ({ ...n, t: n.t + off })).filter(n => n.t >= cin && n.t <= cout);
  if (!notes.length || !strips.length) { state.placements = []; state.prefill = []; return; }

  // cell size so that total tile area ≈ border area × fill target.
  // Shapes that don't fit get shrunk, so re-run a few times to correct the estimate.
  const target = +$('fill').value / 100;
  const area = strips.reduce((s, r) => s + r.w * r.h, 0);
  const weight = notes.reduce((s, n) => { const [a, b] = shapeOf(n.pitch); return s + a * b; }, 0);
  let k = 1, res;
  for (let it = 0; it < 5; it++) {
    res = place(notes, Math.sqrt(area * target * k / weight), area, strips);
    const cov = res.used / res.total;
    if (target > 1 || cov >= Math.min(target, 1) * 0.97) break;
    k *= Math.min(target, 1) / Math.max(cov, 0.05);
  }
  state.placements = res.placements; state.prefill = res.prefill; state.totalCells = res.total;
}

function place(notes, u, area, strips) {
  const P = state.frame.photo;
  const rng = mulberry32(+$('seed').value || 0);
  const grids = strips.map(s => {
    const cols = Math.max(1, Math.round(s.w / u)), rows = Math.max(1, Math.round(s.h / u));
    return { ...s, cols, rows, cw: s.w / cols, ch: s.h / rows };
  });
  const total = grids.reduce((s, g) => s + g.cols * g.rows, 0);
  const along = $('orient').value === 'along';
  // thickness × length → cols × rows for this strip
  const dims = (g, thick, long) => ((g.axis === 'v') === along ? [thick, long] : [long, thick]);
  const shuffled = n => { const a = [...Array(n).keys()]; for (let i = n - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

  const cellsBy = keyFn => {
    const cells = [];
    grids.forEach((g, gi) => { for (let r = 0; r < g.rows; r++) for (let c = 0; c < g.cols; c++) cells.push({ gi, c, r, key: keyFn(g, r) }); });
    return cells.sort((a, b) => a.key - b.key);
  };

  // packs shapes into free cells in the given cell order; returns null once the border is full
  function filler(cells) {
    const occ = grids.map(g => new Uint8Array(g.cols * g.rows));
    let ptr = 0, used = 0;
    const free = (gi, c, r) => !occ[gi][r * grids[gi].cols + c];
    const fits = (gi, c0, r0, w, h) => {
      const g = grids[gi];
      if (c0 < 0 || r0 < 0 || c0 + w > g.cols || r0 + h > g.rows) return false;
      for (let r = r0; r < r0 + h; r++) for (let c = c0; c < c0 + w; c++) if (!free(gi, c, r)) return false;
      return true;
    };
    return {
      used: () => used,
      next(thick, long) {
        while (ptr < cells.length && !free(cells[ptr].gi, cells[ptr].c, cells[ptr].r)) ptr++;
        if (ptr >= cells.length) return null;
        const k = cells[ptr], g = grids[k.gi];
        let [w, h] = dims(g, thick, long); w = Math.min(w, g.cols); h = Math.min(h, g.rows);
        for (;;) { // try the full shape at every offset around the anchor, then shorter versions of it
          for (const dy of shuffled(h)) for (const dx of shuffled(w)) {
            const c0 = k.c - dx, r0 = k.r - dy;
            if (fits(k.gi, c0, r0, w, h)) {
              for (let r = r0; r < r0 + h; r++) for (let c = c0; c < c0 + w; c++) occ[k.gi][r * g.cols + c] = 1;
              used += w * h;
              return { g, c0, r0, w, h };
            }
          }
          if (w >= h && w > 1) w = Math.ceil(w / 2); else if (h > 1) h = Math.ceil(h / 2); else w = Math.ceil(w / 2);
        }
      },
    };
  }

  const gap = +$('gap').value, zoom = +$('zoom').value, src = $('source').value;
  const tile = ({ g, c0, r0, w, h }, n, t, fill) => {
    const x = g.x + c0 * g.cw + gap / 2, y = g.y + r0 * g.ch + gap / 2;
    const tw = Math.max(1, w * g.cw - gap), th = Math.max(1, h * g.ch - gap);
    // where in the photo the tile samples its pixels from
    const sW = Math.min(P.w, tw * zoom), sH = Math.min(P.h, th * zoom);
    let sx, sy;
    if (src === 'echo' && g.axis === 'v') { sx = P.x + rng() * (P.w - sW); sy = clamp(y + th / 2 - sH / 2, P.y, P.y + P.h - sH); }
    else if (src === 'echo') { sy = P.y + rng() * (P.h - sH); sx = clamp(x + tw / 2 - sW / 2, P.x, P.x + P.w - sW); }
    else { sx = P.x + rng() * (P.w - sW); sy = P.y + rng() * (P.h - sH); }
    return { t, vel: n.vel, pitch: n.pitch, x, y, w: tw, h: th, sx, sy, sw: sW, sh: sH, fill };
  };

  // prefill: a static mosaic already in place at the first frame, shapes in the same mix as the notes
  const prefill = [], preTarget = total * (+$('prefill').value / 100);
  if (preTarget > 0) {
    const f = filler(cellsBy(() => rng()));
    while (f.used() < preTarget) {
      const n = notes[Math.floor(rng() * notes.length)], [th, lo] = shapeOf(n.pitch);
      const s = f.next(th, lo); if (!s) break;
      prefill.push(tile(s, n, -Infinity, 0));
    }
  }

  // notes: each one lays a new tile; once every cell has been renewed, tiles stack over old ones
  const order = $('order').value;
  const f = filler(cellsBy((g, r) => {
    const cy = (g.y + (r + .5) * g.ch) / H;
    return order === 'rise' ? (1 - cy) + rng() * 0.12 : order === 'fall' ? cy + rng() * 0.12 : rng();
  }));
  const placements = notes.map(n => {
    const [thick, long] = shapeOf(n.pitch);
    let s = f.next(thick, long);
    if (!s) {
      let pick = rng() * area; const g = grids.find(gg => (pick -= gg.w * gg.h) <= 0) || grids[0];
      let [w, h] = dims(g, thick, long); w = Math.min(w, g.cols); h = Math.min(h, g.rows);
      s = { g, w, h, c0: Math.floor(rng() * (g.cols - w + 1)), r0: Math.floor(rng() * (g.rows - h + 1)) };
    }
    return tile(s, n, n.t, f.used());
  });
  return { placements, prefill, used: f.used(), total };
}

// ---------- rendering ----------
function drawTile(c, p, alpha) {
  c.globalAlpha = alpha;
  c.drawImage(state.base, p.sx, p.sy, p.sw, p.sh, p.x, p.y, p.w, p.h);
  c.globalAlpha = 1;
}
const noteAlpha = p => { const vo = +$('velOp').value; return 1 - vo + vo * (p.vel / 127); };
function resetAcc() {
  if (!state.acc) { state.acc = document.createElement('canvas'); state.acc.width = W; state.acc.height = H; state.accCtx = state.acc.getContext('2d'); }
  state.accCtx.drawImage(state.base, 0, 0);
  const pa = +$('prefillOp').value;
  for (const p of state.prefill || []) drawTile(state.accCtx, p, pa);
  state.accIdx = 0; state.accTime = -1;
}

// white line from a tile to the spot in the photo it was sampled from
function drawGizmos(t, pl) {
  const gz = +$('gizmo').value; if (gz <= 0) return;
  ctx.strokeStyle = '#fff'; ctx.lineCap = 'round';
  for (let k = state.accIdx - 1; k >= 0 && pl[k].t > t - GIZMO_LEN; k--) {
    const p = pl[k], e = 1 - (t - p.t) / GIZMO_LEN;
    const scx = p.sx + p.sw / 2, scy = p.sy + p.sh / 2, tcx = p.x + p.w / 2, tcy = p.y + p.h / 2;
    ctx.globalAlpha = gz * e;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(clamp(scx, p.x, p.x + p.w), clamp(scy, p.y, p.y + p.h));
    ctx.lineTo(clamp(tcx, p.sx, p.sx + p.sw), clamp(tcy, p.sy, p.sy + p.sh));
    ctx.stroke();
    ctx.lineWidth = 1.5;
    ctx.strokeRect(p.sx, p.sy, p.sw, p.sh);
  }
  ctx.globalAlpha = 1;
}

// small scrolling piano roll: one lane per pitch, notes glide in from the right
function drawNotesStrip(t) {
  const v = state.viz; if (!v || !state.notes.length) return;
  if ($('vizBg').value === 'frame') { ctx.fillStyle = state.frame.grey; ctx.fillRect(v.x, v.y, v.w, v.h); }
  const pad = Math.min(18, v.h * 0.18), x0 = v.x + pad, y0 = v.y + pad, w = v.w - 2 * pad, h = v.h - 2 * pad;
  const PAST = 1.5, SPAN = 6, px = x0 + w * PAST / SPAN, sec = w / SPAN;
  const lanes = state.pitches, laneH = h / lanes.length, off = +$('offset').value || 0;
  ctx.save();
  ctx.beginPath(); ctx.rect(x0, v.y, w, v.h); ctx.clip();
  ctx.fillStyle = '#fff';
  if (lanes.length <= 12) lanes.forEach((_, i) => { ctx.globalAlpha = 0.12; ctx.fillRect(x0, y0 + h - (i + .5) * laneH - 0.5, w, 1); });
  // notes are sorted by start time: binary-search the first one that can still be visible
  const ns = state.notes, from = t - off - PAST - 4;
  let lo = 0, hi = ns.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (ns[m].t < from) lo = m + 1; else hi = m; }
  for (let i = lo; i < ns.length; i++) {
    const n = ns[i], nt = n.t + off;
    if (nt > t + SPAN - PAST) break;
    const dur = Math.max(n.dur, 0.06), xa = px + (nt - t) * sec, xb = xa + dur * sec;
    if (xb < x0) continue;
    const cy = y0 + h - (lanes.indexOf(n.pitch) + .5) * laneH, vel = n.vel / 127;
    const active = nt <= t && t < nt + Math.max(dur, 0.15);
    let th = Math.max(3, laneH * 0.16), a = 0.3 + 0.5 * vel;
    if (active) { const e = 1 - (t - nt) / Math.max(dur, 0.15); th = Math.max(5 + 5 * vel, laneH * (0.3 + 0.45 * vel)) * (0.6 + 0.4 * e); a = 1; }
    else if (nt + dur < t) a *= 0.35;
    ctx.globalAlpha = a;
    ctx.fillRect(xa, cy - th / 2, Math.max(2, xb - xa), th);
  }
  ctx.globalAlpha = 0.8; ctx.fillRect(px - 0.5, y0, 1, h);
  ctx.restore();
}

function render(t) {
  if (!state.base) return;
  if (!state.acc || t < state.accTime) resetAcc();
  const pl = state.placements;
  while (state.accIdx < pl.length && pl[state.accIdx].t <= t) { const p = pl[state.accIdx++]; drawTile(state.accCtx, p, noteAlpha(p)); }
  state.accTime = t;
  ctx.drawImage(state.acc, 0, 0);

  const fl = +$('flash').value;
  if (fl > 0) {
    ctx.globalCompositeOperation = 'lighter';
    for (let k = state.accIdx - 1; k >= 0 && pl[k].t > t - FLASH_LEN; k--) {
      const p = pl[k], e = 1 - (t - p.t) / FLASH_LEN;
      ctx.globalAlpha = fl * e * e * (0.35 + 0.65 * p.vel / 127);
      ctx.drawImage(state.base, p.sx, p.sy, p.sw, p.sh, p.x, p.y, p.w, p.h);
    }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  }
  drawGizmos(t, pl);
  drawNotesStrip(t);

  const [cin, cout] = clipRange();
  $('time').textContent = `${fmt(t - cin)} / ${fmt(cout - cin)}`;
  if (!state.seeking) { $('seek').max = cout - cin; $('seek').value = t - cin; }
  drawWave(t);
  if (!state.recorder && performance.now() > (state.msgUntil || 0)) {
    const last = pl[state.accIdx - 1];
    const pct = last && state.totalCells ? Math.min(100, Math.round(100 * last.fill / state.totalCells)) : 0;
    status(`${state.accIdx} / ${pl.length} notes · ${pct}% of the border renewed`);
  }
}

function tick() {
  if (state.playing) {
    state.t = audio.currentTime;
    const [cin, cout] = clipRange();
    if (state.recorder) { if (state.t >= cout - 0.01) stopExport(); }
    else if (!drag && (state.t >= cout - 0.01 || state.t < cin - 0.05)) {
      // preview loops, like the reel will on Instagram
      audio.currentTime = state.t = cin;
    }
  }
  render(state.t);
  requestAnimationFrame(tick);
}

// ---------- transport ----------
function ensureAudioGraph() {
  if (state.actx) return state.actx.resume();
  state.actx = new AudioContext();
  const src = state.actx.createMediaElementSource(audio);
  state.dest = state.actx.createMediaStreamDestination();
  src.connect(state.actx.destination); src.connect(state.dest);
  return state.actx.resume();
}
const seekTo = t => new Promise(res => {
  if (Math.abs(audio.currentTime - t) < 0.001) return res();
  audio.addEventListener('seeked', res, { once: true }); audio.currentTime = t;
});
async function play() {
  await ensureAudioGraph();
  const [cin, cout] = clipRange();
  await seekTo(state.t < cin || state.t >= cout - 0.05 ? cin : state.t);
  await audio.play(); state.playing = true; $('play').textContent = 'Pause';
}
function pause() { audio.pause(); state.playing = false; state.t = audio.currentTime; $('play').textContent = 'Play'; }

$('play').onclick = () => state.playing ? pause() : play();
$('seek').addEventListener('input', e => { state.seeking = true; state.t = clipRange()[0] + +e.target.value; audio.currentTime = state.t; });
$('seek').addEventListener('change', () => { state.seeking = false; });

// ---------- timeline: waveform + MIDI density + draggable clip window ----------
const wave = $('wave'), wctx = wave.getContext('2d');
async function buildPeaks(arrayBuf) {
  const ab = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(arrayBuf);
  const N = 1800, step = Math.max(1, Math.floor(ab.length / N)), peaks = new Float32Array(N);
  const chans = [...Array(ab.numberOfChannels).keys()].map(i => ab.getChannelData(i));
  let max = 1e-6;
  for (let i = 0; i < N; i++) {
    let m = 0;
    for (const ch of chans) for (let j = i * step, e = Math.min(ch.length, j + step); j < e; j += 2) { const v = Math.abs(ch[j]); if (v > m) m = v; }
    peaks[i] = m; if (m > max) max = m;
  }
  state.peaks = peaks.map(v => v / max); state.waveCache = null;
}
function sizeWave() {
  const r = wave.getBoundingClientRect(), d = devicePixelRatio || 1;
  wave.width = Math.round(r.width * d); wave.height = Math.round(r.height * d); state.waveCache = null;
}
function buildWaveCache() {
  const c = document.createElement('canvas'); c.width = wave.width; c.height = wave.height;
  const g = c.getContext('2d'), Wd = c.width, Hd = c.height, d = devicePixelRatio || 1, dur = audio.duration;
  const band = 12 * d, mid = (Hd - band) / 2, amp = mid - 4 * d;
  g.fillStyle = '#1d1d1b'; g.fillRect(0, 0, Wd, Hd);
  g.fillStyle = '#a3a3a0';
  const pk = state.peaks;
  for (let x = 0; x < Wd; x++) {
    const v = pk[Math.floor(x / Wd * pk.length)] || 0, h = Math.max(d, v * amp);
    g.fillRect(x, mid - h, 1, h * 2);
  }
  // one tick per MIDI note, brighter when louder: shows where the tiles will be busy
  const off = +$('offset').value || 0;
  g.fillStyle = '#e9e6df';
  for (const n of state.notes) {
    const x = (n.t + off) / dur * Wd; if (x < 0 || x > Wd) continue;
    g.globalAlpha = 0.15 + 0.6 * n.vel / 127; g.fillRect(x, Hd - band, Math.max(1, d), band);
  }
  g.globalAlpha = 1;
  state.waveCache = c;
}
function drawWave(t) {
  if (!state.peaks || !audio.duration || !wave.width) return;
  if (!state.waveCache) buildWaveCache();
  const Wd = wave.width, Hd = wave.height, d = devicePixelRatio || 1, dur = audio.duration;
  const [a, b] = clipRange(), xa = a / dur * Wd, xb = b / dur * Wd;
  wctx.drawImage(state.waveCache, 0, 0);
  wctx.fillStyle = 'rgba(10,10,10,.68)';
  wctx.fillRect(0, 0, xa, Hd); wctx.fillRect(xb, 0, Wd - xb, Hd);
  wctx.strokeStyle = '#ffffff'; wctx.lineWidth = 2 * d;
  wctx.strokeRect(xa + d, d, xb - xa - 2 * d, Hd - 2 * d);
  wctx.fillStyle = '#ffffff';                       // edge grips
  [xa, xb].forEach(x => wctx.fillRect(x - 2 * d, Hd / 2 - 12 * d, 4 * d, 24 * d));
  wctx.font = `${11 * d}px ui-sans-serif, system-ui, sans-serif`; wctx.textBaseline = 'top';
  const label = `${fmt(a)} – ${fmt(b)} · ${Math.round(b - a)}s`;
  const lw = wctx.measureText(label).width + 10 * d, lx = clamp(xa + 4 * d, 0, Wd - lw);
  wctx.fillStyle = 'rgba(18,18,18,.85)'; wctx.fillRect(lx, 4 * d, lw, 16 * d);
  wctx.fillStyle = '#e9e6df'; wctx.fillText(label, lx + 5 * d, 6.5 * d);
  const xp = t / dur * Wd;                          // playhead
  wctx.fillStyle = '#fff'; wctx.fillRect(xp - d / 2, 0, d, Hd);
}

let drag = null;
const waveTime = e => { const r = wave.getBoundingClientRect(); return clamp((e.clientX - r.left) / r.width, 0, 1) * audio.duration; };
function hitWave(e) {
  const r = wave.getBoundingClientRect(), [a, b] = clipRange(), dur = audio.duration;
  const px = s => r.left + s / dur * r.width, x = e.clientX;
  if (Math.abs(x - px(b)) < 8) return 'end';
  if (Math.abs(x - px(a)) < 8) return 'start';
  return x > px(a) && x < px(b) ? 'inside' : 'outside';
}
wave.addEventListener('pointerdown', e => {
  if (!audio.duration || state.recorder) return;
  wave.setPointerCapture(e.pointerId);
  const t = waveTime(e), [a, b] = clipRange(), hit = hitWave(e);
  if (hit === 'end' || hit === 'start') drag = { mode: hit, a, b };
  else if (hit === 'inside') drag = { mode: 'move', grab: t - a, x0: e.clientX, moved: false };
  else { setClip(t - (b - a) / 2); drag = { mode: 'move', grab: (b - a) / 2, x0: e.clientX, moved: true }; }
});
wave.addEventListener('pointermove', e => {
  if (!audio.duration) return;
  if (!drag) { const h = hitWave(e); wave.style.cursor = h === 'inside' ? 'grab' : h === 'outside' ? 'pointer' : 'ew-resize'; return; }
  const t = waveTime(e);
  if (drag.mode === 'move') {
    if (Math.abs(e.clientX - drag.x0) > 3) drag.moved = true;
    if (drag.moved) { wave.style.cursor = 'grabbing'; setClip(t - drag.grab); }
  } else if (drag.mode === 'end') setClip(drag.a, Math.max(1, Math.round(t - drag.a)));
  else { const len = Math.max(1, Math.round(drag.b - t)); setClip(drag.b - len, len); }
});
wave.addEventListener('pointerup', e => {
  if (!drag) return;
  if (drag.mode === 'move' && !drag.moved) state.t = waveTime(e);   // plain click inside = seek
  const [a, b] = clipRange();
  state.t = clamp(state.t, a, b);
  audio.currentTime = state.t;
  drag = null;
});
addEventListener('resize', sizeWave);

// ---------- export (real-time capture of canvas + audio) ----------
async function startExport() {
  if (state.playing) pause();
  await ensureAudioGraph();
  const mime = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4',
                'video/webm;codecs=vp9,opus', 'video/webm'].find(m => MediaRecorder.isTypeSupported(m));
  const [cin, cout] = clipRange();
  await seekTo(cin); state.t = cin; resetAcc(); render(cin);
  const stream = new MediaStream([...view.captureStream(30).getVideoTracks(), ...state.dest.stream.getAudioTracks()]);
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 16e6, audioBitsPerSecond: 256e3 });
  const chunks = [];
  rec.ondataavailable = e => e.data.size && chunks.push(e.data);
  rec.onstop = () => {
    const ext = mime.startsWith('video/mp4') ? 'mp4' : 'webm';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(chunks, { type: mime }));
    a.download = `reel-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.${ext}`;
    a.click();
    state.msgUntil = performance.now() + 8000;
    status(`Saved ${a.download}` + (ext === 'webm' ? ' — convert to mp4 with ffmpeg before posting.' : ''));
    $('export').textContent = 'Export reel'; $('play').disabled = false;
  };
  state.recorder = rec; rec.start(1000);
  await audio.play(); state.playing = true;
  $('export').textContent = 'Stop'; $('play').disabled = true;
  status(`Recording ${fmt(cout - cin)} in real time (${mime.split(';')[0]}). Keep this tab visible.`, 'warn');
}
function stopExport() {
  audio.pause(); state.playing = false; $('play').textContent = 'Play';
  if (state.recorder && state.recorder.state !== 'inactive') state.recorder.stop();
  state.recorder = null;
}
$('export').onclick = () => state.recorder ? stopExport() : startExport();

// ---------- controls ----------
function collectPitches() {
  state.pitches = [...new Set(state.notes.map(n => n.pitch))].sort((a, b) => a - b);
}
function labels() {
  $('fillV').textContent = $('fill').value + '%';
  $('zoomV').textContent = (+$('zoom').value).toFixed(1) + '×';
  $('gapV').textContent = $('gap').value + 'px';
  $('flashV').textContent = (+$('flash').value).toFixed(2);
  $('velOpV').textContent = (+$('velOp').value).toFixed(2);
  $('prefillV').textContent = $('prefill').value + '%';
  $('prefillOpV').textContent = (+$('prefillOp').value).toFixed(2);
  $('gizmoV').textContent = (+$('gizmo').value).toFixed(2);
  $('vizHV').textContent = $('vizH').value + 'px';
  $('marginV').textContent = $('margin').value + '%';
  const [cin, cout] = clipRange(), len = cout - cin;
  $('clipInfo').innerHTML = len > IG_MAX
    ? `<span class="warn">Clip is ${fmt(len)} — Instagram reels max out at ${fmt(IG_MAX)}.</span>`
    : `Reel plays ${fmt(cin)} → ${fmt(cout)} of the song. Drag the window under the preview to move it.`;
}
let refreshQueued = false;
function refreshSoon() {
  if (refreshQueued) return;
  refreshQueued = true;
  requestAnimationFrame(() => { refreshQueued = false; refresh(); });
}
// ---------- settings saved in this browser ----------
const STORE = 'taryl:settings:v1';
const SAVED = ['grey', 'clipIn', 'clipLen', 'offset', 'order', 'fill', 'prefill', 'prefillOp',
  'orient', 'zoom', 'source', 'gap', 'flash', 'velOp', 'seed', 'gizmo', 'vizPos', 'vizH', 'vizBg', 'margin'];
function saveSettings() {
  const o = {};
  SAVED.forEach(id => o[id] = $(id).value);
  try { localStorage.setItem(STORE, JSON.stringify(o)); } catch {}
}
function restoreSettings() {
  try {
    const o = JSON.parse(localStorage.getItem(STORE) || 'null'); if (!o) return;
    SAVED.forEach(id => { if (o[id] != null) $(id).value = o[id]; });
  } catch {}
}
$('resetSettings').onclick = () => { localStorage.removeItem(STORE); location.reload(); };

function refresh({ frame = false } = {}) {
  labels();
  saveSettings();
  state.waveCache = null;
  if (!state.img || !state.notes.length || !audio.duration) return;
  if (frame || !state.base) buildFrame();
  if (!state.playing) { const [a, b] = clipRange(); state.t = clamp(state.t, a, b); }
  layout(); resetAcc(); render(state.t);
}
['grey', 'margin'].forEach(id => $(id).addEventListener('input', () => refresh({ frame: true })));
['clipIn', 'clipLen', 'offset', 'order', 'fill', 'prefill', 'orient', 'zoom', 'source', 'gap', 'seed', 'vizPos', 'vizH']
  .forEach(id => $(id).addEventListener('input', () => refresh()));
['flash', 'velOp', 'prefillOp', 'gizmo', 'vizBg'].forEach(id => $(id).addEventListener('input', () => { labels(); saveSettings(); resetAcc(); render(state.t); }));
$('reroll').onclick = () => { $('seed').value = Math.floor(Math.random() * 1e6); refresh(); };

// ---------- loading ----------
async function loadImage(blob, name) {
  state.img = await createImageBitmap(blob); $('nameImg').textContent = name; refresh({ frame: true });
}
async function loadAudio(blob, name) {
  if (state.playing) pause();
  audio.src = URL.createObjectURL(blob); $('nameAudio').textContent = name;
  await new Promise((res, rej) => { audio.onloadedmetadata = res; audio.onerror = () => rej(new Error('Could not read audio')); });
  state.t = 0; state.peaks = null; $('play').disabled = false; $('export').disabled = false;
  setClip(+$('clipIn').value || 0); // keeps the saved clip, clamped to this song
  state.t = clipRange()[0];
  refresh();
  buildPeaks(await blob.arrayBuffer()).catch(e => status('Waveform: ' + e.message, 'warn'));
}
async function loadMidi(buf, name) {
  state.notes = parseMidi(buf); collectPitches(); $('nameMidi').textContent = name; refresh();
}
const kindOf = f => /\.midi?$/i.test(f.name) ? 'midi'
  : f.type.startsWith('image/') ? 'img'
  : f.type.startsWith('audio/') || /\.(wav|aiff?|mp3|m4a|flac|ogg|aac)$/i.test(f.name) ? 'audio' : null;
const fileURL = name => 'imported/' + encodeURIComponent(name);
async function useFile(kind, blob, name) {
  if (kind === 'midi') await loadMidi(await blob.arrayBuffer(), name);
  else if (kind === 'img') await loadImage(blob, name);
  else await loadAudio(blob, name);
  rememberFile(kind, name);
}
// a file from the computer (dropped or "Import from computer"): copied into imported, then used
async function importFile(f) {
  const kind = kindOf(f);
  if (!kind) return status(`${f.name}: not an image, audio or MIDI file`, 'warn');
  let name = f.name;
  if (LIB) {
    try {
      const r = await fetch(fileURL(f.name), { method: 'PUT', body: f,
        headers: { 'X-Taryl': '1', 'X-Last-Modified': String(f.lastModified || 0) } });
      if (!r.ok) throw new Error(await r.text());
      name = (await r.json()).name;   // "name 2.jpg" if a different file already had that name
    } catch (e) {
      status(`Couldn’t copy ${f.name} into imported (${e.message})`, 'warn');
      state.msgUntil = performance.now() + 8000;
    }
  }
  try { await useFile(kind, f, name); } catch (e) { status(e.message, 'warn'); }
  if (!$('lib').hidden) renderLib();
}
async function importFiles(files) { for (const f of files) await importFile(f); }
// a file already in imported
async function openImported(kind, name) {
  const r = await fetch(fileURL(name), { cache: 'no-store' });
  if (!r.ok) throw new Error(`${name} is no longer in imported`);
  await useFile(kind, await r.blob(), name);
}

// ---------- imported-files browser ----------
const lib = { kind: 'all' };
const fmtSize = b => b >= 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' KB';
const fmtDate = t => new Date(t * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
async function renderLib() {
  const body = $('libBody');
  document.querySelectorAll('#libTabs button').forEach(b => b.classList.toggle('on', b.dataset.k === lib.kind));
  let files;
  try { const r = await fetch('api/files', { cache: 'no-store' }); if (!r.ok) throw 0; files = await r.json(); }
  catch { body.replaceChildren(el('p', { className: 'hint warn', textContent: 'Couldn’t read the imported folder. Quit and reopen Taryl.' })); return; }
  const cur = lastFiles(), out = [];
  for (const [k, title] of [['img', 'Images'], ['audio', 'Audio'], ['midi', 'MIDI']]) {
    if (lib.kind !== 'all' && lib.kind !== k) continue;
    const list = files.filter(f => f.kind === k);
    if (!list.length && lib.kind === 'all') continue;
    out.push(el('h2', { textContent: `${title} · ${list.length}` }));
    if (!list.length) { out.push(el('p', { className: 'hint', textContent: `No ${title.toLowerCase()} yet: drop some here or use Import from computer.` })); continue; }
    const pick = f => async () => { closeLib(); try { await openImported(k, f.name); } catch (e) { status(e.message, 'warn'); } };
    const tip = f => `${f.name} · ${fmtSize(f.size)} · ${fmtDate(f.mtime)}`;
    out.push(k === 'img'
      ? el('div', { className: 'grid' }, ...list.map(f => el('button', { className: 'tile' + (cur[k] === f.name ? ' on' : ''), title: tip(f), onclick: pick(f) },
          el('img', { src: 'thumb/' + encodeURIComponent(f.name) + '?v=' + f.mtime, loading: 'lazy', alt: '' }), el('span', { textContent: f.name }))))
      : el('div', {}, ...list.map(f => el('button', { className: 'item' + (cur[k] === f.name ? ' on' : ''), title: tip(f), onclick: pick(f) },
          el('span', { textContent: f.name }), el('span', { className: 'meta', textContent: fmtSize(f.size) }), el('span', { className: 'meta', textContent: fmtDate(f.mtime) })))));
  }
  if (!out.length) out.push(el('p', { className: 'hint', textContent: 'Nothing imported yet. Drop images, audio or MIDI files here, or use Import from computer.' }));
  body.replaceChildren(...out);
}
function openLib(kind = 'all') {
  if (!LIB) return $('fImport').click();   // opened as a plain file: no imported folder to browse
  lib.kind = kind; $('lib').hidden = false; renderLib();
}
const closeLib = () => { $('lib').hidden = true; };
document.querySelectorAll('[data-lib]').forEach(b => b.onclick = () => openLib(b.dataset.lib));
$('openLib').onclick = () => openLib();
$('libTabs').onclick = e => { if (e.target.dataset.k) { lib.kind = e.target.dataset.k; renderLib(); } };
$('libClose').onclick = closeLib;
$('lib').onclick = e => { if (e.target === $('lib')) closeLib(); };
addEventListener('keydown', e => { if (e.key === 'Escape' && !$('lib').hidden) closeLib(); });
$('libImport').onclick = () => $('fImport').click();
$('libReveal').onclick = () => fetch('api/reveal', { method: 'POST', headers: { 'X-Taryl': '1' } });
$('fImport').addEventListener('change', e => {
  const files = [...e.target.files]; e.target.value = '';   // cleared so picking the same file again still works
  closeLib(); importFiles(files);
});
addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('drag'); });
addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('drag'); });
addEventListener('drop', e => { e.preventDefault(); document.body.classList.remove('drag'); importFiles([...e.dataTransfer.files]); });

(async () => {
  restoreSettings();
  labels();
  sizeWave();
  requestAnimationFrame(tick);
  if (!LIB) {
    $('openLib').hidden = true;
    $('libHint').textContent = 'Opened as a plain file: drop files on the page to use them. Open Taryl.app to keep them in your imported folder.';
  }
  // reopen the last files you used from imported
  const last = lastFiles();
  if (LIB) for (const k of ['midi', 'img', 'audio']) if (last[k]) await openImported(k, last[k]).catch(() => {});
  const missing = [!state.img && 'an image', !audio.src && 'an audio file', !state.notes.length && 'a MIDI file'].filter(Boolean);
  if (missing.length) status(`Pick ${missing.join(', ')} with Change, or drop files on the page.`, 'warn');
})();
