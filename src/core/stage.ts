import { color, range, type Values } from './params.ts';

export const REEL = { width: 1080, height: 1920 };

export interface Size { width: number; height: number }
export interface Rect { x: number; y: number; w: number; h: number }

/** Where things go in the reel. */
export interface Stage extends Size {
  photo: Rect;
  background: string;
}

export const frameParams = {
  margin: range('Margin', { min: 0, max: 25, step: 0.5, default: 0, format: v => `${v}%` }),
  background: color('Color', { default: '#6b6b6b' }),
};
export type Frame = Values<typeof frameParams>;

/** Centers the photo in the reel. */
export function buildStage(photo: Size, frame: Frame): Stage {
  const { width: W, height: H } = REEL;
  // margin = minimum border on every side; the photo is never enlarged past its own size
  const m = Math.round(W * frame.margin / 100);
  const s = Math.min(1, (W - 2 * m) / photo.width, (H - 2 * m) / photo.height);
  const w = Math.round(photo.width * s), h = Math.round(photo.height * s);
  return {
    width: W, height: H, background: frame.background,
    photo: { x: Math.round((W - w) / 2), y: Math.round((H - h) / 2), w, h },
  };
}
