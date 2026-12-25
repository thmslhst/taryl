import { clamp, seededRandom } from '../../core/math.ts';
import { pitchesOf } from '../../core/midi.ts';
import type { Rect, Stage } from '../../core/stage.ts';
import type { PlanInput } from '../look.ts';
import { staysToEnd, type SpecimenParams } from './params.ts';
import type { Recognized, Shape } from './recognize.ts';

/** Where a copy is, and how big compared with the shape in the photo. */
export interface Pose { x: number; y: number; scale: number }

export interface Copy {
  /** when it appears and when it's gone, in song seconds */
  t: number; end: number;
  pose: Pose;
  /** 0 to 1 */
  vel: number;
  /** which of the plan's shapes it is a copy of */
  shape: number;
  /** makes each copy fall apart in its own way */
  phase: number;
}

/** A shape where it would be if the photo filled the reel, in reel pixels. The photo itself isn't shown. */
export interface Placed {
  shape: Shape;
  x: number; y: number;
  /** half its longest side */
  radius: number;
  /** half its width and height */
  halfW: number; halfH: number;
}

export interface SpecimenPlan {
  /** the shapes that get copied; empty if nothing stands out in the photo */
  shapes: Placed[];
  /** how many shapes were recognized in all */
  found: number;
  /** one per note of the clip, in order */
  copies: Copy[];
  /** size of the masks */
  width: number; height: number;
}

const SEED = 7; // for everything random, so the same music always gives the same picture

export function plan({ notes, clip, stage, study }: PlanInput<Recognized>, params: SpecimenParams): SpecimenPlan {
  const { shapes: found, width, height } = study, used = choose(found, params);
  const shapes = used.map(shape => place(shape, stage.photo));
  const result: SpecimenPlan = { shapes, found: found.length, copies: [], width, height };
  if (!shapes.length) return result;

  const played = notes.filter(n => n.t >= clip.start && n.t <= clip.end);
  const rng = seededRandom(SEED), pitches = pitchesOf(played);
  const size = stage.width * params.size / 100; // of a copy of average strength
  const next = (params.layout === 'rings' ? rings : around)(params, areaOf(stage, size * 0.35), shapes[0], size);

  // low notes copy the largest shape
  const bySize = shapes.map((_, i) => i).sort((a, b) => shapes[b].radius - shapes[a].radius);
  result.copies = played.map(n => {
    const rank = pitches.indexOf(n.pitch), high = pitches.length > 1 ? rank / (pitches.length - 1) : 0.5;
    const shape = bySize[Math.min(shapes.length - 1, Math.floor(high * shapes.length))], source = shapes[shape];
    const vel = n.vel / 127, strength = params.layout === 'rings' ? 1 : 1 + params.velSize * (vel - 0.5) * 1.6;
    const end = staysToEnd(params) ? clip.end + 60 : n.t + params.life;
    const spot = next({ t: n.t, end, pitch: n.pitch, high });
    const pose: Pose = { x: spot.x, y: spot.y, scale: size * strength * spot.scale / (2 * source.radius) };
    return { t: n.t, end, pose, vel, shape, phase: rng() * 2 * Math.PI };
  });
  return result;
}

/** The main shape, then the best ones that don't cover each other. */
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

/** The reel without `inset` pixels on every side. */
const areaOf = ({ width, height }: Stage, inset: number) => ({ x0: inset, y0: inset, x1: width - inset, y1: height - inset });
type Area = ReturnType<typeof areaOf>;

/** `high` goes from 0 for the lowest pitch to 1 for the highest. */
interface Hit { t: number; end: number; pitch: number; high: number }
/** Where the copies go, one after the other. */
type Layout = (hit: Hit) => Pose;

/** The center of the layouts: the shape, but not too close to an edge of the reel. */
function centerOf({ x0, y0, x1, y1 }: Area, source: Placed) {
  const w = x1 - x0, h = y1 - y0;
  return { cx: clamp(source.x, x0 + w * 0.3, x1 - w * 0.3), cy: clamp(source.y, y0 + h * 0.3, y1 - h * 0.3) };
}
/** Every pitch has its own direction: clockwise from the top, low to high. */
const directionOf = (high: number) => 2 * Math.PI * high * 0.97 - Math.PI / 2;

/** Each copy goes in the direction of its pitch; played again, it goes further out. */
function around({ spread }: SpecimenParams, area: Area, source: Placed): Layout {
  const { cx, cy } = centerOf(area, source);
  const toward = (angle: number, part: number) => { // `part` of the way from the center to the edge
    const dx = Math.cos(angle), dy = Math.sin(angle);
    const reach = Math.min((dx > 0 ? area.x1 - cx : cx - area.x0) / Math.max(1e-6, Math.abs(dx)),
      (dy > 0 ? area.y1 - cy : cy - area.y0) / Math.max(1e-6, Math.abs(dy)));
    return { x: cx + dx * reach * part, y: cy + dy * reach * part };
  };
  const hits = new Map<number, number>();
  return ({ pitch, high }) => {
    const ring = hits.get(pitch) ?? 0, angle = directionOf(high) + ring * 0.09;
    hits.set(pitch, ring + 1);
    return { ...toward(angle, Math.min(1, (0.55 + 0.22 * (ring % 3)) * spread)), scale: 0.8 + 0.2 * (ring % 3) };
  };
}

/**
 * Evenly spaced places on circles around the shape. A copy takes the free one closest to the center and to the
 * direction of its pitch, so the rings fill from the inside out. Once all are taken, the oldest copy is covered.
 */
function rings({ spread }: SpecimenParams, area: Area, source: Placed, size: number): Layout {
  const { cx, cy } = centerOf(area, source), step = Math.max(24, size * 0.9 * spread);
  const places: { x: number; y: number; ring: number; angle: number; taken: number; until: number }[] = [];
  const farthest = Math.hypot(Math.max(cx - area.x0, area.x1 - cx), Math.max(cy - area.y0, area.y1 - cy));
  for (let ring = 1; ring === 1 || ring * step <= farthest; ring++) {
    const count = 6 * ring; // as far apart along the ring as the rings are from each other
    for (let k = 0; k < count; k++) {
      const angle = 2 * Math.PI * (k + (ring % 2) / 2) / count - Math.PI / 2;
      const x = cx + Math.cos(angle) * ring * step, y = cy + Math.sin(angle) * ring * step;
      if (x >= area.x0 && x <= area.x1 && y >= area.y0 && y <= area.y1) places.push({ x, y, ring, angle, taken: -Infinity, until: -Infinity });
    }
  }
  if (!places.length) places.push({ x: cx, y: cy, ring: 0, angle: 0, taken: -Infinity, until: -Infinity }); // copies too big for a ring

  return ({ t, end, high }) => {
    const direction = directionOf(high);
    const cost = (p: typeof places[number]) => p.ring + 1.5 * Math.abs(Math.atan2(Math.sin(p.angle - direction), Math.cos(p.angle - direction)));
    const free = places.filter(p => p.until <= t);
    const place = free.length ? free.reduce((a, b) => cost(b) < cost(a) ? b : a) : places.reduce((a, b) => b.taken < a.taken ? b : a);
    place.taken = t; place.until = end;
    return { x: place.x, y: place.y, scale: 1 };
  };
}

export function describe({ shapes, found, copies }: SpecimenPlan, t: number): string {
  if (!shapes.length) return 'No shape stands out in this photo';
  const made = copies.filter(c => c.t <= t).length, area = shapes.reduce((s, p) => s + p.shape.area, 0);
  return `${made} / ${copies.length} notes · copying ${(area * 100).toFixed(1)}% of the photo · ${found} shapes found`;
}
