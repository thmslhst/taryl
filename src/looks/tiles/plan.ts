import { clamp, seededRandom } from '../../core/math.ts';
import type { Note } from '../../core/midi.ts';
import type { Border, Rect, Stage } from '../../core/stage.ts';
import type { PlanInput } from '../look.ts';
import type { TilesParams } from './params.ts';

export interface Tile extends Rect {
  /** when it is laid, in song seconds */
  t: number;
  vel: number;
  /** the part of the framed photo it shows, in reel pixels */
  source: Rect;
  /** cells of the border renewed so far, this tile included */
  filled: number;
}
export interface TilesPlan {
  /** the mosaic already in place at the first frame */
  prefill: Tile[];
  /** one tile per note of the clip, in order */
  tiles: Tile[];
  totalCells: number;
}

/** A border divided in cells. */
interface Grid extends Border { cols: number; rows: number; cw: number; ch: number }
interface Cell { grid: number; c: number; r: number; key: number }
/** A tile's place in a grid, in cells. */
interface Slot { g: Grid; c0: number; r0: number; w: number; h: number }
/** A tile's size in cells: thickness and length. */
type Shape = [thick: number, long: number];

export function plan({ notes: song, clip, stage }: PlanInput, params: TilesParams): TilesPlan {
  const notes = song.filter(n => n.t >= clip.start && n.t <= clip.end);
  if (!notes.length || !stage.free.length) return { prefill: [], tiles: [], totalCells: 0 };

  // lower notes make longer tiles: 8 cells for the song's lowest pitch, 2 for its highest
  let lo = Infinity, hi = -Infinity;
  for (const n of song) { lo = Math.min(lo, n.pitch); hi = Math.max(hi, n.pitch); }
  const shapeOf = (n: Note): Shape => [1, Math.round(8 - 6 * (hi > lo ? (n.pitch - lo) / (hi - lo) : 0.5))];

  // cell size so that total tile area ≈ border area × fill target.
  // Shapes that don't fit get shrunk, so re-run a few times to correct the estimate.
  const target = params.fill / 100;
  const area = stage.free.reduce((s, r) => s + r.w * r.h, 0);
  const weight = notes.reduce((s, n) => { const [a, b] = shapeOf(n); return s + a * b; }, 0);
  let k = 1;
  for (let attempt = 1; ; attempt++) {
    const { used, ...result } = place(notes, shapeOf, Math.sqrt(area * target * k / weight), area, stage, params);
    const coverage = used / result.totalCells;
    if (attempt === 5 || target > 1 || coverage >= target * 0.97) return result;
    k *= target / Math.max(coverage, 0.05);
  }
}

