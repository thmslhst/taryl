import type { SpecimenPlan } from './plan.ts';
import type { SpecimenParams } from './params.ts';

// The outlines being traced around the shapes in the photo, as a list of straight lines. The
// outline and mesh of the copies follow their warp, so the shader draws those.

const TRACE = 1.6; // seconds to draw the outline at the start of the clip

export const FLOATS_PER_MARK = 6; // struct Mark in the shader

export function createMarks(capacity: number) {
  const data = new Float32Array(capacity * FLOATS_PER_MARK);
  let count = 0;

  const line = (ax: number, ay: number, bx: number, by: number, width: number, alpha: number) => {
    if (count === capacity || alpha <= 0.004) return;
    data.set([ax, ay, bx, by, width, alpha], count++ * FLOATS_PER_MARK);
  };
  /** The first `part` (0 to 1) of an outline given in reel pixels. */
  const trace = (points: Float32Array, part: number, width: number, alpha: number) => {
    const n = points.length / 2, end = part * n;
    for (let i = 0; i < end; i++) {
      const j = (i + 1) % n, f = Math.min(1, end - i), x = points[2 * i], y = points[2 * i + 1];
      line(x, y, x + (points[2 * j] - x) * f, y + (points[2 * j + 1] - y) * f, width, alpha);
    }
  };

  return {
    data,
    get count() { return count; },
    /** Lists what to draw at `t`. `outlines` are those of plan.shapes. */
    build(plan: SpecimenPlan, outlines: Float32Array[], t: number, params: SpecimenParams) {
      count = 0;
      if (params.original === 'hidden') return; // nothing there to outline
      outlines.forEach((points, i) => trace(points, ease((t - plan.start - 0.15 * i) / TRACE), 2.5, params.outline));
    },
  };
}

const ease = (v: number) => 1 - (1 - Math.max(0, Math.min(1, v))) ** 3;
