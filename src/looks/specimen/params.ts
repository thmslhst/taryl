import { range, select, type Values } from '../../core/params.ts';
import { MAX_SHAPES } from './recognize.ts';

const decimals = (v: number) => v.toFixed(2);
const FOREVER = 20.5; // the last stop of the lifetime slider

export const specimenParams = {
  shape: range('Main shape', { min: 1, max: MAX_SHAPES, step: 1, default: 1, format: v => `#${v}` }),
  count: range('Shapes used', { min: 1, max: MAX_SHAPES, step: 1, default: 1 }),

  layout: select('Copies go', { options: { orbit: 'Around the shape', rings: 'In rings' }, default: 'orbit' }),
  spread: range('Spread', { min: 0.3, max: 1.5, step: 0.05, default: 1, format: decimals }),
  size: range('Copy size', { min: 4, max: 80, step: 1, default: 26, format: v => `${v}%` }),
  // in rings, all copies have the same size
  velSize: range('Vel → size', { min: 0, max: 1, step: 0.05, default: 0.5, format: decimals, only: v => v.layout !== 'rings' }),
  life: range('Lifetime', { min: 0.5, max: FOREVER, step: 0.5, default: 6, format: v => v >= FOREVER ? 'to end' : `${v.toFixed(1)}s` }),
};
export type SpecimenParams = Values<typeof specimenParams>;

export const staysToEnd = ({ life }: SpecimenParams) => life >= FOREVER;