// The order of the rng() calls decides the layout: changing it changes every saved reel.
function place(notes: Note[], shapeOf: (n: Note) => Shape, cellSize: number, area: number, stage: Stage, params: TilesParams) {
  const rng = seededRandom(params.seed);
  const grids: Grid[] = stage.free.map(s => {
    const cols = Math.max(1, Math.round(s.w / cellSize)), rows = Math.max(1, Math.round(s.h / cellSize));
    return { ...s, cols, rows, cw: s.w / cols, ch: s.h / rows };
  });
  const totalCells = grids.reduce((s, g) => s + g.cols * g.rows, 0);

  // a shape's width and height in cells in this grid, given the orientation
  const sizeIn = (g: Grid, [thick, long]: Shape) => {
    const [w, h] = (g.axis === 'v') === (params.orient === 'along') ? [thick, long] : [long, thick];
    return [Math.min(w, g.cols), Math.min(h, g.rows)];
  };
  const cellsBy = (keyFn: (g: Grid, r: number) => number) => {
    const cells: Cell[] = [];
    grids.forEach((g, grid) => {
      for (let r = 0; r < g.rows; r++) for (let c = 0; c < g.cols; c++) cells.push({ grid, c, r, key: keyFn(g, r) });
    });
    return cells.sort((a, b) => a.key - b.key);
  };

  const toTile = ({ g, c0, r0, w, h }: Slot, vel: number, t: number, filled: number): Tile => {
    const P = stage.photo, { gap, zoom } = params;
    const x = g.x + c0 * g.cw + gap / 2, y = g.y + r0 * g.ch + gap / 2;
    const tw = Math.max(1, w * g.cw - gap), th = Math.max(1, h * g.ch - gap);
    const sw = Math.min(P.w, tw * zoom), sh = Math.min(P.h, th * zoom);
    let sx, sy;
    if (params.source === 'random') { sx = P.x + rng() * (P.w - sw); sy = P.y + rng() * (P.h - sh); }
    else if (g.axis === 'v') { sx = P.x + rng() * (P.w - sw); sy = clamp(y + th / 2 - sh / 2, P.y, P.y + P.h - sh); }
    else { sy = P.y + rng() * (P.h - sh); sx = clamp(x + tw / 2 - sw / 2, P.x, P.x + P.w - sw); }
    return { t, vel, x, y, w: tw, h: th, source: { x: sx, y: sy, w: sw, h: sh }, filled };
  };

  // prefill: a static mosaic already in place at the first frame, shapes in the same mix as the notes
  const prefill: Tile[] = [], prefillCells = totalCells * params.prefill / 100;
  if (prefillCells > 0) {
    const packer = createPacker(grids, cellsBy(() => rng()), sizeIn, rng);
    while (packer.used() < prefillCells) {
      const n = notes[Math.floor(rng() * notes.length)];
      const slot = packer.next(shapeOf(n));
      if (!slot) break;
      prefill.push(toTile(slot, n.vel, -Infinity, 0));
    }
  }

  // notes: each one lays a new tile; once every cell has been renewed, tiles stack over old ones
  const packer = createPacker(grids, cellsBy((g, r) => {
    const y = (g.y + (r + .5) * g.ch) / stage.height;
    return params.order === 'rise' ? (1 - y) + rng() * 0.12 : params.order === 'fall' ? y + rng() * 0.12 : rng();
  }), sizeIn, rng);
  const anywhere = (shape: Shape): Slot => {
    let pick = rng() * area;
    const g = grids.find(gg => (pick -= gg.w * gg.h) <= 0) || grids[0];
    const [w, h] = sizeIn(g, shape);
    return { g, w, h, c0: Math.floor(rng() * (g.cols - w + 1)), r0: Math.floor(rng() * (g.rows - h + 1)) };
  };
  const tiles = notes.map(n => {
    const shape = shapeOf(n), slot = packer.next(shape) ?? anywhere(shape);
    return toTile(slot, n.vel, n.t, packer.used());
  });
  return { prefill, tiles, totalCells, used: packer.used() };
}

/** Fits shapes into free cells, taking the cells in the given order. */
function createPacker(grids: Grid[], cells: Cell[], sizeIn: (g: Grid, s: Shape) => number[], rng: () => number) {
  const taken = grids.map(g => new Uint8Array(g.cols * g.rows));
  let ptr = 0, used = 0;
  const isTaken = (grid: number, c: number, r: number) => taken[grid][r * grids[grid].cols + c];
  const fits = (grid: number, c0: number, r0: number, w: number, h: number) => {
    const g = grids[grid];
    if (c0 < 0 || r0 < 0 || c0 + w > g.cols || r0 + h > g.rows) return false;
    for (let r = r0; r < r0 + h; r++) for (let c = c0; c < c0 + w; c++) if (isTaken(grid, c, r)) return false;
    return true;
  };
  const shuffled = (n: number) => {
    const a = [...Array(n).keys()];
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  };
  return {
    used: () => used,
    /** The next slot for this shape, or null once the border is full. */
    next(shape: Shape): Slot | null {
      while (ptr < cells.length && isTaken(cells[ptr].grid, cells[ptr].c, cells[ptr].r)) ptr++;
      if (ptr >= cells.length) return null;
      const cell = cells[ptr], g = grids[cell.grid];
      let [w, h] = sizeIn(g, shape);
      for (;;) { // try the full shape at every offset around the cell, then shorter versions of it
        for (const dy of shuffled(h)) for (const dx of shuffled(w)) {
          const c0 = cell.c - dx, r0 = cell.r - dy;
          if (!fits(cell.grid, c0, r0, w, h)) continue;
          for (let r = r0; r < r0 + h; r++) for (let c = c0; c < c0 + w; c++) taken[cell.grid][r * g.cols + c] = 1;
          used += w * h;
          return { g, c0, r0, w, h };
        }
        if (w >= h && w > 1) w = Math.ceil(w / 2); else h = Math.ceil(h / 2);
      }
    },
  };
}

export function describe({ tiles, totalCells }: TilesPlan, t: number): string {
  let laid = 0;
  while (laid < tiles.length && tiles[laid].t <= t) laid++;
  const pct = laid ? Math.min(100, Math.round(100 * tiles[laid - 1].filled / totalCells)) : 0;
  return `${laid} / ${tiles.length} notes · ${pct}% of the border renewed`;
}
