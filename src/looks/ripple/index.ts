import type { Look } from '../look.ts';
import { rippleParams } from './params.ts';
import { describe, plan, type RipplePlan } from './plan.ts';
import { createRenderer } from './webgpu.ts';

/** Each note sends a wave through the photo, from a point set by its pitch. */
export const ripple: Look<typeof rippleParams, RipplePlan> = {
  id: 'ripple', name: 'Ripple', params: rippleParams, plan, describe, createRenderer,
};
