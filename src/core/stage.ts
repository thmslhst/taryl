import { color, type Values } from './params.ts';

export const REEL = { width: 1080, height: 1920 };

export interface Size { width: number; height: number }
export interface Rect { x: number; y: number; w: number; h: number }

/** Where things go in the reel. */
export interface Stage extends Size {
  /** where the photo fits, centered; a look may show it or only use it to place things */
  photo: Rect;
  background: string;
}

export const frameParams = {
  background: color('Color', { default: '#6b6b6b' }),
};
export type Frame = Values<typeof frameParams>;

/** Centers the photo in the reel. */
export function buildStage(photo: Size, frame: Frame): Stage {
  const { width: W, height: H } = REEL;
  const s = Math.min(1, W / photo.width, H / photo.height); // never enlarged past its own size
  const w = Math.round(photo.width * s), h = Math.round(photo.height * s);
  return {
    width: W, height: H, background: frame.background,
    photo: { x: Math.round((W - w) / 2), y: Math.round((H - h) / 2), w, h },
  };
}
