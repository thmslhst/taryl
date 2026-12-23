import { color, range, type Values } from './params.ts';

export const REEL = { width: 1080, height: 1920 };

export interface Size { width: number; height: number }
export interface Rect { x: number; y: number; w: number; h: number }
/** A piece of the border around the photo; `axis` is the direction of the photo edge it runs along. */
export interface Border extends Rect { axis: 'v' | 'h' }

/** Where things go in the reel. */
export interface Stage extends Size {
  photo: Rect;
  background: string;
  /** the border around the photo, without the part an overlay has reserved */
  free: Border[];
  reserved: Rect | null;
}

export const frameParams = {
  margin: range('Margin', { min: 0, max: 25, step: 0.5, default: 0, format: v => `${v}%` }),
  background: color('Color', { default: '#6b6b6b' }),
};
export type Frame = Values<typeof frameParams>;

const MIN_BORDER = 6; // px: thinner borders are left empty

/** Centers the photo in the reel. `reserve` sets aside a strip on the top or bottom edge, above or below the photo. */
export function buildStage(photo: Size, frame: Frame, reserve: { edge: 'top' | 'bottom'; height: number } | null): Stage {
  const { width: W, height: H } = REEL;
  // margin = minimum border on every side; the photo is never enlarged past its own size
  const m = Math.round(W * frame.margin / 100);
  const s = Math.min(1, (W - 2 * m) / photo.width, (H - 2 * m) / photo.height);
  const w = Math.round(photo.width * s), h = Math.round(photo.height * s);
  const P = { x: Math.round((W - w) / 2), y: Math.round((H - h) / 2), w, h };

  const right = W - P.x - P.w, bottom = H - P.y - P.h;
  const top = reserve?.edge === 'top' ? reserve.height : 0, low = reserve?.edge === 'bottom' ? reserve.height : 0;
  const borders: Border[] = [
    { x: 0, y: 0, w: P.x, h: H, axis: 'v' },
    { x: P.x + P.w, y: 0, w: right, h: H, axis: 'v' },
    { x: P.x, y: top, w: P.w, h: P.y - top, axis: 'h' },
    { x: P.x, y: P.y + P.h, w: P.w, h: bottom - low, axis: 'h' },
  ];
  return {
    width: W, height: H, photo: P, background: frame.background,
    free: borders.filter(r => r.w >= MIN_BORDER && r.h >= MIN_BORDER),
    reserved: reserve && { x: P.x, y: reserve.edge === 'top' ? 0 : H - reserve.height, w: P.w, h: reserve.height },
  };
}
