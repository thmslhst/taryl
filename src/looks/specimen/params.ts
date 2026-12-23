import { color, range, seed, select, type Values } from '../../core/params.ts';
import { MAX_SHAPES } from './recognize.ts';

const decimals = (v: number) => v.toFixed(2), seconds = (v: number) => `${v.toFixed(1)}s`;

export const specimenParams = {
  shape: range('Shape', { min: 1, max: MAX_SHAPES, step: 1, default: 1, format: v => `#${v}` }),
  count: range('Shapes used', { min: 1, max: 6, step: 1, default: 1 }),

  layout: select('Copies go', { options: {
    vine: 'Growing like a vine', orbit: 'Around the shape', spiral: 'In a sunflower spiral', grid: 'On a grid', scatter: 'Scattered',
  }, default: 'vine' }),
  spread: range('Spread', { min: 0.3, max: 1.5, step: 0.05, default: 1, format: decimals }),
  size: range('Copy size', { min: 4, max: 80, step: 1, default: 26, format: v => `${v}%` }),
  velSize: range('Vel → size', { min: 0, max: 1, step: 0.05, default: 0.5, format: decimals }),
  turn: range('Turn', { min: 0, max: 1, step: 0.05, default: 0.5, format: decimals }),
  life: range('Lifetime', { min: 0.5, max: 20, step: 0.5, default: 6, format: seconds }),
  travel: range('Travel time', { min: 0.1, max: 3, step: 0.1, default: 1.1, format: seconds, live: true }),

  warpKind: select('Warp', { options: { flow: 'Flow', twist: 'Twist', melt: 'Melt', bloom: 'Bloom' }, default: 'flow', live: true }),
  warp: range('Warp amount', { min: 0, max: 1, step: 0.05, default: 0.5, format: decimals, live: true }),
  warpSpeed: range('Warp speed', { min: 0, max: 3, step: 0.1, default: 1, format: v => `${v.toFixed(1)}×`, live: true }),

  shadow: range('Shadow', { min: 0, max: 1, step: 0.05, default: 0.5, format: decimals, live: true }),
  dim: range('Dim photo', { min: 0, max: 1, step: 0.05, default: 0.45, format: decimals, live: true }),
  around: select('Around photo', { options: { frame: 'Frame color', mirror: 'Mirrored photo' }, default: 'mirror', live: true }),

  outline: range('Outline', { min: 0, max: 1, step: 0.05, default: 0.9, format: decimals, live: true }),
  rings: range('Contour rings', { min: 0, max: 1, step: 0.05, default: 0.6, format: decimals, live: true }),
  mesh: range('Warp mesh', { min: 0, max: 1, step: 0.05, default: 0.5, format: decimals, live: true }),
  marks: range('Links, labels', { min: 0, max: 1, step: 0.05, default: 0.8, format: decimals, live: true }),
  others: range('Other shapes', { min: 0, max: 1, step: 0.05, default: 0.2, format: decimals, live: true }),
  lines: color('Line color', { default: '#ffffff', live: true }),
  seed: seed('Seed', { default: 7 }),
};
export type SpecimenParams = Values<typeof specimenParams>;
