import { clamp, seededRandom } from '../../core/math.ts';
import { pitchesOf } from '../../core/midi.ts';
import type { Rect, Stage } from '../../core/stage.ts';
import type { PlanInput } from '../look.ts';
import type { SpecimenParams } from './params.ts';
import type { Recognized, Shape } from './recognize.ts';

/** Where a copy is, how big compared with the shape in the photo, and how far it's turned (radians). */
export interface Pose { x: number; y: number; scale: number; angle: number }

export interface Copy {
  /** when it leaves and when it's gone, in song seconds */
  t: number; end: number;
  from: Pose; to: Pose;
  /** 0 to 1 */
  vel: number;
  pitch: number;
  /** which of the plan's shapes it is a copy of */
  shape: number;
  /** makes each copy warp in its own way */
  phase: number;
}

/** A shape as it sits in the reel, in reel pixels. */
export interface Placed {
  shape: Shape;
  x: number; y: number;
  /** half its longest side */
  radius: number;
  /** half its width and height */
  halfW: number; halfH: number;
}

export interface SpecimenPlan {
  start: number;
  /** the shapes that get copied; empty if nothing stands out in the photo */
  shapes: Placed[];
  /** the rest of what was recognized */
  others: Shape[];
  /** one per note of the clip, in order */
  copies: Copy[];
  /** size of the masks */
  width: number; height: number;
}

/** The same direction, from -π to π: copies never spin more than half a turn on their way. */
const halfTurn = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
const GOLDEN = Math.PI * (3 - Math.sqrt(5)); // the angle between two seeds of a sunflower

export function plan({ notes, clip, stage, study }: PlanInput<Recognized>, params: SpecimenParams): SpecimenPlan {
  const { shapes: found, width, height } = study, used = choose(found, params);
  const shapes = used.map(shape => place(shape, stage.photo));
  const result: SpecimenPlan = { start: clip.start, shapes, others: found.filter(s => !used.includes(s)), copies: [], width, height };
  if (!shapes.length) return result;

  const played = notes.filter(n => n.t >= clip.start && n.t <= clip.end);
  const rng = seededRandom(params.seed), pitches = pitchesOf(played);
  const size = stage.width * params.size / 100; // of a copy of average strength
  const next = createLayout(params, freeArea(stage, size * 0.35), shapes[0], size, rng);

  // low notes copy the largest shape
  const bySize = shapes.map((_, i) => i).sort((a, b) => shapes[b].radius - shapes[a].radius);
  let last: Pose | null = null;
  result.copies = played.map((n, i) => {
    const rank = pitches.indexOf(n.pitch), high = pitches.length > 1 ? rank / (pitches.length - 1) : 0.5;
    const shape = bySize[Math.min(shapes.length - 1, Math.floor(high * shapes.length))], source = shapes[shape];
    const vel = n.vel / 127, strength = 1 + params.velSize * (vel - 0.5) * 1.6;
    const spot = next(i, n.pitch, high);
    const to: Pose = { x: spot.x, y: spot.y, scale: size * strength * spot.scale / (2 * source.radius), angle: params.turn * halfTurn(spot.angle) };
    const home: Pose = { x: source.x, y: source.y, scale: 1, angle: 0 };
    // on a vine a copy grows out of the one before it; otherwise it peels off the photo
    const from = params.layout === 'vine' && last ? { ...last } : home;
    if (params.layout === 'vine' && last) from.scale *= 0.2;
    last = to;
    return { t: n.t, end: n.t + params.life, from, to, vel, pitch: n.pitch, shape, phase: rng() * 2 * Math.PI };
  });
  return result;
}

/** The chosen shape, then the best ones that don't cover each other. */
function choose(found: Shape[], params: SpecimenParams): Shape[] {
  if (!found.length) return [];
  const used = [found[(params.shape - 1) % found.length]];
  for (const shape of found) {
    if (used.length >= params.count) break;
    if (used.every(other => !covers(shape, other))) used.push(shape);
  }
  return used;
}
function covers(a: Shape, b: Shape): boolean {
  let shared = 0, sizeA = 0, sizeB = 0;
  for (let i = 0; i < a.mask.length; i += 3) { sizeA += a.mask[i]; sizeB += b.mask[i]; shared += a.mask[i] & b.mask[i]; }
  return shared > 0.1 * Math.min(sizeA, sizeB);
}

function place(shape: Shape, photo: Rect): Placed {
  const { x0, y0, x1, y1 } = shape.box, halfW = (x1 - x0) * photo.w / 2, halfH = (y1 - y0) * photo.h / 2;
  return {
    shape, halfW, halfH, radius: Math.max(halfW, halfH),
    x: photo.x + (x0 + x1) / 2 * photo.w, y: photo.y + (y0 + y1) / 2 * photo.h,
  };
}

/** The reel without the notes strip, and without `inset` pixels on every side. */
function freeArea({ width, height, reserved }: Stage, inset: number) {
  const top = reserved && reserved.y === 0 ? reserved.h : 0, bottom = reserved && reserved.y > 0 ? reserved.y : height;
  return { x0: inset, y0: top + inset, x1: width - inset, y1: bottom - inset };
}
type Area = ReturnType<typeof freeArea>;

/** Where the copies go, one after the other. `scale` and `angle` are for a copy at full `turn`. */
type Layout = (i: number, pitch: number, high: number) => { x: number; y: number; scale: number; angle: number };

