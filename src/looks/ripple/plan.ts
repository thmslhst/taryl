import { seededRandom } from '../../core/math.ts';
import { pitchesOf } from '../../core/midi.ts';
import type { PlanInput } from '../look.ts';
import type { RippleParams } from './params.ts';

export interface Wave {
  /** when it starts, in song seconds */
  t: number;
  /** where it starts, in reel pixels */
  x: number; y: number;
  /** the note's velocity, 0 to 1 */
  vel: number;
}
export interface RipplePlan {
  /** one per note of the clip, in order */
  waves: Wave[];
}

export function plan({ notes, clip, stage }: PlanInput, params: RippleParams): RipplePlan {
  const P = stage.photo, rng = seededRandom(params.seed), pitches = pitchesOf(notes);

  // every pitch has its own point in the photo, so a repeated note always ripples from the same place
  const origins = new Map(pitches.map((pitch, i) => {
    const high = pitches.length > 1 ? i / (pitches.length - 1) : 0.5; // 0 for the lowest pitch, 1 for the highest
    const across = 0.1 + 0.8 * rng();
    if (params.points === 'circle') {
      const angle = 2 * Math.PI * i / pitches.length, r = 0.36 * Math.min(P.w, P.h);
      return [pitch, { x: P.x + P.w / 2 + r * Math.sin(angle), y: P.y + P.h / 2 + r * Math.cos(angle) }];
    }
    return [pitch, { x: P.x + P.w * (params.points === 'line' ? 0.5 : across), y: P.y + P.h * (0.92 - 0.84 * high) }];
  }));

  return {
    waves: notes
      .filter(n => n.t >= clip.start && n.t <= clip.end)
      .map(n => ({ t: n.t, ...origins.get(n.pitch)!, vel: n.vel / 127 })),
  };
}

export function describe({ waves }: RipplePlan, t: number): string {
  return `${waves.filter(w => w.t <= t).length} / ${waves.length} notes`;
}
