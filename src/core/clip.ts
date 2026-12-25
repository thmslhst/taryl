import { clamp } from './math.ts';
import { number, type Values } from './params.ts';

/** The part of the song the reel plays, in song seconds. */
export interface Clip { start: number; end: number }

/** Set by dragging the clip window of the timeline; not in the settings panel. */
export const timingParams = {
  start: number('Clip start (s)', { min: 0, step: 0.1, default: 0 }),
  length: number('Length (s)', { min: 1, step: 1, default: 45 }),
};
export type Timing = Values<typeof timingParams>;

/** The clip asked for in the settings, kept inside a song of `duration` seconds. */
export function clipOf(timing: Timing, duration: number): Clip {
  const len = clamp(timing.length, 1, Math.max(1, duration));
  const start = clamp(timing.start, 0, Math.max(0, duration - len));
  return { start, end: Math.min(duration, start + len) };
}
