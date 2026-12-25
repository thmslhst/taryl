import { range, select, type Values } from '../../core/params.ts';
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
  life: range('Lifetime', { min: 0.5, max: 20, step: 0.5, default: 6, format: seconds }),
};
export type SpecimenParams = Values<typeof specimenParams>;
