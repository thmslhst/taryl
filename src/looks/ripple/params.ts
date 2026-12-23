import { range, seed, select, type Values } from '../../core/params.ts';

const px = (v: number) => `${v}px`, decimals = (v: number) => v.toFixed(2);

export const rippleParams = {
  points: select('Wave origins', { options: { scatter: 'Scattered', line: 'Vertical line', circle: 'Circle' }, default: 'scatter' }),
  height: range('Wave height', { min: 0, max: 80, step: 1, default: 40, format: px, live: true }),
  length: range('Wave length', { min: 40, max: 400, step: 5, default: 120, format: px, live: true }),
  speed: range('Speed', { min: 100, max: 1500, step: 20, default: 440, format: v => String(v), live: true }),
  life: range('Lifetime', { min: 0.5, max: 6, step: 0.1, default: 3, format: v => `${v.toFixed(1)}s`, live: true }),
  velHeight: range('Vel → height', { min: 0, max: 1, step: 0.05, default: 0.6, format: decimals, live: true }),
  shine: range('Shine', { min: 0, max: 1, step: 0.05, default: 0.8, format: decimals, live: true }),
  around: select('Around photo', { options: { frame: 'Frame color', mirror: 'Mirrored photo' }, default: 'mirror', live: true }),
  seed: seed('Seed', { default: 7 }),
};
export type RippleParams = Values<typeof rippleParams>;
