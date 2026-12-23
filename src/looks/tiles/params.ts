import { range, seed, select, type Values } from '../../core/params.ts';

const percent = (v: number) => `${v}%`, decimals = (v: number) => v.toFixed(2);

export const tilesParams = {
  order: select('Fill order', { options: { scatter: 'Scatter', rise: 'Rise (bottom → top)', fall: 'Fall (top → bottom)' }, default: 'scatter' }),
  fill: range('Fill target', { min: 30, max: 300, step: 5, default: 150, format: percent }),
  prefill: range('Prefill', { min: 0, max: 100, step: 5, default: 100, format: percent }),
  prefillOp: range('Prefill opacity', { min: 0.1, max: 1, step: 0.05, default: 0.6, format: decimals, live: true }),
  orient: select('Orientation', { options: { along: 'Along the photo edge', across: 'Across (pointing out)' }, default: 'along' }),
  zoom: range('Sample zoom', { min: 0.5, max: 4, step: 0.1, default: 1, format: v => `${v.toFixed(1)}×` }),
  source: select('Sample from', { options: { echo: 'Same row / column', random: 'Anywhere in photo' }, default: 'echo' }),
  gap: range('Gap', { min: 0, max: 8, step: 1, default: 0, format: v => `${v}px` }),
  flash: range('Flash', { min: 0, max: 1, step: 0.05, default: 0.6, format: decimals, live: true }),
  velOp: range('Vel → opacity', { min: 0, max: 1, step: 0.05, default: 0.35, format: decimals, live: true }),
  gizmo: range('Source lines', { min: 0, max: 1, step: 0.05, default: 0.8, format: decimals, live: true }),
  seed: seed('Seed', { default: 7 }),
};
export type TilesParams = Values<typeof tilesParams>;