function createLayout({ layout, spread, seed }: SpecimenParams, area: Area, source: Placed, size: number, rng: () => number): Layout {
  const w = area.x1 - area.x0, h = area.y1 - area.y0;
  // centers of the round layouts: the shape, but not too close to an edge of the reel
  const cx = clamp(source.x, area.x0 + w * 0.3, area.x1 - w * 0.3), cy = clamp(source.y, area.y0 + h * 0.3, area.y1 - h * 0.3);
  const toward = (angle: number, part: number) => { // `part` of the way from the center to the edge
    const dx = Math.cos(angle), dy = Math.sin(angle);
    const reach = Math.min((dx > 0 ? area.x1 - cx : cx - area.x0) / Math.max(1e-6, Math.abs(dx)),
      (dy > 0 ? area.y1 - cy : cy - area.y0) / Math.max(1e-6, Math.abs(dy)));
    return { x: cx + dx * reach * part, y: cy + dy * reach * part };
  };

  if (layout === 'orbit') { // every pitch has its own direction; played again, it goes further out
    const hits = new Map<number, number>();
    return (_, pitch, high) => {
      const ring = hits.get(pitch) ?? 0, angle = 2 * Math.PI * high * 0.97 - Math.PI / 2 + ring * 0.09;
      hits.set(pitch, ring + 1);
      return { ...toward(angle, Math.min(1, (0.55 + 0.22 * (ring % 3)) * spread)), scale: 0.8 + 0.2 * (ring % 3), angle: angle + Math.PI / 2 };
    };
  }
  if (layout === 'spiral') {
    const turnLength = 55;
    return i => {
      const part = Math.sqrt(0.15 + 0.85 * (i % turnLength) / turnLength); // the middle stays free for the shape
      const angle = i * GOLDEN + seed;
      return { ...toward(angle, Math.min(1, part * spread)), scale: 0.45 + 0.75 * part, angle: angle + Math.PI / 2 };
    };
  }
  if (layout === 'grid') { // honeycomb, filled in random order
    const step = Math.max(40, size * 0.95 * spread), cols = Math.max(1, Math.floor(w / step) + 1), rows = Math.max(1, Math.floor(h / (step * 0.87)) + 1);
    const cells = Array.from({ length: cols * rows }, (_, i) => {
      const c = i % cols, r = Math.floor(i / cols), shift = r % 2 && cols > 1 ? 0.5 : 0;
      return { x: (area.x0 + area.x1) / 2 + (c + shift - (cols - 1) / 2 - 0.25) * step, y: (area.y0 + area.y1) / 2 + (r - (rows - 1) / 2) * step * 0.87, order: rng() };
    }).sort((a, b) => a.order - b.order);
    return i => ({ ...cells[i % cells.length], scale: 1, angle: Math.round(rng() * 6) * Math.PI / 3 });
  }
  if (layout === 'scatter') { // higher notes land higher, each as far as it can from the latest ones
    const recent: { x: number; y: number }[] = [];
    const reach = clamp(spread, 0.3, 1);
    return (_, __, high) => {
      let best = { x: cx, y: cy }, most = -1;
      for (let k = 0; k < 14; k++) {
        const x = cx + (area.x0 + rng() * w - cx) * reach, y = cy + (area.y0 + clamp(1 - high + (rng() - 0.5) * 0.5, 0, 1) * h - cy) * reach;
        const room = Math.min(1e9, ...recent.map(p => Math.hypot(p.x - x, p.y - y)));
        if (room > most) { most = room; best = { x, y }; }
      }
      recent.push(best);
      if (recent.length > 12) recent.shift();
      return { ...best, scale: 0.75 + 0.5 * rng(), angle: (rng() * 2 - 1) * Math.PI };
    };
  }
  // vine: each step turns with the melody, left when it goes up and right when it goes down
  let x = source.x, y = source.y, heading = -Math.PI / 2, before: number | null = null;
  return (_, pitch) => {
    const interval = before === null ? 0 : clamp(pitch - before, -12, 12);
    before = pitch;
    heading += -interval / 12 * 1.3 + (rng() - 0.5) * 0.7;
    const step = size * 0.62 * spread;
    for (let k = 0; k < 24; k++) { // at the edge of the reel, bend back toward the middle
      const nx = x + Math.cos(heading) * step, ny = y + Math.sin(heading) * step;
      if (nx >= area.x0 && nx <= area.x1 && ny >= area.y0 && ny <= area.y1) break;
      const inward = Math.atan2((area.y0 + area.y1) / 2 - y, (area.x0 + area.x1) / 2 - x);
      heading += Math.sign(Math.sin(inward - heading) || 1) * 0.3;
    }
    x = clamp(x + Math.cos(heading) * step, area.x0, area.x1); y = clamp(y + Math.sin(heading) * step, area.y0, area.y1);
    return { x, y, scale: 1, angle: heading + Math.PI / 2 };
  };
}

export function describe({ shapes, others, copies }: SpecimenPlan, t: number): string {
  if (!shapes.length) return 'No shape stands out in this photo';
  const made = copies.filter(c => c.t <= t).length, area = shapes.reduce((s, p) => s + p.shape.area, 0);
  return `${made} / ${copies.length} notes · copying ${(area * 100).toFixed(1)}% of the photo · `
    + `${shapes.length + others.length} shapes found, click one to use it`;
}

/** A click on a recognized shape uses that one; clicking again goes through those under the pointer. */
export function pick({ stage, study }: PlanInput<Recognized>, params: SpecimenParams, point: { x: number; y: number }) {
  const { shapes, width, height } = study, P = stage.photo;
  const u = (point.x - P.x) / P.w, v = (point.y - P.y) / P.h;
  if (u < 0 || v < 0 || u >= 1 || v >= 1 || !shapes.length) return null;
  const pixel = Math.floor(v * height) * width + Math.floor(u * width);
  const under = shapes.flatMap((s, i) => s.mask[pixel] ? [i + 1] : []);
  if (!under.length) return null;
  const current = under.indexOf((params.shape - 1) % shapes.length + 1);
  return { shape: under[(current + 1) % under.length] };
}
