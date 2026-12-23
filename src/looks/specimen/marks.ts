import type { Placed, SpecimenPlan, Copy } from './plan.ts';
import type { SpecimenParams } from './params.ts';

// The gizmos: outlines being traced, handles, brackets, links and labels, as a list of straight
// lines and letters. The outline and mesh of the copies follow their warp, so the shader draws those.

const TRACE = 1.6;      // seconds to draw the outline at the start of the clip
const LINK = 2.4;       // seconds a link stays
const BRACKET = 3.5;    // seconds the brackets and label of a copy stay
const HANDLE_EVERY = 16; // points of the outline

export const GLYPHS = ' 0123456789ABCDEFG#.%', GLYPH = { width: 15, height: 30 };
const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const FLOATS_PER_MARK = 8; // struct Mark in the shader

export function createMarks(capacity: number) {
  const data = new Float32Array(capacity * FLOATS_PER_MARK);
  let count = 0;

  const add = (ax: number, ay: number, bx: number, by: number, width: number, alpha: number, glyph: number) => {
    if (count === capacity || alpha <= 0.004) return;
    data.set([ax, ay, bx, by, width, alpha, glyph], count++ * FLOATS_PER_MARK);
  };
  const line = (ax: number, ay: number, bx: number, by: number, width: number, alpha: number) => add(ax, ay, bx, by, width, alpha, -1);
  const text = (x: number, y: number, words: string, alpha: number) => {
    [...words].forEach((c, i) => {
      if (c !== ' ') add(Math.round(x) + i * GLYPH.width, Math.round(y), GLYPH.width, GLYPH.height, 0, alpha, GLYPHS.indexOf(c));
    });
  };
  const square = (x: number, y: number, r: number, alpha: number) => {
    line(x - r, y - r, x + r, y - r, 1.5, alpha); line(x + r, y - r, x + r, y + r, 1.5, alpha);
    line(x + r, y + r, x - r, y + r, 1.5, alpha); line(x - r, y + r, x - r, y - r, 1.5, alpha);
  };
  const brackets = (x: number, y: number, w: number, h: number, alpha: number) => {
    const arm = Math.min(22, w * 0.4, h * 0.4);
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      const cx = x + sx * w, cy = y + sy * h;
      line(cx, cy, cx - sx * arm, cy, 2, alpha); line(cx, cy, cx, cy - sy * arm, 2, alpha);
    }
  };
  /** The first `part` (0 to 1) of an outline given in reel pixels. */
  const trace = (points: Float32Array, part: number, width: number, alpha: number) => {
    const n = points.length / 2, end = Math.max(0, Math.min(1, part)) * n;
    for (let i = 0; i < end; i++) {
      const j = (i + 1) % n, f = Math.min(1, end - i), x = points[2 * i], y = points[2 * i + 1];
      line(x, y, x + (points[2 * j] - x) * f, y + (points[2 * j + 1] - y) * f, width, alpha);
    }
  };

  return {
    data,
    get count() { return count; },
    /** Lists what to draw at `t`. `outlines` are those of plan.shapes, then of plan.others. */
    build(plan: SpecimenPlan, outlines: Float32Array[], alive: Copy[], t: number, params: SpecimenParams) {
      count = 0;
      const since = t - plan.start, used = plan.shapes.length, vine = params.layout === 'vine';

      outlines.slice(used).forEach((points, i) => trace(points, (since - 0.05 * i) / 1.2, 1.5, params.others));

      plan.shapes.forEach((shape, i) => {
        const part = ease((since - 0.15 * i) / TRACE), points = outlines[i];
        trace(points, part, 2.5, params.outline);
        const n = points.length / 2;
        for (let k = 0; k < part * n; k += HANDLE_EVERY) square(points[2 * k], points[2 * k + 1], 4, params.marks * 0.9);
        const ready = clamp01((since - TRACE * 0.7) / 0.5) * params.marks;
        brackets(shape.x, shape.y, shape.halfW + 18, shape.halfH + 18, ready * 0.9);
        label(shape, shape.halfW + 18, shape.halfH + 18, `${two(i + 1)}  ${(shape.shape.area * 100).toFixed(1)}%`, ready);
      });

      for (const copy of alive) {
        const age = t - copy.t, left = clamp01((copy.end - t) / 0.8), at = centerOf(copy, age, params);
        const shape = plan.shapes[copy.shape], strength = params.marks * (0.7 + 0.3 * copy.vel);
        const link = Math.max(1 - age / LINK, 0);
        // the links of a vine are its stem: they stay as long as the copies
        line(copy.from.x, copy.from.y, at.x, at.y, 2, strength * left * (vine ? 0.3 + 0.7 * link : link));
        if (age < params.travel) {
          const { x, y } = copy.to, alpha = strength * (1 - age / params.travel);
          line(x - 10, y, x + 10, y, 1.5, alpha); line(x, y - 10, x, y + 10, 1.5, alpha);
        }
        if (vine) square(copy.from.x, copy.from.y, 3.5, strength * left * 0.8);
        const alpha = strength * Math.max(1 - age / BRACKET, 0) ** 0.5 * left;
        if (alpha <= 0) continue;
        const c = Math.abs(Math.cos(at.angle)) * at.scale, s = Math.abs(Math.sin(at.angle)) * at.scale;
        const w = c * shape.halfW + s * shape.halfH + 8, h = s * shape.halfW + c * shape.halfH + 8;
        brackets(at.x, at.y, w, h, alpha);
        label(at, w, h, `${NOTES[copy.pitch % 12]}${Math.max(0, Math.floor(copy.pitch / 12) - 1)} ${four(at.x)} ${four(at.y)}`, alpha);
      }

      function label({ x, y }: Placed | { x: number; y: number }, w: number, h: number, words: string, alpha: number) {
        const above = y - h - GLYPH.height - 4;
        text(Math.min(Math.max(x - w, 8), 1072 - words.length * GLYPH.width), above > 8 ? above : y + h + 4, words, alpha);
      }
    },
  };
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const ease = (v: number) => 1 - (1 - clamp01(v)) ** 3;
const two = (v: number) => String(v).padStart(2, '0'), four = (v: number) => String(Math.max(0, Math.round(v))).padStart(4, '0');

/** Where the center of a copy is: the same movement as in the shader's copyVertex. */
function centerOf({ from, to }: Copy, age: number, { travel, warp }: SpecimenParams) {
  const late = (0.1 + 0.6 * warp) * 0.5, arrived = ease((age / travel - late) / (1 - 0.5 * late));
  const mix = (a: number, b: number) => a + (b - a) * arrived;
  return { x: mix(from.x, to.x), y: mix(from.y, to.y), scale: mix(from.scale, to.scale), angle: mix(from.angle, to.angle) };
}
